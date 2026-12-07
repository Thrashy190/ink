import { CircleNotch, MagnifyingGlass, X } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { editorBridge } from "../editor/bridge";
import { api, errorMessage, MARK_END, MARK_START } from "../lib/api";
import { folderPath } from "../lib/folders";
import { plainSnippet } from "../lib/markdown";
import type { SearchHit } from "../lib/types";
import { cx, ui } from "../lib/ui";
import { flushEditor } from "../editor/sync";
import { useVault } from "../stores/vault";
import { Highlighted, IconButton } from "./ui";

/** Full-text search, done by Postgres through the API. It takes the place of the notes in the sidebar. */
export function SearchPanel() {
  const query = useVault((s) => s.searchQuery);
  const setQuery = useVault((s) => s.setSearchQuery);
  const folders = useVault((s) => s.folders);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const close = () => useVault.getState().showSidebarTab("files");

  useEffect(() => inputRef.current?.focus(), []);

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setHits([]);
      setError(null);
      return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      setBusy(true);
      try {
        // What was just typed may not be on the server yet
        await flushEditor(1000);
        setHits(await api.search(q, ctrl.signal));
        setError(null);
      } catch (err) {
        if (!ctrl.signal.aborted) setError(errorMessage(err));
      } finally {
        if (!ctrl.signal.aborted) setBusy(false);
      }
    }, 180);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [query]);

  const open = (hit: SearchHit) => {
    const s = useVault.getState();
    s.openNote(hit.id);
    // Select the first match in the note
    const content = s.notes[hit.id]?.content ?? "";
    const needle = query.trim().toLowerCase();
    const at = content.toLowerCase().indexOf(needle);
    if (at !== -1) editorBridge.reveal(hit.id, at, at + needle.length);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-7 shrink-0 items-center pr-2 pl-4">
        <span className={cx(ui.sectionTitle, "flex-1")}>Search</span>
        <IconButton icon={X} label="Back to notes (Esc)" onClick={close} />
      </div>
      <div className="shrink-0 px-2 pt-1 pb-2">
        <label className={ui.field}>
          {busy ? <CircleNotch className="size-3.5 animate-spin" /> : <MagnifyingGlass className="size-3.5" />}
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && hits[0]) open(hits[0]);
              if (e.key === "Escape") close();
            }}
            placeholder="Words, phrases or #tags"
            aria-label="Search notes"
            className={ui.input}
          />
        </label>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {error && <p className={cx(ui.empty, "text-danger")}>{error}</p>}
        {!error && query.trim() && !busy && hits.length === 0 && <p className={ui.empty}>Nothing matches.</p>}
        {!query.trim() && <p className={ui.empty}>Searches titles and text. Clicking a #tag in a note searches for it too.</p>}
        {hits.length > 0 && (
          <p className="px-2 pb-1 text-[13px] text-muted">
            {hits.length} {hits.length === 1 ? "note" : "notes"}
          </p>
        )}
        {hits.map((hit) => {
          const path = folderPath(hit.folderId, folders).join(" / ");
          return (
            <button key={hit.id} onClick={() => open(hit)} className="block w-full rounded-md px-2 py-2 text-left transition-colors hover:bg-hover">
              <div className="truncate text-[14px] font-medium text-fg">{hit.title}</div>
              {path && <div className="truncate text-[13px] text-muted">{path}</div>}
              {hit.snippet && (
                <div className="mt-1 line-clamp-3 text-[13px] leading-relaxed text-soft">
                  <Highlighted text={plainSnippet(hit.snippet)} start={MARK_START} end={MARK_END} />
                </div>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
