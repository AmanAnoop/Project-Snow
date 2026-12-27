import { defineConfig, devices } from "@playwright/test";
import { parseLoopbackOrigin } from "./scripts/seed-test-chapter.mjs";

/**
 * Browser tests against the local fake chapter (#334). They run in GitHub's
 * checks, where a fresh local Supabase is seeded first:
 *
 *   SEED_TEST_PASSWORD=... node scripts/seed-test-chapter.mjs --local --full
 *   npm run test:e2e
 *
 * They refuse any app or database that isn't on this machine. Each run builds
 * and starts the app itself, and nothing in it can reach anything but the app
 * and that database: the build and the server load tests/e2e/guard/only-local.mjs,
 * and every browser goes through tests/e2e/guard/gate.mjs.
 */
const app = parseLoopbackOrigin(process.env.E2E_APP_URL ?? "http://127.0.0.1:3000");
const database = parseLoopbackOrigin(process.env.NEXT_PUBLIC_SUPABASE_URL);
const problems = [...app.problems, ...database.problems];
if (process.env.VERCEL || !app.origin || problems.length > 0) {
  throw new Error(`Browser tests only run against a local app and database. ${problems.join(" ")}`);
}

const port = new URL(app.origin).port || "80";
const GATE = "http://127.0.0.1:4590";
const env = { E2E_ALLOWED: [app.origin, database.origin].join(",") };

export default defineConfig({
  testDir: "tests/e2e",
  // Two at a time: the same machine also runs the app and the database.
  workers: 2,
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  // No second tries: a test that sometimes fails is a bug in the test or the app.
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [["github"], ["list"], ["html", { open: "never" }]] : "list",
  use: { baseURL: app.origin, channel: process.env.PLAYWRIGHT_CHANNEL, trace: "retain-on-failure", screenshot: "only-on-failure", timezoneId: "America/Chicago", locale: "en-US",
    // Playwright sends this machine's own addresses through it too.
    proxy: { server: GATE },
    launchOptions: { args: ["--force-webrtc-ip-handling-policy=disable_non_proxied_udp"] },
  },
  // The size most members use.
  projects: [{ name: "phone", use: { ...devices["Pixel 7"], viewport: { width: 390, height: 844 } } }],
  // Always their own: a server that was already running may have been started without the guard.
  webServer: [
    { command: "node tests/e2e/guard/gate.mjs 4590", url: `${GATE}/ready`, env, reuseExistingServer: false },
    { command: `node tests/e2e/guard/serve.mjs ${port}`, url: `${app.origin}/login`, env, reuseExistingServer: false, timeout: 600_000 },
  ],
});
