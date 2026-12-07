import { UserMinus, UserPlus } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { errorMessage, vaults as vaultsApi } from "../lib/api";
import type { Share } from "../lib/types";
import { cx, ui } from "../lib/ui";
import { useVault } from "../stores/vault";
import { useOpenVault } from "../stores/vaults";
import { Avatar } from "../views/People";
import { Modal } from "./forms";
import { IconButton } from "./ui";

export interface ShareTarget {
  kind: "folder" | "note";
  id: string;
  name: string;
}

const roleLabels = { editor: "Can edit", reader: "Can read" } as const;

/** For a vault's owners: share one folder, with everything in it, or one note, with people outside the vault. */
export function ShareDialog({ item, onClose }: { item: ShareTarget; onClose: () => void }) {
  const vault = useOpenVault()!;
  const on = item.kind === "folder" ? { folder: item.id } : { note: item.id };
  const key = ["shares", vault.id, item.id];
  const shares = useQuery({ queryKey: key, queryFn: () => vaultsApi.shares(vault.id, on) });
  const members = useQuery({ queryKey: ["vault-members", vault.id], queryFn: () => vaultsApi.members(vault.id) });
  const people = useQuery({ queryKey: ["people"], queryFn: vaultsApi.people });
  const [adding, setAdding] = useState<{ userId: string; role: "editor" | "reader" }>({ userId: "", role: "reader" });
  const [error, setError] = useState<string | null>(null);

  const change = async (work: () => Promise<unknown>) => {
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(errorMessage(err));
    }
    await shares.refetch();
    void useVault.getState().refreshTree();
  };

  // Members see the whole vault already; those shared with already have a row
  const taken = new Set([...(members.data ?? []).map((m) => m.userId), ...(shares.data ?? []).map((s) => s.userId)]);
  const candidates = (people.data ?? []).filter((p) => !taken.has(p.id));
  const target = item.kind === "folder" ? { folderId: item.id } : { noteId: item.id };

  return (
    <Modal title={`Share “${item.name}”`} onClose={onClose} width={500}>
      <p className="text-[13.5px] text-muted">
        {item.kind === "folder"
          ? "The people below see this folder and everything in it, now and later, without being members of the vault: nothing else of it."
          : "The people below see this note without being members of the vault: nothing else of it."}{" "}
        Members of “{vault.name}” see it already.
      </p>
      <ul className="grid gap-1" aria-label="Shared with">
        {(shares.data ?? []).map((sh) => (
          <ShareRow
            key={sh.id}
            share={sh}
            onRole={(role) => void change(() => vaultsApi.setShare(vault.id, { ...target, userId: sh.userId, role }))}
            onRemove={() => void change(() => vaultsApi.deleteShare(vault.id, sh.id))}
          />
        ))}
        {shares.data?.length === 0 && <li className="text-[13.5px] text-muted">Not shared with anyone yet.</li>}
      </ul>
      <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 border-t border-line pt-3.5">
        <select
          aria-label="Someone to share with"
          value={adding.userId}
          onChange={(e) => setAdding({ ...adding, userId: e.target.value })}
          className={cx(ui.select, "w-full min-w-0")}
          disabled={candidates.length === 0}
        >
          <option value="">{candidates.length ? "Share with…" : "Nobody else to share with"}</option>
          {candidates.map((p) => (
            <option key={p.id} value={p.id}>
              {p.displayName ? `${p.displayName} (@${p.username})` : `@${p.username}`}
            </option>
          ))}
        </select>
        <select aria-label="What they can do" value={adding.role} onChange={(e) => setAdding({ ...adding, role: e.target.value as "editor" | "reader" })} className={ui.select}>
          <option value="reader">{roleLabels.reader}</option>
          <option value="editor">{roleLabels.editor}</option>
        </select>
        <button
          type="button"
          className={cx(ui.quiet, "h-8 shrink-0 border border-line")}
          disabled={!adding.userId}
          onClick={() =>
            void change(async () => {
              await vaultsApi.setShare(vault.id, { ...target, userId: adding.userId, role: adding.role });
              setAdding({ userId: "", role: adding.role });
            })
          }
        >
          <UserPlus className="size-4" /> Share
        </button>
      </div>
      {error && (
        <p role="alert" className="text-[13.5px] text-danger">
          {error}
        </p>
      )}
    </Modal>
  );
}

function ShareRow({ share, onRole, onRemove }: { share: Share; onRole: (r: "editor" | "reader") => void; onRemove: () => void }) {
  const name = share.displayName || share.username;
  return (
    <li className="flex h-9 items-center gap-2.5">
      <Avatar user={share} size={24} />
      <span className="min-w-0 flex-1 truncate text-[14px] text-soft">
        {name}
        <span className="ml-1.5 font-mono text-[12.5px] text-muted">@{share.username}</span>
      </span>
      <select aria-label={`What ${name} can do`} value={share.role} onChange={(e) => onRole(e.target.value as "editor" | "reader")} className={ui.select}>
        <option value="reader">{roleLabels.reader}</option>
        <option value="editor">{roleLabels.editor}</option>
      </select>
      <IconButton icon={UserMinus} label={`Stop sharing with ${name}`} onClick={onRemove} />
    </li>
  );
}
