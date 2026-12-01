import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import Fastify from "fastify";
import jwt from "@fastify/jwt";
import { authRoutes } from "../src/routes/auth.js";

async function authApp(t: TestContext) {
  const app = Fastify();
  t.after(() => app.close());
  await app.register(jwt, { secret: "test-only" });
  await app.register(authRoutes);
  return app;
}

test("a returning shopper can sign in with their username or email", async (t) => {
  const app = await authApp(t);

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

test("auth IP budgets are independent, report retry time, and expire", async (t) => {
  const app = await authApp(t);
  await app.ready();
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const attempt = (url: string, remoteAddress = "127.0.0.1") =>
    app.inject({ method: "POST", url, remoteAddress, payload: {} });

  for (const [url, max] of [["/auth/register", 10], ["/auth/login", 30]] as const) {
    for (let i = 0; i < max; i++) assert.equal((await attempt(url)).statusCode, 400);
    const limited = await attempt(url);
    assert.equal(limited.statusCode, 429);
    assert.equal(Number(limited.headers["retry-after"]), 60);
    assert.equal((await attempt(url, "127.0.0.2")).statusCode, 400);
  }
  t.mock.timers.tick(60_001);
  assert.equal((await attempt("/auth/register")).statusCode, 400);
  assert.equal((await attempt("/auth/login")).statusCode, 400);
});

test("failed sign-ins share an account budget across aliases and IPs; success refunds its slot", async (t) => {
  const app = await authApp(t);
  const username = "throttled-shopper";
  const email = "throttled@example.test";
  const password = "test-password";
  const registered = await app.inject({ method: "POST", url: "/auth/register", payload: { username, email, password } });
  assert.equal(registered.statusCode, 201);
  const login = (credentials: object, remoteAddress = "127.0.0.1") =>
    app.inject({ method: "POST", url: "/auth/login", remoteAddress, payload: credentials });
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });

  for (let i = 0; i < 7; i++) {
    assert.equal((await login({ identifier: username, password: "incorrect" })).statusCode, 401);
  }
  assert.equal((await login({ email, password })).statusCode, 200);
  assert.equal((await login({ email, password: "incorrect" })).statusCode, 401);
  const limited = await login({ identifier: email, password }, "127.0.0.2");
  assert.equal(limited.statusCode, 429);
  assert.ok(Number(limited.headers["retry-after"]) > 0);
  t.mock.timers.tick(60_001);
  assert.equal((await login({ identifier: username, password })).statusCode, 200);
});

test("concurrent registration preserves identity uniqueness and releases hash capacity", async (t) => {
  const app = await authApp(t);
  await app.ready();
  const register = (username: string) => app.inject({
    method: "POST", url: "/auth/register",
    payload: { username, email: `${username}@example.test`, password: "test-password" },
  });
  const duplicate = await Promise.all([register("same-account"), register("same-account")]);
  assert.deepEqual(duplicate.map((response) => response.statusCode).sort(), [201, 409]);

  const requests = Array.from({ length: 5 }, (_, index) => register(`parallel-shopper-${index}`));
  const results = await Promise.all(requests);
  assert.deepEqual(results.map((response) => response.statusCode).sort(), [201, 201, 201, 201, 503]);
  const busy = results.find((response) => response.statusCode === 503)!;
  assert.equal(busy.headers["retry-after"], "1");
  assert.equal((await register("after-busy")).statusCode, 201);
});
