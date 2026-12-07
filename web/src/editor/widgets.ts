import { type EditorView, WidgetType } from "@codemirror/view";
import { attachmentUrl } from "../lib/api";
import { formatSize } from "../lib/attachments";
import { parseWikiLinkInner } from "../lib/markdown";

export class BulletWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = "cm-md-bullet";
    el.textContent = "•";
    return el;
  }
}

/** A checkbox in place of "[ ]" / "[x]". Clicking it flips the character between the brackets. */
export class CheckboxWidget extends WidgetType {
  constructor(readonly checked: boolean) {
    super();
  }
  eq(other: CheckboxWidget) {
    return other.checked === this.checked;
  }
  toDOM(view: EditorView) {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.className = "cm-md-checkbox";
    box.checked = this.checked;
    box.setAttribute("aria-label", this.checked ? "Mark as not done" : "Mark as done");
    box.addEventListener("mousedown", (e) => e.preventDefault());
    box.addEventListener("click", (e) => {
      e.preventDefault();
      const pos = view.posAtDOM(box);
      if (!/^\[[ xX]\]$/.test(view.state.sliceDoc(pos, pos + 3))) return;
      view.dispatch({ changes: { from: pos + 1, to: pos + 2, insert: this.checked ? " " : "x" }, userEvent: "input.toggle" });
    });
    return box;
  }
  ignoreEvent() {
    return true;
  }
}

/** After a link to a card ([[WEB-12]]), its title: the key alone says little. Part of the link, which it follows. */
export class CardTitleWidget extends WidgetType {
  constructor(
    readonly target: string,
    readonly title: string,
    readonly done: boolean,
  ) {
    super();
  }
  eq(other: CardTitleWidget) {
    return other.target === this.target && other.title === this.title && other.done === this.done;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = `cm-md-wikilink cm-md-wikilink-rendered cm-md-card-title${this.done ? " cm-md-card-done" : ""}`;
    el.dataset.target = this.target;
    el.textContent = ` · ${this.title}`;
    return el;
  }
  ignoreEvent() {
    return false;
  }
}

export class HrWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = "cm-md-hr";
    return el;
  }
}

export class ImageWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly alt: string,
  ) {
    super();
  }
  eq(other: ImageWidget) {
    return other.src === this.src && other.alt === this.alt;
  }
  toDOM() {
    const wrap = document.createElement("span");
    wrap.className = "cm-md-image";
    const img = document.createElement("img");
    img.src = this.src;
    img.alt = this.alt;
    img.loading = "lazy";
    img.addEventListener("error", () => {
      wrap.classList.add("cm-md-image-broken");
      wrap.textContent = this.alt || "Image not found";
    });
    wrap.appendChild(img);
    return wrap;
  }
  ignoreEvent() {
    return false;
  }
}

/** A PDF in a note: its name and size, opening it in a new tab when clicked. */
export class FileCardWidget extends WidgetType {
  constructor(
    readonly id: string,
    readonly name: string,
    readonly size: number,
  ) {
    super();
  }
  eq(other: FileCardWidget) {
    return other.id === this.id && other.name === this.name;
  }
  toDOM() {
    const card = document.createElement("a");
    card.className = "cm-md-file";
    card.href = attachmentUrl(this.id);
    card.target = "_blank";
    card.rel = "noopener";
    const kind = document.createElement("span");
    kind.className = "cm-md-file-kind";
    kind.textContent = "PDF";
    const name = document.createElement("span");
    name.className = "cm-md-file-name";
    name.textContent = this.name;
    const size = document.createElement("span");
    size.className = "cm-md-file-size";
    size.textContent = formatSize(this.size);
    card.append(kind, name, size);
    return card;
  }
  ignoreEvent() {
    return false;
  }
}

export class CodeLangWidget extends WidgetType {
  constructor(readonly lang: string) {
    super();
  }
  eq(other: CodeLangWidget) {
    return other.lang === this.lang;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = "cm-md-code-lang";
    el.textContent = this.lang;
    return el;
  }
}

export const CALLOUT_ICONS: Record<string, string> = {
  blue: "ℹ",
  teal: "☰",
  cyan: "✦",
  green: "✓",
  yellow: "?",
  orange: "⚠",
  red: "✕",
  purple: "◆",
  gray: "❝",
};

