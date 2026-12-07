# Architecture

Ink is one Go program and a Postgres database. The program serves a JSON API under `/api` and the web app, which is built with Vite and compiled into the binary (`web/embed.go`).

Everything written and planned lives in a **vault**. The web app opens one at a time (`stores/vaults.ts`) and every request for its contents goes under `/api/vaults/:vault/`, beside a WebSocket that keeps it live (`/api/vaults/:vault/live`). Inside it, the app keeps two kinds of data. **Notes and folders** are loaded once and kept in a zustand store (`stores/vault.ts`): links, backlinks, the graph and the outline are computed in the browser, and changes go back to the API as they happen. **Areas, tasks, events and boards** are read per screen with react-query (`stores/planner.ts`), by date range or by board, and changed through functions that update the cached copy first and refetch afterwards.

```
browser ──HTTP──▶ ink (Go + Gin) ──pgx──▶ Postgres
        ◀──WS──▶   ├─ /api/vaults/:vault/live   the open vault, live (internal/live)
                   ├─ /api/*        JSON API, behind a session
                   ├─ /auth/oidc/*  signing in with an OpenID Connect provider ──▶ the provider
                   └─ /*            web app, embedded in the binary
```

## Code map

| Path | What it does |
|---|---|
| `cmd/ink` | The `ink` command: `serve`, `healthcheck` (used by the Docker image), `version`; `user` and `auth` to manage accounts from the server, and `vault` to give a vault an owner again |
| `internal/server` | Gin routes and handlers, signing in and sessions (`auth.go`), vaults and who may do what in them (`vaults.go`), security headers, and serving the embedded web app |
| `internal/live` | The hub every open vault is connected to: the text of the notes being edited, who is where, and messages about what changed |
| `internal/auth` | Password hashing (Argon2id), random tokens, the limit on wrong guesses, and the OpenID Connect client; `authtest` is a fake provider for tests |
| `internal/store` | Postgres: accounts and sessions, vaults and their members, notes and folders, areas, tasks, events, boards; migrations (`migrations/*.sql`, applied on start) and the welcome notes (`seed/`) |
| `internal/markdown` | Reading `[[links]]` and rewriting them when a note is renamed |
| `internal/config` | Settings from the environment ([configuration.md](configuration.md)) |
| `web/src/editor` | The CodeMirror editor: live preview, slash commands, link suggestions, shortcuts; keeping the open note in step with the server (`sync.ts`) and other people's cursors (`cursors.ts`) |
| `web/src/components` | Sidebar, file tree, search, header, details panel, graph canvas, quick switcher |
| `web/src/views` | Whole screens: Today, the calendar, a board, a note and the graph; setting up and signing in (`Auth.tsx`); the admin's People screen |
| `web/src/stores` | Who is signed in (`session.ts`), their vaults and the open one (`vaults.ts`), its notes and navigation (`vault.ts`, zustand), the planner's data (`planner.ts`, react-query), daily notes (`daily.ts`), who else is in the vault (`presence.ts`), and what the live connection says changed (`liveEvents.ts`) |
| `web/src/lib` | API client, the live connection (`live.ts`), dates (`dates.ts`), what a task means on a day (`tasks.ts`), Markdown helpers, link index, graph data (mentions, hierarchy and both together), shared styles (`ui.ts`) |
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

A vault has members, each an **owner**, **editor** or **reader**. Its notes and folders are the vault's: every member reads them, owners and editors change them. Areas, tasks, events and boards are one member's own inside the vault: nobody else sees them, whatever their role. Boards and calendars can also be **pages** of the tree, in a folder: those are the vault's, like the folder's notes.

