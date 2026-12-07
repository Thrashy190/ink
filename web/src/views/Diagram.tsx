// A diagram page: the whole drawing, fitted to the screen, and Edit to draw on it. What is drawn is saved a moment
// after each change, from the version it started from: when someone else saved meanwhile, it asks what to keep.
import { ArrowCounterClockwise, ArrowSquareOut, CircleNotch, ClockCounterClockwise, DownloadSimple, PencilSimple } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ContextMenu, type MenuState } from "../components/ContextMenu";
import { Modal } from "../components/forms";
import { type Drawing, readDrawing } from "../diagram/drawing";
import { api, ApiError, errorMessage } from "../lib/api";
import { newId } from "../lib/folders";
import { queryClient } from "../lib/query";
import type { DiagramDoc } from "../lib/types";
import { cx, ui } from "../lib/ui";
import { formatStamp } from "../stores/me";
import { mayChangePage, useVault } from "../stores/vault";

/** The editor, loaded the first time a diagram shows: React Flow is in it. */
export const DiagramCanvas = lazy(() => import("../diagram/Canvas"));

export const diagramQuery = (id: string) => ({ queryKey: ["diagram", id], queryFn: () => api.diagram(id) });

export type SaveState = "saved" | "pending" | "saving" | "conflict" | "error";

/**
 * Saves what is drawn on a diagram, a moment after each change and one save at a time, each from the version the
 * last one left. A save over someone else's is a conflict, left for the person to settle.
 */
export function useDiagramSaver(doc: DiagramDoc | undefined) {
  const [state, setState] = useState<SaveState>("saved");
  const version = useRef(doc?.version ?? 0);
  const waiting = useRef<Drawing | null>(null);
  const conflicted = useRef<Drawing | null>(null);
  const busy = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    if (doc && !busy.current && !waiting.current) version.current = doc.version;
  }, [doc]);

  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    if (!doc || busy.current || !waiting.current) return;
    const drawing = waiting.current;
    waiting.current = null;
    busy.current = true;
    setState("saving");
    try {
      const saved = await api.saveDiagram(doc.id, version.current, drawing as unknown as Record<string, unknown>);
      version.current = saved.version;
      queryClient.setQueryData<DiagramDoc>(["diagram", doc.id], { ...saved, doc: drawing as unknown as Record<string, unknown> });
      useVault.getState().upsertPage("diagram", saved);
      setState(waiting.current ? "pending" : "saved");
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        conflicted.current = drawing;
        setState("conflict");
      } else {
        // Kept, to try again with the next change
        waiting.current ??= drawing;
        setState("error");
        useVault.getState().toast(errorMessage(err));
      }
    } finally {
      busy.current = false;
    }
    if (waiting.current) timer.current = setTimeout(() => void flush(), 800);
  }, [doc]);

  const change = useCallback(
    (d: Drawing) => {
      waiting.current = d;
      setState((s) => (s === "conflict" ? s : "pending"));
      clearTimeout(timer.current);
      timer.current = setTimeout(() => void flush(), 800);
    },
    [flush],
  );

  /** Keeps the drawing of this tab over the other one's: saved on top of the latest version. */
  const keepMine = useCallback(async () => {
    if (!doc || !conflicted.current) return;
    const latest = await api.diagram(doc.id);
    version.current = latest.version;
    waiting.current = conflicted.current;
    conflicted.current = null;
    await flush();
  }, [doc, flush]);
  /** Lets this tab's drawing go: the other one is loaded. */
  const takeTheirs = useCallback(() => {
    conflicted.current = null;
    waiting.current = null;
    setState("saved");
  }, []);

  useEffect(() => () => void flush(), [flush]);
  return { state, change, flush, keepMine, takeTheirs, mine: () => conflicted.current };
}

export function DiagramView() {
  const id = useVault((s) => s.activeDiagramId);
  const meta = useVault((s) => (s.activeDiagramId ? s.diagrams[s.activeDiagramId] : undefined));
  if (!id || !meta) return <div className="grid flex-1 place-items-center text-[14px] text-muted">This diagram is not here any more.</div>;
  return <DiagramPage key={id} id={id} />;
}

