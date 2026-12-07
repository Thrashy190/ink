import { EditorState, Transaction } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { memo, useEffect, useRef } from "react";
import { editorBridge } from "../editor/bridge";
import { remoteCursors, setRemoteCursors } from "../editor/cursors";
import { createExtensions } from "../editor/extensions";
import { refreshDecorations, setFocused } from "../editor/state";
import { NoteSync, setCurrentSync } from "../editor/sync";
import { colorFor, usePresence } from "../stores/presence";
import { useMe } from "../stores/me";
import { useSession } from "../stores/session";
import { mayEditNote, useVault } from "../stores/vault";

/**
 * One CodeMirror view for the open vault. Switching notes swaps its state; each note's state is kept (editor/sync.ts),
 * so undo history and the cursor survive going back and forth. The text is kept in step with the server and with
 * whoever else has the note open.
 */
export const Editor = memo(function Editor({ noteId }: { noteId: string }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const syncRef = useRef<NoteSync | null>(null);

  useEffect(() => {
    let sync: NoteSync | null = null;
    const base = [createExtensions((u) => sync?.update(u)), remoteCursors];
    // A note someone may only read takes no typing, and no change from a checkbox or a command either: only the server's
    const extensions = (noteId: string) => {
      const canWrite = mayEditNote(noteId);
      return [
        base,
        EditorView.editable.of(canWrite),
        EditorState.readOnly.of(!canWrite),
        EditorState.changeFilter.of((tr) => canWrite || tr.annotation(Transaction.remote) === true),
      ];
    };
    const view = new EditorView({ parent: hostRef.current! });
    sync = new NoteSync({
      view,
      extensions,
      onContent: (id, content) => useVault.getState().setContent(id, content),
      onSaveState: (saveState) => useVault.setState({ saveState }),
      onConflict: (id, text) => void useVault.getState().keepConflict(id, text),
      onError: (message) => useVault.getState().toast(message),
    });
    viewRef.current = view;
    syncRef.current = sync;
    setCurrentSync(sync);
    return () => {
      setCurrentSync(null);
      sync.destroy();
      editorBridge.detach(view);
      view.destroy();
      viewRef.current = syncRef.current = null;
    };
  }, []);

  useEffect(() => {
    const view = viewRef.current!;
    syncRef.current!.open(noteId, useVault.getState().notes[noteId]?.content ?? "");
    view.dispatch({ effects: setFocused.of(view.hasFocus) });
    editorBridge.attach(view, noteId);
    showCursors(view, noteId);
  }, [noteId]);

  // A [[link]] may have started or stopped resolving; and other people's cursors move
  useEffect(() => {
    const offVault = useVault.subscribe((s, prev) => {
      if (s.structureVersion !== prev.structureVersion) viewRef.current?.dispatch({ effects: refreshDecorations.of(null) });
    });
    const offPresence = usePresence.subscribe(() => viewRef.current && showCursors(viewRef.current, noteId));
    // Formatted or plain Markdown, as the person chose
    const offMode = useMe.subscribe((s, prev) => {
      if (s.settings.editorMode !== prev.settings.editorMode) viewRef.current?.dispatch({ effects: refreshDecorations.of(null) });
    });
    return () => {
      offVault();
      offPresence();
      offMode();
    };
  }, [noteId]);

  return <div ref={hostRef} className="ink-editor" />;
});

function showCursors(view: EditorView, noteId: string) {
  const me = useSession.getState().info?.user?.id;
  const cursors = Object.values(usePresence.getState().people)
    .filter((p) => p.note === noteId && p.user.id !== me)
    .map((p) => ({ name: p.user.displayName || p.user.username, color: colorFor(p.user.id), anchor: p.anchor, head: p.head }));
  view.dispatch({ effects: setRemoteCursors.of(cursors) });
}
