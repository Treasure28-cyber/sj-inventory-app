import { expect, test } from "@playwright/test";

test("logs in, records an In and Out, and verifies daily closing", async ({ page }) => {
  await page.goto("/login", { waitUntil: "domcontentloaded" });
  await expect(page.getByLabel("Email address")).toBeVisible();
  await page.getByLabel("Email address").fill("owner@example.com");
  await page.getByLabel("Password").fill("test-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL("http://127.0.0.1:3100/");

  await page.goto("/record");
  await expect(page.getByRole("heading", { name: "Record a movement" })).toBeVisible();
  await expect(page.locator("#client")).toHaveValue("33333333-3333-4333-8333-333333333333");
  await page.locator("#client").selectOption("33333333-3333-4333-8333-333333333333");
  await page.getByRole("button", { name: /Test Item/ }).click();
  await page.locator("#quantity").fill("10");
  await page.getByRole("button", { name: "Save movement" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved on this device" })).toBeVisible();

  await page.getByRole("button", { name: "Out", exact: true }).click();
  await page.getByRole("button", { name: /Test Item/ }).click();
  await page.locator("#quantity").fill("4");
  await page.locator("#destination").fill("Lagos Depot");
  await page.getByRole("button", { name: "Save movement" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved on this device" })).toBeVisible();

  await page.goto("/reports");
  await expect(page.getByRole("heading", { name: "Daily closing" })).toBeVisible();
  const reportRow = page.locator("tbody tr").filter({ hasText: "Test Item" });
  await expect(reportRow).toBeVisible();
  await expect(reportRow.locator("td").nth(1)).toHaveText("0");
  await expect(reportRow.locator("td").nth(2)).toHaveText("10");
  await expect(reportRow.locator("td").nth(3)).toHaveText("4");
  await expect(reportRow.locator("td").nth(4)).toHaveText("6");
});
