import http from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test, type Page } from "@playwright/test";

/**
 * Proof that nothing leaves this machine. A small server here stands in for the
 * outside world and counts every connection. It must never get one.
 */
let outside: http.Server;
let reached = 0;
let away = "";
test.beforeAll(async () => {
  outside = http.createServer((_req, res) => res.writeHead(200, { "access-control-allow-origin": "*" }).end("outside"));
  outside.on("connection", () => { reached += 1; });
  await new Promise<void>((done) => outside.listen(0, "127.0.0.1", done));
  away = `127.0.0.1:${(outside.address() as AddressInfo).port}`;
});
test.afterAll(() => { outside.close(); });

async function expectRefused(page: Page) {
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  // The gate's own answer has no permission for the page to read it, so a refused request fails.
  const ask = (url: string) => page.evaluate((u) => fetch(u).then((r) => r.text(), () => "refused"), url);
  expect(await ask(`http://${away}/`)).toBe("refused");
  expect(await ask("https://off-machine.test/")).toBe("refused");
  const socket = (url: string) => page.evaluate((u) => new Promise((done) => {
    const ws = new WebSocket(u);
    ws.onopen = () => done("open");
    ws.onerror = () => done("refused");
  }), url);
  expect(await socket(`ws://${away}/`)).toBe("refused");

  // The app answers with a redirect to somewhere else, and the browser follows it.
  await page.route("**/redirect-me", (route) => route.fulfill({ status: 302, headers: { location: `http://${away}/` } }));
  expect(await ask("/redirect-me")).toBe("refused");
  const opened = await page.goto(`http://${away}/`);
  expect([opened?.status(), opened?.headers()["x-refused-by"]]).toEqual([403, "gate"]);
  const direct = await page.request.get(`http://${away}/`);
  expect([direct.status(), direct.headers()["x-refused-by"]]).toEqual([403, "gate"]);
  expect(reached).toBe(0);
}

test("a page can't reach anything but the app and the database", async ({ page }) => {
  await expectRefused(page);
});
test("nor can a second phone opened during a test", async ({ browser }) => {
  await expectRefused(await (await browser.newContext()).newPage());
});
