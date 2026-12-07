// What is chosen in the editor, on its right: a shape's form, fill, line, text and icon, or a line's route, arrows and
// colour; for several shapes, how to line them up. Each change applies to everything chosen of that kind.
import {
  AlignBottom,
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignLeft,
  AlignRight,
  AlignTop,
  Circle,
  Cloud,
  Cylinder,
  Diamond,
  Hexagon,
  type Icon,
  Rectangle,
  Square,
  Trash,
} from "@phosphor-icons/react";
import { useReactFlow } from "@xyflow/react";
import type { Dispatch, ReactNode, SetStateAction } from "react";
import { PALETTE } from "../lib/palette";
import { cx, ui } from "../lib/ui";
import type { Arrows, LineData, LineEdge, Route, ShapeData, ShapeKind, ShapeNode, TextSize } from "./drawing";
import { SHAPE_NAMES, SIZES } from "./drawing";
import { CustomIcon, customIcon, customId, iconRatio, iconSize, useDiagramIcons } from "./customIcons";
import { ICON_GROUPS } from "./icons";

const FORMS: [ShapeKind, Icon][] = [
  ["box", Square],
  ["rounded", Rectangle],
  ["circle", Circle],
  ["diamond", Diamond],
  ["hexagon", Hexagon],
  ["cylinder", Cylinder],
  ["cloud", Cloud],
];

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <span className="text-[12px] text-muted">{label}</span>
      {children}
    </div>
  );
}

/** Colours to pick: the theme's (null), none at all ("none", when allowed), or one of the palette. */
function Swatches({ value, onChange, none }: { value: string | null | undefined; onChange: (c: string | null) => void; none?: boolean }) {
  const swatch = "grid size-5 place-items-center rounded-full ring-offset-2 ring-offset-raised transition-transform hover:scale-110 aria-checked:ring-1 aria-checked:ring-fg";
  return (
    <div className="flex flex-wrap gap-1.5" role="radiogroup">
      <button type="button" role="radio" aria-checked={value === null} aria-label="The theme's" title="The theme's" onClick={() => onChange(null)} className={cx(swatch, "border border-line-strong")}>
        <span className="size-2.5 rounded-full bg-soft" />
      </button>
      {none && (
        <button type="button" role="radio" aria-checked={value === "none"} aria-label="None" title="None" onClick={() => onChange("none")} className={cx(swatch, "border border-line-strong")}>
          <span className="h-px w-3.5 rotate-45 bg-muted" />
        </button>
      )}
      {PALETTE.map((c) => (
        <button key={c} type="button" role="radio" aria-checked={value === c} aria-label={c} title={c} onClick={() => onChange(c)} className={swatch} style={{ background: c }} />
      ))}
    </div>
  );
}

function Choice<T extends string>({ value, options, onChange }: { value: T | undefined; options: [T, ReactNode, string][]; onChange: (v: T) => void }) {
  return (
    <div className={cx(ui.segmented, "w-fit max-w-full")} role="group">
      {options.map(([v, content, title]) => (
        <button key={v} type="button" title={title} aria-label={title} aria-pressed={v === value} onClick={() => onChange(v)} className={cx(ui.segment, "flex items-center px-[5px]")}>
          {content}
        </button>
      ))}
    </div>
  );
}

/** What all of them share, or undefined when they differ. */
function shared<T, V>(items: T[], get: (t: T) => V): V | undefined {
  const first = items.length ? get(items[0]) : undefined;
  return items.every((i) => get(i) === first) ? first : undefined;
}

