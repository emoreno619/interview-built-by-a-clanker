import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

async function signUp(page: Page) {
  const username = `shopper-${randomUUID().slice(0, 12)}`;
  const email = `${username}@example.test`;
  const password = randomUUID();

  await page.goto("/register");
  await page.getByLabel("Username", { exact: true }).fill(username);
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password").fill(password);
  const registered = page.waitForResponse(
    (res) => res.url().endsWith("/auth/register") && res.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Create Account" }).click();
  const response = await registered;
  expect(response.status()).toBe(201);
  const { user } = await response.json();
  expect(user).toMatchObject({ id: expect.any(String), username, email });
  await expect(page.getByRole("navigation").getByText(username, { exact: true })).toBeVisible();
  return { id: user.id, username, email, password };
}

async function signOut(page: Page) {
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("navigation").getByRole("link", { name: "Sign in" })).toBeVisible();
}

async function submitLogin(page: Page, identifier: string, password: string) {
  await page.getByLabel("Username or email").fill(identifier);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign In", exact: true }).click();
}

test.beforeEach(async ({ page }) => {
  // Avatar rendering is independent of the local storefront and its API.
  await page.route("https://api.dicebear.com/**", (route) => route.abort());
});

test.afterEach(async ({ page }) => {
  expect(await page.pageErrors()).toEqual([]);
});

for (const identifier of ["username", "email"] as const) {
  test(`a new shopper can sign out and return with their ${identifier}`, async ({ page }) => {
    const shopper = await signUp(page);
    await signOut(page);
    await page.getByRole("navigation").getByRole("link", { name: "Sign in" }).click();
    await submitLogin(page, shopper[identifier], shopper.password);

    const signedIn = page.getByRole("navigation").getByText(shopper.username, { exact: true });
    await expect(signedIn).toBeVisible();
    await page.reload();
    await expect(signedIn).toBeVisible();
  });
}

test("a shopper can retry after an incorrect password", async ({ page }) => {
  const shopper = await signUp(page);
  await signOut(page);
  await page.getByRole("navigation").getByRole("link", { name: "Sign in" }).click();
  await submitLogin(page, shopper.username, "wrong-password");
  await expect(page.getByText("Invalid username, email, or password")).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign out" })).toHaveCount(0);

  await submitLogin(page, shopper.username, shopper.password);
  await expect(page.getByRole("navigation").getByText(shopper.username, { exact: true })).toBeVisible();
});

