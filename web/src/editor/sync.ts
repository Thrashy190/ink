// Keeps the open note in step with the server, which holds the text everyone edits (internal/live/hub.go), with
// @codemirror/collab: changes typed here are sent as they happen, the server takes them when they start from its latest
// version and sends every change it takes to everyone with the note open. Changes typed meanwhile are moved over the
// ones that arrive, so nobody's typing is lost.
import { collab, getSyncedVersion, receiveUpdates, sendableUpdates } from "@codemirror/collab";
import { ChangeSet, EditorSelection, EditorState, type Extension, Transaction } from "@codemirror/state";
import { EditorView, type ViewUpdate } from "@codemirror/view";
import type { SaveState } from "../lib/types";
import { live, type LiveMessage } from "../lib/live";

export interface SyncHost {
  view: EditorView;
  /** What a note's editor state has, besides the collab plugin: it may differ from note to note (a guest may edit some
   * and only read others). */
  extensions: (noteId: string) => Extension;
  /** The note's text changed, typed here or arriving from the server. */
  onContent(noteId: string, content: string): void;
  onSaveState(state: SaveState): void;
  /** Text typed here that could not be put over the server's: it was not sent, and is about to be replaced. */
  onConflict(noteId: string, text: string): void;
  onError(message: string): void;
}

/** A note's editor state kept while another note is open, so its undo history and cursor survive. */
interface Kept {
  state: EditorState;
  epoch: string;
}

/** States kept for the open vault's notes (forgotten when another vault opens). */
const kept = new Map<string, Kept>();
export const forgetKeptStates = () => kept.clear();

/** The note's text while the server's copy is on its way: shown, not editable. */
const waiting: Extension = [EditorState.readOnly.of(true), EditorState.changeFilter.of(() => false)];

export class NoteSync {
  noteId: string | null = null;
  /** The epoch of the server's copy this state follows; null while waiting for it. */
  private epoch: string | null = null;
  private pushing = false;
  private cursorTimer: ReturnType<typeof setTimeout> | undefined;
  private waiters: (() => void)[] = [];
  private off: () => void;
  private lastState: SaveState = "saved";

  constructor(private host: SyncHost) {
    this.off = live.on((m) => this.onMessage(m));
  }

  destroy() {
    this.keep();
    this.off();
    clearTimeout(this.cursorTimer);
    live.send({ t: "close" });
    this.noteId = null;
  }

  /** Shows a note: the state kept for it, or its text from the vault until the server's copy arrives. */
  open(noteId: string, content: string) {
    this.keep();
    this.noteId = noteId;
    this.pushing = false;
    const k = kept.get(noteId);
    if (k) {
      this.host.view.setState(k.state);
      this.epoch = k.epoch;
    } else {
      this.host.view.setState(EditorState.create({ doc: content, extensions: [this.host.extensions(noteId), waiting] }));
      this.epoch = null;
    }
    this.request();
    this.report();
  }

