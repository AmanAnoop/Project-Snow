import { defineConfig, devices } from "@playwright/test";
import { parseLoopbackOrigin } from "./scripts/seed-test-chapter.mjs";

/**
 * Browser tests against the local fake chapter (#334). They run in GitHub's
 * checks, where a fresh local Supabase is seeded first:
 *
 *   SEED_TEST_PASSWORD=... node scripts/seed-test-chapter.mjs --local --full
 *   npm run build && npm run test:e2e
 *
 * They refuse any app or database that isn't on this machine.
 */
const app = parseLoopbackOrigin(process.env.E2E_APP_URL ?? "http://127.0.0.1:3000");
const database = parseLoopbackOrigin(process.env.NEXT_PUBLIC_SUPABASE_URL);
const problems = [...app.problems, ...database.problems];
if (process.env.VERCEL || !app.origin || problems.length > 0) {
  throw new Error(`Browser tests only run against a local app and database. ${problems.join(" ")}`);
}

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
  use: { baseURL: app.origin, channel: process.env.PLAYWRIGHT_CHANNEL, trace: "retain-on-failure", screenshot: "only-on-failure", timezoneId: "America/Chicago", locale: "en-US" },
  // The size most members use.
  projects: [{ name: "phone", use: { ...devices["Pixel 7"], viewport: { width: 390, height: 844 } } }],
  webServer: {
    command: `npm run start -- --hostname 127.0.0.1 --port ${new URL(app.origin).port || "80"}`,
    url: `${app.origin}/login`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
