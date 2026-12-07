import { expect, test, type Page } from "@playwright/test";

const port = (page: Page, node: string, name: string, type: "source" | "target") =>
  page
    .locator(".react-flow__node", { hasText: node })
    .locator(`.react-flow__handle.${type}[data-handleid="${name}"]`);

test("build, validate, save and reload a flow", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));

  await page.goto("/flows");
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

test("settings, undo, groups, palette, layout and autosave", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));

  await page.goto("/flows");
  await page.getByRole("button", { name: "New flow" }).click();
  const library = page.getByLabel("Node library");
  const nodes = page.locator(".react-flow__node-flow");

  // Command palette adds a node
  await page.locator(".react-flow__pane").click();
  await page.keyboard.press("Control+k");
  await page.getByPlaceholder("Search actions and nodes").fill("LLM Prompt");
  await page.keyboard.press("Enter");
  await expect(nodes).toHaveCount(1);

  // Template variables in the settings panel become ports
  const panel = page.getByLabel("Node settings");
  await expect(panel).toBeVisible();
  await panel.getByLabel("Prompt", { exact: true }).fill("Answer {{question}} using {{context}}");
  const llm = page.locator(".react-flow__node", { hasText: "LLM Prompt" });
  await expect(llm.locator('[data-handleid="question"]')).toHaveCount(1);
  await expect(llm.locator('[data-handleid="context"]')).toHaveCount(1);

  // Number validation
  await panel.getByLabel("Temperature").fill("5");
  await expect(panel.getByText("Must be at most 2")).toBeVisible();
  await panel.getByLabel("Temperature").fill("0.3");

  // Undo and redo
  await library.getByRole("button", { name: "Merge", exact: true }).click();
  await expect(nodes).toHaveCount(2);
  await page.locator(".react-flow__pane").click();
  await page.keyboard.press("Control+z");
  await expect(nodes).toHaveCount(1);
  await page.keyboard.press("Control+Shift+z");
  await expect(nodes).toHaveCount(2);

  // Group everything, then auto-layout
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+g");
  await expect(page.locator(".react-flow__node-frame")).toHaveCount(1);
  await page.keyboard.press("Shift+L");
  await page.waitForTimeout(1200);

  // Duplicate
  await llm.first().click();
  await page.keyboard.press("Control+d");
  await expect(nodes).toHaveCount(3);

  // Autosave, then reload restores everything
  await expect(page.getByText("Saved", { exact: true })).toBeVisible({ timeout: 10_000 });
  await page.screenshot({ path: "test-results/editor-1b.png" });
  await page.reload();
  await expect(nodes).toHaveCount(3);
  await expect(page.locator(".react-flow__node-frame")).toHaveCount(1);
  await expect(llm.first().locator('[data-handleid="question"]')).toHaveCount(1);

  // Light theme
  await page.getByRole("button", { name: "Switch to light theme" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.screenshot({ path: "test-results/editor-light.png" });
  expect(errors).toEqual([]);
});

test("loop containers keep their children inside", async ({ page }) => {
  await page.goto("/flows");
  await page.getByRole("button", { name: "New flow" }).click();
  const canvas = page.locator(".react-flow");
  const library = page.getByLabel("Node library");
  await library
    .getByRole("button", { name: "Loop", exact: true })
    .dragTo(canvas, { targetPosition: { x: 200, y: 120 } });
  const loop = page
    .locator(".react-flow__node", { hasText: "Run a subgraph" })
    .or(page.locator(".react-flow__node", { hasText: "Drop nodes here" }));
  await expect(loop).toHaveCount(1);
  const box = (await loop.boundingBox())!;
  await library.getByRole("button", { name: "LLM Prompt", exact: true }).dragTo(canvas, {
    targetPosition: { x: box.x - 256 + box.width / 2, y: box.y - 56 + box.height - 70 },
  });
  const child = page.locator(".react-flow__node", { hasText: "LLM Prompt" });
  await expect(child).toHaveCount(1);
  // The loop's inner "Each item" port connects to the child
  await loop
    .locator('.react-flow__handle.source[data-handleid="item"]')
    .dragTo(child.locator('[data-handleid="input"]'));
  await expect(page.locator(".react-flow__edge")).toHaveCount(1);
  await page.screenshot({ path: "test-results/loop.png" });
});

