import { CalendarBlank, Clock, FilePdf, FlowArrow, Image as ImageIcon, Kanban, SquaresFour } from "@phosphor-icons/react";
import { useDeferredValue, useMemo, type ReactNode } from "react";
import { editorBridge } from "../editor/bridge";
import { isImage } from "../lib/attachments";
import { buildGraphData } from "../lib/graph";
import { linksTo } from "../lib/links";
import { lineAround, parseHeadings, plainLine } from "../lib/markdown";
import type { Note, PanelTab } from "../lib/types";
import { cx, ui } from "../lib/ui";
import { cardLabel } from "../lib/plannerLinks";
import { plannerTarget } from "../stores/linkables";
import { currentFiles, currentPages, graphDestination, useActiveNote, useLinkIndex } from "../stores/selectors";
import { useVault } from "../stores/vault";
import { openGraphNode } from "../views/Graph";
import { GraphCanvas } from "./GraphCanvas";

const TABS: { id: PanelTab; label: string }[] = [
  { id: "links", label: "Links" },
  { id: "outline", label: "Outline" },
  { id: "graph", label: "Graph" },
];

/** What surrounds the open note: the notes linking to it and from it, its headings, and its neighbours in the graph. */
export function RightPanel() {
  const note = useActiveNote();
  const tab = useVault((s) => s.rightPanelTab);
  const setTab = useVault((s) => s.setRightPanelTab);
  if (!note) return null;

  return (
    <aside className="flex w-72 shrink-0 flex-col border-l border-line bg-sidebar" aria-label="Note details">
      <div className={cx(ui.bar, "border-b border-line")} role="tablist">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className="h-7 rounded-md px-2.5 text-[14px] text-muted transition-colors hover:text-fg aria-selected:bg-hover aria-selected:text-fg"
          >
            {t.label}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto" role="tabpanel">
        {tab === "links" && <Links note={note} />}
        {tab === "outline" && <Outline note={note} />}
        {tab === "graph" && <LocalGraph note={note} />}
      </div>
    </aside>
  );
}

