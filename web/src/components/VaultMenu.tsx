import { CaretUpDown, ClockCounterClockwise, DownloadSimple, Plus, SlidersHorizontal, Trash, UploadSimple, UserMinus, UserPlus, UsersThree } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { api, errorMessage, exportUrl, type ImportResult, vaults as vaultsApi } from "../lib/api";
import { PALETTE } from "../lib/palette";
import type { Member, Vault, VaultRole } from "../lib/types";
import { cx, ui } from "../lib/ui";
import { VAULT_ICONS } from "../lib/vaultIcons";
import { useUser } from "../stores/session";
import { useVault } from "../stores/vault";
import { useOpenVault, useVaults } from "../stores/vaults";
import { Avatar } from "../views/People";
import { ContextMenu, type MenuItem, type MenuState } from "./ContextMenu";
import { Field, Modal } from "./forms";
import { Logo, VaultMark } from "./Logo";
import { IconButton } from "./ui";

const people = (n: number) => (n === 1 ? "only you" : `${n} people`);

/** The top of the sidebar: the open vault, and a menu to open another, make one, or change this one. */
export function VaultMenu() {
  const vault = useOpenVault();
  const list = useVaults((s) => s.list);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [dialog, setDialog] = useState<"new" | "settings" | null>(null);
  const [imported, setImported] = useState<ImportResult | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  if (!vault) return null;
  const writer = vault.role === "owner" || vault.role === "editor";

  const items: MenuItem[] = [
    ...list.map(
      (v): MenuItem => ({
        label: v.name,
        lead: <VaultMark vault={v} size={16} />,
        checked: v.id === vault.id,
        hint: v.role === "guest" ? `shared by ${v.owner}` : v.members > 1 ? people(v.members) : undefined,
        onSelect: () => void useVaults.getState().open(v.id),
      }),
    ),
    "separator",
    { label: "New vault", icon: Plus, onSelect: () => setDialog("new") },
    { label: "Members and sharing", icon: UsersThree, onSelect: () => setDialog("settings") },
    { label: "Settings", icon: SlidersHorizontal, onSelect: () => useVault.getState().go("settings") },
    "separator",
    ...(writer ? [{ label: "Import notes from a zip…", icon: UploadSimple, hint: "Obsidian", onSelect: () => picker.current?.click() } as MenuItem] : []),
    { label: "Export as Markdown", icon: DownloadSimple, onSelect: () => download(exportUrl(), `${vault.name}.zip`) },
  ];
  if (vault.role === "owner") items.push({ label: "Activity", icon: ClockCounterClockwise, onSelect: () => useVault.getState().go("activity") });

  return (
    <>
      <button
        type="button"
        aria-haspopup="menu"
        aria-label={`${vault.name}: switch vault`}
        title="Switch vault"
        className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md pr-1.5 pl-1 text-left transition-colors hover:bg-hover"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setMenu({ x: r.left, y: r.bottom + 4, items });
        }}
      >
        <VaultMark vault={vault} />
        <span className="min-w-0 truncate font-serif text-[18px] leading-none font-medium tracking-[-0.01em] text-fg">{vault.name}</span>
        <CaretUpDown className="size-3.5 shrink-0 text-muted" />
      </button>
      {menu && <ContextMenu menu={menu} onClose={() => setMenu(null)} />}
      <input
        ref={picker}
        type="file"
        accept=".zip,application/zip"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void importZip(file).then(setImported);
        }}
      />
      {imported && <Imported result={imported} onClose={() => setImported(null)} />}
      {dialog === "new" && <NewVault onClose={() => setDialog(null)} />}
      {dialog === "settings" && <VaultSettings vault={vault} onClose={() => setDialog(null)} />}
    </>
  );
}

const download = (url: string, name: string) => {
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
};

/** Imports a zip of notes, saying so while it goes; the tree shows the folder it made. */
async function importZip(file: File): Promise<ImportResult | null> {
  const s = useVault.getState();
  s.toast(`Importing “${file.name}”…`);
  try {
    const result = await api.importNotes(file);
    await s.refreshTree();
    s.select({ kind: "folder", id: result.folder.id });
    s.toggleFolder(result.folder.id, true);
    return result;
  } catch (err) {
    s.toast(errorMessage(err));
    return null;
  }
}

