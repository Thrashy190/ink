import {
  ArrowsInLineVertical,
  ArrowSquareOut,
  CalendarBlank,
  CaretRight,
  Eye,
  EyeSlash,
  FilePdf,
  FilePlus,
  FileText,
  FlowArrow,
  Folder as FolderIcon,
  FolderOpen,
  FolderPlus,
  Image as ImageIcon,
  Kanban,
  PencilSimple,
  PushPin,
  PushPinSlash,
  Share as ShareIcon,
  SquaresFour,
  Trash,
  UsersThree,
} from "@phosphor-icons/react";
import { type DragEvent, type MouseEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isImage } from "../lib/attachments";
import type { Attachment, Board, Calendar, Diagram, Folder, Note, Pin } from "../lib/types";
import { createBoard, deleteBoard, updateBoard } from "../stores/planner";
import { currentFolderId, mayChange, mayChangePage, mayCreateIn, mayEditNote, useVault } from "../stores/vault";
import { ShareDialog } from "./ShareDialog";
import { ContextMenu, type MenuItem, type MenuState } from "./ContextMenu";
import { cx, ui } from "../lib/ui";
import { IconButton, SectionHead, useFolded } from "./ui";
import { queryClient } from "../lib/query";
import { isPinned, togglePin } from "../stores/pins";

type Row =
  | { kind: "folder"; id: string; name: string; depth: number; open: boolean; parentId: string | null }
  | { kind: "note"; id: string; name: string; depth: number; parentId: string | null }
  | { kind: "board" | "calendar" | "diagram"; id: string; name: string; depth: number; parentId: string | null; color?: string }
  | { kind: "file"; id: string; name: string; depth: number; parentId: string | null; image: boolean };

/** What the tree holds besides folders, notes and attachments. */
interface Pages {
  boards: Board[];
  calendars: Calendar[];
  diagrams: Diagram[];
}

const DRAG_TYPE = "application/x-ink-item";
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** The rows of the tree: in each folder, its folders, then its notes, boards, calendars and diagrams, then its
 * attachments (when shown). */
function buildRows(notes: Record<string, Note>, folders: Record<string, Folder>, pages: Pages, attachments: Attachment[], expanded: Record<string, boolean>): Row[] {
  const childFolders = new Map<string | null, Folder[]>();
  const childNotes = new Map<string | null, Note[]>();
  const childFiles = new Map<string | null, Attachment[]>();
  const childPages = new Map<string | null, Row[]>();
  for (const a of attachments) {
    const key = a.folderId && folders[a.folderId] ? a.folderId : null;
    childFiles.set(key, [...(childFiles.get(key) ?? []), a]);
  }
  const addPage = (kind: "board" | "calendar" | "diagram", p: { id: string; name: string; folderId: string | null; color?: string }) => {
    const key = p.folderId && folders[p.folderId] ? p.folderId : null;
    childPages.set(key, [...(childPages.get(key) ?? []), { kind, id: p.id, name: p.name, depth: 0, parentId: key, color: p.color }]);
  };
  pages.boards.forEach((b) => addPage("board", b));
  pages.calendars.forEach((c) => addPage("calendar", c));
  pages.diagrams.forEach((d) => addPage("diagram", d));
  for (const f of Object.values(folders)) {
    const key = f.parentId && folders[f.parentId] ? f.parentId : null;
    childFolders.set(key, [...(childFolders.get(key) ?? []), f]);
  }
  for (const n of Object.values(notes)) {
    const key = n.folderId && folders[n.folderId] ? n.folderId : null;
    childNotes.set(key, [...(childNotes.get(key) ?? []), n]);
  }
  const rows: Row[] = [];
  const walk = (parentId: string | null, depth: number) => {
    for (const f of (childFolders.get(parentId) ?? []).sort((a, b) => collator.compare(a.name, b.name))) {
      const open = !!expanded[f.id];
      rows.push({ kind: "folder", id: f.id, name: f.name, depth, open, parentId });
      if (open) walk(f.id, depth + 1);
    }
    for (const n of (childNotes.get(parentId) ?? []).sort((a, b) => collator.compare(a.title, b.title))) {
      rows.push({ kind: "note", id: n.id, name: n.title, depth, parentId });
    }
    for (const p of (childPages.get(parentId) ?? []).sort((a, b) => collator.compare(a.name, b.name))) {
      rows.push({ ...p, depth });
    }
    for (const a of (childFiles.get(parentId) ?? []).sort((x, y) => collator.compare(x.name, y.name))) {
      rows.push({ kind: "file", id: a.id, name: a.name, depth, parentId, image: isImage(a) });
    }
  };
  walk(null, 0);
  return rows;
}

