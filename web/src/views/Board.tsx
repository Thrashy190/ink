import { CalendarBlank, CheckSquare, DotsThree, Plus, Rows, Trash, X } from "@phosphor-icons/react";
import { type DragEvent, useCallback, useEffect, useMemo, useState } from "react";
import { ContextMenu, type MenuState } from "../components/ContextMenu";
import { Checklist, stepCount } from "../components/Checklist";
import { ColorPicker, EditableText, Field, Modal, QuickAdd } from "../components/forms";
import { IconButton } from "../components/ui";
import { relativeDay, today as todayOf } from "../lib/dates";
import type { Area, BoardColumn, BoardDetail, ColumnCategory, Epic, Story } from "../lib/types";
import { cx, ui } from "../lib/ui";
import {
  addColumn,
  addEpic,
  addStory,
  AREA_COLORS,
  between,
  deleteBoard,
  deleteColumn,
  deleteEpic,
  deleteStory,
  moveColumn,
  renameColumn,
  updateBoard,
  updateEpic,
  updateStory,
  useAreas,
  useBoard,
  isDone,
  setColumnCategory,
} from "../stores/planner";
import { useVault } from "../stores/vault";

const DRAG_STORY = "application/x-ink-story";

/** A kanban board: epics on top, columns of stories below, and the open story on the right. */
export function BoardView() {
  const boardId = useVault((s) => s.activeBoardId);
  const { data, isLoading, error } = useBoard(boardId);
  const areas = useAreas().data ?? [];
  const focusStoryId = useVault((s) => s.focusStoryId);
  const [openId, setOpenId] = useState<string | null>(null);
  const [epicFilter, setEpicFilter] = useState<string | null>(null);

  // Arriving from Today or the calendar with a story to show
  useEffect(() => {
    if (focusStoryId && data?.stories.some((s) => s.id === focusStoryId)) {
      setOpenId(focusStoryId);
      useVault.setState({ focusStoryId: null });
    }
  }, [focusStoryId, data]);
  useEffect(() => {
    setEpicFilter(null);
    setOpenId(null);
  }, [boardId]);

  if (isLoading) return <div className="flex-1" />;
  if (error || !data) return <p className="p-8 text-[14px] text-muted">This board can't be loaded. It may have been deleted.</p>;
  const open = data.stories.find((s) => s.id === openId);

  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col">
        <BoardHeader detail={data} areas={areas} />
        <EpicBar detail={data} filter={epicFilter} onFilter={setEpicFilter} />
        <Columns detail={data} filter={epicFilter} onOpen={setOpenId} openId={openId} />
      </div>
      {open && <StoryPanel key={open.id} story={open} detail={data} onClose={() => setOpenId(null)} />}
    </div>
  );
}

