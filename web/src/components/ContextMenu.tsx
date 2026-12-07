import { Check, type Icon } from "@phosphor-icons/react";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cx, ui } from "../lib/ui";

/** checked marks one of several choices (false keeps the space for the mark); hint is quiet text at the end; lead is
 * drawn in the icon's place, for what an icon can't show. */
export type MenuItem = { label: string; icon?: Icon; lead?: ReactNode; danger?: boolean; checked?: boolean; hint?: string; onSelect: () => void } | "separator";

export interface MenuState {
  x: number;
  y: number;
  items: MenuItem[];
  /** Opens upwards, its bottom at y: for a button at the foot of the screen. */
  above?: boolean;
}

export function ContextMenu({ menu, onClose }: { menu: MenuState; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: menu.x, y: menu.y });

  // Keep the menu on screen
  useLayoutEffect(() => {
    const r = ref.current!.getBoundingClientRect();
    const y = menu.above ? Math.max(8, menu.y - r.height) : menu.y;
    setPos({ x: Math.min(menu.x, window.innerWidth - r.width - 8), y: Math.min(y, window.innerHeight - r.height - 8) });
  }, [menu.x, menu.y, menu.above]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && onClose();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", onClose);
    window.addEventListener("resize", onClose);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", onClose);
      window.removeEventListener("resize", onClose);
    };
  }, [onClose]);

  return createPortal(
    <div
      ref={ref}
      role="menu"
      style={{ left: pos.x, top: pos.y }}
      className={cx(ui.popover, "fixed z-50 min-w-48 animate-enter p-1 text-[14px]")}
      onContextMenu={(e) => e.preventDefault()}
    >
      {menu.items.map((item, i) =>
        item === "separator" ? (
          <div key={i} className="mx-1 my-1 h-px bg-line" />
        ) : (
          <button
            key={i}
            role={item.checked !== undefined ? "menuitemradio" : "menuitem"}
            aria-checked={item.checked}
            className={cx(
              "flex h-7 w-full max-w-80 items-center gap-2.5 rounded-md px-2 text-left transition-colors",
              item.danger ? "text-danger hover:bg-danger/10" : "text-soft hover:bg-hover hover:text-fg",
            )}
            onClick={() => {
              onClose();
              item.onSelect();
            }}
          >
            {item.checked !== undefined && <Check weight="bold" className={cx("size-3.5 shrink-0 text-accent", !item.checked && "invisible")} />}
            {item.icon && <item.icon className="size-4 shrink-0 opacity-80" />}
            {item.lead}
            <span className="min-w-0 flex-1 truncate">{item.label}</span>
            {item.hint && <span className="shrink-0 pl-3 text-[12.5px] text-muted">{item.hint}</span>}
          </button>
        ),
      )}
    </div>,
    document.body,
  );
}
