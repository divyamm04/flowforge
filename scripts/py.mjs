// Runs the API's virtualenv Python on any OS, with apps/api as the working directory.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const api = fileURLToPath(new URL("../apps/api/", import.meta.url));
const python =
  api + (process.platform === "win32" ? ".venv/Scripts/python.exe" : ".venv/bin/python");
const { status, error } = spawnSync(python, process.argv.slice(2), { cwd: api, stdio: "inherit" });
if (error) console.error(`Could not start ${python}. Run "pnpm run setup" first.`);
process.exit(status ?? 1);