function DiagramPage({ id }: { id: string }) {
  const meta = useVault((s) => s.diagrams[id]);
  const canEdit = useVault((s) => mayChangePage("diagram", id, s));
  const query = useQuery(diagramQuery(id));
  const doc = query.data;
  const drawing = useMemo(() => doc && readDrawing(doc.doc), [doc]);
  const [editing, setEditing] = useState(false);
  // Remounted when the drawing on screen has to be replaced (someone else's was taken)
  const [round, setRound] = useState(0);
  const saver = useDiagramSaver(doc);
  const canvas = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const owner = useVault((s) => s.role === "owner" && !s.guest);
  const [history, setHistory] = useState(false);
  const exportAs = (format: "svg" | "png") => {
    if (!drawing || !canvas.current) return;
    void import("../diagram/export")
      .then((m) => m.exportDrawing(canvas.current!, drawing, format, meta?.name ?? "Diagram"))
      .catch((err) => useVault.getState().toast(`The diagram can't be exported: ${errorMessage(err)}`));
  };

  // Someone else saved, as the tree says (guests hear only that): shown at once, unless this tab is drawing
  useEffect(() => {
    if (!editing && doc && meta && meta.version > doc.version) void query.refetch();
  }, [meta, doc, editing, query]);

  const done = async () => {
    await saver.flush();
    setEditing(false);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-3 border-b border-line px-6 py-2.5">
        <h1 className="min-w-0 flex-1 truncate font-serif text-[22px] text-fg">{meta?.name}</h1>
        {editing && <SaveLabel state={saver.state} />}
        {drawing && drawing.shapes.length > 0 && (
          <button
            type="button"
            className={ui.quiet}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setMenu({
                x: r.left,
                y: r.bottom + 4,
                items: [
                  { label: "As SVG", hint: "for the web and documents", onSelect: () => exportAs("svg") },
                  { label: "As PNG", hint: "an image, twice its size", onSelect: () => exportAs("png") },
                ],
              });
            }}
          >
            <DownloadSimple className="size-4" /> Export
          </button>
        )}
        {menu && <ContextMenu menu={menu} onClose={() => setMenu(null)} />}
        {owner && !editing && (
          <button type="button" className={ui.quiet} onClick={() => setHistory(true)} title="Earlier drawings of this diagram">
            <ClockCounterClockwise className="size-4" /> History
          </button>
        )}
        {canEdit &&
          (editing ? (
            <button type="button" className={ui.primary} onClick={() => void done()}>
              Done
            </button>
          ) : (
            <button type="button" className={ui.quiet} onClick={() => setEditing(true)} disabled={!doc}>
              <PencilSimple className="size-4" /> Edit
            </button>
          ))}
      </div>
      <div ref={canvas} className="relative min-h-0 flex-1">
        {!doc || !drawing ? (
          <div className="grid size-full place-items-center">
            {query.isError ? <span className="text-[14px] text-danger">{errorMessage(query.error)}</span> : <CircleNotch className="size-5 animate-spin text-muted" aria-label="Loading" />}
          </div>
        ) : (
          <Suspense fallback={<CircleNotch className="m-auto size-5 animate-spin text-muted" aria-label="Loading" />}>
            <DiagramCanvas key={`${editing}-${round}`} drawing={drawing} editable={editing} onChange={saver.change} />
            {!editing && drawing.shapes.length === 0 && (
              <p className="pointer-events-none absolute inset-0 grid place-items-center text-[14px] text-muted">
                {canEdit ? "Nothing drawn yet. Edit to draw boxes, containers and the lines between them." : "Nothing drawn yet."}
              </p>
            )}
          </Suspense>
        )}
      </div>
      {history && (
        <DiagramHistory
          id={id}
          name={meta?.name ?? ""}
          onClose={() => setHistory(false)}
          onRestored={() => {
            setHistory(false);
            void query.refetch();
          }}
        />
      )}
      {saver.state === "conflict" && (
        <ConflictDialog
          name={meta?.name ?? ""}
          onTheirs={() => {
            saver.takeTheirs();
            void query.refetch().then(() => setRound((r) => r + 1));
          }}
          onMine={() => void saver.keepMine()}
          onCopy={async () => {
            const mine = saver.mine();
            saver.takeTheirs();
            void query.refetch();
            const copy = await api.createDiagram({ id: newId(), name: `${meta?.name} (mine)`, folderId: meta?.folderId ?? null, doc: mine as unknown as Record<string, unknown> }).catch((err) => {
              useVault.getState().toast(errorMessage(err));
              return null;
            });
            if (copy) {
              useVault.getState().upsertPage("diagram", copy);
              useVault.getState().openDiagram(copy.id);
            }
          }}
        />
      )}
    </div>
  );
}

