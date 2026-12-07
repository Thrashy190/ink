// A card of a board opened: a story, task or bug, or an epic's page. It opens over the board, centred, and can take the
// whole of the board's space instead; Escape closes it either way.
import { ArrowSquareOut, ArrowsIn, ArrowsOut, HourglassMedium, NotePencil, Plus, Trash, X } from "@phosphor-icons/react";
import { type ReactNode, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Checklist } from "../components/Checklist";
import { ColorPicker, QuickAdd } from "../components/forms";
import { LinkedFrom } from "../components/LinkedFrom";
import { MarkdownField } from "../components/MarkdownField";
import { IconButton } from "../components/ui";
import { today as todayOf } from "../lib/dates";
import type { BoardDetail, Epic, Story, StoryKind } from "../lib/types";
import { cx, ui } from "../lib/ui";
import { addLabel, addStory, AREA_COLORS, cardKey, deleteEpic, deleteLabel, deleteStory, isDone, updateEpic, updateStory } from "../stores/planner";
import { openTiedNote, tiedNote } from "../stores/ties";
import { mayCreateIn, useVault } from "../stores/vault";
import { KINDS, useEditable } from "./boardParts";

/** What is open of a board: one of its stories, or one of its epics. */
export type OpenCard = { story: string } | { epic: string };

const FULL = "ink-card-full";

/** Whether cards open as large as the board: the person's last choice, in this browser. */
function useFull(): [boolean, (on: boolean) => void] {
  const [full, setFull] = useState(() => localStorage.getItem(FULL) === "1");
  return [
    full,
    (on) => {
      localStorage.setItem(FULL, on ? "1" : "0");
      setFull(on);
    },
  ];
}

