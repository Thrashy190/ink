import {
  BookmarkSimple,
  Bug,
  CalendarBlank,
  CheckSquare,
  CheckSquareOffset,
  DotsThree,
  FolderSimple,
  HourglassMedium,
  type Icon,
  Plus,
  Rows,
  Trash,
  User,
  X,
} from "@phosphor-icons/react";
import { createContext, type DragEvent, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { ContextMenu, type MenuState } from "../components/ContextMenu";
import { Checklist, stepCount } from "../components/Checklist";
import { ColorPicker, EditableText, Field, Modal, QuickAdd } from "../components/forms";
import { IconButton } from "../components/ui";
import { relativeDay, today as todayOf } from "../lib/dates";
import { folderPath } from "../lib/folders";
import type { Area, Board, BoardColumn, BoardDetail, ColumnCategory, Epic, Story, StoryKind } from "../lib/types";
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
  cardKey,
  useAreas,
  useBoard,
  isDone,
  setColumnCategory,
  addLabel,
  deleteLabel,
} from "../stores/planner";
import { useSession } from "../stores/session";
import { Avatar } from "./People";
import { mayCreateIn, useVault } from "../stores/vault";

const DRAG_STORY = "application/x-ink-story";

/** Whether the open board can be changed: always one's own; a page of the tree, by whoever may edit its folder. */
const Editable = createContext(true);
const useEditable = () => useContext(Editable);

/** A kanban board: epics on top, columns of stories below, and the open story on the right. */
export function BoardView() {
  const boardId = useVault((s) => s.activeBoardId);
  const { data, isLoading, error } = useBoard(boardId);
  const areas = useAreas().data ?? [];
  const focusStoryId = useVault((s) => s.focusStoryId);
  const [openId, setOpenId] = useState<string | null>(null);
  const [openEpicId, setOpenEpicId] = useState<string | null>(null);
  const [epicFilter, setEpicFilter] = useState<string | null>(null);
  // On a board of the tree: only the stories given to the person
  const [mine, setMine] = useState(false);
  const me = useSession((s) => s.info?.user?.id);

  // Another board starts with nothing open. Before the next effect: with the board already loaded, both run at once,
  // and the story asked for must win
  useEffect(() => {
    setEpicFilter(null);
    setMine(false);
    setOpenId(null);
    setOpenEpicId(null);
  }, [boardId]);
  // Arriving from Today, the calendar or a note with a story to show
  useEffect(() => {
    if (focusStoryId && data?.stories.some((s) => s.id === focusStoryId)) {
      setOpenId(focusStoryId);
      useVault.setState({ focusStoryId: null });
    }
  }, [focusStoryId, data]);

  const editable = useVault((s) => !data || data.board.place !== "tree" || mayCreateIn(data.board.folderId, s));
  if (isLoading) return <div className="flex-1" />;
  if (error || !data) return <p className="p-8 text-[14px] text-muted">This board can't be loaded. It may have been deleted.</p>;
  const open = data.stories.find((s) => s.id === openId);
  const openEpic = data.epics.find((e) => e.id === openEpicId);
  // One panel at a time: a story, or an epic's page
  const showStory = (id: string | null) => {
    setOpenEpicId(null);
    setOpenId(id);
  };
  const showEpic = (id: string | null) => {
    setOpenId(null);
    setOpenEpicId(id);
  };

  return (
    <Editable.Provider value={editable}>
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <BoardHeader detail={data} areas={areas} />
          <EpicBar detail={data} filter={epicFilter} onFilter={setEpicFilter} onOpenEpic={showEpic} mine={mine} onMine={setMine} />
          <Columns
            detail={data}
            filter={epicFilter}
            shows={(s) => (!epicFilter || s.epicId === epicFilter) && (!mine || s.assigneeId === me)}
            onOpen={showStory}
            openId={openId}
          />
        </div>
        {open && <StoryPanel key={open.id} story={open} detail={data} onClose={() => setOpenId(null)} />}
        {openEpic && <EpicPanel key={openEpic.id} epic={openEpic} detail={data} onOpenStory={showStory} onClose={() => setOpenEpicId(null)} />}
      </div>
    </Editable.Provider>
  );
}

