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
  <a href="docs/authentication.md">Signing in</a> ·
  <a href="docs/architecture.md">Architecture</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

> **Status:** early and actively developed. Everyone signs in, with a password or your SSO provider, and keeps their notes in vaults of their own, which they can share.

<p align="center">
  <img src="docs/images/today.png" alt="Ink's Today view: the sidebar with Today, Calendar, Graph, boards, diagrams and the notes tree; the day's tasks grouped by area, two carried over from earlier days and a repeating one done; beside them the day's note, the schedule, the stories due this week and what was done" width="900">
</p>

<table>
  <tr>
    <td><img src="docs/images/note.png" alt="A note in the light theme: a callout, links to a card (WEB-5 with its title), a calendar and a day of an event, checkboxes with days, and a list of the week's work tasks; beside it the notes that link to it and those it links to"></td>
    <td><img src="docs/images/board.png" alt="A story of a board open over it: its key WEB-5, its description in Markdown with checkboxes and links, its type, status, epic, due day and labels, the story it holds up, and the note that links to it"></td>
  </tr>
  <tr>
    <td><img src="docs/images/calendar.png" alt="The calendar's week in the light theme: all-day events, tasks and stories due above the hours, a stand-up routine each weekday and the day's events in their colours, with the day's tasks and schedule beside it"></td>
    <td><img src="docs/images/diagram.png" alt="A diagram of a website's architecture: visitors, a CDN, the web app and Postgres inside a cloud container, joined by labelled arrows"></td>
  </tr>
</table>

## What it does

**Write**

