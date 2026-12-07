// The guide inside Ink: what each part does and how it connects to the rest. Each page is Markdown, drawn as notes are
// (read only); [text](guide:<id>) opens another page.

export interface GuidePage {
  id: string;
  title: string;
  /** One line, under its title in the list. */
  summary: string;
  body: string;
}

export const GUIDE: GuidePage[] = [
  {
    id: "start",
    title: "Getting started",
    summary: "Vaults, the sidebar and finding your way",
    body: `Ink keeps notes and plans together. Everything lives in a **vault**: its notes and folders, and your Today, calendar and boards in it. Switch vaults, make one or change the open one from the menu at the top of the sidebar.

## The sidebar

- **Today**, **Calendar** and **Graph** at the top, then your pinned things, boards, calendars and diagrams, and the notes tree. Fold a section with the caret beside its name; choose which show, and in what order, in [your settings](guide:settings).
- Right-click anything in the tree for what you can do with it: new notes, folders and pages there, rename, move, share, pin, or open a folder [as a project](guide:projects).
- New notes go into the folder chosen in the tree, as in a code editor.

## Finding things

- **Quick open** (Ctrl O) finds a note, a board, a calendar or a diagram by name.
- **Search** (Ctrl Shift F) looks inside every note.
- **Back** and **Forward** (Alt ← and Alt →) go through what you opened.

## Connects to

Everything: start with [notes](guide:notes) and [Today](guide:today).`,
  },
  {
    id: "notes",
    title: "Notes",
    summary: "Markdown that formats itself as you type",
    body: `A note is Markdown that formats itself as you type: headings, lists, checkboxes, quotes, callouts, tables, code. The Markdown shows again where the cursor is. Prefer it plain? Choose *Notes show: plain Markdown* in [your settings](guide:settings).

## Writing

- Type **/** for commands: headings, lists, to-dos, callouts, code, tables, dividers, a [diagram](guide:diagrams), a file, today's date, a [due date](guide:today) or a [list of tasks](guide:today).
- Ctrl B, Ctrl I and the usual keys format the selection; paste a link over selected text to make it a link.
- Drop or paste an image or a PDF to attach it. It shows where it is written as \`![[name]]\`, and lives in the tree as a file.
- **@name** mentions someone in the vault: they are told.

## Templates and daily notes

A vault's owners give folders **templates**, what new notes start with there. Each day has its own **daily note**, opened from Today or the calendar; it shows above its text what the day holds: your tasks, events and stories due.

## Together, and over time

Everyone with a note open sees the others' changes as they type, with their cursors. Owners keep every note's **history** (the clock at the top right) and can bring back an earlier version, or a note deleted.

## Connects to

[Links and the graph](guide:links), [Today](guide:today) (dated checkboxes and lists of tasks), [boards](guide:boards) and [calendars](guide:calendar) shown inside notes.`,
  },
  {
    id: "links",
    title: "Links and the graph",
    summary: "[[Links]], backlinks, embeds and the graph",
    body: `Write \`[[\` to link anything by its name; the menu finds it as you type.

| Link | Goes to |
| --- | --- |
| \`[[Plan]]\` | The note titled Plan (made when you follow it, if there is none) |
| \`![[photo.png]]\` | An attachment, shown in the note |
| \`[[Roadmap]]\`, \`![[Roadmap]]\` | A board, calendar or diagram of the tree; with ! it shows in the note |
| \`[[WEB-12]]\` | A card of a board by its key, shown with its title |
| \`[[Team sync 2026-12-08]]\` | An event on a day; a routine by its title alone |

A link finds a note first, then an attachment or a page of the tree, then a card or an event. Titles are unique in a vault, so renaming a note, a page, a board's key or an event rewrites the links that name it, everywhere.

## Backlinks

Beside each note: the notes that link to it, with the sentence around each mention, and what it links to. Cards and events list the notes that link to them too.

## The graph

**Mentions** shows notes and their links (with tags, attachments and notes that don't exist yet, if you want them); **Hierarchy** draws folders and what is in them; **Both** puts the two together, folder links dashed. Pages, cards and events notes link to are diamonds. Owners keep the vault's forces and **groups**, which colour notes by folder (\`folder:Projects\`) or by words of their titles.

## Connects to

[Notes](guide:notes), [boards](guide:boards), [the calendar](guide:calendar), [diagrams](guide:diagrams).`,
  },
  {
    id: "today",
    title: "Today and tasks",
    summary: "Areas, tasks that carry over, steps and checkboxes in notes",
    body: `**Today** lists the day's tasks grouped by **area**, your responsibilities (work, home, university), each with its colour. Beside them: the day's note, its events, the stories due this week, and what you did.

## Tasks

- A task is a small, concrete action. One that is not done **carries over** to today, marked with the day it was for, until you check it.
- A **repeating** task (every day, on weekdays, every N days, monthly) never piles up: it shows on its days only.
- A task can have **steps**; checking one records the day.
- Today's log, and each past day in the calendar, keep what was done: tasks closed, steps checked, stories finished.

## Checkboxes in notes

Give a checkbox a day and it is a task too: \`- [ ] Send the report 📅 2026-12-08\` (type **/due**). It shows in Today and the calendar on its day, carries over until done, and checking it there checks it in the note, with the day: \`✅ 2026-12-07\`. One that @mentions someone shows only to them.

## Lists of tasks in a note

Type **/tasks** for a block like this, a line for each filter:

\`\`\`
area: Work
day: this week
folder: Projects
\`\`\`

\`day\` is today, tomorrow, yesterday, this week, next week or a date; \`folder\` keeps what lives in it (the checkboxes of its notes, the stories of its boards). Check things off right there. In a shared note, each person sees their own tasks.

## Connects to

[The calendar](guide:calendar) (routines you can check off), [boards](guide:boards) (stories in Today, if you want them), [notes](guide:notes).`,
  },
  {
    id: "calendar",
    title: "Calendar and routines",
    summary: "Events, routines, calendars and meeting notes",
    body: `The calendar shows a month or a week: your tasks, events, stories due and daily notes, with the chosen day beside it.

## Events and routines

- Drag over the hours of a day to make an event; drag an event to move it, its bottom edge to change how long it lasts. In the month, drag across days for an event of several days.
- A **routine** repeats (every day, on chosen weekdays, every N days…). Change or delete one day of it, that day and the following, or all of them. Routines show in the week, not in the month; hide them with the button above.
- An event can be checked off (on each day, for a routine) and has its own colour, or its area's or its calendar's.
- Times follow your clock, 12 or 24 hours, and you can type them: 930, 9:30 pm.

## Calendar pages

A **calendar** can be a page of the tree, in a folder, for everyone who sees that folder: a team's or a family's. The calendar of everything shows your events with every calendar's, each of which can be hidden; \`![[Team days]]\` shows a calendar's next two weeks in a note.

## Meeting notes

Each day of an event can have **its own note**: *Write its notes* in the event makes it (beside its calendar, or with your daily notes) and opens it afterwards. Link an event from any note with \`[[Team sync 2026-12-08]]\`.

## Connects to

[Today](guide:today), [links](guide:links), [projects](guide:projects).`,
  },
  {
    id: "boards",
    title: "Boards",
    summary: "Kanban boards, keys, epics and cards",
    body: `A board is kanban: columns you name and order, and cards in them. Each column counts as **to do**, **in progress** or **done**, so a Waiting or In review column is in progress, and a card that reaches a done column is done that day.

## Cards

- A card is a **story**, a **task** or a **bug**, with the board's **labels**, a due day, steps, and the cards it **waits for** (never in a circle).
- Each board has a **key**, as in Jira: its cards are named after it in the order they are made, WEB-1, WEB-2… Change the key beside the board's name; links to its cards follow.
- A card opens over the board, or as large as the board (the button beside Close keeps your choice). Its description is Markdown that formats itself, with links and / commands.
- Group cards under an **epic**: its page says what the work is about, how far along it is and lists its stories.
- A card can have **its own note**: *Write its notes* makes it beside the board.

## Boards as pages

A board is yours, or a page of the tree, in a folder, for everyone who sees it. There, a story can be given to someone: they are told, find it under *Mine*, and in Today if they want. \`![[Roadmap]]\` shows a board's columns in a note; \`[[WEB-12]]\` links a card.

## Connects to

[Today](guide:today) (stories in progress or due), [projects](guide:projects), [links](guide:links).`,
  },
  {
    id: "diagrams",
    title: "Diagrams",
    summary: "Architecture diagrams drawn in Ink",
    body: `A diagram is a page of the tree, drawn in Ink: shapes, containers that carry what is inside them, icons, and lines between them, straight, angled or curved, with arrows and labels.

- Add shapes from the left; what is chosen changes on the right: form, fill, line, text, icon. Double-click a shape, or press Enter, to write on it.
- Lines line up shapes as you drag them; undo, redo, copy, paste and the arrows work as in any drawing tool.
- **Icons**: Ink's own, and those the vault's members upload (a cloud provider's set, a logo). An icon is its picture edge to edge, with its label below, so lines meet it.
- Export as SVG or PNG. Owners keep earlier drawings to bring back. Saving checks no one else saved meanwhile.
- \`![[Diagram name]]\` shows it in a note; **/diagram** draws a new one there.

## Connects to

[Notes](guide:notes), [links](guide:links), [projects](guide:projects).`,
  },
  {
    id: "projects",
    title: "Projects",
    summary: "A folder as a project",
    body: `Right-click a folder and **Open as a project**: everything in it and in the folders inside it, together.

- How far along it is: the stories of its boards and the dated checkboxes of its notes, done of all.
- Its boards, each with its progress; its calendars and diagrams.
- What comes up in the next two weeks: events of its calendars, stories due on its boards.
- What is left to do in its notes, and its notes by when they changed.

## Connects to

[Boards](guide:boards), [the calendar](guide:calendar), [checkboxes in notes](guide:today).`,
  },
  {
    id: "sharing",
    title: "Sharing and people",
    summary: "Members, roles, guests and what is whose",
    body: `Share a vault from *Members and sharing* in its menu. Each member is an **owner** (who also chooses who is in it), an **editor** or a **reader**.

- Notes and folders are the vault's. Areas, tasks, events and boards are each member's own, whatever their role, unless they live in something shared: a board or a calendar put in a folder of the tree.
- Share a **folder or a single note** with someone outside the vault, to read or to edit: they see only that.
- Everyone edits notes together, live. **@mentions** and stories given to someone tell them, in the bell at the top of the sidebar.
- Owners see the vault's **activity**, and keep notes' history.

## Connects to

[Notes](guide:notes), [boards](guide:boards) and [calendars](guide:calendar) as pages.`,
  },
  {
    id: "transfer",
    title: "Import and export",
    summary: "Obsidian vaults in, Markdown out",
    body: `From the vault's menu:

- **Import notes from a zip** takes an Obsidian vault, or any folder of Markdown notes, into a folder of its own at the root: its folders, notes, images and PDFs. A title the vault has already gets " (2)", and the links in what was imported follow it, by title or by path. What was renamed and what was left out is listed after.
- **Export as Markdown** downloads a zip of the notes you see, in their folders, with their attachments.

## Connects to

[Notes](guide:notes), [links](guide:links).`,
  },
  {
    id: "settings",
    title: "Settings",
    summary: "What is yours, and what is the vault's",
    body: `**Your settings** (from your account's menu, or Ctrl ,) are yours in every vault: theme and accent colour, the size, width and font of notes, formatted or plain Markdown, the sidebar's sections and pins, keyboard shortcuts, the first day of the week, the clock, what Ink opens on, and whether stories show in Today.

A vault's **owners** choose for everyone in it: where attachments go and how large they can be, daily notes (folder, title, template), templates for folders, the columns new boards start with, the graph's groups and forces, and the vault's icon and colour.

## Connects to

Everything.`,
  },
];
