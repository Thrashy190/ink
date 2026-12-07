// A diagram's drawing as Ink keeps it (the doc of a diagram on the server, which does not look into it): shapes,
// containers that carry what is inside them, and lines between them. The editor works on React Flow's nodes and
// edges; toFlow and fromFlow turn one into the other.
import type { Edge, Node } from "@xyflow/react";

export type ShapeKind = "box" | "rounded" | "circle" | "diamond" | "cylinder" | "cloud" | "hexagon" | "text" | "container" | "icon";
export type Route = "straight" | "angled" | "curved";
export type Arrows = "end" | "start" | "both" | "none";
export type TextSize = "small" | "medium" | "large";

/** A shape, container or icon. Colours are of the palette; fill null is the surface's, "none" none at all; stroke null
 * is the theme's line. Positions are inside the parent container, when there is one. */
export interface DrawnShape {
  id: string;
  kind: ShapeKind;
  x: number;
  y: number;
  w: number;
  h: number;
  parentId?: string;
  label: string;
  fill: string | null;
  stroke: string | null;
  dashed: boolean;
  size: TextSize;
  /** For an icon, and optionally a container: the name of one of diagram/icons.ts. */
  icon?: string;
}

/** A line from one side of a shape to one of another. */
export interface DrawnLine {
  id: string;
  source: string;
  target: string;
  sourceSide: Side;
  targetSide: Side;
  route: Route;
  arrows: Arrows;
  label: string;
  stroke: string | null;
  dashed: boolean;
}

export type Side = "t" | "r" | "b" | "l";

export interface Drawing {
  version: 1;
  shapes: DrawnShape[];
  lines: DrawnLine[];
}

export const emptyDrawing = (): Drawing => ({ version: 1, shapes: [], lines: [] });

/** The size a new shape of each kind starts with. */
export const SIZES: Record<ShapeKind, { w: number; h: number }> = {
  box: { w: 160, h: 72 },
  rounded: { w: 160, h: 72 },
  circle: { w: 96, h: 96 },
  diamond: { w: 130, h: 100 },
  cylinder: { w: 110, h: 100 },
  cloud: { w: 180, h: 110 },
  hexagon: { w: 150, h: 84 },
  text: { w: 160, h: 40 },
  container: { w: 400, h: 260 },
  icon: { w: 64, h: 64 },
};

/** How wide an icon's label below it is, at least: the icon's own width when it is wider. */
export const ICON_LABEL = 160;

export const SHAPE_NAMES: Record<ShapeKind, string> = {
  box: "Box",
  rounded: "Rounded box",
  circle: "Circle",
  diamond: "Diamond",
  cylinder: "Database",
  cloud: "Cloud",
  hexagon: "Hexagon",
  text: "Text",
  container: "Container",
  icon: "Icon",
};

export type ShapeData = Omit<DrawnShape, "id" | "x" | "y" | "w" | "h" | "parentId">;
export type ShapeNode = Node<ShapeData, "shape">;
export type LineData = Pick<DrawnLine, "route" | "arrows" | "stroke" | "dashed">;
export type LineEdge = Edge<LineData, "line">;

/** A drawing from the server, which may be empty ({}) or come from a newer Ink: what can be read of it. */
export function readDrawing(doc: Record<string, unknown> | undefined): Drawing {
  const all = Array.isArray(doc?.shapes) ? (doc.shapes as DrawnShape[]) : [];
  const lines = Array.isArray(doc?.lines) ? (doc.lines as DrawnLine[]) : [];
  // Only the shapes it can draw, and what refers to them
  const shapes = all.filter((s) => s && typeof s.id === "string" && s.kind in SIZES);
  const ids = new Set(shapes.map((s) => s.id));
  return {
    version: 1,
    shapes: shapes.map((s) => ({ ...s, parentId: s.parentId && ids.has(s.parentId) ? s.parentId : undefined })),
    lines: lines.filter((l) => l && ids.has(l.source) && ids.has(l.target)),
  };
}

/** Containers go behind the lines; inside one another, deeper ones in front. */
const depth = (s: DrawnShape, byId: Map<string, DrawnShape>) => {
  let d = 0;
  for (let p = s.parentId; p && d < 50; p = byId.get(p)?.parentId) d++;
  return d;
};