export function SaveLabel({ state }: { state: SaveState }) {
  const text = { saved: "Saved", pending: "Unsaved changes", saving: "Saving…", conflict: "Not saved", error: "Not saved: trying again" }[state];
  return <span className={cx("text-[13px]", state === "error" || state === "conflict" ? "text-danger" : "text-muted")}>{text}</span>;
}

/** Someone else saved the diagram while this tab was drawing: which drawing to keep. */
export function ConflictDialog({ name, onTheirs, onMine, onCopy }: { name: string; onTheirs: () => void; onMine: () => void; onCopy: () => void }) {
  return (
    <Modal title="Someone else saved this diagram" onClose={onTheirs} width={460}>
      <p className="text-[14px] text-soft">“{name}” was saved by someone else while you were drawing. Which drawing should it keep?</p>
      <div className="grid gap-2">
        <button type="button" className={cx(ui.quiet, "justify-start")} onClick={onTheirs}>
          Theirs: load it, and let mine go
        </button>
        <button type="button" className={cx(ui.quiet, "justify-start")} onClick={onCopy}>
          Both: theirs here, mine as a copy
        </button>
        <button type="button" className={cx(ui.quiet, "justify-start text-danger")} onClick={onMine}>
          Mine: save it over theirs
        </button>
      </div>
    </Modal>
  );
}

/** The editor in a large dialog, for a diagram shown in a note: what is drawn is saved as on its page. */
export function DiagramEditorDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const meta = useVault((s) => s.diagrams[id]);
  const query = useQuery(diagramQuery(id));
  const drawing = useMemo(() => query.data && readDrawing(query.data.doc), [query.data]);
  const saver = useDiagramSaver(query.data);
  const [round, setRound] = useState(0);
  const close = useCallback(async () => {
    await saver.flush();
    onClose();
  }, [saver, onClose]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || (e.target as HTMLElement).closest("input, textarea") || saver.state === "conflict") return;
      e.preventDefault();
      void close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close, saver.state]);
  return createPortal(
    <div className="fixed inset-0 z-40 grid place-items-center bg-black/40">
      <div role="dialog" aria-label={`Edit ${meta?.name ?? "the diagram"}`} className={cx(ui.popover, "flex h-[88vh] w-[94vw] flex-col overflow-hidden animate-enter")}>
        <div className="flex h-12 shrink-0 items-center gap-3 border-b border-line pr-2 pl-4">
          <h2 className="min-w-0 flex-1 truncate text-[14px] font-medium text-fg">{meta?.name}</h2>
          <SaveLabel state={saver.state} />
          <button
            type="button"
            className={ui.quiet}
            onClick={() => {
              void close().then(() => useVault.getState().openDiagram(id));
            }}
          >
            <ArrowSquareOut className="size-4" /> Open its page
          </button>
          <button type="button" className={ui.primary} onClick={() => void close()}>
            Done
          </button>
        </div>
        <div className="relative min-h-0 flex-1">
          {drawing ? (
            <Suspense fallback={<CircleNotch className="m-auto size-5 animate-spin text-muted" aria-label="Loading" />}>
              <DiagramCanvas key={round} drawing={drawing} editable onChange={saver.change} />
            </Suspense>
          ) : (
            <div className="grid size-full place-items-center">
              {query.isError ? <span className="text-[14px] text-danger">{errorMessage(query.error)}</span> : <CircleNotch className="size-5 animate-spin text-muted" aria-label="Loading" />}
            </div>
          )}
        </div>
      </div>
      {saver.state === "conflict" && (
        <ConflictDialog
          name={meta?.name ?? ""}
          onTheirs={() => {
            saver.takeTheirs();
            void query.refetch().then(() => setRound((r) => r + 1));
          }}
          onMine={() => void saver.keepMine()}
          onCopy={() => {
            const mine = saver.mine();
            saver.takeTheirs();
            void query.refetch().then(() => setRound((r) => r + 1));
            void api
              .createDiagram({ id: newId(), name: `${meta?.name} (mine)`, folderId: meta?.folderId ?? null, doc: mine as unknown as Record<string, unknown> })
              .then((copy) => useVault.getState().upsertPage("diagram", copy))
              .catch((err) => useVault.getState().toast(errorMessage(err)));
          }}
        />
      )}
    </div>,
    document.body,
  );
}

