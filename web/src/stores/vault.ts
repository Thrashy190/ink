import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { editingNoteId, flushEditor, forgetKeptStates } from "../editor/sync";
import { api, attachmentUrl, errorMessage } from "../lib/api";
import { ancestorsOf, folderWithDescendants, newId } from "../lib/folders";
import { buildTitleIndex } from "../lib/links";
import { sanitizeFolderName, sanitizeTitle, titleKey } from "../lib/markdown";
import { isImage, placeFor } from "../lib/attachments";
import type {
  Attachment,
  Board,
  Calendar,
  CardRef,
  Day,
  Diagram,
  EventRef,
  Folder,
  GraphSettings,
  GuestAccess,
  MainView,
  Note,
  NoteTie,
  PanelTab,
  SaveState,
  SidebarTab,
  StartScreen,
  VaultRole,
  VaultSettings,
} from "../lib/types";
import { addDays, today as todayOf } from "../lib/dates";
import { occurs } from "../lib/recurrence";
import { plannerIndex, plannerTarget } from "./linkables";
import { PALETTE } from "../lib/palette";
import { queryClient } from "../lib/query";
import { useMe } from "./me";
import { fillTemplate, templateFor } from "../lib/templates";

type Status = "loading" | "ready" | "error";

export interface Toast {
  id: number;
  message: string;
}

export type FocusTarget = "title" | "editor";

/** What is chosen in the file tree: new notes and folders go there. */
export type TreeSelection = { kind: "folder" | "note" | "file" | "board" | "calendar" | "diagram"; id: string } | null;

/** A board, calendar or diagram of the tree. */
export type PageKind = "board" | "calendar" | "diagram";

interface VaultState {
  // Data, loaded from the API
  status: Status;
  loadError: string | null;
  notes: Record<string, Note>;
  folders: Record<string, Folder>;
  attachments: Record<string, Attachment>;
  /** The pages of the tree: boards in it (each person's own boards are in react-query) and calendars. */
  boardPages: Record<string, Board>;
  calendars: Record<string, Calendar>;
  diagrams: Record<string, Diagram>;
  /** The open vault's settings, chosen by its owners. */
  settings: VaultSettings;
  /** Goes up whenever notes or folders are created, renamed, moved or deleted (not on typing). */
  structureVersion: number;
  saveState: SaveState;
  /** The person's role in the open vault. */
  role: VaultRole;
  /** Whether, as a member, they may change its notes and folders: owners and editors. Guests: see mayEditNote. */
  canWrite: boolean;
  /** For a guest, what was shared with them; null for a member. */
  guest: GuestAccess | null;
  /** The folders and notes shared with guests, which members see marked in the tree. */
  shared: Record<string, true>;

  // Layout and navigation, kept in localStorage for each person and vault
  activeNoteId: string | null;
  activeBoardId: string | null;
  /** The calendar page open; null: the calendar of everything. */
  activeCalendarId: string | null;
  activeDiagramId: string | null;
  /** The folder open as a project. */
  activeProjectId: string | null;
  /** The calendars hidden from the calendar of everything and from Today (MY_EVENTS, lib/calendars.ts, for the
   * person's own events). */
  hiddenCalendars: Record<string, true>;
  view: MainView;
  expanded: Record<string, boolean>;
  sidebarOpen: boolean;
  sidebarWidth: number;
  sidebarTab: SidebarTab;
  rightPanelOpen: boolean;
  rightPanelTab: PanelTab;
  graph: GraphSettings;
  /** Whether attachments show in the file tree. */
  showAttachments: boolean;
  /** Whether the calendar shows routines (events that repeat). */
  showRoutines: boolean;
  /** The sidebar's sections folded away ("boards", "notes"…). */
  foldedSections: Record<string, true>;

  // Session only
  treeSelection: TreeSelection;
  history: Place[];
  historyIndex: number;
  searchQuery: string;
  pendingFocus: { id: string; target: FocusTarget } | null;
  switcherOpen: boolean;
  /** A story the board view should open once it shows. */
  focusStoryId: string | null;
  /** An epic the board view should open once it shows. */
  focusEpicId: string | null;
  /** An event the calendar should open once it shows, on one of its days. */
  focusEvent: { id: string; day: Day } | null;
  /** The section of Settings to show once it opens: the person's own, from their account's menu. */
  settingsSection: string | null;
  /** The page of the guide open (guide/pages.ts). */
  activeGuidePage: string | null;
  /** The task whose details dialog is open. It stays open even if a change moves the task off the list. */
  editingTaskId: string | null;
  /** The image shown over the app. */
  viewingImageId: string | null;
  toasts: Toast[];

  load(): Promise<void>;
  /** Loads the tree again, keeping the screen as it is: for a guest whose shares, or what is in them, changed. */
  refreshTree(): Promise<void>;
  /** Forgets the vault that was open, before another one opens. */
  reset(role: VaultRole): void;
  /** Makes a note; without content, it starts with its folder's template, if there is one. */
  createNote(opts?: { title?: string; folderId?: string | null; content?: string; focus?: FocusTarget; tie?: NoteTie }): Promise<Note | null>;
  /** The open note's text, from its editor (typed here, or arriving from the server). */
  setContent(id: string, content: string): void;
  /** Keeps text that could not be merged with the server's as a copy of the note, and says so. */
  keepConflict(id: string, text: string): Promise<void>;
  /** A change someone else made, from the live connection. */
  upsertNote(note: Note): void;
  upsertFolder(folder: Folder): void;
  removeNote(id: string): void;
  removeFolder(id: string): void;
  upsertAttachment(a: Attachment): void;
  removeAttachment(id: string): void;
  /** A page of the tree made, changed or deleted here or elsewhere; a board that left the tree is removed. */
  upsertPage(kind: PageKind, page: Board | Calendar | Diagram): void;
  removePage(kind: PageKind, id: string): void;
  createCalendar(name: string, folderId: string | null): Promise<Calendar | null>;
  /** Resolves to an error message, or null when it worked. */
  updateCalendar(id: string, patch: { name?: string; color?: string; folderId?: string | null }): Promise<string | null>;
  deleteCalendar(id: string): Promise<void>;
  openCalendar(id: string | null): void;
  /** Makes a diagram in a folder of the tree and opens it to draw (unless stay). */
  createDiagram(name: string, folderId: string | null, stay?: boolean): Promise<Diagram | null>;
  /** Renames or moves a diagram: null when done, or why not. */
  updateDiagram(id: string, patch: { name?: string; folderId?: string | null }): Promise<string | null>;
  deleteDiagram(id: string): Promise<void>;
  openDiagram(id: string): void;
  toggleCalendar(key: string): void;
  toggleSection(key: string): void;