function BoardHeader({ detail, areas }: { detail: BoardDetail; areas: Area[] }) {
  const { board, stories } = detail;
  const done = stories.filter((s) => isDone(s, detail)).length;
  const area = areas.find((a) => a.id === board.areaId);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const s = useVault.getState();

  return (
    <div className="flex shrink-0 items-end gap-3 px-8 pt-8 pb-4">
      <div className="min-w-0 flex-1">
        <EditableText
          value={board.name}
          label="board"
          className={cx(ui.pageTitle, "block max-w-full")}
          onSave={async (name) => {
            const err = await updateBoard(board, { name });
            if (err) s.toast(err);
          }}
        />
        <p className={cx(ui.pageMeta, "flex items-center gap-3")}>
          <span>
            {stories.length} {stories.length === 1 ? "story" : "stories"} · {done} done
          </span>
          <label className="flex items-center gap-1.5">
            {area && <span className={ui.dot} style={{ background: area.color }} />}
            <select
              aria-label="Area"
              value={board.areaId ?? ""}
              onChange={(e) => void updateBoard(board, { areaId: e.target.value || null })}
              className="bg-transparent text-[13.5px] text-muted outline-none hover:text-fg"
            >
              <option value="">No area</option>
              {areas.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
        </p>
      </div>
      <IconButton
        icon={DotsThree}
        label="Board options"
        onClick={(e) =>
          setMenu({
            x: e.clientX,
            y: e.clientY,
            items: [
              {
                label: "Delete board",
                icon: Trash,
                danger: true,
                onSelect: () => confirm(`Delete “${board.name}” with its ${stories.length} stories? This can't be undone.`) && void deleteBoard(board),
              },
            ],
          })
        }
      />
      {menu && <ContextMenu menu={menu} onClose={closeMenu} />}
    </div>
  );
}

/** Each epic's progress counts the stories in done columns. */
function EpicBar({ detail, filter, onFilter }: { detail: BoardDetail; filter: string | null; onFilter: (id: string | null) => void }) {
  const [dialog, setDialog] = useState<Epic | "new" | null>(null);
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-line px-8 pb-3">
      <span className={cx(ui.sectionTitle, "mr-1")}>Epics</span>
      {detail.epics.map((epic) => {
        const mine = detail.stories.filter((s) => s.epicId === epic.id);
        const done = mine.filter((s) => isDone(s, detail)).length;
        return (
          <button
            key={epic.id}
            type="button"
            aria-pressed={filter === epic.id}
            title={epic.description || epic.title}
            onClick={() => onFilter(filter === epic.id ? null : epic.id)}
            onContextMenu={(e) => {
              e.preventDefault();
              setDialog(epic);
            }}
            onDoubleClick={() => setDialog(epic)}
            className="group flex h-7 items-center gap-2 rounded-md border border-line px-2.5 text-[13.5px] text-soft transition-colors hover:border-line-strong hover:text-fg aria-pressed:border-line-strong aria-pressed:bg-hover aria-pressed:text-fg"
          >
            <span className={ui.dot} style={{ background: epic.color }} />
            {epic.title}
            <span className="font-mono text-[12px] text-muted tabular-nums">
              {done}/{mine.length}
            </span>
            <span className="relative h-0.5 w-8 overflow-hidden rounded-full bg-line-strong">
              <span className="absolute inset-y-0 left-0" style={{ width: mine.length ? `${(done / mine.length) * 100}%` : 0, background: epic.color }} />
            </span>
          </button>
        );
      })}
      <button type="button" className={cx(ui.quiet, "h-7 py-0 text-muted")} onClick={() => setDialog("new")}>
        <Plus className="size-3.5" /> Epic
      </button>
      {filter && (
        <button type="button" className={cx(ui.quiet, "h-7 py-0 text-muted")} onClick={() => onFilter(null)}>
          <X className="size-3.5" /> Show every story
        </button>
      )}
      {dialog && <EpicDialog boardId={detail.board.id} epic={dialog === "new" ? undefined : dialog} used={detail.epics.map((e) => e.color)} onClose={() => setDialog(null)} />}
    </div>
  );
}

function EpicDialog({ boardId, epic, used, onClose }: { boardId: string; epic?: Epic; used: string[]; onClose: () => void }) {
  const [title, setTitle] = useState(epic?.title ?? "");
  const [color, setColor] = useState(epic?.color ?? AREA_COLORS.find((c) => !used.includes(c)) ?? AREA_COLORS[0]);
  const [description, setDescription] = useState(epic?.description ?? "");
  const save = () => {
    if (!title.trim()) return;
    void (epic ? updateEpic(boardId, epic.id, { title: title.trim(), color, description }) : addEpic(boardId, title.trim(), color));
    onClose();
  };
  return (
    <Modal
      title={epic ? "Epic" : "New epic"}
      onClose={onClose}
      footer={
        <>
          {epic && (
            <button
              type="button"
              className={ui.danger}
              onClick={() => {
                onClose();
                void deleteEpic(boardId, epic.id);
              }}
            >
              <Trash className="size-4" /> Delete
            </button>
          )}
          <span className="flex-1" />
          <button type="button" className={ui.primary} onClick={save}>
            {epic ? "Save" : "Add epic"}
          </button>
        </>
      }
    >
      <Field label="Title">
        <input autoFocus className={ui.textField} value={title} placeholder="Calendar, Sign-in, Launch…" onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === "Enter" && save()} />
      </Field>
      <Field label="Colour">
        <ColorPicker colors={AREA_COLORS} value={color} onChange={setColor} />
      </Field>
      <Field label="What it is about">
        <textarea className={ui.textarea} value={description} onChange={(e) => setDescription(e.target.value)} />
      </Field>
      {epic && <p className="text-[13px] text-muted">Deleting the epic keeps its stories; they just no longer belong to it.</p>}
    </Modal>
  );
}