function Links({ note }: { note: Note }) {
  const { index, notes } = useLinkIndex();
  const s = useVault.getState();
  const backlinks = [...(index.backlinks.get(note.id) ?? [])]
    .map((id) => notes[id])
    .filter(Boolean)
    .sort((a, b) => a.title.localeCompare(b.title))
    .map((source) => ({ source, mentions: linksTo(source, note.title).slice(0, 3) }));
  const outgoing = [...(index.outgoing.get(note.id) ?? [])].map((id) => notes[id]).filter(Boolean);
  // Links to attachments, boards and calendars are not notes to create: they open what they name
  const named = [...(index.unresolved.get(note.id)?.values() ?? [])];
  const fileOf = (title: string) => currentFiles().get(title.toLowerCase());
  const pageOf = (title: string) => currentPages().get(title.toLowerCase());
  const files = named.map(fileOf).filter((a) => !!a);
  const pages = named.filter((title) => !fileOf(title)).map(pageOf).filter((p) => !!p);
  // Then cards (WEB-12) and events (Team sync 2026-12-08)
  const planner = named.filter((title) => !fileOf(title) && !pageOf(title)).flatMap((title) => {
    const target = plannerTarget(title);
    return target ? [{ title, target }] : [];
  });
  const missing = named.filter((title) => !fileOf(title) && !pageOf(title) && !plannerTarget(title));

  return (
    <>
      <Section title="Linked from" count={backlinks.length}>
        {backlinks.length === 0 && <p className={ui.empty}>No notes link here yet.</p>}
        {backlinks.map(({ source, mentions }) => (
          <div key={source.id} className="mb-1.5">
            <button onClick={() => s.openNote(source.id)} className={cx(ui.row, "font-medium text-fg")}>
              <span className="truncate">{source.title}</span>
            </button>
            {mentions.map((m, i) => (
              <button
                key={i}
                onClick={() => {
                  s.openNote(source.id);
                  editorBridge.reveal(source.id, m.from, m.to);
                }}
                className="mt-0.5 ml-2 block w-[calc(100%-0.5rem)] border-l border-line-strong px-2.5 py-1 text-left text-[13px] leading-relaxed text-muted transition-colors hover:border-brand hover:text-soft"
              >
                <span className="line-clamp-2">{plainLine(lineAround(source.content, m.from).text) || "…"}</span>
              </button>
            ))}
          </div>
        ))}
      </Section>

      <Section title="Links to" count={outgoing.length + files.length + pages.length + planner.length + missing.length}>
        {outgoing.length + files.length + pages.length + planner.length + missing.length === 0 && <p className={ui.empty}>This note doesn't link anywhere.</p>}
        {outgoing.map((n) => (
          <button key={n.id} onClick={() => s.openNote(n.id)} className={ui.row}>
            <span className="truncate">{n.title}</span>
          </button>
        ))}
        {files.map((a) => (
          <button key={a.id} onClick={() => s.openAttachment(a.id)} className={ui.row}>
            {isImage(a) ? <ImageIcon className="size-4 shrink-0 text-faint" /> : <FilePdf className="size-4 shrink-0 text-faint" />}
            <span className="truncate">{a.name}</span>
          </button>
        ))}
        {pages.map((p) => (
          <button key={p.id} onClick={() => (p.kind === "board" ? s.openBoard(p.id) : p.kind === "calendar" ? s.openCalendar(p.id) : s.openDiagram(p.id))} className={ui.row}>
            {p.kind === "board" ? (
              <SquaresFour className="size-4 shrink-0 text-faint" />
            ) : p.kind === "calendar" ? (
              <CalendarBlank className="size-4 shrink-0 text-faint" />
            ) : (
              <FlowArrow className="size-4 shrink-0 text-faint" />
            )}
            <span className="truncate">{p.name}</span>
          </button>
        ))}
        {planner.map(({ title, target }) => (
          <button key={title} onClick={() => void s.openByTitle(title, note.id)} className={ui.row}>
            {target.kind === "card" ? <Kanban className="size-4 shrink-0 text-faint" /> : <Clock className="size-4 shrink-0 text-faint" />}
            <span className="truncate">{target.kind === "card" ? cardLabel(target.card) : title}</span>
          </button>
        ))}
        {missing.map((title) => (
          <button key={title} onClick={() => void s.openByTitle(title, note.id)} title="Not created yet: click to create it" className={cx(ui.row, "text-muted")}>
            <span className="truncate border-b border-dashed border-faint">{title}</span>
          </button>
        ))}
      </Section>
    </>
  );
}

function Outline({ note }: { note: Note }) {
  const content = useDeferredValue(note.content);
  const headings = useMemo(() => parseHeadings(content), [content]);
  const top = Math.min(...headings.map((h) => h.level));
  return (
    <Section title="Headings" count={headings.length}>
      {headings.length === 0 && <p className={ui.empty}>Headings in this note show up here.</p>}
      {headings.map((h, i) => (
        <button key={i} onClick={() => editorBridge.reveal(note.id, h.from)} style={{ paddingLeft: 8 + (h.level - top) * 12 }} className={ui.row}>
          <span className="truncate">{h.text}</span>
        </button>
      ))}
    </Section>
  );
}

function LocalGraph({ note }: { note: Note }) {
  const { index, notes } = useLinkIndex();
  const folders = useVault((s) => s.folders);
  const structureVersion = useVault((s) => s.structureVersion);
  const data = useMemo(
    () =>
      buildGraphData(Object.values(notes), folders, index, {
        showUnresolved: true,
        showOrphans: true,
        showTags: false,
        attachments: Object.values(useVault.getState().attachments),
        showAttachments: useVault.getState().graph.showAttachments,
        pages: currentPages(),
        destination: graphDestination,
        focusId: note.id,
        depth: 1,
      }),
    // structureVersion: pages, cards and events come and go
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [note.id, notes, folders, index, structureVersion],
  );
  return (
    <div className="flex h-full flex-col p-3">
      <div className="h-72 overflow-hidden rounded-md border border-line bg-bg">
        <GraphCanvas data={data} activeId={note.id} compact fitKey={note.id} linkDistance={55} repel={140} onNodeClick={openGraphNode} />
      </div>
      <p className="mt-2 px-1 text-[13px] text-muted">Notes one link away from this one. Click one to open it.</p>
    </div>
  );
}

function Section({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  return (
    <section className="px-2 pt-3 pb-2">
      <h3 className={cx(ui.sectionTitle, "flex items-center px-2 pb-1.5")}>
        {title}
        <span className="ml-auto font-mono tracking-normal tabular-nums">{count}</span>
      </h3>
      {children}
    </section>
  );
}