  /** Uploads images and PDFs where the vault's settings put them for the note (or the folder chosen in the tree);
   * resolves to the ones uploaded. */
  uploadFiles(files: File[], noteId?: string | null): Promise<Attachment[]>;
  /** Uploads files into a folder (null: the root), as dropping them on it in the tree does. */
  uploadInto(files: File[], folderId: string | null): Promise<void>;
  renameAttachment(id: string, name: string): Promise<string | null>;
  moveAttachment(id: string, folderId: string | null): Promise<void>;
  deleteAttachment(id: string): Promise<void>;
  /** Changes some of the vault's settings, keeping the rest. */
  setSettings(patch: Partial<VaultSettings>): Promise<string | null>;
  setShowAttachments(show: boolean): void;
  setShowRoutines(show: boolean): void;
  /** Resolves to an error message, or null when the rename worked. */
  renameNote(id: string, title: string): Promise<string | null>;
  moveNote(id: string, folderId: string | null): Promise<void>;
  deleteNote(id: string): Promise<void>;
  createFolder(name: string, parentId: string | null): Promise<Folder | null>;
  renameFolder(id: string, name: string): Promise<string | null>;
  moveFolder(id: string, parentId: string | null): Promise<void>;
  deleteFolder(id: string): Promise<void>;

  openNote(id: string): void;
  /** Opens the note a [[link]] points to (or the attachment it names), creating the note when it doesn't exist yet. */
  openByTitle(title: string, fromNoteId?: string | null): Promise<void>;
  /** Shows an image over the app, or opens a PDF in a new tab. */
  openAttachment(id: string): void;
  closeImage(): void;
  goBack(): void;
  goForward(): void;
  /** Opens a place and adds it to the back/forward history. */
  go(place: Place): void;
  openBoard(id: string): void;
  openStory(boardId: string, storyId: string): void;
  /** Opens a folder as a project: its notes, boards, calendars and how far along it is. */
  openProject(folderId: string): void;
  /** Opens a page of the guide inside Ink (its first, without one). */
  openGuide(page?: string): void;
  /** Opens a card a link names: a story on its board, or an epic's page. */
  openCard(card: CardRef): void;
  /** Opens an event in the calendar, on a day of it (a routine's next, when none is given). */
  openEvent(event: EventRef, day: Day | null): void;
  editTask(id: string | null): void;
  /** Drops a deleted board from the history, and leaves it if it is open. */
  forgetBoard(id: string): void;

  select(selection: TreeSelection): void;
  setView(view: MainView): void;
  toggleFolder(id: string, open?: boolean): void;
  collapseAll(): void;
  setSidebarOpen(open: boolean): void;
  setSidebarWidth(width: number): void;
  showSidebarTab(tab: SidebarTab): void;
  setRightPanelOpen(open: boolean): void;
  setRightPanelTab(tab: PanelTab): void;
  setGraph(patch: Partial<GraphSettings>): void;
  openSearch(query?: string): void;
  setSearchQuery(query: string): void;
  setSwitcherOpen(open: boolean): void;
  consumeFocus(): void;
  toast(message: string): void;
  dismissToast(id: number): void;
}

const defaultGraph: GraphSettings = {
  mode: "mentions",
  showUnresolved: true,
  showOrphans: true,
  showTags: false,
  colorByFolder: true,
  showAttachments: false,
  repel: 180,
  linkDistance: 70,
};

/** What a vault starts with before its notes load, and what switching vaults goes back to. */
const initialData = {
  status: "loading" as Status,
  loadError: null,
  notes: {},
  folders: {},
  attachments: {},
  boardPages: {},
  calendars: {},
  diagrams: {},
  settings: { attachments: { where: "folder" as const, folder: "Attachments" } },
  saveState: "saved" as SaveState,
  treeSelection: null,
  history: [],
  historyIndex: -1,
  searchQuery: "",
  pendingFocus: null,
  switcherOpen: false,
  focusStoryId: null,
  focusEpicId: null,
  focusEvent: null,
  settingsSection: null,
  activeGuidePage: null,
  editingTaskId: null,
  viewingImageId: null,
};

const defaultLayout = {
  activeNoteId: null,
  activeBoardId: null,
  activeCalendarId: null,
  activeDiagramId: null,
  activeProjectId: null,
  hiddenCalendars: {},
  foldedSections: {},
  view: "today" as MainView,
  expanded: {},
  sidebarOpen: true,
  sidebarWidth: 270,
  sidebarTab: "files" as SidebarTab,
  rightPanelOpen: true,
  rightPanelTab: "links" as PanelTab,
  graph: defaultGraph,
  showAttachments: true,
  showRoutines: true,
};

export const readOnly = "You can read this, not change it";
const chooseShared = "Choose a folder shared with you to edit";

// What the person may do with each part of the open vault. A member's role decides for all of it; a guest has a role
// on each folder and note shared with them, and may not move, rename or delete those themselves. The server checks
// the same (internal/server/shares.go).

/** Whether a note's text and title can be changed. */
export function mayEditNote(id: string, s = useVault.getState()): boolean {
  if (!s.guest) return s.canWrite;
  const folderId = s.notes[id]?.folderId;
  return s.guest.notes[id] === "editor" || (!!folderId && s.guest.folders[folderId] === "editor");
}

