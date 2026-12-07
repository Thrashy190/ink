import { EditorSelection } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

/*
 * Lets the side panels act on the editor: jump to a heading, a search match or a backlink.
 * A jump into a note that isn't open yet waits here until the editor has switched to it.
 */

let view: EditorView | null = null;
let noteId: string | null = null;
let pending: { noteId: string; from: number; to: number } | null = null;

function select(v: EditorView, from: number, to: number) {
  const max = v.state.doc.length;
  const a = Math.min(from, max);
  const b = Math.min(to, max);
  v.dispatch({ selection: EditorSelection.range(a, b), effects: EditorView.scrollIntoView(a, { y: "center" }) });
  v.focus();
}

export const editorBridge = {
  /** Called by the editor each time it shows a note. */
  attach(v: EditorView, id: string) {
    view = v;
    noteId = id;
    if (pending?.noteId === id) {
      const { from, to } = pending;
      pending = null;
      // Wait a frame so the new document is measured before scrolling to it.
      requestAnimationFrame(() => view === v && select(v, from, to));
    }
  },
  detach(v: EditorView) {
    if (view === v) view = noteId = null;
  },
  /** Selects [from, to] in a note, now or as soon as it opens. */
  reveal(id: string, from: number, to = from) {
    if (view && noteId === id) select(view, from, to);
    else pending = { noteId: id, from, to };
  },
  focusStart() {
    if (!view) return;
    view.dispatch({ selection: EditorSelection.cursor(0) });
    view.focus();
  },
  focusEnd() {
    if (!view) return;
    view.dispatch({ selection: EditorSelection.cursor(view.state.doc.length), scrollIntoView: true });
    view.focus();
  },
  get contentBottom(): number {
    return view ? view.contentDOM.getBoundingClientRect().bottom : 0;
  },
};
