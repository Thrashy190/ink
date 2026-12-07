import type { Area, AuthInfo, Board, BoardColumn, BoardDetail, CalendarEvent, Day, DueStory, Epic, Folder, Note, SearchHit, SessionInfo, Story, Task, User } from "./types";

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

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(BASE + path, { ...init, headers: { "Content-Type": "application/json", ...init.headers } });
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

  authInfo: () => request<AuthInfo>("/admin/auth"),
  users: () => request<User[]>("/admin/users"),
  createUser: (body: { username: string; displayName: string; isAdmin: boolean }) =>
    request<{ user: User; link: string; expiresInHours: number }>("/admin/users", json("POST", body)),
  updateUser: (id: string, patch: { isAdmin?: boolean; disabled?: boolean }) => request<User>(`/admin/users/${id}`, json("PATCH", patch)),
  resetLink: (id: string) => request<{ link: string; expiresInHours: number }>(`/admin/users/${id}/password-link`, { method: "POST" }),
  deleteUser: (id: string) => request<void>(`/admin/users/${id}`, { method: "DELETE" }),
};

export const api = {
  vault: () => request<{ folders: Folder[]; notes: Note[] }>("/vault"),

  createNote: (body: { id: string; title: string; folderId: string | null; content: string }) =>
    request<Note>("/notes", json("POST", body)),
  /** `updated` lists other notes whose links were rewritten because this one was renamed. */
  updateNote: (id: string, patch: NotePatch, init?: RequestInit) =>
    request<{ note: Note; updated: Note[] }>(`/notes/${id}`, json("PATCH", patch, init)),
  deleteNote: (id: string) => request<void>(`/notes/${id}`, { method: "DELETE" }),

  createFolder: (body: { id: string; name: string; parentId: string | null }) => request<Folder>("/folders", json("POST", body)),
  updateFolder: (id: string, patch: FolderPatch) => request<Folder>(`/folders/${id}`, json("PATCH", patch)),
  deleteFolder: (id: string) => request<void>(`/folders/${id}`, { method: "DELETE" }),

  search: (q: string, signal?: AbortSignal) => request<SearchHit[]>(`/search?q=${encodeURIComponent(q)}`, { signal }),

  areas: () => request<Area[]>("/areas"),
  createArea: (body: { id: string; name: string; color: string }) => request<Area>("/areas", json("POST", body)),
  updateArea: (id: string, patch: Partial<Pick<Area, "name" | "color" | "position">>) => request<Area>(`/areas/${id}`, json("PATCH", patch)),
  deleteArea: (id: string) => request<void>(`/areas/${id}`, { method: "DELETE" }),

  /** One-off tasks planned or done from..to, the ones still due from before, and every repeating task. */
  tasks: (from: Day, to: Day) => request<Task[]>(`/tasks?from=${from}&to=${to}`),
  createTask: (body: Pick<Task, "id" | "title" | "areaId" | "day" | "repeat">) => request<Task>("/tasks", json("POST", body)),
  updateTask: (id: string, patch: TaskPatch) => request<Task>(`/tasks/${id}`, json("PATCH", patch)),
  setTaskDone: (id: string, day: Day, done: boolean) => request<Task>(`/tasks/${id}/done/${day}`, { method: done ? "PUT" : "DELETE" }),
  deleteTask: (id: string) => request<void>(`/tasks/${id}`, { method: "DELETE" }),

  events: (from: Day, to: Day) => request<CalendarEvent[]>(`/events?from=${from}&to=${to}`),
  createEvent: (body: Omit<CalendarEvent, "notes"> & { notes?: string }) => request<CalendarEvent>("/events", json("POST", body)),
  updateEvent: (id: string, patch: Partial<Omit<CalendarEvent, "id">>) => request<CalendarEvent>(`/events/${id}`, json("PATCH", patch)),
  deleteEvent: (id: string) => request<void>(`/events/${id}`, { method: "DELETE" }),

  boards: () => request<Board[]>("/boards"),
  board: (id: string) => request<BoardDetail>(`/boards/${id}`),
  createBoard: (body: { id: string; name: string; areaId: string | null }) => request<Board>("/boards", json("POST", body)),
  updateBoard: (id: string, patch: { name?: string; areaId?: string | null }) => request<Board>(`/boards/${id}`, json("PATCH", patch)),
  deleteBoard: (id: string) => request<void>(`/boards/${id}`, { method: "DELETE" }),
  createColumn: (boardId: string, body: { id: string; name: string }) => request<BoardColumn>(`/boards/${boardId}/columns`, json("POST", body)),
  updateColumn: (id: string, patch: { name?: string; position?: number }) => request<BoardColumn>(`/columns/${id}`, json("PATCH", patch)),
  deleteColumn: (id: string) => request<void>(`/columns/${id}`, { method: "DELETE" }),
  createEpic: (boardId: string, body: { id: string; title: string; color: string; description?: string }) =>
    request<Epic>(`/boards/${boardId}/epics`, json("POST", body)),
  updateEpic: (id: string, patch: { title?: string; color?: string; description?: string }) => request<Epic>(`/epics/${id}`, json("PATCH", patch)),
  deleteEpic: (id: string) => request<void>(`/epics/${id}`, { method: "DELETE" }),
  createStory: (boardId: string, body: Pick<Story, "id" | "columnId" | "title"> & Partial<Pick<Story, "epicId" | "description" | "dueOn">>) =>
    request<Story>(`/boards/${boardId}/stories`, json("POST", body)),
  updateStory: (id: string, patch: StoryPatch) => request<Story>(`/stories/${id}`, json("PATCH", patch)),
  deleteStory: (id: string) => request<void>(`/stories/${id}`, { method: "DELETE" }),
  dueStories: (from: Day, to: Day) => request<DueStory[]>(`/stories/due?from=${from}&to=${to}`),
};

export interface TaskPatch {
  title?: string;
  /** null takes the task out of its area. */
  areaId?: string | null;
  day?: Day;
  repeat?: string;
  position?: number;
}

export interface StoryPatch {
  title?: string;
  description?: string;
  columnId?: string;
  /** null takes the story out of its epic. */
  epicId?: string | null;
  dueOn?: Day | null;
  position?: number;
}

/** Search snippets mark matches with these private-use characters (see internal/store/search.go). */
export const MARK_START = "";
export const MARK_END = "";

export const errorMessage = (err: unknown) => (err instanceof Error ? err.message : "Something went wrong");