/** Whether notes and folders can be made in a folder (null: the root). */
export function mayCreateIn(folderId: string | null, s = useVault.getState()): boolean {
  if (!s.guest) return s.canWrite;
  return !!folderId && s.guest.folders[folderId] === "editor";
}

/** Whether a board, calendar or diagram of the tree can be changed: its contents, its name, where it is. */
export function mayChangePage(kind: PageKind, id: string, s = useVault.getState()): boolean {
  const page = kind === "board" ? s.boardPages[id] : kind === "calendar" ? s.calendars[id] : s.diagrams[id];
  return !!page && mayCreateIn(page.folderId, s);
}

/** Whether a note or folder can be moved, renamed (a folder) or deleted. */
export function mayChange(kind: "note" | "folder", id: string, s = useVault.getState()): boolean {
  if (!s.guest) return s.canWrite;
  if (s.guest.roots.includes(id)) return false;
  return kind === "note" ? mayEditNote(id, s) : s.guest.folders[id] === "editor";
}

/** A place in the back/forward history: "note:<id>", "board:<id>", "today", "calendar" or "graph". */
export type Place = string;
export const notePlace = (id: string): Place => `note:${id}`;
export const boardPlace = (id: string): Place => `board:${id}`;
export const calendarPlace = (id: string): Place => `calendar:${id}`;
export const diagramPlace = (id: string): Place => `diagram:${id}`;
export const projectPlace = (id: string): Place => `project:${id}`;

/** Opens Settings at what is the person's own: theme, notes, clock, keys… */
export function openMySettings() {
  useVault.getState().go("settings");
  useVault.setState({ settingsSection: "Just for you" });
}

/** Whether a place can still be visited: a note in it may have been deleted since. */
export const placeExists = (place: Place, notes: Record<string, Note>) => !place.startsWith("note:") || !!notes[place.slice(5)];

/** What opening a place changes, or null when it can't be opened. */
function placeState(place: Place, notes: Record<string, Note>): Partial<VaultState> | null {
  if (place.startsWith("note:")) return notes[place.slice(5)] ? { view: "editor", activeNoteId: place.slice(5) } : null;
  if (place.startsWith("board:")) return { view: "board", activeBoardId: place.slice(6) };
  if (place.startsWith("calendar:")) return { view: "calendar", activeCalendarId: place.slice(9) };
  if (place.startsWith("diagram:")) return { view: "diagram", activeDiagramId: place.slice(8) };
  if (place.startsWith("project:")) return { view: "project", activeProjectId: place.slice(8) };
  if (place.startsWith("guide:")) return { view: "guide", activeGuidePage: place.slice(6) };
  if (place === "calendar") return { view: "calendar", activeCalendarId: null };
  if (place === "today" || place === "graph" || place === "people" || place === "activity" || place === "settings") return { view: place };
  return null;
}

const lastNote = (history: Place[]) => {
  const place = history.findLast((h) => h.startsWith("note:"));
  return place ? place.slice(5) : null;
};

const byId = <T extends { id: string }>(items: T[]) => Object.fromEntries(items.map((x) => [x.id, x]));

/** Where the vault store keeps each kind of page. */
const pagesKey = { board: "boardPages", calendar: "calendars", diagram: "diagrams" } as const;

function uniqueTitle(notes: Record<string, Note>, base: string): string {
  const taken = new Set(Object.values(notes).map((n) => titleKey(n.title)));
  if (!taken.has(titleKey(base))) return base;
  for (let i = 1; ; i++) if (!taken.has(titleKey(`${base} ${i}`))) return `${base} ${i}`;
}

function uniqueFolderName(folders: Record<string, Folder>, parentId: string | null, base: string, exceptId?: string): string {
  const taken = new Set(
    Object.values(folders)
      .filter((f) => f.parentId === parentId && f.id !== exceptId)
      .map((f) => f.name.toLowerCase()),
  );
  if (!taken.has(base.toLowerCase())) return base;
  for (let i = 1; ; i++) if (!taken.has(`${base} ${i}`.toLowerCase())) return `${base} ${i}`;
}

let loading: Promise<void> | null = null;
let toastSeq = 0;
/** Goes up each time another vault opens: an answer about the vault before is then dropped. */
let generation = 0;
/** Whether the vault open when this is called is still the open one, after an await. */
const sameVault = () => {
  const g = generation;
  return () => g === generation;
};

/** The person and vault whose layout is kept (in localStorage, as ink-layout:<user>:<vault>). */
let layoutScope = "";
const scopedStorage: Storage = {
  get length() {
    return localStorage.length;
  },
  key: (i) => localStorage.key(i),
  clear: () => {},
  getItem: (name) => (layoutScope ? localStorage.getItem(`${name}:${layoutScope}`) : null),
  setItem: (name, value) => layoutScope && localStorage.setItem(`${name}:${layoutScope}`, value),
  removeItem: (name) => layoutScope && localStorage.removeItem(`${name}:${layoutScope}`),
};

/** Loads the layout kept for this person in this vault (after reset, which leaves the defaults). */
export async function openLayout(userId: string, vaultId: string) {
  layoutScope = `${userId}:${vaultId}`;
  await useVault.persist.rehydrate();
}

