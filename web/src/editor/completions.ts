import { type Completion, type CompletionContext, type CompletionResult, type CompletionSection, startCompletion } from "@codemirror/autocomplete";
import type { EditorView } from "@codemirror/view";
import { editDiagramWhenShown } from "../components/PageEmbed";
import { addDays, today as todayOf } from "../lib/dates";
import { folderPath } from "../lib/folders";
import { cardLabel, eventName } from "../lib/plannerLinks";
import { plannerIndex } from "../stores/linkables";
import { mentionable } from "../stores/people";
import { useVault } from "../stores/vault";
import { pickFiles } from "./files";
import { isInCode } from "./livePreview";

type InkCompletion = Completion & { glyph?: string };

const CARD_KINDS = { story: "Story", task: "Task", bug: "Bug", epic: "Epic" } as const;

/** Draws the small icon box in front of each suggestion. */
export function renderGlyph(completion: Completion): Node | null {
  const glyph = (completion as InkCompletion).glyph;
  if (!glyph) return null;
  const el = document.createElement("span");
  el.className = "cm-ink-glyph";
  el.textContent = glyph;
  return el;
}

// ---- [[ links to notes ----

function insertLink(title: string) {
  return (view: EditorView, _c: Completion, from: number, to: number) => {
    // closeBrackets usually typed the "]]" already
    const closing = view.state.sliceDoc(to, to + 2) === "]]" ? "" : "]]";
    view.dispatch({
      changes: { from, to, insert: title + closing },
      selection: { anchor: from + title.length + 2 },
      userEvent: "input.complete",
    });
  };
}

/*
 * Both sources return every option once, with `validFor`, and let CodeMirror filter as you type.
 * A source that is asked again on each key leaves the menu disabled until it answers, so a quick
 * "/h2" + Enter would type a line break instead of picking Heading 2.
 */

