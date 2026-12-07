import { ArrowLeft, ArrowRight, SidebarSimple } from "@phosphor-icons/react";
import { folderPath } from "../lib/folders";
import { keys } from "../lib/shortcuts";
import { cx, ui } from "../lib/ui";
import { useBoards } from "../stores/planner";
import { useActiveNote } from "../stores/selectors";
import { placeExists, useVault } from "../stores/vault";
import { IconButton } from "./ui";

/** The page's header: going back and forward, where the page is, and the details panel. */
export function TopBar() {
  const note = useActiveNote();
  const view = useVault((s) => s.view);
  const folders = useVault((s) => s.folders);
  const sidebarOpen = useVault((s) => s.sidebarOpen);
  const rightPanelOpen = useVault((s) => s.rightPanelOpen);
  const canBack = useVault((s) => s.history.slice(0, s.historyIndex).some((p) => placeExists(p, s.notes)));
  const canForward = useVault((s) => s.history.slice(s.historyIndex + 1).some((p) => placeExists(p, s.notes)));
  const activeBoardId = useVault((s) => s.activeBoardId);
  const board = useBoards().data?.find((b) => b.id === activeBoardId);
  const s = useVault.getState();
  const path = note ? folderPath(note.folderId, folders) : [];
  const place = { graph: "Graph", today: "Today", calendar: "Calendar", people: "People" }[view as string];

  return (
    <header className={cx(ui.bar, "border-b border-line")}>
      {!sidebarOpen && <IconButton icon={SidebarSimple} label={`Show sidebar (${keys("Ctrl \\")})`} onClick={() => s.setSidebarOpen(true)} />}
      <IconButton icon={ArrowLeft} label={`Back (${keys("Alt ←")})`} disabled={!canBack} onClick={() => s.goBack()} />
      <IconButton icon={ArrowRight} label={`Forward (${keys("Alt →")})`} disabled={!canForward} onClick={() => s.goForward()} />
      <nav className="ml-2 flex min-w-0 flex-1 items-center gap-1.5 text-[14px] text-muted" aria-label="Location">
        {place ? (
          <span className="text-fg">{place}</span>
        ) : view === "board" ? (
          <>
            <span>Boards</span>
            <span className="text-faint">/</span>
            <span className="truncate text-fg">{board?.name}</span>
          </>
        ) : note ? (
          <>
            {path.map((name, i) => (
              <span key={i} className="flex shrink-0 items-center gap-1.5">
                <span className="max-w-40 truncate">{name}</span>
                <span className="text-faint">/</span>
              </span>
            ))}
            <span className="truncate text-fg">{note.title}</span>
          </>
        ) : null}
      </nav>
      {view === "editor" && note && (
        <IconButton
          icon={SidebarSimple}
          className="-scale-x-100"
          label={rightPanelOpen ? "Hide details" : "Show links, outline and local graph"}
          active={rightPanelOpen}
          onClick={() => s.setRightPanelOpen(!rightPanelOpen)}
        />
      )}
    </header>
  );
}
