import { expect, test } from "@playwright/test";

// Smoke test of the fixture web build: the frame and its tabs, the example form, the theme switch, and the sign-in screen.

test("home screen in fixture mode", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await expect(page.getByTestId("home-screen")).toBeVisible();
  await expect(page.getByTestId("header-title")).toHaveText("Home");
  await expect(page.getByTestId("home-status")).toHaveText(/Fixture mode/);
  await page.getByTestId("tab-settings").click();
  await expect(page.getByTestId("header-title")).toHaveText("Settings");
  await expect(page.getByTestId("home-sign-out")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("the example form refuses an empty name and saves a name", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("home-save").click();
  await expect(page.getByTestId("field-name-error")).toHaveText("Write a name");
  await page.getByTestId("field-name").fill("Ada");
  await page.getByTestId("home-save").click();
  await expect(page.getByTestId("toast")).toHaveText("Saved Ada");
  await expect(page.getByTestId("field-name")).toHaveValue("");
});

test("light or dark follows the choice", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("tab-settings").click();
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