/** Parents come before what is inside them, as React Flow wants. */
export function parentsFirst<T extends { id: string; parentId?: string }>(items: T[]): T[] {
  const byId = new Map(items.map((i) => [i.id, i]));
  const out: T[] = [];
  const placed = new Set<string>();
  const place = (item: T, seen: Set<string>) => {
    if (placed.has(item.id) || seen.has(item.id)) return;
    seen.add(item.id);
    const parent = item.parentId ? byId.get(item.parentId) : undefined;
    if (parent) place(parent, seen);
    placed.add(item.id);
    out.push(item);
  };
  for (const item of items) place(item, new Set());
  return out;
}

export function toFlow(d: Drawing): { nodes: ShapeNode[]; edges: LineEdge[] } {
  const byId = new Map(d.shapes.map((s) => [s.id, s]));
  const nodes = parentsFirst(d.shapes).map(
    (s): ShapeNode => ({
      id: s.id,
      type: "shape",
      position: { x: s.x, y: s.y },
      width: s.w,
      height: s.h,
      parentId: s.parentId,
      zIndex: s.kind === "container" ? -100 + depth(s, byId) : 0,
      data: { kind: s.kind, label: s.label, fill: s.fill, stroke: s.stroke, dashed: s.dashed, size: s.size, icon: s.icon },
    }),
  );
  const edges = d.lines.map(
    (l): LineEdge => ({
      id: l.id,
      type: "line",
      source: l.source,
      target: l.target,
      sourceHandle: l.sourceSide,
      targetHandle: l.targetSide,
      label: l.label,
      data: { route: l.route, arrows: l.arrows, stroke: l.stroke, dashed: l.dashed },
    }),
  );
  return { nodes, edges };
}

const round = (n: number) => Math.round(n * 10) / 10;

export function fromFlow(nodes: ShapeNode[], edges: LineEdge[]): Drawing {
  return {
    version: 1,
    shapes: nodes.map((n) => ({
      id: n.id,
      kind: n.data.kind,
      x: round(n.position.x),
      y: round(n.position.y),
      w: round(n.width ?? n.measured?.width ?? SIZES[n.data.kind].w),
      h: round(n.height ?? n.measured?.height ?? SIZES[n.data.kind].h),
      ...(n.parentId ? { parentId: n.parentId } : {}),
      label: n.data.label,
      fill: n.data.fill,
      stroke: n.data.stroke,
      dashed: n.data.dashed,
      size: n.data.size,
      ...(n.data.icon ? { icon: n.data.icon } : {}),
    })),
    lines: edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      sourceSide: (e.sourceHandle ?? "r") as Side,
      targetSide: (e.targetHandle ?? "l") as Side,
      route: e.data?.route ?? "angled",
      arrows: e.data?.arrows ?? "end",
      label: typeof e.label === "string" ? e.label : "",
      stroke: e.data?.stroke ?? null,
      dashed: e.data?.dashed ?? false,
    })),
  };
}

/** A new shape's data, before it gets a place. */
export function newShape(kind: ShapeKind, icon?: string): ShapeData {
  return {
    kind,
    label: kind === "text" ? "Text" : kind === "container" ? "Container" : kind === "icon" ? "" : "",
    fill: kind === "container" || kind === "text" || kind === "icon" ? "none" : null,
    stroke: null,
    dashed: kind === "container",
    size: "medium",
    ...(icon ? { icon } : {}),
  };
}

export const TEXT_SIZES: Record<TextSize, number> = { small: 12, medium: 14, large: 18 };

/** The box around every shape, through the containers it is in. */
export function drawingBounds(d: Drawing): { x: number; y: number; w: number; h: number } {
  const byId = new Map(d.shapes.map((s) => [s.id, s]));
  const at = (id: string, seen = 0): { x: number; y: number } => {
    const s = byId.get(id)!;
    const p = s.parentId && seen < 50 ? at(s.parentId, seen + 1) : { x: 0, y: 0 };
    return { x: p.x + s.x, y: p.y + s.y };
  };
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const s of d.shapes) {
    const { x, y } = at(s.id);
    // An icon's label hangs below it, as wide as the icon or ICON_LABEL, whichever is wider
    const label = s.kind === "icon" && s.label.trim() !== "";
    const below = label ? 24 * Math.max(1, s.label.split("\n").length) : 0;
    const side = label ? Math.max(0, (ICON_LABEL - s.w) / 2) : 0;
    [x0, y0, x1, y1] = [Math.min(x0, x - side), Math.min(y0, y), Math.max(x1, x + s.w + side), Math.max(y1, y + s.h + below)];
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