- Notes are plain Markdown, and the Markdown hides itself when the cursor leaves it: headings, bold and italic, links, quotes, callouts (`> [!tip]`), code blocks with syntax highlighting, tables and images.
- Tasks have checkboxes you can click.
- Drop or paste **images and PDFs** into a note, or type `/file`: they show where `![[name]]` is written, images in the page and PDFs as a card that opens them. They are kept on disk, in folders of the tree you choose per vault (one folder for all, the note's own folder, a folder inside it, with rules for some folders), and can be hidden from the tree. Audio and video are planned ([#8](https://github.com/Thrashy190/ink/issues/8), [#9](https://github.com/Thrashy190/ink/issues/9)).
- Type `/` to turn a line into a heading, a list, a to-do, a quote or a callout, or to insert code, a divider, a table, an image, today's date or a link to another note.
- Everything saves by itself as you type, and waits in the page if Ink can't be reached for a moment.

**Organise**

- Nested folders, with drag and drop, renaming in place and a menu on right-click.
- Dragging a note into the text inserts a link to it.

**Connect**

- Link notes with `[[Note]]`, `[[Note#Heading]]` or `[[Note|other text]]`, with suggestions as you type `[[`. Clicking a link to a note that does not exist yet creates it.
- Renaming a note rewrites every link that points to it.
- **A guide inside Ink** (F1, or Guide in your account's menu) says what each part does and how it connects to the rest, with a search over it.
- Beside each note: the notes that link to it, with the sentence around each mention; the notes it links to; its headings; and its neighbours in the graph.
- The graph has three modes, with the same controls in each: zoom, pan, drag, filter, colour by folder, and tune the forces. **Mentions** shows every note and link, with tags and notes that do not exist yet if you want them. **Hierarchy** draws folders (squares) and the notes in them as a tree that moves like the rest of the graph. **Both** puts the two together: mentions are solid lines and folder links are dashed. Click a folder to fold it; in Both, the links of the notes inside then end at the folder.

**Plan**

- **Today** shows the day's tasks grouped by area (work, home, university…), with the day's note, its events and the stories due this week beside them. A day's note shows the same above its text by itself: its tasks, events and stories due, folded away if you'd rather.
- A task you did not finish stays on today's list, marked with the day it was planned for, until you check it. A repeating task (every day, Monday to Friday, chosen weekdays, every few days, every month, until a last day if you want one) shows on each of its days, and a day you miss does not pile up.
- **Routines** plan your days in the calendar, like a calendar app: wake up, gym, stand-up. A routine repeats the same ways, in a date range if you want, coloured by its area, and is either just on the calendar or something you check off each day. Change or delete one day of a routine, or it and the days after it, as in Google Calendar: a Monday off, a Friday in the afternoon, new hours from next week on. The week shows routines (and can hide them); the month leaves them out.
- The **calendar** has a month and a week view: tasks, events with a time or all day, stories by due date, and a note for each day. Click a day to see and add everything on it; double-click it to open its note. Events are filled with their colour: their own, or their area's or calendar's. In the week view, click an hour or drag over hours to add an event there, drag an event to move it, or drag its bottom edge to make it longer or shorter. All-day events can last several days (holidays from the 10th to the 14th): drag over the days in the month or the week's all-day row.
- A vault's owners give folders **templates**, what new notes start with there (a meeting's attendees, decisions and to-dos), choose where **daily notes** go, how they are titled (2026-12-07, 7 December 2026…) and what each starts with, the columns new boards start with, and how the graph looks for everyone: groups that colour notes by folder (`folder:Projects`) or by words of their titles, and its forces.
- **Import** an Obsidian vault, or any folder of Markdown notes, from a zip (the vault's menu): its folders, notes, images and PDFs go into a folder of their own, and a title the vault has already gets " (2)", with the links that name it. **Export** the notes you see as Markdown files in their folders, with their attachments, in a zip.
- Open a folder **as a project** (right-click it): how far along it is, from the stories of its boards and the dated checkboxes of its notes; its boards, calendars and diagrams; what comes up in the next two weeks; what is left to do in its notes; and its notes by when they changed, with those of the folders inside it.
- **Pin** notes, boards, calendars and diagrams to the top of the sidebar (right-click them in the tree): your own pins in each vault. Each section of the sidebar folds away with the caret beside its name.
- **Diagrams** are drawn in Ink, for cloud architectures and anything made of boxes and lines: shapes, containers that carry what is in them (a region, a VPC, a subnet), icons, and lines with arrows and labels that follow the shapes they join. A diagram is a page of the notes tree with its own section in the sidebar; its page shows the whole drawing, and Edit draws on it, with undo, copy and paste, and lining shapes up. Write `![[Diagram name]]` in a note to show only the drawing there, and edit it in place; type `/diagram` to draw a new one right where you are. What is drawn is saved as you go; if someone else saved the same diagram meanwhile, Ink asks which drawing to keep. Line shapes up as you drag them, export a diagram as SVG or PNG, and, as an owner, bring back an earlier drawing. Add your own icons (your cloud provider's set, a product's logo) as PNG, JPEG, GIF, WebP or SVG, and everyone in the vault draws with them. Ink ships none of the providers' icons: their terms are theirs, so you download them and accept those terms yourself.
- **Boards and calendars can be pages** of the notes tree, in a folder beside its notes, for everyone who sees that folder: a team's roadmap, a family's calendar. Your own boards and events stay yours. Write `![[Roadmap]]` in a note (or type `/board`) to show the board's columns there, or a calendar's next two weeks; `[[Roadmap]]` links to it. Give a checkbox in a note a day, `- [ ] Send the report 📅 2026-12-08` (type `/due`), and it shows in Today and the calendar on that day, carried over until done as tasks are; check it there and the note says when (`✅ 2026-12-07`). One that @mentions someone is theirs alone. Type `/tasks` for a list of your tasks in a note, a `tasks` block with a line for each filter (`area: Work`, `day: this week`, `folder: Projects`), checked off right there; in a shared note, each person sees their own. A story on such a board can be given to anyone who sees the board: they are told, find it under Mine on the board, and in Today if they want. The calendar of everything shows your events with those of every calendar page, each tagged with its calendar, and each calendar can be hidden there and in Today.
- Tasks and stories have **checklists**. A repeating task's steps start over each day. Each day keeps what was done in it (tasks closed, steps checked, stories finished), beside Today and on past days in the calendar.
- **Boards** are kanban boards of stories in columns you name and order. Each column counts as to do, in progress or done, so a Waiting or In review column is in progress. Each card is a story, a task or a bug, with the board's labels (frontend, home…) and the cards it waits for, never in a circle. A card opens over the board, centred, or as large as the board if you prefer (the button beside Close keeps your choice); its description, and an epic's, is Markdown that formats itself as a note does, with `[[links]]` and `/` commands. Group cards under an **epic**, whose page says what it is about, how far along it is and lists its stories. Each board has a **key**, as in Jira, and its cards are named after it in the order they are made: WEB-1, WEB-2… (change the key beside the board's name). Link a card from a note with `[[WEB-12]]`, which shows its title, and an event with its title and day, `[[Team sync 2026-12-08]]` (a routine with its title alone): the card and the event list the notes that link to them, and the graph draws them, with the boards, calendars and diagrams notes link to, as diamonds. Changing a key, or an event's title or day, takes the links with it. A card and each day of an event can have **its own note** (a story's notes, a meeting's): Write its notes, on the card or the event, makes it beside the board or calendar, or with your daily notes for your own, and the note says what it is the notes of. Drag cards between columns. If you want, Today lists the stories in progress or due, to check off from there.

**Share**

- Notes live in **vaults**. Each account starts with one of its own; make more for other parts of your life, and switch between them from the top of the sidebar. Its owners give each an icon and a colour, so you tell them apart at a glance. Everything you see belongs to the open vault: its notes and graph, and your Today, calendar and boards in it.
- Share a vault with other people as an **owner** (also chooses who is in it), **editor** or **reader**. They share its notes and folders, and the boards and calendars in them; areas, tasks, events and boards of your own stay yours.
- Or share just part of it: a **folder**, with everything in it now and later, or a single **note**, for someone to read or edit. They see only that, as a guest of the vault, and the folders above it stay hidden.
- A vault's owners see its **activity** (who created, edited, renamed, moved, shared or deleted what) and each note's **history**: earlier versions compared line by line with the text now, any of them restored, and deleted notes brought back.
- **@mention** someone in a note, with suggestions as you type `@`, and they are told: the bell at the top of the sidebar lists mentions, vaults you were added to, things shared with you and stories given to you, in every vault, and opens each.
- **Edit together**, live: everyone with a note open sees the others' changes as they type, with their cursors in their colour and their faces in the header. New notes, renames and moves show up in everyone's tree at once, and your own tasks and boards stay in step across your tabs.

**Sign in**

- Usernames and passwords kept by Ink, or single sign-on with any OpenID Connect provider (Authentik, Keycloak, Authelia, Pocket ID…), restricted to a group, with admins from another.
- Nobody signs themselves up: an admin adds people with a one-time link, or the provider decides who gets in.
- Set up from a first-run screen, unlocked by a code Ink prints in its log, or from `.env`. Accounts can also be managed from the server's command line. See [docs/authentication.md](docs/authentication.md).

**Find**

- Full-text search across titles and text, with the matches highlighted. Clicking a `#tag` searches for it.
- `Ctrl O` jumps to any note by title, or creates it.

**Make it yours**

- Each person chooses, in Settings, a dark or light theme (or the same as their device), an accent colour (aqua, blue, violet, rose, amber or green), how notes read (formatted as you type, or plain Markdown as written; text size, the width of the column, a sans, serif or monospaced font), which sections the sidebar shows above the notes and in what order, the day weeks start on (Monday, Sunday or Saturday), a 24- or 12-hour clock, and what Ink opens on: where they left off, Today, the last note they had open or the calendar. Their choices follow them to any browser.

## How it fits together

```
browser ──▶ ink (Go) ──▶ Postgres
             ├─ /api   JSON API
             └─ /      the web app, built into the binary
```

One container runs Ink. Postgres holds the notes, tasks, events and boards: Ink can start its own, or use one you already run. More in [docs/architecture.md](docs/architecture.md).

## Quick start

You need [Docker](https://docs.docker.com/get-docker/) with Compose v2. Ink's image is published with each release, so two files are enough:

```bash
mkdir ink && cd ink
curl -fsSLO https://raw.githubusercontent.com/Thrashy190/ink/main/docker-compose.yml
curl -fsSL https://raw.githubusercontent.com/Thrashy190/ink/main/.env.example -o .env
docker compose up -d
```

Open <http://localhost:8080>. The first visit asks for the setup code Ink printed in its log (`docker compose logs ink | grep "setup code"`), then how people will sign in: passwords, with your own admin account, or your SSO provider ([docs/authentication.md](docs/authentication.md)). Each new account's vault starts with a few welcome notes that explain the basics. `docker compose down` stops Ink; the notes stay in the `db-data` volume.

To use a Postgres you already run instead of the bundled one, set `DATABASE_URL` in `.env`: see [Using your own Postgres](docs/deployment.md#using-your-own-postgres).

## Configuration

Every setting is in [docs/configuration.md](docs/configuration.md), and goes in `.env`. Change `POSTGRES_PASSWORD` before the first start, and `INK_PORT` if something else already uses port 8080.

## Usage

The keys of the first seven rows are Ink's; each person may choose their own in Settings.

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
docker compose pull
docker compose up -d
```

Ink updates its database by itself when it starts. Make a [backup](docs/deployment.md#backups) first. Each feature and fix is a [release](https://github.com/Thrashy190/ink/releases) with its notes, numbered with [semantic versioning](https://semver.org).

## Troubleshooting

| Symptom | Try |
|---|---|
| `docker compose up` says port 8080 (or 5433) is already allocated | Set `INK_PORT` (or `INK_DB_PORT`) to a free port in `.env` |
| The page says "Ink can't load your notes", or `ink` keeps restarting | Ink cannot reach Postgres. `docker compose logs ink` says why. With the bundled database, check that `.env` keeps `COMPOSE_PROFILES=db` and that `docker compose ps` shows `db` healthy; with your own, check `DATABASE_URL` |
| Running from the source, the page says "The web app is not built" | Build it with `make web`, or use `make run`, which builds everything |

## Development

```bash
make run        # Postgres in Docker, then Ink on http://127.0.0.1:8080
make web-dev    # the web app with hot reload on http://localhost:5173
make check      # everything CI runs
make up         # the image built from this checkout, with its own Postgres, in Docker
```

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE).