test("a returning shopper can check out their own cart", async ({ page }) => {
  const shopper = await signUp(page);
  const nav = page.getByRole("navigation");
  await page.getByPlaceholder(/Search personas/).fill("Refactor Rex");
  await expect(page).toHaveURL(/[?&]q=Refactor(?:\+|%20)Rex/);
  await page.getByRole("link", { name: /Refactor Rex/ }).click();
  await page.getByRole("button", { name: "Save to favorites" }).click();
  await expect(page.getByRole("button", { name: "Remove from favorites" })).toBeVisible();
  await page.getByRole("button", { name: "Add to Cart" }).click();
  await nav.getByRole("link", { name: "Cart, 1 item", exact: true }).click();
  await expect(page.getByRole("button", { name: "-", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "+", exact: true }).click();
  await expect(page.getByText("Refactor Rex x2", { exact: true })).toBeVisible();

  await signOut(page);
  const neighbor = await signUp(page);
  await nav.getByRole("link", { name: "Cart, 0 items" }).click();
  await expect(page.getByRole("heading", { name: "Your cart is empty" })).toBeVisible();
  await nav.getByRole("link", { name: "Favorites" }).click();
  await expect(page.getByText("You haven't favorited any personas yet.")).toBeVisible();

  await signOut(page);
  await nav.getByRole("link", { name: "Sign in" }).click();
  await submitLogin(page, shopper.username, shopper.password);
  await nav.getByRole("link", { name: "Favorites" }).click();
  await expect(page.getByRole("heading", { name: "Refactor Rex" })).toBeVisible();
  const ordersLink = nav.getByRole("link", { name: "Orders", exact: true });
  await ordersLink.click();
  await expect(page.getByText("You haven’t placed any orders yet.")).toBeVisible();
  await nav.getByRole("link", { name: "Cart, 2 items" }).click();
  await expect(page.getByText("Refactor Rex x2", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Proceed to Checkout" }).click();
  await page.getByLabel("Full Name").fill("Regression Shopper");
  await page.getByLabel("Email", { exact: true }).fill(shopper.email);

  const placed = page.waitForResponse(
    (res) => res.url().endsWith("/checkout") && res.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Place Order" }).click();
  const response = await placed;
  expect(response.status()).toBe(201);
  const order = await response.json();
  expect(order).toMatchObject({
    userId: shopper.id,
    customerEmail: shopper.email,
    total: 99.98,
    items: [{ persona: { name: "Refactor Rex" }, quantity: 2 }],
  });
  await expect(page.getByRole("heading", { name: "Order Confirmed!" })).toBeVisible();
  await expect(page.getByText(order.id, { exact: true })).toBeVisible();
  await expect(page.getByText("$99.98", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "View your orders" }).click();
  await expect(page).toHaveURL(/\/orders$/);
  await expect(page.getByRole("heading", { name: order.id, exact: true })).toBeVisible();
  await expect(page.getByText("Qty 2 × $49.99")).toBeVisible();
  await expect(page.getByText("$99.98", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: order.id, exact: true })).toBeVisible();
  await nav.getByRole("link", { name: "Cart, 0 items" }).click();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Your cart is empty" })).toBeVisible();

  await signOut(page);
  await nav.getByRole("link", { name: "Sign in" }).click();
  await submitLogin(page, neighbor.username, neighbor.password);
  await ordersLink.click();
  await expect(page.getByText("You haven’t placed any orders yet.")).toBeVisible();
  await expect(page.getByRole("heading", { name: order.id, exact: true })).toHaveCount(0);
});

test("a guest can filter the catalog and see the same price on the card and detail page", async ({ page }) => {
  const privateRequests: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (request.resourceType() === "fetch" && ["/cart", "/favorites"].includes(path)) {
      privateRequests.push(path);
    }
  });
  await page.goto("/?minPrice=invalid&specialty=Design");
  const priya = page.getByRole("link", { name: /Pixel Perfect Priya/ });
  const rex = page.getByRole("link", { name: /Refactor Rex/ });
  await expect(priya).toBeVisible();
  await expect(rex).toHaveCount(0);
  await page.getByRole("button", { name: "Engineering", exact: true }).click();
  await expect(rex).toContainText("$49.99/mo");
  await expect(priya).toHaveCount(0);
  const gradientIds = await page.locator("linearGradient").evaluateAll((nodes) => nodes.map((n) => n.id));
  expect(gradientIds.length).toBeGreaterThan(1);
  expect(new Set(gradientIds).size).toBe(gradientIds.length);

  await rex.click();
  await expect(page.getByText("$49.99", { exact: true })).toBeVisible();
  await expect(page.getByText(/to add to cart or save as favorite/)).toBeVisible();
  expect(privateRequests).toEqual([]);
});

test("double-clicking Remove sends one DELETE and updates both favorites views", async ({ page }) => {
  await signUp(page);
  await page.goto("/personas/p-001");
  await page.getByRole("button", { name: "Save to favorites" }).click();
  await expect(page.getByRole("button", { name: "Remove from favorites" })).toBeEnabled();
  await page.getByRole("link", { name: "Favorites", exact: true }).click();
  const remove = page.getByRole("button", { name: "Remove from favorites" });
  const pending = Promise.withResolvers<void>();
  let deletions = 0;
  await page.route("**/favorites/p-001", async (route) => {
    if (route.request().method() === "DELETE") {
      deletions++;
      await pending.promise;
    }
    await route.continue();
  });
  try {
    await remove.dblclick();
    await expect(remove).toBeDisabled();
  } finally {
    pending.resolve();
  }
  await expect(page.getByText("You haven't favorited any personas yet.")).toBeVisible();
  expect(deletions).toBe(1);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.goBack();
  await expect(page.getByRole("button", { name: "Save to favorites" })).toHaveAttribute("aria-pressed", "false");
});

test("a shopper can retry session and cart failures without signing in again", async ({ page }) => {
  const shopper = await signUp(page);
  await page.getByRole("link", { name: "Cart, 0 items" }).click();
  await expect(page.getByRole("heading", { name: "Your cart is empty" })).toBeVisible();
  const profileURL = "**/auth/me";
  const cartURL = "http://localhost:3001/cart";
  const outage = { status: 503, json: { error: "Temporarily unavailable" } };
  await page.route(profileURL, (route) => route.fulfill(outage));
  await page.route(cartURL, (route) => route.fulfill(outage));
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Couldn’t restore your session");
  await expect(page.getByRole("link", { name: "Sign in", exact: true })).toHaveCount(0);

  await page.unroute(profileURL);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("navigation").getByText(shopper.username, { exact: true })).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("Couldn’t load your cart");
  await expect(page.getByRole("heading", { name: "Your cart is empty" })).toHaveCount(0);
  await page.unroute(cartURL);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { name: "Your cart is empty" })).toBeVisible();
});

test("the cart and persona page enforce the per-persona quantity limit", async ({ page }) => {
  await signUp(page);
  await page.goto("/personas/p-001");

  // Seed a full cart through the normal add endpoint without clicking 99 times.
  await page.route("**/cart", (route) => {
    if (route.request().method() !== "POST") return route.continue();
    return route.continue({ postData: { personaId: "p-001", quantity: 99 } });
  });
  await page.getByRole("button", { name: "Add to Cart" }).click();
  await expect(page.getByRole("button", { name: "Limit of 99 reached" })).toBeDisabled();
  await page.unroute("**/cart");

  await page.getByRole("link", { name: "Cart, 99 items", exact: true }).click();
  const increase = page.getByRole("button", { name: "+", exact: true });
  await expect(increase).toBeDisabled();
  await page.getByRole("button", { name: "-", exact: true }).click();
  await expect(increase).toBeEnabled();
  await increase.click();
  await expect(increase).toBeDisabled();
  await expect(page.getByText("Refactor Rex x99", { exact: true })).toBeVisible();
});

test("orders supports guest access prompts, mobile navigation, and retry after a failed load", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  const ordersURL = "http://localhost:3001/orders";
  const requests: string[] = [];
  page.on("request", (request) => {
    if (request.url() === ordersURL) requests.push(request.url());
  });
  await page.goto("/orders");
  const ordersLink = page.getByRole("navigation").getByRole("link", { name: "Orders", exact: true });
  await expect(ordersLink).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Sign in to view your orders" })).toBeVisible();
  expect(requests).toHaveLength(0);

  await signUp(page);
  await page.route(ordersURL, (route) => route.fulfill({ status: 503, json: { error: "Temporarily unavailable" } }));
  await expect(ordersLink).toBeInViewport();
  await ordersLink.click();
  await expect(page.getByRole("alert")).toContainText("Couldn’t load your orders.");
  await page.unroute(ordersURL);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("You haven’t placed any orders yet.")).toBeVisible();
});
