import { ArrowLeft, ArrowRight, ClockCounterClockwise, SidebarSimple } from "@phosphor-icons/react";
import { useState } from "react";
import { folderPath } from "../lib/folders";
import { useKeys } from "../lib/shortcuts";
import { cx, ui } from "../lib/ui";
import { useBoards } from "../stores/planner";
import { useActiveNote } from "../stores/selectors";
import { colorFor, usePeopleIn } from "../stores/presence";
import { placeExists, useVault } from "../stores/vault";
import { Avatar } from "../views/People";
import { HistoryDialog } from "./History";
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
  const owner = useVault((s) => s.role === "owner");
  const [history, setHistory] = useState(false);
  const boardPage = useVault((s) => (s.activeBoardId ? s.boardPages[s.activeBoardId] : undefined));
  const calendar = useVault((s) => (s.view === "calendar" && s.activeCalendarId ? s.calendars[s.activeCalendarId] : undefined));
  const diagram = useVault((s) => (s.view === "diagram" && s.activeDiagramId ? s.diagrams[s.activeDiagramId] : undefined));
  const project = useVault((s) => (s.view === "project" && s.activeProjectId ? s.folders[s.activeProjectId] : undefined));
  const board = useBoards().data?.find((b) => b.id === activeBoardId) ?? boardPage;
  const s = useVault.getState();
  const sidebarKeys = useKeys("sidebar");
  const backKeys = useKeys("back");
  const forwardKeys = useKeys("forward");
  // A page of the tree shows where it is, as a note does
  const page =
    view === "editor"
      ? note && { folderId: note.folderId, name: note.title }
      : view === "board" && board?.place === "tree"
        ? board
        : view === "calendar"
          ? calendar
          : view === "diagram"
            ? diagram
            : view === "project"
              ? project && { folderId: project.parentId, name: project.name }
              : undefined;
  const path = page ? folderPath(page.folderId, folders) : [];
  const place = page ? undefined : { graph: "Graph", today: "Today", calendar: "Calendar", people: "People", activity: "Activity", settings: "Settings", guide: "Guide" }[view as string];

  return (
    <header className={cx(ui.bar, "border-b border-line")}>
      {!sidebarOpen && <IconButton icon={SidebarSimple} label={`Show sidebar (${sidebarKeys})`} onClick={() => s.setSidebarOpen(true)} />}
      <IconButton icon={ArrowLeft} label={`Back (${backKeys})`} disabled={!canBack} onClick={() => s.goBack()} />
      <IconButton icon={ArrowRight} label={`Forward (${forwardKeys})`} disabled={!canForward} onClick={() => s.goForward()} />
      <nav className="ml-2 flex min-w-0 flex-1 items-center gap-1.5 text-[14px] text-muted" aria-label="Location">
        {place ? (
          <span className="text-fg">{place}</span>
        ) : page ? (
          <>
            {path.map((name, i) => (
              <span key={i} className="flex shrink-0 items-center gap-1.5">
                <span className="max-w-40 truncate">{name}</span>
                <span className="text-faint">/</span>
              </span>
            ))}
            <span className="truncate text-fg">{page.name}</span>
          </>
        ) : view === "board" ? (
          <>
            <span>Boards</span>
            <span className="text-faint">/</span>
            <span className="truncate text-fg">{board?.name}</span>
          </>
        ) : null}
      </nav>
      {view === "editor" && note && <PeopleHere noteId={note.id} />}
      {view === "editor" && note && owner && <IconButton icon={ClockCounterClockwise} label="History of this note" onClick={() => setHistory(true)} />}
      {history && note && <HistoryDialog note={note} onClose={() => setHistory(false)} />}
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

/** Who else has this note open, each in the colour of their cursor. */
function PeopleHere({ noteId }: { noteId: string }) {
  const people = usePeopleIn(noteId);
  if (!people.length) return null;
  const names = people.map((p) => p.user.displayName || p.user.username).join(", ");
  return (
    <div className="mr-1 flex items-center -space-x-1.5" role="group" aria-label={`Also here: ${names}`} title={`Also here: ${names}`}>
      {people.slice(0, 4).map((p) => (
        <span key={p.user.id} className="rounded-full ring-2" style={{ ["--tw-ring-color" as string]: colorFor(p.user.id) }}>
          <Avatar user={p.user} size={22} />
        </span>
      ))}
      {people.length > 4 && <span className="pl-2.5 text-[12.5px] text-muted">+{people.length - 4}</span>}
    </div>
  );
}
