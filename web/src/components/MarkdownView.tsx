import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { useEffect, useRef } from "react";
import { createExtensions } from "../editor/extensions";

/** Markdown drawn as a note is, to read only: the guide's pages. */
export function MarkdownView({ text, label }: { text: string; label: string }) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  useEffect(() => {
    const extensions = [createExtensions(() => {}, { completions: () => null, files: false, label }), EditorView.editable.of(false), EditorState.readOnly.of(true)];
    const v = new EditorView({ parent: host.current!, state: EditorState.create({ doc: text, extensions }) });
    view.current = v;
    return () => v.destroy();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const v = view.current;
    if (v && v.state.doc.toString() !== text) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text } });
  }, [text]);
  return <div ref={host} className="ink-editor" />;
}
