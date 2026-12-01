import { randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { FastifyInstance } from "fastify";
import { registerSchema, loginSchema, userSchema, type AuthResponse } from "@acme/shared";
import { db } from "../db.js";
import { authenticate } from "../middleware/auth.js";

const deriveKey = promisify<string, string, number, Buffer>(scrypt);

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

export async function authRoutes(app: FastifyInstance) {
  app.post("/auth/register", async (request, reply) => {
    const parsed = registerSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.flatten() });
    }

    const { username, email, password } = parsed.data;

    const passwordHash = await hashPassword(password);
    if (db.users.findByIdentifier(email).length > 0) {
      return reply.status(409).send({ error: "Email already in use" });
    }
    if (db.users.findByIdentifier(username).length > 0) {
      return reply.status(409).send({ error: "Username already in use" });
    }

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

  app.post("/auth/login", async (request, reply) => {
    const parsed = loginSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.flatten() });
    }

    const { identifier, password } = parsed.data;
    const matches = db.users.findByIdentifier(identifier);
    // Older accounts could share a username. Their registered emails stay unambiguous.
    const user = matches.length === 1 ? matches[0] : matches.find((u) => u.email === identifier);

    if (!user || !(await verifyPassword(password, user.passwordHash))) {
      return reply.status(401).send({ error: "Invalid username, email, or password" });
    }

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
