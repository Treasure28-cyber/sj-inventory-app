import { expect, test } from "@playwright/test";

test("asks the user to sign in again after an expired session", async ({ page }) => {
  await page.goto("/login?reason=session");
  await expect(page.getByRole("status")).toHaveText("Please sign in again.");
  await expect(page.getByLabel("Email address")).toBeVisible();
  await expect(page.locator("#password")).toBeVisible();
});