export function CardDialog({ card, detail, onOpen, onClose }: { card: OpenCard; detail: BoardDetail; onOpen: (card: OpenCard) => void; onClose: () => void }) {
  const [full, setFull] = useFull();
  const story = "story" in card ? detail.stories.find((s) => s.id === card.story) : undefined;
  const epic = "epic" in card ? detail.epics.find((e) => e.id === card.epic) : undefined;
  const gone = !story && !epic;
  // A card deleted, here or by someone else, closes
  useEffect(() => {
    if (gone) onClose();
  }, [gone, onClose]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Not an Escape something inside took already: a list of suggestions, a field put back
      if (e.key === "Escape" && !e.defaultPrevented) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  if (gone) return null;

  const key = cardKey(detail.board.key, story?.number ?? epic!.number);
  const kind = story ? (KINDS[story.kind] ?? KINDS.story) : null;
  const frame = (
    <div
      role="dialog"
      aria-label={`${key} ${story?.title ?? epic!.title}`}
      className={cx("flex min-h-0 flex-col bg-bg", full ? "absolute inset-0 z-20" : cx(ui.popover, "h-[min(88vh,860px)] w-[min(960px,94vw)] animate-enter overflow-hidden bg-raised"))}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div className={cx(ui.bar, "border-b border-line pl-4")}>
        {kind ? <kind.icon className={cx("size-4 shrink-0", kind.className)} aria-label={kind.label} /> : <span className={ui.dot} style={{ background: epic!.color }} />}
        <span className="truncate text-[13px] text-muted">
          {detail.board.name} / <span className="font-mono text-[12.5px]">{key}</span>
          {epic && " · Epic"}
        </span>
        <span className="flex-1" />
        <CardNotes card={story ?? epic!} kind={story ? "story" : "epic"} cardKey={key} detail={detail} />
        <CardActions story={story} epic={epic} detail={detail} onClose={onClose} />
        <IconButton icon={full ? ArrowsIn : ArrowsOut} label={full ? "Show as a dialog" : "Show as large as the board"} onClick={() => setFull(!full)} />
        <IconButton icon={X} label="Close (Esc)" onClick={onClose} />
      </div>
      {/* The fieldset scrolls inside a div: as the scrolling flex box itself, Chrome squeezed its children */}
      <div className="@container min-h-0 flex-1 overflow-y-auto">
        {story ? (
          <StoryBody key={story.id} story={story} detail={detail} onOpen={onOpen} />
        ) : (
          <EpicBody key={epic!.id} epic={epic!} detail={detail} onOpen={onOpen} />
        )}
      </div>
    </div>
  );
  if (full) return frame;
  return createPortal(
    <div className="fixed inset-0 z-40 grid place-items-center bg-black/40" onMouseDown={onClose}>
      {frame}
    </div>,
    document.body,
  );
}

/** The card's own notes: opened, or made the first time beside the board (with the daily notes, for one's own). */
function CardNotes({ card, kind, cardKey: key, detail }: { card: Story | Epic; kind: "story" | "epic"; cardKey: string; detail: BoardDetail }) {
  const has = useVault((s) => !!tiedNote(s.notes, { kind, id: card.id }));
  const board = detail.board;
  const canWrite = useVault((s) => mayCreateIn(board.place === "tree" ? board.folderId : null, s));
  if (!has && !canWrite) return null;
  return (
    <button
      type="button"
      className={cx(ui.quiet, "h-7 px-2 py-0 text-[13px]", has ? "text-soft" : "text-muted")}
      onClick={() => void openTiedNote({ kind, id: card.id }, `${key} ${card.title}`, board.place === "tree" ? { id: board.folderId } : "daily")}
    >
      <NotePencil className="size-3.5" /> {has ? "Its notes" : "Write its notes"}
    </button>
  );
}

function CardActions({ story, epic, detail, onClose }: { story?: Story; epic?: Epic; detail: BoardDetail; onClose: () => void }) {
  const editable = useEditable();
  if (!editable) return null;
  return (
    <IconButton
      icon={Trash}
      label={story ? "Delete story" : "Delete epic"}
      onClick={() => {
        if (story) {
          if (!confirm(`Delete “${story.title}”?`)) return;
          onClose();
          void deleteStory(story);
        } else if (epic) {
          if (!confirm(`Delete the epic “${epic.title}”? Its stories stay, outside any epic.`)) return;
          onClose();
          void deleteEpic(detail.board.id, epic.id);
        }
      }}
    />
  );
}

/** The page of a card: its title and what it says on the left, what it is on the right (below, when narrow). */
function CardPage({ title, main, side }: { title: ReactNode; main: ReactNode; side: ReactNode }) {
  return (
    <div
      className={cx(
        "mx-auto grid w-full max-w-[1100px] grid-cols-[minmax(0,1fr)] gap-x-10 gap-y-6 px-6 py-6 [grid-template-areas:'title'_'side'_'main']",
        "@3xl:grid-cols-[minmax(0,1fr)_260px] @3xl:grid-rows-[auto_1fr] @3xl:px-10 @3xl:[grid-template-areas:'title_side'_'main_side']",
      )}
    >
      <div className="min-w-0 [grid-area:title]">{title}</div>
      <aside className="flex min-w-0 flex-col gap-5 [grid-area:side]">{side}</aside>
      <div className="flex min-w-0 flex-col gap-6 [grid-area:main]">{main}</div>
    </div>
  );
}

/** A title written in place, as long as it needs to be: Enter or leaving it saves. */
function TitleField({ value, onSave, editable }: { value: string; onSave: (title: string) => void; editable: boolean }) {
  return (
    <textarea
      defaultValue={value}
      aria-label="Title"
      rows={1}
      readOnly={!editable}
      ref={(el) => {
        if (el) {
          el.style.height = "auto";
          el.style.height = `${el.scrollHeight}px`;
        }
      }}
      onInput={(e) => {
        e.currentTarget.style.height = "auto";
        e.currentTarget.style.height = `${e.currentTarget.scrollHeight}px`;
      }}
      className="w-full resize-none overflow-hidden bg-transparent font-serif text-[1.9rem] leading-tight font-medium tracking-[-0.015em] text-fg outline-none [overflow-wrap:anywhere]"
      onBlur={(e) => {
        const title = e.target.value.replace(/\s+/g, " ").trim();
        if (title && title !== value) onSave(title);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          e.currentTarget.blur();
        }
        if (e.key === "Escape" && e.currentTarget.value !== value) {
          // Puts the title back, and keeps the card open
          e.preventDefault();
          e.currentTarget.value = value;
          e.currentTarget.blur();
        }
      }}
    />
  );
}

