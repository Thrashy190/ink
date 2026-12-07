import { EditorState, Transaction } from "@codemirror/state";
import { EditorView, placeholder as placeholderText } from "@codemirror/view";
import { useEffect, useRef } from "react";
import { cardCompletions } from "../editor/completions";
import { createExtensions } from "../editor/extensions";
import { refreshDecorations } from "../editor/state";
import { useMe } from "../stores/me";
import { useVault } from "../stores/vault";

const SAVE_AFTER = 700;

/**
 * Markdown that formats itself as it is written, as a note does, for what is not a note: a card's description. It has
 * the note's [[links]], @mentions and / commands, but no files (they go into a note's folder). What is typed is saved a
 * moment after the typing stops, and when the field is left; a change from elsewhere shows when nothing is being typed.
 */
export function MarkdownField({ value, onSave, editable, placeholder, label }: { value: string; onSave: (text: string) => void; editable: boolean; placeholder: string; label: string }) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  // What was typed and not saved yet, and when it will be
  const pending = useRef<{ text: string; timer: number } | null>(null);
  const save = useRef(onSave);
  save.current = onSave;

  const flush = () => {
    const p = pending.current;
    if (!p) return;
    clearTimeout(p.timer);
    pending.current = null;
    save.current(p.text);
  };

  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          createExtensions(
            (u) => {
              if (!u.docChanged || u.transactions.every((tr) => tr.annotation(Transaction.remote))) return;
              const text = u.state.doc.toString();
              if (pending.current) clearTimeout(pending.current.timer);
              pending.current = { text, timer: window.setTimeout(flush, SAVE_AFTER) };
            },
            { completions: cardCompletions, files: false, label },
          ),
          placeholderText(placeholder),
          EditorView.editable.of(editable),
          EditorState.readOnly.of(!editable),
          EditorView.domEventHandlers({ blur: () => flush() }),
        ],
      }),
    });
    view.current = v;
    // [[links]] that start or stop resolving, and formatted or plain Markdown as the person chose
    const offVault = useVault.subscribe((s, prev) => s.structureVersion !== prev.structureVersion && v.dispatch({ effects: refreshDecorations.of(null) }));
    const offMode = useMe.subscribe((s, prev) => s.settings.editorMode !== prev.settings.editorMode && v.dispatch({ effects: refreshDecorations.of(null) }));
    return () => {
      offVault();
      offMode();
      flush();
      v.destroy();
      view.current = null;
    };
    // Made once: the card's own dialog makes another for another card
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Changed elsewhere (another tab, someone else): shown, unless something typed here is waiting to be saved
  useEffect(() => {
    const v = view.current;
    if (!v || pending.current || v.state.doc.toString() === value) return;
    v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value }, annotations: Transaction.remote.of(true) });
  }, [value]);

  return <div ref={host} className="ink-editor ink-field" />;
}
