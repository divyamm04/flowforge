"use client";

import { catalog } from "@flowforge/shared";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useRef } from "react";
import { BrandMark } from "@/components/brand-mark";
import { ThemeToggle } from "@/components/theme";
import { useReducedMotion } from "@/lib/use-reduced-motion";
import CountUp from "@/vendor/react-bits/CountUp";
import SplitText from "@/vendor/react-bits/SplitText";
import { HERO_FALLBACK } from "./hero-gradient";
import { SmoothScroll, useScrollReveal } from "./smooth-scroll";

// WebGL pieces load after the page is interactive and never on the server.
const HeroGradient = dynamic(() => import("./hero-gradient").then((m) => m.HeroGradient), {
  ssr: false,
});
const MetalLogo = dynamic(() => import("./metal-logo").then((m) => m.MetalLogo), {
  ssr: false,
  loading: () => <BrandMark size={128} className="text-accent" />,
});
const VantaNet = dynamic(() => import("./vanta-net").then((m) => m.VantaNet), { ssr: false });
const LiquidGlass = dynamic(() => import("./liquid-glass").then((m) => m.LiquidGlass), {
  ssr: false,
  loading: () => <div className="h-14 rounded-2xl border border-white/10 bg-surface/80" />,
});
const FlowPreview = dynamic(() => import("./flow-preview").then((m) => m.FlowPreview), {
  ssr: false,
});

const STATS = [
  { value: catalog.nodeTypes.length, label: "node types, from LLM prompts to vector search" },
  { value: Object.keys(catalog.accepts).length, label: "port data types, checked as you connect" },
  { value: 5, label: "LLM providers planned, all with free options" },
];

const ENGINE = [
  ["Parallel by default", "Every node whose inputs are ready runs at once, under a global limit."],
  ["Live over SSE", "Node states, streamed tokens and data on each edge arrive as events."],
  [
    "Built to recover",
    "Retries with backoff, timeouts, cancellation, and reconnect with catch-up.",
  ],
  ["Debuggable", "Inspect any node's input and output, re-run one node, replay the whole run."],
] as const;

const PRIMARY =
  "inline-flex items-center gap-2 rounded-lg bg-accent px-5 py-3 font-medium text-on-accent transition-transform hover:-translate-y-0.5";

