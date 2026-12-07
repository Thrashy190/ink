// How each shape of a diagram draws itself: its outline in SVG at its size, its label, the four sides lines connect
// to, and, while editing, the handles that resize it and the label typed in place.
import { Handle, NodeResizer, type NodeProps, Position, useReactFlow } from "@xyflow/react";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { textOn } from "../lib/palette";
import { cx } from "../lib/ui";
import { ICON_LABEL, type ShapeData, type ShapeNode, TEXT_SIZES } from "./drawing";
import { CustomIcon, customId } from "./customIcons";
import { ICONS } from "./icons";

/** What the canvas tells its shapes and lines: whether the drawing can be changed, and how to keep a change in the
 * history once it is done. */
export const DiagramContext = createContext<{ editable: boolean; commit: () => void }>({ editable: false, commit: () => {} });

const SIDES = [
  ["t", Position.Top],
  ["r", Position.Right],
  ["b", Position.Bottom],
  ["l", Position.Left],
] as const;

/** A shape's colours: its fill (none, the surface's, or a colour of the palette), its line and its text. */
export function colours(d: Pick<ShapeData, "fill" | "stroke" | "kind">): { fill: string; stroke: string; text: string } {
  const fill = d.fill === "none" ? "transparent" : (d.fill ?? "var(--ink-raised)");
  // A container is tinted with its colour, not filled
  if (d.kind === "container") {
    const line = d.fill && d.fill !== "none" ? d.fill : (d.stroke ?? "var(--ink-muted)");
    return { fill: d.fill && d.fill !== "none" ? `color-mix(in srgb, ${d.fill} 12%, transparent)` : "transparent", stroke: d.stroke ?? line, text: "var(--ink-fg)" };
  }
  const text = d.fill && d.fill !== "none" ? textOn(d.fill) : "var(--ink-fg)";
  return { fill, stroke: d.stroke ?? (d.kind === "text" || d.kind === "icon" ? "transparent" : "var(--ink-soft)"), text };
}

/** The outline of a shape, drawn to its size (w by h). */
function Outline({ kind, w, h, fill, stroke, dashed }: { kind: ShapeData["kind"]; w: number; h: number; fill: string; stroke: string; dashed: boolean }) {
  const line = { fill, stroke, strokeWidth: 1.5, strokeDasharray: dashed ? "6 4" : undefined, vectorEffect: "non-scaling-stroke" as const };
  const i = 1; // inset, so the line is not cut at the edges
  let shape;
  switch (kind) {
    case "circle":
      shape = <ellipse cx={w / 2} cy={h / 2} rx={w / 2 - i} ry={h / 2 - i} {...line} />;
      break;
    case "diamond":
      shape = <polygon points={`${w / 2},${i} ${w - i},${h / 2} ${w / 2},${h - i} ${i},${h / 2}`} {...line} />;
      break;
    case "hexagon": {
      const e = Math.min(w / 4, h / 2);
      shape = <polygon points={`${e},${i} ${w - e},${i} ${w - i},${h / 2} ${w - e},${h - i} ${e},${h - i} ${i},${h / 2}`} {...line} />;
      break;
    }
    case "cylinder": {
      const ry = Math.min(14, h / 5);
      const rx = w / 2 - i;
      shape = (
        <>
          <path d={`M${i} ${ry} V${h - ry} A${rx} ${ry} 0 0 0 ${w - i} ${h - ry} V${ry}`} {...line} />
          <ellipse cx={w / 2} cy={ry} rx={rx} ry={ry - i} {...line} />
        </>
      );
      break;
    }
    case "cloud":
      // Drawn on a 100 by 64 grid and stretched to the shape
      shape = (
        <path
          transform={`scale(${w / 100} ${h / 64})`}
          d="M26 60 C11 60 3 51 5 41 C7 32 15 28 22 29 C22 17 33 8 45 11 C52 3 67 3 73 13 C84 10 95 18 94 30 C100 34 100 46 94 52 C91 57 86 60 80 60 Z"
          {...line}
        />
      );
      break;
    case "rounded":
      shape = <rect x={i} y={i} width={w - 2 * i} height={h - 2 * i} rx={Math.min(14, h / 3)} {...line} />;
      break;
    case "container":
      shape = <rect x={i} y={i} width={w - 2 * i} height={h - 2 * i} rx={8} {...line} />;
      break;
    case "text":
    case "icon":
      shape = <rect x={i} y={i} width={w - 2 * i} height={h - 2 * i} rx={8} {...line} />;
      break;
    default:
      shape = <rect x={i} y={i} width={w - 2 * i} height={h - 2 * i} rx={3} {...line} />;
  }
  return (
    <svg className="pointer-events-none absolute inset-0 overflow-visible" width={w} height={h} aria-hidden>
      {shape}
    </svg>
  );
}