function BoardHeader({ detail, areas }: { detail: BoardDetail; areas: Area[] }) {
  const { board, stories } = detail;
  const done = stories.filter((s) => isDone(s, detail)).length;
  const area = areas.find((a) => a.id === board.areaId);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [moving, setMoving] = useState(false);
  const closeMenu = useCallback(() => setMenu(null), []);
  const editable = useEditable();
  const me = useSession((s) => s.info?.user?.id);
  const folders = useVault((s) => s.folders);
  const s = useVault.getState();
  const page = board.place === "tree";
  const mine = !page || board.ownerId === me;
  const where = page && board.folderId ? folderPath(board.folderId, folders).join(" / ") : "";

  const items: MenuState["items"] = [];
  if (mine && !page) items.push({ label: "Put it in the notes tree…", icon: FolderSimple, onSelect: () => setMoving(true) });
  if (page && editable) items.push({ label: "Move to another folder…", icon: FolderSimple, onSelect: () => setMoving(true) });
  if (mine && page) {
    items.push({
      label: "Make it mine only",
      icon: User,
      onSelect: () =>
        confirm(`Take “${board.name}” out of the notes tree? Only you will see it, in your boards.`) &&
        void updateBoard(board, { place: "personal" }).then((err) => err && s.toast(err)),
    });
  }
  if (editable) {
    if (items.length) items.push("separator");
    items.push({
      label: "Delete board",
      icon: Trash,
      danger: true,
      onSelect: () => confirm(`Delete “${board.name}” with its ${stories.length} stories? This can't be undone.`) && void deleteBoard(board),
    });
  }

  return (
    <div className="flex shrink-0 items-end gap-3 px-8 pt-8 pb-4">
      <div className="min-w-0 flex-1">
        {editable ? (
          <EditableText
            value={board.name}
            label="board"
            className={cx(ui.pageTitle, "block max-w-full")}
            onSave={async (name) => {
              const err = await updateBoard(board, { name });
              if (err) s.toast(err);
            }}
          />
        ) : (
          <h1 className={cx(ui.pageTitle, "truncate")}>{board.name}</h1>
        )}
        <p className={cx(ui.pageMeta, "flex items-center gap-3")}>
          <BoardKey board={board} editable={editable} />
          <span>
            {stories.length} {stories.length === 1 ? "story" : "stories"} · {done} done
          </span>
          {/* A page of the tree is for whoever reaches its folder; areas are each person's own */}
          {page ? (
            <span className="flex items-center gap-1.5">
              <FolderSimple className="size-3.5" />
              {where ? `In ${where}` : "At the root of the notes"}
              {!editable && " · you can read it"}
            </span>
          ) : (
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
          )}
        </p>
      </div>
      {items.length > 0 && <IconButton icon={DotsThree} label="Board options" onClick={(e) => setMenu({ x: e.clientX, y: e.clientY, items })} />}
      {menu && <ContextMenu menu={menu} onClose={closeMenu} />}
      {moving && <MoveBoardDialog board={board} onClose={() => setMoving(false)} />}
    </div>
  );
}

