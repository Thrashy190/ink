# CLAUDE.md

Guidance for Claude Code when working in this repository.

The maintainer writes in Spanish: **reply to them in Spanish**, with complete code examples when explaining technical things. Everything in the repository (code, comments, docs, UI text, commit messages) is **English**: the project is open source.

The app is called **Ink**: write that in docs and on screen. `ink` stays for the command, the repository, the Go module, the Docker image and service, and identifiers in code.

## What this is

Ink is a self-hosted app for notes and planning: Markdown notes that format themselves as you type, folders, `[[links]]` with backlinks and a graph (mentions, hierarchy, or both together), plus tasks by area with a Today view, a calendar, and kanban boards with epics. It takes ideas from Obsidian, Notion and Trello without copying any of them. Go (Gin) + Postgres, with a React + TypeScript web app (Vite, Tailwind, CodeMirror) embedded in the binary. See `README.md` for users and `docs/architecture.md` for how it works.

## Commands

```bash
make check          # gofmt, go vet, go test (with Postgres), tsc, vitest, vite build — what CI runs. Run it before finishing.
make vuln           # govulncheck and npm audit (online); CI runs it too and it gates releases
make run            # Postgres in Docker + build everything + serve on http://127.0.0.1:8080
make web-dev        # web app with hot reload on :5173, using the ink from `make run`
make db             # only Postgres, on localhost:5433
make up / down      # the image built from this checkout, with the bundled Postgres, on http://localhost:8080
```

## Rules that are easy to break

