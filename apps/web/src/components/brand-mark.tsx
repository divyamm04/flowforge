/** The FlowForge mark: two inputs merging into one node, inside a hexagon. */
export function BrandMark({ size = 24, className = "" }: { size?: number; className?: string }) {
  return (
    <svg viewBox="0 0 512 512" width={size} height={size} aria-hidden className={className}>
      <path
        d="M256 52 432 154v204L256 460 80 358V154Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="40"
        strokeLinejoin="round"
      />
      <g fill="none" stroke="currentColor" strokeWidth="30" strokeLinecap="round">
        <path d="M196 206C250 206 262 256 318 256" />
        <path d="M196 306C250 306 262 256 318 256" />
      </g>
      <g fill="currentColor">
        <circle cx="190" cy="206" r="36" />
        <circle cx="190" cy="306" r="36" />
        <circle cx="322" cy="256" r="46" />
      </g>
    </svg>
  );
}
