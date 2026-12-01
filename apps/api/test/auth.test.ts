import assert from "node:assert/strict";
import { test } from "node:test";
import Fastify from "fastify";
import jwt from "@fastify/jwt";
import { authRoutes } from "../src/routes/auth.js";

test("a returning shopper can sign in with their username or email", async (t) => {
  const app = Fastify();
  t.after(() => app.close());
  await app.register(jwt, { secret: "test-only" });
  await app.register(authRoutes);

  const account = { username: "shopper", email: "shopper@example.test", password: "test-password" };
  const register = (payload: typeof account) =>
    app.inject({ method: "POST", url: "/auth/register", payload });
  const created = await register(account);
  assert.equal(created.statusCode, 201);

  for (const login of [
    { identifier: account.username },
    { identifier: account.email },
    { email: account.email },
  ]) {
    const response = await app.inject({
      method: "POST", url: "/auth/login", payload: { ...login, password: account.password },
    });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json().user, created.json().user);
  }

  const denied = await app.inject({
    method: "POST", url: "/auth/login", payload: { identifier: account.username, password: "wrong" },
  });
  assert.equal(denied.statusCode, 401);

  const otherEmail = "other@example.test";
  assert.equal((await register({ ...account, email: otherEmail })).statusCode, 409);
  assert.equal((await register({ ...account, username: account.email, email: otherEmail })).statusCode, 409);
});
