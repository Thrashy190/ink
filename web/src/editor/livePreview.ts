import { syntaxTree } from "@codemirror/language";
import { type EditorState, type Range, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";
import { parseWikiLinkInner, titleKey } from "../lib/markdown";
import { attachmentUrl } from "../lib/api";
import { isImage } from "../lib/attachments";
import { plannerTarget } from "../stores/linkables";
import { currentFiles, currentPages, currentTitles } from "../stores/selectors";
import { PageEmbedWidget, TasksEmbedWidget } from "./embeds";
import { isPlainMarkdown } from "./mode";
import { focusedField, refreshDecorations, setFocused } from "./state";
import {
  BulletWidget,
  calloutColor,
  CalloutLabelWidget,
  CardTitleWidget,
  CheckboxWidget,
  CodeLangWidget,
  HrWidget,
  FileCardWidget,
  ImageWidget,
  PlaceholderWidget,
  TableWidget,
} from "./widgets";

/*
 * Live preview, Obsidian style: the text stays Markdown, but syntax marks are hidden and blocks are
 * styled unless the cursor is inside them. The ViewPlugin handles everything inside a line; tables
 * replace whole lines, which only a StateField may do, so they have a field of their own.
 */

const hidden = Decoration.replace({});
const bullet = Decoration.replace({ widget: new BulletWidget() });
const hr = Decoration.replace({ widget: new HrWidget() });
const checked = Decoration.replace({ widget: new CheckboxWidget(true) });
const unchecked = Decoration.replace({ widget: new CheckboxWidget(false) });
const placeholder = Decoration.widget({ widget: new PlaceholderWidget("Type / for commands, [[ to link a note"), side: 1 });

const CALLOUT_RE = /^(\s*>\s?)\[!([\w-]+)\]([+-]?)( ?)(.*)$/;
const CODE_NODES = new Set(["FencedCode", "CodeBlock", "InlineCode", "CodeText"]);

/** Whether the selection touches [from, to] while the editor has focus. */
function selectionTouches(state: EditorState, from: number, to: number): boolean {
  if (!state.field(focusedField, false)) return false;
  return state.selection.ranges.some((r) => r.from <= to && r.to >= from);
}

export function isInCode(state: EditorState, pos: number): boolean {
  for (let node: SyntaxNode | null = syntaxTree(state).resolveInner(pos, -1); node; node = node.parent) {
    if (CODE_NODES.has(node.name)) return true;
  }
  return false;
}

function buildDecorations(view: EditorView): DecorationSet {
  if (isPlainMarkdown()) return Decoration.none;
  const { state } = view;
  const doc = state.doc;
  const { from: viewFrom, to: viewTo } = view.viewport;
  const decos: Range<Decoration>[] = [];
  const titles = currentTitles();
  const files = currentFiles();
  const pages = currentPages();

  const active = (from: number, to: number) => selectionTouches(state, from, to);
  const lineActive = (pos: number) => {
    const line = doc.lineAt(pos);
    return active(line.from, line.to);
  };
  const hide = (from: number, to: number) => {
    if (to > from) decos.push(hidden.range(from, to));
  };
  /** Covers a mark plus the space after it, like "# " or "> ". */
  const withSpace = (to: number) => (doc.sliceString(to, to + 1) === " " ? to + 1 : to);
  const lineClass = (from: number, to: number, cls: string) => {
    const first = doc.lineAt(Math.max(from, viewFrom)).number;
    const last = doc.lineAt(Math.min(to, viewTo)).number;
    for (let n = first; n <= last; n++) decos.push(Decoration.line({ class: cls }).range(doc.line(n).from));
  };

  syntaxTree(state).iterate({
    from: viewFrom,
    to: viewTo,
    enter(ref) {
      const { name, from, to } = ref;
      const node = ref.node;

      if (/^ATXHeading\d$/.test(name)) {
        decos.push(Decoration.line({ class: `cm-md-h cm-md-h${name.slice(-1)}` }).range(doc.lineAt(from).from));
        return;
      }

      switch (name) {
        case "SetextHeading1":
        case "SetextHeading2": {
          const underline = node.getChild("HeaderMark");
          const textEnd = underline ? doc.lineAt(underline.from).from - 1 : to;
          lineClass(from, Math.max(from, textEnd), `cm-md-h cm-md-h${name.slice(-1)}`);
          if (underline && !lineActive(underline.from)) hide(underline.from, underline.to);
          return;
        }

        case "HeaderMark": {
          if (!node.parent?.name.startsWith("ATX") || lineActive(from)) return;
          if (from === node.parent.from) hide(from, withSpace(to));
          else hide(doc.sliceString(from - 1, from) === " " ? from - 1 : from, to); // closing ###
          return;
        }

        case "EmphasisMark":
        case "StrikethroughMark": {
          const parent = node.parent;
          if (parent && !active(parent.from, parent.to)) hide(from, to);
          return;
        }

        case "InlineCode": {
          decos.push(Decoration.mark({ class: "cm-md-inline-code" }).range(from, to));
          if (!active(from, to)) for (const mark of node.getChildren("CodeMark")) hide(mark.from, mark.to);
          return false;
        }

        case "Link": {
          const marks = node.getChildren("LinkMark");
          const url = node.getChild("URL");
          if (marks.length < 4 || !url) return; // reference links are left as they are
          const textFrom = marks[0].to;
          const textTo = marks[1].from;
          if (textTo <= textFrom) return;
          const rendered = !active(from, to);
          decos.push(
            Decoration.mark({
              class: rendered ? "cm-md-link cm-md-link-rendered" : "cm-md-link",
              attributes: { "data-href": doc.sliceString(url.from, url.to) },
            }).range(textFrom, textTo),
          );
          if (rendered) {
            hide(from, textFrom);
            hide(textTo, to);
          }
          return;
        }

        case "Image": {
          const url = node.getChild("URL");
          if (!url) return false;
          const marks = node.getChildren("LinkMark");
          const alt = marks.length >= 2 ? doc.sliceString(marks[0].to, marks[1].from) : "";
          const widget = new ImageWidget(doc.sliceString(url.from, url.to), alt);
          if (active(from, to)) decos.push(Decoration.widget({ widget, side: 1 }).range(to));
          else decos.push(Decoration.replace({ widget }).range(from, to));
          return false;
        }

        case "WikiLink": {
          const inner = doc.sliceString(from + 2, to - 2);
          const { target } = parseWikiLinkInner(inner);
          if (!target) return false;
          // ![[file]] shows an attachment: an image, or a card for a PDF
          const file = files.get(target.toLowerCase());
          if (file && doc.sliceString(from - 1, from) === "!") {
            const widget = isImage(file) ? new ImageWidget(attachmentUrl(file.id), file.name) : new FileCardWidget(file.id, file.name, file.size);
            if (active(from - 1, to)) decos.push(Decoration.widget({ widget, side: 1 }).range(to));
            else decos.push(Decoration.replace({ widget }).range(from - 1, to));
            return false;
          }
          // ![[board]], ![[calendar]] or ![[diagram]] shows a page of the tree
          const page = pages.get(target.toLowerCase());
          if (page && !titles.has(titleKey(target)) && doc.sliceString(from - 1, from) === "!") {
            const widget = new PageEmbedWidget(page.kind, page.id);
            if (active(from - 1, to)) decos.push(Decoration.widget({ widget, side: 1 }).range(to));
            else decos.push(Decoration.replace({ widget }).range(from - 1, to));
            return false;
          }
          const rendered = !active(from, to);
          // Not a note, an attachment or a page: maybe a card (WEB-12) or an event ("Team sync 2026-12-08")
          const planner = !titles.has(titleKey(target)) && !file && !page ? plannerTarget(target) : null;
          const cls = ["cm-md-wikilink", rendered && "cm-md-wikilink-rendered", !titles.has(titleKey(target)) && !file && !page && !planner && "cm-md-wikilink-unresolved"]
            .filter(Boolean)
            .join(" ");
          const mark = Decoration.mark({ class: cls, attributes: { "data-target": target } });
          if (rendered) {
            const pipe = inner.indexOf("|");
            const textFrom = pipe === -1 ? from + 2 : from + 3 + pipe;
            hide(from, textFrom);
            hide(to - 2, to);
            if (to - 2 > textFrom) decos.push(mark.range(textFrom, to - 2));
            // A card's key alone says little: its title follows, unless the link says what to show
            if (planner?.kind === "card" && pipe === -1) {
              decos.push(Decoration.widget({ widget: new CardTitleWidget(target, planner.card.title, planner.card.done), side: 1 }).range(to));
            }
          } else decos.push(mark.range(from, to));
          return false;
        }

        case "Tag": {
          const cls = active(from, to) ? "cm-md-tag" : "cm-md-tag cm-md-tag-rendered";
          decos.push(Decoration.mark({ class: cls, attributes: { "data-tag": doc.sliceString(from, to) } }).range(from, to));
          return false;
        }

        case "Mention":
          decos.push(Decoration.mark({ class: "cm-md-mention" }).range(from, to));
          return false;

        case "URL": {
          const parent = node.parent?.name;
          if (parent === "Link" || parent === "Image") return;
          decos.push(
            Decoration.mark({
              class: "cm-md-url",
              attributes: { "data-href": doc.sliceString(from, to), title: "Ctrl/⌘ + click to open" },
            }).range(from, to),
          );
          return;
        }

        case "Blockquote": {
          const first = doc.lineAt(from);
          const callout = CALLOUT_RE.exec(first.text);
          if (!callout) {
            lineClass(from, to, "cm-md-quote");
            return;
          }
          const type = callout[2].toLowerCase();
          lineClass(from, to, `cm-md-callout cm-md-callout-${calloutColor(type)}`);
          decos.push(Decoration.line({ class: "cm-md-callout-title" }).range(first.from));
          if (!lineActive(first.from)) {
            const markerFrom = first.from + callout[1].length;
            const markerTo = markerFrom + callout[2].length + 3 + callout[3].length + callout[4].length;
            decos.push(Decoration.replace({ widget: new CalloutLabelWidget(type, !callout[5].trim()) }).range(markerFrom, markerTo));
          }
          return;
        }

        case "QuoteMark": {
          if (!lineActive(from)) hide(from, withSpace(to));
          return;
        }

        case "ListMark": {
          const item = node.parent;
          const list = item?.parent;
          if (!item || !list) return;
          const taskMarker = item.getChild("Task")?.getChild("TaskMarker");
          if (taskMarker) {
            if (!active(from, taskMarker.to)) hide(from, taskMarker.from);
          } else if (list.name === "BulletList") {
            if (!active(from, to)) decos.push(bullet.range(from, to));
          } else {
            decos.push(Decoration.mark({ class: "cm-md-ordered" }).range(from, to));
          }
          return;
        }

        case "TaskMarker": {
          const done = /x/i.test(doc.sliceString(from + 1, to - 1));
          const listMark = node.parent?.parent?.getChild("ListMark");
          if (!active(listMark?.from ?? from, to)) decos.push((done ? checked : unchecked).range(from, to));
          const task = node.parent;
          if (done && task && task.to > to + 1) decos.push(Decoration.mark({ class: "cm-md-task-done" }).range(to + 1, task.to));
          return;
        }

        case "HorizontalRule": {
          if (!lineActive(from)) decos.push(hr.range(from, to));
          return;
        }

        case "FencedCode": {
          const first = doc.lineAt(from);
          const last = doc.lineAt(to);
          lineClass(from, to, "cm-md-codeblock");
          decos.push(Decoration.line({ class: "cm-md-codeblock-first" }).range(first.from));
          decos.push(Decoration.line({ class: "cm-md-codeblock-last" }).range(last.from));
          if (!active(from, to)) {
            const info = node.getChild("CodeInfo");
            decos.push(Decoration.replace({ widget: new CodeLangWidget(info ? doc.sliceString(info.from, info.to) : "") }).range(first.from, first.to));
            if (last.number > first.number && /^\s*(`{3,}|~{3,})\s*$/.test(last.text)) hide(last.from, last.to);
          }
          return false;
        }

        case "CodeBlock": {
          lineClass(from, to, "cm-md-codeblock cm-md-codeblock-indented");
          return false;
        }

        case "Table": {
          // Drawn by tableField while the cursor is outside; shown as aligned text while editing.
          if (active(from, to)) lineClass(from, to, "cm-md-table-source");
          return false;
        }
      }
    },
  });

  // Notion-style hint on the empty line being edited
  const { main } = state.selection;
  if (state.field(focusedField, false) && main.empty) {
    const line = doc.lineAt(main.head);
    if (line.length === 0 && !isInCode(state, line.from)) decos.push(placeholder.range(line.from));
  }

  return Decoration.set(decos, true);
}

const livePreviewPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildDecorations(view);
    }
    update(u: ViewUpdate) {
      const refreshed = u.transactions.some((tr) => tr.effects.some((e) => e.is(refreshDecorations) || e.is(setFocused)));
      if (u.docChanged || u.viewportChanged || u.selectionSet || refreshed || syntaxTree(u.startState) !== syntaxTree(u.state)) {
        this.decorations = buildDecorations(u.view);
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

function buildTables(state: EditorState): DecorationSet {
  if (isPlainMarkdown()) return Decoration.none;
  const decos: Range<Decoration>[] = [];
  syntaxTree(state).iterate({
    enter(ref) {
      if (ref.name === "Table") {
        const from = state.doc.lineAt(ref.from).from;
        const to = state.doc.lineAt(ref.to).to;
        if (!selectionTouches(state, from, to)) {
          decos.push(Decoration.replace({ widget: new TableWidget(state.sliceDoc(from, to)), block: true }).range(from, to));
        }
        return false;
      }
      // A ```tasks block shows the list it asks for, unless the cursor is in it
      if (ref.name === "FencedCode") {
        const info = ref.node.getChild("CodeInfo");
        if (info && state.sliceDoc(info.from, info.to).trim().toLowerCase() === "tasks") {
          const from = state.doc.lineAt(ref.from).from;
          const to = state.doc.lineAt(ref.to).to;
          const text = ref.node.getChild("CodeText");
          if (!selectionTouches(state, from, to)) {
            decos.push(Decoration.replace({ widget: new TasksEmbedWidget(text ? state.sliceDoc(text.from, text.to) : ""), block: true }).range(from, to));
          }
        }
        return false;
      }
      // Tables only live at the top level or inside lists and quotes
      if (ref.name === "CodeBlock" || ref.name === "Paragraph") return false;
    },
  });
  return Decoration.set(decos, true);
}

const tableField = StateField.define<DecorationSet>({
  create: buildTables,
  update(decos, tr) {
    if (tr.docChanged || tr.selection || tr.effects.some((e) => e.is(setFocused) || e.is(refreshDecorations)) || syntaxTree(tr.startState) !== syntaxTree(tr.state)) {
      return buildTables(tr.state);
    }
    return decos.map(tr.changes);
  },
  provide: (field) => EditorView.decorations.from(field),
});

export const livePreview = [livePreviewPlugin, tableField];
