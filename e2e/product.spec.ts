import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

const API = "http://127.0.0.1:8000/api";

const node = (id: string, type: string, x: number, config = {}) => ({
  id,
  type,
  position: { x, y: 100 },
  config,
  parentId: null,
  size: null,
  settings: null,
});

const ECHO = {
  nodes: [
    node("question", "text_input", 0, { text: "default" }),
    node("answer", "template", 320, { template: "You said {{q}}" }),
    node("out", "text_output", 640),
  ],
  edges: [
    { id: "a", source: "question", sourcePort: "text", target: "answer", targetPort: "q" },
    { id: "b", source: "answer", sourcePort: "text", target: "out", targetPort: "text" },
  ],
};

async function palette(page: Page, command: string) {
  await page.locator(".react-flow__pane").click();
  await page.keyboard.press("Control+k");
  await page.getByPlaceholder("Search actions and nodes").fill(command);
  await page.keyboard.press("Enter");
}

test("start from a template and from an example copy", async ({ page }) => {
  await page.goto("/flows");
  await page.getByRole("button", { name: /^Support Triage/ }).click();
  await expect(page.getByLabel("Flow name")).toHaveValue("Support Triage");
  await expect(page.locator(".react-flow__node")).toHaveCount(7);
  const ownId = page.url().split("/").at(-1)!;

  // Examples are read-only: a banner, Preview instead of Run, and nothing saved.
  await page.goto("/flows");
  await page
    .getByRole("region", { name: "Examples" })
    .getByRole("link", { name: /Web Page Summarizer/ })
    .click();
  await expect(page.getByRole("note")).toContainText("read-only");
  await expect(page.getByRole("button", { name: "Run", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Preview" }).click();
  await expect(page.getByRole("status").filter({ hasText: "(preview)" })).toContainText(
    "Finished",
    { timeout: 20_000 },
  );
  await page.screenshot({ path: "test-results/example.png" });
  await page.getByRole("button", { name: "Make a copy to edit" }).click();
  await expect(page.getByLabel("Flow name")).toHaveValue("Web Page Summarizer");
  await expect(page.getByRole("note")).toHaveCount(0);
  const copyId = page.url().split("/").at(-1)!;

  for (const id of [ownId, copyId]) await page.request.delete(`${API}/flows/${id}`);
});

test("export a flow and import it again", async ({ page }) => {
  const created = await page.request.post(`${API}/flows`, {
    data: { name: `Export me ${Date.now()}`, ...ECHO },
  });
  const { id, name } = (await created.json()) as { id: string; name: string };
  await page.goto(`/flows/${id}`);
  const download = page.waitForEvent("download");
  await palette(page, "Export as a JSON file");
  const file = await download;
  const path = await file.path();
  const text = await readFile(path, "utf8");
  expect(JSON.parse(text).format).toBe("flowforge/flow@1");

  await page.goto("/flows");
  await page.getByLabel("Flow file to import").setInputFiles({
    name: "flow.json",
    mimeType: "application/json",
    buffer: Buffer.from(text),
  });
  await expect(page.getByLabel("Flow name")).toHaveValue(name);
  await expect(page.locator(".react-flow__node")).toHaveCount(3);
  const importedId = page.url().split("/").at(-1)!;
  expect(importedId).not.toBe(id);
  for (const flow of [id, importedId]) await page.request.delete(`${API}/flows/${flow}`);
});

test("restore an earlier version", async ({ page }) => {
  const created = await page.request.post(`${API}/flows`, {
    data: { name: `Versions ${Date.now()}`, ...ECHO },
  });
  const { id } = (await created.json()) as { id: string };
  await page.goto(`/flows/${id}`);
  await page.locator(".react-flow__node", { hasText: "Text Output" }).click();
  await page.keyboard.press("Delete");
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
  await page.keyboard.press("Control+s");
  await expect(page.getByText("Checkpoint saved")).toBeVisible();

  await palette(page, "Restore an earlier version");
  const dialog = page.getByRole("dialog", { name: "Version history" });
  await dialog.getByRole("listitem").filter({ hasText: "Version 1" }).getByRole("button").click();
  await expect(page.locator(".react-flow__node")).toHaveCount(3);
  await page.keyboard.press("Control+z");
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
  await page.request.delete(`${API}/flows/${id}`);
});

test("deploy a flow as an API and call it", async ({ page }) => {
  const created = await page.request.post(`${API}/flows`, {
    data: { name: `Deploy ${Date.now()}`, ...ECHO },
  });
  const { id } = (await created.json()) as { id: string };
  await page.goto(`/flows/${id}`);
  await palette(page, "Deploy as API");
  const dialog = page.getByRole("dialog", { name: "Deploy as API" });
  await dialog.getByRole("button", { name: "Create a key" }).click();
  const key = (await dialog.getByRole("status").locator("code").textContent())!;
  expect(key).toMatch(/^ff_/);
  await expect(dialog.locator("pre")).toContainText(`/api/v1/flows/${id}/run`);
  await expect(dialog.locator("pre")).toContainText('"question"');
  await page.screenshot({ path: "test-results/deploy.png" });

  const response = await page.request.post(`${API}/v1/flows/${id}/run`, {
    headers: { Authorization: `Bearer ${key}` },
    data: { inputs: { question: "hi from curl" } },
  });
  expect(await response.json()).toMatchObject({
    status: "succeeded",
    outputs: { out: "You said hi from curl" },
  });
  await page.request.delete(`${API}/flows/${id}`);
});

test("a first visit shows the tour", async ({ browser }) => {
  const context = await browser.newContext({ storageState: undefined });
  const page = await context.newPage();
  const created = await page.request.post(`${API}/flows`, {
    data: { name: `Tour ${Date.now()}`, ...ECHO },
  });
  const { id } = (await created.json()) as { id: string };
  await page.goto(`http://localhost:3100/flows/${id}`);
  const tour = page.getByRole("dialog", { name: "Add nodes" });
  await expect(tour).toBeVisible();
  for (const title of ["Connect them", "Run and watch", "Everything else"]) {
    await page.getByRole("button", { name: "Next" }).click();
    await expect(page.getByRole("dialog", { name: title })).toBeVisible();
  }
  await page.getByRole("button", { name: "Done" }).click();
  await page.reload();
  await expect(page.locator(".react-flow__node")).toHaveCount(3);
  await page.waitForTimeout(1000);
  await expect(page.getByRole("dialog", { name: "Add nodes" })).toHaveCount(0);
  await page.request.delete(`${API}/flows/${id}`);
  await context.close();
});
