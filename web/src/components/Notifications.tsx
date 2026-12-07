import { Bell } from "@phosphor-icons/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cx, ui } from "../lib/ui";
import { describe, useNotifications } from "../stores/notifications";
import { Avatar } from "../views/People";

const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
function ago(iso: string): string {
  const minutes = Math.round((Date.parse(iso) - Date.now()) / 60000);
  if (minutes > -1) return "just now";
  if (minutes > -60) return relative.format(minutes, "minute");
  if (minutes > -60 * 24) return relative.format(Math.round(minutes / 60), "hour");
  return relative.format(Math.round(minutes / 1440), "day");
}

/** The bell at the top of the sidebar: what concerns you, in every vault, newest first. */
export function NotificationsButton() {
  const unread = useNotifications((s) => s.unread);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    void useNotifications.getState().load();
  }, []);

  const label = unread ? `Notifications, ${unread} unread` : "Notifications";
  return (
    <>
      <button ref={ref} type="button" title={label} aria-label={label} aria-expanded={open} className={cx(ui.iconButton, "relative")} onClick={() => setOpen(!open)}>
        <Bell className="size-4" />
        {unread > 0 && <span className="absolute top-1 right-1 size-2 rounded-full bg-accent ring-2 ring-sidebar" />}
      </button>
      {open && <Panel anchor={ref.current!} onClose={() => setOpen(false)} />}
    </>
  );
}

function Panel({ anchor, onClose }: { anchor: HTMLElement; onClose: () => void }) {
  const list = useNotifications((s) => s.list);
  const unread = useNotifications((s) => s.unread);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: 0, y: 0 });

  useLayoutEffect(() => {
    const r = anchor.getBoundingClientRect();
    setPos({ x: Math.min(r.left, window.innerWidth - 380), y: r.bottom + 6 });
  }, [anchor]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && !anchor.contains(e.target as Node) && onClose();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [anchor, onClose]);

  return createPortal(
    <div ref={ref} role="dialog" aria-label="Notifications" style={{ left: pos.x, top: pos.y }} className={cx(ui.popover, "fixed z-50 w-[360px] animate-enter")}>
      <div className="flex h-10 items-center border-b border-line pr-2 pl-4">
        <h2 className="flex-1 text-[14px] font-medium text-fg">Notifications</h2>
        {unread > 0 && (
          <button type="button" className={cx(ui.quiet, "py-1 text-[13px]")} onClick={() => void useNotifications.getState().read()}>
            Mark all read
          </button>
        )}
      </div>
      <ul className="max-h-[60vh] overflow-y-auto p-1">
        {list.map((n) => (
          <li key={n.id}>
            <button
              type="button"
              className="flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-left transition-colors hover:bg-hover"
              onClick={() => {
                onClose();
                void useNotifications.getState().open(n);
              }}
            >
              {n.actor ? <Avatar user={n.actor} size={24} /> : <span className="size-6 shrink-0" />}
              <span className="min-w-0 flex-1">
                <span className={cx("block text-[13.5px] leading-snug", n.readAt ? "text-soft" : "text-fg")}>{describe(n)}</span>
                <span className="mt-0.5 block text-[12.5px] text-muted">
                  {n.vaultName && `${n.vaultName} · `}
                  {ago(n.createdAt)}
                </span>
              </span>
              {!n.readAt && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-accent" aria-label="Unread" />}
            </button>
          </li>
        ))}
        {list.length === 0 && <li className="px-3 py-6 text-center text-[13.5px] text-muted">Nothing yet. You hear here when someone mentions you, adds you to a vault, shares something with you or gives you a story.</li>}
      </ul>
    </div>,
    document.body,
  );
}
