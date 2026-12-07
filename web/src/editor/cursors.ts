// Other people's cursors and selections in the open note, in each person's colour, with their name over the cursor.
import { StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";

export interface RemoteCursor {
  name: string;
  color: string;
  anchor: number;
  head: number;
}

/** Replaces the cursors shown: positions are in the sender's text, which may be a change or two away from this one. */
export const setRemoteCursors = StateEffect.define<RemoteCursor[]>();

class Caret extends WidgetType {
  constructor(
    readonly name: string,
    readonly color: string,
  ) {
    super();
  }
  eq(other: Caret) {
    return other.name === this.name && other.color === this.color;
  }
  toDOM() {
    const caret = document.createElement("span");
    caret.className = "cm-remote-caret";
    caret.style.borderColor = this.color;
    caret.setAttribute("aria-hidden", "true");
    const label = document.createElement("span");
    label.className = "cm-remote-name";
    label.style.background = this.color;
    label.textContent = this.name;
    caret.append(label);
    return caret;
  }
  ignoreEvent() {
    return true;
  }
}

function build(cursors: RemoteCursor[], length: number): DecorationSet {
  const ranges = [];
  for (const c of cursors) {
    const anchor = Math.min(c.anchor, length);
    const head = Math.min(c.head, length);
    if (anchor !== head) {
      ranges.push(Decoration.mark({ attributes: { style: `background-color: ${c.color}33` } }).range(Math.min(anchor, head), Math.max(anchor, head)));
    }
    ranges.push(Decoration.widget({ widget: new Caret(c.name, c.color), side: 1 }).range(head));
  }
  return Decoration.set(ranges, true);
}

export const remoteCursors = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) if (e.is(setRemoteCursors)) deco = build(e.value, tr.state.doc.length);
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});
