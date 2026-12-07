import type { ClockStyle, WeekStart } from "./dates";
import type { Accent, Theme } from "./theme";

/** Whether what was typed has reached the server: "error" when it can't be reached and changes wait here. */
export type SaveState = "saved" | "pending" | "saving" | "error";

/** What a member may do in a vault: owners also choose the members; readers only read the notes. A guest is not a
 * member: some of its folders or notes were shared with them. */
export type VaultRole = "owner" | "editor" | "reader" | "guest";

/** What was shared with a guest, and what they may do with each part. Roots are the parts shared themselves. */
export interface GuestAccess {
  folders: Record<string, "editor" | "reader">;
  notes: Record<string, "editor" | "reader">;
  roots: string[];
}

/** Something that concerns someone: an @mention in a note, being added to a vault or given another role in it (detail:
 * the role), or a folder or note shared with them (detail: the role). title is the note's or folder's, as it was then. */
export interface Notification {
  id: string;
  kind: "mention" | "member" | "role" | "share" | "assign";
  vaultId: string | null;
  vaultName: string;
  noteId: string | null;
  title: string;
  detail: string;
  /** What opening it shows besides a note: "story:<board>:<story>". */
  target: string;
  actor: Person | null;
  createdAt: string;
  readAt: string | null;
}

/** Something that happened in a vault, for its owners. title is the note's or folder's name then; detail, what the
 * action needs besides: a rename's old name, where something moved, a role, a person ("Ana:editor" for a share). */
export interface Activity {
  id: number;
  action:
    | "note.create"
    | "note.edit"
    | "note.rename"
    | "note.move"
    | "note.delete"
    | "note.restore"
    | "folder.create"
    | "folder.import"
    | "folder.rename"
    | "folder.move"
    | "folder.delete"
    | "member.add"
    | "member.role"
    | "member.remove"
    | "share.add"
    | "share.remove"
    | "vault.rename"
    | "attachment.add"
    | "attachment.rename"
    | "attachment.delete"
    | "board.create"
    | "board.add"
    | "board.move"
    | "board.rename"
    | "board.remove"
    | "board.delete"
    | "calendar.create"
    | "calendar.move"
    | "calendar.rename"
    | "calendar.delete"
    | "diagram.create"
    | "diagram.move"
    | "diagram.rename"
    | "diagram.restore"
    | "diagram.delete";
  user: Person | null;
  noteId: string | null;
  folderId: string | null;
  title: string;
  detail: string;
  createdAt: string;
}

/** A note's text as it was at a moment, kept for its vault's owners. user changed the note after it was kept. */
export interface Version {
  id: number;
  noteId: string;
  folderId: string | null;
  title: string;
  content?: string;
  length: number;
  user: Person | null;
  createdAt: string;
}

/** A folder (with everything in it) or a note shared with someone who is not a member of the vault. */
export interface Share {
  id: string;
  folderId: string | null;
  noteId: string | null;
  userId: string;
  username: string;
  displayName: string;
  role: "editor" | "reader";
  createdAt: string;
}

/** A vault as one of its members sees it. Its notes and folders are shared by the members; areas, tasks, events and
 * boards are each member's own. */
export interface Vault {
  id: string;
  name: string;
  /** One of lib/vaultIcons.ts, or "" for Ink's mark. */
  icon: string;
  /** Of the palette; null for the brand's. */
  color: string | null;
  /** The member's own role. */
  role: VaultRole;
  members: number;
  /** Its first owner's name. */
  owner: string;
  createdAt: string;
}

export interface Member {
  userId: string;
  username: string;
  displayName: string;
  disabled: boolean;
  role: VaultRole;
  since: string;
}

/** An account, as anyone signed in sees it: for choosing members. */
export interface Person {
  id: string;
  username: string;
  displayName: string;
}

export interface Note {
  id: string;
  title: string;
  folderId: string | null;
  content: string;
  createdAt: string;
  updatedAt: string;
  /** What the note is the notes of: a story, an epic, or an event on a day. */
  tie?: NoteTie;
}

export type NoteTie = { kind: "story" | "epic"; id: string; day?: undefined } | { kind: "event"; id: string; day: Day };