/** Callout types as in Obsidian, grouped by colour. */
export function calloutColor(type: string): string {
  switch (type) {
    case "abstract":
    case "summary":
    case "tldr":
      return "teal";
    case "tip":
    case "hint":
    case "important":
      return "cyan";
    case "success":
    case "check":
    case "done":
      return "green";
    case "question":
    case "help":
    case "faq":
      return "yellow";
    case "warning":
    case "caution":
    case "attention":
      return "orange";
    case "failure":
    case "fail":
    case "missing":
    case "danger":
    case "error":
    case "bug":
      return "red";
    case "example":
      return "purple";
    case "quote":
    case "cite":
      return "gray";
    default:
      return "blue";
  }
}

/** The icon of a callout, plus its type as a title when the callout has none of its own. */
export class CalloutLabelWidget extends WidgetType {
  constructor(
    readonly type: string,
    readonly showName: boolean,
  ) {
    super();
  }
  eq(other: CalloutLabelWidget) {
    return other.type === this.type && other.showName === this.showName;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = "cm-md-callout-label";
    const icon = document.createElement("span");
    icon.className = "cm-md-callout-icon";
    icon.textContent = CALLOUT_ICONS[calloutColor(this.type)];
    el.appendChild(icon);
    if (this.showName) el.append(this.type.charAt(0).toUpperCase() + this.type.slice(1));
    return el;
  }
}

export class PlaceholderWidget extends WidgetType {
  constructor(readonly text: string) {
    super();
  }
  eq(other: PlaceholderWidget) {
    return other.text === this.text;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = "cm-md-placeholder";
    el.textContent = this.text;
    el.setAttribute("aria-hidden", "true");
    return el;
  }
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Enough inline Markdown for table cells. The input is escaped before any tag is added. */
export function renderInline(src: string): string {
  const code: string[] = [];
  let html = src.replace(/`([^`]+)`/g, (_, c: string) => `\u0000${code.push(c) - 1}\u0000`);
  html = escapeHtml(html)
    .replace(/\[\[([^[\]\n]+?)\]\]/g, (_, inner: string) => {
      const { target, alias } = parseWikiLinkInner(inner);
      return `<span class="cm-md-wikilink cm-md-wikilink-rendered" data-target="${target}">${alias ?? target}</span>`;
    })
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<span class="cm-md-link cm-md-link-rendered" data-href="$2">$1</span>')
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*]+)\*/g, "$1<em>$2</em>")
    .replace(/~~(.+?)~~/g, "<del>$1</del>");
  return html.replace(/\u0000(\d+)\u0000/g, (_, i: string) => `<code class="cm-md-inline-code">${escapeHtml(code[Number(i)])}</code>`);
}

function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const cells: string[] = [];
  let cell = "";
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "\\" && s[i + 1] === "|") {
      cell += "|";
      i++;
    } else if (s[i] === "|") {
      cells.push(cell.trim());
      cell = "";
    } else cell += s[i];
  }
  cells.push(cell.trim());
  return cells;
}

/** A GFM table drawn as an HTML table while the cursor is elsewhere. */
export class TableWidget extends WidgetType {
  constructor(readonly source: string) {
    super();
  }
  eq(other: TableWidget) {
    return other.source === this.source;
  }
  get estimatedHeight() {
    return this.source.split("\n").length * 36;
  }
  toDOM() {
    const [head = "", delimiter = "", ...rows] = this.source.split("\n");
    const align = splitRow(delimiter).map((d) => (d.startsWith(":") && d.endsWith(":") ? "center" : d.endsWith(":") ? "right" : "left"));
    const cells = (line: string, tag: "th" | "td") =>
      splitRow(line)
        .map((c, i) => `<${tag} style="text-align:${align[i] ?? "left"}">${renderInline(c)}</${tag}>`)
        .join("");
    const wrap = document.createElement("div");
    wrap.className = "cm-md-table";
    wrap.innerHTML = `<table><thead><tr>${cells(head, "th")}</tr></thead><tbody>${rows
      .filter((r) => r.trim())
      .map((r) => `<tr>${cells(r, "td")}</tr>`)
      .join("")}</tbody></table>`;
    return wrap;
  }
  ignoreEvent() {
    return false;
  }
}
