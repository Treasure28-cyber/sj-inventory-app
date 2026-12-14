import { expect, test } from "@playwright/test";

test("new user can skip the guide, it stays dismissed, and Settings can reopen it", async ({ page }) => {
  test.setTimeout(60_000);
  let metadata: Record<string, unknown> = {};
  await page.addInitScript(() => localStorage.removeItem("sj-guide-seen:22222222-2222-4222-8222-222222222222"));
  await page.route("**/auth/v1/token?grant_type=password", async (route) => {
    const request = route.request().postDataJSON() as { email: string; password: string };
    if (request.email !== "owner@example.com" || request.password !== "test-password") {
      await route.fulfill({ status: 400, json: { error: "invalid_grant", error_description: "Invalid login credentials" } });
      return;
    }
    await route.fulfill({ json: { access_token: "e2e-access-token", refresh_token: "e2e-refresh-token", token_type: "bearer", expires_in: 3600, user: { id: "22222222-2222-4222-8222-222222222222", email: "owner@example.com", user_metadata: metadata, app_metadata: { provider: "email", providers: ["email"] }, aud: "authenticated", created_at: "2026-01-01T00:00:00Z" } } });
  });
  await page.route("**/auth/v1/user", async (route) => {
    if (route.request().method() === "OPTIONS") { await route.continue(); return; }
    if (route.request().method() !== "GET") metadata = { ...metadata, ...(route.request().postDataJSON() as { data?: Record<string, unknown> }).data };
    await route.fulfill({ json: { id: "22222222-2222-4222-8222-222222222222", email: "owner@example.com", user_metadata: metadata, app_metadata: { provider: "email", providers: ["email"] }, aud: "authenticated", created_at: "2026-01-01T00:00:00Z" } });
  });

  await page.goto("/login");
  await page.getByLabel("Email address").fill("owner@example.com");
  await page.locator("#password").fill("test-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  const guide = page.getByRole("dialog");
  await expect(guide).toBeVisible();
  await expect(guide).toContainText("Bring goods in");
  await page.getByRole("button", { name: "Skip" }).click();
  await expect(guide).toHaveCount(0);
  await expect.poll(() => metadata.guide_seen).toBe(true);

  await page.reload();
  await expect(guide).toHaveCount(0);
  await page.goto("/settings");
  await page.getByRole("button", { name: "Show the guide again" }).click();
  await expect(page.getByRole("dialog")).toContainText("Bring goods in");
});