/** The board's key, which names its cards (WEB-12): changed in place, and refused when it is not one or is taken. */
function BoardKey({ board, editable }: { board: Board; editable: boolean }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(board.key);
  const [error, setError] = useState<string | null>(null);
  const shown = <span className="font-mono text-[13px] tracking-wide">{board.key}</span>;
  if (!editable) return <span title="The board's key: its cards are named after it">{shown}</span>;
  if (!editing)
    return (
      <button
        type="button"
        title="The board's key: its cards are named after it, as WEB-12. Click to change it."
        className="rounded px-1 -mx-1 transition-colors hover:bg-hover hover:text-fg"
        onClick={() => {
          setDraft(board.key);
          setError(null);
          setEditing(true);
        }}
      >
        {shown}
      </button>
    );
  const save = async () => {
    const key = draft.trim().toUpperCase();
    if (!key || key === board.key) return setEditing(false);
    const err = await updateBoard(board, { key });
    if (err) return setError(err);
    setEditing(false);
  };
  return (
    <span className="flex items-center gap-2">
      <input
        autoFocus
        aria-label="The board's key"
        value={draft}
        maxLength={6}
        onChange={(e) => setDraft(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))}
        onFocus={(e) => e.target.select()}
        onBlur={() => void save()}
        onKeyDown={(e) => {
          if (e.key === "Enter") void save();
          if (e.key === "Escape") setEditing(false);
        }}
        className="h-6 w-20 rounded border border-line-strong bg-bg px-1.5 font-mono text-[13px] tracking-wide text-fg uppercase outline-none"
      />
      {error && <span className="text-danger">{error}</span>}
    </span>
  );
}

/** Puts a board in a folder of the notes tree, where whoever reaches the folder sees it. */
function MoveBoardDialog({ board, onClose }: { board: Board; onClose: () => void }) {
  const folders = useVault((s) => s.folders);
  const [folderId, setFolderId] = useState(board.folderId ?? "");
  const [error, setError] = useState<string | null>(null);
  const pathOf = (id: string) => folderPath(id, folders).join(" / ");
  const choices = Object.values(folders)
    .filter((f) => mayCreateIn(f.id))
    .sort((a, b) => pathOf(a.id).localeCompare(pathOf(b.id)));
  const save = async () => {
    const err = await updateBoard(board, { place: "tree", folderId: folderId || null });
    if (err) return setError(err);
    onClose();
  };
  return (
    <Modal
      title={board.place === "tree" ? "Move the board" : "Put the board in the notes tree"}
      onClose={onClose}
      footer={
        <>
          <span className="flex-1 text-[13px] text-danger">{error}</span>
          <button type="button" className={ui.quiet} onClick={onClose}>
            Cancel
          </button>
          <button type="button" className={ui.primary} onClick={() => void save()}>
            Move
          </button>
        </>
      }
    >
      <Field label="Folder">
        <select className={ui.textField} value={folderId} onChange={(e) => setFolderId(e.target.value)}>
          {mayCreateIn(null) && <option value="">The root of the notes</option>}
          {choices.map((f) => (
            <option key={f.id} value={f.id}>
              {pathOf(f.id)}
            </option>
          ))}
        </select>
      </Field>
      {board.place !== "tree" && (
        <p className="text-[13px] text-muted">Everyone who sees the folder will see the board, and those who can edit it will change it with you. It leaves your area.</p>
      )}
    </Modal>
  );
}

