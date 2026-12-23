import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SEED_OWNER_MARK,
  SeedStopped,
  createGuardedFetch,
  findAccountOwnershipProblems,
  main,
  parseLoopbackOrigin,
  plannedLogins,
  sanitizeErrorMessage,
} from "@/scripts/seed-test-chapter.mjs";

// All offline: every request goes to a fake fetch, never the network.

function jwt(payload: Record<string, unknown>): string {
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${enc({ alg: "HS256", typ: "JWT" })}.${enc(payload)}.signature`;
}

const ORIGIN = "http://127.0.0.1:54321";
const LOCAL_KEY = jwt({ iss: "supabase-demo", role: "service_role" });
const ENV = {
  SUPABASE_URL: ORIGIN,
  SUPABASE_SERVICE_ROLE_KEY: LOCAL_KEY,
  SEED_TEST_PASSWORD: "local-only-test-pass",
};

type Call = { url: string; method: string; redirect?: string; body?: string };

function fakeFetch(respond: (url: URL, method: string) => Response) {
  const calls: Call[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    calls.push({ url: href, method, redirect: init?.redirect, body: typeof init?.body === "string" ? init.body : undefined });
    return respond(new URL(href), method);
  });
  return { fn: fn as unknown as typeof fetch, calls };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const writes = (calls: Call[]) => calls.filter((c) => c.method !== "GET" && c.method !== "HEAD");

/** Captures everything printed, so tests can check nothing raw leaks out. */
function captureOutput() {
  const out: string[] = [];
  const push = (...a: unknown[]) => void out.push(a.map((x) => (x instanceof Error ? `${x.message}\n${x.stack}` : String(x))).join(" "));
  vi.spyOn(console, "log").mockImplementation(push);
  vi.spyOn(console, "error").mockImplementation(push);
  vi.spyOn(console, "warn").mockImplementation(push);
  return () => out.join("\n");
}

function expectCleanOutput(text: string) {
  expect(text).not.toMatch(/eyJ|local-only-test-pass|evil\.example|\bat .*\.(?:m?js|ts):\d+/);
  for (const m of text.match(/\bhttps?:\/\/[^\s)]+/g) ?? []) expect(new URL(m).origin).toBe(ORIGIN);
}

afterEach(() => vi.restoreAllMocks());

describe("bare loopback origin", () => {
  it("accepts only protocol, loopback host and port", () => {
    expect(parseLoopbackOrigin(ORIGIN)).toEqual({ origin: ORIGIN, problems: [] });
    expect(parseLoopbackOrigin(`${ORIGIN}/`).origin).toBe(ORIGIN);
    expect(parseLoopbackOrigin("http://localhost:54321").origin).toBe("http://localhost:54321");
    expect(parseLoopbackOrigin("http://[::1]:54321").origin).toBe("http://[::1]:54321");
  });

  it("refuses a path, query, fragment or credentials", () => {
    for (const url of [
      `${ORIGIN}/rest/v1`,
      `${ORIGIN}/?next=https://evil.example`,
      `${ORIGIN}?`,
      `${ORIGIN}#x`,
      "http://user:pass@127.0.0.1:54321",
      "http://localhost.:54321",
      "http://localhost:54321@evil.example",
    ]) {
      expect(parseLoopbackOrigin(url).origin, url).toBeNull();
    }
  });

  it("does not echo the raw address in its reasons", () => {
    const { problems } = parseLoopbackOrigin("https://secret-project.supabase.co/rest?token=abc");
    expect(problems.join(" ")).not.toMatch(/secret-project|token=abc/);
  });
});

