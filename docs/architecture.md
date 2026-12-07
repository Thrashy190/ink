# Architecture

Ink is one Go program and a Postgres database. The program serves a JSON API under `/api` and the web app, which is built with Vite and compiled into the binary (`web/embed.go`).

Everything written and planned lives in a **vault**. The web app opens one at a time (`stores/vaults.ts`) and every request for its contents goes under `/api/vaults/:vault/`. Inside it, the app keeps two kinds of data. **Notes and folders** are loaded once and kept in a zustand store (`stores/vault.ts`): links, backlinks, the graph and the outline are computed in the browser, and changes go back to the API as they happen. **Areas, tasks, events and boards** are read per screen with react-query (`stores/planner.ts`), by date range or by board, and changed through functions that update the cached copy first and refetch afterwards.

```
browser ──HTTP──▶ ink (Go + Gin) ──pgx──▶ Postgres
                   ├─ /api/*        JSON API, behind a session
                   ├─ /auth/oidc/*  signing in with an OpenID Connect provider ──▶ the provider
                   └─ /*            web app, embedded in the binary
```

## Code map

| Path | What it does |
|---|---|
| `cmd/ink` | The `ink` command: `serve`, `healthcheck` (used by the Docker image), `version`; `user` and `auth` to manage accounts from the server, and `vault` to give a vault an owner again |
| `internal/server` | Gin routes and handlers, signing in and sessions (`auth.go`), vaults and who may do what in them (`vaults.go`), security headers, and serving the embedded web app |
| `internal/auth` | Password hashing (Argon2id), random tokens, the limit on wrong guesses, and the OpenID Connect client; `authtest` is a fake provider for tests |
| `internal/store` | Postgres: accounts and sessions, vaults and their members, notes and folders, areas, tasks, events, boards; migrations (`migrations/*.sql`, applied on start) and the welcome notes (`seed/`) |
| `internal/markdown` | Reading `[[links]]` and rewriting them when a note is renamed |
| `internal/config` | Settings from the environment ([configuration.md](configuration.md)) |
| `web/src/editor` | The CodeMirror editor: live preview, slash commands, link suggestions, shortcuts |
| `web/src/components` | Sidebar, file tree, search, header, details panel, graph canvas, quick switcher |
| `web/src/views` | Whole screens: Today, the calendar, a board, a note and the graph; setting up and signing in (`Auth.tsx`); the admin's People screen |
| `web/src/stores` | Who is signed in (`session.ts`), their vaults and the open one (`vaults.ts`), its notes and navigation (`vault.ts`, zustand), the planner's data (`planner.ts`, react-query), daily notes (`daily.ts`) |
| `web/src/lib` | API client, autosave, dates (`dates.ts`), what a task means on a day (`tasks.ts`), Markdown helpers, link index, graph data (mentions, hierarchy and both together), shared styles (`ui.ts`) |
| `web/src/styles.css` | Design tokens (colours, fonts) and base rules |

## How signing in works

The web app asks `GET /api/session` first. It answers whether Ink still needs setting up, and who is signed in; the app shows the setup screen, the sign-in screen, or the notes.

- **Sessions** are random tokens in an `HttpOnly`, `SameSite=Lax` cookie (`__Host-` and `Secure` over HTTPS). The `sessions` table keeps only their SHA-256 hash, with an end that moves forward while the session is used, up to `INK_SESSION_DAYS`. Every request under `/api` but the health check and the sign-in endpoints loads the user from the session (`requireUser`).
- **Setup.** Without sign-in settings in the environment, `NewAuth` prints a one-time setup code; `/api/setup` accepts it once to create the first admin or save the SSO provider in `app_meta`. Settings in the environment always win.
- **Passwords** are Argon2id hashes. Wrong guesses are counted per username and per address in memory (`auth.Limiter`).
- **SSO** is the OpenID Connect authorization code flow with PKCE. `/auth/oidc/login` remembers the flow's state, nonce and verifier in memory and ties it to the browser with a short-lived cookie; `/auth/oidc/callback` checks them, verifies the ID token, applies the access and admin groups, and finds or creates the account by the provider's issuer and subject. Opening the web app without a session goes straight to `/auth/oidc/login`.
- **Cross-site requests** that change something are refused by Go's `http.CrossOriginProtection`, which wraps the whole router.

[authentication.md](authentication.md) describes it for the people running Ink.

## How vaults work

A vault has members, each an **owner**, **editor** or **reader**. Its notes and folders are the vault's: every member reads them, owners and editors change them. Areas, tasks, events and boards are one member's own inside the vault: nobody else sees them, whatever their role.

