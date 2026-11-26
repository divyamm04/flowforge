"use client";

import { ShaderGradient, ShaderGradientCanvas } from "@shadergradient/react";
import { useRef } from "react";
import { WebGLBoundary } from "@/components/webgl-boundary";
import { useInViewport, useReducedMotion } from "@/lib/use-reduced-motion";

/** Ember on graphite: the forge, in the product's own colours. Also the static fallback. */
export const HERO_FALLBACK =
  "radial-gradient(120% 80% at 75% 30%, #7a3a18 0%, #2e160b 45%, #121417 80%)";

/**
 * Animated WebGL gradient behind the hero. ShaderGradient renders through React Three Fiber.
 * It is only mounted while the hero is on screen, so it costs nothing further down the page.
 */
export function HeroGradient() {
  const ref = useRef<HTMLDivElement>(null);
  const visible = useInViewport(ref, "0px");
  const reduced = useReducedMotion();
  return (
    <div
      ref={ref}
      aria-hidden
      data-glass-source
      className="absolute inset-0"
      style={{ background: HERO_FALLBACK }}
    >
      {visible && (
        <WebGLBoundary fallback={null}>
          <ShaderGradientCanvas
            style={{ position: "absolute", inset: 0 }}
            pixelDensity={1}
            pointerEvents="none"
            powerPreference="low-power"
            // The glass nav copies pixels from this canvas.
            preserveDrawingBuffer
          >
            <ShaderGradient
              control="props"
              type="waterPlane"
              animate={reduced ? "off" : "on"}
              uSpeed={0.12}
              uStrength={1.6}
              uDensity={1.4}
              uFrequency={5.5}
              uAmplitude={0}
              color1="#d9692e"
              color2="#3b1a0d"
              color3="#121417"
              brightness={0.85}
              lightType="3d"
              grain="off"
              reflection={0.1}
              cAzimuthAngle={180}
              cPolarAngle={90}
              cDistance={3.4}
              cameraZoom={1}
              positionX={-1.4}
              positionY={0}
              positionZ={0}
              rotationX={0}
              rotationY={10}
              rotationZ={50}
            />
          </ShaderGradientCanvas>
        </WebGLBoundary>
      )}
    </div>
  );
}
