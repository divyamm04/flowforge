/**
 * Glowing dots that travel along an edge when a value crosses it.
 *
 * Performance notes (measured on the 100-node stress test):
 * - Dots are HTML elements in a layer inside React Flow's viewport, moved only with CSS
 *   transform and opacity, so the GPU compositor moves them without repainting anything. Earlier
 *   they were SVG circles inside the edge layer, and every frame repainted all 160 edges.
 * - Each edge's path is sampled into a small table of points once (and again only when the edge
 *   moves); frames interpolate in that table. Calling getPointAtLength per dot per frame took a
 *   third of the main thread.
 * - Finished dots go back to a pool and are reused, so the browser does not build and tear down a
 *   GPU layer for every dot.
 * - One requestAnimationFrame loop drives every dot, outside React.
 */

const MAX_PARTICLES = 300;
const SPEED_PX_PER_MS = 0.55;
const STAGGER_MS = 90;

interface Samples {
  d: string;
  xs: Float32Array;
  ys: Float32Array;
}

interface Particle {
  el: HTMLDivElement;
  path: SVGPathElement;
  radius: number;
  start: number;
  duration: number;
}

const samples = new WeakMap<SVGPathElement, Samples>();
const active = new Set<Particle>();
const pool: HTMLDivElement[] = [];
let frame = 0;

function release(p: Particle) {
  p.el.style.opacity = "0";
  pool.push(p.el);
  active.delete(p);
}

function acquire(layer: Element): HTMLDivElement {
  // A pooled dot is only reused while it still sits in the current canvas.
  while (pool.length) {
    const el = pool.pop()!;
    if (el.parentElement === layer) return el;
    el.remove();
  }
  const el = document.createElement("div");
  el.className = "particle";
  el.style.opacity = "0";
  layer.appendChild(el);
  return el;
}

const reducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Bigger payloads send more and larger dots: 1 dot for a word, 4 for a large document. */
export function particleCount(bytes: number): number {
  return Math.min(4, 1 + Math.floor(Math.log10(Math.max(1, bytes)) / 1.2));
}

export function particleRadius(bytes: number): number {
  return 3 + Math.min(2.5, Math.log10(Math.max(1, bytes)) * 0.5);
}

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/** Points along the path, measured once per shape of the edge. */
function sample(path: SVGPathElement): Samples | null {
  const d = path.getAttribute("d") ?? "";
  const cached = samples.get(path);
  if (cached && cached.d === d) return cached;
  const length = path.getTotalLength();
  if (!length) return null;
  const count = Math.max(16, Math.min(96, Math.round(length / 12)));
  const xs = new Float32Array(count + 1);
  const ys = new Float32Array(count + 1);
  for (let i = 0; i <= count; i++) {
    const p = path.getPointAtLength((i / count) * length);
    xs[i] = p.x;
    ys[i] = p.y;
  }
  const fresh = { d, xs, ys };
  samples.set(path, fresh);
  return fresh;
}

function tick(now: number) {
  for (const p of active) {
    const t = (now - p.start) / p.duration;
    if (t < 0) continue;
    const s = t < 1 && p.path.isConnected ? sample(p.path) : null;
    if (!s) {
      release(p);
      continue;
    }
    const f = ease(t) * (s.xs.length - 1);
    const i = Math.min(Math.floor(f), s.xs.length - 2);
    const k = f - i;
    const x = s.xs[i]! + (s.xs[i + 1]! - s.xs[i]!) * k;
    const y = s.ys[i]! + (s.ys[i + 1]! - s.ys[i]!) * k;
    p.el.style.transform = `translate3d(${x - p.radius}px, ${y - p.radius}px, 0)`;
    // Fade in at the source and out at the target, so dots do not pop.
    p.el.style.opacity = String(Math.min(1, t * 8, (1 - t) * 8));
  }
  frame = active.size ? requestAnimationFrame(tick) : 0;
}

function flashEdge(wrapper: Element) {
  wrapper.classList.remove("edge-flash");
  wrapper.classList.add("edge-flash");
  setTimeout(() => wrapper.classList.remove("edge-flash"), 500);
}

/** Sends dots along an edge. With reduced motion, the edge lights up briefly instead. */
export function emitParticles(edgeId: string, bytes: number): void {
  const wrapper = document.querySelector(`.react-flow__edge[data-id="${CSS.escape(edgeId)}"]`);
  if (!wrapper) return;
  if (reducedMotion()) return flashEdge(wrapper);
  const path = wrapper.querySelector<SVGPathElement>("path.react-flow__edge-path");
  const layer = document.querySelector(".particle-layer");
  if (!path || !layer || active.size >= MAX_PARTICLES) return;
  const shape = sample(path);
  if (!shape) return;
  const length = path.getTotalLength();
  const duration = Math.min(1400, Math.max(450, length / SPEED_PX_PER_MS));
  const radius = particleRadius(bytes) * 2;
  const now = performance.now();
  for (let i = 0; i < particleCount(bytes); i++) {
    const el = acquire(layer);
    el.style.width = el.style.height = `${radius * 2}px`;
    active.add({ el, path, radius, start: now + i * STAGGER_MS, duration });
  }
  if (!frame) frame = requestAnimationFrame(tick);
}

export function clearParticles(): void {
  for (const p of active) p.el.remove();
  for (const el of pool) el.remove();
  active.clear();
  pool.length = 0;
  cancelAnimationFrame(frame);
  frame = 0;
}

export const activeParticles = () => active.size;
