<p align="center">
  <img src="web/public/favicon.svg" alt="Ink logo" width="96" height="96">
</p>

<h1 align="center">Ink</h1>

<p align="center">
  <strong>Notes, tasks and plans in one place.</strong><br>
  Write notes that format themselves as you type, link them together, plan your day by area of responsibility, keep a calendar and run kanban boards, on a server you control.
</p>

<p align="center">
  <a href="https://github.com/Thrashy190/ink/releases"><img alt="Latest release" src="https://img.shields.io/github/v/release/Thrashy190/ink?sort=semver&label=release&color=05696b"></a>
  <a href="https://github.com/Thrashy190/ink/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/Thrashy190/ink/ci.yml?branch=main&label=CI"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/github/license/Thrashy190/ink"></a>
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="docs/configuration.md">Configuration</a> ·
  <a href="docs/deployment.md">Deployment</a> ·
  <a href="docs/architecture.md">Architecture</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

> **Status:** early and actively developed. There are no accounts yet: run it for yourself, not on the open internet ([why](docs/deployment.md#who-can-reach-it)).

<p align="center">
  <img src="docs/images/today.png" alt="Ink's Today view: the sidebar with Today, Calendar, Graph, boards and the folder tree; the day's tasks grouped by area, with three carried over from yesterday; beside them the day's note, the schedule and the stories due this week" width="900">
</p>

## What it does

**Write**

- Notes are plain Markdown, and the Markdown hides itself when the cursor leaves it: headings, bold and italic, links, quotes, callouts (`> [!tip]`), code blocks with syntax highlighting, tables and images.
- Tasks have checkboxes you can click.
- Type `/` to turn a line into a heading, a list, a to-do, a quote or a callout, or to insert code, a divider, a table, an image, today's date or a link to another note.
- Everything saves by itself a moment after you stop typing.

**Organise**

- Nested folders, with drag and drop, renaming in place and a menu on right-click.
- Dragging a note into the text inserts a link to it.

**Connect**

- Link notes with `[[Note]]`, `[[Note#Heading]]` or `[[Note|other text]]`, with suggestions as you type `[[`. Clicking a link to a note that does not exist yet creates it.
- Renaming a note rewrites every link that points to it.
- Beside each note: the notes that link to it, with the sentence around each mention; the notes it links to; its headings; and its neighbours in the graph.
- The graph has three modes, with the same controls in each: zoom, pan, drag, filter, colour by folder, and tune the forces. **Mentions** shows every note and link, with tags and notes that do not exist yet if you want them. **Hierarchy** draws folders (squares) and the notes in them as a tree that moves like the rest of the graph. **Both** puts the two together: mentions are solid lines and folder links are dashed. Click a folder to fold it; in Both, the links of the notes inside then end at the folder.

**Plan**

- **Today** shows the day's tasks grouped by area (work, home, university…), with the day's note, its events and the stories due this week beside them.
- A task you did not finish stays on today's list, marked with the day it was planned for, until you check it. A repeating task (every day, every weekday, every week, every month) shows on each of its days, and a day you miss does not pile up.
- The **calendar** has a month and a week view: tasks, events with a time or all day, stories by due date, and a note for each day. Click a day to see and add everything on it; double-click it to open its note. In the week view, click an hour to add an event there.
- **Boards** are kanban boards of stories in columns you name and order. Group stories under an **epic**, see each epic's progress, and show one epic at a time. Drag stories between columns; the last column counts as done.

**Find**

- Full-text search across titles and text, with the matches highlighted. Clicking a `#tag` searches for it.
- `Ctrl O` jumps to any note by title, or creates it.

## How it fits together

```
browser ──▶ ink (Go) ──▶ Postgres
             ├─ /api   JSON API
             └─ /      the web app, built into the binary
```

One container runs Ink, another runs Postgres, which holds the notes, tasks, events and boards. More in [docs/architecture.md](docs/architecture.md).

## Quick start

You need [Docker](https://docs.docker.com/get-docker/) with Compose v2, and git.

```bash
git clone https://github.com/Thrashy190/ink.git
cd ink
docker compose up -d --build
```

Open <http://localhost:8080>. The first start builds the image, creates the database and adds a few welcome notes that explain the basics. `docker compose down` stops Ink; the notes stay in the `db-data` volume.

## Configuration

Every setting is in [docs/configuration.md](docs/configuration.md). The one you may want first is `INK_PORT`, if something else already uses port 8080: copy `.env.example` to `.env` and change it there.

## Usage

| Keys | What they do |
|---|---|
| `Alt N` | New note |
| `Alt 1` / `Alt 2` | Today / Calendar |
| `Ctrl O` | Quick open: find a note by title, or create it |
| `Ctrl Shift F` | Search |
| `Ctrl G` | Graph |
| `Ctrl \` | Show or hide the sidebar |
| `Alt ←` / `Alt →` | Back and forward |
| `Ctrl B`, `Ctrl I`, `Ctrl E`, `Ctrl Shift X` | Bold, italic, inline code, strikethrough |
| `Ctrl K` | Link |
| `Ctrl Enter` | Check or uncheck a task |
| `Ctrl F` | Find in the note |

On a Mac, `⌘` takes the place of `Ctrl` and `⌥` of `Alt`.

## Updating

```bash
git pull
docker compose up -d --build
```

Ink updates its database by itself when it starts. Make a [backup](docs/deployment.md#backups) first. Each feature and fix is a [release](https://github.com/Thrashy190/ink/releases) with its notes, numbered with [semantic versioning](https://semver.org).

## Troubleshooting

| Symptom | Try |
|---|---|
| `docker compose up` says port 8080 (or 5433) is already allocated | Set `INK_PORT` (or `INK_DB_PORT`) to a free port in `.env` |
| The page says "Ink can't load your notes" | Ink cannot reach Postgres. `docker compose ps` shows whether `db` is healthy, and `docker compose logs ink` says why |
| Running from the source, the page says "The web app is not built" | Build it with `make web`, or use `make run`, which builds everything |

## Development

```bash
make run        # Postgres in Docker, then Ink on http://127.0.0.1:8080
make web-dev    # the web app with hot reload on http://localhost:5173
make check      # everything CI runs
```

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE).