export const useVault = create<VaultState>()(
  persist(
    (set, get) => {
      /** Puts notes from the API in the store. The open note's text comes from its editor, which the server keeps in
       * step, so the copy here may be older: it is left alone. */
      const mergeNotes = (incoming: Note[]) =>
        set((s) => {
          const notes = { ...s.notes };
          const editing = editingNoteId();
          for (const n of incoming) notes[n.id] = n.id === editing && notes[n.id] ? { ...n, content: notes[n.id].content } : n;
          return { notes, structureVersion: s.structureVersion + 1 };
        });

      /** Takes notes and folders out of the store, with the history that leads to them. */
      const forget = (noteIds: string[], folderIds: string[] = []) =>
        set((s) => {
          const notes = { ...s.notes };
          const folders = { ...s.folders };
          noteIds.forEach((id) => delete notes[id]);
          folderIds.forEach((id) => delete folders[id]);
          const history = s.history.filter((h) => placeExists(h, notes));
          const activeNoteId = s.activeNoteId && notes[s.activeNoteId] ? s.activeNoteId : lastNote(history);
          return { notes, folders, history, historyIndex: history.length - 1, activeNoteId, structureVersion: s.structureVersion + 1 };
        });

      const expandTo = (folderId: string | null) =>
        set((s) => {
          const ids = ancestorsOf(folderId, s.folders);
          return ids.length ? { expanded: { ...s.expanded, ...Object.fromEntries(ids.map((id) => [id, true])) } } : {};
        });

      const fail = (err: unknown) => get().toast(errorMessage(err));

      return {
        status: "loading",
        loadError: null,
        notes: {},
        folders: {},
        attachments: {},
        boardPages: {},
        calendars: {},
        diagrams: {},
        settings: initialData.settings,
        structureVersion: 0,
        saveState: "saved",
        role: "owner",
        canWrite: true,
        guest: null,
        shared: {},

        activeNoteId: null,
        activeBoardId: null,
        activeCalendarId: null,
        activeDiagramId: null,
        activeProjectId: null,
        hiddenCalendars: {},
        foldedSections: {},
        view: "today",
        expanded: {},
        sidebarOpen: true,
        sidebarWidth: 270,
        sidebarTab: "files",
        rightPanelOpen: true,
        rightPanelTab: "links",
        graph: defaultGraph,
        showAttachments: true,
        showRoutines: true,

        treeSelection: null,
        history: [],
        historyIndex: -1,
        searchQuery: "",
        pendingFocus: null,
        switcherOpen: false,
        focusStoryId: null,
        focusEpicId: null,
        focusEvent: null,
        settingsSection: null,
        activeGuidePage: null,
        editingTaskId: null,
        viewingImageId: null,
        toasts: [],

        load() {
          loading ??= (async () => {
            const still = sameVault();
            set({ status: "loading", loadError: null });
            try {
              const [vault, settings, mine] = await Promise.all([api.tree(), api.settings().catch(() => null), useMe.getState().loaded()]);
              if (!still()) return;
              const notes = byId(vault.notes);
              const folders = byId(vault.folders);
              let active = get().activeNoteId;
              if (!active || !notes[active]) {
                active = [...vault.notes].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]?.id ?? null;
              }
              set((s) => ({
                status: "ready",
                notes,
                folders,
                guest: vault.access ?? null,
                shared: Object.fromEntries(vault.shared.map((id) => [id, true as const])),
                attachments: byId(vault.attachments),
                boardPages: byId(vault.boards),
                calendars: byId(vault.calendars),
                diagrams: byId(vault.diagrams),
                settings: settings ?? s.settings,
                structureVersion: s.structureVersion + 1,
                activeNoteId: active,
                ...startingPlace(
                  mine.start,
                  s.view,
                  active,
                  s.activeBoardId,
                  s.activeCalendarId && vault.calendars.some((c) => c.id === s.activeCalendarId) ? s.activeCalendarId : null,
                  s.activeDiagramId && vault.diagrams.some((d) => d.id === s.activeDiagramId) ? s.activeDiagramId : null,
                  s.activeProjectId && folders[s.activeProjectId] ? s.activeProjectId : null,
                ),
              }));
              if (active) {
                expandTo(notes[active].folderId);
                set({ treeSelection: { kind: "note", id: active } });
              }
              // The cards and events links can name, ready for the first [[ typed
              plannerIndex();
            } catch (err) {
              if (still()) set({ status: "error", loadError: errorMessage(err) });
            } finally {
              if (still()) loading = null;
            }
          })();
          return loading;
        },

        async refreshTree() {
          const still = sameVault();
          let vault;
          try {
            vault = await api.tree();
          } catch {
            return; // the tree on screen stays until the next change
          }
          if (!still()) return;
          const incoming = byId(vault.notes);
          const gone = Object.keys(get().notes).filter((id) => !incoming[id]);
          set((s) => ({
            folders: byId(vault.folders),
            attachments: byId(vault.attachments),
            boardPages: byId(vault.boards),
            calendars: byId(vault.calendars),
            diagrams: byId(vault.diagrams),
            structureVersion: s.structureVersion + 1,
            guest: vault.access ?? null,
            shared: Object.fromEntries(vault.shared.map((id) => [id, true as const])),
          }));
          mergeNotes(vault.notes);
          if (gone.length) forget(gone);
        },

        reset(role) {
          generation++;
          loading = null;
          layoutScope = "";
          forgetKeptStates();
          set({ ...initialData, ...defaultLayout, role, canWrite: role === "owner" || role === "editor", guest: null, shared: {} });
        },

        async createNote({ title, folderId = null, content, focus = "title", tie } = {}) {
          if (!mayCreateIn(folderId)) {
            get().toast(get().guest ? chooseShared : readOnly);
            return null;
          }
          const finalTitle = uniqueTitle(get().notes, sanitizeTitle(title ?? "") || "Untitled");
          const template = content === undefined ? templateFor(folderId, get().settings, get().folders) : null;
          const still = sameVault();
          try {
            const note = await api.createNote({ id: newId(), title: finalTitle, folderId, content: content ?? (template ? fillTemplate(template, finalTitle) : ""), tie });
            if (!still()) return null;
            set((s) => ({ notes: { ...s.notes, [note.id]: note }, structureVersion: s.structureVersion + 1 }));
            expandTo(folderId);
            get().openNote(note.id);
            set({ pendingFocus: { id: note.id, target: focus } });
            return note;
          } catch (err) {
            fail(err);
            return null;
          }
        },

        setContent(id, content) {
          const note = get().notes[id];
          if (!note || note.content === content) return;
          set((s) => ({ notes: { ...s.notes, [id]: { ...note, content } } }));
        },

        async keepConflict(id, text) {
          const note = get().notes[id];
          if (!note) return;
          const copy = await get().createNote({ title: `${note.title} (unsaved copy)`, folderId: note.folderId, content: text, focus: "editor" });
          if (copy) get().toast(`Some changes to “${note.title}” could not be merged with others' and are kept in “${copy.title}”`);
        },

        upsertNote: (note) => mergeNotes([note]),
        upsertFolder: (folder) => set((s) => ({ folders: { ...s.folders, [folder.id]: folder }, structureVersion: s.structureVersion + 1 })),
        removeNote: (id) => get().notes[id] && forget([id]),
        upsertAttachment: (a) => set((s) => ({ attachments: { ...s.attachments, [a.id]: a }, structureVersion: s.structureVersion + 1 })),
        removeAttachment: (id) =>
          set((s) => {
            const attachments = { ...s.attachments };
            delete attachments[id];
            return { attachments, structureVersion: s.structureVersion + 1 };
          }),

        upsertPage(kind, page) {
          if (kind === "board" && (page as Board).place !== "tree") return get().removePage("board", page.id);
          const key = pagesKey[kind];
          set((s) => ({ [key]: { ...s[key], [page.id]: page }, structureVersion: s.structureVersion + 1 }));
        },
        removePage(kind, id) {
          const key = pagesKey[kind];
          set((s) => {
            const pages: Record<string, unknown> = { ...s[key] };
            if (!pages[id]) return {};
            delete pages[id];
            return { [key]: pages, structureVersion: s.structureVersion + 1 };
          });
        },

        async createCalendar(name, folderId) {
          if (!mayCreateIn(folderId)) {
            get().toast(readOnly);
            return null;
          }
          const taken = new Set(Object.values(get().calendars).map((c) => c.name.toLowerCase()));
          let unique = name;
          for (let i = 2; taken.has(unique.toLowerCase()); i++) unique = `${name} ${i}`;
          const color = PALETTE[Object.keys(get().calendars).length % PALETTE.length];
          try {
            const cal = await api.createCalendar({ id: newId(), name: unique, color, folderId });
            get().upsertPage("calendar", cal);
            return cal;
          } catch (err) {
            fail(err);
            return null;
          }
        },
        async updateCalendar(id, patch) {
          if (!mayChangePage("calendar", id)) return readOnly;
          try {
            get().upsertPage("calendar", await api.updateCalendar(id, patch));
            return null;
          } catch (err) {
            return errorMessage(err);
          }
        },
        async deleteCalendar(id) {
          if (!mayChangePage("calendar", id)) return get().toast(readOnly);
          try {
            await api.deleteCalendar(id);
          } catch (err) {
            return fail(err);
          }
          get().removePage("calendar", id);
          void queryClient.invalidateQueries({ queryKey: ["events"] });
          set((s) => {
            const history = s.history.filter((h) => h !== calendarPlace(id));
            const leaving = s.activeCalendarId === id;
            return { history, historyIndex: Math.min(s.historyIndex, history.length - 1), activeCalendarId: leaving ? null : s.activeCalendarId };
          });
        },
        openCalendar: (id) => get().go(id ? calendarPlace(id) : "calendar"),

        async createDiagram(name, folderId, stay) {
          if (!mayCreateIn(folderId)) {
            get().toast(readOnly);
            return null;
          }
          const taken = new Set(Object.values(get().diagrams).map((d) => d.name.toLowerCase()));
          let unique = name;
          for (let i = 2; taken.has(unique.toLowerCase()); i++) unique = `${name} ${i}`;
          try {
            const diagram = await api.createDiagram({ id: newId(), name: unique, folderId });
            get().upsertPage("diagram", diagram);
            if (!stay) get().go(diagramPlace(diagram.id));
            return diagram;
          } catch (err) {
            fail(err);
            return null;
          }
        },
        async updateDiagram(id, patch) {
          if (!mayChangePage("diagram", id)) return readOnly;
          try {
            get().upsertPage("diagram", await api.updateDiagram(id, patch));
            return null;
          } catch (err) {
            return errorMessage(err);
          }
        },
        async deleteDiagram(id) {
          if (!mayChangePage("diagram", id)) return get().toast(readOnly);
          try {
            await api.deleteDiagram(id);
          } catch (err) {
            return fail(err);
          }
          get().removePage("diagram", id);
          set((s) => {
            const history = s.history.filter((h) => h !== diagramPlace(id));
            if (s.activeDiagramId !== id || s.view !== "diagram") return { history, historyIndex: Math.min(s.historyIndex, history.length - 1) };
            return { history: history.length ? history : ["today"], historyIndex: 0, view: "today", activeDiagramId: null };
          });
        },
        openDiagram: (id) => get().go(diagramPlace(id)),
        toggleSection: (key) =>
          set((s) => {
            const foldedSections = { ...s.foldedSections };
            if (foldedSections[key]) delete foldedSections[key];
            else foldedSections[key] = true;
            return { foldedSections };
          }),
        toggleCalendar: (key) =>
          set((s) => {
            const hiddenCalendars = { ...s.hiddenCalendars };
            if (hiddenCalendars[key]) delete hiddenCalendars[key];
            else hiddenCalendars[key] = true;
            return { hiddenCalendars };
          }),

        async uploadFiles(files, noteId) {
          const s = get();
          const fromNote = noteId ? (s.notes[noteId]?.folderId ?? null) : currentFolderId();
          let { parentId, path } = placeFor(fromNote, s.settings, s.folders);
          // A guest can only put files in a folder shared with them to edit: the note's own, if the vault's choice is not
          if (s.guest && !mayCreateIn(parentId)) {
            parentId = fromNote;
            path = [];
          }
          if (!mayCreateIn(parentId)) {
            get().toast(get().guest ? chooseShared : readOnly);
            return [];
          }
          // The folders on the way, made when missing
          for (const name of path) {
            const existing = Object.values(get().folders).find((f) => f.parentId === parentId && f.name.toLowerCase() === name.toLowerCase());
            const folder = existing ?? (await get().createFolder(name, parentId));
            if (!folder) return [];
            parentId = folder.id;
          }
          const still = sameVault();
          const uploaded: Attachment[] = [];
          for (const file of files) {
            try {
              const a = await api.upload(file, parentId);
              if (!still()) return uploaded;
              get().upsertAttachment(a);
              uploaded.push(a);
            } catch (err) {
              fail(err);
            }
          }
          expandTo(parentId);
          return uploaded;
        },

        async uploadInto(files, folderId) {
          if (!mayCreateIn(folderId)) return get().toast(get().guest ? chooseShared : readOnly);
          const still = sameVault();
          for (const file of files) {
            try {
              const a = await api.upload(file, folderId);
              if (!still()) return;
              get().upsertAttachment(a);
            } catch (err) {
              fail(err);
            }
          }
          expandTo(folderId);
        },

        async renameAttachment(id, name) {
          const a = get().attachments[id];
          if (!a || !mayCreateIn(a.folderId)) return readOnly;
          if (!name.trim()) return "The name can't be empty";
          await flushEditor();
          try {
            const res = await api.updateAttachment(id, { name });
            get().upsertAttachment(res.attachment);
            mergeNotes(res.updated);
            return null;
          } catch (err) {
            return errorMessage(err);
          }
        },

        async moveAttachment(id, folderId) {
          const a = get().attachments[id];
          if (!a || a.folderId === folderId) return;
          if (!mayCreateIn(a.folderId) || !mayCreateIn(folderId)) return get().toast(readOnly);
          try {
            const res = await api.updateAttachment(id, { folderId });
            get().upsertAttachment(res.attachment);
            expandTo(folderId);
          } catch (err) {
            fail(err);
          }
        },

        async deleteAttachment(id) {
          const a = get().attachments[id];
          if (!a || !mayCreateIn(a.folderId)) return get().toast(readOnly);
          try {
            await api.deleteAttachment(id);
            get().removeAttachment(id);
          } catch (err) {
            fail(err);
          }
        },

        async setSettings(patch) {
          try {
            const { uploadMaxMB: _, ...current } = get().settings;
            const saved = await api.setSettings({ ...current, ...patch });
            set((s) => ({ settings: { ...saved, uploadMaxMB: s.settings.uploadMaxMB } }));
            return null;
          } catch (err) {
            return errorMessage(err);
          }
        },
        setShowAttachments: (showAttachments) => set((s) => ({ showAttachments, structureVersion: s.structureVersion + 1 })),
        setShowRoutines: (showRoutines) => set({ showRoutines }),

        removeFolder(id) {
          const removed = folderWithDescendants(id, get().folders);
          if (!get().folders[id]) return;
          forget(
            Object.values(get().notes)
              .filter((n) => n.folderId && removed.has(n.folderId))
              .map((n) => n.id),
            [...removed],
          );
          set((s) => ({
            attachments: Object.fromEntries(Object.entries(s.attachments).filter(([, a]) => !a.folderId || !removed.has(a.folderId))),
            ...pagesToRoot(s, removed),
          }));
        },

        async renameNote(id, raw) {
          if (!mayEditNote(id)) return readOnly;
          const title = sanitizeTitle(raw);
          const note = get().notes[id];
          if (!note) return null;
          if (!title) return "The title can't be empty";
          if (title === note.title) return null;
          const clash = Object.values(get().notes).find((n) => n.id !== id && titleKey(n.title) === titleKey(title));
          if (clash) return `A note named “${clash.title}” already exists`;
          // Renaming rewrites links in other notes on the server, so it has to have the latest text typed here
          await flushEditor();
          const still = sameVault();
          try {
            const res = await api.updateNote(id, { title });
            if (still()) mergeNotes([res.note, ...res.updated]);
            return null;
          } catch (err) {
            return errorMessage(err);
          }
        },

        async moveNote(id, folderId) {
          if (!mayChange("note", id) || !mayCreateIn(folderId)) return get().toast(readOnly);
          const note = get().notes[id];
          if (!note || note.folderId === folderId) return;
          const still = sameVault();
          try {
            const res = await api.updateNote(id, { folderId });
            if (!still()) return;
            mergeNotes([res.note]);
            expandTo(folderId);
          } catch (err) {
            fail(err);
          }
        },

        async deleteNote(id) {
          if (!mayChange("note", id)) return get().toast(readOnly);
          const still = sameVault();
          try {
            await api.deleteNote(id);
          } catch (err) {
            fail(err);
            return;
          }
          if (!still()) return;
          set((s) => {
            const notes = { ...s.notes };
            delete notes[id];
            const history = s.history.filter((h) => placeExists(h, notes));
            const activeNoteId = s.activeNoteId === id ? lastNote(history) : s.activeNoteId;
            return { notes, history, historyIndex: history.length - 1, activeNoteId, structureVersion: s.structureVersion + 1 };
          });
        },

        async createFolder(rawName, parentId) {
          if (!mayCreateIn(parentId)) {
            get().toast(get().guest ? chooseShared : readOnly);
            return null;
          }
          const name = uniqueFolderName(get().folders, parentId, sanitizeFolderName(rawName) || "New folder");
          const still = sameVault();
          try {
            const folder = await api.createFolder({ id: newId(), name, parentId });
            if (!still()) return null;
            set((s) => ({ folders: { ...s.folders, [folder.id]: folder }, structureVersion: s.structureVersion + 1 }));
            expandTo(parentId);
            return folder;
          } catch (err) {
            fail(err);
            return null;
          }
        },

        async renameFolder(id, raw) {
          if (!mayChange("folder", id)) return readOnly;
          const name = sanitizeFolderName(raw);
          const folder = get().folders[id];
          if (!folder) return null;
          if (!name) return "The name can't be empty";
          if (name === folder.name) return null;
          if (uniqueFolderName(get().folders, folder.parentId, name, id) !== name) return `There's already a folder named “${name}” here`;
          const still = sameVault();
          try {
            const updated = await api.updateFolder(id, { name });
            if (still()) set((s) => ({ folders: { ...s.folders, [id]: updated }, structureVersion: s.structureVersion + 1 }));
            return null;
          } catch (err) {
            return errorMessage(err);
          }
        },

        async moveFolder(id, parentId) {
          if (!mayChange("folder", id) || !mayCreateIn(parentId)) return get().toast(readOnly);
          const { folders } = get();
          const folder = folders[id];
          if (!folder || folder.parentId === parentId) return;
          if (parentId && folderWithDescendants(id, folders).has(parentId)) {
            get().toast("A folder can't go inside itself");
            return;
          }
          const still = sameVault();
          try {
            const updated = await api.updateFolder(id, { parentId });
            if (!still()) return;
            set((s) => ({ folders: { ...s.folders, [id]: updated }, structureVersion: s.structureVersion + 1 }));
            expandTo(parentId);
          } catch (err) {
            fail(err);
          }
        },

        async deleteFolder(id) {
          if (!mayChange("folder", id)) return get().toast(readOnly);
          const removed = folderWithDescendants(id, get().folders);
          const notesInside = Object.values(get().notes).filter((n) => n.folderId && removed.has(n.folderId));
          const still = sameVault();
          try {
            await api.deleteFolder(id);
          } catch (err) {
            fail(err);
            return;
          }
          if (!still()) return;
          set((s) => {
            const folders = { ...s.folders };
            const notes = { ...s.notes };
            removed.forEach((fid) => delete folders[fid]);
            notesInside.forEach((n) => delete notes[n.id]);
            const attachments = Object.fromEntries(Object.entries(s.attachments).filter(([, a]) => !a.folderId || !removed.has(a.folderId)));
            const history = s.history.filter((h) => placeExists(h, notes));
            const activeNoteId = s.activeNoteId && notes[s.activeNoteId] ? s.activeNoteId : lastNote(history);
            return {
              folders,
              notes,
              attachments,
              ...pagesToRoot(s, removed),
              history,
              historyIndex: history.length - 1,
              activeNoteId,
              structureVersion: s.structureVersion + 1,
            };
          });
        },

        openNote(id) {
          const s = get();
          if (!s.notes[id]) return;
          get().go(notePlace(id));
          expandTo(s.notes[id].folderId);
          set({ treeSelection: { kind: "note", id } });
        },

        go(place) {
          const s = get();
          const next = placeState(place, s.notes);
          if (!next) return;
          const history = s.history.slice(0, s.historyIndex + 1);
          if (history.at(-1) !== place) history.push(place);
          set({ ...next, history, historyIndex: history.length - 1 });
        },

        openAttachment(id) {
          const a = get().attachments[id];
          if (!a) return;
          if (isImage(a)) set({ viewingImageId: id });
          else window.open(attachmentUrl(id), "_blank", "noopener");
        },
        closeImage: () => set({ viewingImageId: null }),

        openBoard: (id) => get().go(boardPlace(id)),
        editTask: (editingTaskId) => set({ editingTaskId }),
        openStory(boardId, storyId) {
          get().go(boardPlace(boardId));
          set({ focusStoryId: storyId });
        },

        openProject(folderId) {
          get().go(projectPlace(folderId));
        },

        openGuide(page = "start") {
          get().go(`guide:${page}`);
        },

        openCard(card) {
          get().go(boardPlace(card.boardId));
          set(card.kind === "epic" ? { focusEpicId: card.id } : { focusStoryId: card.id });
        },

        openEvent(event, day) {
          let on = day;
          if (!on) {
            // A routine named by its title alone: the next day it happens, or its first
            const now = todayOf();
            for (let i = 0; i < 400 && !on; i++) if (occurs(event, addDays(now, i))) on = addDays(now, i);
          }
          get().go("calendar");
          set({ focusEvent: { id: event.id, day: on ?? event.day } });
        },

        forgetBoard(id) {
          set((s) => {
            const history = s.history.filter((h) => h !== boardPlace(id));
            const leaving = s.activeBoardId === id;
            return {
              history,
              historyIndex: Math.min(s.historyIndex, history.length - 1),
              activeBoardId: leaving ? null : s.activeBoardId,
              view: leaving && s.view === "board" ? "today" : s.view,
            };
          });
        },

        async openByTitle(title, fromNoteId) {
          const existing = buildTitleIndex(Object.values(get().notes)).get(titleKey(title));
          if (existing) return get().openNote(existing.id);
          const file = Object.values(get().attachments).find((a) => a.name.toLowerCase() === title.toLowerCase());
          if (file) return get().openAttachment(file.id);
          // A board or calendar of the tree by its name
          const board = Object.values(get().boardPages).find((b) => b.name.toLowerCase() === title.toLowerCase());
          if (board) return get().openBoard(board.id);
          const calendar = Object.values(get().calendars).find((c) => c.name.toLowerCase() === title.toLowerCase());
          if (calendar) return get().openCalendar(calendar.id);
          const diagram = Object.values(get().diagrams).find((d) => d.name.toLowerCase() === title.toLowerCase());
          if (diagram) return get().openDiagram(diagram.id);
          // A card by its key, an event by its title and day
          const planner = plannerTarget(title);
          if (planner?.kind === "card") return get().openCard(planner.card);
          if (planner?.kind === "event") return get().openEvent(planner.event, planner.day);
          if (!mayCreateIn(fromNoteId ? (get().notes[fromNoteId]?.folderId ?? null) : null)) {
            return get().toast(`There is no note named “${title}” ${get().guest ? "shared with you" : "in this vault"} yet`);
          }
          const folderId = fromNoteId ? (get().notes[fromNoteId]?.folderId ?? null) : null;
          await get().createNote({ title, folderId, focus: "editor" });
        },

        goBack() {
          const s = get();
          let i = s.historyIndex - 1;
          while (i >= 0 && !placeState(s.history[i], s.notes)) i--;
          if (i >= 0) set({ ...placeState(s.history[i], s.notes), historyIndex: i });
        },

        goForward() {
          const s = get();
          let i = s.historyIndex + 1;
          while (i < s.history.length && !placeState(s.history[i], s.notes)) i++;
          if (i < s.history.length) set({ ...placeState(s.history[i], s.notes), historyIndex: i });
        },

        setView(view) {
          const s = get();
          if (view === "editor") return s.activeNoteId ? s.go(notePlace(s.activeNoteId)) : set({ view });
          if (view === "board") return s.activeBoardId ? s.go(boardPlace(s.activeBoardId)) : set({ view: "today" });
          s.go(view);
        },
        select: (treeSelection) => set({ treeSelection }),
        toggleFolder: (id, open) => set((s) => ({ expanded: { ...s.expanded, [id]: open ?? !s.expanded[id] } })),
        collapseAll: () => set({ expanded: {} }),
        setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
        setSidebarWidth: (width) => set({ sidebarWidth: Math.round(Math.min(520, Math.max(200, width))) }),
        showSidebarTab: (tab) => set((s) => (s.sidebarOpen && s.sidebarTab === tab ? { sidebarOpen: false } : { sidebarOpen: true, sidebarTab: tab })),
        setRightPanelOpen: (rightPanelOpen) => set({ rightPanelOpen }),
        setRightPanelTab: (rightPanelTab) => set({ rightPanelTab, rightPanelOpen: true }),
        setGraph: (patch) => set((s) => ({ graph: { ...s.graph, ...patch } })),
        openSearch: (query) => set((s) => ({ sidebarOpen: true, sidebarTab: "search", searchQuery: query ?? s.searchQuery })),
        setSearchQuery: (searchQuery) => set({ searchQuery }),
        setSwitcherOpen: (switcherOpen) => set({ switcherOpen }),
        consumeFocus: () => set({ pendingFocus: null }),

        toast(message) {
          const id = ++toastSeq;
          set((s) => ({ toasts: [...s.toasts, { id, message }] }));
          setTimeout(() => get().dismissToast(id), 5000);
        },
        dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
      };
    },
    {
      name: "ink-layout",
      version: 1,
      // Each person has a layout in each vault: openLayout loads it once both are known
      skipHydration: true,
      storage: createJSONStorage(() => scopedStorage),
      partialize: (s) => ({
        activeNoteId: s.activeNoteId,
        activeBoardId: s.activeBoardId,
        activeCalendarId: s.activeCalendarId,
        activeDiagramId: s.activeDiagramId,
        activeProjectId: s.activeProjectId,
        hiddenCalendars: s.hiddenCalendars,
        view: s.view,
        expanded: s.expanded,
        sidebarOpen: s.sidebarOpen,
        sidebarWidth: s.sidebarWidth,
        sidebarTab: s.sidebarTab,
        rightPanelOpen: s.rightPanelOpen,
        rightPanelTab: s.rightPanelTab,
        graph: s.graph,
        showAttachments: s.showAttachments,
        showRoutines: s.showRoutines,
        foldedSections: s.foldedSections,
      }),
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<VaultState>;
        return { ...current, ...p, graph: { ...current.graph, ...p.graph } };
      },
    },
  ),
);

