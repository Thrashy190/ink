// The people of the open vault, for @mentions: its members. Loaded once per vault, when a note is first written in.
import { vaults as vaultsApi } from "../lib/api";
import type { Person } from "../lib/types";
import { useVault } from "./vault";
import { useVaults } from "./vaults";

let vaultId: string | null = null;
let people: Person[] = [];

/** The members of the open vault, as known now; asks for them the first time. */
export function mentionable(): Person[] {
  const open = useVaults.getState().openId;
  if (open && open !== vaultId) {
    vaultId = open;
    people = [];
    // A guest may not see who is in the vault: they mention by typing the whole name
    if (!useVault.getState().guest) {
      void vaultsApi
        .members(open)
        .then((members) => {
          if (vaultId === open) people = members.filter((m) => !m.disabled).map((m) => ({ id: m.userId, username: m.username, displayName: m.displayName }));
        })
        .catch(() => {});
    }
  }
  return people;
}