describe("guarded fetch", () => {
  it("sends requests to the origin with redirects turned off", async () => {
    const { fn, calls } = fakeFetch(() => json({ ok: true }));
    const guard = createGuardedFetch(ORIGIN, fn);
    const res = await guard.fetch(`${ORIGIN}/rest/v1/organizations`);
    expect(res.status).toBe(200);
    expect(guard.stopReason()).toBeNull();
    expect(calls).toEqual([{ url: `${ORIGIN}/rest/v1/organizations`, method: "GET", redirect: "manual", body: undefined }]);
  });

  it("refuses any redirect answer", async () => {
    for (const status of [301, 302, 303, 307, 308]) {
      const { fn } = fakeFetch(() => new Response(null, { status, headers: { location: "https://evil.example/" } }));
      const guard = createGuardedFetch(ORIGIN, fn);
      const res = await guard.fetch(`${ORIGIN}/auth/v1/admin/users`);
      expect(res.status).toBe(599);
      expect(guard.stopReason()).toMatch(/redirect/);
    }
  });

  it("refuses to send a request anywhere but the origin", async () => {
    const { fn, calls } = fakeFetch(() => json({}));
    for (const url of [
      "https://evil.example/rest/v1/x",
      "http://127.0.0.1:5432/x",
      "http://localhost:54321/x",
      "http://user:pw@127.0.0.1:54321/x",
    ]) {
      const guard = createGuardedFetch(ORIGIN, fn);
      expect((await guard.fetch(url)).status, url).toBe(599);
      expect(guard.stopReason(), url).toMatch(/not sent/);
    }
    expect(calls).toHaveLength(0);
  });

  it("turns a network failure into a plain stop instead of throwing", async () => {
    const guard = createGuardedFetch(ORIGIN, (async () => {
      throw new Error(`connect ECONNREFUSED with ${LOCAL_KEY}`);
    }) as unknown as typeof fetch);
    expect((await guard.fetch(`${ORIGIN}/x`)).status).toBe(599);
    expect(guard.stopReason()).toMatch(/Could not reach/);
    expect(guard.stopReason()).not.toMatch(/eyJ/);
  });
});

describe("account ownership preflight", () => {
  const emails = plannedLogins().map((l) => l.email);
  const [first, second] = emails;

  it("passes for no matches and for marked seed logins", () => {
    expect(findAccountOwnershipProblems([], emails)).toEqual([]);
    expect(
      findAccountOwnershipProblems(
        [
          { id: "a", email: first, app_metadata: { seed_owner: SEED_OWNER_MARK } },
          { id: "b", email: "someone@else.test", app_metadata: {} },
        ],
        emails,
      ),
    ).toEqual([]);
  });

  it("refuses a matching login without the mark, even with seed user metadata", () => {
    const problems = findAccountOwnershipProblems(
      [
        { id: "a", email: first, app_metadata: {} },
        { id: "b", email: second.toUpperCase(), app_metadata: { seed_owner: "someone-else" } },
      ],
      emails,
    );
    expect(problems).toHaveLength(2);
  });

  it("refuses two logins on one seed email", () => {
    const marked = { app_metadata: { seed_owner: SEED_OWNER_MARK } };
    expect(
      findAccountOwnershipProblems([{ id: "a", email: first, ...marked }, { id: "b", email: first, ...marked }], emails),
    ).toHaveLength(1);
  });
});

describe("sanitized errors", () => {
  it("hides keys, tokens, connection strings and other addresses", () => {
    const message = sanitizeErrorMessage(
      new Error(
        `failed ${LOCAL_KEY} sb_secret_abc123 Bearer xyz postgresql://postgres:pw@127.0.0.1:54322/postgres ` +
          `https://evil.example/path?x=1 and ${ORIGIN}/rest/v1/organizations`,
      ),
      { origin: ORIGIN },
    );
    expect(message).not.toMatch(/eyJ|sb_secret|xyz|postgres:pw|evil\.example|\/rest\/v1/);
    expect(message).toContain(ORIGIN);
  });

  it("removes the key and password in use, whatever their format, and other schemes and hosted hosts", () => {
    const message = sanitizeErrorMessage(
      "key=plainkey-1234 pw=local-only-test-pass ws://evil.example/x abc.supabase.co/rest",
      { origin: ORIGIN, secrets: ["plainkey-1234", "local-only-test-pass"] },
    );
    expect(message).not.toMatch(/plainkey|local-only-test-pass|evil\.example|supabase\.co/);
  });

  it("keeps it to one short line", () => {
    const message = sanitizeErrorMessage(`a\nb\n${"x".repeat(1000)}`);
    expect(message).not.toContain("\n");
    expect(message.length).toBeLessThanOrEqual(300);
  });
});