/** Each epic's progress counts the stories in done columns. */
function EpicBar(props: {
  detail: BoardDetail;
  filter: string | null;
  onFilter: (id: string | null) => void;
  onOpenEpic: (id: string) => void;
  mine: boolean;
  onMine: (on: boolean) => void;
}) {
  const { detail, filter, onFilter, onOpenEpic, mine, onMine } = props;
  const [dialog, setDialog] = useState<"new" | null>(null);
  const editable = useEditable();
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
            title={epic.description ? `${epic.title}\n\n${epic.description}` : epic.title}
            onClick={() => onFilter(filter === epic.id ? null : epic.id)}
            onContextMenu={(e) => {
              e.preventDefault();
              onOpenEpic(epic.id);
            }}
            onDoubleClick={() => onOpenEpic(epic.id)}
            className="group flex h-7 max-w-72 min-w-0 items-center gap-2 rounded-md border border-line px-2.5 text-[13.5px] text-soft transition-colors hover:border-line-strong hover:text-fg aria-pressed:border-line-strong aria-pressed:bg-hover aria-pressed:text-fg"
          >
            <span className={ui.dot} style={{ background: epic.color }} />
            <span className="truncate">{epic.title}</span>
            <span className="shrink-0 font-mono text-[12px] text-muted tabular-nums">
              {done}/{mine.length}
            </span>
            <span className="relative h-0.5 w-8 shrink-0 overflow-hidden rounded-full bg-line-strong">
              <span className="absolute inset-y-0 left-0" style={{ width: mine.length ? `${(done / mine.length) * 100}%` : 0, background: epic.color }} />
            </span>
          </button>
        );
      })}
      {editable && (
        <button type="button" className={cx(ui.quiet, "h-7 py-0 text-muted")} onClick={() => setDialog("new")}>
          <Plus className="size-3.5" /> Epic
        </button>
      )}
      {filter && (
        <>
          <button type="button" className={cx(ui.quiet, "h-7 py-0 text-muted")} onClick={() => onOpenEpic(filter)}>
            <Rows className="size-3.5" /> The epic's page
          </button>
          <button type="button" className={cx(ui.quiet, "h-7 py-0 text-muted")} onClick={() => onFilter(null)}>
            <X className="size-3.5" /> Show every story
          </button>
        </>
      )}
      {detail.board.place === "tree" && (
        <>
          <span className="flex-1" />
          <button type="button" aria-pressed={mine} className={cx(ui.quiet, "h-7 py-0 text-muted aria-pressed:bg-hover aria-pressed:text-fg")} onClick={() => onMine(!mine)}>
            <User className="size-3.5" /> Mine
          </button>
        </>
      )}
      {dialog && <EpicDialog boardId={detail.board.id} used={detail.epics.map((e) => e.color)} onClose={() => setDialog(null)} />}
    </div>
  );
}

