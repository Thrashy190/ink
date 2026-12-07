import { ArrowCounterClockwise, CircleNotch } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api, errorMessage } from "../lib/api";
import { diffLines } from "../lib/diff";
import type { Note } from "../lib/types";
import { cx, ui } from "../lib/ui";
import { useVault } from "../stores/vault";
import { Modal } from "./forms";

const when = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

/** For a vault's owners: a note's earlier versions, each compared with the text now, and restoring one. */
export function HistoryDialog({ note, onClose }: { note: Note; onClose: () => void }) {
  const versions = useQuery({ queryKey: ["versions", note.id], queryFn: () => api.versions(note.id) });
  const [chosen, setChosen] = useState<number | null>(null);
  const id = chosen ?? versions.data?.[0]?.id ?? null;
  const version = useQuery({ queryKey: ["version", note.id, id], queryFn: () => api.version(note.id, id!), enabled: id !== null });
  const [busy, setBusy] = useState(false);
  const current = useVault((s) => s.notes[note.id]?.content ?? note.content);

  const restore = async () => {
    if (id === null || !confirm("Put this version back? The text now is kept as a version too.")) return;
    setBusy(true);
    try {
      await api.restoreVersion(note.id, id);
      onClose();
      useVault.getState().toast(`Restored the version of ${when.format(new Date(version.data!.createdAt))}`);
    } catch (err) {
      useVault.getState().toast(errorMessage(err));
      setBusy(false);
    }
  };

  const lines = version.data?.content !== undefined ? diffLines(version.data.content, current) : [];
  const changed = lines.some((l) => l.kind !== "same");

  return (
    <Modal
      title={`History of “${note.title}”`}
      onClose={onClose}
      width={900}
      footer={
        <>
          <span className="flex-1 text-[13px] text-muted">
            <span className="text-danger">Red</span> is only in the version; <span className="text-accent">aqua</span> was added since.
          </span>
          <button type="button" className={ui.primary} disabled={id === null || busy || !changed} onClick={() => void restore()}>
            <ArrowCounterClockwise className="size-4" /> Restore this version
          </button>
        </>
      }
    >
      {versions.isLoading ? (
        <CircleNotch className="size-5 animate-spin text-muted" aria-label="Loading" />
      ) : !versions.data?.length ? (
        <p className="text-[14px] text-muted">No earlier versions yet. One is kept when someone starts editing a note after a while, before a large part of it is deleted, and before it is deleted or restored.</p>
      ) : (
        <div className="grid h-[60vh] grid-cols-[220px_minmax(0,1fr)] gap-3">
          <ul className="overflow-y-auto border-r border-line pr-2" aria-label="Versions">
            {versions.data.map((v) => (
              <li key={v.id}>
                <button
                  type="button"
                  aria-pressed={v.id === id}
                  onClick={() => setChosen(v.id)}
                  className="w-full rounded-md px-2.5 py-1.5 text-left transition-colors hover:bg-hover aria-pressed:bg-accent-soft"
                >
                  <span className="block text-[13.5px] text-fg">{when.format(new Date(v.createdAt))}</span>
                  <span className="block truncate text-[12.5px] text-muted">
                    {v.user ? `before ${v.user.displayName || v.user.username}'s changes` : "kept"} · {v.length} characters
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <div className="min-w-0 overflow-y-auto rounded-md border border-line bg-bg p-3 font-mono text-[13px] leading-relaxed" aria-label="Changes since this version">
            {version.isLoading && <CircleNotch className="size-4 animate-spin text-muted" aria-label="Loading" />}
            {version.data && !changed && <p className="font-sans text-muted">The note is the same as this version.</p>}
            {lines.map((l, i) => (
              <div
                key={i}
                className={cx(
                  "min-h-[1.6em] px-2 break-words whitespace-pre-wrap",
                  l.kind === "removed" && "bg-danger/10 text-danger line-through decoration-danger/40",
                  l.kind === "added" && "bg-accent-soft text-fg",
                  l.kind === "same" && "text-muted",
                )}
              >
                {l.text}
              </div>
            ))}
          </div>
        </div>
      )}
    </Modal>
  );
}
