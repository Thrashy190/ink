import { CaretRight, type Icon } from "@phosphor-icons/react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cx, ui } from "../lib/ui";
import { useVault } from "../stores/vault";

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

/** Whether a section of the sidebar is folded away. */
export const useFolded = (section: string) => useVault((s) => !!s.foldedSections[section]);

/**
 * The title of a section of the sidebar: the caret beside it, or the title itself, folds the section away and back
 * (kept with the layout); its actions (children) show on hover.
 */
export function SectionHead({ section, title, children }: { section: string; title: string; children?: ReactNode }) {
  const folded = useFolded(section);
  return (
    <div className="group/head flex h-7 shrink-0 items-center gap-0.5 pr-2 pl-2">
      <button
        type="button"
        aria-expanded={!folded}
        title={folded ? `Show ${title.toLowerCase()}` : `Hide ${title.toLowerCase()}`}
        onClick={() => useVault.getState().toggleSection(section)}
        className="flex h-7 min-w-0 flex-1 items-center gap-1 rounded-md px-1 text-left text-muted transition-colors hover:text-soft"
      >
        <CaretRight weight="bold" className={cx("size-3 shrink-0 transition-transform", !folded && "rotate-90")} />
        <span className={cx(ui.sectionTitle, "truncate")}>{title}</span>
      </button>
      {children && <div className="flex opacity-0 transition-opacity group-hover/head:opacity-100 focus-within:opacity-100">{children}</div>}
    </div>
  );
}
