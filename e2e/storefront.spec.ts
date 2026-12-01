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
  await page.getByRole("button", { name: "+", exact: true }).click();
  await expect(page.getByText("Refactor Rex x2", { exact: true })).toBeVisible();

  await signOut(page);
  await signUp(page);
  await nav.getByRole("link", { name: "Cart, 0 items" }).click();
  await expect(page.getByRole("heading", { name: "Your cart is empty" })).toBeVisible();
  await nav.getByRole("link", { name: "Favorites" }).click();
  await expect(page.getByText("You haven't favorited any personas yet.")).toBeVisible();

  await signOut(page);
  await nav.getByRole("link", { name: "Sign in" }).click();
  await submitLogin(page, shopper.username, shopper.password);
  await nav.getByRole("link", { name: "Favorites" }).click();
  await expect(page.getByRole("heading", { name: "Refactor Rex" })).toBeVisible();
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
  await nav.getByRole("link", { name: "Cart, 0 items" }).click();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Your cart is empty" })).toBeVisible();
});
