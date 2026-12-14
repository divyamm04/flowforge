import { fileURLToPath } from "node:url";
import { defineConfig } from "@playwright/test";

const root = fileURLToPath(new URL("..", import.meta.url));

// Ollama counts as not set up, so LLM nodes fail the same way whether or not this machine runs
// it. A server you already started with pnpm dev is reused as it is, so stop it for a clean run.
const env = { OLLAMA_BASE_URL: "" };

// Frame rates are measured on a production build; everything else runs on the dev server.
const perf = process.argv.some((arg) => arg === "perf" || arg === "--project=perf");

export default defineConfig({
  testDir: ".",
  outputDir: "../test-results",
  use: {
    baseURL: "http://localhost:3100",
    viewport: { width: 1440, height: 900 },
    // The first-visit tour would cover the buttons tests click; one test turns it back on.
    storageState: fileURLToPath(new URL("storage.json", import.meta.url)),
  },
  projects: [
    { name: "e2e", grepInvert: /@perf/ },
    // Frame-rate checks. Run them alone (pnpm test:perf), since parallel browsers share the GPU.
    { name: "perf", grep: /@perf/ },
  ],
  webServer: [
    {
      command: "pnpm dev:api",
      cwd: root,
      env,
      url: "http://127.0.0.1:8000/api/health",
      reuseExistingServer: true,
      timeout: 60_000,
    },
    // Runs are carried out by the worker. It serves nothing to wait for, so Playwright only starts
    // it; a second worker beside one from pnpm dev is fine, as each run is claimed once.
    { command: "pnpm dev:worker", cwd: root, env },
    {
      command: perf ? "node scripts/serve-web-prod.mjs" : "pnpm dev:web",
      cwd: root,
      url: "http://localhost:3100",
      reuseExistingServer: !perf,
      timeout: perf ? 300_000 : 120_000,
    },
  ],
});
