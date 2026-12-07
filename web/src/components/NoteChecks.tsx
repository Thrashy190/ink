// The dated checkboxes of notes on a day's list: in Today, the calendar's day and lists of tasks in notes. Each checks
// its box in the note; its text opens the note at it.
import { Check, NoteBlank } from "@phosphor-icons/react";
import { editorBridge } from "../editor/bridge";
import { relativeDay, today as todayOf } from "../lib/dates";
import { checkOnDay, type NoteCheck } from "../lib/noteChecks";
import type { Day } from "../lib/types";
import { cx, ui } from "../lib/ui";
import { setNoteCheck, useMyChecks } from "../stores/noteChecks";
import { mayEditNote, useVault } from "../stores/vault";

/** The person's boxes on a day: due, carried over to today, or done that day. */
export function useChecksOn(day: Day): NoteCheck[] {
  const now = todayOf();
  return useMyChecks().filter((c) => checkOnDay(c, day, now));
}

export function NoteCheckItem({ check, compact }: { check: NoteCheck; compact?: boolean }) {
  const title = useVault((s) => s.notes[check.noteId]?.title ?? "");
  const editable = useVault(() => mayEditNote(check.noteId));
  const now = todayOf();
  const late = !check.done && check.due < now;
  const open = () => {
    useVault.getState().openNote(check.noteId);
    editorBridge.reveal(check.noteId, check.from);
  };
  return (
    <div className={cx("group flex items-center gap-2.5 rounded-md px-2 transition-colors hover:bg-hover", compact ? "min-h-7" : "min-h-8")}>
      <button
        type="button"
        role="checkbox"
        aria-checked={check.done}
        aria-label={check.done ? `Mark “${check.text}” as not done` : `Mark “${check.text}” as done`}
        title={editable ? undefined : "You can read this note, not change it"}
        disabled={!editable}
        data-on={check.done || undefined}
        className={cx(ui.check, !editable && "opacity-50")}
        onClick={() => void setNoteCheck(check, !check.done)}
      >
        {check.done && <Check weight="bold" className="size-2.5" />}
      </button>
      <button type="button" onClick={open} className={cx("min-w-0 flex-1 truncate text-left text-[14.5px]", check.done ? "text-muted line-through decoration-faint" : "text-fg")}>
        {check.text}
      </button>
      {late && <span className="shrink-0 text-[12.5px] text-accent">{relativeDay(check.due, now)}</span>}
      <button type="button" onClick={open} title={`In ${title}`} className="flex max-w-[40%] shrink-0 items-center gap-1 text-[12.5px] text-muted hover:text-fg">
        <NoteBlank className="size-3.5 shrink-0" />
        <span className="truncate">{title}</span>
      </button>
    </div>
  );
}
