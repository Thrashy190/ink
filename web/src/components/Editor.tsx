import { EditorState, Transaction } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { memo, useEffect, useMemo, useRef } from "react";
import { editorBridge } from "../editor/bridge";
import { createExtensions } from "../editor/extensions";
import { refreshDecorations, remoteChange, setFocused } from "../editor/state";
import { useVault } from "../stores/vault";

/** The smallest single edit that turns `a` into `b`, so the cursor stays put when text arrives from the API. */
function diff(a: string, b: string) {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  return { from: start, to: endA, insert: b.slice(start, endB) };
}

/**
 * One CodeMirror view for the whole session. Switching notes swaps its state, and the state of each
 * note is kept so that undo history and the cursor survive going back and forth.
 */
export const Editor = memo(function Editor({ noteId }: { noteId: string }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const noteIdRef = useRef(noteId);
  /** Text known to be both in the editor and in the store. */
  const syncedRef = useRef("");
  const statesRef = useRef(new Map<string, EditorState>());

  // The workspace mounts again for each vault, so whether it can be changed is known here once
  const extensions = useMemo(() => {
    const canWrite = useVault.getState().canWrite;
    return [
      createExtensions((content) => {
        syncedRef.current = content;
        useVault.getState().updateContent(noteIdRef.current, content);
      }),
      // A reader's editor takes no typing, and no change from a checkbox or a command either: only text from the API
      EditorView.editable.of(canWrite),
      EditorState.readOnly.of(!canWrite),
      EditorState.changeFilter.of((tr) => canWrite || tr.annotation(remoteChange) === true),
    ];
  }, []);

  useEffect(() => {
    const view = new EditorView({ parent: hostRef.current! });
    viewRef.current = view;
    return () => {
      editorBridge.detach(view);
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  useEffect(() => {
    const view = viewRef.current!;
    const previous = noteIdRef.current;
    if (previous !== noteId) statesRef.current.set(previous, view.state);
    noteIdRef.current = noteId;

    const content = useVault.getState().notes[noteId]?.content ?? "";
    const cached = statesRef.current.get(noteId);
    view.setState(cached && cached.doc.toString() === content ? cached : EditorState.create({ doc: content, extensions }));
    view.dispatch({ effects: setFocused.of(view.hasFocus) });
    syncedRef.current = content;
    editorBridge.attach(view, noteId);
  }, [noteId, extensions]);

  // Text can change without typing: a rename elsewhere rewrites links in this note.
  useEffect(
    () =>
      useVault.subscribe((s, prev) => {
        const view = viewRef.current;
        if (!view) return;
        const id = noteIdRef.current;
        const note = s.notes[id];
        if (note && note !== prev.notes[id] && note.content !== syncedRef.current) {
          syncedRef.current = note.content;
          const current = view.state.doc.toString();
          if (current !== note.content) {
            view.dispatch({ changes: diff(current, note.content), annotations: [remoteChange.of(true), Transaction.addToHistory.of(false)] });
          }
        }
        // A [[link]] may have started or stopped resolving
        if (s.structureVersion !== prev.structureVersion) view.dispatch({ effects: refreshDecorations.of(null) });
      }),
    [],
  );

  return <div ref={hostRef} className="ink-editor" />;
});
