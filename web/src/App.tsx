import { ArrowCounterClockwise, CircleNotch } from "@phosphor-icons/react";
import { useEffect } from "react";
import { BoardView } from "./views/Board";
import { CalendarView } from "./views/Calendar";
import { GraphView } from "./views/Graph";
import { NotePane } from "./views/Note";
import { TodayView } from "./views/Today";
import { QuickSwitcher } from "./components/QuickSwitcher";
import { TaskDialogHost } from "./components/TaskItem";
import { RightPanel } from "./components/RightPanel";
import { Sidebar } from "./components/Sidebar";
import { Toasts } from "./components/Toasts";
import { TopBar } from "./components/TopBar";
import { useShortcuts } from "./lib/shortcuts";
import { ui } from "./lib/ui";
import { autosaver, useVault } from "./stores/vault";

export default function App() {
  const status = useVault((s) => s.status);
  const loadError = useVault((s) => s.loadError);
  const load = useVault((s) => s.load);
  const view = useVault((s) => s.view);
  const rightPanelOpen = useVault((s) => s.rightPanelOpen);
  const hasNote = useVault((s) => !!s.activeNoteId);
  const switcherOpen = useVault((s) => s.switcherOpen);

  useShortcuts();

  useEffect(() => {
    void load();
    const flush = () => autosaver.flushOnExit();
    const onHide = () => document.visibilityState === "hidden" && void autosaver.flushAll();
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [load]);

  if (status === "loading") {
    return (
      <div className="grid h-full place-items-center text-muted">
        <CircleNotch className="size-5 animate-spin" aria-label="Loading" />
      </div>
    );
  }

  if (status === "error") {
    return (
      <div className="grid h-full place-items-center p-6">
        <div className="max-w-sm text-center">
          <h1 className="font-serif text-2xl font-medium text-fg">Ink can't load your notes</h1>
          <p className="mt-2 text-[14px] text-muted">{loadError}</p>
          <button onClick={() => void load()} className={`${ui.primary} mt-5`}>
            <ArrowCounterClockwise className="size-4" /> Try again
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full">
      <Sidebar />
      <main className="flex min-w-0 flex-1 flex-col">
        <TopBar />
        {view === "graph" ? (
          <GraphView />
        ) : view === "today" ? (
          <TodayView />
        ) : view === "calendar" ? (
          <CalendarView />
        ) : view === "board" ? (
          <BoardView />
        ) : (
          <NotePane />
        )}
      </main>
      {view === "editor" && rightPanelOpen && hasNote && <RightPanel />}
      {switcherOpen && <QuickSwitcher />}
      <TaskDialogHost />
      <Toasts />
    </div>
  );
}
