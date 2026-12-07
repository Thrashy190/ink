import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { api, errorMessage } from "../lib/api";
import { Autosaver, type SaveState } from "../lib/autosave";
import { ancestorsOf, folderWithDescendants, newId } from "../lib/folders";
import { buildTitleIndex } from "../lib/links";
import { sanitizeFolderName, sanitizeTitle, titleKey } from "../lib/markdown";
import type { Folder, GraphSettings, MainView, Note, PanelTab, SidebarTab } from "../lib/types";

type Status = "loading" | "ready" | "error";

export interface Toast {
  id: number;
  message: string;
}

export type FocusTarget = "title" | "editor";

interface VaultState {
  // Data, loaded from the API
  status: Status;
  loadError: string | null;
  notes: Record<string, Note>;
  folders: Record<string, Folder>;
  /** Goes up whenever notes or folders are created, renamed, moved or deleted (not on typing). */
  structureVersion: number;
  saveState: SaveState;

  // Layout and navigation, kept in localStorage
  activeNoteId: string | null;
  activeBoardId: string | null;
  view: MainView;
  expanded: Record<string, boolean>;
  sidebarOpen: boolean;
  sidebarWidth: number;
  sidebarTab: SidebarTab;
  rightPanelOpen: boolean;
  rightPanelTab: PanelTab;
  graph: GraphSettings;

  // Session only
  history: Place[];
  historyIndex: number;
  searchQuery: string;
  pendingFocus: { id: string; target: FocusTarget } | null;
  switcherOpen: boolean;
  /** A story the board view should open once it shows. */
  focusStoryId: string | null;
  /** The task whose details dialog is open. It stays open even if a change moves the task off the list. */
  editingTaskId: string | null;
  toasts: Toast[];

  load(): Promise<void>;
  createNote(opts?: { title?: string; folderId?: string | null; content?: string; focus?: FocusTarget }): Promise<Note | null>;
  updateContent(id: string, content: string): void;
  /** Resolves to an error message, or null when the rename worked. */
  renameNote(id: string, title: string): Promise<string | null>;
  moveNote(id: string, folderId: string | null): Promise<void>;
  deleteNote(id: string): Promise<void>;
  createFolder(name: string, parentId: string | null): Promise<Folder | null>;
  renameFolder(id: string, name: string): Promise<string | null>;
  moveFolder(id: string, parentId: string | null): Promise<void>;
  deleteFolder(id: string): Promise<void>;

  openNote(id: string): void;
  /** Opens the note a [[link]] points to, creating it when it doesn't exist yet. */
  openByTitle(title: string, fromNoteId?: string | null): Promise<void>;
  goBack(): void;
  goForward(): void;
  /** Opens a place and adds it to the back/forward history. */
  go(place: Place): void;
  openBoard(id: string): void;
  openStory(boardId: string, storyId: string): void;
  editTask(id: string | null): void;
  /** Drops a deleted board from the history, and leaves it if it is open. */
  forgetBoard(id: string): void;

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
  repel: 180,
  linkDistance: 70,
};

/** A place in the back/forward history: "note:<id>", "board:<id>", "today", "calendar" or "graph". */
export type Place = string;
export const notePlace = (id: string): Place => `note:${id}`;
export const boardPlace = (id: string): Place => `board:${id}`;

/** Whether a place can still be visited: a note in it may have been deleted since. */
export const placeExists = (place: Place, notes: Record<string, Note>) => !place.startsWith("note:") || !!notes[place.slice(5)];

/** What opening a place changes, or null when it can't be opened. */
function placeState(place: Place, notes: Record<string, Note>): Partial<VaultState> | null {
  if (place.startsWith("note:")) return notes[place.slice(5)] ? { view: "editor", activeNoteId: place.slice(5) } : null;
  if (place.startsWith("board:")) return { view: "board", activeBoardId: place.slice(6) };
  if (place === "today" || place === "calendar" || place === "graph" || place === "people") return { view: place };
  return null;
}

const lastNote = (history: Place[]) => {
  const place = history.findLast((h) => h.startsWith("note:"));
  return place ? place.slice(5) : null;
};

const byId = <T extends { id: string }>(items: T[]) => Object.fromEntries(items.map((x) => [x.id, x]));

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

