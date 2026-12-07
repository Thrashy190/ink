import { textOn } from "../lib/palette";
import type { Vault } from "../lib/types";
import { VAULT_ICONS } from "../lib/vaultIcons";

// The mark: a drop of ink between brackets, the shape of a [[link]]. Keep it the same drawing as web/public/favicon.svg.
// A vault's colour, when it has one, takes the brand's place.
export const Logo = ({ size = 20, color = "var(--ink-brand)" }: { size?: number; color?: string }) => (
  <svg viewBox="0 0 120 120" width={size} height={size} aria-hidden="true" className="shrink-0">
    <rect width="120" height="120" rx="28" fill={color} />
    <path d="M22 28H37V34H30V86H37V92H22ZM98 28H83V34H90V86H83V92H98Z" fill="#eef6f5" />
    <path d="M60 26C60 26 42 50 42 70A18 18 0 0 0 78 70C78 50 60 26 60 26Z" fill="#eef6f5" />
    {/* The shaded half and the highlight give the drop its volume, in flat tones */}
    <path d="M60 26C60 26 78 50 78 70A18 18 0 0 1 60 88Z" fill={color} fillOpacity={0.14} />
    <path d="M51.5 68A9 9 0 0 0 57 79.5" fill="none" stroke={color} strokeWidth={3.2} strokeLinecap="round" />
  </svg>
);

/** A vault's mark: its icon on its colour, or Ink's mark in it. */
export function VaultMark({ vault, size = 20 }: { vault: Pick<Vault, "icon" | "color">; size?: number }) {
  const Glyph = VAULT_ICONS[vault.icon];
  if (!Glyph) return <Logo size={size} color={vault.color ?? undefined} />;
  return (
    <span
      aria-hidden="true"
      className="grid shrink-0 place-items-center"
      style={{ width: size, height: size, borderRadius: size * 0.23, background: vault.color ?? "var(--ink-brand)", color: vault.color ? textOn(vault.color) : "#eef6f5" }}
    >
      <Glyph weight="bold" style={{ width: size * 0.62, height: size * 0.62 }} />
    </span>
  );
}