function Columns({ detail, filter, onOpen, openId }: { detail: BoardDetail; filter: string | null; onOpen: (id: string) => void; openId: string | null }) {
  const [addingColumn, setAddingColumn] = useState(false);
  const [drop, setDrop] = useState<{ columnId: string; index: number } | null>(null);
  const byColumn = useMemo(() => {
    const map = new Map<string, Story[]>();
    for (const c of detail.columns) map.set(c.id, []);
    for (const s of [...detail.stories].sort((a, b) => a.position - b.position)) map.get(s.columnId)?.push(s);
    return map;
  }, [detail]);

  /** Where in the column the pointer is: before the first card whose middle is below it. */
  const indexAt = (e: DragEvent<HTMLElement>) => {
    const cards = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-story]")];
    const i = cards.findIndex((card) => {
      const r = card.getBoundingClientRect();
      return e.clientY < r.top + r.height / 2;
    });
    return i === -1 ? cards.length : i;
  };

  const onDrop = (e: DragEvent<HTMLElement>, column: BoardColumn) => {
    const id = e.dataTransfer.getData(DRAG_STORY);
    setDrop(null);
    const story = detail.stories.find((s) => s.id === id);
    if (!story) return;
    e.preventDefault();
    const others = (byColumn.get(column.id) ?? []).filter((s) => s.id !== id);
    const shown = filter ? others.filter((s) => s.epicId === filter) : others;
    const index = indexAt(e);
    // Neighbours among the cards on screen, so a drop between two cards lands between them
    const before = shown[index - 1];
    const after = shown[index];
    const position = between(before?.position, after?.position ?? (before ? undefined : others[0]?.position));
    if (story.columnId === column.id && Math.abs(story.position - position) < 1e-9) return;
    void updateStory(story, { columnId: column.id, position });
  };

  return (
    <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto px-8 pt-4 pb-6">
      {detail.columns.map((column, ci) => {
        const all = byColumn.get(column.id) ?? [];
        const stories = filter ? all.filter((s) => s.epicId === filter) : all;
        const doneColumn = column.category === "done";
        return (
          <section
            key={column.id}
            aria-label={column.name}
            className={cx("flex w-[280px] shrink-0 flex-col rounded-lg border border-line bg-sidebar", drop?.columnId === column.id && "border-line-strong")}
            onDragOver={(e) => {
              if (!e.dataTransfer.types.includes(DRAG_STORY)) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              const index = indexAt(e);
              if (drop?.columnId !== column.id || drop.index !== index) setDrop({ columnId: column.id, index });
            }}
            onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDrop(null)}
            onDrop={(e) => onDrop(e, column)}
          >
            <ColumnHeader detail={detail} column={column} index={ci} count={stories.length} />
            <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto px-2 pb-2">
              {stories.map((story, i) => (
                <div key={story.id}>
                  {drop?.columnId === column.id && drop.index === i && <DropLine />}
                  <StoryCard story={story} epic={detail.epics.find((e) => e.id === story.epicId)} done={doneColumn} open={story.id === openId} onOpen={() => onOpen(story.id)} />
                </div>
              ))}
              {drop?.columnId === column.id && drop.index >= stories.length && <DropLine />}
              <div className="flex items-center gap-2 rounded-md px-2 text-muted">
                <Plus className="size-3.5 shrink-0" />
                <QuickAdd placeholder="Add a story" className="text-[14px]" onAdd={(title) => void addStory(detail.board.id, { columnId: column.id, title, epicId: filter })} />
              </div>
            </div>
          </section>
        );
      })}
      <div className="w-[240px] shrink-0">
        {addingColumn ? (
          <div className="rounded-lg border border-line px-3">
            <QuickAdd
              autoFocus
              placeholder="Column name"
              onAdd={(name) => {
                void addColumn(detail.board.id, name);
                setAddingColumn(false);
              }}
              onCancel={() => setAddingColumn(false)}
            />
          </div>
        ) : (
          <button type="button" className={cx(ui.quiet, "text-muted")} onClick={() => setAddingColumn(true)}>
            <Plus className="size-4" /> Column
          </button>
        )}
      </div>
    </div>
  );
}

