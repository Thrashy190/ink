import {
  CalendarBlank,
  CheckSquare,
  Command,
  FileText,
  FlowArrow,
  Graph,
  MagnifyingGlass,
  NotePencil,
  Plus,
  PushPinSlash,
  SidebarSimple,
  SquaresFour,
  type Icon,
} from "@phosphor-icons/react";
import { type ReactNode, useMemo, useRef, useState } from "react";
import { today as todayOf } from "../lib/dates";
import { folderPath } from "../lib/folders";
import { useKeys } from "../lib/shortcuts";
import { doneOn, onDay } from "../lib/tasks";
import { cx, ui } from "../lib/ui";
import { createBoard, useAreas, useBoards, useTasks } from "../stores/planner";
import { useMe } from "../stores/me";
import { togglePin, usePins } from "../stores/pins";
import { usePresence } from "../stores/presence";
import { currentFolderId, mayCreateIn, useVault } from "../stores/vault";
import { AccountButton } from "./Account";
import { FileTree } from "./FileTree";
import { NotificationsButton } from "./Notifications";
import { VaultMenu } from "./VaultMenu";
import { SearchPanel } from "./SearchPanel";
import { QuickAdd } from "./forms";
import { IconButton, Kbd, SectionHead, useFolded } from "./ui";

/** The left side: the places of the app on top, then the notes (or search), and whether everything is saved. */
export function Sidebar() {
  const open = useVault((s) => s.sidebarOpen);
  const width = useVault((s) => s.sidebarWidth);
  const tab = useVault((s) => s.sidebarTab);
  const view = useVault((s) => s.view);
  // Guests may make notes in folders shared with them to edit: createNote says so when the chosen one is not
  const canWrite = useVault((s) => s.canWrite || !!s.guest);
  const newNoteKeys = useKeys("newNote");
  const sidebarKeys = useKeys("sidebar");
  const searchKeys = useKeys("search");
  const switcherKeys = useKeys("switcher");
  const todayKeys = useKeys("today");
  const calendarKeys = useKeys("calendar");
  const graphKeys = useKeys("graph");
  if (!open) return null;
  const s = useVault.getState();

  return (
    <aside style={{ width }} className="relative flex shrink-0 flex-col border-r border-line bg-sidebar" aria-label="Sidebar">
      <div className={ui.bar}>
        <VaultMenu />
        <NotificationsButton />
        {canWrite && <IconButton icon={NotePencil} label={`New note (${newNoteKeys})`} onClick={() => void s.createNote({ folderId: currentFolderId() })} />}
        <IconButton icon={SidebarSimple} label={`Hide sidebar (${sidebarKeys})`} onClick={() => s.setSidebarOpen(false)} />
      </div>

      <nav className="flex flex-col gap-px px-2 pt-1 pb-3" aria-label="Places">
        <Place icon={MagnifyingGlass} label="Search" hint={searchKeys} on={tab === "search"} onClick={() => s.showSidebarTab("search")} />
        <Place icon={Command} label="Quick open" hint={switcherKeys} onClick={() => s.setSwitcherOpen(true)} />
        <div className="my-1.5" />
        <Place icon={CheckSquare} label="Today" hint={todayKeys} on={view === "today"} onClick={() => s.go("today")} count={<TodayCount />} />
        <Place icon={CalendarBlank} label="Calendar" hint={calendarKeys} on={view === "calendar"} onClick={() => s.go("calendar")} />
        <Place icon={Graph} label="Graph" hint={graphKeys} on={view === "graph"} onClick={() => s.setView(view === "graph" ? "editor" : "graph")} />
      </nav>

      <Sections />

      {tab === "files" ? <FileTree /> : <SearchPanel />}
      <SaveStatus />
      <AccountButton />
      <ResizeHandle />
    </aside>
  );
}

function Place({ icon: Glyph, label, hint, on, onClick, count }: { icon: Icon; label: string; hint: string; on?: boolean; onClick: () => void; count?: ReactNode }) {
  return (
    <button type="button" className={ui.row} data-on={on || undefined} aria-pressed={on} onClick={onClick}>
      <Glyph className={cx("size-4 shrink-0", on ? "text-accent" : "text-muted group-hover:text-soft")} />
      <span className="flex-1 truncate">{label}</span>
      <span className="group-hover:hidden">{count}</span>
      <span className="hidden group-hover:inline">
        <Kbd>{hint}</Kbd>
      </span>
    </button>
  );
}

