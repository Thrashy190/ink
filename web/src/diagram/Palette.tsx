// The shapes to add, on the left of the editor: a click puts one in the middle of the screen, a drag where it is let
// go. Icons come from a grid of them by group: those added in the vault first, then Ink's.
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
  MagnifyingGlass,
  TextT,
  Trash,
  UploadSimple,
} from "@phosphor-icons/react";
import { useRef, useState } from "react";
import { ContextMenu, type MenuState } from "../components/ContextMenu";
import { cx, ui } from "../lib/ui";
import { useUser } from "../stores/session";
import { useVault } from "../stores/vault";
import { useOpenVault } from "../stores/vaults";
import { addIcons, CustomIcon, customIcon, deleteIcon, ICON_FILES, useDiagramIcons } from "./customIcons";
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
      {icons && <IconPicker onAdd={(icon) => onAdd("icon", icon)} />}
    </>
  );
}

const iconTile = "grid aspect-square place-items-center rounded-md text-soft transition-colors hover:bg-hover hover:text-fg";

/** The icons to draw with: a search over them, the vault's own (with a way to add more), and Ink's by group. */
function IconPicker({ onAdd }: { onAdd: (icon: string) => void }) {
  const [query, setQuery] = useState("");
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [adding, setAdding] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const guest = useVault((s) => s.guest !== null);
  const owner = useOpenVault()?.role === "owner";
  const me = useUser()?.id;
  const added = useDiagramIcons();
  const q = query.trim().toLowerCase();
  const matches = (name: string) => !q || name.toLowerCase().includes(q);
  const own = (added.data ?? []).filter((i) => matches(i.name));
  const groups = ICON_GROUPS.map((g) => ({ ...g, icons: Object.entries(g.icons).filter(([name]) => matches(name)) })).filter((g) => g.icons.length > 0);

  const add = async (files: File[]) => {
    setAdding(true);
    const errors = await addIcons(files);
    setAdding(false);
    if (errors.length) useVault.getState().toast(errors.length === 1 ? errors[0] : `${errors.length} icons were not added: ${errors.join("; ")}`);
  };

  return (
    <div className={cx(ui.popover, "absolute top-3 left-14 z-10 flex max-h-[calc(100%-24px)] w-72 flex-col")} role="group" aria-label="Icons">
      <label className="flex shrink-0 items-center gap-2 border-b border-line px-3 py-2">
        <MagnifyingGlass className="size-4 shrink-0 text-muted" />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find an icon" aria-label="Find an icon" className="min-w-0 flex-1 bg-transparent text-[13.5px] text-fg outline-none placeholder:text-muted" />
      </label>
      <div className="min-h-0 overflow-y-auto p-3">
        {!guest && (
          <section className="mb-3">
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <h3 className={ui.sectionTitle}>Added in this vault</h3>
              <button
                type="button"
                disabled={adding}
                onClick={() => picker.current?.click()}
                title="Add icons: PNG, JPEG, GIF, WebP or SVG, up to 1 MB each"
                className="flex h-6 items-center gap-1 rounded-md px-1.5 text-[12.5px] text-soft transition-colors hover:bg-hover hover:text-fg disabled:opacity-60"
              >
                <UploadSimple className="size-3.5" /> {adding ? "Adding…" : "Add"}
              </button>
              <input
                ref={picker}
                type="file"
                multiple
                hidden
                accept={ICON_FILES}
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  e.target.value = "";
                  if (files.length) void add(files);
                }}
              />
            </div>
            {own.length > 0 ? (
              <div className="grid grid-cols-6 gap-0.5">
                {own.map((icon) => (
                  <button
                    key={icon.id}
                    type="button"
                    draggable
                    onDragStart={dragShape("icon", customIcon(icon.id))}
                    onClick={() => onAdd(customIcon(icon.id))}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      if (!owner && icon.createdBy !== me) return;
                      setMenu({
                        x: e.clientX,
                        y: e.clientY,
                        items: [
                          {
                            label: "Delete icon",
                            icon: Trash,
                            danger: true,
                            onSelect: () => confirm(`Delete the icon “${icon.name}”? Diagrams that use it will show an empty square instead.`) && void deleteIcon(icon.id),
                          },
                        ],
                      });
                    }}
                    title={icon.name}
                    aria-label={icon.name}
                    className={cx(iconTile, "p-1")}
                  >
                    <CustomIcon id={icon.id} className="size-6" />
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-[12.5px] leading-snug text-muted">
                {q ? "None added here by that name." : "Add your cloud provider's icons, or any image, to draw with them. Everyone in the vault can use them."}
              </p>
            )}
          </section>
        )}
        {groups.map((g) => (
          <section key={g.name} className="mb-3 last:mb-0">
            <h3 className={cx(ui.sectionTitle, "mb-1.5")}>{g.name}</h3>
            <div className="grid grid-cols-6 gap-0.5">
              {g.icons.map(([name, Glyph]) => (
                <button key={name} type="button" draggable onDragStart={dragShape("icon", name)} onClick={() => onAdd(name)} title={name} aria-label={name} className={iconTile}>
                  <Glyph weight="duotone" className="size-5" />
                </button>
              ))}
            </div>
          </section>
        ))}
        {q && groups.length === 0 && own.length === 0 && guest && <p className="text-[12.5px] text-muted">No icon by that name.</p>}
      </div>
      {menu && <ContextMenu menu={menu} onClose={() => setMenu(null)} />}
    </div>
  );
}