export const autosaver = new Autosaver(
  (saveState) => useVault.setState({ saveState }),
  // Only the timestamp comes back: the text may have changed again while the request was out.
  (saved) =>
    useVault.setState((s) => (s.notes[saved.id] ? { notes: { ...s.notes, [saved.id]: { ...s.notes[saved.id], updatedAt: saved.updatedAt } } } : {})),
);

export const useVault = create<VaultState>()(
  persist(
    (set, get) => {
      /** Puts notes from the API in the store, keeping local text that hasn't been saved yet. */
      const mergeNotes = (incoming: Note[]) =>
        set((s) => {
          const notes = { ...s.notes };
          for (const n of incoming) notes[n.id] = autosaver.hasPending(n.id) && notes[n.id] ? { ...n, content: notes[n.id].content } : n;
          return { notes, structureVersion: s.structureVersion + 1 };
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
        structureVersion: 0,
        saveState: "saved",

        activeNoteId: null,
        activeBoardId: null,
        view: "today",
        expanded: {},
        sidebarOpen: true,
        sidebarWidth: 270,
        sidebarTab: "files",
        rightPanelOpen: true,
        rightPanelTab: "links",
        graph: defaultGraph,

        history: [],
        historyIndex: -1,
        searchQuery: "",
        pendingFocus: null,
        switcherOpen: false,
        focusStoryId: null,
        editingTaskId: null,
        toasts: [],

        load() {
          loading ??= (async () => {
            set({ status: "loading", loadError: null });
            try {
              const vault = await api.vault();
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
                structureVersion: s.structureVersion + 1,
                activeNoteId: active,
                ...startingPlace(s.view, active, s.activeBoardId),
              }));
              if (active) expandTo(notes[active].folderId);
            } catch (err) {
              set({ status: "error", loadError: errorMessage(err) });
            } finally {
              loading = null;
            }
          })();
          return loading;
        },

        async createNote({ title, folderId = null, content = "", focus = "title" } = {}) {
          const finalTitle = uniqueTitle(get().notes, sanitizeTitle(title ?? "") || "Untitled");
          try {
            const note = await api.createNote({ id: newId(), title: finalTitle, folderId, content });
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

        updateContent(id, content) {
          const note = get().notes[id];
          if (!note || note.content === content) return;
          set((s) => ({ notes: { ...s.notes, [id]: { ...note, content } } }));
          autosaver.schedule(id, content);
        },

        async renameNote(id, raw) {
          const title = sanitizeTitle(raw);
          const note = get().notes[id];
          if (!note) return null;
          if (!title) return "The title can't be empty";
          if (title === note.title) return null;
          const clash = Object.values(get().notes).find((n) => n.id !== id && titleKey(n.title) === titleKey(title));
          if (clash) return `A note named “${clash.title}” already exists`;
          // Renaming rewrites links in other notes on the server, so it has to see their latest text.
          await autosaver.flushAll();
          try {
            const res = await api.updateNote(id, { title });
            mergeNotes([res.note, ...res.updated]);
            return null;
          } catch (err) {
            return errorMessage(err);
          }
        },

        async moveNote(id, folderId) {
          const note = get().notes[id];
          if (!note || note.folderId === folderId) return;
          try {
            const res = await api.updateNote(id, { folderId });
            mergeNotes([res.note]);
            expandTo(folderId);
          } catch (err) {
            fail(err);
          }
        },

        async deleteNote(id) {
          autosaver.discard(id);
          try {
            await api.deleteNote(id);
          } catch (err) {
            fail(err);
            return;
          }
          set((s) => {
            const notes = { ...s.notes };
            delete notes[id];
            const history = s.history.filter((h) => placeExists(h, notes));
            const activeNoteId = s.activeNoteId === id ? lastNote(history) : s.activeNoteId;
            return { notes, history, historyIndex: history.length - 1, activeNoteId, structureVersion: s.structureVersion + 1 };
          });
        },

        async createFolder(rawName, parentId) {
          const name = uniqueFolderName(get().folders, parentId, sanitizeFolderName(rawName) || "New folder");
          try {
            const folder = await api.createFolder({ id: newId(), name, parentId });
            set((s) => ({ folders: { ...s.folders, [folder.id]: folder }, structureVersion: s.structureVersion + 1 }));
            expandTo(parentId);
            return folder;
          } catch (err) {
            fail(err);
            return null;
          }
        },

        async renameFolder(id, raw) {
          const name = sanitizeFolderName(raw);
          const folder = get().folders[id];
          if (!folder) return null;
          if (!name) return "The name can't be empty";
          if (name === folder.name) return null;
          if (uniqueFolderName(get().folders, folder.parentId, name, id) !== name) return `There's already a folder named “${name}” here`;
          try {
            const updated = await api.updateFolder(id, { name });
            set((s) => ({ folders: { ...s.folders, [id]: updated }, structureVersion: s.structureVersion + 1 }));
            return null;
          } catch (err) {
            return errorMessage(err);
          }
        },

        async moveFolder(id, parentId) {
          const { folders } = get();
          const folder = folders[id];
          if (!folder || folder.parentId === parentId) return;
          if (parentId && folderWithDescendants(id, folders).has(parentId)) {
            get().toast("A folder can't go inside itself");
            return;
          }
          try {
            const updated = await api.updateFolder(id, { parentId });
            set((s) => ({ folders: { ...s.folders, [id]: updated }, structureVersion: s.structureVersion + 1 }));
            expandTo(parentId);
          } catch (err) {
            fail(err);
          }
        },

        async deleteFolder(id) {
          const removed = folderWithDescendants(id, get().folders);
          const notesInside = Object.values(get().notes).filter((n) => n.folderId && removed.has(n.folderId));
          notesInside.forEach((n) => autosaver.discard(n.id));
          try {
            await api.deleteFolder(id);
          } catch (err) {
            fail(err);
            return;
          }
          set((s) => {
            const folders = { ...s.folders };
            const notes = { ...s.notes };
            removed.forEach((fid) => delete folders[fid]);
            notesInside.forEach((n) => delete notes[n.id]);
            const history = s.history.filter((h) => placeExists(h, notes));
            const activeNoteId = s.activeNoteId && notes[s.activeNoteId] ? s.activeNoteId : lastNote(history);
            return { folders, notes, history, historyIndex: history.length - 1, activeNoteId, structureVersion: s.structureVersion + 1 };
          });
        },

        openNote(id) {
          const s = get();
          if (!s.notes[id]) return;
          get().go(notePlace(id));
          expandTo(s.notes[id].folderId);
        },

        go(place) {
          const s = get();
          const next = placeState(place, s.notes);
          if (!next) return;
          const history = s.history.slice(0, s.historyIndex + 1);
          if (history.at(-1) !== place) history.push(place);
          set({ ...next, history, historyIndex: history.length - 1 });
        },

        openBoard: (id) => get().go(boardPlace(id)),
        editTask: (editingTaskId) => set({ editingTaskId }),
        openStory(boardId, storyId) {
          get().go(boardPlace(boardId));
          set({ focusStoryId: storyId });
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
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({
        activeNoteId: s.activeNoteId,
        activeBoardId: s.activeBoardId,
        view: s.view,
        expanded: s.expanded,
        sidebarOpen: s.sidebarOpen,
        sidebarWidth: s.sidebarWidth,
        sidebarTab: s.sidebarTab,
        rightPanelOpen: s.rightPanelOpen,
        rightPanelTab: s.rightPanelTab,
        graph: s.graph,
      }),
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<VaultState>;
        return { ...current, ...p, graph: { ...current.graph, ...p.graph } };
      },
    },
  ),
);

/** The history a session starts with: the screen that was open last time. */
function startingPlace(view: MainView, noteId: string | null, boardId: string | null): Pick<VaultState, "view" | "history" | "historyIndex"> {
  const place = view === "editor" ? (noteId ? notePlace(noteId) : null) : view === "board" ? (boardId ? boardPlace(boardId) : null) : view;
  if (!place) return { view: noteId ? "editor" : "today", history: noteId ? [notePlace(noteId)] : ["today"], historyIndex: 0 };
  return { view, history: [place], historyIndex: 0 };
}

/** The folder new notes go into: the one holding the open note. */
export function currentFolderId(): string | null {
  const s = useVault.getState();
  return s.activeNoteId ? (s.notes[s.activeNoteId]?.folderId ?? null) : null;
}
