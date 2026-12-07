// The connection the open vault keeps to Ink (internal/live on the server): changes to the open note, who is where, and
// what changes in the vault meanwhile. It reconnects by itself, waiting longer after each failure.
import { setLiveConnection } from "./api";
import type { Attachment, Folder, Note, Notification, VaultRole, VaultSettings } from "./types";

export interface Person {
  id: string;
  username: string;
  displayName: string;
}

/** Where someone is: the note they have open ("" for none) and their selection in it. */
export interface Presence {
  conn: string;
  user: Person;
  note: string;
  anchor: number;
  head: number;
}

/** A change to a note, as @codemirror/collab sends it: a ChangeSet in JSON and the editor that made it. */
export interface WireUpdate {
  clientID: string;
  changes: unknown;
}

export type LiveMessage =
  | { t: "hello"; conn: string; role: VaultRole; people: Presence[] }
  | { t: "presence"; presence: Presence }
  | { t: "left"; conn: string }
  | { t: "doc"; note: string; epoch: string; version: number; doc: string }
  | { t: "updates"; note: string; version: number; updates: WireUpdate[] }
  | { t: "pushed"; note: string; ok: boolean; error?: string }
  | { t: "missing"; note: string }
  | { t: "note"; note: Note }
  | { t: "note-deleted"; id: string }
  | { t: "folder"; folder: Folder }
  | { t: "folder-deleted"; id: string }
  | { t: "planner"; keys: string[][] }
  | { t: "tree" }
  | { t: "attachment"; attachment: Attachment }
  | { t: "attachment-deleted"; id: string }
  | { t: "settings"; settings: VaultSettings }
  | { t: "icons" }
  | { t: "notification"; notification: Notification }
  | { t: "vaults" }
  | { t: "role"; role: VaultRole }
  // Not from the server: the connection opened, or closed
  | { t: "connected" }
  | { t: "disconnected"; code: number };

/** Close codes from the server (internal/server/live.go). */
export const SIGNED_OUT = 4401;
export const NOT_IN_VAULT = 4404;

type Listener = (msg: LiveMessage) => void;

class Live {
  private ws: WebSocket | null = null;
  private vault: string | null = null;
  private failures = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private listeners = new Set<Listener>();
  connected = false;

  /** Connects to a vault, leaving the one before. */
  connect(vault: string) {
    this.disconnect();
    this.vault = vault;
    this.failures = 0;
    this.open();
  }

  disconnect() {
    this.vault = null;
    clearTimeout(this.timer);
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onclose = null;
      ws.close();
      this.closed(1000);
    }
  }

  /** Sends a message; false when there is no connection right now (it is not kept to send later). */
  send(msg: object): boolean {
    if (!this.connected || !this.ws) return false;
    this.ws.send(JSON.stringify(msg));
    return true;
  }

  on(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(msg: LiveMessage) {
    for (const fn of [...this.listeners]) fn(msg);
  }

  private open() {
    const vault = this.vault;
    if (!vault) return;
    const scheme = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${scheme}//${location.host}/api/vaults/${vault}/live`);
    this.ws = ws;
    ws.onmessage = (e) => {
      let msg: LiveMessage;
      try {
        msg = JSON.parse(e.data as string) as LiveMessage;
      } catch {
        return;
      }
      if (msg.t === "hello") {
        this.connected = true;
        this.failures = 0;
        setLiveConnection(msg.conn);
        this.emit(msg);
        this.emit({ t: "connected" });
        return;
      }
      this.emit(msg);
    };
    ws.onclose = (e) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.closed(e.code);
      // Signed out or out of the vault: whoever listens decides what next
      if (e.code === SIGNED_OUT || e.code === NOT_IN_VAULT || this.vault !== vault) return;
      this.failures++;
      const wait = Math.min(15_000, 500 * 2 ** Math.min(this.failures, 5)) * (0.75 + Math.random() / 2);
      this.timer = setTimeout(() => this.open(), wait);
    };
  }

  private closed(code: number) {
    const was = this.connected;
    this.connected = false;
    setLiveConnection(null);
    if (was || code !== 1000) this.emit({ t: "disconnected", code });
  }
}

export const live = new Live();
