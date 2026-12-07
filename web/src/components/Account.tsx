import { CaretUpDown, Question, SignOut, SlidersHorizontal, UserCircle, UsersThree } from "@phosphor-icons/react";
import { useState } from "react";
import { auth, errorMessage } from "../lib/api";
import { cx, ui } from "../lib/ui";
import { useSession, useUser } from "../stores/session";
import { openMySettings, useVault } from "../stores/vault";
import { Avatar } from "../views/People";
import { ContextMenu, type MenuItem, type MenuState } from "./ContextMenu";
import { Field, Modal } from "./forms";

/** At the foot of the sidebar: who is signed in, with their account and settings, the People screen for admins, and
 * signing out. */
export function AccountButton() {
  const user = useUser();
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [dialog, setDialog] = useState(false);
  if (!user) return null;

  const items: MenuItem[] = [
    { label: "Your account", icon: UserCircle, onSelect: () => setDialog(true) },
    { label: "Your settings", icon: SlidersHorizontal, onSelect: openMySettings },
    { label: "Guide", icon: Question, onSelect: () => useVault.getState().openGuide() },
  ];
  if (user.isAdmin) items.push({ label: "People", icon: UsersThree, onSelect: () => useVault.getState().go("people") });
  items.push("separator", { label: "Sign out", icon: SignOut, onSelect: () => void useSession.getState().signOut() });

  return (
    <>
      <button
        type="button"
        className={cx(ui.row, "h-11 rounded-none border-t border-line px-3")}
        aria-haspopup="menu"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setMenu({ x: r.left + 8, y: r.top - 4, items, above: true });
        }}
      >
        <Avatar user={user} size={24} />
        <span className="min-w-0 flex-1 truncate text-soft">{user.displayName || user.username}</span>
        <CaretUpDown className="size-3.5 shrink-0 text-muted" />
      </button>
      {menu && <ContextMenu menu={menu} onClose={() => setMenu(null)} />}
      {dialog && <AccountDialog onClose={() => setDialog(false)} />}
    </>
  );
}

function AccountDialog({ onClose }: { onClose: () => void }) {
  const user = useUser()!;
  const mode = useSession((s) => s.info?.mode);
  const [name, setName] = useState(user.displayName);
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null);

  const attempt = async (work: () => Promise<string>) => {
    setNote(null);
    try {
      setNote({ text: await work() });
    } catch (err) {
      setNote({ text: errorMessage(err), error: true });
    }
  };

  const saveName = () =>
    attempt(async () => {
      useSession.getState().updateUser(await auth.updateMe({ displayName: name.trim() }));
      return "Name saved.";
    });

  const changePassword = () =>
    attempt(async () => {
      if ([...password].length < 12) throw new Error("Use at least 12 characters for the new password.");
      if (password !== repeat) throw new Error("The two new passwords differ.");
      await auth.changePassword(current, password);
      setCurrent("");
      setPassword("");
      setRepeat("");
      return "Password changed. Every other browser was signed out.";
    });

  return (
    <Modal title="Your account" onClose={onClose} width={440}>
      <div className="text-[13.5px] text-muted">
        Signed in as <span className="font-mono text-soft">@{user.username}</span>
        {user.email && <> · {user.email}</>}
        {user.sso && <> · through single sign-on</>}
      </div>
      <Field label="Name">
        <div className="flex gap-2">
          <input className={ui.textField} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void saveName()} />
          <button type="button" className={cx(ui.quiet, "h-8 shrink-0 border border-line")} disabled={!name.trim() || name === user.displayName} onClick={() => void saveName()}>
            Save
          </button>
        </div>
      </Field>

      {mode === "local" && (
        <form
          className="grid gap-2.5 border-t border-line pt-3.5"
          onSubmit={(e) => {
            e.preventDefault();
            void changePassword();
          }}
        >
          <h3 className="text-[13px] text-muted">Change your password</h3>
          <input type="text" autoComplete="username" value={user.username} readOnly hidden />
          <input className={ui.textField} type="password" aria-label="Current password" placeholder="Current password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
          <input className={ui.textField} type="password" aria-label="New password" placeholder="New password, 12 characters or more" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          <input className={ui.textField} type="password" aria-label="New password again" placeholder="New password again" autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} />
          <button type="submit" className={cx(ui.quiet, "justify-self-start border border-line")} disabled={!current || !password}>
            Change password
          </button>
        </form>
      )}

      <div className="flex items-center gap-2 border-t border-line pt-3.5">
        <span className="flex-1 text-[13px] text-muted">Lost a device, or used a shared computer?</span>
        <button
          type="button"
          className={cx(ui.quiet, "border border-line")}
          onClick={() =>
            void attempt(async () => {
              await auth.signOutOthers();
              return "Every other browser was signed out.";
            })
          }
        >
          Sign out everywhere else
        </button>
      </div>
      {note && (
        <p role="status" className={cx("text-[13.5px]", note.error ? "text-danger" : "text-accent")}>
          {note.text}
        </p>
      )}
    </Modal>
  );
}
