import { ArrowRight, Check, CircleNotch, Copy, Key, LockKey, SignIn } from "@phosphor-icons/react";
import { type FormEvent, type ReactNode, useEffect, useId, useState } from "react";
import { Modal } from "../components/forms";
import { Logo } from "../components/Logo";
import { auth, errorMessage, type OIDCForm } from "../lib/api";
import { queryClient } from "../lib/query";
import type { SessionInfo } from "../lib/types";
import { cx, ui } from "../lib/ui";
import { useSession } from "../stores/session";
import { useVault } from "../stores/vault";

const MIN_PASSWORD = 12;

/** The frame every screen before the workspace shares: the mark, a title, and a card. */
function AuthScreen({ title, lead, children, wide }: { title: string; lead?: ReactNode; children: ReactNode; wide?: boolean }) {
  return (
    <div className="grid min-h-full place-items-center overflow-y-auto px-4 py-12">
      <main className={cx("w-full", wide ? "max-w-[560px]" : "max-w-[400px]")}>
        <div className="mb-6 flex items-center gap-2.5">
          <Logo size={26} />
          <span className="font-serif text-[22px] leading-none font-medium tracking-[-0.01em] text-fg">Ink</span>
        </div>
        <h1 className="font-serif text-[1.9rem] leading-[1.15] font-medium tracking-[-0.02em] text-fg">{title}</h1>
        {lead && <p className="mt-2 text-[14.5px] leading-relaxed text-muted">{lead}</p>}
        <div className="mt-7">{children}</div>
      </main>
    </div>
  );
}

const ErrorText = ({ message }: { message: string | null }) =>
  message ? (
    <p role="alert" className="text-[13.5px] text-danger">
      {message}
    </p>
  ) : null;

function Submit({ busy, children, disabled }: { busy: boolean; children: ReactNode; disabled?: boolean }) {
  return (
    <button type="submit" className={cx(ui.primary, "h-9 w-full disabled:opacity-50")} disabled={busy || disabled}>
      {busy ? <CircleNotch className="size-4 animate-spin" aria-label="Working" /> : children}
    </button>
  );
}

function TextField(props: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  autoComplete?: string;
  placeholder?: string;
  hint?: ReactNode;
  autoFocus?: boolean;
  required?: boolean;
  mono?: boolean;
}) {
  const id = useId();
  return (
    <div className={ui.label}>
      <label htmlFor={id}>{props.label}</label>
      <input
        id={id}
        aria-describedby={props.hint ? `${id}-hint` : undefined}
        className={cx(ui.textField, "h-9", props.mono && "font-mono text-[13.5px]")}
        type={props.type ?? "text"}
        value={props.value}
        autoComplete={props.autoComplete}
        placeholder={props.placeholder}
        autoFocus={props.autoFocus}
        required={props.required}
        spellCheck={false}
        onChange={(e) => props.onChange(e.target.value)}
      />
      {props.hint && (
        <span id={`${id}-hint`} className="text-[12.5px] leading-snug text-muted">
          {props.hint}
        </span>
      )}
    </div>
  );
}

