"use client";

import { useGSAP } from "@gsap/react";
import { gsap } from "gsap";
import { MotionPathPlugin } from "gsap/MotionPathPlugin";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { SplitText } from "gsap/SplitText";
import { ArrowDown, ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { useRef } from "react";
import { useReducedMotion } from "@/lib/use-reduced-motion";

gsap.registerPlugin(useGSAP, MotionPathPlugin, ScrollTrigger, SplitText);

// Layout adapted from Watermelon UI's Hero 1 (MIT, ui.watermelon.sh). The background is a flow
// drawn in SVG that GSAP runs the way the editor runs a real one.

const HERO_BG = "#08090b";
const ACCENT = "#f2894b";

const LINKS = [
  { label: "GitHub", href: "https://github.com/divyamm04/flowforge" },
  { label: "Engine", href: "https://github.com/divyamm04/flowforge/blob/main/docs/engine.md" },
  {
    label: "Benchmarks",
    href: "https://github.com/divyamm04/flowforge/blob/main/benchmarks/RESULTS.md",
  },
];

// Hidden before the first paint only when the animation will run, so the page never flashes
// its final state first. Without JavaScript or with reduced motion everything stays visible.
const PENDING_CSS = `
@media (prefers-reduced-motion: no-preference) {
  .ff-hero:not(.ff-ready) [data-intro] { opacity: 0; }
  .ff-bob { animation: ff-bob 1.8s ease-in-out infinite; }
}
@keyframes ff-bob { 50% { transform: translateY(4px); } }`;

export function Hero() {
  const root = useRef<HTMLElement>(null);
  const reduced = useReducedMotion();

  useGSAP(
    () => {
      const el = root.current;
      if (!el) return;
      if (reduced) {
        el.classList.add("ff-ready");
        return;
      }
      const q = gsap.utils.selector(el);
      const run = buildRun(el);

      // The headline rises line by line from behind a mask.
      const heading = q("h1")[0] as HTMLElement;
      SplitText.create(heading, {
        type: "lines",
        mask: "lines",
        autoSplit: true,
        onSplit: (self) =>
          gsap.from(self.lines, { yPercent: 110, duration: 1.1, ease: "expo.out", stagger: 0.12 }),
      });
      el.classList.add("ff-ready");
      gsap.from(q("[data-intro='fade']"), {
        opacity: 0,
        y: 18,
        duration: 0.9,
        ease: "power3.out",
        stagger: 0.1,
        delay: 0.35,
      });

      // Only run while the hero is on screen.
      ScrollTrigger.create({
        trigger: el,
        start: "top bottom",
        end: "bottom top",
        onToggle: (self) => (self.isActive ? run.play() : run.pause()),
      });

      // On wide screens the drawing drifts up and fades as the page scrolls away from it. On
      // phones it sits below the text, so it stays put.
      if (window.matchMedia("(min-width: 768px)").matches)
        gsap.to(q("[data-art]"), {
          yPercent: -12,
          opacity: 0.35,
          ease: "none",
          scrollTrigger: { trigger: el, start: "top top", end: "bottom top", scrub: true },
        });

      // And leans a little towards the pointer.
      const art = q("[data-parallax]")[0] as HTMLElement;
      const toX = gsap.quickTo(art, "x", { duration: 0.8, ease: "power3.out" });
      const toY = gsap.quickTo(art, "y", { duration: 0.8, ease: "power3.out" });
      const move = (e: PointerEvent) => {
        const r = el.getBoundingClientRect();
        toX(((e.clientX - r.left) / r.width - 0.5) * -24);
        toY(((e.clientY - r.top) / r.height - 0.5) * -16);
      };
      el.addEventListener("pointermove", move);
      return () => el.removeEventListener("pointermove", move);
    },
    { scope: root, dependencies: [reduced] },
  );

  return (
    <section
      ref={root}
      className="ff-hero relative isolate flex flex-col overflow-hidden md:min-h-dvh text-white selection:bg-white selection:text-black"
      style={{ backgroundColor: HERO_BG }}
    >
      <style>{PENDING_CSS}</style>
      <div
        aria-hidden
        data-art
        data-intro
        className="pointer-events-none relative order-last -z-10 -mt-4 mb-6 h-72 w-full select-none md:absolute md:right-0 md:bottom-0 md:order-none md:m-0 md:h-[80%] md:w-[64%]"
      >
        {/* Below the text on phones, behind it to the right on wider screens. */}
        <div data-parallax className="absolute inset-0">
          <PipelineArt />
        </div>
        <div
          className="absolute inset-0"
          style={{
            background: [
              `linear-gradient(to right, ${HERO_BG} 0%, transparent 9%)`,
              `linear-gradient(to top, ${HERO_BG} 0%, transparent 18%)`,
              `radial-gradient(ellipse 95% 80% at 58% 65%, transparent 45%, ${HERO_BG} 95%)`,
            ].join(", "),
          }}
        />
      </div>

      <div className="flex flex-col justify-between px-6 pt-32 pb-6 md:flex-1 md:px-12 md:pt-36 md:pb-12 lg:px-20">
        <div className="flex max-w-[860px] flex-col gap-8 md:gap-10">
          <h1
            data-intro
            className="text-5xl leading-[1.06] font-medium tracking-[-0.04em] md:text-6xl lg:text-7xl"
          >
            Wire AI pipelines together on a canvas.
          </h1>
          <div data-intro="fade" className="flex flex-wrap items-center gap-5">
            <Link
              href="/flows"
              className="group inline-flex items-center gap-4 rounded-lg bg-white p-1 pl-4 text-sm font-medium text-black shadow-[0_4px_16px_rgba(255,255,255,0.06)] transition-colors hover:bg-white/90"
            >
              Open the editor
              <span className="flex size-8 items-center justify-center rounded-md bg-black">
                <ArrowUpRight
                  aria-hidden
                  className="size-4 text-white transition-transform duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                />
              </span>
            </Link>
            <a
              href="#editor"
              className="text-sm font-medium text-white/70 underline-offset-4 transition-colors hover:text-white hover:underline"
            >
              See it first
            </a>
          </div>
        </div>

        <div
          data-intro="fade"
          className="relative mt-auto flex w-full flex-col justify-between gap-8 pt-12 md:gap-10 md:pt-16 lg:flex-row lg:items-end"
        >
          <p className="max-w-xl text-base leading-relaxed text-white/80 md:text-lg">
            Drag in LLM, retrieval and logic nodes, connect them with typed ports, and watch them
            run on free models from Groq, Gemini or a local Ollama.
          </p>
          <div className="flex items-center gap-6 lg:gap-10">
            {LINKS.map((link) => (
              <a
                key={link.label}
                href={link.href}
                target="_blank"
                rel="noreferrer"
                className="text-base text-white/80 transition-colors hover:text-white"
              >
                {link.label}
              </a>
            ))}
          </div>
          <a
            href="#editor"
            className="hidden items-center gap-3 text-sm text-white/70 hover:text-white md:flex lg:absolute lg:bottom-1 lg:left-1/2 lg:-translate-x-1/2"
          >
            Scroll to discover
            <ArrowDown aria-hidden className="ff-bob size-4" strokeWidth={1.5} />
          </a>
        </div>
      </div>
    </section>
  );
}

type Box = { x: number; y: number; w: number; label: string };

const NODES: Box[] = [
  { x: 60, y: 470, w: 200, label: "Text Input" },
  { x: 360, y: 330, w: 210, label: "Text Splitter" },
  { x: 360, y: 600, w: 210, label: "Embeddings" },
  { x: 680, y: 470, w: 210, label: "Vector Search" },
  { x: 990, y: 400, w: 200, label: "LLM Prompt" },
  { x: 990, y: 640, w: 200, label: "Text Output" },
];
const EDGES: [number, number][] = [
  [0, 1],
  [0, 2],
  [1, 3],
  [2, 3],
  [3, 4],
  [3, 5],
];
/** Nodes that start together, as the scheduler would start them. */
const LEVELS = [[0], [1, 2], [3], [4, 5]];
/** The still frame shown without motion: a run partway along one branch. */
const LIT_NODES = new Set([2, 3]);
const LIT_EDGES = new Set(["0-2", "2-3"]);
const LLM = 4;
const OUTPUT = 5;
const H = 86;

function edgePath([a, b]: [number, number]) {
  const s = NODES[a]!;
  const t = NODES[b]!;
  const [x1, y1, x2, y2] = [s.x + s.w, s.y + H / 2, t.x, t.y + H / 2];
  const mid = (x1 + x2) / 2;
  return `M${x1} ${y1}C${mid} ${y1} ${mid} ${y2} ${x2} ${y2}`;
}

/**
 * The run, as a looping timeline: the flow draws itself once, then each level of nodes lights up,
 * sends particles down its edges and hands over to the next, the LLM node streams, the output
 * gets its check, and everything settles before the next run.
 */
function buildRun(el: HTMLElement) {
  const q = gsap.utils.selector(el);
  const node = (i: number, part: string) => q(`[data-node="${i}"] [data-part="${part}"]`);
  const edge = (a: number, b: number, part: string) =>
    el.querySelector<SVGPathElement>(`[data-edge="${a}-${b}"][data-part="${part}"]`)!;

  for (const [a, b] of EDGES) {
    for (const part of ["base", "hot"]) {
      const path = edge(a, b, part);
      const length = path.getTotalLength();
      gsap.set(path, { strokeDasharray: length, strokeDashoffset: length });
    }
  }
  gsap.set(q("[data-part='halo'], [data-part='ring'], [data-part='check']"), { opacity: 0 });
  gsap.set(q("[data-part='hot']"), { opacity: 1 });
  gsap.set(q("[data-part='streams']"), { opacity: 1 });
  gsap.set(q("[data-part='status']"), { fill: "#2a2e35" });
  gsap.set(q("[data-part='stream']"), { scaleX: 0, transformOrigin: "left center" });
  gsap.set(q("[data-part='dot']"), { opacity: 0 });

  // Drawn once: the grid, then the cards from left to right, then the wiring.
  const intro = gsap.timeline({ delay: 0.2 });
  intro
    .from(q("[data-part='grid']"), { opacity: 0, duration: 1.2, ease: "power1.out" })
    .from(
      q("[data-node]"),
      {
        opacity: 0,
        y: 14,
        scale: 0.96,
        transformOrigin: "50% 50%",
        duration: 0.7,
        ease: "power3.out",
        stagger: { each: 0.09, from: "start" },
      },
      0.2,
    )
    .to(
      EDGES.map(([a, b]) => edge(a, b, "base")),
      { strokeDashoffset: 0, duration: 0.9, ease: "power2.inOut", stagger: 0.07 },
      0.7,
    );

  const run = gsap.timeline({ repeat: -1, repeatDelay: 1.4, paused: true });
  LEVELS.forEach((level, step) => {
    const at = step * 1.25;
    // The level starts: rings and halos come on.
    for (const i of level) {
      run
        .to(node(i, "ring"), { opacity: 1, duration: 0.25 }, at)
        .to(node(i, "halo"), { opacity: 0.55, duration: 0.35, yoyo: true, repeat: 1 }, at)
        .to(node(i, "status"), { fill: ACCENT, duration: 0.2 }, at);
    }
    // Its results travel down the outgoing edges.
    const outgoing = EDGES.filter(([a]) => level.includes(a));
    for (const [a, b] of outgoing) {
      const hot = edge(a, b, "hot");
      const dot = q(`[data-edge="${a}-${b}"][data-part="dot"]`)[0]!;
      run
        .to(hot, { strokeDashoffset: 0, duration: 0.7, ease: "power2.inOut" }, at + 0.55)
        .set(dot, { opacity: 1 }, at + 0.55)
        .to(
          dot,
          {
            duration: 0.7,
            ease: "power2.inOut",
            motionPath: { path: hot, align: hot, alignOrigin: [0.5, 0.5] },
          },
          at + 0.55,
        )
        .to(dot, { opacity: 0, duration: 0.15 }, at + 1.2);
    }
  });
  const last = (LEVELS.length - 1) * 1.25;
  // The model streams its reply into its card, and the output is ticked off.
  run
    .to(
      node(LLM, "stream"),
      { scaleX: 1, duration: 1.1, ease: "steps(9)", stagger: 0.35 },
      last + 0.15,
    )
    .to(node(OUTPUT, "check"), { opacity: 1, duration: 0.3, ease: "back.out(3)" }, last + 0.6);
  // Settle back to idle before the next run.
  const end = last + 2.4;
  run
    .to(
      q("[data-part='ring'], [data-part='check']"),
      { opacity: 0, duration: 0.6, ease: "power1.inOut" },
      end,
    )
    .to(q("[data-part='status']"), { fill: "#2a2e35", duration: 0.6 }, end)
    .to(q("[data-part='stream']"), { scaleX: 0, duration: 0.6, ease: "power2.in" }, end)
    .to(
      EDGES.map(([a, b]) => edge(a, b, "hot")),
      {
        strokeDashoffset: (_: number, target: SVGPathElement) => -target.getTotalLength(),
        duration: 0.8,
        ease: "power2.in",
      },
      end,
    )
    .set(
      EDGES.map(([a, b]) => edge(a, b, "hot")),
      { strokeDashoffset: (_: number, target: SVGPathElement) => target.getTotalLength() },
    );

  intro.eventCallback("onComplete", () => {
    if (ScrollTrigger.isInViewport(el)) run.play();
  });
  return run;
}

/** A flow drawn like the editor's canvas: dotted grid, node cards and the edges between them. */
function PipelineArt() {
  return (
    <svg
      viewBox="0 0 1240 800"
      preserveAspectRatio="xMaxYMax meet"
      className="absolute inset-0 h-full w-full"
    >
      <defs>
        <pattern id="ff-dots" width="28" height="28" patternUnits="userSpaceOnUse">
          <circle cx="1.5" cy="1.5" r="1.5" fill="#ffffff" opacity="0.13" />
        </pattern>
        <radialGradient id="ff-ember" cx="55%" cy="62%" r="55%">
          <stop offset="0" stopColor={ACCENT} stopOpacity="0.24" />
          <stop offset="1" stopColor={ACCENT} stopOpacity="0" />
        </radialGradient>
        <filter id="ff-glow" x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="7" />
        </filter>
      </defs>
      <g data-part="grid">
        <rect width="1240" height="800" fill="url(#ff-dots)" />
        <rect width="1240" height="800" fill="url(#ff-ember)" />
      </g>
      {EDGES.map(([a, b]) => {
        const d = edgePath([a, b]);
        const id = `${a}-${b}`;
        return (
          <g key={id}>
            <path
              data-edge={id}
              data-part="base"
              d={d}
              fill="none"
              stroke="#ffffff"
              strokeOpacity="0.2"
              strokeWidth="1.5"
            />
            <path
              data-edge={id}
              data-part="hot"
              d={d}
              fill="none"
              stroke={ACCENT}
              strokeWidth="2.5"
              opacity={LIT_EDGES.has(id) ? 1 : 0}
            />
            <circle
              data-edge={id}
              data-part="dot"
              r="5"
              fill="#ffd2b3"
              stroke={ACCENT}
              strokeWidth="2"
              opacity="0"
            />
          </g>
        );
      })}
      {NODES.map((n, i) => (
        <g key={n.label} data-node={i}>
          <rect
            data-part="halo"
            x={n.x - 6}
            y={n.y - 6}
            width={n.w + 12}
            height={H + 12}
            rx="18"
            fill={ACCENT}
            filter="url(#ff-glow)"
            opacity={LIT_NODES.has(i) ? 0.35 : 0}
          />
          <rect
            x={n.x}
            y={n.y}
            width={n.w}
            height={H}
            rx="12"
            fill="#121418"
            stroke="#ffffff"
            strokeOpacity="0.16"
            strokeWidth="1.5"
          />
          <rect
            data-part="ring"
            x={n.x}
            y={n.y}
            width={n.w}
            height={H}
            rx="12"
            fill="none"
            stroke={ACCENT}
            strokeWidth="1.5"
            opacity={LIT_NODES.has(i) ? 1 : 0}
          />
          <rect
            x={n.x + 16}
            y={n.y + 18}
            width="18"
            height="18"
            rx="5"
            fill="#ffffff"
            opacity="0.12"
          />
          <text
            x={n.x + 44}
            y={n.y + 32}
            fill="#ffffff"
            fillOpacity="0.85"
            fontSize="15"
            fontWeight="600"
          >
            {n.label}
          </text>
          <circle
            data-part="status"
            cx={n.x + n.w - 20}
            cy={n.y + 27}
            r="4"
            fill={LIT_NODES.has(i) ? ACCENT : "#2a2e35"}
          />
          {i === OUTPUT && (
            <path
              data-part="check"
              d={`M${n.x + n.w - 26} ${n.y + 27}l4 4l8 -9`}
              fill="none"
              stroke="#7ee2a8"
              opacity="0"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
          <rect
            x={n.x + 16}
            y={n.y + 54}
            width={n.w * 0.55}
            height="6"
            rx="3"
            fill="#ffffff"
            opacity="0.1"
          />
          <rect
            x={n.x + 16}
            y={n.y + 66}
            width={n.w * 0.35}
            height="6"
            rx="3"
            fill="#ffffff"
            opacity="0.07"
          />
          {i === LLM && (
            <g data-part="streams" opacity="0">
              <rect
                data-part="stream"
                x={n.x + 16}
                y={n.y + 54}
                width={n.w * 0.7}
                height="6"
                rx="3"
                fill={ACCENT}
                opacity="0.85"
              />
              <rect
                data-part="stream"
                x={n.x + 16}
                y={n.y + 66}
                width={n.w * 0.45}
                height="6"
                rx="3"
                fill={ACCENT}
                opacity="0.6"
              />
            </g>
          )}
          <circle cx={n.x} cy={n.y + H / 2} r="5" fill="#2a2e35" />
          <circle cx={n.x + n.w} cy={n.y + H / 2} r="5" fill="#2a2e35" />
        </g>
      ))}
    </svg>
  );
}