export function FileTree() {
  const structureVersion = useVault((s) => s.structureVersion);
  const expanded = useVault((s) => s.expanded);
  // The open note, board or calendar is marked only while it is on screen
  const activeId = useVault((s) =>
    s.view === "editor" ? s.activeNoteId : s.view === "board" ? s.activeBoardId : s.view === "calendar" ? s.activeCalendarId : s.view === "diagram" ? s.activeDiagramId : null,
  );
  const selected = useVault((s) => s.treeSelection);
  const folded = useFolded("notes");
  // What is made from the section's title shows in it
  const unfold = () => folded && useVault.getState().toggleSection("notes");
  // Changes to what someone may do (a role, a share) mount the tree again: reading them once per render is enough
  const access = useVault((s) => s.guest ?? s.canWrite);
  const owner = useVault((s) => s.role === "owner");
  const shared = useVault((s) => s.shared);
  const [sharing, setSharing] = useState<Row | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null); // folder id, or "root"
  const closeMenu = useCallback(() => setMenu(null), []);

  // Typing changes note content, not the tree: only rebuild when the structure changes.
  const showFiles = useVault((s) => s.showAttachments);
  const rows = useMemo(() => {
    const { notes, folders, attachments, boardPages, calendars, diagrams } = useVault.getState();
    return buildRows(
      notes,
      folders,
      { boards: Object.values(boardPages), calendars: Object.values(calendars), diagrams: Object.values(diagrams) },
      showFiles ? Object.values(attachments) : [],
      expanded,
    );
  }, [structureVersion, expanded, showFiles]);

  const s = useVault.getState();
  const setSelected = s.select;

  const newNote = (folderId: string | null) => void s.createNote({ folderId });
  const newFolder = async (parentId: string | null) => {
    const folder = await s.createFolder("New folder", parentId);
    if (folder) {
      setSelected({ kind: "folder", id: folder.id });
      setRenaming(folder.id);
    }
  };
  const newPage = async (kind: "board" | "calendar" | "diagram", folderId: string | null) => {
    const page =
      kind === "board"
        ? await createBoard(uniqueName("New board", Object.values(s.boardPages)), null, { folderId })
        : kind === "calendar"
          ? await s.createCalendar("New calendar", folderId)
          : await s.createDiagram("New diagram", folderId);
    if (!page) return;
    if (folderId) s.toggleFolder(folderId, true);
    if (kind === "calendar") s.openCalendar(page.id);
    setSelected({ kind, id: page.id });
    setRenaming(page.id);
  };
  const fileFolder = (id: string) => s.attachments[id]?.folderId ?? null;
  const canRename = (row: Row) =>
    row.kind === "note" ? mayEditNote(row.id) : row.kind === "file" ? mayCreateIn(fileFolder(row.id)) : row.kind === "folder" ? mayChange("folder", row.id) : mayChangePage(row.kind, row.id);
  const canChange = (row: Row) =>
    row.kind === "file"
      ? mayCreateIn(fileFolder(row.id))
      : row.kind === "board" || row.kind === "calendar" || row.kind === "diagram"
        ? mayChangePage(row.kind, row.id)
        : mayChange(row.kind, row.id);
  const rename = (row: Row, value: string): Promise<string | null> => {
    if (row.kind === "folder") return s.renameFolder(row.id, value);
    if (row.kind === "file") return s.renameAttachment(row.id, value);
    if (row.kind === "calendar") return s.updateCalendar(row.id, { name: value.trim() });
    if (row.kind === "diagram") return s.updateDiagram(row.id, { name: value.trim() });
    if (row.kind === "board") return s.boardPages[row.id] ? updateBoard(s.boardPages[row.id], { name: value.trim() }) : Promise.resolve(null);
    return s.renameNote(row.id, value);
  };
  const movePage = (kind: "board" | "calendar" | "diagram", id: string, folderId: string | null) => {
    if (kind === "calendar") return void s.updateCalendar(id, { folderId }).then((err) => err && s.toast(err));
    if (kind === "diagram") return void s.updateDiagram(id, { folderId }).then((err) => err && s.toast(err));
    const board = s.boardPages[id];
    if (board) void updateBoard(board, { folderId }).then((err) => err && s.toast(err));
  };
  const remove = (row: Row) => {
    if (!canChange(row)) return;
    if (row.kind === "board") {
      if (confirm(`Delete the board “${row.name}” with its stories? This can't be undone.`)) void deleteBoard({ id: row.id });
    } else if (row.kind === "calendar") {
      if (confirm(`Delete the calendar “${row.name}” with its events? This can't be undone.`)) void s.deleteCalendar(row.id);
    } else if (row.kind === "diagram") {
      if (confirm(`Delete the diagram “${row.name}”? This can't be undone.`)) void s.deleteDiagram(row.id);
    } else if (row.kind === "file") {
      if (confirm(`Delete “${row.name}”? Notes that show it will show its name instead. This can't be undone.`)) void s.deleteAttachment(row.id);
    } else if (row.kind === "note") {
      if (confirm(`Delete “${row.name}”? This can't be undone.`)) void s.deleteNote(row.id);
    } else if (confirm(`Delete the folder “${row.name}” and the notes and attachments in it? Its boards, calendars and diagrams move to the root. This can't be undone.`)) {
      void s.deleteFolder(row.id);
    }
  };

  const openMenu = (e: MouseEvent, row: Row | null) => {
    e.preventDefault();
    e.stopPropagation();
    if (row) setSelected({ kind: row.kind, id: row.id });
    // Only what the person may do: nothing at all for a reader
    const items: MenuItem[] = [];
    const add = (...more: MenuItem[]) => items.push(...more);
    const where = row ? (row.kind === "folder" ? row.id : null) : null;
    if ((!row || row.kind === "folder") && mayCreateIn(where)) {
      add(
        { label: row ? "New note here" : "New note", icon: FilePlus, onSelect: () => newNote(where) },
        { label: row ? "New folder here" : "New folder", icon: FolderPlus, onSelect: () => void newFolder(where) },
        { label: row ? "New board here" : "New board", icon: SquaresFour, onSelect: () => void newPage("board", where) },
        { label: row ? "New calendar here" : "New calendar", icon: CalendarBlank, onSelect: () => void newPage("calendar", where) },
        { label: row ? "New diagram here" : "New diagram", icon: FlowArrow, onSelect: () => void newPage("diagram", where) },
      );
    }
    if (row?.kind === "file") add({ label: "Open", icon: ArrowSquareOut, onSelect: () => s.openAttachment(row.id) });
    if (row?.kind === "folder") {
      if (items.length) add("separator");
      add({ label: "Open as a project", icon: Kanban, onSelect: () => s.openProject(row.id) });
    }
    if (row && row.kind !== "folder" && row.kind !== "file") {
      const pin = { kind: row.kind, id: row.id };
      const pinned = isPinned(queryClient.getQueryData<Pin[]>(["pins"]), pin);
      add({ label: pinned ? "Unpin from the sidebar" : "Pin to the sidebar", icon: pinned ? PushPinSlash : PushPin, onSelect: () => togglePin(pin) });
    }
    if (row) {
      const more: MenuItem[] = [];
      if (owner && (row.kind === "folder" || row.kind === "note")) more.push({ label: "Share…", icon: ShareIcon, onSelect: () => setSharing(row) });
      if (canRename(row)) more.push({ label: "Rename", icon: PencilSimple, onSelect: () => setRenaming(row.id) });
      if (canChange(row)) more.push({ label: "Delete", icon: Trash, danger: true, onSelect: () => remove(row) });
      if (items.length && more.length) add("separator");
      add(...more);
    }
    if (items.length) setMenu({ x: e.clientX, y: e.clientY, items });
  };

  const onDragStart = (e: DragEvent, row: Row) => {
    if (canChange(row)) e.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ kind: row.kind, id: row.id }));
    // Dropping a note into the editor inserts a link to it; an attachment or a page, an embed
    if (row.kind === "note") e.dataTransfer.setData("text/plain", `[[${row.name}]]`);
    if (row.kind === "file" || row.kind === "board" || row.kind === "calendar" || row.kind === "diagram") e.dataTransfer.setData("text/plain", `![[${row.name}]]`);
    e.dataTransfer.effectAllowed = "copyMove";
  };
  const onDragOver = (e: DragEvent, folderId: string | null) => {
    const files = e.dataTransfer.types.includes("Files");
    if ((!e.dataTransfer.types.includes(DRAG_TYPE) && !files) || !mayCreateIn(folderId)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = files ? "copy" : "move";
    setDropTarget(folderId ?? "root");
  };
  const onDrop = (e: DragEvent, folderId: string | null) => {
    const raw = e.dataTransfer.getData(DRAG_TYPE);
    setDropTarget(null);
    // Files from the computer: uploaded into the folder they fall on
    if (!raw && e.dataTransfer.files.length) {
      e.preventDefault();
      e.stopPropagation();
      void s.uploadInto([...e.dataTransfer.files], folderId);
      return;
    }
    if (!raw) return;
    e.preventDefault();
    e.stopPropagation();
    const item = JSON.parse(raw) as { kind: Row["kind"]; id: string };
    if (item.kind === "note") void s.moveNote(item.id, folderId);
    else if (item.kind === "file") void s.moveAttachment(item.id, folderId);
    else if (item.kind === "board" || item.kind === "calendar" || item.kind === "diagram") movePage(item.kind, item.id, folderId);
    else if (item.id !== folderId) void s.moveFolder(item.id, folderId);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <SectionHead section="notes" title="Notes">
        <>
          {access !== false && (
            <>
              <IconButton icon={FilePlus} label="New note" onClick={() => (unfold(), newNote(currentFolderId()))} />
              <IconButton icon={FolderPlus} label="New folder" onClick={() => (unfold(), void newFolder(currentFolderId()))} />
            </>
          )}
          <IconButton
            icon={showFiles ? EyeSlash : Eye}
            label={showFiles ? "Hide attachments" : "Show attachments"}
            onClick={() => s.setShowAttachments(!showFiles)}
          />
          <IconButton icon={ArrowsInLineVertical} label="Collapse all" onClick={() => s.collapseAll()} />
        </>
      </SectionHead>

      <div
        className={cx("min-h-0 flex-1 overflow-y-auto px-2 pt-0.5 pb-3", dropTarget === "root" && "bg-accent-soft/40", folded && "hidden")}
        role="tree"
        aria-label="Notes and folders"
        onContextMenu={(e) => openMenu(e, null)}
        onClick={(e) => e.target === e.currentTarget && setSelected(null)}
        onDragOver={(e) => onDragOver(e, null)}
        onDragLeave={(e) => e.currentTarget === e.target && setDropTarget(null)}
        onDrop={(e) => onDrop(e, null)}
      >
        {rows.map((row) => {
          const folderOfRow = row.kind === "folder" ? row.id : row.parentId;
          const isActive = row.kind !== "folder" && row.kind !== "file" && row.id === activeId;
          const isSelected = selected?.id === row.id;
          const isDrop = row.kind === "folder" && dropTarget === row.id;
          return (
            <div
              key={row.id}
              role="treeitem"
              aria-selected={isActive}
              aria-expanded={row.kind === "folder" ? row.open : undefined}
              draggable={renaming !== row.id}
              onDragStart={(e) => onDragStart(e, row)}
              onDragEnd={() => setDropTarget(null)}
              onDragOver={(e) => onDragOver(e, folderOfRow)}
              onDrop={(e) => onDrop(e, folderOfRow)}
              onContextMenu={(e) => openMenu(e, row)}
              onClick={() => {
                setSelected({ kind: row.kind, id: row.id });
                if (row.kind === "folder") s.toggleFolder(row.id);
                else if (row.kind === "file") s.openAttachment(row.id);
                else if (row.kind === "board") s.openBoard(row.id);
                else if (row.kind === "calendar") s.openCalendar(row.id);
                else if (row.kind === "diagram") s.openDiagram(row.id);
                else s.openNote(row.id);
              }}
              onDoubleClick={() => canRename(row) && setRenaming(row.id)}
              onKeyDown={(e) => {
                if (e.key === "F2" && canRename(row)) setRenaming(row.id);
                if (e.key === "Delete") remove(row);
              }}
              tabIndex={0}
              style={{ paddingLeft: 8 + row.depth * 14 }}
              data-on={isActive || undefined}
              className={cx(ui.row, "gap-1.5", isDrop && "bg-accent-soft text-fg", isSelected && !isActive && "bg-hover text-fg")}
            >
              {Array.from({ length: row.depth }, (_, i) => (
                <span key={i} className="absolute inset-y-0 w-px bg-line" style={{ left: 15 + i * 14 }} />
              ))}
              {row.kind === "folder" ? (
                <>
                  <CaretRight weight="bold" className={cx("size-3 shrink-0 text-faint transition-transform", row.open && "rotate-90")} />
                  {row.open ? (
                    <FolderOpen className="size-4 shrink-0 text-muted" />
                  ) : (
                    <FolderIcon className="size-4 shrink-0 text-muted" />
                  )}
                </>
              ) : row.kind === "board" ? (
                <SquaresFour className={cx("ml-[18px] size-4 shrink-0", isActive ? "text-accent" : "text-faint")} />
              ) : row.kind === "calendar" ? (
                <CalendarBlank className="ml-[18px] size-4 shrink-0" style={{ color: row.color }} />
              ) : row.kind === "diagram" ? (
                <FlowArrow className={cx("ml-[18px] size-4 shrink-0", isActive ? "text-accent" : "text-faint")} />
              ) : row.kind === "file" ? (
                row.image ? (
                  <ImageIcon className="ml-[18px] size-4 shrink-0 text-faint" />
                ) : (
                  <FilePdf className="ml-[18px] size-4 shrink-0 text-faint" />
                )
              ) : (
                <FileText className={cx("ml-[18px] size-4 shrink-0", isActive ? "text-accent" : "text-faint")} />
              )}
              {renaming === row.id ? (
                <RenameInput
                  initial={row.kind === "file" ? row.name.replace(/\.[^.]+$/, "") : row.name}
                  onSubmit={(value) => rename(row, value)}
                  onDone={() => setRenaming(null)}
                />
              ) : (
                <span className="truncate">{row.name}</span>
              )}
              {shared[row.id] && <UsersThree aria-label="Shared" className="ml-auto size-3.5 shrink-0 text-muted" />}
            </div>
          );
        })}
        {rows.length === 0 && (
          <div className="px-2 py-6 text-[14px] text-muted">
            No notes yet.
            {mayCreateIn(null) && (
              <button className="mt-1 block text-accent hover:underline" onClick={() => newNote(null)}>
                Create your first note
              </button>
            )}
          </div>
        )}
      </div>
      {menu && <ContextMenu menu={menu} onClose={closeMenu} />}
      {sharing && (sharing.kind === "folder" || sharing.kind === "note") && <ShareDialog item={{ kind: sharing.kind, id: sharing.id, name: sharing.name }} onClose={() => setSharing(null)} />}
    </div>
  );
}

