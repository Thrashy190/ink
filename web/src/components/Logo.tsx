// The mark: a drop of ink between brackets, the shape of a [[link]]. Keep it the same drawing as web/public/favicon.svg.
export const Logo = ({ size = 20 }: { size?: number }) => (
  <svg viewBox="0 0 120 120" width={size} height={size} aria-hidden="true" className="shrink-0">
    <rect width="120" height="120" rx="28" fill="var(--ink-brand)" />
    <path d="M22 28H37V34H30V86H37V92H22ZM98 28H83V34H90V86H83V92H98Z" fill="#eef6f5" />
    <path d="M60 26C60 26 42 50 42 70A18 18 0 0 0 78 70C78 50 60 26 60 26Z" fill="#eef6f5" />
    {/* The shaded half and the highlight give the drop its volume, in flat tones */}
    <path d="M60 26C60 26 78 50 78 70A18 18 0 0 1 60 88Z" fill="var(--ink-brand)" fillOpacity={0.14} />
    <path d="M51.5 68A9 9 0 0 0 57 79.5" fill="none" stroke="var(--ink-brand)" strokeWidth={3.2} strokeLinecap="round" />
  </svg>
);
