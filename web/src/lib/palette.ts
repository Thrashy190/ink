/** The colours to choose from for areas, epics, labels, calendars and events: muted, each readable as a dot on every
 * surface, and with --ink-on-color readable on each (lib/theme.test.ts). */
export const PALETTE = ["#4aaeaf", "#d4707f", "#c98f7e", "#c9a66e", "#9aa58c", "#8fa3b8", "#9b9fc4", "#b38fa8"];

/** The relative luminance of a colour like #4aaeaf, from 0 (black) to 1 (white). */
function luminance(hex: string): number {
  const ch = (i: number) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(1) + 0.7152 * ch(3) + 0.0722 * ch(5);
}

/** The text for something filled with a colour like #4aaeaf: --ink-on-color (near black) or white, whichever reads
 * better on it. */
export function textOn(fill: string): string {
  if (!/^#[0-9a-f]{6}$/i.test(fill)) return "white";
  const l = luminance(fill);
  const dark = luminance("#0e1414");
  return (l + 0.05) / (dark + 0.05) >= 1.05 / (l + 0.05) ? "var(--ink-on-color)" : "white";
}