- **Every query stays in a scope.** The `inVault` middleware checks on each request that the signed-in user is a member of the vault in the path (a vault they are not in answers 404, as if it did not exist) and hands the handlers a `store.Scope`: the vault and the user. Every store method that reads or changes a vault's contents takes that scope and puts it in its `WHERE`: `vault_id` for notes and folders, `vault_id` and `owner_id` for the planner, the board's for columns, epics and stories. An id from another vault matches nothing.
- **The database keeps things together.** Composite foreign keys keep a note's folder and a folder's parent in the same vault, and a task's, event's or board's area with the same person in the same vault. Titles are unique within a vault, so `[[links]]` resolve inside it, and renaming rewrites links only there.
- **Roles are checked by route**: `requireRole(editor)` in front of everything that changes notes and folders, `requireRole(owner)` in front of renaming, deleting and choosing members. The planner's routes need only membership. A vault always keeps an owner; deleting an account hands its shared vaults to the member there longest with the highest role, and deletes the vaults it alone was in.
- **Each account starts with a vault** of its own, made in the transaction that creates the account (`startVaults`), with the welcome notes when `INK_SEED` is on. Migrating from Ink 0.3, everything it held went to the first admin's vault.
- **In the browser**, switching vaults saves what was typed, forgets the vault before (notes, cached planner data, the editor's per-note state) and mounts the workspace again for the new one. The layout (open note, folders open, panels) is kept in localStorage for each person and vault.

## How saving works

1. Typing changes the note in the browser at once. `lib/autosave.ts` waits 600 ms after the last key, then sends the text with `PATCH /api/vaults/:vault/notes/:id`, one request per note at a time and in order.
2. A failed save is retried every 4 seconds, and the latest text always wins. The sidebar says whether everything is saved.
3. When the tab is hidden or closed, what is still waiting is sent with `keepalive`, so it arrives even as the page goes away.
4. Creating, renaming, moving and deleting wait for the server's answer instead, because they can fail for reasons the browser cannot see, such as a title that is already taken.

## How renaming works

Links point at titles, so a rename has to change the text of every note that links to the old title. The server does it in one transaction (`UpdateNote` in `internal/store/notes.go`): it renames the note, finds the notes whose text mentions the old title, rewrites their `[[links]]` (keeping `#heading` and `|alias`), and answers with the notes it changed so the browser can update its copy.

## How tasks carry over

A one-off task is planned for a day and stays due until it is done; the day it was done is stored (`done_on`). A repeating task stores its rule (`daily`, `monthly`, `weekly:1,3,5`) and the days it was done (`checks`), so a missed day is simply not checked and never piles up.

`GET /api/vaults/:vault/tasks?from=&to=` answers with what those days need: one-off tasks planned or done in them, the ones still due from before them, and every repeating task that has started. The browser then decides what goes on each day (`onDay` in `lib/tasks.ts`): a task planned for it, one done on it, a repeating task whose rule falls on it, and, only on today, the unfinished tasks from earlier days. Both halves are tested with the same case: five tasks on Monday, two done, three still there on Tuesday.

Days are plain dates (`2026-12-05`) and times are plain wall-clock times (`09:30`), with no time zone, so a task planned for today stays today late at night and an event at nine is at nine wherever you open Ink.

## Decisions

- **Titles are unique in a vault, ignoring case.** A `[[link]]` names a title, so two notes with the same title would make links ambiguous. Links never cross vaults.
- **Personal planning inside shared vaults.** A vault shares writing; a day's tasks, a calendar and a board are each person's own unless they live inside something shared.
- **The browser computes links and the graph.** Keeping every note in memory makes backlinks and the graph instant while typing. Search is the exception: Postgres does it (`tsvector` and `pg_trgm`), so it covers what was saved.
- **One graph engine for every mode.** Mentions, the hierarchy and both together are the same force simulation (`GraphCanvas`), fed by different data (`lib/graph.ts`). Each link says whether it is a mention or a folder holding something, so the combined graph can draw the two apart. A folded folder takes over the links of the notes it hides.
- **Daily notes are ordinary notes**, titled with their date and kept in the `Daily notes` folder, so they can be linked, searched and seen in the graph like any other.
- **Epics belong to a board**, and a story's column and epic must be on its own board; the database enforces it with composite foreign keys. The last column of a board counts as done.
- **The month view counts one-off tasks**, because a daily task would fill every cell; the week view and the day panel list them all.
- **Sessions in Postgres, not signed cookies.** Signing out, disabling someone or changing a password ends sessions at once, everywhere.
- **The OIDC flows in progress live in memory.** A sign-in started before a restart has to start again; Ink runs as one process, so nothing else needs them.
- **One binary serves everything.** The web app is embedded with `go:embed`, so there is no separate web server to configure and the image is a single static binary on a distroless base. Paths that are not files get `index.html`, so the app's own addresses work when reloaded.
