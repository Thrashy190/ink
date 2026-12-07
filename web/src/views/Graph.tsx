import { Crosshair, MagnifyingGlass, SlidersHorizontal } from "@phosphor-icons/react";
import { useMemo, useState } from "react";
import { buildCombined, buildGraphData, buildHierarchy, type GraphNode } from "../lib/graph";
import { currentPages, useLinkIndex } from "../stores/selectors";
import { useVault } from "../stores/vault";
import { useOpenVault } from "../stores/vaults";
import type { GraphSettings } from "../lib/types";
import { GraphCanvas } from "../components/GraphCanvas";
import { Segmented } from "../components/forms";
import { IconButton } from "../components/ui";
import { cx, ui } from "../lib/ui";

/** What clicking a node does, in the full graph and in the local one. */
export function openGraphNode(node: GraphNode) {
  const s = useVault.getState();
  if (node.kind === "note") s.openNote(node.id);
  else if (node.kind === "unresolved") void s.openByTitle(node.label, s.activeNoteId);
  else if (node.kind === "tag") s.openSearch(node.label);
  else if (node.kind === "attachment") s.openAttachment(node.id.slice(5));
}

export function GraphView() {
  const { index, notes } = useLinkIndex();
  const folders = useVault((s) => s.folders);
  const files = useVault((s) => s.attachments);
  const attachments = useMemo(() => Object.values(files), [files]);
  const activeId = useVault((s) => s.activeNoteId);
  const settings = useVault((s) => s.graph);
  const setGraph = useVault((s) => s.setGraph);
  const [filter, setFilter] = useState("");
  const [panelOpen, setPanelOpen] = useState(true);
  const [fitSignal, setFitSignal] = useState(0);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const structureVersion = useVault((s) => s.structureVersion);
  const root = useOpenVault()?.name;
  const { mode } = settings;

  const linked = useMemo(() => {
    const pages = currentPages();
    if (mode === "mentions") return buildGraphData(Object.values(notes), folders, index, { ...settings, attachments, pages, search: filter });
    if (mode === "both") return buildCombined(Object.values(notes), folders, index, { ...settings, pages, search: filter, collapsed, root });
    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, notes, folders, index, settings, filter, collapsed, root, attachments, structureVersion]);
  // The hierarchy alone only changes with titles and folders, not with typing
  const tree = useMemo(
    () => (mode === "hierarchy" ? buildHierarchy(Object.values(useVault.getState().notes), folders, { search: filter, collapsed, root }) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mode, structureVersion, folders, filter, collapsed, root],
  );
  const data = (linked ?? tree)!;
  const count = (kind: string) => data.nodes.filter((n) => n.kind === kind).length;
  const mentions = data.links.filter((l) => l.kind === "mention").length;
  const stats = [
    mode !== "mentions" && plural(count("folder"), "folder"),
    plural(count("note"), "note"),
    mode !== "hierarchy" && plural(mentions, "link"),
  ].filter(Boolean);

  const onNodeClick = (node: GraphNode) => {
    if (node.kind === "root") return;
    if (node.kind !== "folder") return openGraphNode(node);
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (!next.delete(node.id)) next.add(node.id);
      return next;
    });
  };

  return (
    <div className="relative min-h-0 flex-1 bg-bg">
      <GraphCanvas
        data={data}
        activeId={activeId}
        colorByFolder={settings.colorByFolder}
        repel={settings.repel}
        linkDistance={settings.linkDistance}
        fitKey={`${mode}:${fitSignal}`}
        onNodeClick={onNodeClick}
      />
      <div className="absolute top-3 left-4">
        <Segmented
          label="Graph"
          value={mode}
          onChange={(m) => setGraph({ mode: m })}
          options={[
            { value: "mentions", label: "Mentions" },
            { value: "hierarchy", label: "Hierarchy" },
            { value: "both", label: "Both" },
          ]}
        />
      </div>

      <div className={cx(ui.popover, "absolute top-3 right-3 w-72 text-[14px]")}>
        <div className="flex items-center gap-1 p-1.5">
          <label className={cx(ui.field, "min-w-0 flex-1")}>
            <MagnifyingGlass className="size-3.5" />
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder={mode === "mentions" ? "Filter notes…" : "Filter notes and folders…"}
              aria-label="Filter the graph"
              className={ui.input}
            />
          </label>
          <IconButton icon={Crosshair} label="Fit to screen" onClick={() => setFitSignal((n) => n + 1)} />
          <IconButton icon={SlidersHorizontal} label="Display options" active={panelOpen} onClick={() => setPanelOpen(!panelOpen)} />
        </div>
        {panelOpen && (
          <div className="space-y-2.5 border-t border-line px-3 pt-2.5 pb-3">
            {mode !== "hierarchy" && (
              <>
                <Toggle label="Tags" checked={settings.showTags} onChange={(v) => setGraph({ showTags: v })} />
                <Toggle label="Notes that don't exist yet" checked={settings.showUnresolved} onChange={(v) => setGraph({ showUnresolved: v })} />
                <Toggle label="Attachments" checked={settings.showAttachments} onChange={(v) => setGraph({ showAttachments: v })} />
              </>
            )}
            {mode === "mentions" && <Toggle label="Notes without links" checked={settings.showOrphans} onChange={(v) => setGraph({ showOrphans: v })} />}
            <Toggle label="Colour by folder" checked={settings.colorByFolder} onChange={(v) => setGraph({ colorByFolder: v })} />
            <Slider label="Repel force" value={settings.repel} min={40} max={600} onChange={(repel) => setGraph({ repel })} />
            <Slider label="Link distance" value={settings.linkDistance} min={20} max={220} onChange={(linkDistance) => setGraph({ linkDistance })} />
            {mode !== "mentions" && (
              <p className="text-[13px] leading-relaxed text-muted">
                {mode === "both" ? "Click a folder to fold it. The links of the notes inside then end at the folder." : "Click a folder to fold or unfold it."}
              </p>
            )}
          </div>
        )}
      </div>

      <div className="pointer-events-none absolute bottom-3 left-4 space-y-1.5 text-[13px] text-muted">
        {mode !== "mentions" && <Legend both={mode === "both"} />}
        <p>
          {stats.join(" · ")} · scroll to zoom, drag to move, double-click to fit
        </p>
      </div>
    </div>
  );
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** What the shapes and lines mean, drawn the way the canvas draws them. */
function Legend({ both }: { both: boolean }) {
  return (
    <ul className="flex items-center gap-4 text-soft" aria-label="Legend">
      <li className="flex items-center gap-1.5">
        <svg viewBox="0 0 10 10" className="size-2.5" aria-hidden="true">
          <rect width="10" height="10" rx="2" fill="currentColor" />
        </svg>
        Folder
      </li>
      <li className="flex items-center gap-1.5">
        <svg viewBox="0 0 10 10" className="size-2.5" aria-hidden="true">
          <circle cx="5" cy="5" r="5" fill="currentColor" />
        </svg>
        Note
      </li>
      {both && (
        <>
          <li className="flex items-center gap-1.5">
            <svg viewBox="0 0 20 2" className="h-0.5 w-5" aria-hidden="true">
              <line x1="0" y1="1" x2="20" y2="1" stroke="currentColor" strokeWidth="2" />
            </svg>
            Mentions
          </li>
          <li className="flex items-center gap-1.5">
            <svg viewBox="0 0 20 2" className="h-0.5 w-5" aria-hidden="true">
              <line x1="0" y1="1" x2="20" y2="1" stroke="currentColor" strokeWidth="2" strokeDasharray="4 3" />
            </svg>
            Inside a folder
          </li>
        </>
      )}
    </ul>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 text-[14px] text-soft">
      {label}
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={cx("relative h-[18px] w-8 shrink-0 rounded-full transition-colors", checked ? "bg-brand" : "bg-line-strong")}
      >
        <span className={cx("absolute top-0.5 left-0.5 size-3.5 rounded-full bg-white transition-transform", checked && "translate-x-3.5")} />
      </button>
    </label>
  );
}

function Slider({ label, value, min, max, onChange }: { label: string; value: GraphSettings["repel"]; min: number; max: number; onChange: (v: number) => void }) {
  return (
    <label className="block text-[14px] text-soft">
      <span className="flex justify-between">
        {label}
        <span className="font-mono text-[13px] text-muted tabular-nums">{value}</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="mt-1 w-full accent-[var(--ink-brand)]"
      />
    </label>
  );
}
