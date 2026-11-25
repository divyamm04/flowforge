// Creates the API virtualenv, installs it and applies migrations. Safe to run again.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const api = fileURLToPath(new URL("../apps/api/", import.meta.url));
const py = fileURLToPath(new URL("./py.mjs", import.meta.url));
const run = (command, args, cwd) => {
  const { status } = spawnSync(command, args, { cwd, stdio: "inherit" });
  if (status !== 0) process.exit(status ?? 1);
};

const [command, ...args] = process.platform === "win32" ? ["py", "-3.12"] : ["python3"];
run(command, [...args, "-m", "venv", ".venv"], api);
run(process.execPath, [py, "-m", "pip", "install", "-q", "-e", ".[dev]"], api);
run(process.execPath, [py, "-m", "alembic", "upgrade", "head"], api);