/** An image or a PDF in a vault's tree, shown in notes with ![[name]]. Names are unique in a vault. */
export interface Attachment {
  id: string;
  folderId: string | null;
  name: string;
  mime: string;
  size: number;
  createdAt: string;
}

/** An image someone in the vault added to draw with in diagrams (diagram/customIcons.tsx). */
export interface DiagramIcon {
  id: string;
  name: string;
  mime: string;
  size: number;
  /** Who added it; null once their account is gone. */
  createdBy: string | null;
  createdAt: string;
}

/** Where new attachments go: the root, the note's folder ("same"), a subfolder of it, or a folder by its path
 * ("Attachments", "Assets/Images"). Rules give folders a place of their own; the nearest to the note wins. */
export interface AttachmentPlace {
  where: "root" | "same" | "subfolder" | "folder";
  subfolder?: string;
  folder?: string;
}

export interface VaultSettings {
  attachments: AttachmentPlace & { rules?: (AttachmentPlace & { folderId: string })[] };
  /** What new notes start with in a folder and those inside it (lib/templates.ts). */
  templates?: { folderId: string; content: string }[];
  /** Where each day's note goes (a folder's path), how it is titled, and what it starts with. */
  daily?: { folder: string; format: string; template: string };
  /** The columns new boards start with. */
  boardColumns?: { name: string; category: ColumnCategory }[];
  /** How the vault's graph looks for everyone: groups that colour notes (lib/graph.ts), and its forces (0: Ink's). */
  graph?: { groups: { query: string; color: string }[]; repel: number; linkDistance: number };
  /** The largest attachment Ink accepts, in megabytes (from the server, not a vault setting). */
  uploadMaxMB?: number;
}

