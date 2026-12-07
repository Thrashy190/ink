import { ArrowCounterClockwise, CircleNotch } from "@phosphor-icons/react";
import { useEffect } from "react";
import { BoardView } from "./views/Board";
import { CalendarView } from "./views/Calendar";
import { DiagramView } from "./views/Diagram";
import { GuideView } from "./views/Guide";
import { ProjectView } from "./views/Project";
import { GraphView } from "./views/Graph";
import { NotePane } from "./views/Note";
import { TodayView } from "./views/Today";
import { SessionExpired, SetupView, SignedOutView, SignInView, WelcomeView } from "./views/Auth";
import { ActivityView } from "./views/Activity";
import { SettingsView } from "./views/Settings";
import { PeopleView } from "./views/People";
import { ImageViewer } from "./components/ImageViewer";
import { QuickSwitcher } from "./components/QuickSwitcher";
import { TaskDialogHost } from "./components/TaskItem";
import { RightPanel } from "./components/RightPanel";
import { Sidebar } from "./components/Sidebar";
import { Toasts } from "./components/Toasts";
import { TopBar } from "./components/TopBar";
import { useShortcuts } from "./lib/shortcuts";
import { ui } from "./lib/ui";
import { useSession } from "./stores/session";
import "./stores/liveEvents";
import { useVault } from "./stores/vault";
import { useMe } from "./stores/me";
import { useVaults } from "./stores/vaults";

/** What to show before the notes: the setup screen, signing in, or setting a password from a link. */
export default function App() {
  const status = useSession((s) => s.status);
  const error = useSession((s) => s.error);
  const info = useSession((s) => s.info);
  const load = useSession((s) => s.load);

  useEffect(() => {
    void load();
  }, [load]);

  const path = window.location.pathname;
  if (status === "loading") return <Loading />;
  if (status === "error" || !info) return <Failed title="Ink can't be reached" message={error} retry={() => void load()} />;
  if (path === "/welcome") return <WelcomeView />;
  if (info.state === "setup") return <SetupView step={info.setupStep ?? "choose"} />;
  if (info.state === "signedOut") return info.mode === "oidc" ? <SignedOutView label={info.ssoLabel ?? "SSO"} /> : <SignInView />;
  if (path === "/signed-out") window.history.replaceState(null, "", "/");
  return <Workspace />;
}

const Loading = () => (
  <div className="grid h-full place-items-center text-muted">
    <CircleNotch className="size-5 animate-spin" aria-label="Loading" />
  </div>
);

function Failed({ title, message, retry }: { title: string; message: string | null; retry: () => void }) {
  return (
    <div className="grid h-full place-items-center p-6">
      <div className="max-w-sm text-center">
        <h1 className="font-serif text-2xl font-medium text-fg">{title}</h1>
        <p className="mt-2 text-[14px] text-muted">{message}</p>
        <button onClick={retry} className={`${ui.primary} mt-5`}>
          <ArrowCounterClockwise className="size-4" /> Try again
        </button>
      </div>
    </div>
  );
}

/** The app once someone is signed in: their vaults, and the open one. */
function Workspace() {
  const status = useVaults((s) => s.status);
  const error = useVaults((s) => s.error);
  const openId = useVaults((s) => s.openId);

  useEffect(() => {
    void useVaults.getState().load();
    void useMe.getState().load();
    // Changes go to the server as they are typed; the browser asks before closing while some have not arrived
    const onLeave = (e: BeforeUnloadEvent) => {
      if (useVault.getState().saveState !== "saved") e.preventDefault();
    };
    window.addEventListener("beforeunload", onLeave);
    return () => window.removeEventListener("beforeunload", onLeave);
  }, []);

  if (status === "error") return <Failed title="Ink can't load your vaults" message={error} retry={() => void useVaults.getState().load()} />;
  if (status === "loading" || !openId) return <Loading />;
  // Everything below starts over in another vault
  return <VaultWorkspace key={openId} />;
}

/** The open vault: its notes, and the person's own planner in it. */
function VaultWorkspace() {
  const status = useVault((s) => s.status);
  const loadError = useVault((s) => s.loadError);
  const load = useVault((s) => s.load);
  const view = useVault((s) => s.view);
  const rightPanelOpen = useVault((s) => s.rightPanelOpen);
  const hasNote = useVault((s) => !!s.activeNoteId);
  const switcherOpen = useVault((s) => s.switcherOpen);

  useShortcuts();

  const session = useSession((s) => s.info);
  const expired = useSession((s) => s.expired);

  if (status === "loading") return <Loading />;
  if (status === "error") return <Failed title="Ink can't load your notes" message={loadError} retry={() => void load()} />;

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
        ) : view === "diagram" ? (
          <DiagramView />
        ) : view === "project" ? (
          <ProjectView />
        ) : view === "guide" ? (
          <GuideView />
        ) : view === "people" ? (
          <PeopleView />
        ) : view === "activity" ? (
          <ActivityView />
        ) : view === "settings" ? (
          <SettingsView />
        ) : (
          <NotePane />
        )}
      </main>
      {view === "editor" && rightPanelOpen && hasNote && <RightPanel />}
      {switcherOpen && <QuickSwitcher />}
      <TaskDialogHost />
      <ImageViewer />
      <Toasts />
      {expired && session && <SessionExpired info={session} />}
    </div>
  );
}
