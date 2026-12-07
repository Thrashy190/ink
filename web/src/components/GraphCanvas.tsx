import {
  type ForceLink,
  type ForceManyBody,
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type Simulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3-force";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import type { GraphData, GraphNode, LinkKind } from "../lib/graph";
import { useTheme } from "../lib/theme";

interface SimNode extends SimulationNodeDatum, GraphNode {
  r: number;
}
interface SimLink extends SimulationLinkDatum<SimNode> {
  kind: LinkKind;
}

// Canvas cannot read CSS variables on every frame, so the tokens in styles.css are read once for each theme
const TOKENS = {
  bg: "bg",
  note: "graph-note",
  folder: "graph-folder",
  unresolved: "graph-unresolved",
  tag: "graph-tag",
  planner: "graph-planner",
  link: "graph-link",
  linkFaded: "graph-link-faded",
  /** Folder links beside mention links: dashed, so the two read apart. */
  folderLink: "graph-folder-link",
  accent: "accent",
  ring: "fg",
  label: "soft",
  labelStrong: "fg",
  labelMuted: "muted",
} as const;
type Colors = Record<keyof typeof TOKENS, string>;

const readColors = (): Colors => {
  const style = getComputedStyle(document.documentElement);
  return Object.fromEntries(Object.entries(TOKENS).map(([k, token]) => [k, style.getPropertyValue(`--ink-${token}`).trim()])) as Colors;
};

// Muted tones that sit beside the dark aqua without competing with it
const FOLDER_PALETTE = ["#c98f7e", "#9aa58c", "#c9a66e", "#8fa3b8", "#b38fa8", "#d1b59e", "#9b9fc4", "#a3869a", "#b5ad7e"];

const radius = (n: GraphNode) =>
  n.kind === "root"
    ? 8
    : n.kind === "folder"
      ? 5 + Math.min(Math.sqrt(n.degree + (n.collapsed ?? 0)) * 1.4, 6)
      : n.kind === "note"
        ? 4.5 + Math.min(Math.sqrt(n.degree) * 1.9, 11)
        : 3.5 + Math.min(Math.sqrt(n.degree), 4);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const ellipsis = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

interface Props {
  data: GraphData;
  activeId: string | null;
  colorByFolder?: boolean;
  /** Colours of the vault's groups, by node (lib/graph.ts groupColors); before those by folder. */
  groupColors?: Map<string, string>;
  repel?: number;
  linkDistance?: number;
  /** The small graph in the side panel: tighter fit and labels always on. */
  compact?: boolean;
  /** The view is fitted to the nodes again whenever this changes. */
  fitKey?: string | number;
  onNodeClick: (node: GraphNode) => void;
}

/**
 * A force-directed graph drawn on a canvas: drag nodes, drag the background to pan, scroll to zoom. Folders are
 * squares; when the graph has both kinds of links, the ones from a folder to what it holds are dashed.
 */
export function GraphCanvas({ data, activeId, colorByFolder = false, groupColors, repel = 180, linkDistance = 70, compact = false, fitKey, onNodeClick }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const simRef = useRef<Simulation<SimNode, SimLink> | null>(null);
  const st = useRef({
    nodes: [] as SimNode[],
    links: [] as SimLink[],
    byId: new Map<string, SimNode>(),
    neighbors: new Map<string, Set<string>>(),
    groupColor: new Map<string, string>(),
    /** Both kinds of links are drawn, so folder links are dashed. */
    mixed: false,
    transform: { x: 0, y: 0, k: 1 },
    size: { w: 0, h: 0 },
    hover: null as SimNode | null,
    needsFit: true,
    /** The user panned or zoomed since the last fit, so leave the view alone. */
    moved: false,
    fitKey: undefined as Props["fitKey"],
    frame: 0,
    drag: null as null | { mode: "pan" | "node"; node?: SimNode; x: number; y: number; moved: boolean },
  }).current;
  const props = useRef({ activeId, colorByFolder, groupColors, compact, onNodeClick });
  const shown = useTheme((s) => s.shown);
  const accent = useTheme((s) => s.accent);
  const colors = useRef<Colors | null>(null);
  useLayoutEffect(() => {
    props.current = { activeId, colorByFolder, groupColors, compact, onNodeClick };
  });

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const { w, h } = st.size;
    const dpr = window.devicePixelRatio || 1;
    const { x, y, k } = st.transform;
    const { activeId, colorByFolder, groupColors, compact } = props.current;
    const COLORS = (colors.current ??= readColors());
    const focus = st.hover;
    const near = focus ? st.neighbors.get(focus.id) : undefined;
    const touchesFocus = (l: SimLink) => l.source === focus || l.target === focus;
    // One stroke per style: mention links solid, folder links dashed when both kinds are drawn
    const strokeLinks = (lit: boolean, dashed: boolean) => {
      ctx.setLineDash(dashed ? [5 / k, 4 / k] : []);
      ctx.beginPath();
      for (const l of st.links) {
        if ((st.mixed && l.kind === "folder") !== dashed || (!!focus && touchesFocus(l)) !== lit) continue;
        const a = l.source as SimNode;
        const b = l.target as SimNode;
        ctx.moveTo(a.x!, a.y!);
        ctx.lineTo(b.x!, b.y!);
      }
      ctx.stroke();
    };

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * x, dpr * y);

    ctx.lineWidth = Math.max(1 / k, 0.7);
    ctx.strokeStyle = focus ? COLORS.linkFaded : COLORS.link;
    strokeLinks(false, false);
    if (st.mixed) {
      ctx.strokeStyle = focus ? COLORS.linkFaded : COLORS.folderLink;
      strokeLinks(false, true);
    }
    if (focus) {
      ctx.strokeStyle = COLORS.accent;
      ctx.lineWidth = Math.max(1.6 / k, 1);
      strokeLinks(true, false);
      if (st.mixed) strokeLinks(true, true);
    }
    ctx.setLineDash([]);

    for (const n of st.nodes) {
      const lit = !focus || n === focus || near?.has(n.id);
      ctx.globalAlpha = lit ? 1 : 0.22;
      const groupColor = groupColors?.get(n.id) ?? (colorByFolder && n.group ? st.groupColor.get(n.group) : undefined);
      ctx.fillStyle =
        n === focus || n.id === activeId || n.kind === "root"
          ? COLORS.accent
          : n.kind === "tag"
            ? COLORS.tag
            : n.kind === "planner"
              ? COLORS.planner
            : n.kind === "unresolved"
              ? COLORS.unresolved
              : n.kind === "folder"
                ? (groupColor ?? COLORS.folder)
                : (groupColor ?? COLORS.note);
      ctx.beginPath();
      if (n.kind === "folder" || n.kind === "root") {
        // Folders are squares, so they read apart from notes at a glance; a collapsed one is hollow
        const side = n.r * 1.7;
        ctx.roundRect(n.x! - side / 2, n.y! - side / 2, side, side, 2);
        if (n.collapsed !== undefined) {
          ctx.lineWidth = 1.6 / k;
          ctx.strokeStyle = ctx.fillStyle;
          ctx.fillStyle = COLORS.bg;
          ctx.fill();
          ctx.stroke();
        } else ctx.fill();
      } else if (n.kind === "planner") {
        // A page, a card or an event: a diamond, apart from notes' circles and folders' squares
        const r = n.r * 1.25;
        ctx.moveTo(n.x!, n.y! - r);
        ctx.lineTo(n.x! + r, n.y!);
        ctx.lineTo(n.x!, n.y! + r);
        ctx.lineTo(n.x! - r, n.y!);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.arc(n.x!, n.y!, n.r, 0, Math.PI * 2);
        ctx.fill();
      }
      if (n.id === activeId) {
        ctx.lineWidth = 2 / k;
        ctx.strokeStyle = COLORS.ring;
        ctx.stroke();
      }
    }

    // Labels in screen space, so they stay crisp; they fade in as you zoom.
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const size = compact ? 12 : 13;
    const regular = `${size}px "Geist Variable", system-ui, sans-serif`;
    // Folders are what a tree hangs from: their names stay readable a little further out, and are brighter
    const strong = `500 ${size}px "Geist Variable", system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    const zoomAlpha = compact ? 0.9 : clamp((k - 0.55) / 0.4, 0, 1);
    const folderAlpha = compact ? 0.9 : clamp((k - 0.3) / 0.35, 0, 1);
    for (const n of st.nodes) {
      const isFolder = n.kind === "folder" || n.kind === "root";
      const resting = isFolder ? folderAlpha : zoomAlpha;
      const highlighted = n === focus || near?.has(n.id) || n.id === activeId;
      const alpha = focus ? (highlighted ? 1 : resting * 0.15) : n.id === activeId ? 1 : resting;
      if (alpha < 0.03) continue;
      const sx = n.x! * k + x;
      const sy = (n.y! + n.r * (isFolder ? 0.85 : 1)) * k + y + 4;
      if (sx < -150 || sx > w + 150 || sy < -20 || sy > h + 20) continue;
      ctx.globalAlpha = alpha;
      ctx.font = isFolder ? strong : regular;
      ctx.fillStyle = isFolder ? COLORS.labelStrong : n.kind === "note" ? COLORS.label : COLORS.labelMuted;
      const label = ellipsis(n.label, compact ? 22 : 32);
      ctx.fillText(n.collapsed !== undefined ? `${label} · ${n.collapsed}` : label, sx, sy);
    }
    ctx.globalAlpha = 1;
  }, [st]);

  const requestDraw = useCallback(() => {
    if (!st.frame)
      st.frame = requestAnimationFrame(() => {
        st.frame = 0;
        draw();
      });
  }, [st, draw]);

  const fit = useCallback(() => {
    const { nodes, size } = st;
    if (!nodes.length || !size.w || !size.h) return;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const n of nodes) {
      minX = Math.min(minX, n.x! - n.r);
      maxX = Math.max(maxX, n.x! + n.r);
      minY = Math.min(minY, n.y! - n.r);
      maxY = Math.max(maxY, n.y! + n.r + 16);
    }
    const pad = st.size.w < 400 ? 28 : 70;
    const k = clamp(Math.min((size.w - pad * 2) / Math.max(maxX - minX, 1), (size.h - pad * 2) / Math.max(maxY - minY, 1)), 0.15, 1.8);
    st.transform = { k, x: size.w / 2 - ((minX + maxX) / 2) * k, y: size.h / 2 - ((minY + maxY) / 2) * k };
    st.needsFit = false;
    st.moved = false;
  }, [st]);

  // The simulation lives as long as the component.
  useEffect(() => {
    const sim = forceSimulation<SimNode, SimLink>()
      .force("link", forceLink<SimNode, SimLink>().id((d) => d.id))
      .force("charge", forceManyBody<SimNode>().distanceMax(700))
      .force("x", forceX<SimNode>(0).strength(0.05))
      .force("y", forceY<SimNode>(0).strength(0.05))
      .force("collide", forceCollide<SimNode>((d) => d.r + 4))
      .alphaDecay(0.028)
      .on("tick", requestDraw)
      .on("end", () => {
        // The local graph follows the open note: keep it framed as nodes come and go.
        if (props.current.compact && !st.moved) {
          fit();
          requestDraw();
        }
      });
    simRef.current = sim;
    return () => {
      sim.stop();
      cancelAnimationFrame(st.frame);
      st.frame = 0;
    };
  }, [st, requestDraw, fit]);

  useEffect(() => {
    const sim = simRef.current!;
    (sim.force("charge") as ForceManyBody<SimNode>).strength(-repel);
    (sim.force("link") as ForceLink<SimNode, SimLink>).distance(linkDistance);
    if (st.nodes.length) sim.alpha(Math.max(sim.alpha(), 0.35)).restart();
  }, [st, repel, linkDistance]);

  // Rebuild only when nodes or links actually change, not on every keystroke.
  const signature = useMemo(
    () =>
      `${data.nodes.map((n) => `${n.id}:${n.label}:${n.degree}:${n.group}:${n.collapsed ?? ""}`).join("|")}#${data.links.map((l) => `${l.source}>${l.target}:${l.kind}`).join("|")}`,
    [data],
  );

  useEffect(() => {
    const sim = simRef.current!;
    const previous = st.byId;
    const nodes: SimNode[] = data.nodes.map((n) => {
      const old = previous.get(n.id);
      return { ...n, r: radius(n), x: old?.x, y: old?.y, vx: old?.vx, vy: old?.vy };
    });
    const byId = new Map(nodes.map((n) => [n.id, n]));
    // New nodes start next to a neighbour that already has a place
    for (const l of data.links) {
      const a = byId.get(l.source)!;
      const b = byId.get(l.target)!;
      if (a.x === undefined && b.x !== undefined) Object.assign(a, { x: b.x + Math.random() * 20 - 10, y: b.y! + Math.random() * 20 - 10 });
      if (b.x === undefined && a.x !== undefined) Object.assign(b, { x: a.x + Math.random() * 20 - 10, y: a.y! + Math.random() * 20 - 10 });
    }
    const neighbors = new Map<string, Set<string>>();
    for (const l of data.links) {
      (neighbors.get(l.source) ?? neighbors.set(l.source, new Set()).get(l.source)!).add(l.target);
      (neighbors.get(l.target) ?? neighbors.set(l.target, new Set()).get(l.target)!).add(l.source);
    }
    const groups = [...new Set(data.nodes.map((n) => n.group).filter((g): g is string => !!g))].sort();

    st.nodes = nodes;
    st.byId = byId;
    st.neighbors = neighbors;
    st.groupColor = new Map(groups.map((g, i) => [g, FOLDER_PALETTE[i % FOLDER_PALETTE.length]]));
    st.links = data.links.map((l) => ({ source: l.source, target: l.target, kind: l.kind }));
    st.mixed = st.links.some((l) => l.kind === "folder") && st.links.some((l) => l.kind === "mention");
    st.hover = st.hover ? (byId.get(st.hover.id) ?? null) : null;

    sim.nodes(nodes);
    (sim.force("link") as ForceLink<SimNode, SimLink>).links(st.links);

    const refit = previous.size === 0 || st.fitKey !== fitKey;
    st.fitKey = fitKey;
    if (refit) {
      // Let the layout settle before the first frame, then fit it to the view.
      sim.stop().alpha(1);
      sim.tick(previous.size === 0 ? 160 : 90);
      st.needsFit = true;
      fit();
      sim.alpha(0.12).restart();
    } else {
      sim.alpha(0.4).restart();
    }
    requestDraw();
    // `data` is read through `signature`, so a new object with the same graph doesn't restart the layout.
  }, [signature, fitKey, st, fit, requestDraw]);

  useEffect(() => requestDraw(), [activeId, colorByFolder, groupColors, requestDraw]);
  useEffect(() => {
    colors.current = readColors();
    requestDraw();
  }, [shown, accent, requestDraw]);

  useEffect(() => {
    const wrap = wrapRef.current!;
    const canvas = canvasRef.current!;
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      const dpr = window.devicePixelRatio || 1;
      const old = st.size;
      st.size = { w: width, h: height };
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      if (st.needsFit) fit();
      else if (old.w) {
        st.transform.x += (width - old.w) / 2;
        st.transform.y += (height - old.h) / 2;
      }
      draw();
    });
    ro.observe(wrap);

    // React's wheel handler is passive, and zooming has to stop the page from scrolling.
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const t = st.transform;
      const k = clamp(t.k * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016)), 0.08, 6);
      st.transform = { k, x: sx - (sx - t.x) * (k / t.k), y: sy - (sy - t.y) * (k / t.k) };
      st.moved = true;
      requestDraw();
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      ro.disconnect();
      canvas.removeEventListener("wheel", onWheel);
    };
  }, [st, fit, draw, requestDraw]);

  const locate = (e: { clientX: number; clientY: number }) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const { x, y, k } = st.transform;
    const wx = (sx - x) / k;
    const wy = (sy - y) / k;
    const found = simRef.current?.find(wx, wy, 30);
    const node = found && Math.hypot(found.x! - wx, found.y! - wy) <= found.r + 5 / k ? found : null;
    return { sx, sy, wx, wy, node };
  };

  const setCursor = (c: string) => {
    if (canvasRef.current) canvasRef.current.style.cursor = c;
  };

  return (
    <div ref={wrapRef} className="relative h-full w-full overflow-hidden">
      <canvas
        ref={canvasRef}
        className="absolute inset-0 touch-none"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          const { sx, sy, node } = locate(e);
          if (node) {
            node.fx = node.x;
            node.fy = node.y;
          }
          st.drag = { mode: node ? "node" : "pan", node: node ?? undefined, x: sx, y: sy, moved: false };
          if (!node) setCursor("grabbing");
        }}
        onPointerMove={(e) => {
          const { sx, sy, wx, wy, node } = locate(e);
          const drag = st.drag;
          if (!drag) {
            if (node !== st.hover) {
              st.hover = node;
              setCursor(node ? "pointer" : "default");
              requestDraw();
            }
            return;
          }
          if (!drag.moved && Math.hypot(sx - drag.x, sy - drag.y) < 3) return;
          if (drag.mode === "node" && drag.node) {
            if (!drag.moved) simRef.current?.alphaTarget(0.3).restart();
            drag.node.fx = wx;
            drag.node.fy = wy;
          } else {
            st.transform.x += sx - drag.x;
            st.transform.y += sy - drag.y;
            st.moved = true;
            drag.x = sx;
            drag.y = sy;
            requestDraw();
          }
          drag.moved = true;
        }}
        onPointerUp={() => {
          const drag = st.drag;
          st.drag = null;
          setCursor(st.hover ? "pointer" : "default");
          if (!drag?.node) return;
          if (drag.mode === "node") {
            simRef.current?.alphaTarget(0);
            drag.node.fx = null;
            drag.node.fy = null;
          }
          if (!drag.moved) props.current.onNodeClick(drag.node);
        }}
        onPointerLeave={() => {
          if (st.drag || !st.hover) return;
          st.hover = null;
          requestDraw();
        }}
        onDoubleClick={(e) => {
          if (locate(e).node) return;
          fit();
          requestDraw();
        }}
      />
    </div>
  );
}
