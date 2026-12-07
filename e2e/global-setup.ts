import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { join } from "node:path";

const root = process.cwd();

function start(args: string[], env: NodeJS.ProcessEnv = process.env) {
  const child = spawn(process.execPath, args, {
    cwd: root,
    env,
    stdio: "ignore",
    windowsHide: true,
  });
  child.on("error", (error) => console.error("Playwright server failed to start:", error));
  return child;
}

async function waitUntilReady(child: ChildProcess, url: string) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Playwright server exited before ${url} became ready.`);
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // The server is still starting.
    }
    await delay(250);
  }
  throw new Error(`Timed out waiting for ${url}.`);
}

async function stop(child: ChildProcess) {
  if (child.exitCode !== null || !child.pid) return;
  const exited = once(child, "exit").catch(() => undefined);
  if (process.platform === "win32") {
    const killer = spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    await once(killer, "close").catch(() => undefined);
  } else {
    child.kill("SIGTERM");
  }
  await Promise.race([exited, delay(5_000)]);
  if (child.exitCode === null) child.kill();
}

export default async function globalSetup() {
  const mock = start([join(root, "tests", "mock-supabase.mjs")]);
  const app = start([join(root, "node_modules", "next", "dist", "bin", "next"), "start", "--hostname", "127.0.0.1", "--port", "3100"], {
    ...process.env,
    NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "e2e-anon-key",
    SUPABASE_SECRET_KEY: "e2e-service-key",
    CRON_SECRET: "e2e-cron-secret",
  });
  try {
    await waitUntilReady(mock, "http://127.0.0.1:54321/health");
    await waitUntilReady(app, "http://127.0.0.1:3100/login");
  } catch (error) {
    await Promise.all([stop(app), stop(mock)]);
    throw error;
  }
  return async () => {
    await Promise.all([stop(app), stop(mock)]);
  };
}
