import { FileText } from "@phosphor-icons/react";
import { titleKey } from "../lib/markdown";
import { cx, ui } from "../lib/ui";
import { useLinkIndex } from "../stores/selectors";
import { useVault } from "../stores/vault";

/** The notes that link to something that is not a note (a card, an event) by any of its names; each opens. A note named
 * as it is (the notes of an event's day, "Team sync 2026-12-08") takes those links: they are listed with it (noteId). */
export function LinkedFrom({ names, noteId, className }: { names: string[]; noteId?: string; className?: string }) {
  const { index, notes } = useLinkIndex();
  const keys = names.map(titleKey);
  const viaNote = noteId ? (index.backlinks.get(noteId) ?? new Set<string>()) : new Set<string>();
  const linking = Object.values(notes)
    .filter((n) => n.id !== noteId && (viaNote.has(n.id) || keys.some((k) => index.unresolved.get(n.id)?.has(k))))
    .sort((a, b) => a.title.localeCompare(b.title));
  return (
    <div className={cx("grid gap-1", className)}>
      <span className="text-[13px] text-muted">Linked from</span>
      {linking.length === 0 && <p className="text-[13px] text-muted">No note links here yet: write [[{names[0]}]] in one.</p>}
      {linking.map((n) => (
        <button
          key={n.id}
          type="button"
          onClick={() => useVault.getState().openNote(n.id)}
          className={cx(ui.row, "h-auto min-h-7 py-1 text-[14px]")}
        >
          <FileText className="size-3.5 shrink-0 text-muted" />
          <span className="truncate">{n.title}</span>
        </button>
      ))}
    </div>
  );
}