  /** Waits until everything typed has been taken by the server, for up to ms; says whether it was. */
  flush(ms = 5000): Promise<boolean> {
    if (this.saveState() === "saved") return Promise.resolve(true);
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(this.saveState() === "saved"), ms);
      this.waiters.push(() => {
        clearTimeout(timer);
        resolve(true);
      });
    });
  }

  /** Called by the editor for every update. */
  update(u: ViewUpdate) {
    if (!this.noteId) return;
    if (u.docChanged) {
      this.host.onContent(this.noteId, u.state.doc.toString());
      // Transaction.remote marks what receiveUpdates applied: only what was typed here is sent
      if (u.transactions.some((tr) => !tr.annotation(Transaction.remote))) queueMicrotask(() => this.push());
      this.report();
    }
    if (u.selectionSet || u.docChanged) this.sendCursor();
  }

  private keep() {
    if (this.noteId && this.epoch) kept.set(this.noteId, { state: this.host.view.state, epoch: this.epoch });
  }

  /** Asks the server for the note: what this state lacks, or all of it. */
  private request() {
    if (!this.noteId) return;
    if (this.epoch) live.send({ t: "open", note: this.noteId, since: getSyncedVersion(this.host.view.state), epoch: this.epoch });
    else live.send({ t: "open", note: this.noteId });
  }

  private onMessage(m: LiveMessage) {
    switch (m.t) {
      case "connected":
        this.pushing = false;
        this.request();
        this.report();
        break;
      case "disconnected":
        this.pushing = false;
        this.report();
        break;
      case "doc":
        if (m.note === this.noteId) this.receiveDoc(m.doc, m.version, m.epoch);
        else kept.delete(m.note);
        break;
      case "updates":
        if (m.note === this.noteId && this.epoch) this.receive(m.version, m.updates);
        break;
      case "pushed":
        if (m.note !== this.noteId) break;
        this.pushing = false;
        if (m.ok) this.push();
        else if (m.error) {
          this.host.onError(m.error);
          // The server's copy and this one differ in a way changes cannot fix: start again from the server's
          this.epoch = null;
          this.request();
        } else this.request(); // others' changes came first: get them, then send ours again over them
        this.report();
        break;
    }
  }

  /** The server's whole copy: on first opening the note, or when what this state follows is no longer known. */
  private receiveDoc(doc: string, version: number, epoch: string) {
    const view = this.host.view;
    const before = view.state;
    const unsent = this.epoch ? sendableUpdates(before).length > 0 : false;
    const local = before.doc.toString();
    const sel = before.selection.main;
    view.setState(
      EditorState.create({
        doc,
        selection: EditorSelection.single(Math.min(sel.anchor, doc.length), Math.min(sel.head, doc.length)),
        extensions: [this.host.extensions(this.noteId!), collab({ startVersion: version })],
      }),
    );
    this.epoch = epoch;
    if (unsent && local !== doc) this.host.onConflict(this.noteId!, local);
    this.host.onContent(this.noteId!, doc);
    this.report();
  }

  private receive(version: number, updates: { clientID: string; changes: unknown }[]) {
    const view = this.host.view;
    const synced = getSyncedVersion(view.state);
    if (version > synced) return this.request(); // some were missed: ask for them
    const fresh = (updates ?? []).slice(synced - version);
    if (fresh.length) {
      view.dispatch(receiveUpdates(view.state, fresh.map((u) => ({ changes: ChangeSet.fromJSON(u.changes), clientID: u.clientID }))));
    }
    this.push();
    this.report();
  }

  private push() {
    if (this.pushing || !this.epoch || !this.noteId || !live.connected) return;
    const state = this.host.view.state;
    const updates = sendableUpdates(state);
    if (!updates.length) return;
    this.pushing = live.send({
      t: "push",
      note: this.noteId,
      version: getSyncedVersion(state),
      updates: updates.map((u) => ({ clientID: u.clientID, changes: u.changes.toJSON() })),
    });
    this.report();
  }

  /** Tells the others where the cursor is, at most a few times a second. */
  private sendCursor() {
    if (this.cursorTimer) return;
    this.cursorTimer = setTimeout(() => {
      this.cursorTimer = undefined;
      if (!this.noteId || !this.epoch) return;
      const sel = this.host.view.state.selection.main;
      live.send({ t: "cursor", note: this.noteId, anchor: sel.anchor, head: sel.head });
    }, 120);
  }

  private saveState(): SaveState {
    const unsent = this.epoch ? sendableUpdates(this.host.view.state).length : 0;
    if (!unsent) return "saved";
    if (!live.connected) return "error";
    return this.pushing ? "saving" : "pending";
  }

  private report() {
    const state = this.saveState();
    if (state !== this.lastState) {
      this.lastState = state;
      this.host.onSaveState(state);
    }
    if (state === "saved") this.waiters.splice(0).forEach((w) => w());
  }
}

/** The editor's sync, while a note is open: for saving before leaving a vault or renaming. */
let current: NoteSync | null = null;
export const setCurrentSync = (s: NoteSync | null) => {
  current = s;
};
/** The note open in the editor, whose text the editor (not the vault's list) is the source of. */
export const editingNoteId = () => current?.noteId ?? null;
/** Waits until what was typed has reached the server; false when it could not in time. */
export const flushEditor = (ms?: number) => current?.flush(ms) ?? Promise.resolve(true);
