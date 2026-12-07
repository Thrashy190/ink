import { X } from "@phosphor-icons/react";
import { cx, ui } from "../lib/ui";
import { useVault } from "../stores/vault";

export function Toasts() {
  const toasts = useVault((s) => s.toasts);
  const dismiss = useVault((s) => s.dismissToast);
  if (!toasts.length) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-5 z-50 flex flex-col items-center gap-2" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={cx(ui.popover, "pointer-events-auto flex max-w-md animate-enter items-center gap-3 py-1.5 pr-1.5 pl-3.5 text-[14px] text-fg")}>
          <span>{t.message}</span>
          <button onClick={() => dismiss(t.id)} className={ui.iconButton} aria-label="Dismiss">
            <X className="size-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
