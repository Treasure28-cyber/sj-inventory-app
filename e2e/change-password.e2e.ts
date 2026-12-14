import { expect, test } from "@playwright/test";

const activeSessionToken = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIyMjIyMjIyMi0yMjIyLTQyMjItODIyMi0yMjIyMjIyMjIyMjIiLCJleHAiOjE4OTM0NTYwMDAsInJvbGUiOiJhdXRoZW50aWNhdGVkIiwiYXVkIjoiYXV0aGVudGljYXRlZCJ9.mock-signature";

test("changes password, preserves this session and signs out other sessions", async ({ page }) => {
  test.setTimeout(60_000);
  const calls: Array<{ url: string; body: Record<string, unknown>; authorization: string | undefined }> = [];
  const requestUrls: string[] = [];
  const consoleMessages: string[] = [];
  let metadata: Record<string, unknown> = { full_name: "Owner" };
  let passwordTokenCalls = 0;
  page.on("request", (request) => requestUrls.push(request.url()));
  page.on("console", (message) => consoleMessages.push(message.text()));
  await page.addInitScript(() => {
    const user = { id: "22222222-2222-4222-8222-222222222222", email: "owner@example.com", user_metadata: { full_name: "Owner" }, app_metadata: {}, aud: "authenticated", created_at: "2026-01-01T00:00:00Z" };
    localStorage.setItem("sb-127-auth-token", JSON.stringify({ access_token: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIyMjIyMjIyMi0yMjIyLTQyMjItODIyMi0yMjIyMjIyMjIyMjIiLCJleHAiOjE4OTM0NTYwMDAsInJvbGUiOiJhdXRoZW50aWNhdGVkIiwiYXVkIjoiYXV0aGVudGljYXRlZCJ9.mock-signature", refresh_token: "active-refresh", token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user }));
    localStorage.setItem("sj-guide-seen:22222222-2222-4222-8222-222222222222", "1");
  });
  await page.route("**/auth/v1/user", async (route) => {
    if (route.request().method() === "OPTIONS") { await route.continue(); return; }
    if (route.request().method() === "GET") {
      await route.fulfill({ json: { id: "22222222-2222-4222-8222-222222222222", email: "owner@example.com", user_metadata: metadata, app_metadata: {}, aud: "authenticated", created_at: "2026-01-01T00:00:00Z" } });
      return;
    }
    const body = route.request().postDataJSON() as Record<string, unknown>;
    calls.push({ url: route.request().url(), body, authorization: route.request().headers().authorization });
    metadata = { ...metadata, ...(body.data as Record<string, unknown> | undefined) };
    await route.fulfill({ json: { id: "22222222-2222-4222-8222-222222222222", email: "owner@example.com", user_metadata: metadata, app_metadata: {}, aud: "authenticated", created_at: "2026-01-01T00:00:00Z" } });
  });
  await page.route("**/auth/v1/token?grant_type=password", async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    calls.push({ url: route.request().url(), body, authorization: route.request().headers().authorization });
    passwordTokenCalls++;
    await route.fulfill({ json: { access_token: passwordTokenCalls === 1 ? activeSessionToken : "verified-access", refresh_token: passwordTokenCalls === 1 ? "active-refresh" : "verified-refresh", token_type: "bearer", expires_in: 3600, user: { id: "22222222-2222-4222-8222-222222222222", email: "owner@example.com", user_metadata: metadata, app_metadata: {}, aud: "authenticated", created_at: "2026-01-01T00:00:00Z" } } });
  });
  await page.route("**/auth/v1/token?grant_type=refresh_token", async (route) => {
    calls.push({ url: route.request().url(), body: route.request().postDataJSON() as Record<string, unknown>, authorization: route.request().headers().authorization });
    await route.fulfill({ json: { access_token: activeSessionToken, refresh_token: "active-refresh", token_type: "bearer", expires_in: 3600, user: { id: "22222222-2222-4222-8222-222222222222", email: "owner@example.com", user_metadata: metadata, app_metadata: {}, aud: "authenticated", created_at: "2026-01-01T00:00:00Z" } } });
  });
  await page.route("**/auth/v1/logout?scope=others", async (route) => {
    calls.push({ url: route.request().url(), body: {}, authorization: route.request().headers().authorization });
    await route.fulfill({ status: 204, body: "" });
  });
  await page.goto("/login");
  await page.getByLabel("Email address").fill("owner@example.com");
  await page.locator("#password").fill("temporary-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL("http://127.0.0.1:3100/");
  await expect(page.getByText("Please set your own password.")).toBeVisible();
  await page.goto("/settings");
  await page.locator("#current-password").fill("temporary-password");
  await page.locator("#new-password").fill("my-new-secure-password");
  await page.locator("#confirm-password").fill("my-new-secure-password");
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Password changed. Other devices have been signed out." })).toBeVisible();
  expect(calls.filter((call) => call.url.includes("grant_type=password")).length).toBe(2);
  expect(calls.some((call) => call.url.includes("grant_type=password") && call.body.password === "temporary-password")).toBe(true);
  expect(calls.some((call) => call.url.endsWith("/auth/v1/user") && call.body.password === "my-new-secure-password")).toBe(true);
  expect(metadata.password_changed_at).toBeTruthy();
  expect(calls.some((call) => call.url.includes("scope=others"))).toBe(true);
  expect(calls.some((call) => call.url.endsWith("/auth/v1/user") && call.body.password === "my-new-secure-password" && call.authorization === `Bearer ${activeSessionToken}`)).toBe(true);
  expect(calls.some((call) => call.url.includes("scope=others") && call.authorization === `Bearer ${activeSessionToken}`)).toBe(true);
  await expect(page).toHaveURL("http://127.0.0.1:3100/settings");
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await page.goto("/");
  await expect(page).toHaveURL("http://127.0.0.1:3100/");
  await expect(page.getByText("Please set your own password.")).toHaveCount(0);
  for (const secret of ["temporary-password", "my-new-secure-password"]) {
    expect(requestUrls.some((url) => url.includes(secret))).toBe(false);
    expect(consoleMessages.join("\n")).not.toContain(secret);
    await expect(page.getByText(secret, { exact: false })).toHaveCount(0);
  }
  const queueText = await page.evaluate(async () => {
    const databases = await indexedDB.databases();
    const contents: unknown[] = [];
    for (const databaseInfo of databases) {
      if (!databaseInfo.name) continue;
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(databaseInfo.name!);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      for (const storeName of [...database.objectStoreNames]) {
        const values = await new Promise<unknown>((resolve, reject) => {
          const request = database.transaction(storeName, "readonly").objectStore(storeName).getAll();
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        contents.push(values);
      }
      database.close();
    }
    return JSON.stringify(contents);
  });
  expect(queueText).not.toContain("temporary-password");
  expect(queueText).not.toContain("my-new-secure-password");
});
