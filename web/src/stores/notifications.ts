// What concerns the person signed in, in every vault: @mentions, being added to a vault, things shared with them.
// Loaded with the app and again on reconnecting; new ones arrive over the live connection.
import { create } from "zustand";
import { notifications as notificationsApi } from "../lib/api";
import { live } from "../lib/live";
import type { Notification } from "../lib/types";
import { useVault } from "./vault";
import { useVaults } from "./vaults";

interface NotificationsState {
  list: Notification[];
  unread: number;
  load(): Promise<void>;
  /** Marks one read, or all of them. */
  read(id?: string): Promise<void>;
  /** Goes to what the notification is about: its vault, and its note if it has one. */
  open(n: Notification): Promise<void>;
}

export const useNotifications = create<NotificationsState>()((set, get) => ({
  list: [],
  unread: 0,

  async load() {
    try {
      const { notifications, unread } = await notificationsApi.list();
      set({ list: notifications, unread });
    } catch {
      // The bell shows what it had
    }
  },

  async read(id) {
    const now = new Date().toISOString();
    set((s) => ({
      list: s.list.map((n) => (!n.readAt && (!id || n.id === id) ? { ...n, readAt: now } : n)),
      unread: id ? Math.max(0, s.unread - (s.list.some((n) => n.id === id && !n.readAt) ? 1 : 0)) : 0,
    }));
    await notificationsApi.read(id ? [id] : []).catch(() => get().load());
  },

  async open(n) {
    void get().read(n.id);
    const vaults = useVaults.getState();
    if (n.vaultId && n.vaultId !== vaults.openId) {
      if (!vaults.list.some((v) => v.id === n.vaultId)) await vaults.refresh();
      if (!useVaults.getState().list.some((v) => v.id === n.vaultId)) return useVault.getState().toast("You are no longer in that vault");
      await useVaults.getState().open(n.vaultId);
    }
    // A story given to the person: its board, with the story open
    const [kind, boardId, storyId] = n.target.split(":");
    if (kind === "story" && boardId && storyId) return useVault.getState().openStory(boardId, storyId);
    if (!n.noteId) return;
    const vault = useVault.getState();
    if (vault.notes[n.noteId]) vault.openNote(n.noteId);
    else vault.toast(`“${n.title}” is no longer there`);
  },
}));

/** What a notification says, in a sentence. */
export function describe(n: Notification): string {
  const who = n.actor ? n.actor.displayName || n.actor.username : "Someone";
  const role = n.detail === "owner" ? "an owner" : n.detail === "editor" ? "an editor" : "a reader";
  switch (n.kind) {
    case "mention":
      return `${who} mentioned you in “${n.title}”`;
    case "member":
      return `${who} added you to ${n.vaultName} as ${role}`;
    case "role":
      return `${who} made you ${role} of ${n.vaultName}`;
    case "share":
      return `${who} shared “${n.title}” with you to ${n.detail === "editor" ? "edit" : "read"}`;
    case "assign":
      return `${who} gave you “${n.title}” on ${n.detail}`;
  }
}

live.on((m) => {
  if (m.t === "connected") void useNotifications.getState().load();
  if (m.t === "notification") {
    useNotifications.setState((s) => ({ list: [m.notification, ...s.list.filter((n) => n.id !== m.notification.id)], unread: s.unread + 1 }));
    useVault.getState().toast(describe(m.notification));
  }
});