test("run a flow from the editor and see each node's result", async ({ page }) => {
  // No provider set up, so a new LLM node stays on Ollama and fails the same way everywhere.
  await page.route("**/api/providers", (route) => route.fulfill({ json: [] }));
  await page.goto("/flows");
  await page.getByRole("button", { name: "New flow" }).click();
  await page.getByLabel("Flow name").fill(`E2E run ${Date.now()}`);
  const canvas = page.locator(".react-flow");
  const library = page.getByLabel("Node library");
  const place = async (label: string, x: number, y: number) =>
    library
      .getByRole("button", { name: label, exact: true })
      .dragTo(canvas, { targetPosition: { x, y } });
  await place("Text Input", 60, 100);
  await place("Text Output", 460, 60);
  await place("LLM Prompt", 460, 300);
  await port(page, "Text Input", "text", "source").dragTo(
    port(page, "Text Output", "text", "target"),
  );
  await port(page, "Text Input", "text", "source").dragTo(
    port(page, "LLM Prompt", "input", "target"),
  );
  await expect(page.locator(".react-flow__edge")).toHaveCount(2);

  await page.locator(".react-flow__node", { hasText: "Text Input" }).click();
  await page.getByLabel("Text", { exact: true }).fill("Hello from the run");

  // Run saves the edits first, so the run sees the new text.
  await page.getByRole("button", { name: "Run", exact: true }).click();
  const output = page.locator(".react-flow__node", { hasText: "Text Output" });
  await expect(output).toContainText("Done");
  await expect(output).toContainText("Hello from the run");
  await expect(output.locator(".node-card")).toHaveAttribute("data-run", "succeeded");

  // The LLM node defaults to Ollama, which is not set up here, so it fails with the setup hint.
  const llm = page.locator(".react-flow__node", { hasText: "LLM Prompt" });
  await expect(llm).toContainText("Failed");
  await expect(llm).toContainText("The ollama provider is not set up");
  await expect(page.getByText("Run failed: 1 node failed.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Run", exact: true })).toBeEnabled();
  await page.screenshot({ path: "test-results/run.png" });

  // The worker kept the run, so it replays from the history after a reload.
  await page.reload();
  await expect(output.locator(".node-card")).not.toHaveAttribute("data-run");
  await page.getByRole("button", { name: "Run history" }).click();
  const runs = page.getByRole("list", { name: "Recent runs" }).getByRole("button");
  await expect(runs).toHaveCount(1);
  await expect(runs.first()).toContainText("Failed");
  await page.screenshot({ path: "test-results/run-history.png" });
  await runs.first().click();
  await expect(output).toContainText("Hello from the run");
  await expect(llm).toContainText("The ollama provider is not set up");

  // Per-run limits are kept with the flow and outlive a reload.
  await page.getByRole("button", { name: "Run limits" }).click();
  const limits = page.getByRole("dialog", { name: "Run limits" });
  await expect(limits.getByText(/Last 24 hours: .* runs?/)).toBeVisible();
  await limits.getByLabel("Most tokens per run").fill("2.5");
  await limits.getByRole("button", { name: "Save limits" }).click();
  await expect(limits.getByRole("alert")).toHaveText("Tokens must be a whole number above 0.");
  await limits.getByLabel("Most tokens per run").fill("5000");
  await limits.getByRole("button", { name: "Save limits" }).click();
  await expect(page.getByText("Run limits saved")).toBeVisible();
  await page.screenshot({ path: "test-results/run-limits.png" });
  await page.reload();
  await page.getByRole("button", { name: "Run limits" }).click();
  await expect(page.getByLabel("Most tokens per run")).toHaveValue("5000");
});

