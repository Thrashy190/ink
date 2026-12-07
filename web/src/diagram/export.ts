// A diagram as a file: an SVG for the web or another document, a PNG (at twice its size) for anything else. Drawn
// from what is on screen, in the theme's colours, around every shape and nothing more.
import { toPng, toSvg } from "html-to-image";
import type { Drawing } from "./drawing";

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
    // An icon's label hangs below it
    const below = s.kind === "icon" ? 24 : 0;
    [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x + s.w), Math.max(y1, y + s.h + below)];
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

let fonts: Promise<string> | null = null;

/** Ink's text font as @font-face rules with the files inside them, for the drawing to keep it wherever it opens.
 * html-to-image would find them itself, through a document with a <base> that Ink's content policy refuses. */
function fontCSS(): Promise<string> {
  fonts ??= (async () => {
    const rules: string[] = [];
    for (const sheet of Array.from(document.styleSheets)) {
      let list: CSSRuleList;
      try {
        list = sheet.cssRules;
      } catch {
        continue;
      }
      for (const rule of Array.from(list)) {
        if (!(rule instanceof CSSFontFaceRule) || !rule.style.getPropertyValue("font-family").includes("Geist Variable")) continue;
        const src = rule.style.getPropertyValue("src");
        const url = /url\(["']?([^"')]+)["']?\)/.exec(src)?.[1];
        if (!url) continue;
        const blob = await (await fetch(new URL(url, sheet.href ?? location.href))).blob();
        const data = await new Promise<string>((done) => {
          const reader = new FileReader();
          reader.onload = () => done(reader.result as string);
          reader.readAsDataURL(blob);
        });
        rules.push(rule.cssText.replace(src, `url("${data}") format("woff2")`));
      }
    }
    return rules.join("\n");
  })();
  return fonts;
}

export async function exportDrawing(canvas: HTMLElement, drawing: Drawing, format: "svg" | "png", name: string) {
  const viewport = canvas.querySelector<HTMLElement>(".react-flow__viewport");
  if (!viewport || drawing.shapes.length === 0) return;
  const b = drawingBounds(drawing);
  const pad = 40;
  const width = Math.ceil(b.w + 2 * pad);
  const height = Math.ceil(b.h + 2 * pad);
  const options = {
    fontEmbedCSS: await fontCSS().catch(() => ""),
    width,
    height,
    pixelRatio: format === "png" ? 2 : 1,
    backgroundColor: getComputedStyle(document.documentElement).getPropertyValue("--ink-bg").trim(),
    style: { width: `${width}px`, height: `${height}px`, transform: `translate(${pad - b.x}px, ${pad - b.y}px) scale(1)` },
    // Not the handles to connect or resize with
    filter: (n: HTMLElement) => !n.classList?.contains("react-flow__handle") && !n.classList?.contains("react-flow__resize-control"),
  };
  const url = format === "svg" ? await toSvg(viewport, options) : await toPng(viewport, options);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "Diagram"}.${format}`;
  link.click();
}
