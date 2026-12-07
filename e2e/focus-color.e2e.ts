import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, devices, expect, test, webkit, type Browser, type Page } from "@playwright/test";

function executable(candidates: string[], fallback: string) {
  return candidates.find(existsSync) ?? fallback;
}

function chromeExecutable() {
  return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ?? executable([
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  ], "");
}

function webkitExecutable() {
  if (process.env.PLAYWRIGHT_WEBKIT_EXECUTABLE_PATH) return process.env.PLAYWRIGHT_WEBKIT_EXECUTABLE_PATH;
  const base = process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, "ms-playwright") : "";
  const candidates = base && existsSync(base)
    ? readdirSync(base).filter((name) => name.startsWith("webkit-")).sort().reverse().map((name) => join(base, name, "Playwright.exe"))
    : [];
  return executable(candidates, "");
}

async function focusRequiredSelect(page: Page) {
  await page.goto("/login");
  await page.evaluate(() => {
    const select = document.createElement("select");
    select.id = "required-focus-check";
    select.required = true;
    select.className = "h-12 w-full rounded-xl border border-border bg-white px-3";
    select.innerHTML = '<option value="" disabled selected>Choose client</option>';
    document.body.append(select);
    select.focus();
  });
  await expect(page.locator("#required-focus-check")).toBeFocused();
}

async function expectBlueFocus(page: Page) {
  const focus = await page.locator("#required-focus-check").evaluate((element) => {
    const styles = getComputedStyle(element);
    return {
      focused: element.matches(":focus"),
      outline: styles.outlineColor,
      ring: styles.boxShadow,
      border: styles.borderColor,
    };
  });
  expect(focus.focused).toBe(true);
  expect(`${focus.outline} ${focus.ring} ${focus.border}`).toContain("37, 99, 235");
  expect(`${focus.outline} ${focus.ring} ${focus.border}`).not.toMatch(/220, 38, 38|185, 28, 28/);
}

test("required select focus stays blue in desktop Chrome and iPhone WebKit", async () => {
  test.setTimeout(60_000);
  const chromePath = chromeExecutable();
  const webkitPath = webkitExecutable();
  const browsers: Browser[] = [];
  try {
    const chrome = await chromium.launch({ ...(chromePath ? { executablePath: chromePath } : {}), headless: true });
    browsers.push(chrome);
    const desktopContext = await chrome.newContext({ baseURL: "http://127.0.0.1:3100" });
    const desktopPage = await desktopContext.newPage();
    await focusRequiredSelect(desktopPage);
    await expectBlueFocus(desktopPage);
    await desktopContext.close();

    const browser = await webkit.launch({ ...(webkitPath ? { executablePath: webkitPath } : {}), headless: true });
    browsers.push(browser);
    const context = await browser.newContext({ ...devices["iPhone 13"], baseURL: "http://127.0.0.1:3100" });
    const mobilePage = await context.newPage();
    await focusRequiredSelect(mobilePage);
    await expectBlueFocus(mobilePage);
    await context.close();
  } finally {
    await Promise.all(browsers.map((browser) => browser.close()));
  }
});
