import type {
  Activity,
  Area,
  Attachment,
  AuthInfo,
  Board,
  Linkables,
  NoteTie,
  Calendar,
  BoardColumn,
  BoardDetail,
  CalendarEvent,
  ChecklistItem,
  ColumnCategory,
  Day,
  DayLog,
  Diagram,
  DiagramDoc,
  DiagramIcon,
  DiagramVersion,
  DueStory,
  Epic,
  Folder,
  GuestAccess,
  Label,
  Member,
  Note,
  Notification,
  Person,
  Pin,
  RoutineScope,
  SearchHit,
  SessionInfo,
  Share,
  Story,
  StoryKind,
  Task,
  User,
  UserSettings,
  Vault,
  VaultRole,
  Version,
  VaultSettings,
} from "./types";

const BASE = "/api";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Called when a request finds the session gone (it ran out, or someone signed this browser out elsewhere). */
let onSignedOut: () => void = () => {};
export const whenSignedOut = (fn: () => void) => {
  onSignedOut = fn;
};

/** The live connection of this tab (lib/live.ts): the server tells everyone else about the changes this tab makes. */
let liveConnection: string | null = null;
export const setLiveConnection = (id: string | null) => {
  liveConnection = id;
};

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (liveConnection) headers["X-Ink-Conn"] = liveConnection;
  // An empty Content-Type lets the browser write its own: a form with a file needs its boundary in it
  const all: Record<string, string> = { ...headers, ...(init.headers as Record<string, string> | undefined) };
  if (all["Content-Type"] === "") delete all["Content-Type"];
  try {
    res = await fetch(BASE + path, { ...init, headers: all });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new ApiError(0, "Can't reach the Ink API. Is it running?");
  }
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith("/session") && !path.startsWith("/login")) onSignedOut();
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new ApiError(res.status, body?.error ?? `The API answered ${res.status}`);
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

const json = (method: string, body: unknown, init: RequestInit = {}): RequestInit => ({ ...init, method, body: JSON.stringify(body) });

export interface NotePatch {
  title?: string;
  content?: string;
  /** null moves the note to the root. */
  folderId?: string | null;
}

export interface FolderPatch {
  name?: string;
  /** null moves the folder to the root. */
  parentId?: string | null;
}

export interface OIDCForm {
  issuer: string;
  clientId: string;
  clientSecret: string;
  scopes: string;
  groupsClaim: string;
  accessGroup: string;
  adminGroup: string;
  label: string;
}

/** Signing in, your own account, and the admin's people screen. */
export const auth = {
  session: () => request<SessionInfo>("/session"),
  checkSetupCode: (code: string) => request<void>("/setup/check", json("POST", { code })),
  testProvider: (code: string, issuer: string) => request<{ ok: boolean }>("/setup/test-oidc", json("POST", { code, issuer })),
  setupLocal: (code: string, admin: { username: string; displayName: string; password: string }) =>
    request<SessionInfo>("/setup", json("POST", { code, mode: "local", admin })),
  setupOIDC: (code: string, oidc: OIDCForm, publicUrl: string) => request<{ loginUrl: string }>("/setup", json("POST", { code, mode: "oidc", oidc, publicUrl })),
  login: (username: string, password: string) => request<SessionInfo>("/login", json("POST", { username, password })),
  /** redirect: where to go to end the session at the SSO provider too. */
  logout: () => request<{ redirect?: string }>("/logout", { method: "POST" }),
  passwordLink: (token: string) => request<{ username: string; displayName: string }>("/password-link", json("POST", { token })),
  usePasswordLink: (token: string, password: string) => request<SessionInfo>("/password-link/use", json("POST", { token, password })),

  me: () => request<User>("/me"),
  updateMe: (patch: { displayName: string }) => request<User>("/me", json("PATCH", patch)),
  changePassword: (current: string, password: string) => request<void>("/me/password", json("POST", { current, password })),
  signOutOthers: () => request<void>("/me/sign-out-others", { method: "POST" }),
  settings: () => request<UserSettings>("/me/settings"),
  setSettings: (s: UserSettings) => request<UserSettings>("/me/settings", json("PUT", s)),

  authInfo: () => request<AuthInfo>("/admin/auth"),
  users: () => request<User[]>("/admin/users"),
  createUser: (body: { username: string; displayName: string; isAdmin: boolean }) =>
    request<{ user: User; link: string; expiresInHours: number }>("/admin/users", json("POST", body)),
  updateUser: (id: string, patch: { isAdmin?: boolean; disabled?: boolean }) => request<User>(`/admin/users/${id}`, json("PATCH", patch)),
  resetLink: (id: string) => request<{ link: string; expiresInHours: number }>(`/admin/users/${id}/password-link`, { method: "POST" }),
  deleteUser: (id: string) => request<void>(`/admin/users/${id}`, { method: "DELETE" }),
};