- **Commits are the release notes** (Conventional Commits): `fix:` gives a patch release, `feat:` a minor one, `docs:`/`ci:`/`test:`/`refactor:`/`chore:` none. CI releases with semantic-release (`.releaserc.json`): never tag by hand. One change per commit.
- **The web app is embedded** (`web/embed.go`, `//go:embed all:dist`). Editing `web/src/**` changes nothing in `bin/ink` until `make web` (or `make build`) runs again and the server restarts. `web/dist/` is git-ignored except `.gitkeep`, which `go:embed` needs before the first build; the `keepDist` plugin in `web/vite.config.ts` puts it back after each build.
- **Links point at titles**, so titles are unique ignoring case, and a rename rewrites links on the server in one transaction (`UpdateNote`; attachments and pages of the tree do the same, `renamePageLinks`). Never rename a note from the client by editing other notes' text.
- **`folderId: null` in a PATCH means "move to the root"; leaving it out means "do not move"** (`optional[T]` in `internal/server/handlers.go`, tested).
- **The editor keeps one `EditorView`** and caches an `EditorState` per note. Changes that come from the API are applied with the `remoteChange` annotation so they stay out of undo history and do not trigger a save.
- **Unfinished one-off tasks carry over to today; repeating ones never pile up** (`onDay` in `web/src/lib/tasks.ts` and `Tasks` in `internal/store/tasks.go`, both tested with the maintainer's case: five tasks, two done, three still there the next day). Change both sides together.
- **Days are local dates as strings** (`2026-12-05`) and event times local wall-clock times (`09:30`). Never derive a day from `toISOString()`: it is the UTC date.
- **Notes live in zustand (`stores/vault.ts`); areas, tasks, events and boards in react-query (`stores/planner.ts`).** Planner changes go through the functions there, which update every cached list first and refetch after. A dialog that edits something which can leave the list it was opened from (the task dialog) lives at app level (`TaskDialogHost`), or it closes under the user.
- **Autocomplete has a single source** (`inkCompletions`). With two sources in `override`, CodeMirror kept the menu disabled while the inactive one was pending, and `/h2` + Enter inserted a newline instead of a heading.
- **The web app has no formatter.** Its code is laid out by hand, lines up to about 160 columns; Prettier (80 by default) rewrites whole files. Keep to the style around the change.
- **Design:** colours only through the tokens in `web/src/styles.css`, which has a dark theme (`:root`) and a light one (`:root[data-theme="light"]`): a new token goes in both, and an accent (`:root[data-accent=…]`) sets its own brand and accent tokens in both (dark aqua `#05696b` by default for what is active or can be acted on, cool near-black or near-white surfaces, hairlines instead of shadows, no gradients). Text is at least 4.5:1 on every surface, in both themes: `lib/theme.test.ts` reads the tokens and checks it; `--ink-faint` is only for decoration. `public/theme.js` applies the theme kept in the browser before the page draws (`lib/theme.ts` keeps it). Shared classes live in `web/src/lib/ui.ts`. Icons are Phosphor; fonts are Geist, Newsreader (titles and headings up to h3) and Geist Mono. The graph canvas reads its tokens (`--ink-graph-*` and a few others) once per theme (`readColors` in `GraphCanvas.tsx`), never on each frame.
- **Attachments are files on disk, never rows of bytes in Postgres** (`internal/files`, `INK_DATA_DIR`), named by ids, typed by their content (`files.Allowed`). Their handlers check the folder for guests (`attachmentFor`, `folderFor`) like notes'. `![[name]]` is parsed before Markdown's images (`WikiEmbed` in `editor/syntax.ts`): Markdown reads `![` as an image and the embed never parsed.
- **Secrets only in `.env`**, never in code or compose files. Postgres listens on `127.0.0.1` only.
- **Postgres tests share one database across packages running in parallel**, each in its own schema (`openTestStore`, `storetest.Open`). Anything database-wide, like the `pg_trgm` extension, is created in `public` by the helpers first: created inside a test's schema, it vanished with it and broke the other packages' tests on CI's fresh database.
- **Postgres can be the bundled one (`db` profile in `docker-compose.yml`) or the user's own (`DATABASE_URL`).** Postgres 15 is the minimum (`minServerVersion` in `internal/store/migrate.go`): a migration that needs something newer raises it there and in `docs/deployment.md`.
- **Every route but `/api/health`, the sign-in endpoints and `/auth/oidc/*` needs a session** (`requireUser` in `internal/server/router.go`).
- **Everything written and planned is in a vault, and every store query stays in a `store.Scope`.** A new route for a vault's contents goes under `/api/vaults/:vault` (after `inVault`, which answers 404 to non-members) with the right `requireRole`; its store method takes the scope and filters by it: `vault_id` for notes and folders, `vault_id` + `owner_id` (`ownRow`) for areas, tasks, events and boards, `boardRow` for their columns, epics and stories. Never look a row up by id alone. `TestVaultsKeepToThemselves` and `TestVaultRoles` must keep passing.
- **The server is the authority for the text of open notes** (`internal/live`, @codemirror/collab). The web app never saves a note's text with `PATCH`: the editor sends changes over the vault's WebSocket (`editor/sync.ts`), and the hub saves them. Anything on the server that rewrites a note's text runs inside `Hub.Rename` (or goes through `Hub.Replace`), or the hub's copy and the database part ways. The open note's text in `stores/vault.ts` comes from its editor; `mergeNotes` leaves it alone.
- **A change through the REST API is recorded in the vault's activity** (`h.record`), and anything that deletes or replaces notes' text keeps a version first (`keepBeforeDelete`, `KeepVersion`), so owners can bring it back.
- **A change through the REST API tells the others over the live connection** (`toVault` for notes and folders, `notifyPlanner` for a person's own planner, `hub.SetRole`/`Kick`/`CloseVault` for membership). A new route that changes something does the same, or other tabs go stale.
- **Guests reach only what was shared with them.** Every handler for a vault's notes or folders checks the part it touches for a guest (`noteFor`, `folderFor`, `notRoot`, `visible` in `internal/server/shares.go`), and anything that lists them filters through `store.Access`. The hub tells guests only `tree`, never what changed. A new route that reads or writes notes or folders without these leaks the rest of the vault; `TestGuests` covers the ones there are.
- **Notes and folders are the vault's; areas, tasks, events and boards are each member's own** in it, whatever their role. Readers keep their own planner. Personal things become shared only by living inside something shared: a board in the tree (`place = 'tree'`) or a calendar page, with its events.
- **Every route for a board, a calendar, a diagram or something on one goes through `h.page(kind, write)`** (`internal/server/pages.go`). The store's scopes (`pageBoard`, `eventRow`) let any request in the vault reach a page of the tree; `h.page` is what checks the folder for members' roles and guests. A new route without it lets a reader change a page, or a guest reach one not shared with them; `TestPages` covers the ones there are.
- **Sign-in settings come from the environment first, then from what the setup screen saved** (`app_meta`, `Setting*` keys in `internal/server/auth.go`). The setup screen only opens with the code Ink prints at start. `ink auth local|reset` are the way back when SSO breaks; keep them working.
- **SSO is generic OpenID Connect**, never tied to one provider in code. Keep the issuer exactly as given: Authentik's ends in `/`, and trimming it broke every sign-in (`TestOIDCIssuerIsKeptExactly`). Tests use the fake provider in `internal/auth/authtest`, never a real one.
- **Secrets stay hashed**: passwords with Argon2id (`internal/auth`), session and link tokens as SHA-256. Password links carry the token after `#`, so it never reaches a server log. Request logs must never include tokens or bodies.
- **State-changing requests are refused cross-site** by `http.CrossOriginProtection` around the router: never change state on GET.

- **A diagram's drawing is the web app's** (`web/src/diagram/drawing.ts`: shapes, lines, `version: 1`): the server stores it without looking into it, so a change to its shape stays readable by older drawings (`readDrawing` keeps what it can and drops what it can't). Saves carry the version they start from and conflict (409) instead of overwriting; never save a drawing without it. React Flow and the icons load only with the editor (`DiagramCanvas`, a lazy chunk). Icons people add (`diagram_icons`) are files next to attachments' in `INK_DATA_DIR`: the hourly sweep deletes every file there that `FileExists` doesn't know, so anything else kept there must be added to it.

- **Links find a note first**, then an attachment, then a page of the tree (board, calendar, diagram), then a card by its key (`[[WEB-12]]`) and an event by its title and day (`[[Team sync 2026-12-08]]`, a routine by its title alone). The browser resolves the last two from `/linkables` (`stores/linkables.ts`, loaded again whenever the `board`, `boards`, `events` or `calendars` react-query keys are invalidated). A board's new key and an event's new title or day rewrite the links that name them in the same transaction, through `Hub.Rename` (`rewriteKeyLinks`, `rewriteEventLinks`), as renames do.
- **Card numbers are never given twice** on a board (`boards.next_number`, taken by the insert itself, `takeNumber`): a key read anywhere names the same card or none. Keys are unique in a vault, personal boards included.
- **Dated checkboxes are read in two places that must agree**: `internal/markdown/checks.go` (which checks them, `PUT /notes/:id/check`, through `Hub.Edit` when the note is open) and `web/src/lib/noteChecks.ts` (which finds them for Today, the calendar and `tasks` blocks). A change to their format changes both, with a test on each side.
- **A note's tie** (the notes of a story, an epic or an event's day: `notes.story_id`, `epic_id`, `event_id` + `event_day`) is set only when the note is made, after `mayTie` checks the thing is in the vault and reached by the person.
- **Imports are bounded** (`server/transfer.go`): the zip's size, what comes out of it counted as it is read, the notes held in memory, and the number of files. Exports write each name as one path segment (`segment`), so a title with a slash never climbs out of the zip's folder.

## Layout

`cmd/ink` (CLI: `serve`, `user`, `auth`) · `internal/{server,store,auth,markdown,config}` (planner handlers in `server/planner.go`, sign-in in `server/auth.go`) · `web/src/{editor,components,views,stores,lib}` · `web/embed.go` · `docs/`

## Pending

- **Repeat rules live in two places that must agree**: `CleanRepeat` and the `repeat` CHECK constraints on the server, `occurs` in `web/src/lib/recurrence.ts` in the browser. A new rule changes all three, with a test on each side. `occurs` also leaves out a routine's `skips` and spans an event's `lastDay`; the `Events` query takes in what lasts into the range.

Nothing is half-built. Done from the requests of 2026-12-07:

- In the calendar: routines only in the week, a colour for each event filling its card, dragging to make, move and resize events, changing or deleting one day of a routine (or it and the following), all-day events over several days; folding the sidebar's sections.
- **Diagrams**, drawn inside Ink for cloud architectures (draw.io is only the visual reference; nothing is embedded from it or any other service): diagram pages in the tree with their own sidebar section, the editor (shapes, containers, Phosphor icons, lines with routes, arrows and labels, colours, undo and redo, copy and paste, lining up, alignment guides, the minimap), saving with versions and the conflict question, `![[Diagram name]]` in notes (only the drawing, edited in a large dialog) with `/diagram`, export to SVG and PNG, earlier drawings for owners, and icons each member uploads (`custom:<id>` in a drawing). Cloud providers' icon sets have their own terms (read on 2026-12-07: AWS allows its icons in architecture diagrams and says nothing of shipping them in software; Azure only for diagrams, training and documentation; Google Cloud's page could not be read), so Ink ships none: the maintainer chose that people upload the ones they downloaded, accepting the terms themselves.
- **Customization for each person** (kept with the account: `UserSettings` in `internal/store/users.go`, which fills in defaults and refuses unknown values; Settings → Just for you; `stores/me.ts`): theme, accent colour, text size, width and font of notes, formatted or plain Markdown, pins and the order of the sidebar's sections, keyboard shortcuts, first day of the week, 12/24-hour clock, what Ink opens on, stories in Today.
- **Customization for each vault** (chosen by its owners: `VaultSettings` and the Settings view; the icon and colour are columns of `vaults`, set in Members and sharing, with `VaultIcons` in `internal/store/vaults.go` and `lib/vaultIcons.ts` listing the same names): note templates per folder, daily notes' folder, title format and template, new boards' columns, the graph's groups and forces, an icon and a colour for each vault. Not wanted: a setting for where new notes go; they go to the folder selected in the tree, as in a code editor.

Done from the maintainer's requests of 2026-12-07, evening (decisions in the commits and the README):

- Fixes: the calendar's all-day row lined up with the days below; long story titles kept inside their cards; diagram icons drawn edge to edge, taking an uploaded image's proportions, with lines meeting them (and double-click writing on a shape again); the week's title whole; event times on the person's clock; their own settings from their account's menu (Ctrl ,).
- Boards: a key for each board and numbers for its cards (WEB-12); a card opens over the board or as large as it; descriptions of cards and epics in Markdown that formats itself.
- Integration: `[[links]]` to cards and events with backlinks and diamonds in the graph; `tasks` blocks in notes; dated checkboxes in Today and the calendar; notes tied to a card or an event's day; the daily note showing its day; a folder as a project; Obsidian import and Markdown export.
- Then: the guide inside Ink (F1, `web/src/guide/pages.ts`: a new feature adds or changes its page); new README screenshots (taken from a demo vault in a throwaway database, `ink_shots`).

**Still to do, in this order:**

- **API tokens for each person, for scripts** (stored hashed, like session tokens). The maintainer asked what they are (explained on 2026-12-07); ask which they want before building: read only, read and write, or chosen for each token (with an optional expiry).
- **A full security review of the whole app.** The surface added on 2026-12-07 was reviewed (imports and exports were hardened); the rest of the app still wants a full pass.

**Rough edges seen, not fixed yet**

- Date fields (an event's day, a story's due day) are the browser's own and follow its language (07/12/2026 in Spanish), as time fields did before `TimeField`.

Later, as issues: email notifications (#6), a read-only Telegram bot (#7), audio (#8) and video (#9) attachments.