export function wikilinkCompletions(ctx: CompletionContext): CompletionResult | null {
  const match = ctx.matchBefore(/\[\[[^[\]|#\n]*$/);
  if (!match) return null;
  const { notes, folders, activeNoteId, attachments, boardPages, calendars, diagrams } = useVault.getState();
  const where = (folderId: string | null) => folderPath(folderId, folders).join(" / ");
  // ![[ shows something in the note: an attachment or a page of the tree; [[ links to a note or a page
  const embed = ctx.state.sliceDoc(match.from - 1, match.from) === "!";
  const options: InkCompletion[] = embed
    ? Object.values(attachments).map((a) => ({ label: a.name, detail: where(a.folderId), glyph: "▣", type: "file", apply: insertLink(a.name) }))
    : Object.values(notes)
        .filter((n) => n.id !== activeNoteId)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .map((n, i) => ({
          label: n.title,
          detail: where(n.folderId),
          glyph: "◇",
          type: "note",
          // Recently edited notes first while nothing is typed
          boost: -Math.min(i, 99) / 10,
          apply: insertLink(n.title),
        }));
  for (const b of Object.values(boardPages)) options.push({ label: b.name, detail: `Board${b.folderId ? ` in ${where(b.folderId)}` : ""}`, glyph: "▦", type: "board", apply: insertLink(b.name) });
  for (const c of Object.values(calendars)) options.push({ label: c.name, detail: `Calendar${c.folderId ? ` in ${where(c.folderId)}` : ""}`, glyph: "◫", type: "calendar", apply: insertLink(c.name) });
  for (const d of Object.values(diagrams)) options.push({ label: d.name, detail: `Diagram${d.folderId ? ` in ${where(d.folderId)}` : ""}`, glyph: "⌘", type: "diagram", apply: insertLink(d.name) });
  if (!embed) {
    // Cards by their keys, found by key or title; events by their titles and days, those of the weeks around today
    const { cards, days, routines } = plannerIndex();
    for (const c of cards.values()) {
      options.push({ label: `${c.key} ${c.title}`, displayLabel: cardLabel(c), detail: CARD_KINDS[c.kind], glyph: "#", type: "card", boost: -2, apply: insertLink(c.key) });
    }
    const [from, to] = [addDays(todayOf(), -60), addDays(todayOf(), 180)];
    for (const e of days.values()) {
      if (e.day < from || e.day > to) continue;
      const name = eventName(e.title, e.day);
      options.push({ label: name, detail: "Event", glyph: "◷", type: "event", boost: -3, apply: insertLink(name) });
    }
    for (const [, list] of routines) {
      const r = list[0];
      options.push({ label: r.title, detail: "Routine: add a day to link one of its days", glyph: "↻", type: "event", boost: -3, apply: insertLink(r.title) });
    }
  }
  // A title that matches nothing simply links to a note that doesn't exist yet; clicking it creates it.
  return { from: match.from + 2, options, validFor: /^[^[\]|#\n]*$/ };
}

// ---- / commands ----

/** Makes a diagram in the note's folder, shows it where the cursor was, and opens it to draw. */
async function newDiagramHere(view: EditorView, at: number) {
  const s = useVault.getState();
  const folderId = s.activeNoteId ? (s.notes[s.activeNoteId]?.folderId ?? null) : null;
  const diagram = await s.createDiagram("Diagram", folderId, true);
  if (!diagram || !view.dom.isConnected) return;
  const pos = Math.min(at, view.state.doc.length);
  view.dispatch({ changes: { from: pos, insert: `![[${diagram.name}]]` }, userEvent: "input.complete" });
  // The embed opens its editor once it is on screen
  editDiagramWhenShown(diagram.id);
}

const BLOCKS: CompletionSection = { name: "Blocks", rank: 0 };
const INSERT: CompletionSection = { name: "Insert", rank: 1 };

type Run = (view: EditorView, from: number, to: number) => void;

interface SlashCommand {
  label: string;
  keywords: string;
  glyph: string;
  detail: string;
  section: CompletionSection;
  run: Run;
}

/** Block prefixes a line may already have: heading, quote or callout, task, bullet or number. */
const BLOCK_PREFIX = /^(\s*)(?:#{1,6}\s+|>\s?(?:\[![^\]]*\][+-]?\s?)?|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+)?/;

/** The text of the line holding [from, to] with the "/command" taken out. */
function lineWithout(view: EditorView, from: number, to: number) {
  const line = view.state.doc.lineAt(from);
  return { line, text: line.text.slice(0, from - line.from) + line.text.slice(to - line.from) };
}

/** Turns the current line into another kind of block, like Notion's "Turn into". */
function setPrefix(prefix: string): Run {
  return (view, from, to) => {
    const { line, text } = lineWithout(view, from, to);
    const m = BLOCK_PREFIX.exec(text)!;
    const rest = text.slice(m[0].length);
    const indent = /^[#>]/.test(prefix) ? "" : m[1];
    const insert = indent + prefix + rest;
    const caret = Math.min(Math.max(0, from - line.from - m[0].length), rest.length);
    view.dispatch({
      changes: { from: line.from, to: line.to, insert },
      selection: { anchor: line.from + indent.length + prefix.length + caret },
      userEvent: "input.complete",
    });
  };
}

/**
 * Inserts a block on its own line: in place of the current line when it is empty, below it otherwise.
 * `select` is an offset or [from, to] inside the block. Dividers and tables need a blank line above them,
 * or Markdown reads them as part of the paragraph.
 */
function insertBlock(block: string, select: number | [number, number], blankBefore = false): Run {
  return (view, from, to) => {
    const { line, text } = lineWithout(view, from, to);
    const [a, b] = typeof select === "number" ? [select, select] : select;
    if (!text.trim()) {
      const above = line.number > 1 ? view.state.doc.line(line.number - 1).text : "";
      const lead = blankBefore && above.trim() ? "\n" : "";
      const start = line.from + lead.length;
      view.dispatch({
        changes: { from: line.from, to: line.to, insert: lead + block },
        selection: { anchor: start + a, head: start + b },
        userEvent: "input.complete",
      });
      return;
    }
    const lead = blankBefore ? "\n\n" : "\n";
    const start = line.to - (to - from) + lead.length;
    view.dispatch({
      changes: [
        { from, to },
        { from: line.to, insert: lead + block },
      ],
      selection: { anchor: start + a, head: start + b },
      userEvent: "input.complete",
    });
  };
}

/** Inserts text where the "/command" was. */
function insertInline(text: () => string, select: (t: string) => number | [number, number], then?: (view: EditorView) => void): Run {
  return (view, from, to) => {
    const value = text();
    const sel = select(value);
    const [a, b] = typeof sel === "number" ? [sel, sel] : sel;
    view.dispatch({ changes: { from, to, insert: value }, selection: { anchor: from + a, head: from + b }, userEvent: "input.complete" });
    if (then) setTimeout(() => then(view), 0);
  };
}

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export const SLASH_COMMANDS: SlashCommand[] = [
  { label: "Text", keywords: "text paragraph plain", glyph: "T", detail: "Plain text", section: BLOCKS, run: setPrefix("") },
  { label: "Heading 1", keywords: "h1 heading title", glyph: "H1", detail: "Big section heading", section: BLOCKS, run: setPrefix("# ") },
  { label: "Heading 2", keywords: "h2 heading subtitle", glyph: "H2", detail: "Medium heading", section: BLOCKS, run: setPrefix("## ") },
  { label: "Heading 3", keywords: "h3 heading", glyph: "H3", detail: "Small heading", section: BLOCKS, run: setPrefix("### ") },
  { label: "Bulleted list", keywords: "bullet list ul unordered", glyph: "•", detail: "Simple list", section: BLOCKS, run: setPrefix("- ") },
  { label: "Numbered list", keywords: "number ordered list ol", glyph: "1.", detail: "List with numbers", section: BLOCKS, run: setPrefix("1. ") },
  { label: "To-do list", keywords: "todo task checkbox check", glyph: "☐", detail: "Track tasks", section: BLOCKS, run: setPrefix("- [ ] ") },
  { label: "Quote", keywords: "quote blockquote citation", glyph: "❝", detail: "Quoted text", section: BLOCKS, run: setPrefix("> ") },
  { label: "Callout", keywords: "callout note info admonition", glyph: "ℹ", detail: "Highlighted note", section: BLOCKS, run: setPrefix("> [!note] ") },
  { label: "Tip", keywords: "callout tip hint", glyph: "✦", detail: "Callout for a tip", section: BLOCKS, run: setPrefix("> [!tip] ") },
  { label: "Warning", keywords: "callout warning caution danger", glyph: "⚠", detail: "Callout for a warning", section: BLOCKS, run: setPrefix("> [!warning] ") },
  { label: "Code block", keywords: "code snippet fence pre", glyph: "</>", detail: "Code with highlighting", section: INSERT, run: insertBlock("```\n\n```", 4) },
  { label: "Divider", keywords: "divider separator hr line rule", glyph: "—", detail: "Horizontal line", section: INSERT, run: insertBlock("---\n", 4, true) },
  {
    label: "Table",
    keywords: "table grid columns",
    glyph: "⊞",
    detail: "Two-column table",
    section: INSERT,
    run: insertBlock("| Column 1 | Column 2 |\n| --- | --- |\n|  |  |", [2, 10], true),
  },
  {
    label: "Link to note",
    keywords: "link wikilink note page reference",
    glyph: "[[",
    detail: "Link another note",
    section: INSERT,
    run: insertInline(
      () => "[[]]",
      () => 2,
      (view) => startCompletion(view),
    ),
  },
  {
    label: "New diagram",
    keywords: "diagram draw drawing architecture flowchart boxes lines cloud",
    glyph: "⌘",
    detail: "Draw one, shown here and kept beside this note",
    section: INSERT,
    run: (view, from, to) => {
      view.dispatch({ changes: { from, to }, userEvent: "input.complete" });
      void newDiagramHere(view, from);
    },
  },
  {
    label: "Tasks",
    keywords: "tasks todo list area day week agenda",
    glyph: "☑",
    detail: "Your tasks for a day or a week, by area",
    section: INSERT,
    run: insertBlock("```tasks\nday: today\n```", [14, 19], true),
  },
  {
    label: "Board, calendar or diagram",
    keywords: "board kanban calendar diagram embed page show",
    glyph: "▦",
    detail: "Show one from the notes tree here",
    section: INSERT,
    run: insertInline(
      () => "![[]]",
      () => 3,
      (view) => startCompletion(view),
    ),
  },
  {
    label: "File",
    keywords: "file attach attachment upload image picture photo pdf",
    glyph: "⎘",
    detail: "An image or a PDF from your computer",
    section: INSERT,
    run: (view, from, to) => {
      view.dispatch({ changes: { from, to }, userEvent: "input.complete" });
      pickFiles(view);
    },
  },
  { label: "Image", keywords: "image picture photo img url", glyph: "▣", detail: "Image from a URL", section: INSERT, run: insertInline(() => "![](https://)", () => [4, 12]) },
  { label: "Date", keywords: "date today now", glyph: "◷", detail: "Today's date", section: INSERT, run: insertInline(today, (t) => t.length) },
  {
    label: "Due date",
    keywords: "due date deadline when calendar checkbox task",
    glyph: "📅",
    detail: "A day for a checkbox: it shows in Today and the calendar",
    section: INSERT,
    // "📅" is two units of text: the date after it is chosen, to type another
    run: insertInline(() => `📅 ${today()}`, (t) => [3, t.length]),
  },
];

/** What a card's description offers: what a note does, but what needs a note (its folder) to go in. */
const CARD_COMMANDS = SLASH_COMMANDS.filter((c) => c.label !== "New diagram" && c.label !== "File");

export function slashCompletions(ctx: CompletionContext, commands = SLASH_COMMANDS): CompletionResult | null {
  const match = ctx.matchBefore(/\/[\w-]*$/);
  if (!match) return null;
  const line = ctx.state.doc.lineAt(match.from);
  const before = match.from > line.from ? ctx.state.sliceDoc(match.from - 1, match.from) : "";
  if (before && !/\s/.test(before)) return null; // a/b, http://, 1/2
  if (isInCode(ctx.state, match.from)) return null;

  // What follows the slash starts a word of a command's name or keywords: "/diag" finds the diagrams, not "heading",
  // whose letters a fuzzy match would find too, ahead of them in an earlier section
  const typed = match.text.slice(1).toLowerCase();
  const fits = (cmd: SlashCommand) => !typed || `${cmd.label} ${cmd.keywords}`.toLowerCase().split(/[\s-]+/).some((w) => w.startsWith(typed));
  return {
    // apply() takes the slash out along with what follows it
    from: match.from + 1,
    filter: false,
    options: commands.filter(fits).map(
      (cmd, i): InkCompletion => ({
        // The label carries the keywords ("hr", "todo", "h2"…), as it did when CodeMirror matched it
        label: `${cmd.label} ${cmd.keywords}`,
        displayLabel: cmd.label,
        detail: cmd.detail,
        glyph: cmd.glyph,
        type: "command",
        section: cmd.section,
        boost: -i,
        apply: (view, _c, from, to) => cmd.run(view, from - 1, to),
      }),
    ),
  };
}

/**
 * The editor's only completion source. With two separate sources, every key press would set the idle one
 * to pending, and CodeMirror disables the menu while any source is pending, so Enter would miss it.
 */
// ---- @ people ----

/** People to @mention: the vault's members, who are told when the note is saved with their name in it. */
export function mentionCompletions(ctx: CompletionContext): CompletionResult | null {
  const match = ctx.matchBefore(/(?:^|[\s(])@[a-zA-Z0-9._-]*$/);
  if (!match || isInCode(ctx.state, ctx.pos)) return null;
  const at = match.from + match.text.indexOf("@");
  const options: InkCompletion[] = mentionable().map((p) => ({
    label: p.username,
    detail: p.displayName,
    glyph: "@",
    type: "person",
    apply: (view: EditorView, _c: Completion, from: number, to: number) =>
      view.dispatch({ changes: { from, to, insert: `${p.username} ` }, selection: { anchor: from + p.username.length + 1 }, userEvent: "input.complete" }),
  }));
  return options.length ? { from: at + 1, options, validFor: /^[a-zA-Z0-9._-]*$/ } : null;
}

export function inkCompletions(ctx: CompletionContext): CompletionResult | null {
  return slashCompletions(ctx) ?? wikilinkCompletions(ctx) ?? mentionCompletions(ctx);
}

/** A card's description's one completion source. */
export function cardCompletions(ctx: CompletionContext): CompletionResult | null {
  return slashCompletions(ctx, CARD_COMMANDS) ?? wikilinkCompletions(ctx) ?? mentionCompletions(ctx);
}