/** The vault every call in `api` goes to: the one open (stores/vaults.ts sets it). */
let openVault = "";
export const setOpenVault = (id: string) => {
  openVault = id;
};
const v = (path: string) => `/vaults/${openVault}${path}`;

/** Where the browser fetches an attachment of the open vault. */
export const attachmentUrl = (id: string) => `${BASE}/vaults/${openVault}/attachments/${id}/file`;
/** A zip of the notes the person sees, as Markdown files in their folders, with the attachments beside them. */
export const exportUrl = () => `${BASE}/vaults/${openVault}/export`;

/** What importing a zip of notes did. */
export interface ImportResult {
  folder: Folder;
  notes: number;
  attachments: number;
  /** Titles and names already taken, and what they became. */
  renamed: { from: string; to: string }[];
  /** The files of the zip left out: of other kinds, too large, or unreadable. */
  left: string[];
}

/** Where the browser fetches an icon added for the open vault's diagrams. */
export const diagramIconUrl = (id: string) => `${BASE}/vaults/${openVault}/icons/${id}/file`;

/** What concerns the person signed in, in every vault. */
export const notifications = {
  list: () => request<{ notifications: Notification[]; unread: number }>("/notifications"),
  /** Marks some read, or all of them without ids. */
  read: (ids: string[] = []) => request<void>("/notifications/read", json("POST", { ids })),
};

/** Vaults and who is in them. */
export const vaults = {
  list: () => request<Vault[]>("/vaults"),
  create: (body: { id: string; name: string }) => request<Vault>("/vaults", json("POST", body)),
  update: (id: string, patch: { name?: string; icon?: string; color?: string | null }) => request<Vault>(`/vaults/${id}`, json("PATCH", patch)),
  remove: (id: string) => request<void>(`/vaults/${id}`, { method: "DELETE" }),
  members: (id: string) => request<Member[]>(`/vaults/${id}/members`),
  setMember: (id: string, userId: string, role: VaultRole) => request<Member>(`/vaults/${id}/members/${userId}`, json("PUT", { role })),
  removeMember: (id: string, userId: string) => request<void>(`/vaults/${id}/members/${userId}`, { method: "DELETE" }),
  people: () => request<Person[]>("/people"),
  /** What is shared in a vault: on one folder or note, or all of it. */
  shares: (id: string, on: { folder?: string; note?: string } = {}) =>
    request<Share[]>(`/vaults/${id}/shares?${new URLSearchParams(on as Record<string, string>)}`),
  setShare: (id: string, body: { folderId?: string; noteId?: string; userId: string; role: "editor" | "reader" }) =>
    request<Share>(`/vaults/${id}/shares`, json("PUT", body)),
  deleteShare: (id: string, shareId: string) => request<void>(`/vaults/${id}/shares/${shareId}`, { method: "DELETE" }),
};

