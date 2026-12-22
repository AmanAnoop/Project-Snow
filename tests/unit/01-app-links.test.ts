import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getPublicAppOrigin, publicAppUrl } from "@/lib/supabase/public-config";

const NAMES = ["NEXT_PUBLIC_APP_URL", "APP_URL", "VERCEL_PROJECT_PRODUCTION_URL", "VERCEL_URL"];
beforeEach(() => { for (const n of NAMES) vi.stubEnv(n, ""); vi.stubEnv("NODE_ENV", "production"); });
afterEach(() => vi.unstubAllEnvs());

describe("links to the app", () => {
  it("uses the configured address first", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.example.org/");
    expect(publicAppUrl("/payments?success=1", "https://other.test")).toBe("https://app.example.org/payments?success=1");
  });

  it.each(["undefined", "null", "http://localhost:3000", "http://127.0.0.1:3000", "http://[::1]:3000", "not a url", "javascript:alert(1)"])(
    "skips a bad configured address (%s)", (bad) => {
      vi.stubEnv("NEXT_PUBLIC_APP_URL", bad);
      vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "touse.example");
      expect(publicAppUrl("/tasks")).toBe("https://touse.example/tasks");
      expect(publicAppUrl("/tasks", "https://caller.example")).toBe("https://caller.example/tasks");
    });

  it("prefers the caller's address to the deployment's", () => {
    vi.stubEnv("VERCEL_URL", "touse-abc123.vercel.app");
    expect(getPublicAppOrigin("https://touse.example")).toBe("https://touse.example");
  });

  it("accepts an address saved without https", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "touse.example");
    expect(getPublicAppOrigin()).toBe("https://touse.example");
  });

  it("stops rather than sending a broken link in production", () => {
    expect(getPublicAppOrigin()).toBe("");
    expect(() => publicAppUrl("/tasks")).toThrow();
  });

  it.each([
    "http://localhost:3000", "https://localhost", "http://localhost.:3000", "http://app.localhost", "http://127.0.0.1:3000", "http://127.1.2.3",
    "http://0.0.0.0:3000", "http://[::1]:3000", "http://[::]:3000", "http://[::ffff:127.0.0.1]", "http://192.168.1.20:3000", "http://10.0.0.5",
    "http://172.16.0.1", "http://169.254.1.1", "http://macbook.local:3000",
  ])("gives no link in production when every address is local (%s)", (local) => {
    for (const name of NAMES) vi.stubEnv(name, local);
    expect(getPublicAppOrigin(local)).toBe("");
    expect(() => publicAppUrl("/tasks", local)).toThrow("NEXT_PUBLIC_APP_URL");
  });

  it("does not mistake a real address for a local one", () => {
    for (const real of ["https://localhost.example.org", "https://10.example.org", "https://172.32.0.1", "https://local.example.org"]) {
      vi.stubEnv("NEXT_PUBLIC_APP_URL", real);
      expect(getPublicAppOrigin()).toBe(real);
    }
  });

  it("works on a developer's machine with nothing set", () => {
    vi.stubEnv("NODE_ENV", "development");
    expect(publicAppUrl("/tasks")).toBe("http://localhost:3000/tasks");
    expect(getPublicAppOrigin("http://localhost:4000")).toBe("http://localhost:4000");
  });

  it("keeps a developer's links on their own machine", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "http://localhost:3000");
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "touse.example");
    expect(getPublicAppOrigin("http://localhost:3000")).toBe("http://localhost:3000");
  });

  it("only builds links inside the app", () => {
    for (const bad of ["//evil.test", "https://evil.test", "tasks", "/\\evil.test", "undefined"]) {
      expect(() => publicAppUrl(bad, "https://touse.example"), bad).toThrow();
    }
  });
});

/**
 * Files that still read the address themselves. Each belongs to another
 * agent, who should switch it to publicAppUrl(). Never add to this list;
 * a file that has been switched can stay listed without failing.
 */
const NOT_YET_SWITCHED = new Set([
  "app/api/cron/forms-due/route.ts",
  "app/api/events/[id]/chapter-qr/route.ts",
  "app/api/events/invites/route.ts",
  "lib/email.ts",
  "lib/plaid.ts",
  "lib/pnm-invite.ts",
  "lib/stripe-connect.ts",
  "lib/stripe.ts",
  "lib/task-sms.ts",
]);

it("no new file builds app links from the raw setting or localhost", () => {
  const root = path.resolve(__dirname, "../..");
  const files = ["app", "components", "hooks", "lib"].flatMap((dir) =>
    readdirSync(path.join(root, dir), { recursive: true, encoding: "utf8" })
      .filter((f) => /\.tsx?$/.test(f)).map((f) => path.join(dir, f)));
  const offenders = files.filter((f) =>
    f !== "lib/supabase/public-config.ts" && !NOT_YET_SWITCHED.has(f)
    && /process\.env\.(NEXT_PUBLIC_APP_URL|VERCEL_URL|VERCEL_PROJECT_PRODUCTION_URL)|https?:\/\/localhost/.test(readFileSync(path.join(root, f), "utf8")));
  expect(files.length).toBeGreaterThan(300);
  expect(offenders).toEqual([]);
});
