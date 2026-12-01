import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";

import { db } from "../db.js";

export async function authenticate(
  request: FastifyRequest,
  reply: FastifyReply
) {
  reply.header("Cache-Control", "no-store");
  try {
    const { id } = await request.jwtVerify<{ id: string }>();
    if (!db.users.getById(id)) {
      return reply.status(401).send({ error: "Unauthorized" });
    }
  } catch {
    return reply.status(401).send({ error: "Unauthorized" });
  }
}

export function registerAuthHook(app: FastifyInstance) {
  app.decorate("authenticate", authenticate);
}
