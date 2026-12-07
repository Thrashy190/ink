import { create } from "zustand";
import { auth, errorMessage, whenSignedOut } from "../lib/api";
import type { SessionInfo, User } from "../lib/types";

interface SessionState {
  status: "loading" | "ready" | "error";
  error: string | null;
  info: SessionInfo | null;
  /** The session ended while the app was open; the app stays, so unsaved text can still be saved after signing in. */
  expired: boolean;

  load(): Promise<void>;
  /** After setup, signing in, or setting a password through a link. */
  signedIn(info: SessionInfo): void;
  updateUser(user: User): void;
  signOut(): Promise<void>;
}

export const useSession = create<SessionState>()((set, get) => ({
  status: "loading",
  error: null,
  info: null,
  expired: false,

  async load() {
    try {
      const info = await auth.session();
      set({ status: "ready", info, error: null, expired: get().info?.state === "signedIn" && info.state !== "signedIn" });
    } catch (err) {
      set({ status: "error", error: errorMessage(err) });
    }
  },

  signedIn(info) {
    set({ status: "ready", info, expired: false, error: null });
  },

  updateUser(user) {
    const info = get().info;
    if (info) set({ info: { ...info, user } });
  },

  async signOut() {
    let redirect: string | undefined;
    try {
      redirect = (await auth.logout()).redirect;
    } catch {
      // Signed out on this side anyway: the cookie is gone or was never there
    }
    // A full page load forgets everything of this person's that the app holds in memory
    window.location.assign(redirect ?? (get().info?.mode === "oidc" ? "/signed-out" : "/"));
  },
}));

whenSignedOut(() => {
  if (useSession.getState().info?.state === "signedIn") set({ expired: true });
});

function set(partial: Partial<SessionState>) {
  useSession.setState(partial);
}

export const useUser = () => useSession((s) => s.info?.user ?? null);