/** What a card says, in Markdown that formats itself as a note does. */
function Description({ value, placeholder, editable, onSave }: { value: string; placeholder: string; editable: boolean; onSave: (text: string) => void }) {
  return (
    <div className="grid gap-1.5">
      <span className={ui.sectionTitle}>Description</span>
      <MarkdownField value={value} onSave={onSave} editable={editable} placeholder={placeholder} label="Description" />
    </div>
  );
}

const Property = ({ label, children }: { label: string; children: ReactNode }) => (
  <>
    <span className="text-[13px] text-muted">{label}</span>
    <div className="min-w-0">{children}</div>
  </>
);

/** A story, task or bug: everything about it, saved as it changes. */
function StoryBody({ story, detail, onOpen }: { story: Story; detail: BoardDetail; onOpen: (card: OpenCard) => void }) {
  const editable = useEditable();
  const epic = detail.epics.find((e) => e.id === story.epicId);
  const side = (
    <fieldset disabled={!editable} className="flex min-w-0 flex-col gap-5">
      <div className="grid grid-cols-[72px_minmax(0,1fr)] items-center gap-x-3 gap-y-2.5 text-[14px]">
        <Property label="Type">
          <select className={ui.textField} value={story.kind} onChange={(e) => void updateStory(story, { kind: e.target.value as StoryKind })}>
            {(Object.keys(KINDS) as StoryKind[]).map((k) => (
              <option key={k} value={k}>
                {KINDS[k].label}
              </option>
            ))}
          </select>
        </Property>
        <Property label="Status">
          <select className={ui.textField} value={story.columnId} onChange={(e) => void updateStory(story, { columnId: e.target.value, position: Date.now() })}>
            {detail.columns.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Property>
        <Property label="Epic">
          <div className="flex items-center gap-1">
            <select className={ui.textField} value={story.epicId ?? ""} onChange={(e) => void updateStory(story, { epicId: e.target.value || null })}>
              <option value="">None</option>
              {detail.epics.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.title}
                </option>
              ))}
            </select>
            {epic && <IconButton icon={ArrowSquareOut} label={`Open the epic “${epic.title}”`} onClick={() => onOpen({ epic: epic.id })} />}
          </div>
        </Property>
        {detail.board.place === "tree" && (
          <Property label="For">
            <select aria-label="Who it is for" className={ui.textField} value={story.assigneeId ?? ""} onChange={(e) => void updateStory(story, { assigneeId: e.target.value || null })}>
              <option value="">Nobody</option>
              {detail.people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.displayName || p.username}
                </option>
              ))}
            </select>
          </Property>
        )}
        <Property label="Due">
          <div className="flex items-center gap-1">
            <input type="date" aria-label="Due" className={ui.textField} value={story.dueOn ?? ""} onChange={(e) => void updateStory(story, { dueOn: e.target.value || null })} />
            {story.dueOn && <IconButton icon={X} label="No due date" onClick={() => void updateStory(story, { dueOn: null })} />}
          </div>
        </Property>
      </div>
      <StoryLabels story={story} detail={detail} />
      <StoryWaits story={story} detail={detail} onOpen={onOpen} />
      {story.number > 0 && <LinkedFrom names={[cardKey(detail.board.key, story.number)]} />}
      <p className="text-[13px] text-muted">Created {new Date(story.createdAt).toLocaleDateString("en", { month: "short", day: "numeric", year: "numeric" })}</p>
    </fieldset>
  );
  return (
    <CardPage
      title={<TitleField value={story.title} editable={editable} onSave={(title) => void updateStory(story, { title })} />}
      side={side}
      main={
        <>
          <Description
            value={story.description}
            editable={editable}
            placeholder="What it takes for this story to be done…"
            onSave={(description) => void updateStory(story, { description })}
          />
          <fieldset disabled={!editable} className="grid min-w-0 gap-1.5">
            <span className={ui.sectionTitle}>Steps</span>
            <Checklist items={story.items} parent={{ storyId: story.id }} day={todayOf()} />
          </fieldset>
        </>
      }
    />
  );
}

