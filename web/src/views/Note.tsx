import { Clock, Command, Graph, Kanban, NotePencil } from "@phosphor-icons/react";
import { type RefObject, useDeferredValue, useEffect, useLayoutEffect, useRef, useState } from "react";
import { editorBridge } from "../editor/bridge";
import { formatDay } from "../lib/dates";
import { dailyDayOf } from "../lib/templates";
import { folderPath } from "../lib/folders";
import { countWords } from "../lib/markdown";
import { keys } from "../lib/shortcuts";
import { cx, ui } from "../lib/ui";
import { useActiveNote, useLinkIndex } from "../stores/selectors";
import { currentFolderId, mayCreateIn, mayEditNote, useVault } from "../stores/vault";
import type { Note, NoteTie } from "../lib/types";
import { tieTarget } from "../stores/ties";
import { DailyAgenda } from "../components/DailyAgenda";
import { Editor } from "../components/Editor";
import { Kbd } from "../components/ui";

export function NotePane() {
  const note = useActiveNote();
  return note ? <NoteView note={note} /> : <EmptyState />;
}

function NoteView({ note }: { note: Note }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const pendingFocus = useVault((s) => s.pendingFocus);

  // Runs before the editor's effects, so a jump to a heading or match isn't undone by this reset.
  useLayoutEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [note.id]);

  useEffect(() => {
    if (!pendingFocus || pendingFocus.id !== note.id) return;
    if (pendingFocus.target === "title") {
      titleRef.current?.focus();
      titleRef.current?.select();
    } else editorBridge.focusEnd();
    useVault.getState().consumeFocus();
  }, [pendingFocus, note.id]);

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scrollRef}
        className="h-full overflow-y-auto"
        onMouseDown={(e) => {
          // Clicking the empty space below the text puts the cursor at the end, like a page.
          if (e.button === 0 && e.clientY > editorBridge.contentBottom && !(e.target as HTMLElement).closest("textarea, .cm-editor")) {
            e.preventDefault();
            editorBridge.focusEnd();
          }
        }}
      >
        <article className="mx-auto max-w-[var(--ink-note-width,740px)] px-8 pt-16 pb-[40vh] sm:px-12">
          <TitleInput key={note.id} note={note} inputRef={titleRef} />
          <Details note={note} />
          <DayOfNote note={note} />
          <Editor noteId={note.id} />
        </article>
      </div>
    </div>
  );
}

function TitleInput({ note, inputRef }: { note: Note; inputRef: RefObject<HTMLTextAreaElement | null> }) {
  const canWrite = useVault((s) => mayEditNote(note.id, s));
  const [value, setValue] = useState(note.title);
  const [error, setError] = useState<string | null>(null);
  const cancelled = useRef(false);

  useEffect(() => {
    if (document.activeElement !== inputRef.current) setValue(note.title);
  }, [note.title, inputRef]);

  // Grow with the text, so long titles wrap instead of scrolling sideways.
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value, inputRef]);

  const commit = async () => {
    const err = await useVault.getState().renameNote(note.id, value);
    if (err) {
      setError(err);
      setValue(useVault.getState().notes[note.id]?.title ?? note.title);
      setTimeout(() => setError(null), 4000);
    } else setError(null);
  };

  return (
    <div>
      <textarea
        ref={inputRef}
        rows={1}
        value={value}
        spellCheck={false}
        placeholder="Untitled"
        aria-label="Note title"
        readOnly={!canWrite}
        onChange={(e) => setValue(e.target.value.replace(/\n/g, ""))}
        onBlur={() => {
          if (cancelled.current) cancelled.current = false;
          else if (canWrite) void commit();
        }}
        onKeyDown={(e) => {
          const el = e.currentTarget;
          if (e.key === "Enter" || (e.key === "ArrowDown" && el.selectionStart === el.value.length)) {
            e.preventDefault();
            editorBridge.focusStart();
          } else if (e.key === "Escape") {
            cancelled.current = true;
            setValue(note.title);
            el.blur();
          }
        }}
        className="block w-full resize-none overflow-hidden bg-transparent font-serif text-[2.6rem] leading-[1.1] font-medium tracking-[-0.02em] text-fg outline-none placeholder:text-faint"
      />
      {error && <p className="mt-1 text-[15px] text-danger">{error}</p>}
    </div>
  );
}

