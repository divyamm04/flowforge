/** The FlowForge mark as plain SVG: one input forking into two outputs. */
export function BrandMark({ size = 24, className = "" }: { size?: number; className?: string }) {
  return (
    <svg viewBox="0 0 512 512" width={size} height={size} aria-hidden className={className}>
      <g fill="none" stroke="currentColor" strokeWidth="56" strokeLinecap="round">
        <path d="M136 256C256 256 256 136 376 136" />
        <path d="M136 256C256 256 256 376 376 376" />
      </g>
      <g fill="currentColor">
        <circle cx="128" cy="256" r="76" />
        <circle cx="384" cy="136" r="64" />
        <circle cx="384" cy="376" r="64" />
      </g>
    </svg>
  );
}
