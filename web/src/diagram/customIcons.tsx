// Icons people add to draw with in the vault's diagrams, such as a cloud provider's set they downloaded and whose terms
// they accepted (Ink ships none of those): images the vault keeps (internal/server/icons.go). A drawing names one
// "custom:<id>"; one deleted since draws a plain square, as an icon Ink no longer has.
import { useQuery } from "@tanstack/react-query";
import { type CSSProperties, useState } from "react";
import { api, diagramIconUrl, errorMessage } from "../lib/api";
import { queryClient } from "../lib/query";
import { cx } from "../lib/ui";
import { useVault } from "../stores/vault";

const CUSTOM = "custom:";

export const customIcon = (id: string) => CUSTOM + id;

/** The id of the added icon a shape names, or null for one of Ink's. */
export const customId = (icon: string | undefined) => (icon?.startsWith(CUSTOM) ? icon.slice(CUSTOM.length) : null);

/** The vault's added icons, for its members (guests draw them in what was shared with them, but get no list). */
export function useDiagramIcons() {
  const guest = useVault((s) => s.guest !== null);
  return useQuery({ queryKey: ["diagram-icons"], queryFn: api.diagramIcons, enabled: !guest, staleTime: 60_000 });
}

/** An added icon as drawn: its image, or a plain square once it is gone. */
export function CustomIcon({ id, className, style }: { id: string; className?: string; style?: CSSProperties }) {
  const [gone, setGone] = useState(false);
  if (gone) return <span className={cx("rounded border border-line-strong", className ?? "size-8")} />;
  return <img src={diagramIconUrl(id)} alt="" draggable={false} className={cx("object-contain", className)} style={style} onError={() => setGone(true)} />;
}

const MAX_BYTES = 1 << 20;
// Large enough to stay sharp on an icon drawn big
const SIDE = 512;

/** An icon's size for an image of that ratio (height over width): side on its longer side. */
export const iconSize = (ratio: number, side: number) =>
  ratio >= 1 ? { w: Math.round(side / ratio), h: side } : { w: side, h: Math.round(side * ratio) };

/** How tall an added icon's image is for its width, to draw it at its own shape; 1 until it loads, or if it can't. */
export async function iconRatio(id: string): Promise<number> {
  const image = new Image();
  image.src = diagramIconUrl(id);
  try {
    await image.decode();
    return image.naturalWidth > 0 && image.naturalHeight > 0 ? image.naturalHeight / image.naturalWidth : 1;
  } catch {
    return 1;
  }
}

/** An SVG as a PNG, SIDE pixels on its longer side: Ink keeps no SVG, which can carry scripts. Drawn through an image,
 * which runs none. */
async function svgToPng(file: File): Promise<File> {
  const doc = new DOMParser().parseFromString(await file.text(), "image/svg+xml");
  const svg = doc.documentElement;
  if (svg.nodeName !== "svg") throw new Error("it is not an SVG image");
  const box = (svg.getAttribute("viewBox") ?? "").split(/[\s,]+/).map(Number);
  const own = (name: string) => (/^[\d.]+(px)?$/.test(svg.getAttribute(name) ?? "") ? parseFloat(svg.getAttribute(name)!) : 0);
  const w = box.length === 4 && box[2] > 0 ? box[2] : own("width") || 64;
  const h = box.length === 4 && box[3] > 0 ? box[3] : own("height") || 64;
  if (!svg.hasAttribute("viewBox")) svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
  const scale = SIDE / Math.max(w, h);
  const [width, height] = [Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale))];
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));
  const image = new Image();
  image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(svg));
  await image.decode().catch(() => {
    throw new Error("the SVG could not be drawn");
  });
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [width, height];
  canvas.getContext("2d")!.drawImage(image, 0, 0, width, height);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
  if (!blob) throw new Error("the SVG could not be drawn");
  return new File([blob], file.name.replace(/\.svg$/i, "") + ".png", { type: "image/png" });
}

/** Adds the files chosen as icons, one after another; what went wrong with any, to show. */
export async function addIcons(files: File[]): Promise<string[]> {
  const errors: string[] = [];
  for (const file of files) {
    try {
      const image = file.type === "image/svg+xml" || /\.svg$/i.test(file.name) ? await svgToPng(file) : file;
      if (image.size > MAX_BYTES) throw new Error("icons can be up to 1 MB");
      await api.addDiagramIcon(image);
    } catch (err) {
      errors.push(`${file.name}: ${errorMessage(err)}`);
    }
  }
  await queryClient.invalidateQueries({ queryKey: ["diagram-icons"] });
  return errors;
}

export async function deleteIcon(id: string) {
  try {
    await api.deleteDiagramIcon(id);
  } catch (err) {
    useVault.getState().toast(errorMessage(err));
  }
  await queryClient.invalidateQueries({ queryKey: ["diagram-icons"] });
}

/** What the file picker offers. */
export const ICON_FILES = "image/png,image/jpeg,image/gif,image/webp,image/svg+xml,.svg";
