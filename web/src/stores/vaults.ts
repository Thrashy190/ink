// The vaults someone is in, and the one open. Everything else the app shows (notes in stores/vault.ts, the planner in
// stores/planner.ts) belongs to the open vault: opening another starts both over.
import { create } from "zustand";
import { errorMessage, setOpenVault, vaults as vaultsApi } from "../lib/api";
import { newId } from "../lib/folders";
import { queryClient } from "../lib/query";
import type { Vault } from "../lib/types";
import { useSession } from "./session";
import { autosaver, openLayout, useVault } from "./vault";

interface VaultsState {
  status: "loading" | "ready" | "error";
  error: string | null;
  list: Vault[];
  openId: string | null;

  /** Loads the list and opens the vault open last time, or the first. */
  load(): Promise<void>;
  /** Reloads the list, keeping the open vault: after its members change. */
  refresh(): Promise<void>;
  open(id: string): Promise<void>;
  create(name: string): Promise<string | null>;
  rename(id: string, name: string): Promise<string | null>;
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
    try {
      set({ list: await vaultsApi.list() });
    } catch {
      // The list on screen stays until the next try
    }
  },

  async open(id) {
    const vault = get().list.find((v) => v.id === id);
    if (!vault) return;
    if (get().openId) {
      // What was typed in the vault before is saved there before it closes
      await autosaver.flushAll();
      if (autosaver.state === "error") {
        useVault.getState().toast("Some changes can't be saved right now: try again once they are");
        return;
      }
    }
    void queryClient.cancelQueries();
    queryClient.clear();
    useVault.getState().reset(vault.role !== "reader");
    setOpenVault(id);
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

  async rename(id, name) {
    try {
      const vault = await vaultsApi.rename(id, name);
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

/** The open vault. */
export const useOpenVault = () => useVaults((s) => s.list.find((v) => v.id === s.openId) ?? null);
