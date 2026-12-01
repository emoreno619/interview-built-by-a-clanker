import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import Fastify from "fastify";
import jwt from "@fastify/jwt";
import { MAX_CART_QUANTITY, type AuthResponse, type Cart, type Order, type Persona } from "@acme/shared";
import { authRoutes } from "../src/routes/auth.js";
import { cartItems, db } from "../src/db.js";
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

test("cart add, update, and checkout enforce the same quantity and cents total", async () => {
  const { headers, user } = await signUp("quantity-shopper");
  const add = (quantity: number) => app.inject({
    method: "POST", url: "/cart", headers, payload: { personaId: "p-001", quantity },
  });
  const first = await add(MAX_CART_QUANTITY - 1);
  assert.equal(first.statusCode, 200);
  const { id } = first.json<Cart>().items[0];
  const update = (quantity: number) => app.inject({
    method: "PUT", url: `/cart/${id}`, headers, payload: { quantity },
  });
  const checkout = () => app.inject({
    method: "POST", url: "/checkout", headers, payload: { name: "Shopper", email: user.email },
  });

  const additions = await Promise.all([add(1), add(1)]);
  assert.deepEqual(additions.map((response) => response.statusCode).sort(), [200, 400]);
  for (const quantity of [0, 1.5, MAX_CART_QUANTITY + 1]) {
    assert.equal((await add(quantity)).statusCode, 400);
    assert.equal((await update(quantity)).statusCode, 400);
  }
  const expected = (await app.inject({ url: "/cart", headers })).json<Cart>();
  assert.equal(expected.items[0].quantity, MAX_CART_QUANTITY);
  assert.equal(expected.total, (4999 * MAX_CART_QUANTITY) / 100);

  // A pre-existing invalid entry must not be turned into an order.
  cartItems.get(id)!.quantity = MAX_CART_QUANTITY + 1;
  assert.equal((await checkout()).statusCode, 409);
  assert.equal(db.orders.getByUserId(user.id).length, 0);
  assert.equal((await update(MAX_CART_QUANTITY)).statusCode, 200);

  const placed = await checkout();
  assert.equal(placed.statusCode, 201);
  assert.equal(placed.json<Order>().total, expected.total);
  assert.deepEqual(placed.json<Order>().items, expected.items);
});

test("order history requires a session and lists only the buyer’s orders, newest first", async () => {
  assert.equal((await app.inject("/orders")).statusCode, 401);
  const buyer = await signUp("order-history-buyer");
  const neighbor = await signUp("order-history-neighbor");

  async function history(shopper: typeof buyer) {
    const result = await app.inject({ url: "/orders", headers: shopper.headers });
    assert.equal(result.statusCode, 200);
    assert.equal(result.headers["cache-control"], "no-store");
    return result.json<{ orders: Order[] }>().orders;
  }
  async function purchase(shopper: typeof buyer, quantity: number) {
    const { headers } = shopper;
    const added = await app.inject({
      method: "POST", url: "/cart", headers, payload: { personaId: "p-001", quantity },
    });
    assert.equal(added.statusCode, 200);
    // Both buyers use the same contact email; ownership follows the authenticated account.
    const placed = await app.inject({
      method: "POST", url: "/checkout", headers, payload: { name: "Recipient", email: neighbor.user.email },
    });
    assert.equal(placed.statusCode, 201);
    return placed.json<Order>();
  }

  assert.deepEqual(await history(buyer), []);
  const first = await purchase(buyer, 1);
  const other = await purchase(neighbor, 2);
  const latest = await purchase(buyer, 3);
  assert.deepEqual(await history(buyer), [latest, first]);
  assert.deepEqual(await history(neighbor), [other]);
});
