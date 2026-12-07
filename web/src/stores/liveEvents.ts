// What the live connection says changed in the open vault, put into the stores: notes and folders others changed,
// the planner changed in this person's other tabs, and changes to their vaults and role.
import { live, NOT_IN_VAULT, SIGNED_OUT } from "../lib/live";
import { queryClient } from "../lib/query";
import { useSession } from "./session";
import { useVault } from "./vault";
import { useVaults } from "./vaults";

/** A guest hears only that their tree may have changed, which may be a board or calendar shared with them; several
 * changes in a row load it once. */
let treeTimer: ReturnType<typeof setTimeout> | undefined;
const refreshTreeSoon = () => {
  clearTimeout(treeTimer);
  treeTimer = setTimeout(() => {
    void useVault.getState().refreshTree();
    if (useVault.getState().guest) for (const queryKey of [["boards"], ["board"], ["events"], ["due"]]) void queryClient.invalidateQueries({ queryKey });
  }, 300);
};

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
    case "tree":
      refreshTreeSoon();
      break;
    case "attachment":
      vault.upsertAttachment(m.attachment);
      break;
    case "attachment-deleted":
      vault.removeAttachment(m.id);
      break;
    case "settings":
      useVault.setState((s) => ({ settings: { ...m.settings, uploadMaxMB: s.settings.uploadMaxMB } }));
      break;
    case "planner":
      for (const queryKey of m.keys) void queryClient.invalidateQueries({ queryKey });
      break;
    case "icons":
      void queryClient.invalidateQueries({ queryKey: ["diagram-icons"] });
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
      // Taken out of the vault, or what was shared with them changed: open it again with what they still reach, or
      // another one
      if (m.code === NOT_IN_VAULT) void useVaults.getState().reopen();
      break;
  }
});
