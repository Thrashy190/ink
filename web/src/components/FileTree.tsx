import { ArrowsInLineVertical, CaretRight, FilePlus, FileText, Folder as FolderIcon, FolderOpen, FolderPlus, PencilSimple, Trash } from "@phosphor-icons/react";
import { type DragEvent, type MouseEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Folder, Note } from "../lib/types";
import { useVault } from "../stores/vault";
import { ContextMenu, type MenuItem, type MenuState } from "./ContextMenu";
import { cx, ui } from "../lib/ui";
import { IconButton } from "./ui";

type Row =
  | { kind: "folder"; id: string; name: string; depth: number; open: boolean; parentId: string | null }
  | { kind: "note"; id: string; name: string; depth: number; parentId: string | null };

type Selection = { kind: "folder" | "note"; id: string } | null;

const DRAG_TYPE = "application/x-ink-item";
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function buildRows(notes: Record<string, Note>, folders: Record<string, Folder>, expanded: Record<string, boolean>): Row[] {
  const childFolders = new Map<string | null, Folder[]>();
  const childNotes = new Map<string | null, Note[]>();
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
  };
  walk(null, 0);
  return rows;
}

export function FileTree() {
  const structureVersion = useVault((s) => s.structureVersion);
  const expanded = useVault((s) => s.expanded);
  // The open note is marked only while it is on screen
  const activeNoteId = useVault((s) => (s.view === "editor" ? s.activeNoteId : null));
  const [selected, setSelected] = useState<Selection>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null); // folder id, or "root"
  const closeMenu = useCallback(() => setMenu(null), []);

  // Typing changes note content, not the tree: only rebuild when the structure changes.
  const rows = useMemo(() => {
    const { notes, folders } = useVault.getState();
    return buildRows(notes, folders, expanded);
  }, [structureVersion, expanded]);

  const s = useVault.getState();

  /** Where new items go: the selected folder, or the folder of the selected note. */
  const targetFolder = (): string | null => {
    if (!selected) return null;
    if (selected.kind === "folder") return s.folders[selected.id] ? selected.id : null;
    return s.notes[selected.id]?.folderId ?? null;
  };

  const newNote = (folderId: string | null) => void s.createNote({ folderId });
  const newFolder = async (parentId: string | null) => {
    const folder = await s.createFolder("New folder", parentId);
    if (folder) {
      setSelected({ kind: "folder", id: folder.id });
      setRenaming(folder.id);
    }
  };
  const remove = (row: Row) => {
    if (row.kind === "note") {
      if (confirm(`Delete “${row.name}”? This can't be undone.`)) void s.deleteNote(row.id);
    } else if (confirm(`Delete the folder “${row.name}” and everything in it? This can't be undone.`)) {
      void s.deleteFolder(row.id);
    }
  };

  const openMenu = (e: MouseEvent, row: Row | null) => {
    e.preventDefault();
    e.stopPropagation();
    let items: MenuItem[];
    if (!row) {
      items = [
        { label: "New note", icon: FilePlus, onSelect: () => newNote(null) },
        { label: "New folder", icon: FolderPlus, onSelect: () => void newFolder(null) },
      ];
    } else {
      setSelected({ kind: row.kind, id: row.id });
      items =
        row.kind === "folder"
          ? [
              { label: "New note here", icon: FilePlus, onSelect: () => newNote(row.id) },
              { label: "New folder here", icon: FolderPlus, onSelect: () => void newFolder(row.id) },
              "separator",
              { label: "Rename", icon: PencilSimple, onSelect: () => setRenaming(row.id) },
              { label: "Delete", icon: Trash, danger: true, onSelect: () => remove(row) },
            ]
          : [
              { label: "Rename", icon: PencilSimple, onSelect: () => setRenaming(row.id) },
              { label: "Delete", icon: Trash, danger: true, onSelect: () => remove(row) },
            ];
    }
    setMenu({ x: e.clientX, y: e.clientY, items });
  };

  const onDragStart = (e: DragEvent, row: Row) => {
    e.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ kind: row.kind, id: row.id }));
    // Dropping a note into the editor inserts a link to it.
    if (row.kind === "note") e.dataTransfer.setData("text/plain", `[[${row.name}]]`);
    e.dataTransfer.effectAllowed = "copyMove";
  };
  const onDragOver = (e: DragEvent, folderId: string | null) => {
    if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "move";
    setDropTarget(folderId ?? "root");
  };
  const onDrop = (e: DragEvent, folderId: string | null) => {
    const raw = e.dataTransfer.getData(DRAG_TYPE);
    setDropTarget(null);
    if (!raw) return;
    e.preventDefault();
    e.stopPropagation();
    const item = JSON.parse(raw) as { kind: "folder" | "note"; id: string };
    if (item.kind === "note") void s.moveNote(item.id, folderId);
    else if (item.id !== folderId) void s.moveFolder(item.id, folderId);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="group/head flex h-7 shrink-0 items-center gap-0.5 pr-2 pl-4">
        <span className={cx(ui.sectionTitle, "flex-1")}>Notes</span>
        <div className="flex opacity-0 transition-opacity group-hover/head:opacity-100 focus-within:opacity-100">
          <IconButton icon={FilePlus} label="New note" onClick={() => newNote(targetFolder())} />
          <IconButton icon={FolderPlus} label="New folder" onClick={() => void newFolder(targetFolder())} />
          <IconButton icon={ArrowsInLineVertical} label="Collapse all" onClick={() => s.collapseAll()} />
        </div>
      </div>

      <div
        className={cx("min-h-0 flex-1 overflow-y-auto px-2 pt-0.5 pb-3", dropTarget === "root" && "bg-accent-soft/40")}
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
          const isActive = row.kind === "note" && row.id === activeNoteId;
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
                else s.openNote(row.id);
              }}
              onDoubleClick={() => setRenaming(row.id)}
              onKeyDown={(e) => {
                if (e.key === "F2") setRenaming(row.id);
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
              ) : (
                <FileText className={cx("ml-[18px] size-4 shrink-0", isActive ? "text-accent" : "text-faint")} />
              )}
              {renaming === row.id ? (
                <RenameInput
                  initial={row.name}
                  onSubmit={(value) => (row.kind === "folder" ? s.renameFolder(row.id, value) : s.renameNote(row.id, value))}
                  onDone={() => setRenaming(null)}
                />
              ) : (
                <span className="truncate">{row.name}</span>
              )}
            </div>
          );
        })}
        {rows.length === 0 && (
          <div className="px-2 py-6 text-[14px] text-muted">
            No notes yet.
            <button className="mt-1 block text-accent hover:underline" onClick={() => newNote(null)}>
              Create your first note
            </button>
          </div>
        )}
      </div>
      {menu && <ContextMenu menu={menu} onClose={closeMenu} />}
    </div>
  );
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