/** Boards, calendars and diagrams in deleted folders: the server moved them to the root. */
function pagesToRoot(s: VaultState, removed: Set<string>): Pick<VaultState, "boardPages" | "calendars" | "diagrams"> {
  const move = <T extends { folderId: string | null }>(pages: Record<string, T>) =>
    Object.fromEntries(Object.entries(pages).map(([id, p]) => [id, p.folderId && removed.has(p.folderId) ? { ...p, folderId: null } : p]));
  return { boardPages: move(s.boardPages), calendars: move(s.calendars), diagrams: move(s.diagrams) };
}

/** The history a session starts with: what the person chose to start on, or the screen that was open last time. */
function startingPlace(
  start: StartScreen,
  view: MainView,
  noteId: string | null,
  boardId: string | null,
  calendarId: string | null,
  diagramId: string | null,
  projectId: string | null = null,
): Pick<VaultState, "view" | "history" | "historyIndex" | "activeCalendarId"> {
  if (start === "today" || start === "calendar") return { view: start, history: [start], historyIndex: 0, activeCalendarId: null };
  if (start === "note") view = "editor";
  const place =
    view === "editor"
      ? noteId && notePlace(noteId)
      : view === "board"
        ? boardId && boardPlace(boardId)
        : view === "diagram"
          ? diagramId && diagramPlace(diagramId)
          : view === "project"
            ? projectId && projectPlace(projectId)
          : view === "calendar" && calendarId
            ? calendarPlace(calendarId)
            : view;
  if (!place) return { view: noteId ? "editor" : "today", history: noteId ? [notePlace(noteId)] : ["today"], historyIndex: 0, activeCalendarId: null };
  return { view, history: [place], historyIndex: 0, activeCalendarId: calendarId };
}

/**
 * The folder new notes and folders go into, as in a code editor: the folder chosen in the tree, or the folder of the
 * note chosen there (opening a note chooses it). With nothing chosen, the root of the vault.
 */
export function currentFolderId(): string | null {
  const { treeSelection: sel, folders, notes } = useVault.getState();
  if (!sel) return null;
  if (sel.kind === "folder") return folders[sel.id] ? sel.id : null;
  if (sel.kind === "file") return useVault.getState().attachments[sel.id]?.folderId ?? null;
  if (sel.kind === "board") return useVault.getState().boardPages[sel.id]?.folderId ?? null;
  if (sel.kind === "calendar") return useVault.getState().calendars[sel.id]?.folderId ?? null;
  if (sel.kind === "diagram") return useVault.getState().diagrams[sel.id]?.folderId ?? null;
  return notes[sel.id]?.folderId ?? null;
}
