import { Check, CircleNotch, Copy, DotsThree, Link, Prohibit, ShieldCheck, Trash, UserPlus } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ContextMenu, type MenuItem, type MenuState } from "../components/ContextMenu";
import { Field, Modal } from "../components/forms";
import { IconButton } from "../components/ui";
import { auth, errorMessage } from "../lib/api";
import { queryClient } from "../lib/query";
import type { AuthInfo, User } from "../lib/types";
import { cx, ui } from "../lib/ui";
import { useUser } from "../stores/session";
import { useVault } from "../stores/vault";

const usersKey = ["admin", "users"];
const useUsers = () => useQuery({ queryKey: usersKey, queryFn: auth.users });
const useAuthInfo = () => useQuery({ queryKey: ["admin", "auth"], queryFn: auth.authInfo });

/** Initials on a coloured disc: Ink has no profile pictures. */
export function Avatar({ user, size = 28 }: { user: Pick<User, "displayName" | "username">; size?: number }) {
  const name = user.displayName || user.username;
  const initials = name
    .split(/[\s._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => [...w][0]?.toUpperCase())
    .join("");
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size, fontSize: size * 0.4 }}
      className="grid shrink-0 place-items-center rounded-full bg-accent-soft font-medium text-fg"
    >
      {initials || "?"}
    </span>
  );
}

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "Never";

const Badge = ({ children, tone = "muted" }: { children: string; tone?: "muted" | "accent" | "danger" }) => (
  <span
    className={cx(
      "rounded border px-1.5 text-[11.5px] leading-[1.6] font-medium tracking-wide uppercase",
      tone === "accent" ? "border-brand text-accent" : tone === "danger" ? "border-danger/50 text-danger" : "border-line-strong text-muted",
    )}
  >
    {children}
  </span>
);

/** The admin's screen: who has an account, and how people sign in. */
export function PeopleView() {
  const me = useUser();
  const users = useUsers();
  const info = useAuthInfo();
  const [adding, setAdding] = useState(false);
  const [link, setLink] = useState<{ user: User; link: string; hours: number; isNew: boolean } | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!me?.isAdmin) {
    return (
      <div className={ui.page}>
        <h1 className={ui.pageTitle}>People</h1>
        <p className={ui.pageMeta}>Only an admin can see this screen.</p>
      </div>
    );
  }

  const mode = info.data?.mode;
  const adminFromGroup = mode === "oidc" && !!info.data?.oidc?.adminGroup;
  const change = async (work: () => Promise<unknown>) => {
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(errorMessage(err));
    }
    await queryClient.invalidateQueries({ queryKey: usersKey });
  };

  const itemsFor = (u: User): MenuItem[] => {
    const items: MenuItem[] = [];
    const self = u.id === me.id;
    if (!self && !adminFromGroup) {
      items.push({ label: u.isAdmin ? "Remove admin rights" : "Make admin", icon: ShieldCheck, onSelect: () => void change(() => auth.updateUser(u.id, { isAdmin: !u.isAdmin })) });
    }
    if (mode === "local") {
      items.push({
        label: u.hasPassword ? "New password link" : "New sign-up link",
        icon: Link,
        onSelect: () =>
          void change(async () => {
            const r = await auth.resetLink(u.id);
            setLink({ user: u, link: r.link, hours: r.expiresInHours, isNew: !u.hasPassword });
          }),
      });
    }
    if (!self) {
      items.push({ label: u.disabled ? "Enable" : "Disable", icon: Prohibit, onSelect: () => void change(() => auth.updateUser(u.id, { disabled: !u.disabled })) });
      items.push("separator", {
        label: "Delete account",
        icon: Trash,
        danger: true,
        onSelect: () => {
          if (confirm(`Delete ${u.displayName || u.username}'s account? They can't sign in any more.${mode === "oidc" ? " Signing in again through SSO would create a new one; to keep them out, disable it instead." : ""}`)) {
            void change(() => auth.deleteUser(u.id));
          }
        },
      });
    }
    return items;
  };

  return (
    <div className={ui.page}>
      <div className="flex items-end gap-4">
        <div className="flex-1">
          <h1 className={ui.pageTitle}>People</h1>
          <p className={ui.pageMeta}>
            {users.data ? `${users.data.length} ${users.data.length === 1 ? "account" : "accounts"}` : "…"}
            {mode === "local" && " · Ink doesn't send email: you send each person their link."}
            {mode === "oidc" && " · People get an account the first time they sign in through your provider."}
          </p>
        </div>
        {mode === "local" && (
          <button type="button" className={ui.primary} onClick={() => setAdding(true)}>
            <UserPlus className="size-4" /> Add someone
          </button>
        )}
      </div>

      {error && (
        <p role="alert" className="mt-4 text-[13.5px] text-danger">
          {error}
        </p>
      )}

      <div className="mt-6 overflow-hidden rounded-lg border border-line">
        {users.isLoading && <CircleNotch className="m-4 size-5 animate-spin text-muted" aria-label="Loading" />}
        {users.data?.map((u, i) => (
          <div key={u.id} className={cx("flex items-center gap-3 px-4 py-3", i > 0 && "border-t border-line", u.disabled && "opacity-60")}>
            <Avatar user={u} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="truncate text-[14.5px] text-fg">{u.displayName || u.username}</span>
                <span className="font-mono text-[12.5px] text-muted">@{u.username}</span>
                {u.id === me.id && <Badge>You</Badge>}
                {u.isAdmin && <Badge tone="accent">Admin</Badge>}
                {u.sso && <Badge>SSO</Badge>}
                {u.disabled && <Badge tone="danger">Disabled</Badge>}
                {mode === "local" && !u.hasPassword && <Badge>Hasn't signed up</Badge>}
              </div>
              <div className="mt-0.5 text-[12.5px] text-muted">
                {u.email && <span>{u.email} · </span>}Last signed in: {when(u.lastLoginAt)}
              </div>
            </div>
            {itemsFor(u).length > 0 && (
              <IconButton
                icon={DotsThree}
                label={`Manage ${u.username}`}
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  setMenu({ x: r.right - 200, y: r.bottom + 4, items: itemsFor(u) });
                }}
              />
            )}
          </div>
        ))}
      </div>

      {info.data && <SignInSettings info={info.data} />}

      {menu && <ContextMenu menu={menu} onClose={() => setMenu(null)} />}
      {adding && (
        <AddPerson
          onClose={() => setAdding(false)}
          onCreated={(r) => {
            setAdding(false);
            setLink(r);
            void queryClient.invalidateQueries({ queryKey: usersKey });
          }}
        />
      )}
      {link && <LinkDialog {...link} onClose={() => setLink(null)} />}
    </div>
  );
}