/** name, or name 2, 3… when a page of the tree is already called that. */
function uniqueName(name: string, pages: { name: string }[]): string {
  const taken = new Set(pages.map((p) => p.name.toLowerCase()));
  let unique = name;
  for (let i = 2; taken.has(unique.toLowerCase()); i++) unique = `${name} ${i}`;
  return unique;
}

function RenameInput({ initial, onSubmit, onDone }: { initial: string; onSubmit: (value: string) => Promise<string | null>; onDone: () => void }) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  const finished = useRef(false);

  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);

  const submit = async (keepOpenOnError: boolean) => {
    if (finished.current) return;
    const err = await onSubmit(value);
    if (err && keepOpenOnError) {
      setError(err);
      return;
    }
    if (err) useVault.getState().toast(err);
    finished.current = true;
    onDone();
  };

  return (
    <div className="relative min-w-0 flex-1" onClick={(e) => e.stopPropagation()}>
      <input
        ref={ref}
        value={value}
        aria-label="New name"
        aria-invalid={!!error}
        onChange={(e) => {
          setValue(e.target.value);
          setError(null);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") void submit(true);
          if (e.key === "Escape") {
            finished.current = true;
            onDone();
          }
        }}
        onBlur={() => void submit(false)}
        className={cx("h-6 w-full rounded border bg-bg px-1.5 text-[14px] text-fg outline-none", error ? "border-danger" : "border-brand")}
      />
      {error && <div className={cx(ui.popover, "absolute top-full left-0 z-10 mt-1 px-2 py-1 text-[12.5px] text-danger")}>{error}</div>}
    </div>
  );
}