/** How many of today's tasks are still to do, carried-over ones included. */
function TodayCount() {
  const day = todayOf();
  const tasks = useTasks(day, day).data;
  const left = useMemo(() => (tasks ?? []).filter((t) => onDay(t, day, day) && !doneOn(t, day)).length, [tasks, day]);
  return left > 0 ? <span className="font-mono text-[12.5px] text-muted tabular-nums">{left}</span> : null;
}

/** The sections above the notes, in the order the person chose, but those they hid. */
function Sections() {
  const order = useMe((s) => s.settings.sidebar);
  const hidden = useMe((s) => s.settings.sidebarHidden);
  const all: Record<string, ReactNode> = { pinned: <Pinned key="pinned" />, boards: <Boards key="boards" />, diagrams: <Diagrams key="diagrams" /> };
  const gone = new Set(hidden.split(","));
  return <>{order.split(",").filter((s) => all[s] && !gone.has(s)).map((s) => all[s])}</>;
}

/** What the person pinned in this vault: notes, boards, calendars and diagrams, in their order. Pinning is done from
 * the tree; something deleted or no longer reached does not show. */
function Pinned() {
  const pins = usePins().data ?? [];
  const notes = useVault((s) => s.notes);
  const boardPages = useVault((s) => s.boardPages);
  const calendars = useVault((s) => s.calendars);
  const diagrams = useVault((s) => s.diagrams);
  const own = useBoards().data ?? [];
  const folded = useFolded("pinned");
  const s = useVault.getState();
  const rows = pins.flatMap((p) => {
    const name =
      p.kind === "note"
        ? notes[p.id]?.title
        : p.kind === "board"
          ? (boardPages[p.id] ?? own.find((b) => b.id === p.id))?.name
          : p.kind === "calendar"
            ? calendars[p.id]?.name
            : diagrams[p.id]?.name;
    return name === undefined ? [] : [{ ...p, name }];
  });
  if (rows.length === 0) return null;
  const glyph = { note: FileText, board: SquaresFour, calendar: CalendarBlank, diagram: FlowArrow };
  const open = (p: (typeof rows)[number]) =>
    p.kind === "note" ? s.openNote(p.id) : p.kind === "board" ? s.openBoard(p.id) : p.kind === "calendar" ? s.openCalendar(p.id) : s.openDiagram(p.id);
  return (
    <section className="pb-3" aria-label="Pinned">
      <SectionHead section="pinned" title="Pinned" />
      <div className={cx("flex max-h-56 flex-col gap-px overflow-y-auto px-2", folded && "hidden")}>
        {rows.map((p) => {
          const Glyph = glyph[p.kind];
          return (
            <div key={`${p.kind}:${p.id}`} className="group/pin relative">
              <button type="button" className={cx(ui.row, "pr-8")} onClick={() => open(p)}>
                <Glyph className="size-4 shrink-0 text-muted" />
                <span className="flex-1 truncate">{p.name}</span>
              </button>
              <IconButton
                icon={PushPinSlash}
                label={`Unpin ${p.name}`}
                onClick={() => togglePin({ kind: p.kind, id: p.id })}
                className="absolute top-0 right-0 opacity-0 group-hover/pin:opacity-100 focus-visible:opacity-100"
              />
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** Every board the person reaches: their own, and those in the notes tree, which say where they are. */
function Boards() {
  const boards = useBoards().data ?? [];
  const folders = useVault((s) => s.folders);
  const areas = useAreas().data ?? [];
  const view = useVault((s) => s.view);
  const activeBoardId = useVault((s) => s.activeBoardId);
  const [adding, setAdding] = useState(false);
  const folded = useFolded("boards");
  const s = useVault.getState();
  return (
    <section className="pb-3" aria-label="Boards">
      <SectionHead section="boards" title="Boards">
        <IconButton
          icon={Plus}
          label="New board"
          onClick={() => {
            if (folded) s.toggleSection("boards");
            setAdding(true);
          }}
        />
      </SectionHead>
      <div className={cx("flex max-h-44 flex-col gap-px overflow-y-auto px-2", folded && "hidden")}>
        {boards.map((b) => {
          const area = areas.find((a) => a.id === b.areaId);
          const on = view === "board" && activeBoardId === b.id;
          const where = b.place === "tree" ? (b.folderId ? folderPath(b.folderId, folders).at(-1) : "Notes") : undefined;
          return (
            <button key={b.id} type="button" className={ui.row} data-on={on || undefined} onClick={() => s.openBoard(b.id)} title={where ? `In ${where}` : undefined}>
              <SquaresFour className={cx("size-4 shrink-0", on ? "text-accent" : "text-muted")} />
              <span className="flex-1 truncate">{b.name}</span>
              {area && <span className={ui.dot} style={{ background: area.color }} title={area.name} />}
              {where && <span className="max-w-24 shrink-0 truncate text-[12.5px] text-muted">{where}</span>}
            </button>
          );
        })}
        {adding ? (
          <div className="flex items-center gap-2 px-2">
            <SquaresFour className="size-4 shrink-0 text-muted" />
            <QuickAdd
              autoFocus
              placeholder="Board name"
              className="h-7 text-[14px]"
              onAdd={(name) => {
                setAdding(false);
                void createBoard(name, null);
              }}
              onCancel={() => setAdding(false)}
            />
          </div>
        ) : (
          boards.length === 0 && (
            <button type="button" className={cx(ui.row, "text-muted")} onClick={() => setAdding(true)}>
              <Plus className="size-4 shrink-0" />
              New board
            </button>
          )
        )}
      </div>
    </section>
  );
}

/** Every diagram of the vault, each a page of the tree, with the folder it is in; new ones go to the folder chosen in
 * the tree. */
function Diagrams() {
  const diagrams = useVault((s) => s.diagrams);
  const folders = useVault((s) => s.folders);
  const view = useVault((s) => s.view);
  const active = useVault((s) => s.activeDiagramId);
  const folded = useFolded("diagrams");
  const canAdd = useVault((s) => !!s.guest || s.canWrite);
  const s = useVault.getState();
  const list = Object.values(diagrams).sort((a, b) => a.name.localeCompare(b.name));
  const make = () => {
    if (folded) s.toggleSection("diagrams");
    const folderId = currentFolderId();
    if (!mayCreateIn(folderId)) return s.toast("You can't add a diagram there");
    void s.createDiagram("New diagram", folderId);
  };
  return (
    <section className="pb-3" aria-label="Diagrams">
      <SectionHead section="diagrams" title="Diagrams">
        {canAdd && <IconButton icon={Plus} label="New diagram" onClick={make} />}
      </SectionHead>
      <div className={cx("flex max-h-44 flex-col gap-px overflow-y-auto px-2", folded && "hidden")}>
        {list.map((d) => {
          const on = view === "diagram" && active === d.id;
          const where = d.folderId ? folderPath(d.folderId, folders).at(-1) : undefined;
          return (
            <button key={d.id} type="button" className={ui.row} data-on={on || undefined} onClick={() => s.openDiagram(d.id)} title={where ? `In ${where}` : undefined}>
              <FlowArrow className={cx("size-4 shrink-0", on ? "text-accent" : "text-muted")} />
              <span className="flex-1 truncate">{d.name}</span>
              {where && <span className="max-w-24 shrink-0 truncate text-[12.5px] text-muted">{where}</span>}
            </button>
          );
        })}
        {list.length === 0 && canAdd && (
          <button type="button" className={cx(ui.row, "text-muted")} onClick={make}>
            <Plus className="size-4 shrink-0" />
            New diagram
          </button>
        )}
      </div>
    </section>
  );
}

function SaveStatus() {
  const state = useVault((s) => s.saveState);
  const connected = usePresence((s) => s.connected);
  const { label, dot } =
    state === "error"
      ? { label: "Offline: changes wait here", dot: "bg-danger" }
      : state === "saving"
        ? { label: "Saving…", dot: "bg-accent animate-pulse" }
        : state === "pending"
          ? { label: "Unsaved changes", dot: "bg-muted" }
          : !connected
            ? { label: "Connecting…", dot: "bg-muted animate-pulse" }
            : { label: "All changes saved", dot: "bg-faint" };
  return (
    <div className="flex h-9 shrink-0 items-center gap-2 border-t border-line px-4 text-[13px] text-muted" role="status">
      <span className={cx("size-1.5 rounded-full", dot)} />
      {label}
    </div>
  );
}

function ResizeHandle() {
  const start = useRef<{ x: number; width: number } | null>(null);
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize sidebar"
      className="absolute inset-y-0 -right-[3px] z-10 w-[5px] cursor-col-resize transition-colors hover:bg-line-strong active:bg-brand"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { x: e.clientX, width: useVault.getState().sidebarWidth };
      }}
      onPointerMove={(e) => {
        if (start.current) useVault.getState().setSidebarWidth(start.current.width + e.clientX - start.current.x);
      }}
      onPointerUp={() => (start.current = null)}
      onDoubleClick={() => useVault.getState().setSidebarWidth(270)}
    />
  );
}