/** A new epic. Its page (EpicPanel) changes it afterwards. */
function EpicDialog({ boardId, used, onClose }: { boardId: string; used: string[]; onClose: () => void }) {
  const [title, setTitle] = useState("");
  const [color, setColor] = useState(AREA_COLORS.find((c) => !used.includes(c)) ?? AREA_COLORS[0]);
  const save = () => {
    if (!title.trim()) return;
    void addEpic(boardId, title.trim(), color);
    onClose();
  };
  return (
    <Modal
      title="New epic"
      onClose={onClose}
      footer={
        <>
          <span className="flex-1" />
          <button type="button" className={ui.primary} onClick={save}>
            Add epic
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
      <p className="text-[13px] text-muted">Double-click an epic, or right-click it, to open its page: what it is about, and its stories.</p>
    </Modal>
  );
}

/** filter is the epic new stories go into; shows, which stories are on screen. */
function Columns(props: { detail: BoardDetail; filter: string | null; shows: (s: Story) => boolean; onOpen: (id: string) => void; openId: string | null }) {
  const { detail, filter, shows, onOpen, openId } = props;
  const [addingColumn, setAddingColumn] = useState(false);
  const [drop, setDrop] = useState<{ columnId: string; index: number } | null>(null);
  const editable = useEditable();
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
    const shown = others.filter(shows);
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
        const stories = all.filter(shows);
        const doneColumn = column.category === "done";
        return (
          <section
            key={column.id}
            aria-label={column.name}
            className={cx("flex w-[280px] shrink-0 flex-col rounded-lg border border-line bg-sidebar", drop?.columnId === column.id && "border-line-strong")}
            onDragOver={(e) => {
              if (!editable || !e.dataTransfer.types.includes(DRAG_STORY)) return;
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
                  <StoryCard story={story} detail={detail} done={doneColumn} open={story.id === openId} onOpen={() => onOpen(story.id)} />
                </div>
              ))}
              {drop?.columnId === column.id && drop.index >= stories.length && <DropLine />}
              {editable && (
                <div className="flex items-center gap-2 rounded-md px-2 text-muted">
                  <Plus className="size-3.5 shrink-0" />
                  <QuickAdd placeholder="Add a story" className="text-[14px]" onAdd={(title) => void addStory(detail.board.id, { columnId: column.id, title, epicId: filter })} />
                </div>
              )}
            </div>
          </section>
        );
      })}
      <div className={cx("w-[240px] shrink-0", !editable && "hidden")}>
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
  const editable = useEditable();
  return (
    <div className="group/col flex h-10 shrink-0 items-center gap-2 pr-1.5 pl-3">
      {editable ? (
        <EditableText value={column.name} label="column" className="text-[14px] font-medium text-fg" onSave={(name) => void renameColumn(boardId, column.id, name)} />
      ) : (
        <h2 className="truncate text-[14px] font-medium text-fg">{column.name}</h2>
      )}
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
        className={cx("opacity-0 group-hover/col:opacity-100", !editable && "hidden")}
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

export const KINDS: Record<StoryKind, { label: string; icon: Icon; className: string }> = {
  story: { label: "Story", icon: BookmarkSimple, className: "text-accent" },
  task: { label: "Task", icon: CheckSquareOffset, className: "text-soft" },
  bug: { label: "Bug", icon: Bug, className: "text-danger" },
};

/** The stories a story waits for that are not done yet. */
const waitingFor = (story: Story, detail: BoardDetail) =>
  story.blockedBy.map((id) => detail.stories.find((s) => s.id === id)).filter((s): s is Story => !!s && !isDone(s, detail));

function StoryCard({ story, detail, done, open, onOpen }: { story: Story; detail: BoardDetail; done: boolean; open: boolean; onOpen: () => void }) {
  const now = todayOf();
  const epic = detail.epics.find((e) => e.id === story.epicId);
  const late = !done && story.dueOn !== null && story.dueOn < now;
  const kind = KINDS[story.kind] ?? KINDS.story;
  const labels = story.labelIds.map((id) => detail.labels.find((l) => l.id === id)).filter((l) => !!l);
  const waits = done ? [] : waitingFor(story, detail);
  const editable = useEditable();
  const assignee = story.assigneeId ? detail.people.find((p) => p.id === story.assigneeId) : undefined;
  return (
    <button
      type="button"
      data-story={story.id}
      draggable={editable}
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG_STORY, story.id);
        e.dataTransfer.effectAllowed = "move";
      }}
      onClick={onOpen}
      className={cx(
        // One track no wider than the column, so a long title wraps (even a word with no spaces) instead of pushing out
        "grid w-full grid-cols-[minmax(0,1fr)] gap-2 rounded-md border bg-raised px-3 py-2.5 text-left transition-colors hover:border-line-strong",
        open ? "border-brand" : "border-line",
      )}
    >
      <span className="flex items-start gap-2">
        <kind.icon className={cx("mt-0.5 size-3.5 shrink-0", kind.className)} aria-label={kind.label} />
        <span className={cx("line-clamp-5 min-w-0 flex-1 text-[14px] leading-snug [overflow-wrap:anywhere]", done ? "text-muted line-through decoration-faint" : "text-fg")}>
          {story.title}
        </span>
        {assignee && (
          <span className="shrink-0" title={`For ${assignee.displayName || assignee.username}`} aria-label={`For ${assignee.displayName || assignee.username}`}>
            <Avatar user={assignee} size={20} />
          </span>
        )}
      </span>
      {labels.length > 0 && (
        <span className="flex flex-wrap gap-1">
          {labels.map((l) => (
            <span key={l.id} className="flex max-w-full min-w-0 items-center gap-1 rounded border border-line px-1.5 text-[11.5px] leading-[1.6] text-soft">
              <span className={ui.dot} style={{ background: l.color }} />
              <span className="truncate">{l.name}</span>
            </span>
          ))}
        </span>
      )}
      {waits.length > 0 && (
        <span className="flex items-center gap-1.5 text-[12.5px] text-muted" title={`Waiting for ${waits.map((s) => s.title).join(", ")}`}>
          <HourglassMedium className="size-3 shrink-0" />
          <span className="truncate">Waiting for {waits.map((s) => s.title).join(", ")}</span>
        </span>
      )}
      {
        <span className="flex items-center gap-2.5 text-[12.5px] text-muted">
          <span className="shrink-0 font-mono text-[12px] tabular-nums">{cardKey(detail.board.key, story.number)}</span>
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
      }
    </button>
  );
}