test("pick an LLM provider and model from the lists", async ({ page }) => {
  // A fixed list, so the test does not depend on which keys this machine has.
  await page.route("**/api/providers", (route) =>
    route.fulfill({
      json: [
        {
          name: "groq",
          label: "Groq",
          configured: true,
          models: ["openai/gpt-oss-20b", "qwen/qwen3.8-27b"],
          defaultModel: "openai/gpt-oss-20b",
          setupHint: "Add GROQ_API_KEY to apps/api/.env",
        },
        {
          name: "gemini",
          label: "Gemini",
          configured: false,
          models: [],
          defaultModel: "gemini-2.5-flash",
          setupHint: "Add GEMINI_API_KEY to apps/api/.env",
        },
        {
          name: "ollama",
          label: "Ollama (on this computer)",
          configured: false,
          models: [],
          defaultModel: "llama3.2:3b",
          setupHint: "Start Ollama",
        },
      ],
    }),
  );
  await page.goto("/flows");
  await page.getByRole("button", { name: "New flow" }).click();
  await page
    .getByLabel("Node library")
    .getByRole("button", { name: "LLM Prompt", exact: true })
    .dragTo(page.locator(".react-flow"), { targetPosition: { x: 300, y: 150 } });
  const node = page.locator(".react-flow__node", { hasText: "LLM Prompt" });
  await node.click();

  const provider = page.getByLabel("Provider", { exact: true });
  const model = page.getByLabel("Model", { exact: true });
  // A new node starts on the first provider that is set up.
  await expect(provider).toHaveValue("groq");
  await expect(node).toContainText("openai/gpt-oss-20b");
  await provider.selectOption("ollama");
  await expect(provider.locator("option", { hasText: "Groq" })).toHaveText("Groq");
  await expect(provider.locator("option", { hasText: "Gemini" })).toHaveText("Gemini (not set up)");

  // Switching provider picks that provider's recommended model.
  await provider.selectOption("groq");
  await expect(model).toHaveValue("openai/gpt-oss-20b");
  await expect(node).toContainText("openai/gpt-oss-20b");
  await model.selectOption("qwen/qwen3.8-27b");
  await expect(node).toContainText("qwen/qwen3.8-27b");

  // Any other name can be typed.
  await model.selectOption({ label: "Other model…" });
  await page.getByLabel("Model name").fill("my-fine-tune");
  await expect(node).toContainText("my-fine-tune");

  // A provider without a key says how to set it up, and the model is typed.
  await provider.selectOption("gemini");
  await expect(page.getByText("Add GEMINI_API_KEY to apps/api/.env")).toBeVisible();
  await expect(model).toHaveValue("gemini-2.5-flash");
  await page.screenshot({ path: "test-results/models.png" });
});

test("upload a file and run a flow that reads it", async ({ page }) => {
  await page.goto("/flows");
  await page.getByRole("button", { name: "New flow" }).click();
  await page.getByLabel("Flow name").fill(`E2E file ${Date.now()}`);
  const canvas = page.locator(".react-flow");
  const library = page.getByLabel("Node library");
  await library
    .getByRole("button", { name: "File Upload", exact: true })
    .dragTo(canvas, { targetPosition: { x: 80, y: 120 } });
  await library
    .getByRole("button", { name: "Text Output", exact: true })
    .dragTo(canvas, { targetPosition: { x: 480, y: 120 } });
  await port(page, "File Upload", "text", "source").dragTo(
    port(page, "Text Output", "text", "target"),
  );

  await page.locator(".react-flow__node", { hasText: "File Upload" }).click();
  await page.getByLabel("File", { exact: true }).setInputFiles({
    name: "minutes.md",
    mimeType: "text/markdown",
    buffer: Buffer.from("# Meeting minutes\n\nWe agreed to ship on Friday."),
  });
  const settings = page.getByLabel("Node settings");
  await expect(settings).toContainText("minutes.md");
  await expect(settings).toContainText("We agreed to ship on Friday.");
  await expect(page.locator(".react-flow__node", { hasText: "File Upload" })).toContainText(
    "minutes.md",
  );

  // A file with no text is refused with the reason.
  await settings.getByRole("button", { name: "Replace" }).click();
  await page.getByLabel("File", { exact: true }).setInputFiles({
    name: "photo.png",
    mimeType: "image/png",
    buffer: Buffer.from("not text"),
  });
  await expect(settings.getByRole("alert")).toHaveText(
    "photo.png is not a PDF, DOCX, TXT or Markdown file",
  );
  await expect(settings).toContainText("minutes.md");

  await page.getByRole("button", { name: "Run", exact: true }).click();
  const output = page.locator(".react-flow__node", { hasText: "Text Output" });
  await expect(output).toContainText("We agreed to ship on Friday.");
  await expect(page.getByText(/Run finished in/)).toBeVisible();
});
