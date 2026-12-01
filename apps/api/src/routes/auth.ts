import rateLimit from "@fastify/rate-limit";
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { FastifyInstance } from "fastify";
import { registerSchema, loginSchema, userSchema, type AuthResponse } from "@acme/shared";
import { db } from "../db.js";
import { authenticate } from "../middleware/auth.js";

declare module "fastify" {
  interface FastifyRequest {
    loginThrottleKey: string;
  }
}

const scryptAsync = promisify<string, string, number, Buffer>(scrypt);
const MAX_CONCURRENT_HASHES = 4;
let activeHashes = 0;

async function deriveKey(password: string, salt: string, length: number): Promise<Buffer> {
  if (activeHashes >= MAX_CONCURRENT_HASHES) {
    throw Object.assign(new Error("Sign-in is busy. Please try again shortly."), {
      statusCode: 503,
      headers: { "Retry-After": "1" },
    });
  }
  activeHashes++;
  try {
    return await scryptAsync(password, salt, length);
  } finally {
    activeHashes--;
  }
}

async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const key = await deriveKey(password, salt, 64);
  return `${salt}:${key.toString("hex")}`;
}

async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const [salt, digest] = storedHash.split(":");
  const expected = Buffer.from(digest, "hex");
  const actual = await deriveKey(password, salt, expected.length);
  return timingSafeEqual(actual, expected);
}

function registrationConflict(username: string, email: string): string | undefined {
  if (db.users.findByIdentifier(email).length) return "Email already in use";
  if (db.users.findByIdentifier(username).length) return "Username already in use";
}

export async function authRoutes(app: FastifyInstance) {
  await app.register(rateLimit, {
    global: false,
    timeWindow: "1 minute",
    errorResponseBuilder: (_request, { statusCode, after }) => ({
      statusCode, error: `Too many attempts. Try again in ${after}.`,
    }),
  });
  app.decorateRequest("loginThrottleKey", "");
  const accountLimit = app.createRateLimit({
    max: 8,
    keyGenerator: (request) => request.loginThrottleKey,
  });
  app.post("/auth/register", { config: { rateLimit: { max: 10 } } }, async (request, reply) => {
    const parsed = registerSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.flatten() });
    }

    const { username, email, password } = parsed.data;

    const conflict = registrationConflict(username, email);
    if (conflict) return reply.status(409).send({ error: conflict });

    const passwordHash = await hashPassword(password);
    // Another registration can finish while scrypt is running.
    const conflictAfterHash = registrationConflict(username, email);
    if (conflictAfterHash) return reply.status(409).send({ error: conflictAfterHash });

    const id = randomUUID();
    const user = db.users.create({
      id,
      username,
      email,
      passwordHash,
    });

    const token = app.jwt.sign({ id: user.id, email: user.email });
    const response: AuthResponse = {
      token,
      user: userSchema.parse(user),
    };

    return reply.status(201).send(response);
  });

  app.post("/auth/login", { config: { rateLimit: { max: 30 } } }, async (request, reply) => {
    const parsed = loginSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.flatten() });
    }

    const { identifier, password } = parsed.data;
    const matches = db.users.findByIdentifier(identifier);
    // Older accounts could share a username. Their registered emails stay unambiguous.
    const user = matches.length === 1 ? matches[0] : matches.find((u) => u.email === identifier);

    // Both login aliases spend the same account budget. Unknown identifiers have bounded-size keys.
    request.loginThrottleKey = user?.id ?? createHash("sha256").update(identifier).digest("hex");
    const limit = await accountLimit(request);
    if (!limit.isAllowed && limit.isExceeded) {
      return reply.header("Retry-After", limit.ttlInSeconds).status(429)
        .send({ error: `Too many attempts. Try again in ${limit.ttlInSeconds} seconds.` });
    }

    const verified = user && await verifyPassword(password, user.passwordHash).catch(async (error: unknown) => {
      // A server-side hash failure should not consume a shopper's failed-login allowance.
      await accountLimit(request, { refund: true });
      throw error;
    });
    if (!user || !verified) {
      return reply.status(401).send({ error: "Invalid username, email, or password" });
    }

    await accountLimit(request, { refund: true });
    const token = app.jwt.sign({ id: user.id, email: user.email });
    const response: AuthResponse = {
      token,
      user: userSchema.parse(user),
    };
    return response;
  });

  app.get(
    "/auth/me",
    { preHandler: [authenticate] },
    async (request, reply) => {
      const payload = request.user as { id: string; email: string };
      const user = db.users.getById(payload.id);
      if (!user) {
        return reply.status(404).send({ error: "User not found" });
      }
      return userSchema.parse(user);
    }
  );
}
