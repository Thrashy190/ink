import { Annotation, StateEffect, StateField } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

/** Marks changes that came from the API (a rename elsewhere rewrote this note's links), so they aren't saved back. */
export const remoteChange = Annotation.define<boolean>();

/** Asks the live preview to redraw, e.g. after a note is created and a [[link]] to it now resolves. */
export const refreshDecorations = StateEffect.define<null>();

export const setFocused = StateEffect.define<boolean>();

/**
 * Whether the editor has focus. Markdown syntax is revealed around the cursor only while editing;
 * when the editor loses focus the whole note renders.
 */
export const focusedField = StateField.define<boolean>({
  create: () => false,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setFocused)) value = e.value;
    return value;
  },
});

export const focusTracking = [focusedField, EditorView.focusChangeEffect.of((_state, focusing) => setFocused.of(focusing))];