/** The board's labels, each on or off for the story; and a new one. */
function StoryLabels({ story, detail }: { story: Story; detail: BoardDetail }) {
  const [adding, setAdding] = useState(false);
  const boardId = detail.board.id;
  const toggle = (id: string) => {
    const on = story.labelIds.includes(id);
    void updateStory(story, { labelIds: on ? story.labelIds.filter((l) => l !== id) : [...story.labelIds, id] });
  };
  return (
    <div className="grid gap-1.5">
      <span className="text-[13px] text-muted">Labels</span>
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Labels">
        {detail.labels.map((l) => (
          <button
            key={l.id}
            type="button"
            aria-pressed={story.labelIds.includes(l.id)}
            onClick={() => toggle(l.id)}
            onContextMenu={(e) => {
              e.preventDefault();
              if (confirm(`Delete the label “${l.name}” from the board?`)) void deleteLabel(boardId, l.id);
            }}
            className="flex h-6 max-w-full min-w-0 items-center gap-1.5 rounded border border-line px-2 text-[12.5px] text-muted transition-colors hover:text-fg aria-pressed:border-line-strong aria-pressed:bg-hover aria-pressed:text-fg"
          >
            <span className={ui.dot} style={{ background: l.color }} />
            <span className="truncate">{l.name}</span>
          </button>
        ))}
        {adding ? (
          <QuickAdd
            autoFocus
            placeholder="Label name"
            className="h-6 w-32 text-[13px]"
            onAdd={async (name) => {
              setAdding(false);
              const used = detail.labels.map((l) => l.color);
              await addLabel(boardId, name, AREA_COLORS.find((c) => !used.includes(c)) ?? AREA_COLORS[detail.labels.length % AREA_COLORS.length]);
            }}
            onCancel={() => setAdding(false)}
          />
        ) : (
          <button type="button" className={cx(ui.quiet, "h-6 px-1.5 py-0 text-[12.5px] text-muted")} onClick={() => setAdding(true)}>
            <Plus className="size-3" /> Label
          </button>
        )}
      </div>
    </div>
  );
}

/** What the story waits for, and what waits for it; each opens. */
function StoryWaits({ story, detail, onOpen }: { story: Story; detail: BoardDetail; onOpen: (card: OpenCard) => void }) {
  const others = detail.stories.filter((s) => s.id !== story.id && !story.blockedBy.includes(s.id));
  const holdsUp = detail.stories.filter((s) => s.blockedBy.includes(story.id));
  const named = (s: Story) => `${cardKey(detail.board.key, s.number)} ${s.title}`;
  return (
    <div className="grid gap-1.5">
      <span className="text-[13px] text-muted">Waits for</span>
      {story.blockedBy.map((id) => {
        const s = detail.stories.find((x) => x.id === id);
        if (!s) return null;
        return (
          <div key={id} className="flex items-center gap-2 text-[14px]">
            <HourglassMedium className="size-3.5 shrink-0 text-muted" />
            <button
              type="button"
              onClick={() => onOpen({ story: s.id })}
              className={cx("min-w-0 flex-1 truncate text-left hover:underline", isDone(s, detail) ? "text-muted line-through" : "text-soft")}
            >
              {named(s)}
            </button>
            <IconButton icon={X} label={`Stop waiting for “${s.title}”`} onClick={() => void updateStory(story, { blockedBy: story.blockedBy.filter((b) => b !== id) })} />
          </div>
        );
      })}
      {others.length > 0 && (
        <select
          aria-label="Wait for another story"
          className={ui.textField}
          value=""
          onChange={(e) => e.target.value && void updateStory(story, { blockedBy: [...story.blockedBy, e.target.value] })}
        >
          <option value="">Wait for a story…</option>
          {others.map((s) => (
            <option key={s.id} value={s.id}>
              {named(s)}
            </option>
          ))}
        </select>
      )}
      {holdsUp.length > 0 && (
        <p className="text-[13px] text-muted">
          Holds up:{" "}
          {holdsUp.map((s, i) => (
            <span key={s.id}>
              {i > 0 && ", "}
              <button type="button" className="text-left hover:text-fg hover:underline" onClick={() => onOpen({ story: s.id })}>
                {named(s)}
              </button>
            </span>
          ))}
        </p>
      )}
    </div>
  );
}