/** The open story: everything about it, saved as you change it. */
function StoryPanel({ story, detail, onClose }: { story: Story; detail: BoardDetail; onClose: () => void }) {
  const [description, setDescription] = useState(story.description);
  const editable = useEditable();
  return (
    <aside className="flex w-[360px] shrink-0 flex-col border-l border-line bg-sidebar" aria-label="Story">
      <div className={cx(ui.bar, "border-b border-line pl-4")}>
        <span className="flex-1 font-mono text-[12.5px] text-muted">{cardKey(detail.board.key, story.number)}</span>
        {editable && (
          <IconButton
            icon={Trash}
            label="Delete story"
            onClick={() => {
              if (!confirm(`Delete “${story.title}”?`)) return;
              onClose();
              void deleteStory(story);
            }}
          />
        )}
        <IconButton icon={X} label="Close" onClick={onClose} />
      </div>
      {/* Someone who may only read the board reads the story. The fieldset scrolls inside a div: as the scrolling flex
          box itself, Chrome squeezed its children, the title down to nothing */}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4">
        <fieldset disabled={!editable} className="flex min-w-0 flex-col gap-4">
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
            <span className="text-muted">Type</span>
            <select className={ui.textField} value={story.kind} onChange={(e) => void updateStory(story, { kind: e.target.value as StoryKind })}>
              {(Object.keys(KINDS) as StoryKind[]).map((k) => (
                <option key={k} value={k}>
                  {KINDS[k].label}
                </option>
              ))}
            </select>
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
            {detail.board.place === "tree" && (
              <>
                <span className="text-muted">For</span>
                <select aria-label="Who it is for" className={ui.textField} value={story.assigneeId ?? ""} onChange={(e) => void updateStory(story, { assigneeId: e.target.value || null })}>
                  <option value="">Nobody</option>
                  {detail.people.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.displayName || p.username}
                    </option>
                  ))}
                </select>
              </>
            )}
            <span className="text-muted">Due</span>
            <div className="flex items-center gap-1">
              <input type="date" className={ui.textField} value={story.dueOn ?? ""} onChange={(e) => void updateStory(story, { dueOn: e.target.value || null })} />
              {story.dueOn && <IconButton icon={X} label="No due date" onClick={() => void updateStory(story, { dueOn: null })} />}
            </div>
          </div>
          <StoryLabels story={story} detail={detail} />
          <StoryWaits story={story} detail={detail} />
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
        </fieldset>
      </div>
    </aside>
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
            className="flex h-6 items-center gap-1.5 rounded border border-line px-2 text-[12.5px] text-muted transition-colors hover:text-fg aria-pressed:border-line-strong aria-pressed:bg-hover aria-pressed:text-fg"
          >
            <span className={ui.dot} style={{ background: l.color }} />
            {l.name}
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

