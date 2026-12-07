// Dated checkboxes: tasks written in notes, "- [ ] Send the report 📅 2026-12-08", which Today and the calendar show on
// their day, carried over until done as tasks are. Checked from there, a box gets the day it was done
// ("✅ 2026-12-07"), as the server writes it (internal/markdown/checks.go, which this mirrors). A box that @mentions
// someone is theirs alone; any other is for everyone who sees the note.
import { maskCode } from "./markdown";
import type { Day, Note } from "./types";

export interface NoteCheck {
  noteId: string;
  /** What names it: its text without its dates, its spaces as one. */
  text: string;
  due: Day;
  done: boolean;
  /** The day it was done, when it says ("✅ 2026-12-07"). */
  doneOn: Day | null;
  /** Lower-cased usernames it @mentions. */
  mentions: string[];
  /** Where the line starts in the note. */
  from: number;
}

const CHECK = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\]\s+)(.*?📅\s*(\d{4}-\d{2}-\d{2}).*?)$/;
const DONE_MARK = /\s*✅\s*(\d{4}-\d{2}-\d{2})/g;
const DUE_MARK = /📅\s*\d{4}-\d{2}-\d{2}/g;
const MENTION = /(?:^|[\s(])@([a-z0-9](?:[a-z0-9._-]{0,38}[a-z0-9])?)/gi;

export const checkText = (text: string) => text.replace(DONE_MARK, "").replace(DUE_MARK, "").split(/\s+/).filter(Boolean).join(" ");

/** The dated checkboxes of a note, outside code. */
export function noteChecks(note: Pick<Note, "id" | "content">): NoteCheck[] {
  const masked = maskCode(note.content).split("\n");
  const out: NoteCheck[] = [];
  let from = 0;
  for (const line of masked) {
    const m = CHECK.exec(line);
    if (m) {
      const doneOn = [...m[4].matchAll(DONE_MARK)].at(-1)?.[1] ?? null;
      out.push({
        noteId: note.id,
        text: checkText(m[4]),
        due: m[5],
        done: m[2] !== " ",
        doneOn,
        mentions: [...m[4].matchAll(MENTION)].map((x) => x[1].toLowerCase()),
        from,
      });
    }
    from += line.length + 1;
  }
  return out;
}

/** Whether a box is the person's: it mentions them, or nobody. */
export const checkFor = (check: NoteCheck, username: string) => check.mentions.length === 0 || check.mentions.includes(username.toLowerCase());

/** Whether a box belongs on a day's list, as a one-off task does: due that day, carried over to today until done, and
 * once done on the day it was (or, saying none, the day it was due). */
export function checkOnDay(check: NoteCheck, day: Day, today: Day): boolean {
  if (check.done) return (check.doneOn ?? check.due) === day;
  return check.due === day || (day === today && check.due < today);
}

/** The note's text with the box checked (done) or not, as the server does it; null when it is not there as it was. */
export function setDatedCheck(content: string, text: string, due: Day, done: boolean, today: Day): string | null {
  const lines = content.split("\n");
  const masked = maskCode(content).split("\n");
  const want = checkText(text);
  for (let i = 0; i < lines.length; i++) {
    const m = CHECK.exec(masked[i]);
    if (!m || m[5] !== due || checkText(m[4]) !== want || (m[2] !== " ") === done) continue;
    let rest = lines[i].slice(m[1].length + 1 + m[3].length).replace(DONE_MARK, "");
    if (done) rest += ` ✅ ${today}`;
    lines[i] = lines[i].slice(0, m[1].length) + (done ? "x" : " ") + m[3] + rest;
    return lines.join("\n");
  }
  return null;
}
