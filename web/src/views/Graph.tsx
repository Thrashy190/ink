import { Crosshair, MagnifyingGlass, Plus, SlidersHorizontal, X } from "@phosphor-icons/react";
import { useCallback, useMemo, useRef, useState } from "react";
import { buildCombined, buildGraphData, buildHierarchy, type GraphGroup, type GraphNode, groupColors } from "../lib/graph";
import { PALETTE } from "../lib/palette";
import { currentPages, graphDestination, useLinkIndex } from "../stores/selectors";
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
  else if (node.kind === "planner") void s.openByTitle(node.target ?? node.label, s.activeNoteId);
}

export function GraphView() {
  const { index, notes } = useLinkIndex();
  const folders = useVault((s) => s.folders);
  const files = useVault((s) => s.attachments);
  const attachments = useMemo(() => Object.values(files), [files]);
  const activeId = useVault((s) => s.activeNoteId);
  const local = useVault((s) => s.graph);
  const setGraph = useVault((s) => s.setGraph);
  // The vault's look, chosen by its owners: groups, and forces that win over each person's own
  const look = useVault((s) => s.settings.graph);
  const owner = useVault((s) => s.role === "owner" && !s.guest);
  const settings = useMemo(() => ({ ...local, repel: look?.repel || local.repel, linkDistance: look?.linkDistance || local.linkDistance }), [local, look]);
  const groups = useMemo(() => look?.groups ?? [], [look]);
  const saveLook = usePatchSaver((patch: Partial<NonNullable<typeof look>>) => {
    const current = useVault.getState().settings.graph ?? { groups: [], repel: 0, linkDistance: 0 };
    void useVault.getState().setSettings({ graph: { ...current, ...patch } });
  }, 400);
  const setForce = (patch: { repel?: number; linkDistance?: number }) => {
    setGraph(patch);
    if (owner) saveLook(patch);
  };
  const [filter, setFilter] = useState("");
  const [panelOpen, setPanelOpen] = useState(true);
  const [fitSignal, setFitSignal] = useState(0);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const structureVersion = useVault((s) => s.structureVersion);
  const root = useOpenVault()?.name;
  const { mode } = settings;

  const linked = useMemo(() => {
    const pages = currentPages();
    if (mode === "mentions") return buildGraphData(Object.values(notes), folders, index, { ...settings, attachments, pages, destination: graphDestination, search: filter });
    if (mode === "both") return buildCombined(Object.values(notes), folders, index, { ...settings, pages, destination: graphDestination, search: filter, collapsed, root });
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
  const colors = useMemo(() => groupColors(data.nodes, useVault.getState().notes, folders, groups), [data, folders, groups]);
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
        groupColors={colors}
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
            <Slider label="Repel force" value={settings.repel} min={40} max={600} disabled={!owner && !!look?.repel} onChange={(repel) => setForce({ repel })} />
            <Slider label="Link distance" value={settings.linkDistance} min={20} max={220} disabled={!owner && !!look?.linkDistance} onChange={(linkDistance) => setForce({ linkDistance })} />
            {owner && <p className="text-[12.5px] text-muted">The forces and groups are the vault's, for everyone in it.</p>}
            <Groups groups={groups} editable={owner} onChange={(g) => {
              useVault.setState((s) => ({ settings: { ...s.settings, graph: { ...(s.settings.graph ?? { repel: 0, linkDistance: 0 }), groups: g } } }));
              saveLook({ groups: g.filter((x) => x.query.trim()) });
            }} />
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

function Slider(props: { label: string; value: GraphSettings["repel"]; min: number; max: number; disabled?: boolean; onChange: (v: number) => void }) {
  const { label, value, min, max, disabled, onChange } = props;
  return (
    <label className={cx("block text-[14px] text-soft", disabled && "opacity-60")} title={disabled ? "Chosen by the vault's owners" : undefined}>
      <span className="flex justify-between">
        {label}
        <span className="font-mono text-[13px] text-muted tabular-nums">{value}</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        className="mt-1 w-full accent-[var(--ink-brand)]"
      />
    </label>
  );
}

/** Groups that colour the notes and folders they match, in order: the first one wins. */
function Groups({ groups, editable, onChange }: { groups: GraphGroup[]; editable: boolean; onChange: (g: GraphGroup[]) => void }) {
  if (!editable && !groups.length) return null;
  return (
    <div className="grid gap-1.5 border-t border-line pt-2.5">
      <span className="text-[14px] text-soft">Groups</span>
      {groups.map((g, i) => (
        <div key={i} className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={!editable}
            aria-label="Colour: click for the next one"
            title="Click for the next colour"
            onClick={() => onChange(groups.map((x, j) => (j === i ? { ...x, color: PALETTE[(PALETTE.indexOf(x.color) + 1) % PALETTE.length] } : x)))}
            className="size-5 shrink-0 rounded-full transition-transform enabled:hover:scale-110"
            style={{ background: g.color }}
          />
          <input
            aria-label="Search"
            value={g.query}
            readOnly={!editable}
            placeholder="folder:Projects, or words of titles"
            onChange={(e) => onChange(groups.map((x, j) => (j === i ? { ...x, query: e.target.value } : x)))}
            className={cx(ui.textField, "h-7 text-[13px]")}
          />
          {editable && <IconButton icon={X} label="Remove the group" onClick={() => onChange(groups.filter((_, j) => j !== i))} />}
        </div>
      ))}
      {editable && groups.length < 20 && (
        <button type="button" className={cx(ui.quiet, "justify-self-start")} onClick={() => onChange([...groups, { query: "", color: PALETTE[groups.length % PALETTE.length] }])}>
          <Plus className="size-4" /> Group
        </button>
      )}
    </div>
  );
}

/** Saves patches a moment after the last one, all of them together. */
function usePatchSaver<P extends object>(save: (patch: P) => void, ms: number) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pending = useRef<P | null>(null);
  const latest = useRef(save);
  latest.current = save;
  return useCallback(
    (patch: P) => {
      pending.current = { ...(pending.current ?? {}), ...patch } as P;
      clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        const all = pending.current!;
        pending.current = null;
        latest.current(all);
      }, ms);
    },
    [ms],
  );
}
