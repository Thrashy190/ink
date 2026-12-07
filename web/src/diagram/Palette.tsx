// The shapes to add, on the left of the editor: a click puts one in the middle of the screen, a drag where it is let
// go. Icons come from a grid of them by group.
import {
  ArrowUUpLeft,
  ArrowUUpRight,
  BoundingBox,
  Circle,
  Cloud,
  Cube,
  Cylinder,
  Diamond,
  Hexagon,
  type Icon,
  Rectangle,
  Square,
  TextT,
} from "@phosphor-icons/react";
import { useState } from "react";
import { cx, ui } from "../lib/ui";
import { SHAPE_NAMES, type ShapeKind } from "./drawing";
import { ICON_GROUPS } from "./icons";

const TOOLS: [ShapeKind, Icon][] = [
  ["box", Square],
  ["rounded", Rectangle],
  ["circle", Circle],
  ["diamond", Diamond],
  ["hexagon", Hexagon],
  ["cylinder", Cylinder],
  ["cloud", Cloud],
  ["text", TextT],
  ["container", BoundingBox],
];

const dragShape = (kind: ShapeKind, icon?: string) => (e: React.DragEvent) => {
  e.dataTransfer.setData("application/x-ink-shape", JSON.stringify({ kind, icon }));
  e.dataTransfer.effectAllowed = "copy";
};

const tool = "grid size-8 place-items-center rounded-md text-soft transition-colors hover:bg-hover hover:text-fg aria-pressed:bg-hover aria-pressed:text-fg";

export function Palette({ onAdd, onUndo, onRedo }: { onAdd: (kind: ShapeKind, icon?: string) => void; onUndo: () => void; onRedo: () => void }) {
  const [icons, setIcons] = useState(false);
  return (
    <>
      <div className={cx(ui.popover, "absolute top-3 left-3 z-10 flex flex-col gap-0.5 p-1")} role="toolbar" aria-label="Shapes" aria-orientation="vertical">
        {TOOLS.map(([kind, Glyph]) => (
          <button key={kind} type="button" draggable onDragStart={dragShape(kind)} onClick={() => onAdd(kind)} title={`${SHAPE_NAMES[kind]} (click, or drag onto the canvas)`} aria-label={SHAPE_NAMES[kind]} className={tool}>
            <Glyph className="size-[18px]" />
          </button>
        ))}
        <button type="button" aria-pressed={icons} onClick={() => setIcons(!icons)} title="Icons" aria-label="Icons" className={tool}>
          <Cube className="size-[18px]" />
        </button>
        <span className="mx-1.5 my-1 h-px bg-line" />
        <button type="button" onClick={onUndo} title="Undo (Ctrl Z)" aria-label="Undo" className={tool}>
          <ArrowUUpLeft className="size-[18px]" />
        </button>
        <button type="button" onClick={onRedo} title="Redo (Ctrl Shift Z)" aria-label="Redo" className={tool}>
          <ArrowUUpRight className="size-[18px]" />
        </button>
      </div>
      {icons && (
        <div className={cx(ui.popover, "absolute top-3 left-14 z-10 max-h-[calc(100%-24px)] w-72 overflow-y-auto p-3")} role="group" aria-label="Icons">
          {ICON_GROUPS.map((g) => (
            <section key={g.name} className="mb-3 last:mb-0">
              <h3 className={cx(ui.sectionTitle, "mb-1.5")}>{g.name}</h3>
              <div className="grid grid-cols-6 gap-0.5">
                {Object.entries(g.icons).map(([name, Glyph]) => (
                  <button
                    key={name}
                    type="button"
                    draggable
                    onDragStart={dragShape("icon", name)}
                    onClick={() => onAdd("icon", name)}
                    title={name}
                    aria-label={name}
                    className="grid aspect-square place-items-center rounded-md text-soft transition-colors hover:bg-hover hover:text-fg"
                  >
                    <Glyph weight="duotone" className="size-5" />
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </>
  );
}