describe("main, offline", () => {
  it("stops on a redirect before any write", async () => {
    const { fn, calls } = fakeFetch(() => new Response(null, { status: 302, headers: { location: "https://evil.example/" } }));
    const output = captureOutput();
    await expect(main(["--local"], ENV, { fetch: fn })).rejects.toThrow(/redirect/);
    expect(calls.length).toBeGreaterThan(0);
    expect(writes(calls)).toEqual([]);
    expectCleanOutput(output());
  });

  it("stops before any write when a seed email belongs to an unmarked login", async () => {
    const { fn, calls } = fakeFetch((url) => {
      if (url.pathname === "/auth/v1/admin/users") {
        return json({ users: [{ id: "u1", email: plannedLogins()[0].email, app_metadata: {} }], aud: "authenticated" });
      }
      return json([]);
    });
    const output = captureOutput();
    await expect(main(["--local"], ENV, { fetch: fn })).rejects.toThrow(/not made by this script/);
    expect(writes(calls)).toEqual([]);
    expectCleanOutput(output());
    expect(calls.every((c) => new URL(c.url).origin === ORIGIN)).toBe(true);
  });

  it("logs only the validated origin and sanitized errors", async () => {
    const { fn } = fakeFetch(() =>
      json({ message: `boom ${LOCAL_KEY} at https://evil.example/x`, code: "unexpected_failure" }, 500),
    );
    const output = captureOutput();
    const err = await main(["--local"], { ...ENV, SUPABASE_URL: `${ORIGIN}/` }, { fetch: fn }).catch((e) => e);
    expect(err).toBeInstanceOf(SeedStopped);
    expect(err.message).not.toMatch(/eyJ|evil\.example/);
    expect(output()).toContain(ORIGIN);
    expect(output()).not.toMatch(/54321\//);
    expectCleanOutput(`${output()}\n${err.message}`);
  });

  it("reads everything before the first write, and marks every login it makes", async () => {
    const { fn, calls } = fakeFetch((url, method) => {
      if (url.pathname === "/auth/v1/admin/users" && method === "GET") return json({ users: [], aud: "authenticated" });
      if (url.pathname === "/auth/v1/admin/users" && method === "POST") {
        return json({ id: `user-${calls.length}`, email: "x@example.test", app_metadata: {} });
      }
      if (url.pathname === "/rest/v1/organizations" && method === "POST") return json({ id: `org-${calls.length}` });
      if (method === "GET") return json([]);
      return new Response(null, { status: 201 });
    });
    const output = captureOutput();
    await main(["--local"], ENV, { fetch: fn });
    const firstWrite = calls.findIndex((c) => c.method !== "GET");
    const lastPreflightRead = Math.max(
      ...calls.map((c, i) => (c.method === "GET" && /admin\/users|organizations/.test(c.url) ? i : -1)),
    );
    expect(firstWrite).toBeGreaterThan(lastPreflightRead);
    const created = calls.filter((c) => c.method === "POST" && c.url.includes("/auth/v1/admin/users"));
    expect(created).toHaveLength(plannedLogins().length);
    for (const c of created) expect(JSON.parse(c.body ?? "{}").app_metadata).toEqual({ seed_owner: SEED_OWNER_MARK });
    expect(calls.every((c) => new URL(c.url).origin === ORIGIN && c.redirect === "manual")).toBe(true);
    expectCleanOutput(output());
  });

  it("stops before any write when two groups share a seed marker", async () => {
    const { fn, calls } = fakeFetch((url) => {
      if (url.pathname === "/auth/v1/admin/users") return json({ users: [], aud: "authenticated" });
      if (url.pathname === "/rest/v1/organizations") {
        return json([{ id: "o1", name: "A", type: "fraternity" }, { id: "o2", name: "B", type: "fraternity" }]);
      }
      return json([]);
    });
    captureOutput();
    await expect(main(["--local"], ENV, { fetch: fn })).rejects.toThrow(/More than one group/);
    expect(writes(calls)).toEqual([]);
  });

  it("stops before any write when a seed group has members it did not make", async () => {
    const { fn, calls } = fakeFetch((url) => {
      if (url.pathname === "/auth/v1/admin/users") return json({ users: [], aud: "authenticated" });
      if (url.pathname === "/rest/v1/organizations") return json([{ id: "o1", name: "A", type: "fraternity" }]);
      if (url.pathname === "/rest/v1/org_members") return json([{ user_id: "real-person" }]);
      return json([]);
    });
    captureOutput();
    await expect(main(["--local"], ENV, { fetch: fn })).rejects.toThrow(/did not make/);
    expect(writes(calls)).toEqual([]);
  });

  it("refuses an address with a path before making any request", async () => {
    const { fn, calls } = fakeFetch(() => json({}));
    await expect(
      main(["--local"], { ...ENV, SUPABASE_URL: `${ORIGIN}/rest/v1` }, { fetch: fn }),
    ).rejects.toThrow(/only the protocol, host and port/);
    expect(calls).toHaveLength(0);
  });
});
