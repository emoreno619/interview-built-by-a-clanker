import { cartQuantitySchema, type Cart, type CartItem } from "@acme/shared";
import { db } from "./db.js";

export function getCart(userId: string): Cart {
  const entries = db.cart.getByUserId(userId);
  const items: CartItem[] = [];
  let totalCents = 0;

  for (const entry of entries) {
    const persona = db.personas.getById(entry.personaId);
    if (!persona) continue;

    if (!cartQuantitySchema.safeParse(entry.quantity).success) {
      throw Object.assign(new Error("Cart contains an invalid quantity"), { statusCode: 409 });
    }

    items.push({
      id: entry.id,
      personaId: entry.personaId,
      persona,
      quantity: entry.quantity,
    });

    totalCents += Math.round(persona.price * 100) * entry.quantity;
  }

  if (!Number.isSafeInteger(totalCents) || totalCents < 0) {
    throw Object.assign(new Error("Invalid cart total"), { statusCode: 409 });
  }
  return { items, total: totalCents / 100 };
}