const DropLine = () => <div className="mb-1.5 h-0.5 rounded-full bg-accent" />;

const CATEGORY_LABELS: Record<ColumnCategory, string> = { todo: "To do", doing: "In progress", done: "Done" };

function ColumnHeader({ detail, column, index, count }: { detail: BoardDetail; column: BoardColumn; index: number; count: number }) {
  const [menu, setMenu] = useState<MenuState | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const cols = detail.columns;
  const boardId = detail.board.id;
  return (
    <div className="group/col flex h-10 shrink-0 items-center gap-2 pr-1.5 pl-3">
      <EditableText value={column.name} label="column" className="text-[14px] font-medium text-fg" onSave={(name) => void renameColumn(boardId, column.id, name)} />
      <span className="font-mono text-[12.5px] text-muted tabular-nums">{count}</span>
      {column.name.toLowerCase() !== CATEGORY_LABELS[column.category].toLowerCase() && (
        <span className="text-[12px] text-muted" title="What its stories count as">
          · {CATEGORY_LABELS[column.category].toLowerCase()}
        </span>
      )}
      <span className="flex-1" />
      <IconButton
        icon={DotsThree}
        label={`${column.name} options`}
        className="opacity-0 group-hover/col:opacity-100"
        onClick={(e) => {
          const items: MenuState["items"] = [];
          if (index > 0) items.push({ label: "Move left", onSelect: () => void moveColumn(boardId, column.id, between(cols[index - 2]?.position, cols[index - 1].position)) });
          if (index < cols.length - 1)
            items.push({ label: "Move right", onSelect: () => void moveColumn(boardId, column.id, between(cols[index + 1].position, cols[index + 2]?.position)) });
          if (items.length) items.push("separator");
          // What its stories are, as Jira's status categories: Waiting or In review count as in progress
          for (const category of ["todo", "doing", "done"] as ColumnCategory[]) {
            items.push({ label: `Counts as ${CATEGORY_LABELS[category].toLowerCase()}`, checked: column.category === category, onSelect: () => void setColumnCategory(boardId, column.id, category) });
          }
          items.push("separator");
          items.push({ label: "Delete column", icon: Trash, danger: true, onSelect: () => void deleteColumn(boardId, column.id) });
          setMenu({ x: e.clientX, y: e.clientY, items });
        }}
      />
      {menu && <ContextMenu menu={menu} onClose={closeMenu} />}
    </div>
  );
}

