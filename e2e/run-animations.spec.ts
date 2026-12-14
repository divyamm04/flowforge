import { expect, test, type Page } from "@playwright/test";
import { stressTestFlow } from "../apps/web/src/features/run/stress";

// Use the real GPU on Windows: the animations are meant to be measured on real hardware.
if (process.platform === "win32")
  test.use({
    launchOptions: { args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"] },
  });
test.setTimeout(90_000);

const API = "http://127.0.0.1:8000/api";

const node = (id: string, type: string, x: number, y: number, config = {}) => ({
  id,
  type,
  position: { x, y },
  config,
  parentId: null,
  size: null,
  settings: null,
});
const edge = (source: string, sourcePort: string, target: string, targetPort: string) => ({
  id: `${source}-${target}`,
  source,
  sourcePort,
  target,
  targetPort,
});

async function openFlow(page: Page, body: object): Promise<string> {
  const response = await page.request.post(`${API}/flows`, { data: body });
  expect(response.ok()).toBe(true);
  const { id } = (await response.json()) as { id: string };
  await page.goto(`/flows/${id}`);
  await expect(page.locator(".react-flow__node").first()).toBeVisible();
  return id;
}

async function preview(page: Page) {
  await page.locator(".react-flow__pane").click();
  await page.keyboard.press("Control+k");
  await page.getByPlaceholder("Search actions and nodes").fill("Preview a run");
  await page.keyboard.press("Enter");
}

const SMALL = {
  name: "Animation check",
  nodes: [
    node("in", "text_input", 0, 0, { text: "hello" }),
    node("split", "text_splitter", 320, -120),
    node("llm", "llm", 320, 120, {
      provider: "groq",
      model: "llama-3.1-8b-instant",
      prompt: "{{input}}",
    }),
    node("out", "text_output", 640, 120),
  ],
  edges: [
    edge("in", "text", "split", "text"),
    edge("in", "text", "llm", "input"),
    edge("llm", "text", "out", "text"),
  ],
};

test("a previewed run animates nodes, edges and counters", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const id = await openFlow(page, SMALL);
  await preview(page);

  const bar = page.getByRole("status").filter({ hasText: "(preview)" });
  await expect(bar).toContainText("Running");
  // Data leaves the first node: particles travel along its edges.
  await expect(page.locator(".particle").first()).toBeAttached({ timeout: 5000 });
  // The model node streams text with a caret and a spinner ring.
  await expect(page.locator(".stream-caret")).toBeVisible({ timeout: 5000 });
  await expect(page.locator(".spinner-ring").first()).toBeVisible();
  await page.screenshot({ path: "test-results/run-live.png" });

  await expect(bar).toContainText("Finished", { timeout: 15_000 });
  await expect(bar).toContainText("4/4 nodes");
  await expect(page.locator(".run-badge")).toHaveCount(4);
  await expect(page.locator(".react-flow__edge-path.edge-flowed")).toHaveCount(3);
  await page.screenshot({ path: "test-results/run-done.png" });

  // Clearing puts the canvas back as it was.
  await page.getByRole("button", { name: "Clear the run from the canvas" }).click();
  await expect(page.locator(".run-badge")).toHaveCount(0);
  await page.request.delete(`${API}/flows/${id}`);
  expect(errors).toEqual([]);
});

test("with reduced motion, edges light up instead of sending particles", async ({ browser }) => {
  const context = await browser.newContext({ reducedMotion: "reduce" });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  await page.goto("http://localhost:3100/flows");
  const id = await openFlow(page, SMALL);
  await preview(page);
  // The brief flash is easy to miss on a busy machine; edges that carried data stay marked.
  await expect(page.locator(".react-flow__edge-path.edge-flowed").first()).toBeAttached();
  await expect(page.getByRole("status").filter({ hasText: "(preview)" })).toContainText("Finished");
  await expect(page.locator(".particle")).toHaveCount(0);
  await page.request.delete(`${API}/flows/${id}`);
  await context.close();
});

test("a 100-node run stays smooth @perf", async ({ page }) => {
  test.skip(!!process.env.CI, "CI runners have no GPU, so frame rates there mean nothing");
  await page.goto("/flows");
  // Create the stress test through the palette, the way a user would.
  const first = await openFlow(page, { name: "temp", nodes: [node("a", "text_input", 0, 0)] });
  await page.locator(".react-flow__pane").click();
  await page.keyboard.press("Control+k");
  await page.getByPlaceholder("Search actions and nodes").fill("stress test");
  await page.keyboard.press("Enter");
  await expect(page).not.toHaveURL(new RegExp(first));
  await expect(page.locator(".react-flow__node")).toHaveCount(100);
  const stressId = page.url().split("/").at(-1)!;
  await page.keyboard.press("Control+k");
  await page.getByPlaceholder("Search actions and nodes").fill("Fit the flow");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(500);

  await preview(page);
  const stats = await measureFrames(page);
  console.log(
    `100-node preview: ${stats.fps} fps average, slowest frame ${stats.worst} ms, ` +
      `${stats.particles} particles at once`,
  );
  await page.screenshot({ path: "test-results/stress.png" });
  expect(stats.particles).toBeGreaterThan(10);
  expect(stats.fps).toBeGreaterThan(50);
  await page.request.delete(`${API}/flows/${first}`);
  await page.request.delete(`${API}/flows/${stressId}`);
});

/** Counts frames for five seconds while a run is busiest. */
async function measureFrames(page: Page) {
  return page.evaluate(
    () =>
      new Promise<{ fps: number; worst: number; frames: number; particles: number }>((resolve) => {
        const times: number[] = [];
        let particles = 0;
        const start = performance.now();
        const tick = (now: number) => {
          times.push(now);
          particles = Math.max(particles, document.querySelectorAll(".particle").length);
          if (now - start < 5000) requestAnimationFrame(tick);
          else {
            const gaps = times.slice(1).map((t, i) => t - times[i]!);
            resolve({
              fps: Math.round((gaps.length * 1000) / (times.at(-1)! - times[0]!)),
              worst: Math.round(Math.max(...gaps)),
              frames: gaps.length,
              particles,
            });
          }
        };
        requestAnimationFrame(tick);
      }),
  );
}

for (const rows of [20, 30]) {
  test(`a ${rows * 10}-node run, measured @perf`, async ({ page }) => {
    test.skip(!!process.env.CI, "CI runners have no GPU, so frame rates there mean nothing");
    const id = await openFlow(page, stressTestFlow(null, rows));
    await expect(page.locator(".react-flow__node")).toHaveCount(rows * 10);
    await page.keyboard.press("Control+k");
    await page.getByPlaceholder("Search actions and nodes").fill("Fit the flow");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(500);
    await preview(page);
    const stats = await measureFrames(page);
    // Reported, not asserted: these sizes are past what the editor promises to keep at 60 fps.
    console.log(
      `${rows * 10}-node preview: ${stats.fps} fps average, slowest frame ${stats.worst} ms, ` +
        `${stats.particles} particles at once`,
    );
    expect(stats.particles).toBeGreaterThan(10);
    await page.request.delete(`${API}/flows/${id}`);
  });
}
