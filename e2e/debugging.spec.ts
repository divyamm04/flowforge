import { expect, test } from "@playwright/test";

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

test("inspect a node, re-run it after an edit, and replay the run", async ({ page }) => {
  const created = await page.request.post(`${API}/flows`, {
    data: {
      name: `Debugging ${Date.now()}`,
      nodes: [
        node("name", "text_input", 0, { text: "Ada" }),
        node("greet", "template", 320, { template: "Hello {{name}}" }),
        node("out", "text_output", 640),
      ],
      edges: [
        { id: "e1", source: "name", sourcePort: "text", target: "greet", targetPort: "name" },
        { id: "e2", source: "greet", sourcePort: "text", target: "out", targetPort: "text" },
      ],
    },
  });
  const { id } = (await created.json()) as { id: string };
  await page.goto(`/flows/${id}`);
  const bar = page.getByRole("status").filter({ hasText: "nodes" });

  // Run, then inspect the template node.
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(bar).toContainText("Finished");
  const greet = page.locator(".react-flow__node", { hasText: "Template" });
  await greet.click();
  const inspector = page.getByRole("region", { name: "Node inspector" });
  await expect(inspector).toContainText("Hello Ada");
  await inspector.getByRole("tab", { name: "Input" }).click();
  await expect(inspector.getByRole("tabpanel")).toContainText("Ada");
  await inspector.getByRole("tab", { name: "Timing" }).click();
  await expect(inspector).toContainText("Ran for");

  // Edit the template and re-run only this node: its input is reused from the first run.
  await page.getByLabel("Template", { exact: true }).fill("Hi {{name}}!");
  await inspector.getByRole("button", { name: "Re-run this node" }).click();
  await expect(greet).toContainText("Hi Ada!");
  const name = page.locator(".react-flow__node", { hasText: "Text Input" });
  await expect(name.locator(".node-card")).toHaveAttribute("data-run", "cached");
  await expect(page.locator(".react-flow__node", { hasText: "Text Output" })).toContainText(
    "Not part of this re-run",
  );
  await inspector.getByRole("tab", { name: "Output" }).click();
  await expect(inspector).toContainText("Hi Ada!");
  await page.screenshot({ path: "test-results/inspector.png" });

  // Replay the first run from the history.
  await page.getByRole("button", { name: "Run history" }).click();
  const runs = page.getByRole("list", { name: "Recent runs" }).getByRole("button");
  await expect(runs).toHaveCount(2);
  await runs.last().click();
  await expect(bar).toContainText("Replay");
  await expect(page.locator(".react-flow__node", { hasText: "Text Output" })).toContainText(
    "Hello Ada",
  );
  await page.getByRole("button", { name: "4×" }).click();
  await page.getByRole("button", { name: "Play the replay" }).click();
  await expect(page.getByRole("button", { name: "Play the replay" })).toBeVisible({
    timeout: 10_000,
  });
  await expect(bar).toContainText("Finished");
  // Scrubbing back to the start shows the run before any node finished.
  await page.getByLabel("Replay position").fill("0");
  await expect(greet.locator(".node-card")).not.toHaveAttribute("data-run", "succeeded");
  await page.screenshot({ path: "test-results/replay.png" });
  await page.getByRole("button", { name: "Close the replay" }).click();
  await expect(bar).toHaveCount(0);

  await page.request.delete(`${API}/flows/${id}`);
});
