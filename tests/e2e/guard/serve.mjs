/** Builds the app afresh and starts it, both behind only-local.mjs. Run by playwright.config.mts: node serve.mjs <port> */
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const env = {
  ...process.env,
  NODE_ENV: "production",
  NODE_OPTIONS: `--import ${new URL("./only-local.mjs", import.meta.url).href}`,
  NEXT_TELEMETRY_DISABLED: "1",
  NEXT_FONT_GOOGLE_MOCKED_RESPONSES: fileURLToPath(new URL("./fonts.cjs", import.meta.url)),
};
let running;
const next = (...args) => new Promise((done) => {
  running = spawn(process.execPath, ["node_modules/next/dist/bin/next", ...args], { env, stdio: "inherit" });
  running.on("exit", (code) => done(code ?? 1));
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { running?.kill(signal); process.exit(1); });

const built = await next("build");
process.exit(built || await next("start", "--hostname", "127.0.0.1", "--port", process.argv[2]));
