# Signing in

Everyone needs an account to use Ink. There are two ways to sign in, and an Ink uses one of them:

- **Passwords kept by Ink.** The first account is the admin, who adds everyone else. Nobody can sign themselves up.
- **Single sign-on (SSO)** with any OpenID Connect provider: Authentik, Keycloak, Authelia, Pocket ID and others. The provider keeps the accounts and decides who gets in; Ink creates an account the first time someone signs in through it. There is no password screen in Ink.

Each account has vaults of its own and the ones others share with it ([what a vault is](../README.md#what-it-does)). Being an admin is about accounts, not notes: an admin sees only the vaults they are a member of.

## The first start

Ink needs to know which way to use before anyone can sign in. Choose one of these:

**From the setup screen.** Start Ink with no sign-in settings and open it in a browser. It asks for a setup code that Ink prints in its log at start, so only someone who can read the server's log can set it up:

```bash
docker compose logs ink | grep "setup code"
```

Then choose passwords (and create your admin account) or SSO (and fill in the provider's details). Ink keeps the choice in its database. A new code is printed each time Ink starts until the setup is done; after that the setup screen is gone.

**From the environment.** Set the choice in `.env` and Ink starts ready, with no setup screen. Settings in the environment win over the setup screen's, and the screens only show them.

```bash
# Passwords: the first admin is created on the first start, when there are no accounts yet
INK_AUTH=local
INK_ADMIN_USERNAME=admin
INK_ADMIN_PASSWORD=a long password of 12 characters or more
```

```bash
# SSO: see "Single sign-on" below
INK_AUTH=oidc
INK_PUBLIC_URL=https://ink.example.com
INK_OIDC_ISSUER=https://auth.example.com/application/o/ink/
INK_OIDC_CLIENT_ID=...
INK_OIDC_CLIENT_SECRET=...
INK_OIDC_ACCESS_GROUP=ink
INK_OIDC_ADMIN_GROUP=ink-admins
```

After the first start, `INK_ADMIN_USERNAME` and `INK_ADMIN_PASSWORD` do nothing more and can be removed: changing them does not change the account. [configuration.md](configuration.md#signing-in) lists every setting.

## Passwords

- **Adding people.** An admin opens **People** (the menu under their name, at the foot of the sidebar), chooses **Add someone**, and gets a link. Ink does not send email: send the link yourself. It works once, for 72 hours, and lets whoever opens it choose the account's password. An admin can make a new link from the same screen if it gets lost.
- **Forgotten passwords.** An admin makes a new password link for the account; the old password stops working once the link is used.
- **Passwords** have at least 12 characters and cannot be the username. Ink stores only an Argon2id hash of each.
- **Guessing.** After 5 wrong passwords in a row for a username, the next try has to wait: 30 seconds, then twice as long after each further wrong one, up to 15 minutes. After 20 wrong tries from one address, that address waits the same way. A right password clears the count. Failed sign-ins are logged with the username and address, so a tool such as fail2ban can read them.

## Single sign-on

Ink is a standard OpenID Connect client: it uses the authorization code flow with PKCE, checks the ID token's signature, issuer, audience and nonce, and finds the provider from its `/.well-known/openid-configuration`. It reaches the provider the first time someone signs in, not at start, so Ink starts even while the provider is down.

What the provider needs:

1. **An application for Ink, as a confidential client** (with a client secret).
2. **Redirect URI:** `INK_PUBLIC_URL` followed by `/auth/oidc/callback`, for example `https://ink.example.com/auth/oidc/callback`.
3. **Scopes** `openid profile email`. Ink reads the username from `preferred_username` (or the email before the `@`), the name from `name` and the email from `email`.
4. **Groups** in a claim, `groups` unless you set `INK_OIDC_GROUPS_CLAIM`. Ink reads it from the ID token, or from the userinfo endpoint when the ID token has none.
5. **ID tokens signed with a key pair** (RS256, ES256 or EdDSA). Ink cannot check tokens signed with the client secret (HS256).

What Ink needs: `INK_PUBLIC_URL`, the issuer, the client ID and the client secret. **Write the issuer exactly as the provider shows it**, including a trailing slash if it has one: Ink compares it with what the provider says about itself, and stops with a message saying so when they differ.

**Who gets in.** With `INK_OIDC_ACCESS_GROUP`, only members of that group can use Ink; others see "No access to Ink". Many providers can also refuse the application to anyone outside a group, which is worth doing too. Without an access group, whoever the provider signs in gets an account.

**Admins.** With `INK_OIDC_ADMIN_GROUP`, its members are Ink's admins, checked again at every sign-in: someone removed from the group stops being an admin the next time they sign in. Without an admin group, the first person to sign in becomes the admin, and admins set the others from the People screen.

**Starting from the provider's portal.** Opening Ink without a session goes straight to the provider, and back to the page that was asked for. So a link to Ink's address in the provider's portal or app list lands in Ink, signed in, when the person is already signed in at the provider.

**Signing out** ends the Ink session and sends the browser to the provider's end-session endpoint, if it has one, with `post_logout_redirect_uri` set to Ink's `/signed-out` page. Whether the provider sends the browser back there, and whether it ends its own session too, depends on the provider's settings. Ink's signed-out page never signs anyone back in by itself.

**Disabling someone in Ink** (People screen) keeps them out even when the provider lets them through. Deleting their account does not: they would get a new one at their next sign-in.

### Example: Authentik

From Authentik's documentation ([OAuth2 provider](https://docs.goauthentik.io/add-secure-apps/providers/oauth2/), [applications](https://docs.goauthentik.io/add-secure-apps/applications/manage_apps/)). Menu names may differ between Authentik versions.

1. In the admin interface, create an **application** with an **OAuth2/OpenID provider**. Its slug, for example `ink`, becomes part of the issuer.
2. On the provider:
   - **Client type:** confidential. Copy the **client ID** and **client secret**.
   - **Redirect URIs:** `https://ink.example.com/auth/oidc/callback`.
   - **Signing key:** choose a certificate. Without one, Authentik signs tokens with the client secret (HS256), which Ink does not accept.
   - Keep the default **issuer mode**, one issuer per provider.
3. The issuer is `https://authentik.example.com/application/o/ink/`, with the trailing slash. Its discovery document is at `https://authentik.example.com/application/o/ink/.well-known/openid-configuration`.
4. Authentik's default `profile` scope sends the user's group names in the `groups` claim, from the userinfo endpoint (and in the ID token too when the provider's **Include claims in id_token** is on). Ink reads either.
5. Create a group for Ink's users, for example `ink`, and one for its admins, `ink-admins`. On the application's **Policy / Group / User Bindings**, bind the `ink` group so Authentik itself refuses everyone else, and set `INK_OIDC_ACCESS_GROUP=ink` and `INK_OIDC_ADMIN_GROUP=ink-admins` in Ink.
6. Set the application's **Launch URL** to Ink's address, `https://ink.example.com`, so its tile in Authentik's application list opens Ink signed in.
7. Authentik's end-session endpoint ends the session for that application; whether it returns to Ink afterwards is up to Authentik's settings.

## Sessions

- A sign-in lasts 30 days at most (`INK_SESSION_DAYS`), and ends sooner after 14 days without being used. When it ends with Ink open, Ink asks to sign in again over the page. With passwords, text not saved yet stays and is saved once you do; with SSO, signing in leaves the page, so Ink warns when something is not saved.
- The session is a cookie that scripts in the page cannot read (`HttpOnly`), sent only to Ink (`SameSite=Lax`), and only over HTTPS when Ink is reached over HTTPS (`Secure`, with the `__Host-` prefix). Ink keeps only a hash of it.
- **Your account** (the menu under your name) changes your name and password, and **signs out everywhere else**. Changing the password also signs out every other browser.
- Disabling an account signs it out everywhere at once.
- Ink refuses changes that another website tries to make a signed-in browser send (cross-site request forgery), from the browser's `Sec-Fetch-Site` and `Origin` headers.

## Behind a reverse proxy

Ink does not do TLS itself: put it behind a reverse proxy that does (Caddy, Traefik, nginx…).

- Set `INK_PUBLIC_URL` to the address people open, such as `https://ink.example.com`. With `https`, the session cookie is only sent over HTTPS. SSO needs it in any case.
- The proxy must pass the `Host` header through unchanged, and **WebSockets**: each open vault keeps one at `/api/vaults/…/live`, for editing together. Caddy and Traefik pass them on their own; nginx needs `proxy_http_version 1.1;`, `proxy_set_header Upgrade $http_upgrade;` and `proxy_set_header Connection "upgrade";`, and a `proxy_read_timeout` over a minute (Ink pings every 30 seconds). Without them Ink works, but changes made by others only show after a reload and the sidebar says "Connecting…".
- To log and limit sign-in attempts by each person's address rather than the proxy's, set `INK_TRUSTED_PROXIES` to the address Ink sees the proxy's connections come from. Each request in Ink's log carries an `ip`: without the setting, it is the proxy's. With Ink in Docker and the proxy on the same machine, that is usually Docker's gateway, in `172.16.0.0/12`. Ink then believes that proxy's `X-Forwarded-For` and `X-Forwarded-Proto`, and nobody else's.

## Commands on the server

The `ink` command manages accounts and sign-in from the server, with the same settings as the running Ink. In Docker:

```bash
docker compose exec ink /ink user list                 # accounts, how they sign in, last sign-in
docker compose exec ink /ink user add NAME --admin     # asks for the password
docker compose exec ink /ink user password NAME        # sets it, and signs the account out everywhere
docker compose exec ink /ink user admin NAME on        # or off
docker compose exec ink /ink user disable NAME         # or enable
docker compose exec ink /ink auth show                 # how people sign in, and where that is set
docker compose exec ink /ink vault list                # every vault, its owners and members
docker compose exec ink /ink vault owner VAULT NAME    # make someone an owner of a vault again
```

None of them can remove the last admin who can sign in. `ink vault owner` is for a vault whose only owner can no longer sign in: someone disabled, or gone from the SSO provider. Deleting an account does that by itself, handing its vaults to another member.

## When something goes wrong

**The SSO provider is down, or misconfigured, and nobody can sign in.** Switch Ink to passwords and give yourself one:

- If SSO was set on the setup screen: `docker compose exec ink /ink auth local`, then `docker compose restart ink`, then `docker compose exec ink /ink user password NAME`. Accounts created by SSO can then sign in with a password. To go back to SSO, `ink auth reset` brings the setup screen back; restart Ink and use the new setup code from its log.
- If SSO is set in `.env`: change `INK_AUTH=oidc` to `INK_AUTH=local`, run `docker compose up -d`, then `docker compose exec ink /ink user password NAME`.

**Nobody is an admin any more.** `docker compose exec ink /ink user admin NAME on`. With an admin group set, the next SSO sign-in sets it from the group again.

**Ink's log says why a sign-in failed.** Look for `SSO sign-in` or `sign-in failed` in `docker compose logs ink`. The common causes:

| The log says | Fix |
|---|---|
| `the provider calls itself "…", not "…"` | Write `INK_OIDC_ISSUER` exactly as quoted |
| `HS256` | Give the provider's application a signing key (certificate) |
| `can't reach the sign-in provider` | Ink can't reach the issuer's address from where it runs: check DNS and the network from the server, not from your browser |
| `exchange the code` | Wrong client secret, or the redirect URI at the provider differs from `INK_PUBLIC_URL` + `/auth/oidc/callback` |
| `SSO sign-in outside the access group` | The person is not in `INK_OIDC_ACCESS_GROUP`, or the provider does not send groups in the `INK_OIDC_GROUPS_CLAIM` claim |

## What Ink keeps

- Passwords as Argon2id hashes; sessions and password links as SHA-256 hashes of random tokens.
- With SSO, each account's provider and subject, name and email, and the ID token of each session (to end it at the provider on sign-out).
- With SSO set on the setup screen, the client secret in Ink's database, which is as private as the notes in it. Set in `.env`, it stays out of the database.
