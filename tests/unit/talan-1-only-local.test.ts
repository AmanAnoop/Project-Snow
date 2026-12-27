import { execFile } from "node:child_process";
import http from "node:http";
import net, { type AddressInfo } from "node:net";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { allowedPorts, isAllowed } from "@/tests/e2e/guard/allowed.mjs";
import { startGate } from "@/tests/e2e/guard/gate.mjs";

/** Stands in for the outside world: on this machine, but not the app or the database. It counts every connection. */
let outside: http.Server, app: http.Server, gate: http.Server;
let reached = 0;
const listen = (server: http.Server) => new Promise<number>((done) => server.listen(0, "127.0.0.1", () => done((server.address() as AddressInfo).port)));
let out: number, home: number, door: number;

beforeAll(async () => {
  outside = http.createServer((_req, res) => res.end("outside"));
  outside.on("connection", () => { reached += 1; });
  out = await listen(outside);
  app = http.createServer((req, res) => (req.url === "/away" ? res.writeHead(302, { location: `http://127.0.0.1:${out}/` }).end() : res.end("home")));
  app.on("upgrade", (_req, socket) => socket.end("HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n"));
  home = await listen(app);
  gate = await startGate(0, new Set([String(home)]));
  door = (gate.address() as AddressInfo).port;
});
afterAll(() => { for (const s of [outside, app, gate]) { s.closeAllConnections(); s.close(); } });
beforeEach(() => { reached = 0; });

describe("the list of allowed addresses", () => {
  it("takes only this machine, with a port", () => {
    expect([...allowedPorts("http://127.0.0.1:3000,http://localhost:54321")]).toEqual(["3000", "54321"]);
    expect(() => allowedPorts("https://example.com")).toThrow(/not on this machine/);
    expect(() => allowedPorts("")).toThrow();
    const ports = new Set(["3000"]);
    expect([["127.0.0.1", 3000], ["[::1]", "3000"], ["127.0.0.1", 3001], ["example.com", 3000], ["127.0.0.1.example.com", 3000], ["169.254.169.254", 3000]]
      .map(([h, p]) => isAllowed(h, p, ports))).toEqual([true, true, false, false, false, false]);
  });
});

describe("the app's build and server", () => {
  /** Runs this in a new process that starts the way the build and the server do. */
  const run = (code: string) => new Promise<string>((done) => {
    execFile(process.execPath, ["--input-type=module", "-e", code], {
      env: { ...process.env, E2E_ALLOWED: `http://127.0.0.1:${home}`, NODE_OPTIONS: `--import ${pathToFileURL(resolve("tests/e2e/guard/only-local.mjs")).href}` },
      timeout: 20_000,
    }, (_err, stdout, stderr) => done(stdout.trim() || stderr));
  });
  const code = "const code = (e) => e.cause?.code ?? e.code ?? e.message;";
  const refused = (what: string, js: () => string) => it(`refuse ${what}`, async () => {
    expect(await run(code + js())).toBe("E2E_REFUSED");
    expect(reached).toBe(0);
  });
  it("reach the app", async () => {
    expect(await run(`console.log(await (await fetch("http://127.0.0.1:${home}/")).text())`)).toBe("home");
  });
  refused("a request", () => `await fetch("http://127.0.0.1:${out}/").catch((e) => console.log(code(e)))`);
  refused("a redirect to somewhere else", () => `await fetch("http://127.0.0.1:${home}/away").catch((e) => console.log(code(e)))`);
  refused("a name, before it is looked up", () => `await fetch("https://off-machine.test/").catch((e) => console.log(code(e)))`);
  refused("an older-style request", () => `import http from "node:http"; http.get("http://127.0.0.1:${out}/").on("error", (e) => console.log(code(e)))`);
  refused("a bare socket", () => `import { connect } from "node:net"; connect(${out}, "127.0.0.1").on("error", (e) => console.log(code(e)))`);
  refused("a secure socket", () => `import tls from "node:tls"; tls.connect(${out}, "127.0.0.1").on("error", (e) => console.log(code(e)))`);
  refused("a name lookup", () => `import { resolve4 } from "node:dns/promises"; await resolve4("off-machine.test").catch((e) => console.log(code(e)))`);
  refused("a worker's request", () => `import { Worker } from "node:worker_threads"; new Worker('fetch("http://127.0.0.1:${out}/").catch((e) => console.log(e.cause?.code))', { eval: true })`);
  refused("a process they start", () => `import { execFileSync } from "node:child_process"; console.log(execFileSync(process.execPath, ["-e", 'fetch("http://127.0.0.1:${out}/").catch((e) => console.log(e.cause?.code))']).toString().trim())`);
});

describe("the browsers' only way out", () => {
  const ask = (url: string) => new Promise<{ status: number; text: string }>((done, fail) => {
    http.get({ host: "127.0.0.1", port: door, path: url, headers: { host: new URL(url).host } }, (res) => {
      let text = "";
      res.on("data", (d) => { text += d; }).on("end", () => done({ status: res.statusCode!, text }));
    }).on("error", fail);
  });
  const tunnel = (address: string, then = "") => new Promise<string>((done) => {
    const socket = net.connect(door, "127.0.0.1", () => socket.write(`CONNECT ${address} HTTP/1.1\r\nHost: ${address}\r\n\r\n`));
    let text = "";
    socket.on("data", (d) => { text += d; if (then && /200/.test(text)) { socket.write(then); then = ""; } }).on("close", () => done(text));
  });
  it("passes on the app, and hands a redirect back to the browser, which has to ask again", async () => {
    expect(await ask(`http://127.0.0.1:${home}/`)).toEqual({ status: 200, text: "home" });
    expect((await ask(`http://127.0.0.1:${home}/away`)).status).toBe(302);
    expect(reached).toBe(0);
  });
  it("refuses everything else, by page and by socket", async () => {
    expect((await ask(`http://127.0.0.1:${out}/`)).status).toBe(403);
    expect((await ask("http://off-machine.test/")).status).toBe(403);
    expect(await tunnel(`127.0.0.1:${out}`)).toMatch(/^HTTP\/1.1 403/);
    expect(await tunnel("off-machine.test:443")).toMatch(/^HTTP\/1.1 403/);
    expect(reached).toBe(0);
  });
  it("lets a socket through to the app", async () => {
    expect(await tunnel(`127.0.0.1:${home}`, `GET / HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`)).toMatch(/101 Switching/);
  });
});
