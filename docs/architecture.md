# Architecture

Ink is one Go program and a Postgres database. The program serves a JSON API under `/api` and the web app, which is built with Vite and compiled into the binary (`web/embed.go`).

The web app keeps two kinds of data. **Notes and folders** are loaded once and kept in a zustand store (`stores/vault.ts`): links, backlinks, the graph and the outline are computed in the browser, and changes go back to the API as they happen. **Areas, tasks, events and boards** are read per screen with react-query (`stores/planner.ts`), by date range or by board, and changed through functions that update the cached copy first and refetch afterwards.

```
browser ──HTTP──▶ ink (Go + Gin) ──pgx──▶ Postgres
                   ├─ /api/*   JSON API
                   └─ /*       web app, embedded in the binary
```

## Code map

| Path | What it does |
|---|---|
| `cmd/ink` | The `ink` command: `serve`, `healthcheck` (used by the Docker image) and `version` |
| `internal/server` | Gin routes and handlers, security headers, and serving the embedded web app |
| `internal/store` | Postgres: notes and folders, areas, tasks, events, boards; migrations (`migrations/*.sql`, applied on start) and the welcome notes (`seed/`) |
| `internal/markdown` | Reading `[[links]]` and rewriting them when a note is renamed |
| `internal/config` | Settings from the environment ([configuration.md](configuration.md)) |
| `web/src/editor` | The CodeMirror editor: live preview, slash commands, link suggestions, shortcuts |
| `web/src/components` | Sidebar, file tree, search, header, details panel, graph canvas, quick switcher |
| `web/src/views` | Whole screens: Today, the calendar, a board, a note and the graph |
| `web/src/stores` | Notes and navigation (`vault.ts`, zustand), the planner's data (`planner.ts`, react-query), daily notes (`daily.ts`) |
| `web/src/lib` | API client, autosave, dates (`dates.ts`), what a task means on a day (`tasks.ts`), Markdown helpers, link index, graph data (mentions, hierarchy and both together), shared styles (`ui.ts`) |
| `web/src/styles.css` | Design tokens (colours, fonts) and base rules |

## How saving works

1. Typing changes the note in the browser at once. `lib/autosave.ts` waits 600 ms after the last key, then sends the text with `PATCH /api/notes/:id`, one request per note at a time and in order.
2. A failed save is retried every 4 seconds, and the latest text always wins. The sidebar says whether everything is saved.
3. When the tab is hidden or closed, what is still waiting is sent with `keepalive`, so it arrives even as the page goes away.
4. Creating, renaming, moving and deleting wait for the server's answer instead, because they can fail for reasons the browser cannot see, such as a title that is already taken.

## How renaming works

Links point at titles, so a rename has to change the text of every note that links to the old title. The server does it in one transaction (`UpdateNote` in `internal/store/notes.go`): it renames the note, finds the notes whose text mentions the old title, rewrites their `[[links]]` (keeping `#heading` and `|alias`), and answers with the notes it changed so the browser can update its copy.

## How tasks carry over

A one-off task is planned for a day and stays due until it is done; the day it was done is stored (`done_on`). A repeating task stores its rule (`daily`, `monthly`, `weekly:1,3,5`) and the days it was done (`checks`), so a missed day is simply not checked and never piles up.

`GET /api/tasks?from=&to=` answers with what those days need: one-off tasks planned or done in them, the ones still due from before them, and every repeating task that has started. The browser then decides what goes on each day (`onDay` in `lib/tasks.ts`): a task planned for it, one done on it, a repeating task whose rule falls on it, and, only on today, the unfinished tasks from earlier days. Both halves are tested with the same case: five tasks on Monday, two done, three still there on Tuesday.

Days are plain dates (`2026-12-05`) and times are plain wall-clock times (`09:30`), with no time zone, so a task planned for today stays today late at night and an event at nine is at nine wherever you open Ink.

## Decisions

- **Titles are unique, ignoring case.** A `[[link]]` names a title, so two notes with the same title would make links ambiguous.
- **The browser computes links and the graph.** Keeping every note in memory makes backlinks and the graph instant while typing. Search is the exception: Postgres does it (`tsvector` and `pg_trgm`), so it covers what was saved.
- **One graph engine for every mode.** Mentions, the hierarchy and both together are the same force simulation (`GraphCanvas`), fed by different data (`lib/graph.ts`). Each link says whether it is a mention or a folder holding something, so the combined graph can draw the two apart. A folded folder takes over the links of the notes it hides.
- **Daily notes are ordinary notes**, titled with their date and kept in the `Daily notes` folder, so they can be linked, searched and seen in the graph like any other.
- **Epics belong to a board**, and a story's column and epic must be on its own board; the database enforces it with composite foreign keys. The last column of a board counts as done.
- **The month view counts one-off tasks**, because a daily task would fill every cell; the week view and the day panel list them all.
- **One binary serves everything.** The web app is embedded with `go:embed`, so there is no separate web server to configure and the image is a single static binary on a distroless base. Paths that are not files get `index.html`, so the app's own addresses work when reloaded.