/** An epic's page: what the whole piece of work is about, how far along it is, and its stories, which can be added to
 * from here and open from here. */
function EpicBody({ epic, detail, onOpen }: { epic: Epic; detail: BoardDetail; onOpen: (card: OpenCard) => void }) {
  const boardId = detail.board.id;
  const editable = useEditable();
  const stories = detail.stories.filter((s) => s.epicId === epic.id).sort((a, b) => a.position - b.position);
  const done = stories.filter((s) => isDone(s, detail)).length;
  const first = detail.columns.find((c) => c.category === "todo") ?? detail.columns[0];
  const columnOf = (s: Story) => detail.columns.find((c) => c.id === s.columnId);
  const side = (
    <div className="flex min-w-0 flex-col gap-5">
      <div>
        <div className="mb-1.5 flex items-center justify-between text-[13px] text-muted">
          <span>
            {done} of {stories.length} {stories.length === 1 ? "story" : "stories"} done
          </span>
          <span className="font-mono tabular-nums">{stories.length ? Math.round((done / stories.length) * 100) : 0}%</span>
        </div>
        <div className="h-1 overflow-hidden rounded-full bg-line-strong" role="progressbar" aria-valuemin={0} aria-valuemax={stories.length} aria-valuenow={done} aria-label="Done">
          <div className="h-full transition-[width]" style={{ width: stories.length ? `${(done / stories.length) * 100}%` : 0, background: epic.color }} />
        </div>
      </div>
      {editable && (
        <div className="grid gap-1.5">
          <span className="text-[13px] text-muted">Colour</span>
          <ColorPicker colors={AREA_COLORS} value={epic.color} onChange={(color) => void updateEpic(boardId, epic.id, { color })} />
        </div>
      )}
      {epic.number > 0 && <LinkedFrom names={[cardKey(detail.board.key, epic.number)]} />}
    </div>
  );
  return (
    <CardPage
      title={<TitleField value={epic.title} editable={editable} onSave={(title) => void updateEpic(boardId, epic.id, { title })} />}
      side={side}
      main={
        <>
          <Description
            value={epic.description}
            editable={editable}
            placeholder="The goal, what is in and out, how it will be known to be done…"
            onSave={(description) => void updateEpic(boardId, epic.id, { description })}
          />
          <div className="grid gap-1" aria-label="Its stories" role="list">
            <span className={cx(ui.sectionTitle, "mb-1")}>Stories</span>
            {stories.map((s) => {
              const kind = KINDS[s.kind] ?? KINDS.story;
              const finished = isDone(s, detail);
              return (
                <button key={s.id} type="button" role="listitem" onClick={() => onOpen({ story: s.id })} className="flex items-center gap-2 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-hover">
                  <kind.icon className={cx("size-3.5 shrink-0", kind.className)} aria-label={kind.label} />
                  <span className="shrink-0 font-mono text-[12px] text-muted">{cardKey(detail.board.key, s.number)}</span>
                  <span className={cx("min-w-0 flex-1 truncate text-[14px]", finished ? "text-muted line-through decoration-faint" : "text-fg")}>{s.title}</span>
                  <span className="shrink-0 text-[12.5px] text-muted">{columnOf(s)?.name}</span>
                </button>
              );
            })}
            {first && editable && (
              <div className="flex items-center gap-2 px-1.5 text-muted">
                <Plus className="size-3.5 shrink-0" />
                <QuickAdd placeholder={`Add a story to ${first.name}`} className="text-[14px]" onAdd={(title) => void addStory(boardId, { columnId: first.id, title, epicId: epic.id })} />
              </div>
            )}
          </div>
        </>
      }
    />
  );
}