export function Landing() {
  const root = useRef<HTMLElement>(null);
  const reduced = useReducedMotion();
  useScrollReveal(root, reduced);

  return (
    <main ref={root} className="min-h-dvh overflow-x-clip">
      <SmoothScroll />

      <div className="fixed inset-x-0 top-3 z-30 px-4">
        <LiquidGlass className="mx-auto max-w-5xl" radius={16} source="[data-glass-source] canvas">
          <nav aria-label="Main" className="flex h-14 items-center gap-2 px-4 text-text">
            <Link href="/" className="mr-auto flex items-center gap-2 font-semibold">
              <BrandMark size={22} className="text-accent" />
              FlowForge
            </Link>
            <a
              href="#editor"
              className="hidden rounded-md px-3 py-2 text-sm hover:bg-raised sm:block"
            >
              Editor
            </a>
            <a
              href="#engine"
              className="hidden rounded-md px-3 py-2 text-sm hover:bg-raised sm:block"
            >
              How runs work
            </a>
            <ThemeToggle className="rounded-md p-2 text-muted hover:bg-raised hover:text-text" />
            <Link
              href="/flows"
              className="rounded-md bg-accent px-3 py-2 text-sm font-medium text-on-accent"
            >
              Open the editor
            </Link>
          </nav>
        </LiquidGlass>
      </div>

      <section
        className="relative isolate flex min-h-[92dvh] items-center overflow-hidden px-4 pt-24 pb-16 text-white"
        style={{ background: HERO_FALLBACK }}
      >
        <HeroGradient />
        <div className="relative mx-auto w-full max-w-5xl">
          <MetalLogo size={128} />
          <SplitText
            tag="h1"
            text="Wire AI pipelines together on a canvas."
            splitType="words"
            effect="rise"
            delay={60}
            duration={0.9}
            trigger="load"
            textAlign="left"
            className="mt-8 max-w-3xl text-5xl leading-[1.05] font-semibold tracking-tight sm:text-7xl"
          />
          <p className="mt-6 max-w-xl text-lg text-white/80">
            Drag in LLM, retrieval and logic nodes, connect them with typed ports, and run them on
            free models from Groq, Gemini or a local Ollama.
          </p>
          <div className="mt-10 flex flex-wrap items-center gap-4">
            <Link href="/flows" className={PRIMARY}>
              Open the editor
            </Link>
            <a
              href="#editor"
              className="rounded-lg px-4 py-3 text-white/85 underline-offset-4 hover:underline"
            >
              See it first
            </a>
          </div>
        </div>
      </section>

      <section id="editor" className="scroll-mt-24 px-4 py-24">
        <div className="mx-auto max-w-5xl">
          <h2 data-reveal className="max-w-2xl text-3xl font-semibold tracking-tight sm:text-4xl">
            The canvas below is the real editor.
          </h2>
          <p data-reveal className="mt-4 max-w-2xl text-muted">
            This is the Chat with PDF template. A file is split, embedded and stored. The search
            only runs once the store exists, because it needs the collection that the upsert
            produces. The editor refuses connections whose types do not fit and explains why.
          </p>
          <div
            data-reveal
            className="mt-10 h-[420px] overflow-hidden rounded-xl border border-line bg-bg sm:h-[480px]"
          >
            <FlowPreview />
          </div>
          <dl className="mt-16 grid gap-10 sm:grid-cols-3">
            {STATS.map(({ value, label }) => (
              <div key={label} data-reveal>
                <dt className="sr-only">{label}</dt>
                <dd>
                  <CountUp
                    from={reduced ? value : 0}
                    to={value}
                    duration={1.6}
                    className="text-5xl font-semibold text-accent"
                  />
                  <p className="mt-2 text-muted">{label}</p>
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section id="engine" className="relative isolate scroll-mt-24 overflow-hidden px-4 py-28">
        {/* The net fades out behind the text column so the copy stays readable. */}
        <div
          aria-hidden
          className="absolute inset-0 -z-10 opacity-70"
          style={{ maskImage: "linear-gradient(to right, transparent 40%, black 85%)" }}
        >
          <VantaNet className="h-full w-full" />
        </div>
        <div className="mx-auto max-w-5xl">
          <p data-reveal className="text-sm font-medium text-accent">
            In development
          </p>
          <h2
            data-reveal
            className="mt-2 max-w-2xl text-3xl font-semibold tracking-tight sm:text-4xl"
          >
            Runs execute as a graph, and you watch them happen.
          </h2>
          <p data-reveal className="mt-4 max-w-2xl text-muted">
            The execution engine is the next phase. This is how it is designed.
          </p>
          <ul className="mt-12 grid gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-2">
            {ENGINE.map(([title, body]) => (
              <li key={title} data-reveal className="bg-surface/90 p-6">
                <h3 className="font-medium">{title}</h3>
                <p className="mt-2 text-sm text-muted">{body}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="px-4 py-24">
        <div
          data-reveal
          className="mx-auto flex max-w-5xl flex-col items-start gap-6 sm:flex-row sm:items-center sm:justify-between"
        >
          <h2 className="text-2xl font-semibold tracking-tight">Start with an empty canvas.</h2>
          <Link href="/flows" className={PRIMARY}>
            Open the editor
          </Link>
        </div>
      </section>

      <footer className="border-t border-line px-4 py-8 text-sm text-muted">
        <div className="mx-auto max-w-5xl">
          FlowForge is a portfolio project and is in active development.
        </div>
      </footer>
    </main>
  );
}
