import { fileURLToPath } from "node:url";
import { defineConfig } from "@playwright/test";

const root = fileURLToPath(new URL("..", import.meta.url));

export default defineConfig({
  testDir: ".",
  outputDir: "../test-results",
  use: { baseURL: "http://localhost:3100", viewport: { width: 1440, height: 900 } },
  webServer: [
    {
      command: "pnpm dev:api",
      cwd: root,
      url: "http://127.0.0.1:8000/api/health",
      reuseExistingServer: true,
      timeout: 60_000,
    },
    // Runs are carried out by the worker. It serves nothing to wait for, so Playwright only starts
    // it; a second worker beside one from pnpm dev is fine, as each run is claimed once.
    { command: "pnpm dev:worker", cwd: root },
    {
      command: "pnpm dev:web",
      cwd: root,
      url: "http://localhost:3100",
      reuseExistingServer: true,
      timeout: 120_000,
    },
  ],
});
