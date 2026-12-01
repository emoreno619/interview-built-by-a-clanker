import type { FastifyInstance } from "fastify";
import { checkoutSchema, type Order } from "@acme/shared";
import { getCart } from "../cart.js";
import { db } from "../db.js";
import { authenticate } from "../middleware/auth.js";

export async function checkoutRoutes(app: FastifyInstance) {
  app.addHook("preHandler", authenticate);

  app.get("/orders", async (request) => {
    const { id: userId } = request.user as { id: string };
    return { orders: db.orders.getByUserId(userId).reverse() };
  });

  app.post("/checkout", async (request, reply) => {
    const { id: userId } = request.user as { id: string };
    const parsed = checkoutSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.flatten() });
    }

    const { items, total } = getCart(userId);
    if (items.length === 0) {
      return reply.status(400).send({ error: "Cart is empty" });
    }

    const order: Order = {
      id: db._nextOrderId(),
      userId,
      items,
      total,
      customerName: parsed.data.name,
      customerEmail: parsed.data.email,
      createdAt: new Date().toISOString(),
    };

    db.orders.create(order);
    db.cart.clearForUser(userId);

    return reply.status(201).send(order);
  });
}
