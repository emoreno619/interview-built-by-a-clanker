import type { FastifyInstance } from "fastify";
import { addToCartSchema, updateCartItemSchema, MAX_CART_QUANTITY } from "@acme/shared";
import { getCart } from "../cart.js";
import { db } from "../db.js";
import { authenticate } from "../middleware/auth.js";

export async function cartRoutes(app: FastifyInstance) {
  app.addHook("preHandler", authenticate);

  app.get("/cart", async (request) => {
    const { id: userId } = request.user as { id: string };
    return getCart(userId);
  });

  app.post("/cart", async (request, reply) => {
    const { id: userId } = request.user as { id: string };
    const parsed = addToCartSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.flatten() });
    }

    const { personaId, quantity } = parsed.data;

    const persona = db.personas.getById(personaId);
    if (!persona) {
      return reply.status(404).send({ error: "Persona not found" });
    }

    if (!db.cart.add(userId, personaId, quantity)) {
      return reply.status(400).send({ error: `You can add up to ${MAX_CART_QUANTITY} of each persona.` });
    }
    return getCart(userId);
  });

  app.put<{ Params: { itemId: string } }>(
    "/cart/:itemId",
    async (request, reply) => {
      const { id: userId } = request.user as { id: string };
      const parsed = updateCartItemSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.flatten() });
      }

      const item = db.cart.getById(request.params.itemId);
      if (!item || item.userId !== userId) {
        return reply.status(404).send({ error: "Cart item not found" });
      }

      db.cart.update(request.params.itemId, parsed.data.quantity);
      return getCart(userId);
    }
  );

  app.delete<{ Params: { itemId: string } }>(
    "/cart/:itemId",
    async (request, reply) => {
      const { id: userId } = request.user as { id: string };
      const item = db.cart.getById(request.params.itemId);
      if (!item || item.userId !== userId) {
        return reply.status(404).send({ error: "Cart item not found" });
      }

      db.cart.remove(request.params.itemId);
      return getCart(userId);
    }
  );
}
