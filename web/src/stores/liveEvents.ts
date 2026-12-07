// What the live connection says changed in the open vault, put into the stores: notes and folders others changed,
// the planner changed in this person's other tabs, and changes to their vaults and role.
import { live, NOT_IN_VAULT, SIGNED_OUT } from "../lib/live";
import { queryClient } from "../lib/query";
import { useSession } from "./session";
import { useVault } from "./vault";
import { useVaults } from "./vaults";

live.on((m) => {
  const vault = useVault.getState();
  switch (m.t) {
    case "note":
      vault.upsertNote(m.note);
      break;
    case "note-deleted":
      vault.removeNote(m.id);
      break;
    case "folder":
      vault.upsertFolder(m.folder);
      break;
    case "folder-deleted":
      vault.removeFolder(m.id);
      break;
    case "planner":
      for (const queryKey of m.keys) void queryClient.invalidateQueries({ queryKey });
      break;
    case "vaults":
      void useVaults.getState().refresh();
      break;
    case "hello": // the role may have changed while the connection was down
    case "role":
      void useVaults.getState().roleChanged(m.role);
      break;
    case "disconnected":
      if (m.code === SIGNED_OUT) useSession.setState({ expired: true });
      // Taken out of the vault: the list without it opens another
      if (m.code === NOT_IN_VAULT) void useVaults.getState().refresh();
      break;
  }
});
