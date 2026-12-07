// The dated checkboxes of the notes the person sees (lib/noteChecks.ts), for Today, the calendar and lists of tasks;
// and checking one from there.
import { useDeferredValue, useMemo } from "react";
import { editingNoteId } from "../editor/sync";
import { api, errorMessage } from "../lib/api";
import { today as todayOf } from "../lib/dates";
import { checkFor, type NoteCheck, noteChecks, setDatedCheck } from "../lib/noteChecks";
import type { Note } from "../lib/types";
import { useSession } from "./session";
import { useVault } from "./vault";

let cache: { notes: Record<string, Note>; checks: NoteCheck[] } | null = null;

function allChecks(notes: Record<string, Note>): NoteCheck[] {
  if (cache?.notes !== notes) cache = { notes, checks: Object.values(notes).flatMap(noteChecks) };
  return cache.checks;
}

/** The person's dated checkboxes: those that mention them, or nobody. */
export function useMyChecks(): NoteCheck[] {
  const notes = useDeferredValue(useVault((s) => s.notes));
  const me = useSession((s) => s.info?.user?.username ?? "");
  return useMemo(() => allChecks(notes).filter((c) => checkFor(c, me)), [notes, me]);
}

/** Checks a box, or unchecks it, in its note: through the server, which changes the note for whoever has it open. */
export async function setNoteCheck(check: NoteCheck, done: boolean) {
  const today = todayOf();
  const s = useVault.getState();
  const note = s.notes[check.noteId];
  // Shown here at once; a note open in this tab's editor hears it from the server, as its editor does every change
  const next = note && editingNoteId() !== note.id ? setDatedCheck(note.content, check.text, check.due, done, today) : null;
  if (next !== null && note) s.setContent(note.id, next);
  try {
    await api.checkNote(check.noteId, { text: check.text, due: check.due, done, today });
  } catch (err) {
    s.toast(errorMessage(err));
    if (next !== null && note) s.setContent(note.id, note.content);
  }
}