/** What the story waits for, and what waits for it. */
function StoryWaits({ story, detail }: { story: Story; detail: BoardDetail }) {
  const others = detail.stories.filter((s) => s.id !== story.id && !story.blockedBy.includes(s.id));
  const holdsUp = detail.stories.filter((s) => s.blockedBy.includes(story.id));
  const titleOf = (id: string) => detail.stories.find((s) => s.id === id)?.title ?? "…";
  return (
    <div className="grid gap-1.5">
      <span className="text-[13px] text-muted">Waits for</span>
      {story.blockedBy.map((id) => {
        const s = detail.stories.find((x) => x.id === id);
        return (
          <div key={id} className="flex items-center gap-2 text-[14px]">
            <HourglassMedium className="size-3.5 shrink-0 text-muted" />
            <span className={cx("min-w-0 flex-1 truncate", s && isDone(s, detail) ? "text-muted line-through" : "text-soft")}>{titleOf(id)}</span>
            <IconButton icon={X} label={`Stop waiting for “${titleOf(id)}”`} onClick={() => void updateStory(story, { blockedBy: story.blockedBy.filter((b) => b !== id) })} />
          </div>
        );
      })}
      {others.length > 0 && (
        <select
          aria-label="Wait for another story"
          className={ui.select}
          value=""
          onChange={(e) => e.target.value && void updateStory(story, { blockedBy: [...story.blockedBy, e.target.value] })}
        >
          <option value="">Wait for a story…</option>
          {others.map((s) => (
            <option key={s.id} value={s.id}>
              {s.title}
            </option>
          ))}
        </select>
      )}
      {holdsUp.length > 0 && <p className="text-[13px] text-muted">Holds up: {holdsUp.map((s) => s.title).join(", ")}</p>}
    </div>
  );
}

/** An epic's page: what the whole piece of work is about, how far along it is, and its stories, which can be added
 * to from here. */
function EpicPanel({ epic, detail, onOpenStory, onClose }: { epic: Epic; detail: BoardDetail; onOpenStory: (id: string) => void; onClose: () => void }) {
  const boardId = detail.board.id;
  const [description, setDescription] = useState(epic.description);
  const stories = detail.stories.filter((s) => s.epicId === epic.id).sort((a, b) => a.position - b.position);
  const done = stories.filter((s) => isDone(s, detail)).length;
  const first = detail.columns.find((c) => c.category === "todo") ?? detail.columns[0];
  const columnOf = (s: Story) => detail.columns.find((c) => c.id === s.columnId);
  const editable = useEditable();
  return (
    <aside className="flex w-[400px] shrink-0 flex-col border-l border-line bg-sidebar" aria-label="Epic">
      <div className={cx(ui.bar, "border-b border-line pl-4")}>
        <span className={ui.dot} style={{ background: epic.color }} />
        <span className="flex-1 font-mono text-[12.5px] text-muted">{cardKey(detail.board.key, epic.number)} · Epic</span>
        {editable && (
          <IconButton
            icon={Trash}
            label="Delete epic"
            onClick={() => {
              if (!confirm(`Delete the epic “${epic.title}”? Its stories stay, outside any epic.`)) return;
              onClose();
              void deleteEpic(boardId, epic.id);
            }}
          />
        )}
        <IconButton icon={X} label="Close" onClick={onClose} />
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
        {editable ? (
          <>
            <EditableText value={epic.title} label="the epic" className="font-serif text-[1.45rem] leading-tight font-medium text-fg" onSave={(title) => void updateEpic(boardId, epic.id, { title })} />
            <ColorPicker colors={AREA_COLORS} value={epic.color} onChange={(color) => void updateEpic(boardId, epic.id, { color })} />
          </>
        ) : (
          <h2 className="font-serif text-[1.45rem] leading-tight font-medium text-fg">{epic.title}</h2>
        )}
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
        <label className={ui.label}>
          What it is about
          <textarea
            className={cx(ui.textarea, "min-h-40")}
            value={description}
            placeholder="The goal, what is in and out, how it will be known to be done…"
            readOnly={!editable}
            onChange={(e) => setDescription(e.target.value)}
            onBlur={() => description !== epic.description && void updateEpic(boardId, epic.id, { description })}
          />
        </label>
        <div className="grid gap-1" aria-label="Its stories" role="list">
          <span className="text-[13px] text-muted">Stories</span>
          {stories.map((s) => {
            const kind = KINDS[s.kind] ?? KINDS.story;
            const finished = isDone(s, detail);
            return (
              <button key={s.id} type="button" role="listitem" onClick={() => onOpenStory(s.id)} className="flex items-center gap-2 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-hover">
                <kind.icon className={cx("size-3.5 shrink-0", kind.className)} aria-label={kind.label} />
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
      </div>
    </aside>
  );
}
