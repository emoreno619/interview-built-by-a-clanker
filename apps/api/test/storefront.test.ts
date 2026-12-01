import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import Fastify from "fastify";
import jwt from "@fastify/jwt";
import type { AuthResponse, Cart, Order, Persona } from "@acme/shared";
import { authRoutes } from "../src/routes/auth.js";
import { cartRoutes } from "../src/routes/cart.js";
import { checkoutRoutes } from "../src/routes/checkout.js";
import { favoriteRoutes } from "../src/routes/favorites.js";
import { personaRoutes } from "../src/routes/personas.js";

const app = Fastify();

before(async () => {
  await app.register(jwt, { secret: "storefront-test-only" });
  await app.register(authRoutes);
  await app.register(personaRoutes);
  await app.register(cartRoutes);
  await app.register(favoriteRoutes);
  await app.register(checkoutRoutes);
});
after(() => app.close());

async function signUp(username: string) {
  const response = await app.inject({
    method: "POST", url: "/auth/register",
    payload: { username, email: `${username}@example.test`, password: "test-password" },
  });
  assert.equal(response.statusCode, 201);
  const { token, user } = response.json<AuthResponse>();
  return { user, headers: { authorization: `Bearer ${token}` } };
}

test("catalog price bounds are inclusive and use the same dollar price as the detail route", async () => {
  const detail = await app.inject("/personas/p-001");
  assert.equal(detail.statusCode, 200);
  const rex = detail.json<Persona>();
  assert.equal(rex.price, 49.99);

  const list = await app.inject("/personas?minPrice=49.99&maxPrice=49.99");
  assert.equal(list.statusCode, 200);
  const matches = list.json<Persona[]>();
  assert.deepEqual(matches.find((p) => p.id === rex.id), rex);
  assert.ok(matches.every((p) => p.price === 49.99));

  const invalid = await app.inject("/personas?minPrice=invalid");
  assert.equal(invalid.statusCode, 400);
  assert.ok(invalid.json().error.fieldErrors.minPrice.length > 0);
});

test("favorites require a shopper and return personas in the same envelope after add and removal", async () => {
  assert.equal((await app.inject("/favorites")).statusCode, 401);
  const { headers } = await signUp("favorites-shopper");
  const favorites = () => app.inject({ url: "/favorites", headers });
  const add = (payload: object) => app.inject({ method: "POST", url: "/favorites", headers, payload });

  assert.equal((await add({})).statusCode, 400);
  assert.deepEqual((await favorites()).json(), { favorites: [] });
  assert.equal((await add({ personaId: "p-001" })).statusCode, 200);
  const detail = await app.inject("/personas/p-001");
  assert.deepEqual((await favorites()).json(), { favorites: [detail.json()] });

  const removed = await app.inject({ method: "DELETE", url: "/favorites/p-001", headers });
  assert.equal(removed.statusCode, 200);
  assert.deepEqual((await favorites()).json(), { favorites: [] });
});

test("rejected checkout preserves the cart and successful checkout clears only the buyer's cart", async () => {
  const buyer = await signUp("checkout-buyer");
  const other = await signUp("checkout-neighbor");
  for (const shopper of [buyer, other]) {
    const added = await app.inject({
      method: "POST", url: "/cart", headers: shopper.headers,
      payload: { personaId: "p-001", quantity: 2 },
    });
    assert.equal(added.statusCode, 200);
  }
  const cart = async (shopper: typeof buyer) => {
    const response = await app.inject({ url: "/cart", headers: shopper.headers });
    assert.equal(response.statusCode, 200);
    return response.json<Cart>();
  };
  const beforeCheckout = await cart(buyer);
  const otherCart = await cart(other);
  assert.equal(beforeCheckout.total, 99.98);
  const checkout = (email: string) => app.inject({
    method: "POST", url: "/checkout", headers: buyer.headers, payload: { name: "Buyer", email },
  });
  assert.equal((await checkout("invalid")).statusCode, 400);
  assert.deepEqual(await cart(buyer), beforeCheckout);

  const placed = await checkout(buyer.user.email);
  assert.equal(placed.statusCode, 201);
  const order = placed.json<Order>();
  assert.equal(order.userId, buyer.user.id);
  assert.equal(order.total, 99.98);
  assert.deepEqual(order.items, beforeCheckout.items);
  assert.deepEqual(await cart(buyer), { items: [], total: 0 });
  assert.equal((await checkout(buyer.user.email)).statusCode, 400);
  assert.deepEqual(await cart(other), otherCart);
});
