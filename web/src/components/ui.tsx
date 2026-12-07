import type { Icon } from "@phosphor-icons/react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cx, ui } from "../lib/ui";

type IconButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: Icon;
  label: string;
  active?: boolean;
};

export function IconButton({ icon: Glyph, label, active, className, ...rest }: IconButtonProps) {
  return (
    <button type="button" title={label} aria-label={label} aria-pressed={active} className={cx(ui.iconButton, className)} {...rest}>
      <Glyph className="size-4" />
    </button>
  );
}

export const Kbd = ({ children }: { children: ReactNode }) => <kbd className={ui.kbd}>{children}</kbd>;

/** Splits text on the search marks and wraps the matches in <mark>. */
export function Highlighted({ text, start, end }: { text: string; start: string; end: string }) {
  const parts = text.split(new RegExp(`(${start}[^${end}]*${end})`, "g"));
  return (
    <>
      {parts.map((part, i) =>
        part.startsWith(start) ? (
          <mark key={i} className="ink-hit">
            {part.slice(1, -1)}
          </mark>
        ) : (
          part
        ),
      )}
    </>
  );
}