/** What an import did: where everything went, what was renamed, and what was left out. */
function Imported({ result, onClose }: { result: ImportResult; onClose: () => void }) {
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  return (
    <Modal
      title="Imported"
      onClose={onClose}
      width={520}
      footer={
        <>
          <span className="flex-1" />
          <button type="button" className={ui.primary} onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <p className="text-[14px] text-soft">
        {plural(result.notes, "note", "notes")} and {plural(result.attachments, "file", "files")} are in the folder “{result.folder.name}”, at the root.
      </p>
      {result.renamed.length > 0 && (
        <div className="grid gap-1.5">
          <span className="text-[13px] text-muted">Titles taken already, so these were renamed (and the links to them with them):</span>
          <ul className="max-h-48 overflow-y-auto rounded-md border border-line px-3 py-2 text-[13.5px]">
            {result.renamed.map((r) => (
              <li key={r.from} className="truncate">
                <span className="text-muted">{r.from}</span> → <span className="text-fg">{r.to}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {result.left.length > 0 && (
        <div className="grid gap-1.5">
          <span className="text-[13px] text-muted">Left out: only notes (.md), images and PDFs come in, each up to the vault's size for files.</span>
          <ul className="max-h-36 overflow-y-auto rounded-md border border-line px-3 py-2 font-mono text-[12.5px] text-muted">
            {result.left.map((name) => (
              <li key={name} className="truncate">
                {name}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Modal>
  );
}

function NewVault({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const create = async () => {
    const err = await useVaults.getState().create(name.trim());
    if (err) setError(err);
    else onClose();
  };
  return (
    <Modal
      title="New vault"
      onClose={onClose}
      footer={
        <>
          <span className="flex-1" />
          <button type="button" className={ui.quiet} onClick={onClose}>
            Cancel
          </button>
          <button type="button" className={ui.primary} disabled={!name.trim()} onClick={() => void create()}>
            Create
          </button>
        </>
      }
    >
      <Field label="Name">
        <input autoFocus className={ui.textField} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && name.trim() && void create()} />
      </Field>
      <p className="text-[13.5px] text-muted">A vault has its own notes, folders and graph, and its own Today, calendar and boards. You can share it with other people from its settings.</p>
      {error && <p className="text-[13.5px] text-danger">{error}</p>}
    </Modal>
  );
}

const roles: { value: VaultRole; label: string; help: string }[] = [
  { value: "owner", label: "Owner", help: "edits the notes and chooses who is in the vault" },
  { value: "editor", label: "Editor", help: "reads and edits the notes and folders" },
  { value: "reader", label: "Reader", help: "reads the notes and folders" },
];

function RoleSelect({ value, onChange, label }: { value: VaultRole; onChange: (r: VaultRole) => void; label: string }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as VaultRole)} className={ui.select}>
      {roles.map((r) => (
        <option key={r.value} value={r.value}>
          {r.label}
        </option>
      ))}
    </select>
  );
}

/** A vault's name and members, and leaving or deleting it. */
function VaultSettings({ vault, onClose }: { vault: Vault; onClose: () => void }) {
  const me = useUser()!;
  const owner = vault.role === "owner";
  const guest = vault.role === "guest";
  const membersKey = ["vault-members", vault.id];
  const members = useQuery({ queryKey: membersKey, queryFn: () => vaultsApi.members(vault.id), enabled: !guest });
  const shares = useQuery({ queryKey: ["shares", vault.id], queryFn: () => vaultsApi.shares(vault.id), enabled: owner });
  const everyone = useQuery({ queryKey: ["people"], queryFn: vaultsApi.people, enabled: owner });
  const [name, setName] = useState(vault.name);
  const [adding, setAdding] = useState<{ userId: string; role: VaultRole }>({ userId: "", role: "editor" });
  const [confirmDelete, setConfirmDelete] = useState("");
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null);

  const attempt = async (work: () => Promise<unknown>, done?: string) => {
    setNote(null);
    try {
      await work();
      if (done) setNote({ text: done });
    } catch (err) {
      setNote({ text: errorMessage(err), error: true });
    }
    if (!guest) await members.refetch();
    if (owner) await shares.refetch();
    void useVaults.getState().refresh();
  };

  const rename = async () => {
    const err = await useVaults.getState().update(vault.id, { name: name.trim() });
    setNote(err ? { text: err, error: true } : { text: "Name saved." });
  };
  const restyle = async (look: { icon?: string; color?: string | null }) => {
    const err = await useVaults.getState().update(vault.id, look);
    setNote(err ? { text: err, error: true } : null);
  };
  const leaveOrDelete = async (how: "delete" | "leave") => {
    const err = await useVaults.getState().remove(vault.id, how);
    if (err) setNote({ text: err, error: true });
    else onClose();
  };

  const inVault = new Set((members.data ?? []).map((m) => m.userId));
  const candidates = (everyone.data ?? []).filter((p) => !inVault.has(p.id));

  return (
    <Modal title="Members and sharing" onClose={onClose} width={520}>
      <Field label="Name">
        {owner ? (
          <div className="flex gap-2">
            <input className={ui.textField} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void rename()} />
            <button type="button" className={cx(ui.quiet, "h-8 shrink-0 border border-line")} disabled={!name.trim() || name.trim() === vault.name} onClick={() => void rename()}>
              Save
            </button>
          </div>
        ) : (
          <span className="text-[14px] text-fg">{vault.name}</span>
        )}
      </Field>
      {owner && <VaultLook vault={vault} onChange={(look) => void restyle(look)} />}

      {guest ? <SharedWithMe /> : <section className="grid gap-2 border-t border-line pt-3.5" aria-label="Members">
        <h3 className="text-[13px] text-muted">Members</h3>
        <p className="text-[13px] text-muted">Everyone here shares the vault's notes and folders. Areas, tasks, events and boards stay each person's own.</p>
        <ul className="grid gap-1">
          {(members.data ?? []).map((m) => (
            <MemberRow
              key={m.userId}
              member={m}
              me={m.userId === me.id}
              canChange={owner}
              onRole={(role) => void attempt(() => vaultsApi.setMember(vault.id, m.userId, role))}
              onRemove={() => void attempt(() => vaultsApi.removeMember(vault.id, m.userId), `${m.displayName || m.username} is no longer in this vault.`)}
            />
          ))}
        </ul>
        {owner && (
          <div className="flex items-center gap-2">
            <select
              aria-label="Someone to add"
              value={adding.userId}
              onChange={(e) => setAdding({ ...adding, userId: e.target.value })}
              className={cx(ui.select, "min-w-0 flex-1 shrink")}
              disabled={candidates.length === 0}
            >
              <option value="">{candidates.length ? "Add someone…" : "Everyone with an account is in this vault"}</option>
              {candidates.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.displayName ? `${p.displayName} (@${p.username})` : `@${p.username}`}
                </option>
              ))}
            </select>
            <RoleSelect label="Their role" value={adding.role} onChange={(role) => setAdding({ ...adding, role })} />
            <button
              type="button"
              className={cx(ui.quiet, "h-8 shrink-0 border border-line")}
              disabled={!adding.userId}
              onClick={() =>
                void attempt(async () => {
                  await vaultsApi.setMember(vault.id, adding.userId, adding.role);
                  setAdding({ userId: "", role: adding.role });
                })
              }
            >
              <UserPlus className="size-4" /> Add
            </button>
          </div>
        )}
        {owner && <p className="text-[12.5px] text-muted">{roles.map((r) => `${r.label}: ${r.help}.`).join(" ")}</p>}
      </section>}

      {owner && (shares.data?.length ?? 0) > 0 && (
        <section className="grid gap-2 border-t border-line pt-3.5" aria-label="Shared with guests">
          <h3 className="text-[13px] text-muted">Shared with people outside the vault</h3>
          <ul className="grid gap-1">
            {shares.data!.map((sh) => (
              <li key={sh.id} className="flex h-8 items-center gap-2.5 text-[14px]">
                <Avatar user={sh} size={22} />
                <span className="min-w-0 flex-1 truncate text-soft">
                  {sh.displayName || sh.username} <span className="text-muted">{sh.role === "editor" ? "can edit" : "can read"}</span> {itemName(sh)}
                </span>
                <IconButton icon={UserMinus} label={`Stop sharing ${itemName(sh)} with ${sh.displayName || sh.username}`} onClick={() => void attempt(() => vaultsApi.deleteShare(vault.id, sh.id))} />
              </li>
            ))}
          </ul>
          <p className="text-[12.5px] text-muted">Share a folder or a note from its menu in the tree.</p>
        </section>
      )}

      <section className="grid gap-2 border-t border-line pt-3.5" aria-label="Leave or delete">
        <div className="flex items-center gap-2">
          <span className="flex-1 text-[13px] text-muted">Leaving takes the vault out of your list. Your own tasks and boards in it stay, in case you come back.</span>
          <button type="button" className={cx(ui.quiet, "shrink-0 border border-line")} onClick={() => confirm(`Leave “${vault.name}”?`) && void leaveOrDelete("leave")}>
            <UserMinus className="size-4" /> Leave
          </button>
        </div>
        {owner && (
          <div className="grid gap-2">
            <span className="text-[13px] text-muted">
              Deleting removes every note, folder, task, event and board in the vault, everyone's. Type <span className="text-soft">{vault.name}</span> to confirm.
            </span>
            <div className="flex gap-2">
              <input className={ui.textField} aria-label="The vault's name, to confirm" value={confirmDelete} onChange={(e) => setConfirmDelete(e.target.value)} />
              <button type="button" className={cx(ui.danger, "shrink-0 border border-danger/40")} disabled={confirmDelete !== vault.name} onClick={() => void leaveOrDelete("delete")}>
                <Trash className="size-4" /> Delete vault
              </button>
            </div>
          </div>
        )}
      </section>
      {note && (
        <p role="status" className={cx("text-[13.5px]", note.error ? "text-danger" : "text-accent")}>
          {note.text}
        </p>
      )}
    </Modal>
  );
}

const swatch = "grid size-5 place-items-center rounded-full ring-offset-2 ring-offset-raised transition-transform hover:scale-110 aria-checked:ring-1 aria-checked:ring-fg";

/** The vault's icon and colour, which everyone in it sees at the top of the sidebar. */
function VaultLook({ vault, onChange }: { vault: Vault; onChange: (look: { icon?: string; color?: string | null }) => void }) {
  const tile = "grid size-8 place-items-center rounded-md text-soft transition-colors hover:bg-hover hover:text-fg aria-checked:bg-accent/15 aria-checked:text-accent";
  return (
    <div className="grid gap-2.5">
      <div className="grid gap-1.5">
        <span className="text-[12px] text-muted">Icon</span>
        <div className="flex flex-wrap gap-0.5" role="radiogroup" aria-label="Icon">
          <button type="button" role="radio" aria-checked={vault.icon === ""} aria-label="Ink's mark" title="Ink's mark" className={tile} onClick={() => onChange({ icon: "" })}>
            <Logo size={18} color={vault.color ?? undefined} />
          </button>
          {Object.entries(VAULT_ICONS).map(([name, Glyph]) => (
            <button key={name} type="button" role="radio" aria-checked={vault.icon === name} aria-label={name} title={name} className={tile} onClick={() => onChange({ icon: name })}>
              <Glyph className="size-[18px]" />
            </button>
          ))}
        </div>
      </div>
      <div className="grid gap-1.5">
        <span className="text-[12px] text-muted">Colour</span>
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Colour">
          <button type="button" role="radio" aria-checked={vault.color === null} aria-label="The accent's" title="The accent's" className={swatch} style={{ background: "var(--ink-brand)" }} onClick={() => onChange({ color: null })} />
          {PALETTE.map((c) => (
            <button key={c} type="button" role="radio" aria-checked={vault.color === c} aria-label={c} title={c} className={swatch} style={{ background: c }} onClick={() => onChange({ color: c })} />
          ))}
        </div>
      </div>
    </div>
  );
}

function MemberRow({ member, me, canChange, onRole, onRemove }: { member: Member; me: boolean; canChange: boolean; onRole: (r: VaultRole) => void; onRemove: () => void }) {
  const name = member.displayName || member.username;
  return (
    <li className="flex h-9 items-center gap-2.5">
      <Avatar user={member} size={24} />
      <span className="min-w-0 flex-1 truncate text-[14px] text-soft">
        {name}
        {me && <span className="text-muted"> (you)</span>}
        <span className="ml-1.5 font-mono text-[12.5px] text-muted">@{member.username}</span>
        {member.disabled && <span className="ml-1.5 text-[12.5px] text-muted">· can't sign in</span>}
      </span>
      {canChange ? (
        <>
          <RoleSelect label={`${name}'s role`} value={member.role} onChange={onRole} />
          {!me && <IconButton icon={UserMinus} label={`Remove ${name} from the vault`} onClick={() => confirm(`Remove ${name} from this vault?`) && onRemove()} />}
          {me && <span className="size-7" />}
        </>
      ) : (
        <span className="text-[13px] text-muted">{roles.find((r) => r.value === member.role)?.label}</span>
      )}
    </li>
  );
}

/** “the folder X” or “X” (a note), for a share in the list. */
function itemName(sh: { folderId: string | null; noteId: string | null }): string {
  const { folders, notes } = useVault.getState();
  if (sh.folderId) return `the folder “${folders[sh.folderId]?.name ?? "…"}”`;
  return `“${(sh.noteId && notes[sh.noteId]?.title) || "…"}”`;
}

/** For a guest: what of the vault was shared with them. */
function SharedWithMe() {
  const guest = useVault((s) => s.guest);
  const folders = useVault((s) => s.folders);
  const notes = useVault((s) => s.notes);
  return (
    <section className="grid gap-2 border-t border-line pt-3.5" aria-label="Shared with you">
      <h3 className="text-[13px] text-muted">Shared with you</h3>
      <p className="text-[13px] text-muted">You are not a member of this vault: you see only what its owners shared with you.</p>
      <ul className="grid gap-1 text-[14px] text-soft">
        {(guest?.roots ?? []).map((id) => (
          <li key={id}>
            {folders[id] ? `The folder “${folders[id].name}”, with everything in it` : `“${notes[id]?.title ?? "…"}”`}
            <span className="text-muted"> · {(guest?.folders[id] ?? guest?.notes[id]) === "editor" ? "you can edit" : "you can read"}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
