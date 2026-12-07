import { type ChangeSpec, EditorSelection } from "@codemirror/state";
import { indentLess } from "@codemirror/commands";
import type { Command, KeyBinding } from "@codemirror/view";

/** Wraps the selection in `mark`, or unwraps it when it is already wrapped. */
export function toggleWrap(mark: string): Command {
  return (view) => {
    const n = mark.length;
    const tr = view.state.changeByRange((range) => {
      const before = view.state.sliceDoc(range.from - n, range.from);
      const after = view.state.sliceDoc(range.to, range.to + n);
      if (before === mark && after === mark) {
        return {
          changes: [
            { from: range.from - n, to: range.from },
            { from: range.to, to: range.to + n },
          ],
          range: EditorSelection.range(range.from - n, range.to - n),
        };
      }
      return {
        changes: [
          { from: range.from, insert: mark },
          { from: range.to, insert: mark },
        ],
        range: EditorSelection.range(range.from + n, range.to + n),
      };
    });
    view.dispatch(view.state.update(tr, { scrollIntoView: true, userEvent: "input.format" }));
    return true;
  };
}

/** Ctrl/⌘+K: wraps the selection in a Markdown link and puts the cursor where the missing part goes. */
export const insertLink: Command = (view) => {
  const tr = view.state.changeByRange((range) => {
    const text = view.state.sliceDoc(range.from, range.to);
    if (!text) return { changes: { from: range.from, insert: "[]()" }, range: EditorSelection.cursor(range.from + 1) };
    if (/^https?:\/\/\S+$/.test(text)) {
      return { changes: { from: range.from, to: range.to, insert: `[](${text})` }, range: EditorSelection.cursor(range.from + 1) };
    }
    return { changes: { from: range.from, to: range.to, insert: `[${text}]()` }, range: EditorSelection.cursor(range.from + text.length + 3) };
  });
  view.dispatch(view.state.update(tr, { scrollIntoView: true, userEvent: "input.format" }));
  return true;
};

const TASK_LINE = /^(\s*)([-*+]\s+)?(\[[ xX]\](?:\s+|$))?/;

/** Ctrl/⌘+Enter: checks or unchecks a task; turns a list item or a plain line into a task. */
export const toggleTask: Command = (view) => {
  const { state } = view;
  const changes: ChangeSpec[] = [];
  const done = new Set<number>();
  for (const range of state.selection.ranges) {
    for (let pos = range.from; pos <= range.to; ) {
      const line = state.doc.lineAt(pos);
      if (!done.has(line.number)) {
        done.add(line.number);
        const m = TASK_LINE.exec(line.text)!;
        const bulletEnd = line.from + m[1].length + (m[2]?.length ?? 0);
        if (m[3]) changes.push({ from: bulletEnd + 1, to: bulletEnd + 2, insert: m[3][1] === " " ? "x" : " " });
        else if (m[2]) changes.push({ from: bulletEnd, insert: "[ ] " });
        else changes.push({ from: line.from + m[1].length, insert: "- [ ] " });
      }
      pos = line.to + 1;
    }
  }
  view.dispatch({ changes, userEvent: "input.toggle" });
  return true;
};

const EMPTY_ITEM = /^(\s*)(?:[-*+]|\d+[.)])(?=\s)(?:\s+\[[ xX]\])?\s*$/;
const EMPTY_QUOTE = /^\s*(?:>\s?)+(?:\[![\w-]*\][+-]?\s*)?$/;

/**
 * Enter on an empty list item or quote line ends the block, as in Notion and Obsidian.
 * A nested item moves one level out instead. Anything else falls through to Markdown's Enter.
 */
export const exitEmptyBlock: Command = (view) => {
  const { state } = view;
  const sel = state.selection.main;
  if (state.selection.ranges.length > 1 || !sel.empty) return false;
  const line = state.doc.lineAt(sel.head);
  if (sel.head !== line.to) return false;
  const item = EMPTY_ITEM.exec(line.text);
  if (item && item[1].length > 0) return indentLess(view);
  if (!item && !EMPTY_QUOTE.test(line.text)) return false;
  view.dispatch({ changes: { from: line.from, to: line.to }, userEvent: "delete" });
  return true;
};

export const formattingKeymap: KeyBinding[] = [
  { key: "Mod-b", run: toggleWrap("**") },
  { key: "Mod-i", run: toggleWrap("*") },
  { key: "Mod-Shift-x", run: toggleWrap("~~") },
  { key: "Mod-e", run: toggleWrap("`") },
  { key: "Mod-k", run: insertLink },
  { key: "Mod-Enter", run: toggleTask },
];
