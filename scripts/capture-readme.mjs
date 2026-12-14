// Takes the README's screenshots and GIF frames from the running app. Needs `pnpm dev` and a model
// key in apps/api/.env, because the hero GIF is a real run. Usage: node scripts/capture-readme.mjs
// Frames land in test-results/readme/; scripts/make-gif.py turns them into docs/media/*.gif.
import { mkdir, rm, writeFile } from "node:fs/promises";
import { chromium } from "@playwright/test";

const WEB = "http://localhost:3100";
const API = "http://127.0.0.1:8000/api";
const OUT = "docs/media";
const FRAMES = "test-results/readme";

await mkdir(OUT, { recursive: true });
await rm(FRAMES, { recursive: true, force: true });

const browser = await chromium.launch({
  args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"],
});
const context = await browser.newContext({
  viewport: { width: 1440, height: 860 },
  deviceScaleFactor: 1,
  storageState: "e2e/storage.json",
});
const page = await context.newPage();

async function palette(text) {
  await page.locator(".react-flow__pane").click();
  await page.keyboard.press("Control+k");
  await page.getByPlaceholder("Search actions and nodes").fill(text);
  await page.keyboard.press("Enter");
}

/** Records the screen with Chrome's screencast until `done()` is true, then `tail` ms more. */
async function record(name, done, { tail = 1500, limit = 30_000 } = {}) {
  await mkdir(`${FRAMES}/${name}`, { recursive: true });
  const cdp = await context.newCDPSession(page);
  let i = 0;
  let first = null;
  const writes = [];
  cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    first ??= metadata.timestamp;
    const at = Math.round((metadata.timestamp - first) * 1000);
    const file = `${FRAMES}/${name}/${String(i++).padStart(4, "0")}-${at}.jpg`;
    writes.push(writeFile(file, Buffer.from(data, "base64")));
    cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 90, everyNthFrame: 1 });
  const start = Date.now();
  while (Date.now() - start < limit && !(await done())) await page.waitForTimeout(100);
  await page.waitForTimeout(tail);
  await cdp.send("Page.stopScreencast");
  await Promise.all(writes);
  console.log(`${name}: ${i} frames`);
}

/** Starts `action` once recording has begun. */
async function recordAfter(name, action, done, options) {
  const recording = record(name, done, options);
  await page.waitForTimeout(400);
  await action();
  await recording;
}

// A real run of a copy of the Support Triage example.
const copy = await (await page.request.post(`${API}/flows/example-support-triage/copy`)).json();
await page.goto(`${WEB}/flows/${copy.id}`);
await page.locator(".react-flow__node").first().waitFor();
await palette("Fit the flow");
await page.waitForTimeout(800);
const bar = page.getByRole("status").filter({ hasText: "nodes" }).first();
let clicked = false;
await recordAfter(
  "run",
  async () => {
    await page.getByRole("button", { name: "Run", exact: true }).click();
    clicked = true;
  },
  async () => clicked && /Finished|Failed/.test((await bar.textContent()) ?? ""),
);

// Inspect what the draft node received and wrote.
await page.locator('.react-flow__node[data-id="draft"]').click();
await page.getByRole("region", { name: "Node inspector" }).waitFor();
await page.waitForTimeout(600);
await page.screenshot({ path: `${OUT}/inspector.png` });

// The 100-node stress test, previewed (simulated, no model calls).
await page.keyboard.press("Escape");
await palette("stress test");
await page.waitForURL((url) => !url.pathname.endsWith(copy.id));
await page.locator(".react-flow__node").nth(99).waitFor();
const stressId = page.url().split("/").at(-1);
await palette("Fit the flow");
await page.waitForTimeout(800);
const previewBar = page.getByRole("status").filter({ hasText: "(preview)" }).first();
let previewing = false;
await recordAfter(
  "stress",
  async () => {
    await palette("Preview a run");
    previewing = true;
  },
  async () => previewing && /Finished/.test((await previewBar.textContent()) ?? ""),
  { tail: 800 },
);

await page.request.delete(`${API}/flows/${stressId}`);
await page.request.delete(`${API}/flows/${copy.id}`);
await browser.close();
