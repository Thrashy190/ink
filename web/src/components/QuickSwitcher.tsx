import { FilePlus, FileText } from "@phosphor-icons/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { folderPath } from "../lib/folders";
import { fuzzyFilter } from "../lib/fuzzy";
import { sanitizeTitle, titleKey } from "../lib/markdown";
import { cx, ui } from "../lib/ui";
import { currentFolderId, useVault } from "../stores/vault";
import { Kbd } from "./ui";

/** Ctrl/⌘+O: jump to a note by title, or create it when nothing matches. */
export function QuickSwitcher() {
  const notes = useVault((s) => s.notes);
  const folders = useVault((s) => s.folders);
  const close = () => useVault.getState().setSwitcherOpen(false);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);

  const results = useMemo(() => {
    const all = Object.values(notes);
    if (!query.trim()) return all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 12);
    return fuzzyFilter(all, query, (n) => n.title).slice(0, 30);
  }, [notes, query]);

  const newTitle = sanitizeTitle(query);
  const canCreate = !!newTitle && !Object.values(notes).some((n) => titleKey(n.title) === titleKey(newTitle));
  const total = results.length + (canCreate ? 1 : 0);

  useEffect(() => setSelected(0), [query]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${selected}"]`)?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  const choose = (i: number, forceCreate = false) => {
    const s = useVault.getState();
    close();
    if (forceCreate || i >= results.length) {
      if (newTitle) void s.createNote({ title: newTitle, folderId: currentFolderId(), focus: "editor" });
    } else if (results[i]) s.openNote(results[i].id);
  };

  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center bg-black/40 pt-[14vh]" onMouseDown={close}>
      <div
        role="dialog"
        aria-label="Quick switcher"
        className={cx(ui.popover, "w-[560px] max-w-[92vw] animate-enter overflow-hidden")}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <input
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") setSelected((i) => (total ? (i + 1) % total : 0));
            else if (e.key === "ArrowUp") setSelected((i) => (total ? (i - 1 + total) % total : 0));
            else if (e.key === "Enter") choose(selected, e.shiftKey);
            else if (e.key === "Escape") close();
            else return;
            e.preventDefault();
          }}
          placeholder="Find or create a note…"
          aria-label="Note title"
          className="w-full border-b border-line bg-transparent px-4 py-3.5 text-[16px] text-fg outline-none placeholder:text-muted"
        />
        <ul ref={listRef} className="max-h-[50vh] overflow-y-auto p-1.5" role="listbox">
          {!query.trim() && results.length > 0 && <li className={cx(ui.sectionTitle, "px-2.5 pt-1.5 pb-1.5")}>Recently edited</li>}
          {results.map((n, i) => {
            const path = folderPath(n.folderId, folders).join(" / ");
            return (
              <li
                key={n.id}
                data-index={i}
                role="option"
                aria-selected={i === selected}
                onMouseMove={() => setSelected(i)}
                onClick={() => choose(i)}
                className={cx("flex h-9 cursor-pointer items-center gap-2.5 rounded-md px-2.5 text-[14px]", i === selected ? "bg-accent-soft text-fg" : "text-soft")}
              >
                <FileText className="size-4 shrink-0 text-muted" />
                <span className="truncate">{n.title}</span>
                {path && <span className="ml-auto shrink-0 truncate pl-3 text-[13px] text-muted">{path}</span>}
              </li>
            );
          })}
          {canCreate && (
            <li
              data-index={results.length}
              role="option"
              aria-selected={selected === results.length}
              onMouseMove={() => setSelected(results.length)}
              onClick={() => choose(results.length, true)}
              className={cx("flex h-9 cursor-pointer items-center gap-2.5 rounded-md px-2.5 text-[14px]", selected === results.length ? "bg-accent-soft text-fg" : "text-soft")}
            >
              <FilePlus className="size-4 shrink-0 text-accent" />
              <span className="truncate">
                Create “<span className="text-fg">{newTitle}</span>”
              </span>
              <span className="ml-auto"><Kbd>Shift ↵</Kbd></span>
            </li>
          )}
          {total === 0 && <li className={ui.empty}>No notes yet. Type a title to create one.</li>}
        </ul>
        <footer className="flex gap-4 border-t border-line px-4 py-2 text-[13px] text-muted">
          <span className="flex items-center gap-1.5"><Kbd>↑↓</Kbd> move</span>
          <span className="flex items-center gap-1.5"><Kbd>↵</Kbd> open</span>
          <span className="flex items-center gap-1.5"><Kbd>Shift ↵</Kbd> create</span>
          <span className="flex items-center gap-1.5"><Kbd>Esc</Kbd> close</span>
        </footer>
      </div>
    </div>
  );
}