/** A label, or the box it is typed in while being edited. */
function Label({ id, data, color, className }: { id: string; data: ShapeData; color: string; className: string }) {
  const { editable, commit } = useContext(DiagramContext);
  const flow = useReactFlow();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(data.label);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!editing) return;
    box.current?.focus();
    box.current?.select();
  }, [editing]);
  // A new shape is labelled right away when the canvas asks (double click, Enter, or typing on it)
  useEffect(() => {
    const start = (e: Event) => (e as CustomEvent<string>).detail === id && editable && (setText(data.label), setEditing(true));
    window.addEventListener("ink-diagram-label", start);
    return () => window.removeEventListener("ink-diagram-label", start);
  }, [id, editable, data.label]);
  const done = (keep: boolean) => {
    setEditing(false);
    if (keep && text !== data.label) {
      flow.updateNodeData(id, { label: text });
      setTimeout(commit);
    }
  };
  const style = { color, fontSize: TEXT_SIZES[data.size] };
  if (editing) {
    return (
      <textarea
        ref={box}
        value={text}
        rows={1}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => done(true)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") done(false);
          else if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            done(true);
          }
        }}
        style={style}
        className={cx(className, "nodrag nopan nowheel resize-none bg-transparent outline-none")}
      />
    );
  }
  return (
    <div style={style} className={cx(className, "pointer-events-none whitespace-pre-wrap")} onDoubleClick={() => editable && setEditing(true)}>
      {data.label}
    </div>
  );
}

/** One shape of a diagram, as React Flow draws it. */
export function ShapeView({ id, data, selected, width = 0, height = 0 }: NodeProps<ShapeNode>) {
  const { editable, commit } = useContext(DiagramContext);
  const c = colours(data);
  const custom = customId(data.icon);
  const Glyph = data.icon && !custom ? ICONS[data.icon] : undefined;
  const container = data.kind === "container";
  const icon = data.kind === "icon";
  const tile = icon && ((data.fill && data.fill !== "none") || !!data.stroke);
  return (
    <div className="relative size-full" style={{ width, height }}>
      {editable && (
        <NodeResizer
          isVisible={selected}
          minWidth={icon ? 16 : 24}
          minHeight={icon ? 16 : 20}
          keepAspectRatio={icon}
          lineClassName="ink-resize-line"
          handleClassName="ink-resize-handle"
          onResizeEnd={() => setTimeout(commit)}
        />
      )}
      {!icon && <Outline kind={data.kind} w={width} h={height} fill={c.fill} stroke={c.stroke} dashed={data.dashed} />}
      {container ? (
        <div className="absolute top-2 left-3 flex max-w-[calc(100%-24px)] items-center gap-1.5">
          {custom ? <CustomIcon id={custom} className="size-4 shrink-0" /> : Glyph && <Glyph className="size-4 shrink-0" style={{ color: c.stroke }} />}
          <Label id={id} data={data} color={c.text} className="min-w-12 font-medium leading-tight" />
        </div>
      ) : icon ? (
        // The picture is the shape, edge to edge, so lines meet it; with a fill or a line it sits on a tile. Its label
        // hangs below.
        <>
          <div
            className={cx("absolute inset-0 grid place-items-center", tile && "rounded-lg p-[15%]")}
            style={{ background: data.fill && data.fill !== "none" ? data.fill : undefined, border: data.stroke ? `1.5px solid ${data.stroke}` : undefined }}
          >
            {custom ? (
              <CustomIcon id={custom} className="size-full" />
            ) : Glyph ? (
              <Glyph weight="duotone" className="size-full" style={{ color: data.fill && data.fill !== "none" ? textOn(data.fill) : (data.stroke ?? "var(--ink-accent)") }} />
            ) : (
              <span className="size-full rounded border border-line-strong" />
            )}
          </div>
          <div className="absolute top-full left-1/2 mt-1 -translate-x-1/2" style={{ width: `max(100%, ${ICON_LABEL}px)` }}>
            <Label id={id} data={data} color="var(--ink-fg)" className="w-full text-center leading-tight" />
          </div>
        </>
      ) : (
        <div className="absolute inset-0 grid place-items-center overflow-hidden p-2">
          <Label id={id} data={data} color={c.text} className="w-full text-center leading-snug" />
        </div>
      )}
      {SIDES.map(([side, position]) => (
        <Handle key={side} id={side} type="source" position={position} isConnectable={editable} className={cx("ink-handle", !editable && "invisible")} />
      ))}
    </div>
  );
}