export function Inspector(props: {
  nodes: ShapeNode[];
  edges: LineEdge[];
  setNodes: Dispatch<SetStateAction<ShapeNode[]>>;
  setEdges: Dispatch<SetStateAction<LineEdge[]>>;
  commit: () => void;
}) {
  const { nodes, edges, setNodes, setEdges, commit } = props;
  const flow = useReactFlow<ShapeNode, LineEdge>();
  const shape = (patch: Partial<ShapeData>) => {
    setNodes((all) => all.map((n) => (n.selected ? { ...n, data: { ...n.data, ...patch } } : n)));
    commit();
  };
  const line = (patch: Partial<LineData>) => {
    setEdges((all) => all.map((e) => (e.selected ? { ...e, data: { route: "angled", arrows: "end", stroke: null, dashed: false, ...e.data, ...patch } } : e)));
    commit();
  };
  // Lining shapes up works on where they are on the canvas, whatever container they are in
  const align = (how: "left" | "center" | "right" | "top" | "middle" | "bottom") => {
    const boxes = nodes.map((n) => {
      const i = flow.getInternalNode(n.id)!;
      return { id: n.id, ...i.internals.positionAbsolute, w: i.measured.width ?? 0, h: i.measured.height ?? 0, dx: i.internals.positionAbsolute.x - n.position.x, dy: i.internals.positionAbsolute.y - n.position.y };
    });
    const left = Math.min(...boxes.map((b) => b.x));
    const right = Math.max(...boxes.map((b) => b.x + b.w));
    const top = Math.min(...boxes.map((b) => b.y));
    const bottom = Math.max(...boxes.map((b) => b.y + b.h));
    const at = new Map(
      boxes.map((b) => {
        const x = how === "left" ? left : how === "right" ? right - b.w : how === "center" ? (left + right) / 2 - b.w / 2 : b.x;
        const y = how === "top" ? top : how === "bottom" ? bottom - b.h : how === "middle" ? (top + bottom) / 2 - b.h / 2 : b.y;
        return [b.id, { x: x - b.dx, y: y - b.dy }];
      }),
    );
    setNodes((all) => all.map((n) => (at.has(n.id) ? { ...n, position: at.get(n.id)! } : n)));
    commit();
  };
  const remove = () => {
    void flow.deleteElements({ nodes, edges }).then(commit);
  };

  const forms = nodes.every((n) => FORMS.some(([k]) => k === n.data.kind));
  const withIcons = nodes.filter((n) => n.data.kind === "icon" || n.data.kind === "container");
  const added = useDiagramIcons();
  const setIcon = async (icon: string) => {
    const custom = customId(icon);
    // An icon shape takes the shape of an added image, as large as it was on its longer side
    const ratio = custom ? await iconRatio(custom) : null;
    setNodes((all) =>
      all.map((n) => {
        if (!n.selected || (n.data.kind !== "icon" && n.data.kind !== "container")) return n;
        const data = { ...n.data, icon };
        if (n.data.kind !== "icon" || ratio === null) return { ...n, data };
        const w = n.width ?? n.measured?.width ?? SIZES.icon.w;
        const h = n.height ?? n.measured?.height ?? SIZES.icon.h;
        const size = iconSize(ratio, Math.max(w, h));
        return { ...n, data, width: size.w, height: size.h };
      }),
    );
    commit();
  };
  const title = nodes.length && !edges.length ? (nodes.length === 1 ? SHAPE_NAMES[nodes[0].data.kind] : `${nodes.length} shapes`) : edges.length && !nodes.length ? (edges.length === 1 ? "Line" : `${edges.length} lines`) : `${nodes.length + edges.length} things`;

  return (
    <aside className={cx(ui.popover, "absolute top-3 right-3 z-10 grid max-h-[calc(100%-24px)] w-[17rem] grid-cols-[minmax(0,1fr)] gap-4 overflow-y-auto p-3")} aria-label="Chosen">
      <div className="flex items-center gap-2">
        <h2 className="flex-1 truncate text-[13px] font-medium text-fg">{title}</h2>
        <button type="button" onClick={remove} title="Delete (Del)" aria-label="Delete" className="grid size-7 place-items-center rounded-md text-muted transition-colors hover:bg-hover hover:text-danger">
          <Trash className="size-4" />
        </button>
      </div>
      {nodes.length > 0 && (
        <>
          {forms && (
            <Row label="Form">
              <Choice<ShapeKind> value={shared(nodes, (n) => n.data.kind)} onChange={(kind) => shape({ kind })} options={FORMS.map(([k, G]) => [k, <G key={k} className="size-4" />, SHAPE_NAMES[k]])} />
            </Row>
          )}
          <Row label={nodes.some((n) => n.data.kind === "container") ? "Colour" : "Fill"}>
            <Swatches value={shared(nodes, (n) => n.data.fill)} onChange={(fill) => shape({ fill })} none />
          </Row>
          <Row label="Line">
            <Swatches value={shared(nodes, (n) => n.data.stroke)} onChange={(stroke) => shape({ stroke })} />
          </Row>
          <div className="flex items-center gap-3">
            <Choice<TextSize>
              value={shared(nodes, (n) => n.data.size)}
              onChange={(size) => shape({ size })}
              options={[
                ["small", <span key="s" className="text-[11px]">A</span>, "Small text"],
                ["medium", <span key="m" className="text-[13.5px]">A</span>, "Medium text"],
                ["large", <span key="l" className="text-[16px]">A</span>, "Large text"],
              ]}
            />
            <label className="flex items-center gap-1.5 text-[13px] text-soft">
              <input type="checkbox" checked={shared(nodes, (n) => n.data.dashed) ?? false} onChange={(e) => shape({ dashed: e.target.checked })} className="accent-[var(--ink-brand)]" />
              Dashed
            </label>
          </div>
          {withIcons.length > 0 && (
            <Row label="Icon">
              <div className="grid max-h-40 grid-cols-7 gap-0.5 overflow-y-auto">
                {(added.data ?? []).map((icon) => (
                  <button
                    key={icon.id}
                    type="button"
                    title={icon.name}
                    aria-label={icon.name}
                    aria-pressed={shared(withIcons, (n) => n.data.icon) === customIcon(icon.id)}
                    onClick={() => void setIcon(customIcon(icon.id))}
                    className="grid aspect-square place-items-center rounded p-0.5 transition-colors hover:bg-hover aria-pressed:bg-accent-soft"
                  >
                    <CustomIcon id={icon.id} className="size-4" />
                  </button>
                ))}
                {ICON_GROUPS.flatMap((g) => Object.entries(g.icons)).map(([name, Glyph]) => (
                  <button
                    key={name}
                    type="button"
                    title={name}
                    aria-label={name}
                    aria-pressed={shared(withIcons, (n) => n.data.icon) === name}
                    onClick={() => void setIcon(name)}
                    className="grid aspect-square place-items-center rounded text-soft transition-colors hover:bg-hover hover:text-fg aria-pressed:bg-accent-soft aria-pressed:text-fg"
                  >
                    <Glyph className="size-4" />
                  </button>
                ))}
              </div>
            </Row>
          )}
          {nodes.length > 1 && (
            <Row label="Line up">
              <div className="flex gap-0.5">
                {(
                  [
                    ["left", AlignLeft, "Left edges"],
                    ["center", AlignCenterHorizontal, "Centres, across"],
                    ["right", AlignRight, "Right edges"],
                    ["top", AlignTop, "Top edges"],
                    ["middle", AlignCenterVertical, "Middles, down"],
                    ["bottom", AlignBottom, "Bottom edges"],
                  ] as const
                ).map(([how, G, label]) => (
                  <button key={how} type="button" title={label} aria-label={label} onClick={() => align(how)} className="grid size-7 place-items-center rounded-md text-soft transition-colors hover:bg-hover hover:text-fg">
                    <G className="size-4" />
                  </button>
                ))}
              </div>
            </Row>
          )}
        </>
      )}
      {edges.length > 0 && (
        <>
          <Row label="Route">
            <Choice<Route>
              value={shared(edges, (e) => e.data?.route ?? "angled")}
              onChange={(route) => line({ route })}
              options={[
                ["straight", "Straight", "Straight"],
                ["angled", "Angled", "Angled"],
                ["curved", "Curved", "Curved"],
              ]}
            />
          </Row>
          <Row label="Arrows">
            <Choice<Arrows>
              value={shared(edges, (e) => e.data?.arrows ?? "end")}
              onChange={(arrows) => line({ arrows })}
              options={[
                ["none", "—", "No arrows"],
                ["end", "→", "At the end"],
                ["start", "←", "At the start"],
                ["both", "↔", "At both ends"],
              ]}
            />
          </Row>
          <Row label="Colour">
            <Swatches value={shared(edges, (e) => e.data?.stroke ?? null)} onChange={(stroke) => line({ stroke })} />
          </Row>
          <label className="flex items-center gap-1.5 text-[13px] text-soft">
            <input type="checkbox" checked={shared(edges, (e) => e.data?.dashed ?? false) ?? false} onChange={(e) => line({ dashed: e.target.checked })} className="accent-[var(--ink-brand)]" />
            Dashed
          </label>
        </>
      )}
      <p className="text-[12px] leading-snug text-muted">Double-click or press Enter to write on it.</p>
    </aside>
  );
}