- **Every query stays in a scope.** The `inVault` middleware checks on each request that the signed-in user is a member of the vault in the path (a vault they are not in answers 404, as if it did not exist) and hands the handlers a `store.Scope`: the vault and the user. Every store method that reads or changes a vault's contents takes that scope and puts it in its `WHERE`: `vault_id` for notes and folders, `vault_id` and `owner_id` for the planner, the board's for columns, epics and stories. An id from another vault matches nothing.
- **The database keeps things together.** Composite foreign keys keep a note's folder and a folder's parent in the same vault, and a task's, event's or board's area with the same person in the same vault. Titles are unique within a vault, so `[[links]]` resolve inside it, and renaming rewrites links only there.
- **Guests** are people who are not members but have a folder (with everything in it, now and later) or a note shared with them (`shares`). `inVault` gives them the role `guest` and works out what they reach (`store.Access`: the shared folders and all below them, and the notes shared on their own, each with its role). The tree they get holds only that, with what was shared at their root (the folders above stay hidden); search keeps only their hits; every handler for a note or folder checks the part it touches (`shares.go`): a note not shared with them is a 404, one shared to read a 403, and what was shared itself cannot be moved, renamed or deleted by them. A rename by a guest still rewrites links everywhere, but tells them only of the notes they see. Over the live connection a guest is told only that their tree may have changed (`tree`), never what changed, and sees only the people in the note they have open; opening a note checks their access again. Sharing or unsharing with someone closes their connection to the vault, which reconnects with what they now reach.
- **Pages are checked by the page they belong to.** A board is someone's own (`place = 'personal'`) or a page of the tree (`'tree'`, in `folder_id`); a calendar is always a page, and an event with no `calendar_id` is its owner's own. The store's scopes let a request at any page of the vault (`pageBoard`, `eventRow`), so every route for a board, a calendar or something on one goes through `h.page(kind, write)` (`server/pages.go`): it finds the page with `PageOf` and lets through whoever reaches its folder to read it and whoever may edit that folder to change it, members and guests alike. Someone's own board or event stays found only by its owner. Only who made a board or an event can take it out of the tree into their own planner. A note shows a page where `![[its name]]` is written (`editor/embeds.ts` mounts `PageEmbed.tsx` inside the editor), and renaming a page rewrites the links and embeds that name it through `Hub.Rename`, as a note's rename does, unless a note, an attachment or another page answers to the old name too. A story on a board of the tree can be given to whoever reaches the board (`BoardPeople`, `reachesBoard`: the vault's members, and those it was shared with through its folder or one above); the board's page lists them, so a guest working on a shared board sees the names of the vault's members, as they would see their cursors in a shared note. Today lists the stories of one's own boards and those given to one on boards of the tree. Deleting a folder moves its pages to the root, since they have no history to bring them back from. A change to a page tells everyone with the vault open (members get the react-query keys; guests, as always, only `tree`).
- **Roles are checked by route**: `requireRole(editor)` in front of everything that changes notes and folders, `requireRole(owner)` in front of renaming, deleting and choosing members. The planner's routes need only membership. A vault always keeps an owner; deleting an account hands its shared vaults to the member there longest with the highest role, and deletes the vaults it alone was in.
- **Each account starts with a vault** of its own, made in the transaction that creates the account (`startVaults`), with the welcome notes when `INK_SEED` is on. Migrating from Ink 0.3, everything it held went to the first admin's vault.
- **In the browser**, switching vaults saves what was typed, forgets the vault before (notes, cached planner data, the editor's per-note state) and mounts the workspace again for the new one. The layout (open note, folders open, panels) is kept in localStorage for each person and vault.

## How editing together works

Each tab with a vault open keeps a WebSocket to it (`lib/live.ts`), which reconnects by itself. Ink's server is the authority for every note someone has open, with the protocol of [@codemirror/collab](https://codemirror.net/examples/collab/):

1. Opening a note asks the hub for it (`open`). The hub reads it from Postgres the first time and answers with its text, a version, and an **epoch** that names this copy in memory.
2. What is typed is sent at once as changes (`push`, CodeMirror's `ChangeSet` in JSON), with the version they start from. The hub takes them only if that is its latest version, applies them to its copy (counting positions in UTF-16 units, as JavaScript does), and sends them to everyone with the note open, the sender too: that is how the sender knows they were taken.
3. If someone else's changes came first, the hub says no; the browser receives theirs, moves its own over them (`receiveUpdates`) and sends again. Nobody's typing is lost and everyone ends with the same text.
4. The hub saves a note to Postgres 1.5 s after its last change, and everything unsaved when Ink stops. It remembers the last thousand changes of each note, so a browser that reconnects gets only what it missed (`open` with the version and epoch it has); otherwise it gets the whole text again. Text typed while disconnected stays in the editor and is sent on reconnecting. If the server's copy changed in a way it cannot be merged with (Ink restarted while two people kept typing offline), the browser keeps its text as a copy of the note and says so.
5. A rename holds every note of the vault still (`Hub.Rename`): it saves what is in memory, rewrites the links in Postgres, then gives the rewritten text to the open editors as changes from the server. `PATCH` with `content` goes through the hub too when the note is open.
6. Readers get the changes and cannot send any: the hub checks the role of each connection, and an owner changing someone's role reaches their open tabs at once.

The same connection carries **presence** (who has which note open, and their cursor and selection, drawn in each person's colour) and **what changed**: notes and folders created, renamed, moved or deleted by someone else; a person's own areas, tasks, events and boards changed in another of their tabs (the server names the react-query keys to load again); vaults renamed or shared; a role changed. A request that changes something carries its tab's connection (`X-Ink-Conn`), so that tab is not told about its own change. Taking someone out of a vault, disabling their account or ending their session closes their connection; the server also checks the session every minute.

**Attachments** are images (PNG, JPEG, GIF, WebP) and PDFs, never kept in Postgres: `internal/files` writes each to `INK_DATA_DIR/attachments/<vault>/<id>`, names it only by ids Ink made (so no request reaches a path of its choosing), checks its type from its first bytes (never its name or what the browser says; SVG is refused, as it can carry scripts) and its size (`INK_UPLOAD_MAX_MB`). Postgres keeps what it is and where it sits in the tree (`attachments`); names are unique in a vault, as `![[name]]` finds them by name, and renaming one rewrites the embeds that name it, like a note's rename. A file is served only to whoever may read its folder, with the type found at upload, `nosniff`, and a policy that lets an image opened on its own run nothing. Files whose attachment went with its folder or vault are swept from disk every hour. The web app works out where a new attachment goes from the vault's settings (`lib/attachments.ts`), makes the folders on the way, then uploads into the last.

**History**, for a vault's owners: the handlers record what happens (`activity`: notes and folders created, renamed, moved, edited, deleted or restored; members and shares), with a person's edits to one note counted once every half hour. Earlier text of notes is kept in `note_versions` when there is reason to (`store.KeepVersion`): the text before an edit when the note's last version is over ten minutes old, before an edit that takes away most of a long note, and always before a note is deleted (with the notes in a deleted folder) or another version restored. Versions outlive their note, so `POST …/notes/:id/undelete` brings a deleted one back, in its folder if that still exists. Both are forgotten after `INK_HISTORY_DAYS` (90), except each note's last version.

**Notifications** are stored per person (`notifications`, the latest 200 each) and sent to their open tabs over the same connection, whatever vault those have open. Being added to a vault, given another role, having something shared with you or being given a story notifies you at once. An **@mention** is found when a note's text is saved (`live.Hub.OnSave`, and the REST API): the names it mentions that its text before did not are checked again 20 seconds later, so that "@di" typed on the way to "@diego" tells nobody, and then each person still mentioned who can read the note (a member, or a guest it is shared with) is told. Mentions in code are ignored, as `[[links]]` are (`markdown.MaskCode`).

Creating, renaming, moving and deleting go through the REST API and wait for its answer, because they can fail for reasons the browser cannot see, such as a title that is already taken.

## How renaming works

Links point at titles, so a rename has to change the text of every note that links to the old title. The server does it in one transaction (`UpdateNote` in `internal/store/notes.go`): it renames the note, finds the notes whose text mentions the old title, rewrites their `[[links]]` (keeping `#heading` and `|alias`), and answers with the notes it changed so the browser can update its copy.

## How tasks carry over

A one-off task is planned for a day and stays due until it is done; the day it was done is stored (`done_on`). A repeating task stores its rule (`daily`, `monthly`, `weekly:1,3,5`) and the days it was done (`checks`), so a missed day is simply not checked and never piles up.

`GET /api/vaults/:vault/tasks?from=&to=` answers with what those days need: one-off tasks planned or done in them, the ones still due from before them, and every repeating task that has started. The browser then decides what goes on each day (`onDay` in `lib/tasks.ts`): a task planned for it, one done on it, a repeating task whose rule falls on it, and, only on today, the unfinished tasks from earlier days. Both halves are tested with the same case: five tasks on Monday, two done, three still there on Tuesday.

**Repeat rules** are shared by tasks and routines (events that repeat): `""`, `daily`, `every:N`, `weekly:1,3,5` and `monthly`, from the first day and until `until` when set. The server returns what may happen in a range (`day <= to AND (until IS NULL OR until >= from)`), and the browser works out each day (`occurs` in `lib/recurrence.ts`). A checkable event keeps the days it was checked off (`checks`), as a repeating task does. One day of a routine deleted alone goes in its `skips`; changed alone, it becomes an event of its own that names the routine and the day it replaces (`series_id`, `series_day`), and the routine skips that day; "this day and the following" ends the routine the day before (`until`) and starts a new one from it (`ChangeRoutine` and `DeleteRoutineDays` in `store/routines.go`). Days changed alone go with their routine when it is deleted. An all-day event that does not repeat may last until `last_day`; the range query takes it in when any of its days falls in the range.

A task's or story's **checklist** (`checklist_items`) keeps the days each step was checked, as a repeating task does: a step of a repeating task is done on the days it was checked, any other once checked. A board's columns each have a category (to do, in progress, done); a story that reaches a done column records that day (`done_on`), sent by the browser as the person's own. `GET /api/vaults/:vault/log?day=` puts together what was done on a day from those dates: tasks closed or checked, steps checked, stories finished.

Days are plain dates (`2026-12-05`) and times are plain wall-clock times (`09:30`), with no time zone, so a task planned for today stays today late at night and an event at nine is at nine wherever you open Ink.

## Decisions

- **Titles are unique in a vault, ignoring case.** A `[[link]]` names a title, so two notes with the same title would make links ambiguous. Links never cross vaults.
- **Personal planning inside shared vaults.** A vault shares writing; a day's tasks, a calendar and a board are each person's own unless they live inside something shared: a board or calendar put in the tree is shared with its folder.
- **Areas stay personal.** A page of the tree has no area, and an event on a calendar page takes the calendar's colour: one person's areas mean nothing to the others.
- **The browser computes links and the graph.** Keeping every note in memory makes backlinks and the graph instant while typing. Search is the exception: Postgres does it (`tsvector` and `pg_trgm`), so it covers what was saved.
- **One graph engine for every mode.** Mentions, the hierarchy and both together are the same force simulation (`GraphCanvas`), fed by different data (`lib/graph.ts`). Each link says whether it is a mention or a folder holding something, so the combined graph can draw the two apart. A folded folder takes over the links of the notes it hides.
- **Daily notes are ordinary notes**, titled with their date and kept in the `Daily notes` folder, so they can be linked, searched and seen in the graph like any other.
- **Epics, labels and waits belong to a board**: a story's column, epic, labels and the stories it waits for must be on its own board; the database enforces it with composite foreign keys, and `UpdateStory` refuses a wait that would come back round to the story. Each column counts as to do, in progress or done.
- **Personal settings live with the account** (`users.settings`: stories in Today, the theme, the first day of the week, the clock, what Ink opens on; `UserSettings` fills in what an older Ink did not save and refuses values the web app could not show), so they follow the person to any browser; what only concerns one browser (panels, the tree, the graph) stays in its localStorage.
- **The month view counts one-off tasks**, because a daily task would fill every cell; the week view and the day panel list them all.
- **Sessions in Postgres, not signed cookies.** Signing out, disabling someone or changing a password ends sessions at once, everywhere.
- **The OIDC flows in progress live in memory.** A sign-in started before a restart has to start again; Ink runs as one process, so nothing else needs them.
- **The open notes live in memory too**, in the hub, because Ink runs as one process. Running two copies of Ink against one database would give each its own idea of a note's latest version.
- **A WebSocket, not server-sent events.** Browsers allow six HTTP/1.1 connections to a server; a WebSocket does not count against them, so many tabs work even without HTTP/2. It carries both directions, so typing does not wait for a request each time. Being a GET, it is not covered by the cross-site protection: the upgrade checks that the `Origin` is Ink's own.
- **One binary serves everything.** The web app is embedded with `go:embed`, so there is no separate web server to configure and the image is a single static binary on a distroless base. Paths that are not files get `index.html`, so the app's own addresses work when reloaded.
