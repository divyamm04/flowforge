// Builds the web app for production and serves it on port 3100, as `pnpm test:perf` needs:
// frame rates measured on the development build (debug React) say little about real use.
import { spawn, spawnSync } from "node:child_process";
import { cpSync } from "node:fs";
import { fileURLToPath } from "node:url";

const web = fileURLToPath(new URL("../apps/web/", import.meta.url));
const standalone = `${web}.next/standalone/apps/web/`;

const build = spawnSync("pnpm", ["--filter", "web", "build"], { stdio: "inherit", shell: true });
if (build.status !== 0) process.exit(build.status ?? 1);
// The standalone server serves static files only from beside itself.
cpSync(`${web}.next/static`, `${standalone}.next/static`, { recursive: true });
cpSync(`${web}public`, `${standalone}public`, { recursive: true });

const server = spawn(process.execPath, ["server.js"], {
  cwd: standalone,
  env: { ...process.env, PORT: "3100", HOSTNAME: "localhost" },
  stdio: "inherit",
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.kill(signal));
server.on("exit", (code) => process.exit(code ?? 0));