function AddPerson({ onClose, onCreated }: { onClose: () => void; onCreated: (r: { user: User; link: string; hours: number; isNew: boolean }) => void }) {
  const [username, setUsername] = useState("");
  const [name, setName] = useState("");
  const [admin, setAdmin] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await auth.createUser({ username: username.trim(), displayName: name.trim(), isAdmin: admin });
      onCreated({ user: r.user, link: r.link, hours: r.expiresInHours, isNew: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Add someone"
      onClose={onClose}
      width={420}
      footer={
        <>
          <span className="flex-1 text-[13px] text-danger">{error}</span>
          <button type="button" className={ui.primary} disabled={busy || !username.trim()} onClick={() => void save()}>
            Create and get their link
          </button>
        </>
      }
    >
      <Field label="Username">
        <input autoFocus className={ui.textField} value={username} spellCheck={false} onChange={(e) => setUsername(e.target.value.toLowerCase())} onKeyDown={(e) => e.key === "Enter" && void save()} />
      </Field>
      <Field label="Name">
        <input className={ui.textField} value={name} placeholder="Shown to others" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void save()} />
      </Field>
      <label className="flex items-center gap-2 text-[14px] text-soft">
        <input type="checkbox" checked={admin} onChange={(e) => setAdmin(e.target.checked)} className="accent-[var(--ink-brand)]" />
        Admin: can manage people
      </label>
      <p className="text-[13px] leading-relaxed text-muted">They choose their own password with the link you get next.</p>
    </Modal>
  );
}

function LinkDialog({ user, link, hours, isNew, onClose }: { user: User; link: string; hours: number; isNew: boolean; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <Modal
      title={isNew ? `${user.displayName || user.username}'s sign-up link` : `New password link for ${user.displayName || user.username}`}
      onClose={onClose}
      width={480}
      footer={
        <>
          <span className="flex-1" />
          <button type="button" className={ui.primary} onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <p className="text-[14px] leading-relaxed text-soft">
        Send this link to them yourself. It works once, for {hours} hours, and lets whoever opens it choose the password of <b className="font-medium text-fg">@{user.username}</b>
        {isNew ? "" : "; their old password stops working when they do"}.
      </p>
      <div className="flex gap-2">
        <input readOnly className={cx(ui.textField, "font-mono text-[12.5px] text-soft")} value={link} onFocus={(e) => e.target.select()} />
        <button
          type="button"
          className={cx(ui.quiet, "shrink-0 border border-line")}
          onClick={() =>
            void navigator.clipboard?.writeText(link).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            })
          }
        >
          {copied ? <Check className="size-4 text-accent" /> : <Copy className="size-4" />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <p className="text-[13px] text-muted">Ink won't show this link again; make a new one if it gets lost.</p>
    </Modal>
  );
}

function SignInSettings({ info }: { info: AuthInfo }) {
  const rows: [string, string][] =
    info.mode === "oidc" && info.oidc
      ? [
          ["Signs in with", `Single sign-on (${info.oidc.label})`],
          ["Issuer", info.oidc.issuer],
          ["Client ID", info.oidc.clientId],
          ["Access group", info.oidc.accessGroup || "None: anyone the provider lets through"],
          ["Admin group", info.oidc.adminGroup || "None: admin rights are set here"],
          ["Redirect URI", info.oidc.redirectUrl],
        ]
      : [["Signs in with", "Usernames and passwords kept by Ink"]];
  return (
    <section className="mt-10">
      <h2 className={ui.sectionTitle}>Sign-in</h2>
      <dl className="mt-3 grid grid-cols-[160px_1fr] gap-x-4 gap-y-2 text-[14px]">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted">{k}</dt>
            <dd className={cx("min-w-0 break-all text-soft", (k === "Issuer" || k === "Client ID" || k === "Redirect URI") && "font-mono text-[13px]")}>{v}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-4 text-[13px] leading-relaxed text-muted">
        {info.source === "env" ? "Set in Ink's environment (.env)." : "Chosen on the setup screen."} To change it, see docs/authentication.md in Ink's repository.
      </p>
    </section>
  );
}

/** Opens the People screen. */
export const openPeople = () => useVault.getState().go("people");
