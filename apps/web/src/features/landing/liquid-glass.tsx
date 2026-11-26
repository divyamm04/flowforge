"use client";

/**
 * A refracting glass panel. The shader is adapted from liquid-glass-js by Armagan Amcalar
 * (github.com/dashersw/liquid-glass-js, MIT; see src/vendor/liquid-glass/LICENSE).
 *
 * The original takes one html2canvas snapshot of the whole page and refracts that still image.
 * Here the panel samples a live canvas instead (the hero's WebGL gradient): each frame it copies
 * only the strip under itself, so it refracts what is actually moving behind it. Over anything
 * else it shows a plain frosted CSS background.
 */
import { useEffect, useRef, type ReactNode } from "react";

const VERTEX = `
attribute vec2 a_position;
varying vec2 v_uv;
void main() {
  v_uv = vec2(a_position.x * 0.5 + 0.5, 0.5 - a_position.y * 0.5);
  gl_Position = vec4(a_position, 0.0, 1.0);
}`;

const FRAGMENT = `
precision mediump float;
uniform sampler2D u_image;
uniform vec2 u_size;     // panel size in CSS px
uniform float u_pad;     // extra source pixels around the panel, room for refraction
uniform float u_radius;
uniform vec3 u_tint;
varying vec2 v_uv;

float roundedRect(vec2 p, vec2 size, float r) {
  vec2 q = abs(p - size * 0.5) - (size * 0.5 - r);
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

void main() {
  vec2 p = v_uv * u_size;
  float edge = max(-roundedRect(p, u_size, u_radius), 0.0);
  vec2 normal = normalize(v_uv - 0.5 + 1e-4);
  // Light bends most near the rim, as through a thick lens.
  float bend = exp(-edge * 0.12) * 14.0 + exp(-edge * 0.6) * 10.0;
  vec2 texSize = u_size + 2.0 * u_pad;
  vec2 uv = (p + u_pad - normal * bend) / texSize;

  vec4 color = vec4(0.0);
  float total = 0.0;
  vec2 texel = 2.5 / texSize;
  for (float i = -3.0; i <= 3.0; i += 1.0) {
    for (float j = -3.0; j <= 3.0; j += 1.0) {
      float w = exp(-(i * i + j * j) / 8.0);
      color += texture2D(u_image, uv + vec2(i, j) * texel) * w;
      total += w;
    }
  }
  color /= total;
  vec3 rgb = mix(color.rgb, u_tint, 0.35) + exp(-edge * 0.5) * 0.18;
  float mask = 1.0 - smoothstep(-1.0, 1.0, roundedRect(p, u_size, u_radius));
  gl_FragColor = vec4(rgb, mask);
}`;

const PAD = 24;

function compile(gl: WebGLRenderingContext, type: number, source: string) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  return gl.getShaderParameter(shader, gl.COMPILE_STATUS) ? shader : null;
}

function hexToRgb(value: string): [number, number, number] {
  const hex = value.trim().replace("#", "");
  const n = parseInt(hex.length === 3 ? hex.replace(/./g, "$&$&") : hex.slice(0, 6), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

const overlaps = (a: DOMRect, b: DOMRect) =>
  a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

export function LiquidGlass({
  children,
  source,
  radius = 16,
  className = "",
}: {
  children: ReactNode;
  /** CSS selector for the canvas to refract. It must be created with preserveDrawingBuffer. */
  source: string;
  radius?: number;
  className?: string;
}) {
  const wrapper = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const el = wrapper.current;
    const canvas = canvasRef.current;
    const gl = canvas?.getContext("webgl", { premultipliedAlpha: false });
    const scratch = document.createElement("canvas");
    const ctx = scratch.getContext("2d");
    if (!el || !canvas || !gl || !ctx) return;
    const vs = compile(gl, gl.VERTEX_SHADER, VERTEX);
    const fs = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT);
    const program = gl.createProgram();
    if (!vs || !fs || !program) return;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;
    gl.useProgram(program);

    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW,
    );
    const position = gl.getAttribLocation(program, "a_position");
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    const u = (name: string) => gl.getUniformLocation(program, name);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    let frame = 0;
    const draw = () => {
      frame = requestAnimationFrame(draw);
      const src = document.querySelector<HTMLCanvasElement>(source);
      const rect = el.getBoundingClientRect();
      const srcRect = src?.getBoundingClientRect();
      const live = src && srcRect && srcRect.width > 0 && overlaps(rect, srcRect);
      el.dataset.glass = live ? "live" : "frosted";
      if (!live) return;

      // Copy just the strip under the panel, at the source canvas's own resolution.
      const sx = src.width / srcRect.width;
      const sy = src.height / srcRect.height;
      scratch.width = Math.round(rect.width + 2 * PAD);
      scratch.height = Math.round(rect.height + 2 * PAD);
      ctx.fillStyle = getComputedStyle(document.body).backgroundColor;
      ctx.fillRect(0, 0, scratch.width, scratch.height);
      ctx.drawImage(
        src,
        (rect.left - PAD - srcRect.left) * sx,
        (rect.top - PAD - srcRect.top) * sy,
        scratch.width * sx,
        scratch.height * sy,
        0,
        0,
        scratch.width,
        scratch.height,
      );
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, scratch);

      const dpr = Math.min(window.devicePixelRatio, 2);
      const w = Math.max(1, Math.round(rect.width * dpr));
      const h = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, w, h);
      gl.uniform2f(u("u_size"), rect.width, rect.height);
      gl.uniform1f(u("u_pad"), PAD);
      gl.uniform1f(u("u_radius"), radius);
      const surface = getComputedStyle(document.documentElement).getPropertyValue("--surface");
      gl.uniform3f(u("u_tint"), ...hexToRgb(surface || "#1a1d21"));
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    };
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    };
  }, [radius, source]);

  return (
    <div
      ref={wrapper}
      data-glass="frosted"
      className={`group/glass relative isolate overflow-hidden ${className}`}
      style={{ borderRadius: radius }}
    >
      <div
        aria-hidden
        className="absolute inset-0 -z-20 backdrop-blur-md"
        style={{ background: "color-mix(in srgb, var(--surface) 78%, transparent)" }}
      />
      <canvas
        ref={canvasRef}
        aria-hidden
        className="absolute inset-0 -z-10 h-full w-full opacity-0 transition-opacity duration-300 group-data-[glass=live]/glass:opacity-100"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 border border-white/10"
        style={{ borderRadius: radius }}
      />
      {children}
    </div>
  );
}