export interface Folder {
  id: string;
  name: string;
  parentId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SearchHit {
  id: string;
  title: string;
  folderId: string | null;
  /** Text around the match; matches sit between MARK_START and MARK_END. */
  snippet: string;
}

/** The screens of the app. "editor" is the open note. */
export type MainView = "today" | "calendar" | "board" | "diagram" | "project" | "editor" | "graph" | "people" | "activity" | "settings" | "guide";
export type SidebarTab = "files" | "search";
export type PanelTab = "links" | "outline" | "graph";

/** "mentions": notes and their links; "hierarchy": folders and what they hold; "both": the two together. */
export type GraphMode = "mentions" | "hierarchy" | "both";

export interface GraphSettings {
  mode: GraphMode;
  showUnresolved: boolean;
  showOrphans: boolean;
  showTags: boolean;
  colorByFolder: boolean;
  /** Images and PDFs, linked from the notes that show them. */
  showAttachments: boolean;
  repel: number;
  linkDistance: number;
}

// ---- Planning: areas, tasks, events and boards ----

/** A calendar day as the person sees it, "2026-12-05", with no time zone. */
export type Day = string;

/** A responsibility tasks and boards are grouped by, such as work or home. */
export interface Area {
  id: string;
  name: string;
  color: string;
  position: number;
}

/**
 * A small, concrete action planned for a day. A one-off task (repeat "") stays due until it is done (doneOn).
 * A repeating task happens on the days its rule gives, from `day` on; `checks` lists the days it was done.
 */
export interface Task {
  id: string;
  title: string;
  areaId: string | null;
  day: Day;
  /** "", "daily", "every:3", "monthly" or "weekly:1,3,5" (ISO weekdays, Monday is 1): lib/recurrence.ts. */
  repeat: string;
  /** A repeating task's last day, when it has one. */
  until: Day | null;
  doneOn: Day | null;
  checks: Day[];
  position: number;
  /** The task's checklist. */
  items: ChecklistItem[];
  createdAt: string;
  updatedAt: string;
}

/**
 * A step of a task or a story. checks lists the days it was checked: a step of a one-off task or a story is done once
 * checked; a step of a repeating task is done on the days it was checked, so each day starts it over.
 */
export interface ChecklistItem {
  id: string;
  taskId: string | null;
  storyId: string | null;
  text: string;
  position: number;
  checks: Day[];
}

/** What was done on a day: tasks closed (or checked, when they repeat), steps checked, stories that reached a done column. */
export interface DayLog {
  tasks: { id: string; title: string; areaId: string | null }[];
  items: { id: string; of: string; taskId: string | null; storyId: string | null; text: string }[];
  stories: { id: string; boardId: string; boardName: string; title: string }[];
  /** Routines and events checked off that day. */
  events: { id: string; title: string; areaId: string | null }[];
}

/** Something on a day, at a time ("09:30", local) or all day (starts and ends null). */
export interface CalendarEvent {
  id: string;
  title: string;
  day: Day;
  /** An all-day event that does not repeat may last until this day; null: one day. */
  lastDay: Day | null;
  starts: string | null;
  ends: string | null;
  areaId: string | null;
  notes: string;
  /** A routine repeats (lib/recurrence.ts), from day until until when set. */
  repeat: string;
  until: Day | null;
  /** Whether it can be checked off on each of its days, which checks lists. */
  checkable: boolean;
  checks: Day[];
  /** The days a routine no longer happens: deleted alone, or changed alone into an event of their own. */
  skips: Day[];
  /** For a day of a routine changed alone: the routine, and the day it replaces. */
  seriesId: string | null;
  seriesDay: Day | null;
  /** Its own colour, like #d4707f; null: its area's, or its calendar's (lib/calendars.ts). */
  color: string | null;
  /** The calendar page it is on; null: its owner's own. */
  calendarId: string | null;
  /** Who made it; only they can take it off a calendar page. */
  ownerId?: string;
}

/** Which days of a routine a change or a deletion is for: only the one chosen, it and the following, or all. */
export type RoutineScope = "day" | "following" | "all";

/** A calendar page of the vault's tree, for whoever reaches its folder. Each person's own events are outside any. */
export interface Calendar {
  id: string;
  name: string;
  color: string;
  folderId: string | null;
  createdAt: string;
}

/** A diagram page of the vault's tree, for whoever reaches its folder; version counts the saves of its drawing. */
export interface Diagram {
  id: string;
  name: string;
  folderId: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

/** An earlier drawing of a diagram, for its vault's owners; doc only when one is asked for. size is in bytes. */
export interface DiagramVersion {
  id: number;
  size: number;
  user: Person | null;
  createdAt: string;
  doc?: Record<string, unknown>;
}

/** A diagram with its drawing (diagram/drawing.ts), as the server keeps it: an object it does not look into. */
export interface DiagramDoc extends Diagram {
  doc: Record<string, unknown>;
}

export interface Board {
  id: string;
  name: string;
  /** Names its cards as Jira does: WEB, for WEB-1, WEB-2… */
  key: string;
  /** Only a person's own board has an area: areas are theirs. */
  areaId: string | null;
  /** "personal": its owner's own; "tree": a page of the vault, in folderId (null: the root). */
  place: "personal" | "tree";
  folderId: string | null;
  ownerId: string | null;
  createdAt: string;
  updatedAt: string;
}

/** What a story in a column is: to do, in progress (Waiting, In review…) or done. */
export type ColumnCategory = "todo" | "doing" | "done";

export interface BoardColumn {
  id: string;
  boardId: string;
  name: string;
  position: number;
  category: ColumnCategory;
}

/** The parent of the stories that make up one larger piece of work. */
export interface Epic {
  id: string;
  boardId: string;
  /** Its place in the board's one sequence of numbers, shared with its stories: 7 for WEB-7. */
  number: number;
  title: string;
  color: string;
  description: string;
}

export interface Story {
  id: string;
  boardId: string;
  /** Its place in the board's one sequence of numbers, shared with its epics: 12 for WEB-12. */
  number: number;
  columnId: string;
  epicId: string | null;
  title: string;
  description: string;
  dueOn: Day | null;
  position: number;
  /** The day it reached a done column. */
  doneOn: Day | null;
  kind: StoryKind;
  /** The board's labels on it. */
  labelIds: string[];
  /** The stories of the board it waits for. */
  blockedBy: string[];
  items: ChecklistItem[];
  /** Who it is for, on a board of the tree. */
  assigneeId: string | null;
  createdAt: string;
  updatedAt: string;
}

export type StoryKind = "story" | "task" | "bug";

/** Tells some of a board's cards apart: frontend, backend, home… */
export interface Label {
  id: string;
  boardId: string;
  name: string;
  color: string;
}

export interface BoardDetail {
  board: Board;
  columns: BoardColumn[];
  epics: Epic[];
  labels: Label[];
  stories: Story[];
  /** Who its stories can be given to: on a board of the tree, everyone who reaches it. */
  people: Person[];
}

/** What each person chooses for themselves, in every vault. */
export interface UserSettings {
  /** Today lists the stories in progress or due on their boards. */
  storiesInToday: boolean;
  /** The ISO weekday weeks start on: Monday (1), Saturday (6) or Sunday (7). */
  weekStart: WeekStart;
  clock: ClockStyle;
  start: StartScreen;
  theme: Theme;
  accent: Accent;
  /** How notes read: their text size, the width of their column, and their font. */
  textSize: "small" | "medium" | "large";
  noteWidth: "narrow" | "medium" | "wide" | "full";
  noteFont: "sans" | "serif" | "mono";
  /** Notes format themselves as they are typed ("preview"), or show their Markdown as written ("plain"). */
  editorMode: "preview" | "plain";
  /** The order of the sidebar's sections above the notes ("pinned,boards,diagrams"), and those hidden. */
  sidebar: string;
  sidebarHidden: string;
  /** Their own keys for Ink's commands, as "command=combo" pairs (lib/shortcuts.ts). */
  shortcuts: string;
}

/** Something pinned to the top of the sidebar in a vault, by the person. */
export interface Pin {
  kind: "note" | "board" | "calendar" | "diagram";
  id: string;
}

/** What Ink opens on: where the person left off, Today, the last note they had open, or the calendar. */
export type StartScreen = "left" | "today" | "note" | "calendar";

/** A story with a due date, for the calendar. Done means it is in a done column. */
/** A story, task, bug or epic as a [[link]] names it: by its key, WEB-12. */
export interface CardRef {
  id: string;
  boardId: string;
  key: string;
  title: string;
  kind: StoryKind | "epic";
  done: boolean;
}

/** An event as a [[link]] names it: by its title and day ("Team sync 2026-12-08"), a routine by its title alone. */
export interface EventRef {
  id: string;
  title: string;
  day: Day;
  lastDay: Day | null;
  repeat: string;
  until: Day | null;
  skips: Day[];
  seriesId: string | null;
  seriesDay: Day | null;
  calendarId: string | null;
}

/** The cards and events the person reaches in the vault, which links can name. */
export interface Linkables {
  cards: CardRef[];
  events: EventRef[];
}

export interface DueStory extends Story {
  boardName: string;
  boardKey: string;
  done: boolean;
  /** For Today: the board's first done column, where checking the story off puts it. */
  doneColumnId?: string;
}

/** Someone who can sign in. */
export interface User {
  id: string;
  username: string;
  displayName: string;
  email: string;
  isAdmin: boolean;
  disabled: boolean;
  /** Signs in through the SSO provider. */
  sso: boolean;
  hasPassword: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

export type AuthMode = "" | "local" | "oidc";

/** What the app asks first: whether Ink is set up, and who is signed in. */
export interface SessionInfo {
  state: "setup" | "signedOut" | "signedIn";
  /** "choose" how people sign in, or create the first "admin". */
  setupStep?: "choose" | "admin";
  mode: AuthMode;
  user: User | null;
  /** The provider's name on the sign-in button. */
  ssoLabel?: string;
}

/** How sign-in is set up, for the admin screen. Where the settings come from: "env" or "setup". */
export interface AuthInfo {
  mode: AuthMode;
  source: "env" | "setup";
  publicUrl: string;
  oidc?: {
    issuer: string;
    clientId: string;
    scopes: string[];
    groupsClaim: string;
    accessGroup: string;
    adminGroup: string;
    label: string;
    redirectUrl: string;
  };
}
