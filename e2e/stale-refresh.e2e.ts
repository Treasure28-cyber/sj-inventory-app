import { expect, test, type Page, type Route } from "@playwright/test";

async function signIn(page: Page) {
  await page.addInitScript(() => localStorage.setItem("sj-guide-seen:22222222-2222-4222-8222-222222222222", "1"));
  await page.route("**/auth/v1/token*", async (route) => {
    if (route.request().method() === "OPTIONS") return route.continue();
    const now = new Date().toISOString();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        access_token: "e2e-access-token",
        refresh_token: "e2e-refresh-token",
        token_type: "bearer",
        expires_in: 3600,
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: { id: "22222222-2222-4222-8222-222222222222", aud: "authenticated", role: "authenticated", email: "owner@example.com", app_metadata: { provider: "email", providers: ["email"] }, user_metadata: {}, created_at: now },
      }),
    });
  });
  await page.goto("/login");
  await page.getByLabel("Email address").fill("owner@example.com");
  await page.locator("#password").fill("test-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL("http://127.0.0.1:3100/");
  await expect(page.getByText("Inventory today")).toBeVisible();
  await expect(page.getByText("Cannot confirm deliveries")).toHaveCount(0);
}

function controlRefresh(page: Page, table: string) {
  let mode: "pass" | "hold" | "fail" = "pass";
  let held: Promise<void> | null = null;
  let resolveHeld: (() => void) | null = null;
  let started: Promise<void> | null = null;
  let resolveStarted: (() => void) | null = null;
  let failed: Promise<void> | null = null;
  let resolveFailed: (() => void) | null = null;
  const routeHandler = async (route: Route) => {
    if (route.request().method() === "OPTIONS") return route.continue();
    if (mode === "hold") {
      resolveStarted?.();
      await held;
      await route.continue();
    } else if (mode === "fail") {
      await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ code: "XX000", message: "test refresh failure", details: null, hint: null }) });
      resolveFailed?.();
    } else {
      await route.continue();
    }
  };
  void page.route(`**/rest/v1/${table}*`, routeHandler);
  return {
    hold() {
      mode = "hold";
      held = new Promise((resolve) => { resolveHeld = resolve; });
      started = new Promise((resolve) => { resolveStarted = resolve; });
      failed = new Promise((resolve) => { resolveFailed = resolve; });
    },
    fail() { mode = "fail"; },
    pass() {
      mode = "pass";
      resolveHeld?.();
    },
    async waitUntilHeld() { await started; },
    async waitUntilFailed() { await failed; },
  };
}

test("History keeps loaded rows during background refresh and after a failed refresh", async ({ page }) => {
  const refresh = controlRefresh(page, "movement_entry_times");
  const today = new Date().toISOString().slice(0, 10);
  const previousDay = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  await signIn(page);
  await page.goto("/history");
  await expect(page.getByText("Loading your movement history…")).toHaveCount(0);
  await expect(page.locator("tbody tr").filter({ hasText: "Test Item" })).toHaveCount(1);
  await page.getByRole("button", { name: "Date" }).click();

  refresh.hold();
  const heldResponse = page.waitForResponse((response) => response.url().includes("/rest/v1/movement_entry_times") && response.status() === 200);
  await page.getByLabel("From date").fill(previousDay);
  await refresh.waitUntilHeld();
  await expect(page.locator("tbody tr").filter({ hasText: "Test Item" })).toHaveCount(1);
  refresh.pass();
  await heldResponse;

  refresh.fail();
  await page.getByLabel("From date").fill(today);
  await refresh.waitUntilFailed();
  const notice = page.getByTestId("stale-data-notice");
  await expect(notice).toContainText("Showing the last loaded data. Couldn't refresh.");
  await expect(page.locator("tbody tr").filter({ hasText: "Test Item" })).toHaveCount(1);

  refresh.pass();
  await notice.getByRole("button", { name: "Try again" }).click();
  await expect(notice).toHaveCount(0);
  await expect(page.getByText("Test Item").first()).toBeVisible();
});

test("Close Day keeps rider rows during background refresh and after a failed refresh", async ({ page }) => {
  const refresh = controlRefresh(page, "dispatch_run_lines");
  await signIn(page);
  await page.goto("/settlements");
  await expect(page.getByText("Test Rider dispatches")).toBeVisible();
  await expect(page.getByText("Test Item · 3 units out")).toBeVisible();
  await expect(page.getByText("Loading dispatches…")).toHaveCount(0);

  refresh.hold();
  const heldResponse = page.waitForResponse((response) => response.url().includes("/rest/v1/dispatch_run_lines") && response.status() === 200);
  await page.evaluate(() => window.dispatchEvent(new Event("sj-inventory-updated")));
  await refresh.waitUntilHeld();
  await expect(page.getByText("Test Item · 3 units out")).toBeVisible();
  refresh.pass();
  await heldResponse;

  refresh.fail();
  await page.evaluate(() => window.dispatchEvent(new Event("sj-inventory-updated")));
  await refresh.waitUntilFailed();
  const notice = page.getByTestId("stale-data-notice");
  await expect(notice).toContainText("Showing the last loaded data. Couldn't refresh.");
  await expect(page.getByText("Test Item · 3 units out")).toBeVisible();

  refresh.pass();
  await notice.getByRole("button", { name: "Try again" }).click();
  await expect(notice).toHaveCount(0);
  await expect(page.getByText("Test Item · 3 units out")).toBeVisible();
});