/** For a vault's owners: a diagram's earlier drawings, each shown, and putting one back. */
function DiagramHistory({ id, name, onClose, onRestored }: { id: string; name: string; onClose: () => void; onRestored: () => void }) {
  const versions = useQuery({ queryKey: ["diagram-versions", id], queryFn: () => api.diagramVersions(id) });
  const [chosen, setChosen] = useState<number | null>(null);
  const shown = chosen ?? versions.data?.[0]?.id ?? null;
  const version = useQuery({ queryKey: ["diagram-version", id, shown], queryFn: () => api.diagramVersion(id, shown!), enabled: shown !== null });
  const drawing = useMemo(() => version.data?.doc && readDrawing(version.data.doc), [version.data]);
  const [busy, setBusy] = useState(false);
  const restore = async () => {
    if (shown === null || !confirm("Put this drawing back? The drawing now is kept as a version too.")) return;
    setBusy(true);
    try {
      useVault.getState().upsertPage("diagram", await api.restoreDiagramVersion(id, shown));
      useVault.getState().toast(`Restored the drawing of ${formatStamp(version.data!.createdAt, "dayTime")}`);
      onRestored();
    } catch (err) {
      useVault.getState().toast(errorMessage(err));
      setBusy(false);
    }
  };
  return (
    <Modal
      title={`History of “${name}”`}
      onClose={onClose}
      width={980}
      footer={
        <>
          <span className="flex-1" />
          <button type="button" className={ui.primary} disabled={shown === null || busy} onClick={() => void restore()}>
            <ArrowCounterClockwise className="size-4" /> Restore this drawing
          </button>
        </>
      }
    >
      {versions.isLoading ? (
        <CircleNotch className="size-5 animate-spin text-muted" aria-label="Loading" />
      ) : !versions.data?.length ? (
        <p className="text-[14px] text-muted">No earlier drawings yet. One is kept when someone starts drawing on the diagram after a while, and before an earlier one is restored.</p>
      ) : (
        <div className="grid h-[60vh] grid-cols-[220px_minmax(0,1fr)] gap-3">
          <ul className="overflow-y-auto border-r border-line pr-2" aria-label="Versions">
            {versions.data.map((v) => (
              <li key={v.id}>
                <button
                  type="button"
                  aria-pressed={v.id === shown}
                  onClick={() => setChosen(v.id)}
                  className="grid w-full gap-0.5 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-hover aria-pressed:bg-hover"
                >
                  <span className="text-[13.5px] text-fg">{formatStamp(v.createdAt, "dayTime")}</span>
                  <span className="truncate text-[12.5px] text-muted">{v.user ? `Then ${v.user.displayName || v.user.username} drew` : "Kept"}</span>
                </button>
              </li>
            ))}
          </ul>
          <div className="relative min-h-0 rounded-lg border border-line bg-bg">
            {drawing ? (
              <Suspense fallback={null}>
                <DiagramCanvas key={shown} drawing={drawing} editable={false} />
              </Suspense>
            ) : (
              <CircleNotch className="m-auto mt-8 size-5 animate-spin text-muted" aria-label="Loading" />
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
