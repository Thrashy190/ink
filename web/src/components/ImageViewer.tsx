import { ArrowSquareOut, X } from "@phosphor-icons/react";
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { attachmentUrl } from "../lib/api";
import { formatSize } from "../lib/attachments";
import { useVault } from "../stores/vault";
import { IconButton } from "./ui";

/** An attached image over the app, at the size the window allows. Escape or a click outside closes it. */
export function ImageViewer() {
  const image = useVault((s) => (s.viewingImageId ? s.attachments[s.viewingImageId] : null));
  const close = useVault((s) => s.closeImage);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);
  if (!image) return null;
  const url = attachmentUrl(image.id);
  return createPortal(
    <div role="dialog" aria-label={image.name} className="fixed inset-0 z-40 flex flex-col bg-black/80" onMouseDown={close}>
      <div className="flex h-11 shrink-0 items-center gap-2 px-3 text-[14px]" onMouseDown={(e) => e.stopPropagation()}>
        <span className="min-w-0 flex-1 truncate text-fg">{image.name}</span>
        <span className="text-muted">{formatSize(image.size)}</span>
        <a href={url} target="_blank" rel="noopener" className="grid size-7 place-items-center rounded-md text-muted hover:bg-hover hover:text-fg" title="Open in a new tab" aria-label="Open in a new tab">
          <ArrowSquareOut className="size-4" />
        </a>
        <IconButton icon={X} label="Close (Esc)" onClick={close} />
      </div>
      <div className="grid min-h-0 flex-1 place-items-center p-6">
        <img src={url} alt={image.name} className="max-h-full max-w-full object-contain" onMouseDown={(e) => e.stopPropagation()} />
      </div>
    </div>,
    document.body,
  );
}
