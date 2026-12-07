// The vaults someone is in, and the one open. Everything else the app shows (notes in stores/vault.ts, the planner in
// stores/planner.ts) belongs to the open vault: opening another starts both over.
import { create } from "zustand";
import { flushEditor } from "../editor/sync";
import { errorMessage, setOpenVault, vaults as vaultsApi } from "../lib/api";
import { newId } from "../lib/folders";
import { live } from "../lib/live";
import { queryClient } from "../lib/query";
import { resetLinkables } from "./linkables";
import type { Vault, VaultRole } from "../lib/types";
import { useSession } from "./session";
import { openLayout, useVault } from "./vault";

interface VaultsState {
  status: "loading" | "ready" | "error";
  error: string | null;
  list: Vault[];
  openId: string | null;

  /** Loads the list and opens the vault open last time, or the first. */
  load(): Promise<void>;
  /** Reloads the list, keeping the open vault while it is still in it. */
  refresh(): Promise<void>;
  /** Someone changed this person's role in the open vault: it opens again, with what the new role allows. */
  roleChanged(role: VaultRole): Promise<void>;
  /** The server closed the vault's connection (out of it, or shares changed): reloads the list and opens the vault
   * again if it is still there, or another. */
  reopen(): Promise<void>;
  /** Opens a vault; again reopens the one open, keeping nothing of it (after a change of role). */
  open(id: string, again?: boolean): Promise<void>;
  create(name: string): Promise<string | null>;
  /** Changes a vault's name, icon or colour; an error to show, or null. */
  update(id: string, patch: { name?: string; icon?: string; color?: string | null }): Promise<string | null>;
  /** Deletes a vault with everything in it, or leaves it; then opens another. */
  remove(id: string, how: "delete" | "leave"): Promise<string | null>;
}

const userId = () => useSession.getState().info?.user?.id ?? "";
const lastKey = () => `ink-vault:${userId()}`;

export const useVaults = create<VaultsState>()((set, get) => ({
  status: "loading",
  error: null,
  list: [],
  openId: null,

  async load() {
    set({ status: "loading", error: null });
    // The layout from before vaults existed has nothing to go with
    localStorage.removeItem("ink-layout");
    try {
      const list = await vaultsApi.list();
      const last = localStorage.getItem(lastKey());
      set({ list, status: "ready" });
      await get().open(list.find((v) => v.id === last)?.id ?? list[0].id);
    } catch (err) {
      set({ status: "error", error: errorMessage(err) });
    }
  },

  async refresh() {
    let list: Vault[];
    try {
      list = await vaultsApi.list();
    } catch {
      return; // the list on screen stays until the next try
    }
    set({ list });
    const openId = get().openId;
    if (openId && !list.some((v) => v.id === openId)) {
      useVault.getState().toast("You are no longer in that vault");
      set({ openId: null });
      await get().open(list[0].id);
    }
  },

  async reopen() {
    const id = get().openId;
    let list: Vault[];
    try {
      list = await vaultsApi.list();
    } catch {
      return;
    }
    set({ list });
    const still = list.find((v) => v.id === id);
    if (!still) useVault.getState().toast("You are no longer in that vault");
    set({ openId: null });
    await get().open(still?.id ?? list[0].id, true);
  },

  async roleChanged(role) {
    const open = get().list.find((v) => v.id === get().openId);
    if (!open || open.role === role) return;
    set((s) => ({ list: s.list.map((v) => (v.id === open.id ? { ...v, role } : v)) }));
    const id = open.id;
    set({ openId: null });
    await get().open(id, true);
    useVault.getState().toast(role === "reader" ? "You can now read this vault, not change it" : `You are now ${role === "owner" ? "an owner" : "an editor"} of this vault`);
  },

  async open(id, again = false) {
    const vault = get().list.find((v) => v.id === id);
    if (!vault) return;
    // What was typed in the vault before reaches the server before it closes
    if (get().openId && !again && !(await flushEditor())) {
      useVault.getState().toast("Some changes can't be saved right now: try again once Ink can be reached");
      return;
    }
    live.disconnect();
    void queryClient.cancelQueries();
    queryClient.clear();
    resetLinkables();
    useVault.getState().reset(vault.role);
    setOpenVault(id);
    live.connect(id);
    await openLayout(userId(), id);
    localStorage.setItem(lastKey(), id);
    set({ openId: id });
    await useVault.getState().load();
  },

  async create(name) {
    try {
      const vault = await vaultsApi.create({ id: newId(), name });
      set((s) => ({ list: [...s.list, vault] }));
      await get().open(vault.id);
      return null;
    } catch (err) {
      return errorMessage(err);
    }
  },

  async update(id, patch) {
    try {
      const vault = await vaultsApi.update(id, patch);
      set((s) => ({ list: s.list.map((v) => (v.id === id ? vault : v)) }));
      return null;
    } catch (err) {
      return errorMessage(err);
    }
  },

  async remove(id, how) {
    try {
      if (how === "delete") await vaultsApi.remove(id);
      else await vaultsApi.removeMember(id, userId());
    } catch (err) {
      return errorMessage(err);
    }
    // With no vault left, the server gives a new one
    const list = await vaultsApi.list().catch(() => get().list.filter((v) => v.id !== id));
    set({ list });
    if (get().openId === id) {
      set({ openId: null });
      await get().open(list[0].id);
    }
    return null;
  },
}));

// Signing in again after the session ended over the open app connects to the vault again
useSession.subscribe((s, prev) => {
  const openId = useVaults.getState().openId;
  if (prev.expired && !s.expired && openId) live.connect(openId);
});

/** The open vault. */
export const useOpenVault = () => useVaults((s) => s.list.find((v) => v.id === s.openId) ?? null);