function StoryCard({ story, epic, done, open, onOpen }: { story: Story; epic?: Epic; done: boolean; open: boolean; onOpen: () => void }) {
  const now = todayOf();
  const late = !done && story.dueOn !== null && story.dueOn < now;
  return (
    <button
      type="button"
      data-story={story.id}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG_STORY, story.id);
        e.dataTransfer.effectAllowed = "move";
      }}
      onClick={onOpen}
      className={cx(
        "grid w-full gap-2 rounded-md border bg-raised px-3 py-2.5 text-left transition-colors hover:border-line-strong",
        open ? "border-brand" : "border-line",
      )}
    >
      <span className={cx("text-[14px] leading-snug", done ? "text-muted line-through decoration-faint" : "text-fg")}>{story.title}</span>
      {(epic || story.dueOn || story.description || story.items.length > 0) && (
        <span className="flex items-center gap-2.5 text-[12.5px] text-muted">
          {epic && (
            <span className="flex min-w-0 items-center gap-1.5">
              <span className={ui.dot} style={{ background: epic.color }} />
              <span className="truncate">{epic.title}</span>
            </span>
          )}
          {story.dueOn && (
            <span className={cx("flex shrink-0 items-center gap-1", late && "text-accent")}>
              <CalendarBlank className="size-3" />
              {relativeDay(story.dueOn, now)}
            </span>
          )}
          {story.items.length > 0 && (
            <span className="flex shrink-0 items-center gap-1 font-mono tabular-nums" aria-label={`Steps done: ${stepCount(story.items, false, now)}`}>
              <CheckSquare className="size-3" />
              {stepCount(story.items, false, now)}
            </span>
          )}
          {story.description && <Rows className="size-3 shrink-0" aria-label="Has a description" />}
        </span>
      )}
    </button>
  );
}

/** The open story: everything about it, saved as you change it. */
function StoryPanel({ story, detail, onClose }: { story: Story; detail: BoardDetail; onClose: () => void }) {
  const [description, setDescription] = useState(story.description);
  return (
    <aside className="flex w-[360px] shrink-0 flex-col border-l border-line bg-sidebar" aria-label="Story">
      <div className={cx(ui.bar, "border-b border-line pl-4")}>
        <span className={cx(ui.sectionTitle, "flex-1")}>Story</span>
        <IconButton
          icon={Trash}
          label="Delete story"
          onClick={() => {
            if (!confirm(`Delete “${story.title}”?`)) return;
            onClose();
            void deleteStory(story);
          }}
        />
        <IconButton icon={X} label="Close" onClick={onClose} />
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
        <textarea
          defaultValue={story.title}
          aria-label="Title"
          rows={1}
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
          className="w-full resize-none overflow-hidden bg-transparent font-serif text-[1.45rem] leading-tight font-medium tracking-[-0.01em] text-fg outline-none"
          onBlur={(e) => {
            const title = e.target.value.replace(/\s+/g, " ").trim();
            if (title && title !== story.title) void updateStory(story, { title });
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              e.currentTarget.blur();
            }
          }}
        />
        <div className="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-x-3 gap-y-2.5 text-[14px]">
          <span className="text-muted">Status</span>
          <select className={ui.textField} value={story.columnId} onChange={(e) => void updateStory(story, { columnId: e.target.value, position: Date.now() })}>
            {detail.columns.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <span className="text-muted">Epic</span>
          <select className={ui.textField} value={story.epicId ?? ""} onChange={(e) => void updateStory(story, { epicId: e.target.value || null })}>
            <option value="">None</option>
            {detail.epics.map((e) => (
              <option key={e.id} value={e.id}>
                {e.title}
              </option>
            ))}
          </select>
          <span className="text-muted">Due</span>
          <div className="flex items-center gap-1">
            <input type="date" className={ui.textField} value={story.dueOn ?? ""} onChange={(e) => void updateStory(story, { dueOn: e.target.value || null })} />
            {story.dueOn && <IconButton icon={X} label="No due date" onClick={() => void updateStory(story, { dueOn: null })} />}
          </div>
        </div>
        <div className="grid gap-1.5">
          <span className="text-[13px] text-muted">Steps</span>
          <Checklist items={story.items} parent={{ storyId: story.id }} day={todayOf()} />
        </div>
        <label className={ui.label}>
          Description
          <textarea
            className={cx(ui.textarea, "min-h-48")}
            value={description}
            placeholder="What it takes for this story to be done…"
            onChange={(e) => setDescription(e.target.value)}
            onBlur={() => description !== story.description && void updateStory(story, { description })}
          />
        </label>
        <p className="text-[13px] text-muted">Created {new Date(story.createdAt).toLocaleDateString("en", { month: "short", day: "numeric", year: "numeric" })}</p>
      </div>
    </aside>
  );
}
