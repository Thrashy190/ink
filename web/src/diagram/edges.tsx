// How a line between two shapes draws itself: straight, angled or curved, with arrows at either end and a label on it
// that can be typed in place while editing.
import { BaseEdge, EdgeLabelRenderer, type EdgeProps, getBezierPath, getSmoothStepPath, getStraightPath, useReactFlow } from "@xyflow/react";
import { useContext, useEffect, useRef, useState } from "react";
import { cx } from "../lib/ui";
import type { LineEdge } from "./drawing";
import { DiagramContext } from "./nodes";

export function LineView(props: EdgeProps<LineEdge>) {
  const { id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, label, selected } = props;
  const { editable, commit } = useContext(DiagramContext);
  const flow = useReactFlow();
  const route = data?.route ?? "angled";
  const at = { sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition };
  const [path, labelX, labelY] =
    route === "straight" ? getStraightPath(at) : route === "curved" ? getBezierPath(at) : getSmoothStepPath({ ...at, borderRadius: 6, offset: 18 });
  const color = data?.stroke ?? "var(--ink-soft)";
  const arrows = data?.arrows ?? "end";
  const marker = `ink-arrow-${id}`;
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(typeof label === "string" ? label : "");
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (editing) box.current?.select();
  }, [editing]);
  useEffect(() => {
    const start = (e: Event) => (e as CustomEvent<string>).detail === id && editable && (setText(typeof label === "string" ? label : ""), setEditing(true));
    window.addEventListener("ink-diagram-label", start);
    return () => window.removeEventListener("ink-diagram-label", start);
  }, [id, editable, label]);
  const done = (keep: boolean) => {
    setEditing(false);
    if (keep && text !== label) {
      flow.updateEdge(id, { label: text });
      setTimeout(commit);
    }
  };
  return (
    <>
      <defs>
        <marker id={marker} viewBox="0 0 12 12" refX="10" refY="6" markerWidth="12" markerHeight="12" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
          <path d="M1 1.5 L10.5 6 L1 10.5 Z" style={{ fill: color, stroke: color }} strokeLinejoin="round" />
        </marker>
      </defs>
      <BaseEdge
        id={id}
        path={path}
        interactionWidth={16}
        markerEnd={arrows === "end" || arrows === "both" ? `url(#${marker})` : undefined}
        markerStart={arrows === "start" || arrows === "both" ? `url(#${marker})` : undefined}
        style={{ stroke: color, strokeWidth: selected ? 2.25 : 1.5, strokeDasharray: data?.dashed ? "6 4" : undefined }}
      />
      {(editing || label) && (
        <EdgeLabelRenderer>
          <div
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
            className={cx("nodrag nopan absolute rounded bg-bg px-1.5 py-0.5 text-[12.5px] leading-tight text-fg", editable && "pointer-events-auto")}
            onDoubleClick={() => editable && (setText(typeof label === "string" ? label : ""), setEditing(true))}
          >
            {editing ? (
              <input
                ref={box}
                value={text}
                size={Math.max(4, text.length)}
                onChange={(e) => setText(e.target.value)}
                onBlur={() => done(true)}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Escape") done(false);
                  if (e.key === "Enter") done(true);
                }}
                className="bg-transparent outline-none"
              />
            ) : (
              label
            )}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}
