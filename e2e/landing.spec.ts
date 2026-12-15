import { expect, test } from "@playwright/test";

// Use the real GPU on Windows. Software WebGL renders the shaders at a few frames a second.
if (process.platform === "win32")
  test.use({
    launchOptions: { args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"] },
  });
test.setTimeout(90_000);

test("landing page renders its effects and leads to the editor", async ({ page }) => {
  test.skip(!!process.env.CI, "CI runners have no GPU, and software WebGL is too slow to measure");
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));

  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Wire AI pipelines");
  // The hero is static: its drawing is SVG, there from the first paint.
  await expect(page.locator("main section").first().locator("svg").first()).toBeVisible();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: "test-results/landing-hero.png" });

  await page.locator("#editor").scrollIntoViewIfNeeded();
  await page.waitForTimeout(2000);
  await expect(page.locator("#editor .react-flow__node")).toHaveCount(8);
  await page.screenshot({ path: "test-results/landing-editor.png" });

  await page.locator("#engine").scrollIntoViewIfNeeded();
  await page.waitForTimeout(2000);
  await expect(page.locator("#engine canvas")).toHaveCount(1);
  await page.screenshot({ path: "test-results/landing-engine.png" });

  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Open the editor" })
    .click();
  await expect(page).toHaveURL(/\/flows$/);
  expect(errors).toEqual([]);
});

test("landing page without motion", async ({ browser }) => {
  const context = await browser.newContext({
    reducedMotion: "reduce",
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: "test-results/landing-mobile.png", fullPage: true });
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
  await context.close();
});
