import { expect, test } from "@playwright/test";

// A phone-sized screen: the toolbar must keep its run button on screen, and an example opens
// showing the whole flow rather than a desktop-sized corner of it.
test.use({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true });

test("an example works on a phone", async ({ page }) => {
  await page.goto("/flows");
  await page.locator('a[href="/flows/example-support-triage"]').click();
  const preview = page.getByRole("button", { name: "Preview" });
  await expect(preview).toBeVisible();
  const box = await preview.boundingBox();
  expect(box && box.x + box.width).toBeLessThanOrEqual(412);

  // Every node is inside the canvas.
  const nodes = page.locator(".react-flow__node");
  await expect(nodes).toHaveCount(7);
  const pane = (await page.locator(".react-flow").boundingBox())!;
  for (const node of await nodes.all()) {
    const b = (await node.boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(pane.x - 1);
    expect(b.x + b.width).toBeLessThanOrEqual(pane.x + pane.width + 1);
  }

  await preview.click();
  await expect(page.getByRole("status").filter({ hasText: "(preview)" }).first()).toContainText(
    "Finished",
    { timeout: 30_000 },
  );
  await page.screenshot({ path: "test-results/mobile-editor.png" });
});

test("the landing page reads cleanly and scrolls on a phone", async ({ page }) => {
  await page.goto("/");
  const heading = page.getByRole("heading", { level: 1 });
  await expect(heading).toBeVisible();
  await page.waitForTimeout(1500);

  // The pipeline drawing sits below the text, not behind it.
  const art = (await page.locator("[data-art]").boundingBox())!;
  const blurb = (await page.getByText("Drag in LLM, retrieval").boundingBox())!;
  expect(art.y).toBeGreaterThanOrEqual(blurb.y + blurb.height);

  // The nav button stays on one line.
  const nav = page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Open the editor" });
  expect((await nav.boundingBox())!.height).toBeLessThan(48);

  // Native scrolling on touch screens: no smooth-scroll library, and the live canvas lets swipes through.
  await expect(page.locator("html.lenis")).toHaveCount(0);
  const preview = page.locator("#editor .react-flow").first();
  await preview.scrollIntoViewIfNeeded();
  const box = (await preview.boundingBox())!;
  const top = await page.evaluate(
    ([x, y]) => document.elementFromPoint(x!, y!)?.closest(".react-flow") === null,
    [box.x + box.width / 2, box.y + box.height / 2],
  );
  expect(top).toBe(true);
  await page.screenshot({ path: "test-results/mobile-landing.png", fullPage: true });
});
