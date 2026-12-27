/**
 * The only way out for the browsers. Every page, context, redirect and socket
 * goes through here, and only the app and the local database are passed on.
 * Started by playwright.config.mts.
 */
import http from "node:http";
import net from "node:net";
import { pathToFileURL } from "node:url";
import { allowedPorts, isAllowed } from "./allowed.mjs";

export function startGate(port, ports) {
  const refused = (address) => console.error(`[gate] Refused ${address}`);
  const server = http.createServer((req, res) => {
    if (req.url === "/ready") return void res.end("ready");
    let url;
    try { url = new URL(req.url); } catch { return void res.writeHead(400).end(); }
    if (url.protocol !== "http:" || !isAllowed(url.hostname, url.port || 80, ports)) {
      refused(url.host);
      return void res.writeHead(403, { "x-refused-by": "gate" }).end("Refused: not the test app or the local database.");
    }
    const headers = { ...req.headers };
    delete headers["proxy-connection"];
    const onward = http.request(url, { method: req.method, headers }, (answer) => {
      res.writeHead(answer.statusCode, answer.rawHeaders);
      answer.pipe(res);
    });
    onward.on("error", () => (res.headersSent ? res.destroy() : res.writeHead(502).end()));
    res.on("close", () => onward.destroy());
    req.pipe(onward);
  });
  // Sockets (ws, wss) and https ask for a tunnel first.
  server.on("connect", (req, socket, head) => {
    socket.on("error", () => {});
    const { hostname, port: to } = new URL(`tunnel://${req.url}`);
    if (!isAllowed(hostname, to, ports)) {
      refused(req.url);
      return void socket.end("HTTP/1.1 403 Forbidden\r\nx-refused-by: gate\r\n\r\n");
    }
    const onward = net.connect(Number(to), hostname.replace(/^\[|\]$/g, ""), () => {
      socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      onward.write(head);
      onward.pipe(socket).pipe(onward);
    });
    onward.on("error", () => socket.destroy());
    socket.on("close", () => onward.destroy());
  });
  server.on("upgrade", (_req, socket) => socket.destroy());
  return new Promise((done) => server.listen(port, "127.0.0.1", () => done(server)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await startGate(Number(process.argv[2]), allowedPorts());
