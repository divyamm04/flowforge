// Measures landing-page frame rate. Needs `pnpm dev` running. Usage: npx tsx benchmarks/landing-fps.ts [gpu]
import { chromium } from "@playwright/test";

const gpu = process.argv[2] === "gpu";
const browser = await chromium.launch({
  args: gpu
    ? [
        "--use-angle=d3d11",
        "--enable-gpu",
        "--ignore-gpu-blocklist",
        "--enable-unsafe-swiftshader=false",
      ]
    : [],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto("http://localhost:3100/");
await page.waitForTimeout(3000);
const FPS_SCRIPT = `new Promise((resolve) => {
  let frames = 0;
  const start = performance.now();
  const tick = () => {
    frames++;
    if (performance.now() - start < 2000) requestAnimationFrame(tick);
    else resolve(Math.round((frames * 1000) / (performance.now() - start)));
  };
  requestAnimationFrame(tick);
})`;
const fps = () => page.evaluate(FPS_SCRIPT);
const renderer = await page.evaluate(() => {
  const gl = document.createElement("canvas").getContext("webgl");
  const ext = gl?.getExtension("WEBGL_debug_renderer_info");
  return ext ? gl!.getParameter(ext.UNMASKED_RENDERER_WEBGL) : "unknown";
});
console.log(gpu ? "GPU" : "default", "renderer:", renderer);
console.log("hero fps", await fps(), "canvases", await page.locator("canvas").count());
await page.evaluate(() => document.querySelector("#editor")!.scrollIntoView());
await page.waitForTimeout(1500);
console.log("editor fps", await fps(), "canvases", await page.locator("canvas").count());
await page.evaluate(() => document.querySelector("#engine")!.scrollIntoView());
await page.waitForTimeout(1500);
console.log("engine fps", await fps(), "canvases", await page.locator("canvas").count());
await browser.close();
