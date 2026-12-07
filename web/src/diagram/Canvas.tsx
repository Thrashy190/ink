// The diagram editor, in its own chunk (React Flow is loaded only where a diagram is drawn or shown). Shown, a drawing
// fits its space; edited, it has the shapes to add on the left, what is chosen on the right, and the keys of a drawing
// tool: undo and redo, copy, paste and duplicate, delete, select all, move with the arrows.
import "@xyflow/react/dist/base.css";
import "./diagram.css";
import {
  Background,
  BackgroundVariant,
  ConnectionMode,
  Controls,
  type Connection,
  type InternalNode,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  addEdge,
  reconnectEdge,
  useEdgesState,
  useNodesState,
  useReactFlow,
  useViewport,
  ViewportPortal,
} from "@xyflow/react";
import { type DragEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { newId } from "../lib/folders";
import { type Drawing, type LineEdge, type ShapeKind, type ShapeNode, SIZES, fromFlow, newShape, parentsFirst, toFlow } from "./drawing";
import { customId, iconRatio, iconSize } from "./customIcons";
import { LineView } from "./edges";
import { Inspector } from "./Inspector";
import { guideFor } from "./guides";
import { DiagramContext, ShapeView } from "./nodes";
import { Palette } from "./Palette";

const nodeTypes = { shape: ShapeView };
const edgeTypes = { line: LineView };
const GRID = 10;
const snap = (n: number) => Math.round(n / GRID) * GRID;

export interface CanvasProps {
  drawing: Drawing;
  /** Drawn on: shapes to add, handles, keys. Otherwise shown, fitted to its space. */
  editable: boolean;
  /** Shown inside a note: the page scrolls past it instead of zooming it. */
  still?: boolean;
  /** Each change, once done (a shape let go, a label typed), with the whole drawing. */
  onChange?: (d: Drawing) => void;
}

export default function DiagramCanvas(props: CanvasProps) {
  return (
    <ReactFlowProvider>
      <Flow {...props} />
    </ReactFlowProvider>
  );
}

/** The absolute box of a shape on the canvas. */
function box(n: InternalNode<ShapeNode> | undefined) {
  if (!n) return null;
  const { x, y } = n.internals.positionAbsolute;
  return { x, y, w: n.measured.width ?? n.width ?? 0, h: n.measured.height ?? n.height ?? 0 };
}

function Flow({ drawing, editable, still, onChange }: CanvasProps) {
  const initial = useMemo(() => toFlow(drawing), [drawing]);
  const [nodes, setNodes, onNodesChange] = useNodesState<ShapeNode>(initial.nodes);
  // Lines up a shape being dragged with the edges and middles of the others, and shows where
  const [guides, setGuides] = useState<{ x?: number; y?: number }>({});
  const [edges, setEdges, onEdgesChange] = useEdgesState<LineEdge>(initial.edges);
  const flow = useReactFlow<ShapeNode, LineEdge>();
  const wrapper = useRef<HTMLDivElement>(null);

  // Shown, a drawing follows what it is given (someone else saved it)
  useEffect(() => {
    if (editable) return;
    setNodes(initial.nodes);
    setEdges(initial.edges);
    requestAnimationFrame(() => void flow.fitView({ padding: 0.12, maxZoom: 1 }));
  }, [initial, editable, setNodes, setEdges, flow]);

  // The history: each change done is a drawing; undo and redo step through them
  const now = useRef({ nodes, edges });
  now.current = { nodes, edges };
  const history = useRef({ past: [] as Drawing[], current: drawing, future: [] as Drawing[] });
  const commit = useCallback(() => {
    setTimeout(() => {
      const next = fromFlow(now.current.nodes, now.current.edges);
      const h = history.current;
      if (JSON.stringify(next) === JSON.stringify(h.current)) return;
      h.past = [...h.past.slice(-99), h.current];
      h.current = next;
      h.future = [];
      onChange?.(next);
    });
  }, [onChange]);
  const restore = useCallback(
    (d: Drawing) => {
      const f = toFlow(d);
      setNodes(f.nodes);
      setEdges(f.edges);
      history.current.current = d;
      onChange?.(d);
    },
    [onChange, setNodes, setEdges],
  );
  const undo = useCallback(() => {
    const h = history.current;
    const back = h.past.pop();
    if (!back) return;
    h.future.push(h.current);
    restore(back);
  }, [restore]);
  const redo = useCallback(() => {
    const h = history.current;
    const forth = h.future.pop();
    if (!forth) return;
    h.past.push(h.current);
    restore(forth);
  }, [restore]);

  /** The deepest container under a point, other than skip and what is inside it. */
  const containerAt = useCallback(
    (x: number, y: number, skip?: string) => {
      const inside = (id: string): boolean => {
        for (let p: string | undefined = id; p; p = flow.getNode(p)?.parentId) if (p === skip) return true;
        return false;
      };
      let best: { id: string; area: number } | null = null;
      for (const n of flow.getNodes()) {
        if (n.data.kind !== "container" || (skip && inside(n.id))) continue;
        const b = box(flow.getInternalNode(n.id));
        if (b && x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h && (!best || b.w * b.h < best.area)) best = { id: n.id, area: b.w * b.h };
      }
      return best?.id;
    },
    [flow],
  );

  /** Puts each shape let go in the container under its middle, or out of any. */
  const settle = useCallback(
    (moved: ShapeNode[]) => {
      setNodes((all) => {
        let changed = false;
        const next = all.map((n) => {
          if (!moved.some((m) => m.id === n.id)) return n;
          const b = box(flow.getInternalNode(n.id));
          if (!b) return n;
          const parent = containerAt(b.x + b.w / 2, b.y + b.h / 2, n.id);
          if (parent === n.parentId) return n;
          changed = true;
          const p = parent ? box(flow.getInternalNode(parent)) : null;
          return { ...n, parentId: parent, position: { x: b.x - (p?.x ?? 0), y: b.y - (p?.y ?? 0) } };
        });
        return changed ? parentsFirst(next) : all;
      });
      commit();
    },
    [flow, containerAt, setNodes, commit],
  );

  /** Adds a shape where it was dropped, or in the middle of what is on screen, chosen and ready to be labelled. */
  const place = useCallback(
    (kind: ShapeKind, icon: string | undefined, at: { x: number; y: number } | undefined, size: { w: number; h: number }) => {
      const r = wrapper.current!.getBoundingClientRect();
      const middle = at ?? flow.screenToFlowPosition({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
      let x = snap(middle.x - size.w / 2);
      let y = snap(middle.y - size.h / 2);
      // Not on top of one added there before: a step down and to the side
      const taken = (px: number, py: number) => flow.getNodes().some((n) => {
        const b = box(flow.getInternalNode(n.id));
        return !!b && n.data.kind !== "container" && Math.abs(b.x - px) < GRID * 2 && Math.abs(b.y - py) < GRID * 2;
      });
      for (let i = 0; !at && i < 20 && taken(x, y); i++) (x += GRID * 3), (y += GRID * 3);
      const parent = containerAt(middle.x, middle.y);
      const p = parent ? box(flow.getInternalNode(parent)) : null;
      const id = newId();
      const node: ShapeNode = {
        id,
        type: "shape",
        position: { x: x - (p?.x ?? 0), y: y - (p?.y ?? 0) },
        width: size.w,
        height: size.h,
        parentId: parent,
        zIndex: kind === "container" ? -100 : 0,
        selected: true,
        data: newShape(kind, icon),
      };
      setNodes((all) => parentsFirst([...all.map((n) => (n.selected ? { ...n, selected: false } : n)), node]));
      setEdges((all) => all.map((e) => (e.selected ? { ...e, selected: false } : e)));
      commit();
      if (kind !== "icon") setTimeout(() => window.dispatchEvent(new CustomEvent("ink-diagram-label", { detail: id })), 30);
    },
    [flow, containerAt, setNodes, setEdges, commit],
  );
  // An added icon takes its image's own shape, so a square one is square and lines meet its edges
  const add = useCallback(
    (kind: ShapeKind, icon?: string, at?: { x: number; y: number }) => {
      const custom = customId(icon);
      if (kind === "icon" && custom) void iconRatio(custom).then((ratio) => place(kind, icon, at, iconSize(ratio, SIZES.icon.w)));
      else place(kind, icon, at, SIZES[kind]);
    },
    [place],
  );

  const onConnect = useCallback(
    (c: Connection) => {
      if (c.source === c.target) return;
      setEdges((all) =>
        addEdge<LineEdge>({ ...c, id: newId(), type: "line", label: "", data: { route: "angled", arrows: "end", stroke: null, dashed: false } }, all),
      );
      commit();
    },
    [setEdges, commit],
  );

  // Copy, paste and duplicate keep what was chosen, with the lines between them, a step to the side
  const clipboard = useRef<{ nodes: ShapeNode[]; edges: LineEdge[] } | null>(null);
  const paste = useCallback(
    (from: { nodes: ShapeNode[]; edges: LineEdge[] }) => {
      const ids = new Map(from.nodes.map((n) => [n.id, newId()]));
      const nodes = from.nodes.map((n) => ({
        ...n,
        id: ids.get(n.id)!,
        parentId: n.parentId && ids.has(n.parentId) ? ids.get(n.parentId) : n.parentId,
        position: n.parentId && ids.has(n.parentId) ? n.position : { x: n.position.x + 2 * GRID, y: n.position.y + 2 * GRID },
        selected: true,
      }));
      const edges = from.edges.filter((e) => ids.has(e.source) && ids.has(e.target)).map((e) => ({ ...e, id: newId(), source: ids.get(e.source)!, target: ids.get(e.target)!, selected: false }));
      setNodes((all) => parentsFirst([...all.map((n) => ({ ...n, selected: false })), ...nodes]));
      setEdges((all) => [...all.map((e) => ({ ...e, selected: false })), ...edges]);
      clipboard.current = { nodes, edges };
      commit();
    },
    [setNodes, setEdges, commit],
  );
  const chosen = useCallback(() => {
    const picked = now.current.nodes.filter((n) => n.selected);
    // A container comes with what is inside it
    const ids = new Set(picked.map((n) => n.id));
    for (let grew = true; grew; ) {
      grew = false;
      for (const n of now.current.nodes) if (n.parentId && ids.has(n.parentId) && !ids.has(n.id)) (ids.add(n.id), (grew = true));
    }
    return { nodes: now.current.nodes.filter((n) => ids.has(n.id)), edges: now.current.edges.filter((e) => ids.has(e.source) && ids.has(e.target)) };
  }, []);

  // The keys of a drawing tool, while the editor is on screen and nothing is being typed
  useEffect(() => {
    if (!editable) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select, [contenteditable=true]") || !wrapper.current?.isConnected) return;
      // Only while the editor is the open view or in the open dialog: not under another dialog
      if (document.querySelector('[role="dialog"]') && !wrapper.current.closest('[role="dialog"]')) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (mod && key === "z") {
        e.preventDefault();
        return e.shiftKey ? redo() : undo();
      }
      if (mod && key === "y") return (e.preventDefault(), redo());
      if (mod && key === "a") {
        e.preventDefault();
        setNodes((all) => all.map((n) => ({ ...n, selected: true })));
        return setEdges((all) => all.map((x) => ({ ...x, selected: true })));
      }
      if (mod && key === "c") return void (clipboard.current = chosen());
      if (mod && key === "v" && clipboard.current) return (e.preventDefault(), paste(clipboard.current));
      if (mod && key === "d") return (e.preventDefault(), paste(chosen()));
      const picked = now.current.nodes.filter((n) => n.selected);
      if ((key === "enter" || key === "f2") && !mod) {
        const one = picked.length === 1 ? picked[0].id : now.current.edges.filter((x) => x.selected).length === 1 ? now.current.edges.find((x) => x.selected)!.id : null;
        if (one) (e.preventDefault(), window.dispatchEvent(new CustomEvent("ink-diagram-label", { detail: one })));
        return;
      }
      const step = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[key];
      if (step && picked.length) {
        e.preventDefault();
        const by = e.shiftKey ? GRID * 2 : 1;
        setNodes((all) => all.map((n) => (n.selected ? { ...n, position: { x: n.position.x + step[0] * by, y: n.position.y + step[1] * by } } : n)));
        commit();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editable, undo, redo, paste, chosen, commit, setNodes, setEdges]);

  const onDrop = (e: DragEvent) => {
    const raw = e.dataTransfer.getData("application/x-ink-shape");
    if (!raw) return;
    e.preventDefault();
    const { kind, icon } = JSON.parse(raw) as { kind: ShapeKind; icon?: string };
    add(kind, icon, flow.screenToFlowPosition({ x: e.clientX, y: e.clientY }));
  };

  const context = useMemo(() => ({ editable, commit }), [editable, commit]);
  const picked = nodes.filter((n) => n.selected);
  const pickedLines = edges.filter((e) => e.selected);

  return (
    <DiagramContext.Provider value={context}>
      <div
        ref={wrapper}
        className="ink-diagram relative size-full"
        onDragOver={(e) => editable && e.dataTransfer.types.includes("application/x-ink-shape") && e.preventDefault()}
        onDrop={onDrop}
      >
        <ReactFlow<ShapeNode, LineEdge>
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={(changes) => {
            const moves = changes.getByType("position");
            const drag = moves.length === 1 && moves[0].dragging && moves[0].position ? moves[0] : null;
            if (drag?.position) {
              const node = flow.getInternalNode(drag.id);
              const parent = node?.parentId ? flow.getInternalNode(node.parentId) : undefined;
              const origin = parent?.internals.positionAbsolute ?? { x: 0, y: 0 };
              const others = flow.getNodes().flatMap((n) => {
                if (n.id === drag.id || n.parentId === drag.id) return [];
                const b = box(flow.getInternalNode(n.id));
                return b ? [b] : [];
              });
              const at = { x: origin.x + drag.position.x, y: origin.y + drag.position.y, w: node?.measured.width ?? 0, h: node?.measured.height ?? 0 };
              const g = guideFor(at, others, 6 / flow.getZoom());
              drag.position = { x: drag.position.x + g.dx, y: drag.position.y + g.dy };
              setGuides({ x: g.x, y: g.y });
            } else if (guides.x !== undefined || guides.y !== undefined) setGuides({});
            onNodesChange(changes);
          }}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          onReconnect={(old, c) => {
            setEdges((all) => reconnectEdge(old, c, all));
            commit();
          }}
          onNodeDragStop={(_, __, moved) => {
            setGuides({});
            settle(moved);
          }}
          onDelete={() => commit()}
          connectionMode={ConnectionMode.Loose}
          // A container chosen stays under what is in it, which can still be clicked
          elevateNodesOnSelect={false}
          nodesDraggable={editable}
          nodesFocusable={editable}
          edgesFocusable={editable}
          nodesConnectable={editable}
          elementsSelectable={editable}
          edgesReconnectable={editable}
          deleteKeyCode={editable ? ["Backspace", "Delete"] : null}
          selectionKeyCode={editable ? "Shift" : null}
          multiSelectionKeyCode={editable ? ["Shift", "Meta", "Control"] : null}
          snapToGrid
          snapGrid={[GRID, GRID]}
          zoomOnScroll={!still}
          panOnScroll={false}
          preventScrolling={!still}
          zoomOnDoubleClick={false}
          // The label is under the pointer but lets it through, to the shape: double-clicking the shape writes on it
          onNodeDoubleClick={(_, node) => editable && window.dispatchEvent(new CustomEvent("ink-diagram-label", { detail: node.id }))}
          panOnDrag={still ? false : editable ? [1, 2] : true}
          selectionOnDrag={editable}
          minZoom={0.1}
          maxZoom={3}
          // A drawing fits its space, never larger than it is; an empty one starts at its size
          fitView={drawing.shapes.length > 0}
          fitViewOptions={{ padding: 0.12, maxZoom: 1 }}
          proOptions={{ hideAttribution: true }}
        >
          {editable && <Background variant={BackgroundVariant.Dots} gap={GRID * 2} size={1} color="var(--ink-line-strong)" />}
          {editable && <Guides {...guides} />}
          {!still && <Controls showInteractive={false} position="bottom-left" className="ink-diagram-controls" />}
          {editable && <MiniMap position="bottom-right" pannable zoomable className="ink-diagram-minimap" maskColor="color-mix(in srgb, var(--ink-bg) 70%, transparent)" nodeColor="var(--ink-line-strong)" />}
        </ReactFlow>
        {editable && <Palette onAdd={(kind, icon) => add(kind, icon)} onUndo={undo} onRedo={redo} />}
        {editable && (picked.length > 0 || pickedLines.length > 0) && (
          <Inspector nodes={picked} edges={pickedLines} setNodes={setNodes} setEdges={setEdges} commit={commit} />
        )}
      </div>
    </DiagramContext.Provider>
  );
}

/** The lines a dragged shape is lined up on, across the whole canvas. */
function Guides({ x, y }: { x?: number; y?: number }) {
  const { zoom } = useViewport();
  const line = "pointer-events-none absolute bg-accent";
  return (
    <ViewportPortal>
      {x !== undefined && <div className={line} style={{ left: x, top: -1e5, height: 2e5, width: 1 / zoom }} />}
      {y !== undefined && <div className={line} style={{ top: y, left: -1e5, width: 2e5, height: 1 / zoom }} />}
    </ViewportPortal>
  );
}