/** Everything in the open vault. */
export const api = {
  /** shared: what members see is shared with guests; access: for a guest, what they may do with each part. */
  tree: () =>
    request<{ folders: Folder[]; notes: Note[]; attachments: Attachment[]; boards: Board[]; calendars: Calendar[]; diagrams: Diagram[]; shared: string[]; access?: GuestAccess }>(
      v("/tree"),
    ),

  /** Uploads an image or a PDF into a folder (null: the root). */
  upload: (file: File, folderId: string | null) => {
    const form = new FormData();
    form.append("file", file);
    if (folderId) form.append("folderId", folderId);
    return request<Attachment>(v("/attachments"), { method: "POST", body: form, headers: { "Content-Type": "" } });
  },
  /** Icons people added to draw with in the vault's diagrams; members only. */
  diagramIcons: () => request<DiagramIcon[]>(v("/icons")),
  /** Adds a PNG, JPEG, GIF or WebP image as an icon (an SVG is made a PNG first: customIcons.tsx). */
  /** Imports a zip of Markdown notes (an Obsidian vault) into a new folder at the root. */
  importNotes: (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return request<ImportResult>(v("/import"), { method: "POST", body: form, headers: { "Content-Type": "" } });
  },
  addDiagramIcon: (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return request<DiagramIcon>(v("/icons"), { method: "POST", body: form, headers: { "Content-Type": "" } });
  },
  deleteDiagramIcon: (id: string) => request<void>(v(`/icons/${id}`), { method: "DELETE" }),
  /** `updated` lists the notes whose ![[embeds]] were rewritten because the file was renamed. */
  updateAttachment: (id: string, patch: { name?: string; folderId?: string | null }) =>
    request<{ attachment: Attachment; updated: Note[] }>(v(`/attachments/${id}`), json("PATCH", patch)),
  deleteAttachment: (id: string) => request<void>(v(`/attachments/${id}`), { method: "DELETE" }),
  settings: () => request<VaultSettings>(v("/settings")),
  setSettings: (s: VaultSettings) => request<VaultSettings>(v("/settings"), json("PUT", s)),

  createNote: (body: { id: string; title: string; folderId: string | null; content: string; tie?: NoteTie }) =>
    request<Note>(v("/notes"), json("POST", body)),
  /** `updated` lists other notes whose links were rewritten because this one was renamed. */
  /** Checks or unchecks a dated checkbox of a note, named by its text and the day it is due. */
  checkNote: (id: string, check: { text: string; due: Day; done: boolean; today: Day }) => request<void>(v(`/notes/${id}/check`), json("PUT", check)),
  updateNote: (id: string, patch: NotePatch, init?: RequestInit) =>
    request<{ note: Note; updated: Note[] }>(v(`/notes/${id}`), json("PATCH", patch, init)),
  deleteNote: (id: string) => request<void>(v(`/notes/${id}`), { method: "DELETE" }),

  createFolder: (body: { id: string; name: string; parentId: string | null }) => request<Folder>(v("/folders"), json("POST", body)),
  updateFolder: (id: string, patch: FolderPatch) => request<Folder>(v(`/folders/${id}`), json("PATCH", patch)),
  deleteFolder: (id: string) => request<void>(v(`/folders/${id}`), { method: "DELETE" }),

  search: (q: string, signal?: AbortSignal) => request<SearchHit[]>(v(`/search?q=${encodeURIComponent(q)}`), { signal }),

  areas: () => request<Area[]>(v("/areas")),
  createArea: (body: { id: string; name: string; color: string }) => request<Area>(v("/areas"), json("POST", body)),
  updateArea: (id: string, patch: Partial<Pick<Area, "name" | "color" | "position">>) => request<Area>(v(`/areas/${id}`), json("PATCH", patch)),
  deleteArea: (id: string) => request<void>(v(`/areas/${id}`), { method: "DELETE" }),

  /** One-off tasks planned or done from..to, the ones still due from before, and every repeating task. */
  tasks: (from: Day, to: Day) => request<Task[]>(v(`/tasks?from=${from}&to=${to}`)),
  createTask: (body: Pick<Task, "id" | "title" | "areaId" | "day" | "repeat"> & { until?: Day | null }) => request<Task>(v("/tasks"), json("POST", body)),
  updateTask: (id: string, patch: TaskPatch) => request<Task>(v(`/tasks/${id}`), json("PATCH", patch)),
  setTaskDone: (id: string, day: Day, done: boolean) => request<Task>(v(`/tasks/${id}/done/${day}`), { method: done ? "PUT" : "DELETE" }),
  deleteTask: (id: string) => request<void>(v(`/tasks/${id}`), { method: "DELETE" }),

  events: (from: Day, to: Day) => request<CalendarEvent[]>(v(`/events?from=${from}&to=${to}`)),
  createEvent: (body: Omit<CalendarEvent, "notes" | "checks"> & { notes?: string }) => request<CalendarEvent>(v("/events"), json("POST", body)),
  createCalendar: (body: { id: string; name: string; color: string; folderId: string | null }) => request<Calendar>(v("/calendars"), json("POST", body)),
  updateCalendar: (id: string, patch: { name?: string; color?: string; folderId?: string | null }) => request<Calendar>(v(`/calendars/${id}`), json("PATCH", patch)),
  deleteCalendar: (id: string) => request<void>(v(`/calendars/${id}`), { method: "DELETE" }),

  pins: () => request<Pin[]>(v("/pins")),
  setPins: (pins: Pin[]) => request<Pin[]>(v("/pins"), json("PUT", pins)),

  diagram: (id: string) => request<DiagramDoc>(v(`/diagrams/${id}`)),
  createDiagram: (body: { id: string; name: string; folderId: string | null; doc?: Record<string, unknown> }) => request<Diagram>(v("/diagrams"), json("POST", body)),
  updateDiagram: (id: string, patch: { name?: string; folderId?: string | null }) => request<Diagram>(v(`/diagrams/${id}`), json("PATCH", patch)),
  /** Saves a drawing changed from version; a 409 says someone saved it meanwhile. */
  saveDiagram: (id: string, version: number, doc: Record<string, unknown>) => request<Diagram>(v(`/diagrams/${id}/doc`), json("PUT", { version, doc })),
  deleteDiagram: (id: string) => request<void>(v(`/diagrams/${id}`), { method: "DELETE" }),
  diagramVersions: (id: string) => request<DiagramVersion[]>(v(`/diagrams/${id}/versions`)),
  diagramVersion: (id: string, version: number) => request<DiagramVersion>(v(`/diagrams/${id}/versions/${version}`)),
  restoreDiagramVersion: (id: string, version: number) => request<Diagram>(v(`/diagrams/${id}/versions/${version}/restore`), json("POST", {})),
  updateEvent: (id: string, patch: Partial<Omit<CalendarEvent, "id" | "checks">>) => request<CalendarEvent>(v(`/events/${id}`), json("PATCH", patch)),
  setEventDone: (id: string, day: Day, done: boolean) => request<CalendarEvent>(v(`/events/${id}/done/${day}`), { method: done ? "PUT" : "DELETE" }),
  deleteEvent: (id: string) => request<void>(v(`/events/${id}`), { method: "DELETE" }),
  changeRoutine: (id: string, day: Day, scope: RoutineScope, patch: Partial<Omit<CalendarEvent, "id" | "checks">>) =>
    request<CalendarEvent>(v(`/events/${id}/days/${day}?scope=${scope}`), json("PATCH", patch)),
  deleteRoutineDays: (id: string, day: Day, scope: RoutineScope) => request<void>(v(`/events/${id}/days/${day}?scope=${scope}`), { method: "DELETE" }),

  boards: () => request<Board[]>(v("/boards")),
  linkables: () => request<Linkables>(v("/linkables")),
  board: (id: string) => request<BoardDetail>(v(`/boards/${id}`)),
  createBoard: (body: { id: string; name: string; areaId: string | null; place?: Board["place"]; folderId?: string | null }) => request<Board>(v("/boards"), json("POST", body)),
  updateBoard: (id: string, patch: { name?: string; key?: string; areaId?: string | null; place?: Board["place"]; folderId?: string | null }) =>
    request<Board>(v(`/boards/${id}`), json("PATCH", patch)),
  deleteBoard: (id: string) => request<void>(v(`/boards/${id}`), { method: "DELETE" }),
  createColumn: (boardId: string, body: { id: string; name: string; category?: ColumnCategory }) =>
    request<BoardColumn>(v(`/boards/${boardId}/columns`), json("POST", body)),
  /** today: the person's own day, for the stories a change of category makes done. */
  updateColumn: (id: string, patch: { name?: string; position?: number; category?: ColumnCategory; today?: Day }) =>
    request<BoardColumn>(v(`/columns/${id}`), json("PATCH", patch)),
  deleteColumn: (id: string) => request<void>(v(`/columns/${id}`), { method: "DELETE" }),
  createEpic: (boardId: string, body: { id: string; title: string; color: string; description?: string }) =>
    request<Epic>(v(`/boards/${boardId}/epics`), json("POST", body)),
  updateEpic: (id: string, patch: { title?: string; color?: string; description?: string }) => request<Epic>(v(`/epics/${id}`), json("PATCH", patch)),
  deleteEpic: (id: string) => request<void>(v(`/epics/${id}`), { method: "DELETE" }),
  createStory: (boardId: string, body: Pick<Story, "id" | "columnId" | "title"> & Partial<Pick<Story, "epicId" | "description" | "dueOn">>) =>
    request<Story>(v(`/boards/${boardId}/stories`), json("POST", body)),
  updateStory: (id: string, patch: StoryPatch) => request<Story>(v(`/stories/${id}`), json("PATCH", patch)),
  deleteStory: (id: string) => request<void>(v(`/stories/${id}`), { method: "DELETE" }),
  dueStories: (from: Day, to: Day) => request<DueStory[]>(v(`/stories/due?from=${from}&to=${to}`)),
  /** The stories in progress or due by day, for Today. */
  todayStories: (day: Day) => request<DueStory[]>(v(`/stories/today?day=${day}`)),
  createLabel: (boardId: string, body: { id: string; name: string; color: string }) => request<Label>(v(`/boards/${boardId}/labels`), json("POST", body)),
  updateLabel: (id: string, patch: { name?: string; color?: string }) => request<Label>(v(`/labels/${id}`), json("PATCH", patch)),
  deleteLabel: (id: string) => request<void>(v(`/labels/${id}`), { method: "DELETE" }),

  // Checklists, of tasks and of stories, and what was done on a day
  addItem: (parent: "tasks" | "stories", parentId: string, body: { id: string; text: string }) =>
    request<ChecklistItem>(v(`/${parent}/${parentId}/items`), json("POST", body)),
  updateItem: (id: string, patch: { text?: string; position?: number }) => request<ChecklistItem>(v(`/items/${id}`), json("PATCH", patch)),
  deleteItem: (id: string) => request<void>(v(`/items/${id}`), { method: "DELETE" }),
  setItemDone: (id: string, day: Day, done: boolean) => request<ChecklistItem>(v(`/items/${id}/done/${day}`), { method: done ? "PUT" : "DELETE" }),
  log: (day: Day) => request<DayLog>(v(`/log?day=${day}`)),

  // The vault's history, for its owners
  activity: (before?: number) => request<Activity[]>(v(`/activity${before ? `?before=${before}` : ""}`)),
  versions: (noteId: string) => request<Version[]>(v(`/notes/${noteId}/versions`)),
  version: (noteId: string, id: number) => request<Version>(v(`/notes/${noteId}/versions/${id}`)),
  restoreVersion: (noteId: string, id: number) => request<Note>(v(`/notes/${noteId}/versions/${id}/restore`), { method: "POST" }),
  undelete: (noteId: string) => request<Note>(v(`/notes/${noteId}/undelete`), { method: "POST" }),
};

export interface TaskPatch {
  title?: string;
  /** null takes the task out of its area. */
  areaId?: string | null;
  day?: Day;
  repeat?: string;
  /** null: no last day. */
  until?: Day | null;
  position?: number;
}

export interface StoryPatch {
  title?: string;
  description?: string;
  columnId?: string;
  /** The person's own day: a story reaching a done column is done on it. */
  today?: Day;
  kind?: StoryKind;
  /** Replace its labels, or what it waits for. */
  labelIds?: string[];
  blockedBy?: string[];
  /** null takes the story out of its epic. */
  epicId?: string | null;
  dueOn?: Day | null;
  position?: number;
  /** Who it is for, on a board of the tree; null: nobody. */
  assigneeId?: string | null;
}

/** Search snippets mark matches with these private-use characters (see internal/store/search.go). */
export const MARK_START = "";
export const MARK_END = "";

export const errorMessage = (err: unknown) => (err instanceof Error ? err.message : "Something went wrong");
