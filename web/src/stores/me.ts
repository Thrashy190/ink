// What the person signed in chooses for themselves, in every vault (kept on the server, so it follows them).
import { create } from "zustand";
import { auth, errorMessage } from "../lib/api";
import type { UserSettings } from "../lib/types";
import { useVault } from "./vault";

interface MeState {
  settings: UserSettings;
  load(): Promise<void>;
  set(patch: Partial<UserSettings>): Promise<void>;
}

export const useMe = create<MeState>()((set, get) => ({
  settings: { storiesInToday: false },
  async load() {
    try {
      set({ settings: await auth.settings() });
    } catch {
      // The defaults stay
    }
  },
  async set(patch) {
    const before = get().settings;
    const next = { ...before, ...patch };
    set({ settings: next });
    try {
      set({ settings: await auth.setSettings(next) });
    } catch (err) {
      set({ settings: before });
      useVault.getState().toast(errorMessage(err));
    }
  },
}));
