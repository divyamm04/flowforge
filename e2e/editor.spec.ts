import { expect, test, type Page } from "@playwright/test";

const port = (page: Page, node: string, name: string, type: "source" | "target") =>
  page
    .locator(".react-flow__node", { hasText: node })
    .locator(`.react-flow__handle.${type}[data-handleid="${name}"]`);

test("build, validate, save and reload a flow", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));

  await page.goto("/");
  await page.getByRole("button", { name: "New flow" }).click();
  const name = `E2E ${Date.now()}`;
  await page.getByLabel("Flow name").fill(name);

  const canvas = page.locator(".react-flow");
  const library = page.getByLabel("Node library");
  const place = async (label: string, x: number, y: number) =>
    library
      .getByRole("button", { name: label, exact: true })
      .dragTo(canvas, { targetPosition: { x, y } });
  await place("Text Input", 60, 100);
  await place("Text Splitter", 420, 100);
  await place("Embeddings", 780, 100);
  await place("LLM Prompt", 420, 360);
  await expect(page.locator(".react-flow__node")).toHaveCount(4);

  await port(page, "Text Input", "text", "source").dragTo(
    port(page, "Text Splitter", "text", "target"),
  );
  await port(page, "Text Splitter", "documents", "source").dragTo(
    port(page, "Embeddings", "documents", "target"),
  );
  await port(page, "Text Input", "text", "source").dragTo(
    port(page, "LLM Prompt", "input", "target"),
  );
  await expect(page.locator(".react-flow__edge")).toHaveCount(3);

  // text into document[] is refused, with the reason shown
  await port(page, "LLM Prompt", "text", "source").dragTo(
    port(page, "Embeddings", "documents", "target"),
  );
  await expect(page.getByText("Documents does not accept text")).toBeVisible();
  await expect(page.locator(".react-flow__edge")).toHaveCount(3);

  await page.keyboard.press("Control+s");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.screenshot({ path: "test-results/editor.png" });
  await page.reload();
  await expect(page.getByLabel("Flow name")).toHaveValue(name);
  await expect(page.locator(".react-flow__node")).toHaveCount(4);
  await expect(page.locator(".react-flow__edge")).toHaveCount(3);

  // Deleting a node removes its edges
  await page.locator(".react-flow__node", { hasText: "Text Splitter" }).click();
  await page.keyboard.press("Delete");
  await expect(page.locator(".react-flow__edge")).toHaveCount(1);
  await page.keyboard.press("Control+s");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();

  // Client-side navigation away and back must not reuse a stale version
  await page.getByLabel("All flows").click();
  await page.getByRole("link", { name }).click();
  await expect(page.locator(".react-flow__node")).toHaveCount(3);
  await library.getByRole("button", { name: "Merge", exact: true }).click();
  await page.keyboard.press("Control+s");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();

  await page.getByLabel("All flows").click();
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: `Delete ${name}` }).click();
  await expect(page.getByRole("link", { name })).toHaveCount(0);
  expect(errors).toEqual([]);
});
