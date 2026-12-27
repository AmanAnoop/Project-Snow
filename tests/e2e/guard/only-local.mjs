/**
 * Loaded before the app's build and server (node --import), and by every
 * process and worker they start. A connection to anything but the app and the
 * local database is refused before it leaves: http, https, fetch, sockets,
 * and name lookups. Redirects are new connections, so they are covered.
 */
import dgram from "node:dgram";
import dns from "node:dns";
import { syncBuiltinESMExports } from "node:module";
import net from "node:net";
import { allowedPorts, isAllowed, isLoopback } from "./allowed.mjs";

const ports = allowedPorts();
const refusal = (what) => Object.assign(new Error(`Refused: ${what} is not the test app or the local database.`), { code: "E2E_REFUSED" });

const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  // net.connect() passes its arguments on as one list.
  const [first, second] = Array.isArray(args[0]) ? args[0] : args;
  const options = first !== null && typeof first === "object" ? first
    : Number.isNaN(Number(first)) ? { path: first } : { port: first, host: typeof second === "string" ? second : undefined };
  // A path is a file on this machine, used between a program's own processes.
  if (options.path || isAllowed(options.host, options.port, ports)) return connect.apply(this, args);
  const error = refusal(`${options.host ?? "localhost"}:${options.port}`);
  console.error(`[only-local] ${error.message}`);
  process.nextTick(() => this.destroy(error));
  return this;
};

for (const name of ["send", "connect"]) dgram.Socket.prototype[name] = () => { throw refusal("a UDP message"); };

const names = Object.keys(dns).filter((name) => /^(lookup|resolve)/.test(name) && typeof dns[name] === "function");
for (const name of names) {
  const real = dns[name];
  dns[name] = (host, ...rest) => {
    if (isLoopback(host)) return real(host, ...rest);
    process.nextTick(rest.at(-1), refusal(host));
  };
  const later = dns.promises[name];
  if (later) dns.promises[name] = async (host, ...rest) => { if (isLoopback(host)) return later(host, ...rest); throw refusal(host); };
}
syncBuiltinESMExports();
