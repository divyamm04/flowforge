"use client";

import { LiquidMetal } from "@paper-design/shaders-react";
import { useEffect, useState } from "react";
import { BrandMark } from "@/components/brand-mark";
import { WebGLBoundary, supportsWebGL } from "@/components/webgl-boundary";
import { useReducedMotion } from "@/lib/use-reduced-motion";

/** The mark rendered as liquid metal with Paper Shaders (the effect behind liquid.paper.design). */
export function MetalLogo({ size }: { size: number }) {
  const reduced = useReducedMotion();
  const [webgl, setWebgl] = useState(false);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- needs the DOM, so it runs after mount
  useEffect(() => setWebgl(supportsWebGL()), []);
  const fallback = <BrandMark size={size} className="text-accent" />;
  // Reduced motion gets the still mark: a frozen frame of liquid metal reads as a smudge.
  if (!webgl || reduced) return fallback;
  return (
    <WebGLBoundary fallback={fallback}>
      <LiquidMetal
        width={size}
        height={size}
        image="/logo-mark.svg"
        colorBack="#00000000"
        colorTint="#ffd9bf"
        repetition={2}
        softness={0.1}
        shiftRed={0.3}
        shiftBlue={0.3}
        distortion={0.07}
        contour={0.4}
        angle={70}
        scale={0.85}
        speed={0.6}
        aria-hidden
      />
    </WebGLBoundary>
  );
}
