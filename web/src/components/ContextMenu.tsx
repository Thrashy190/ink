import type { Icon } from "@phosphor-icons/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cx, ui } from "../lib/ui";

export type MenuItem = { label: string; icon?: Icon; danger?: boolean; onSelect: () => void } | "separator";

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
            role="menuitem"
            className={cx(
              "flex h-7 w-full items-center gap-2.5 rounded-md px-2 text-left transition-colors",
              item.danger ? "text-danger hover:bg-danger/10" : "text-soft hover:bg-hover hover:text-fg",
            )}
            onClick={() => {
              onClose();
              item.onSelect();
            }}
          >
            {item.icon && <item.icon className="size-4 shrink-0 opacity-80" />}
            {item.label}
          </button>
        ),
      )}
    </div>,
    document.body,
  );
}
