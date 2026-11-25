import { fileURLToPath } from "node:url";
import { defineConfig } from "@playwright/test";

const root = fileURLToPath(new URL("..", import.meta.url));

export default defineConfig({
  testDir: ".",
  outputDir: "../test-results",
  use: { baseURL: "http://localhost:3000", viewport: { width: 1440, height: 900 } },
  webServer: [
    {
      command: "pnpm dev:api",
      cwd: root,
      url: "http://127.0.0.1:8000/api/health",
      reuseExistingServer: true,
      timeout: 60_000,
    },
    {
      command: "pnpm dev:web",
      cwd: root,
      url: "http://localhost:3000",
      reuseExistingServer: true,
      timeout: 120_000,
    },
  ],
});