/** A daily note shows what its day holds, above its text. */
function DayOfNote({ note }: { note: Note }) {
  const format = useVault((s) => s.settings.daily?.format ?? "YYYY-MM-DD");
  const guest = useVault((s) => s.guest !== null);
  const day = dailyDayOf(note.title, format);
  // A guest has no tasks or events in the vault
  return day && !guest ? <DailyAgenda day={day} /> : null;
}

/** The line under the title: where the note is, how long it is, how many notes link to it, and when it last changed. */
function Details({ note }: { note: Note }) {
  const content = useDeferredValue(note.content);
  const canWrite = useVault((s) => mayEditNote(note.id, s));
  const folders = useVault((s) => s.folders);
  const { index } = useLinkIndex();
  const backlinks = index.backlinks.get(note.id)?.size ?? 0;
  const words = countWords(content);
  const place = folderPath(note.folderId, folders).at(-1);
  const parts = [
    place,
    `${words} ${words === 1 ? "word" : "words"}`,
    backlinks > 0 && `${backlinks} ${backlinks === 1 ? "backlink" : "backlinks"}`,
    `edited ${sinceNow(note.updatedAt)}`,
    !canWrite && "read only",
  ].filter(Boolean);
  return (
    <p className="mt-3 mb-8 flex flex-wrap items-center gap-x-1 border-b border-line pb-5 text-[13.5px] text-muted">
      {note.tie && <TiedTo tie={note.tie} />}
      <span>{parts.join("  ·  ")}</span>
    </p>
  );
}

/** What a tied note is the notes of (a story, an epic, an event's day), which it opens. */
function TiedTo({ tie }: { tie: NoteTie }) {
  // Cards and events load with the vault: drawn again once they have
  useVault((s) => s.structureVersion);
  const target = tieTarget(tie);
  if (!target) return <span className="mr-2">{tie.kind === "event" ? "The notes of an event" : "The notes of a card"} no longer there ·</span>;
  const s = useVault.getState();
  return (
    <button
      type="button"
      onClick={() => ("card" in target ? s.openCard(target.card) : s.openEvent(target.event, target.day))}
      className="mr-2 inline-flex items-center gap-1.5 rounded-md border border-line px-2 py-0.5 text-soft transition-colors hover:border-line-strong hover:text-fg"
    >
      {"card" in target ? <Kanban className="size-3.5" /> : <Clock className="size-3.5" />}
      <span className="max-w-80 truncate">
        {"card" in target ? `${target.card.key} · ${target.card.title}` : `${target.event.title} · ${formatDay(target.day, "dayMonth")}`}
      </span>
    </button>
  );
}

const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [["minute", 60], ["hour", 3600], ["day", 86400], ["month", 2592000], ["year", 31536000]];

/** "just now", "5 minutes ago", "yesterday"… */
function sinceNow(iso: string): string {
  const seconds = (Date.parse(iso) - Date.now()) / 1000;
  if (Number.isNaN(seconds) || seconds > -45) return "just now";
  const [unit, size] = UNITS.findLast(([, size]) => -seconds >= size) ?? UNITS[0];
  return relative.format(Math.round(seconds / size), unit);
}

function EmptyState() {
  const s = useVault.getState();
  const row = (label: string, combo: string) => (
    <div className="flex items-center justify-between gap-8 py-1.5">
      <span>{label}</span>
      <Kbd>{keys(combo)}</Kbd>
    </div>
  );
  return (
    <div className="grid flex-1 place-items-center p-8">
      <div className="w-full max-w-xs animate-enter text-[14px] text-muted">
        <h2 className="font-serif text-[1.6rem] leading-tight font-medium tracking-[-0.01em] text-fg">Nothing open</h2>
        <p className="mt-1.5 mb-6">Pick a note on the left, or start a new one.</p>
        <div className="mb-6 flex gap-2">
          {mayCreateIn(currentFolderId()) && (
            <button className={ui.primary} onClick={() => void s.createNote({ folderId: currentFolderId() })}>
              <NotePencil className="size-4" /> New note
            </button>
          )}
          <button className={ui.quiet} onClick={() => s.setSwitcherOpen(true)}>
            <Command className="size-4" /> Open
          </button>
          <button className={ui.quiet} onClick={() => s.setView("graph")}>
            <Graph className="size-4" /> Graph
          </button>
        </div>
        <div className={cx("border-t border-line pt-3")}>
          {row("New note", "Alt N")}
          {row("Quick open", "Ctrl O")}
          {row("Search", "Ctrl Shift F")}
          {row("Graph", "Ctrl G")}
        </div>
      </div>
    </div>
  );
}
