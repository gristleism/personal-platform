import { expect, test } from "@playwright/test";

// Smoke test of the fixture web build: the home screen, the theme switch, and the sign-in screen.

test("home screen in fixture mode", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await expect(page.getByTestId("home-screen")).toBeVisible();
  await expect(page.getByRole("heading")).toBeVisible();
  await expect(page.getByTestId("home-status")).toHaveText(/Fixture mode/);
  await expect(page.getByTestId("home-sign-out")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("light or dark follows the choice", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("home-theme-dark").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByTestId("home-theme-light").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});

test("?signin=1 shows the pairing code screen (offline in the fixture build)", async ({ page }) => {
  await page.goto("/?signin=1");
  await expect(page.getByTestId("sign-in-screen")).toBeVisible();
  await expect(page.getByTestId("pairing-code")).toBeVisible();
  await page.getByTestId("token-toggle").click();
  await expect(page.getByTestId("token-input")).toBeVisible();
});

test("?signin=1&apple=1 leads with Sign in with Apple", async ({ page }) => {
  await page.goto("/?signin=1&apple=1");
  await expect(page.getByTestId("apple-button")).toBeVisible();
  await expect(page.getByTestId("pairing-code")).toHaveCount(0);
  await page.getByTestId("use-code").click();
  await expect(page.getByTestId("pairing-code")).toBeVisible();
});
