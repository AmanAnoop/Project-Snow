/**
 * The only addresses anything may reach while the browser tests run: the app
 * and the local database, both on this machine. Another port on this machine
 * is refused too, so a test can stand in for the outside world without leaving it.
 */
const LOOPBACK = new Set(["localhost", "127.0.0.1", "::1"]);
const bare = (host) => String(host ?? "localhost").toLowerCase().replace(/^\[|\]$/g, "");

/** "http://127.0.0.1:3000" becomes "3000". Anything not on this machine throws. */
export function allowedPorts(list = process.env.E2E_ALLOWED) {
  const ports = String(list ?? "").split(",").filter(Boolean).map((origin) => {
    const url = new URL(origin);
    if (!LOOPBACK.has(bare(url.hostname))) throw new Error(`${origin} is not on this machine.`);
    return url.port || (url.protocol === "https:" ? "443" : "80");
  });
  if (ports.length === 0) throw new Error("Set E2E_ALLOWED to the app's and the database's addresses.");
  return new Set(ports);
}

export const isLoopback = (host) => LOOPBACK.has(bare(host));
export const isAllowed = (host, port, ports) => isLoopback(host) && ports.has(String(port));