/** Checks a new password the way the server does, to say so before sending it. */
function passwordProblem(password: string, repeat: string, username = ""): string | null {
  if ([...password].length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters.`;
  if (username && password.toLowerCase() === username.toLowerCase()) return "The password can't be the username.";
  if (password !== repeat) return "The two passwords differ.";
  return null;
}

function usePending() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (e: FormEvent | null, work: () => Promise<void>) => {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, run };
}

// ---- Setup ----

/** The first screen of a new Ink: the setup code from the log, then how people sign in. */
export function SetupView({ step }: { step: "choose" | "admin" }) {
  const [code, setCode] = useState("");
  const [stage, setStage] = useState<"code" | "choose" | "local" | "oidc">("code");
  const { busy, error, run } = usePending();

  if (stage === "code") {
    return (
      <AuthScreen
        title="Set up Ink"
        lead={
          <>
            Ink printed a setup code in its log when it started, so only someone who runs the server can set it up. On the server:{" "}
            <code className="rounded bg-hover px-1 font-mono text-[13px] text-soft">docker compose logs ink | grep "setup code"</code>
          </>
        }
      >
        <form
          className="grid gap-4"
          onSubmit={(e) =>
            void run(e, async () => {
              await auth.checkSetupCode(code);
              setStage(step === "admin" ? "local" : "choose");
            })
          }
        >
          <TextField label="Setup code" value={code} onChange={setCode} placeholder="XXXX-XXXX-XXXX" autoFocus required mono autoComplete="off" />
          <ErrorText message={error} />
          <Submit busy={busy}>
            Continue <ArrowRight className="size-4" />
          </Submit>
        </form>
      </AuthScreen>
    );
  }

  if (stage === "choose") {
    const option = (to: "local" | "oidc", icon: ReactNode, title: string, text: string) => (
      <button
        type="button"
        onClick={() => setStage(to)}
        className="flex w-full items-start gap-3 rounded-lg border border-line bg-sidebar p-4 text-left transition-colors hover:border-line-strong hover:bg-hover"
      >
        <span className="mt-0.5 text-accent">{icon}</span>
        <span>
          <span className="block text-[15px] font-medium text-fg">{title}</span>
          <span className="mt-1 block text-[13.5px] leading-relaxed text-muted">{text}</span>
        </span>
      </button>
    );
    return (
      <AuthScreen title="How will people sign in?" lead="You can change it later from the server (docs/authentication.md).">
        <div className="grid gap-3">
          {option(
            "local",
            <Key className="size-5" />,
            "Usernames and passwords",
            "Ink keeps the accounts. You are the first admin, and you invite everyone else from the People screen.",
          )}
          {option(
            "oidc",
            <LockKey className="size-5" />,
            "Single sign-on (OpenID Connect)",
            "Your identity provider keeps the accounts: Authentik, Keycloak, Authelia, Pocket ID… Ink sends people there to sign in.",
          )}
        </div>
      </AuthScreen>
    );
  }

  if (stage === "local") return <FirstAdmin code={code} />;
  return <ProviderSetup code={code} onBack={() => setStage("choose")} />;
}

function FirstAdmin({ code }: { code: string }) {
  const signedIn = useSession((s) => s.signedIn);
  const [username, setUsername] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const { busy, error, setError, run } = usePending();

  return (
    <AuthScreen title="Your admin account" lead="The first account is the admin: it invites people and manages their access.">
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          const problem = passwordProblem(password, repeat, username);
          if (problem) {
            e.preventDefault();
            return setError(problem);
          }
          void run(e, async () => signedIn(await auth.setupLocal(code, { username: username.trim().toLowerCase(), displayName: name.trim(), password })));
        }}
      >
        <TextField
          label="Username"
          value={username}
          onChange={(v) => setUsername(v.toLowerCase())}
          autoComplete="username"
          autoFocus
          required
          hint="Lower-case letters, digits, dots, dashes and underscores. People @mention you with it."
        />
        <TextField label="Name" value={name} onChange={setName} autoComplete="name" placeholder="Shown to others" />
        <TextField label="Password" type="password" value={password} onChange={setPassword} autoComplete="new-password" required hint={`At least ${MIN_PASSWORD} characters.`} />
        <TextField label="Password again" type="password" value={repeat} onChange={setRepeat} autoComplete="new-password" required />
        <ErrorText message={error} />
        <Submit busy={busy}>Create the account and start</Submit>
      </form>
    </AuthScreen>
  );
}

function CopyField({ label, value, hint }: { label: string; value: string; hint?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const id = useId();
  return (
    <div className={ui.label}>
      <label htmlFor={id}>{label}</label>
      <div className="flex gap-2">
        <input
          id={id}
          readOnly
          aria-describedby={hint ? `${id}-hint` : undefined}
          className={cx(ui.textField, "h-9 font-mono text-[13px] text-soft")}
          value={value}
          onFocus={(e) => e.target.select()}
        />
        <button
          type="button"
          className={cx(ui.quiet, "h-9 shrink-0 border border-line")}
          onClick={() => {
            void navigator.clipboard?.writeText(value).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            });
          }}
        >
          {copied ? <Check className="size-4 text-accent" /> : <Copy className="size-4" />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      {hint && (
        <span id={`${id}-hint`} className="text-[12.5px] leading-snug text-muted">
          {hint}
        </span>
      )}
    </div>
  );
}

function ProviderSetup({ code, onBack }: { code: string; onBack: () => void }) {
  const [address, setAddress] = useState(window.location.origin);
  const [form, setForm] = useState<OIDCForm>({ issuer: "", clientId: "", clientSecret: "", scopes: "profile email", groupsClaim: "groups", accessGroup: "", adminGroup: "", label: "SSO" });
  const [checked, setChecked] = useState<string | null>(null);
  const [advanced, setAdvanced] = useState(false);
  const { busy, error, setError, run } = usePending();
  const field = (key: keyof OIDCForm) => ({ value: form[key], onChange: (v: string) => setForm((f) => ({ ...f, [key]: v })) });
  const base = address.trim().replace(/\/+$/, "");

  return (
    <AuthScreen
      wide
      title="Single sign-on"
      lead="Create an OpenID Connect application (a confidential client) at your identity provider for Ink, then copy its details here."
    >
      <form
        className="grid gap-4"
        onSubmit={(e) =>
          void run(e, async () => {
            await auth.setupOIDC(code, form, base);
            window.location.assign("/auth/oidc/login");
          })
        }
      >
        <TextField label="Ink's address" {...{ value: address, onChange: setAddress }} required mono hint="Where people open Ink. The provider sends them back here, so it must be exactly this." />
        <CopyField label="Redirect URI" value={`${base}/auth/oidc/callback`} hint="Give this to your provider as the application's redirect (callback) URI." />
        <div className="h-px bg-line" />
        <TextField label="Issuer URL" {...field("issuer")} required mono placeholder="https://auth.example.com/…" hint="Your provider shows it with the application. Copy it exactly, with or without its trailing slash." />
        <div className="grid grid-cols-2 gap-3">
          <TextField label="Client ID" {...field("clientId")} required mono autoComplete="off" />
          <TextField label="Client secret" {...field("clientSecret")} required mono type="password" autoComplete="off" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <TextField label="Access group" {...field("accessGroup")} hint="Only its members can use Ink. Empty: anyone the provider lets through." />
          <TextField label="Admin group" {...field("adminGroup")} hint="Its members are Ink's admins. Empty: the first person to sign in." />
        </div>
        <button type="button" className="justify-self-start text-[13px] text-accent hover:underline" onClick={() => setAdvanced((a) => !a)}>
          {advanced ? "Hide" : "Show"} more settings
        </button>
        {advanced && (
          <div className="grid grid-cols-3 gap-3">
            <TextField label="Scopes" {...field("scopes")} mono hint="Besides openid." />
            <TextField label="Groups claim" {...field("groupsClaim")} mono hint="The claim that lists groups." />
            <TextField label="Button label" {...field("label")} hint='As in "Sign in with SSO".' />
          </div>
        )}
        {checked && (
          <p className="flex items-center gap-1.5 text-[13.5px] text-accent">
            <Check className="size-4" /> {checked}
          </p>
        )}
        <ErrorText message={error} />
        <div className="flex items-center gap-2">
          <button type="button" className={ui.quiet} onClick={onBack}>
            Back
          </button>
          <span className="flex-1" />
          <button
            type="button"
            className={cx(ui.quiet, "border border-line")}
            disabled={busy || !form.issuer.trim()}
            onClick={() => {
              setChecked(null);
              setError(null);
              void run(null, async () => {
                await auth.testProvider(code, form.issuer);
                setChecked("Ink reached the provider and read its configuration.");
              });
            }}
          >
            Check the provider
          </button>
          <button type="submit" className={cx(ui.primary, "h-9 disabled:opacity-50")} disabled={busy}>
            {busy ? <CircleNotch className="size-4 animate-spin" aria-label="Working" /> : "Save and sign in"}
          </button>
        </div>
      </form>
    </AuthScreen>
  );
}

// ---- Signing in ----

export function SignInView() {
  const signedIn = useSession((s) => s.signedIn);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const { busy, error, run } = usePending();
  return (
    <AuthScreen title="Sign in">
      <form className="grid gap-4" onSubmit={(e) => void run(e, async () => signedIn(await auth.login(username, password)))}>
        <TextField label="Username" value={username} onChange={setUsername} autoComplete="username" autoFocus required />
        <TextField label="Password" type="password" value={password} onChange={setPassword} autoComplete="current-password" required />
        <ErrorText message={error} />
        <Submit busy={busy}>
          <SignIn className="size-4" /> Sign in
        </Submit>
        <p className="text-[13px] text-muted">No account, or forgot your password? An admin of this Ink can send you a link.</p>
      </form>
    </AuthScreen>
  );
}

const SIGNED_OUT: Record<string, { title: string; text: string }> = {
  "": { title: "You're signed out", text: "Sign in again to get back to your notes." },
  denied: { title: "No access to Ink", text: "Your provider signed you in, but your account isn't in Ink's access group. Ask whoever manages your accounts to add you." },
  disabled: { title: "Account disabled", text: "An admin of this Ink disabled your account. Ask them to enable it." },
  expired: { title: "Sign-in expired", text: "Signing in took too long, or started in another browser. Try again." },
  unavailable: { title: "Can't reach the sign-in provider", text: "Ink couldn't reach your identity provider. Try again in a moment; if it keeps failing, Ink's log says why." },
  failed: { title: "Signing in didn't work", text: "Something went wrong between Ink and your identity provider. Try again; if it keeps failing, Ink's log says why." },
};

/** Where SSO sign-outs and failed sign-ins land. It never sends people to the provider by itself, or signing out
 * would sign them straight back in. */
export function SignedOutView({ label }: { label: string }) {
  const reason = new URLSearchParams(window.location.search).get("reason") ?? "";
  const { title, text } = SIGNED_OUT[reason] ?? SIGNED_OUT.failed;
  return (
    <AuthScreen title={title} lead={text}>
      <a href="/auth/oidc/login" className={cx(ui.primary, "h-9 w-full")}>
        <SignIn className="size-4" /> Sign in with {label}
      </a>
    </AuthScreen>
  );
}

/** A link from an admin to set your password: for a new account, or a reset. The token is in the address after #,
 * which the browser never sends to the server. */
export function WelcomeView() {
  const signedIn = useSession((s) => s.signedIn);
  const [token] = useState(() => window.location.hash.slice(1));
  const [who, setWho] = useState<{ username: string; displayName: string } | null>(null);
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const { busy, error, setError, run } = usePending();

  useEffect(() => {
    // Out of the address bar and the history: the link works once
    window.history.replaceState(null, "", "/welcome");
    if (!token) return setError("This link is incomplete. Copy the whole link the admin sent you.");
    auth.passwordLink(token).then(setWho, (err: unknown) => setError(errorMessage(err)));
  }, [token, setError]);

  if (!who) {
    return (
      <AuthScreen title="Choose a password">
        {error ? <ErrorText message={error} /> : <CircleNotch className="size-5 animate-spin text-muted" aria-label="Loading" />}
      </AuthScreen>
    );
  }
  return (
    <AuthScreen title={`Welcome, ${who.displayName || who.username}`} lead={<>Choose a password to sign in to Ink as <b className="font-medium text-soft">{who.username}</b>.</>}>
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          const problem = passwordProblem(password, repeat, who.username);
          if (problem) {
            e.preventDefault();
            return setError(problem);
          }
          void run(e, async () => {
            const info = await auth.usePasswordLink(token, password);
            window.history.replaceState(null, "", "/");
            signedIn(info);
          });
        }}
      >
        <input type="text" autoComplete="username" value={who.username} readOnly hidden />
        <TextField label="Password" type="password" value={password} onChange={setPassword} autoComplete="new-password" autoFocus required hint={`At least ${MIN_PASSWORD} characters.`} />
        <TextField label="Password again" type="password" value={repeat} onChange={setRepeat} autoComplete="new-password" required />
        <ErrorText message={error} />
        <Submit busy={busy}>Set the password and start</Submit>
      </form>
    </AuthScreen>
  );
}

/** Over the workspace when the session ends while Ink is open. Signing in again here keeps the notes on screen, so
 * text not saved yet is saved then. */
export function SessionExpired({ info }: { info: SessionInfo }) {
  const signedIn = useSession((s) => s.signedIn);
  const saveState = useVault((s) => s.saveState);
  const [password, setPassword] = useState("");
  const { busy, error, run } = usePending();
  const username = info.user?.username ?? "";
  const unsaved = saveState === "pending" || saveState === "error" || saveState === "saving";

  if (info.mode === "oidc") {
    return (
      <Modal title="Your session ended" onClose={() => {}} width={400}>
        <p className="text-[14px] leading-relaxed text-soft">Sign in again to keep working.</p>
        {unsaved && <p className="text-[13.5px] text-danger">Some changes aren't saved yet, and signing in leaves this page: copy anything you need first.</p>}
        <a href={`/auth/oidc/login?next=${encodeURIComponent(window.location.pathname)}`} className={cx(ui.primary, "h-9")}>
          <SignIn className="size-4" /> Sign in with {info.ssoLabel ?? "SSO"}
        </a>
      </Modal>
    );
  }
  return (
    <Modal title="Your session ended" onClose={() => {}} width={400}>
      <form
        className="grid gap-3.5"
        onSubmit={(e) =>
          void run(e, async () => {
            signedIn(await auth.login(username, password));
            await queryClient.invalidateQueries();
          })
        }
      >
        <p className="text-[14px] leading-relaxed text-soft">
          Sign in again as <b className="font-medium text-fg">{username}</b> to keep working. {unsaved && "Your unsaved changes are kept and saved once you do."}
        </p>
        <input type="text" autoComplete="username" value={username} readOnly hidden />
        <TextField label="Password" type="password" value={password} onChange={setPassword} autoComplete="current-password" autoFocus required />
        <ErrorText message={error} />
        <div className="flex items-center gap-2">
          <button type="button" className={ui.quiet} onClick={() => void useSession.getState().signOut()}>
            Sign in as someone else
          </button>
          <span className="flex-1" />
          <button type="submit" className={cx(ui.primary, "h-9")} disabled={busy}>
            {busy ? <CircleNotch className="size-4 animate-spin" aria-label="Working" /> : "Sign in"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
