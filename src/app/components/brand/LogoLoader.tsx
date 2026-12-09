import { useId } from 'react';

/**
 * Brand loading animation: the origami G folds together, the ₹ bar and slant slide in, then it loops.
 * It's a faster, mark-only version of the logo intro. Styles live in /brand/logo-loader.css (linked
 * globally from index.html) so the boot splash and this component stay identical.
 */
export function LogoLoader({ size = 64, label = 'Loading', onDark = false, className = '' }: { size?: number; label?: string; onDark?: boolean; className?: string }) {
  const clip = `gip-under-${useId().replace(/:/g, '')}`;
  return (
    <svg
      className={`gip-loader${onDark ? ' gip-on-dark' : ''} ${className}`}
      viewBox="40 48 528 528"
      width={size}
      height={size}
      role="img"
      aria-label={label}
    >
      <defs>
        <clipPath id={clip}>
          <rect x="0" y="448" width="640" height="200" />
        </clipPath>
      </defs>
      <g className="gip-all">
        <g clipPath={`url(#${clip})`}>
          <g className="gip-p gip-slant">
            <path className="gip-o" d="M280 448L400 448L512 560L392 560Z" />
            <path className="gip-os" d="M280 448L400 448L416 464L296 464Z" />
          </g>
        </g>
        <path className="gip-p gip-left" d="M64 64L160 160L160 352L64 448Z" />
        <path className="gip-p gip-right" d="M352 240L448 240L448 448L352 352Z" />
        <path className="gip-p gip-top" d="M64 64L412 64L390 82L410 100L386 122L406 142L392 160L160 160Z" />
        <path className="gip-p gip-bottom" d="M64 448L160 352L352 352L448 448Z" />
        <g className="gip-p gip-bar">
          <path className="gip-bs" d="M352 304L448 304L448 322L352 322Z" />
          <path className="gip-o" d="M256 208L544 208L544 304L256 304Z" />
        </g>
      </g>
    </svg>
  );
}

/**
 * Centred loader for a page that is still fetching its data. It fills the visible area below the
 * dashboard header (64px header + main padding), so the logo sits in the middle of the screen
 * rather than near the top.
 */
export function PageLoader({ label }: { label?: string }) {
  return (
    <div className="flex items-center justify-center min-h-[320px] h-[calc(100dvh-6rem)] sm:h-[calc(100dvh-7rem)]" role="status" aria-live="polite">
      <div className="flex flex-col items-center gap-4">
        <LogoLoader size={72} label={label || 'Loading'} />
        {label && <p className="text-sm text-muted-foreground">{label}</p>}
      </div>
    </div>
  );
}
