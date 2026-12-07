// Areas, tasks, events and boards: read with react-query, changed through the functions below. Changes show at once
// (the cached lists are updated before the server answers) and are put right by a refetch if the server disagrees.
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api, errorMessage, type StoryPatch, type TaskPatch } from "../lib/api";
import { newId } from "../lib/folders";
import { queryClient } from "../lib/query";
import type { Area, Board, BoardDetail, CalendarEvent, Day, Epic, Story, Task } from "../lib/types";
import { useVault } from "./vault";

export const keys = {
  areas: ["areas"] as const,
  tasks: (from: Day, to: Day) => ["tasks", from, to] as const,
  events: (from: Day, to: Day) => ["events", from, to] as const,
  boards: ["boards"] as const,
  board: (id: string) => ["board", id] as const,
  due: (from: Day, to: Day) => ["due", from, to] as const,
};

export const useAreas = () => useQuery({ queryKey: keys.areas, queryFn: api.areas });
export const useTasks = (from: Day, to: Day) =>
  useQuery({ queryKey: keys.tasks(from, to), queryFn: () => api.tasks(from, to), placeholderData: keepPreviousData });
export const useEvents = (from: Day, to: Day) =>
  useQuery({ queryKey: keys.events(from, to), queryFn: () => api.events(from, to), placeholderData: keepPreviousData });
export const useBoards = () => useQuery({ queryKey: keys.boards, queryFn: api.boards });
export const useBoard = (id: string | null) =>
  useQuery({ queryKey: keys.board(id ?? ""), queryFn: () => api.board(id!), enabled: !!id });
export const useDueStories = (from: Day, to: Day) =>
  useQuery({ queryKey: keys.due(from, to), queryFn: () => api.dueStories(from, to), placeholderData: keepPreviousData });

/** Runs a change against the server; on failure says why and refetches what it touched, undoing the optimistic copy. */
async function attempt<T>(work: () => Promise<T>, touched: readonly (readonly unknown[])[]): Promise<T | null> {
  try {
    return await work();
  } catch (err) {
    useVault.getState().toast(errorMessage(err));
    return null;
  } finally {
    for (const queryKey of touched) void queryClient.invalidateQueries({ queryKey });
  }
}

/** Applies fn to every cached list under a key prefix, such as every range of tasks. */
function editLists<T>(prefix: string, fn: (list: T[]) => T[]) {
  queryClient.setQueriesData<T[]>({ queryKey: [prefix] }, (list) => (list ? fn(list) : list));
}

const replace = <T extends { id: string }>(item: T) => (list: T[]) => list.map((x) => (x.id === item.id ? item : x));
const without = (id: string) => <T extends { id: string }>(list: T[]) => list.filter((x) => x.id !== id);

// ---- Areas ----

export const AREA_COLORS = ["#4aaeaf", "#d4707f", "#c98f7e", "#c9a66e", "#9aa58c", "#8fa3b8", "#9b9fc4", "#b38fa8"];

export async function createArea(name: string, color: string): Promise<Area | null> {
  const area = await attempt(() => api.createArea({ id: newId(), name, color }), [keys.areas]);
  if (area) queryClient.setQueryData<Area[]>(keys.areas, (list) => [...(list ?? []), area]);
  return area;
}

export async function updateArea(area: Area, patch: Partial<Pick<Area, "name" | "color" | "position">>): Promise<string | null> {
  queryClient.setQueryData<Area[]>(keys.areas, (list) => list?.map((a) => (a.id === area.id ? { ...a, ...patch } : a)));
  try {
    await api.updateArea(area.id, patch);
    return null;
  } catch (err) {
    return errorMessage(err);
  } finally {
    void queryClient.invalidateQueries({ queryKey: keys.areas });
  }
}

export async function deleteArea(area: Area) {
  queryClient.setQueryData<Area[]>(keys.areas, (list) => list?.filter((a) => a.id !== area.id));
  editLists<Task>("tasks", (list) => list.map((t) => (t.areaId === area.id ? { ...t, areaId: null } : t)));
  await attempt(() => api.deleteArea(area.id), [keys.areas, ["tasks"], ["events"], keys.boards]);
}

// ---- Tasks ----

export async function createTask(input: Pick<Task, "title" | "areaId" | "day" | "repeat">) {
  const now = new Date().toISOString();
  const draft: Task = { id: newId(), doneOn: null, checks: [], position: Date.now(), createdAt: now, updatedAt: now, ...input };
  editLists<Task>("tasks", (list) => [...list, draft]);
  const saved = await attempt(() => api.createTask(draft), [["tasks"]]);
  if (saved) editLists<Task>("tasks", replace(saved));
}

export async function updateTask(task: Task, patch: TaskPatch) {
  editLists<Task>("tasks", replace({ ...task, ...patch }));
  await attempt(() => api.updateTask(task.id, patch), [["tasks"]]);
}

export async function setTaskDone(task: Task, day: Day, done: boolean) {
  const checks = done ? [...new Set([...task.checks, day])].sort() : task.checks.filter((d) => d !== day);
  const next = task.repeat ? { ...task, checks } : { ...task, doneOn: done ? day : null };
  editLists<Task>("tasks", replace(next));
  await attempt(() => api.setTaskDone(task.id, day, done), [["tasks"]]);
}

export async function deleteTask(task: Task) {
  editLists<Task>("tasks", without(task.id));
  await attempt(() => api.deleteTask(task.id), [["tasks"]]);
}

// ---- Events ----

export async function createEvent(input: Omit<CalendarEvent, "id">) {
  const draft: CalendarEvent = { id: newId(), ...input };
  editLists<CalendarEvent>("events", (list) => [...list, draft]);
  await attempt(() => api.createEvent(draft), [["events"]]);
}

export async function updateEvent(event: CalendarEvent, patch: Partial<Omit<CalendarEvent, "id">>) {
  editLists<CalendarEvent>("events", replace({ ...event, ...patch }));
  await attempt(() => api.updateEvent(event.id, patch), [["events"]]);
}

export async function deleteEvent(event: CalendarEvent) {
  editLists<CalendarEvent>("events", without(event.id));
  await attempt(() => api.deleteEvent(event.id), [["events"]]);
}

// ---- Boards ----

export async function createBoard(name: string, areaId: string | null): Promise<Board | null> {
  const board = await attempt(() => api.createBoard({ id: newId(), name, areaId }), [keys.boards]);
  if (board) {
    queryClient.setQueryData<Board[]>(keys.boards, (list) => [...(list ?? []), board]);
    useVault.getState().openBoard(board.id);
  }
  return board;
}

export async function updateBoard(board: Board, patch: { name?: string; areaId?: string | null }): Promise<string | null> {
  try {
    await api.updateBoard(board.id, patch);
    return null;
  } catch (err) {
    return errorMessage(err);
  } finally {
    void queryClient.invalidateQueries({ queryKey: keys.boards });
    void queryClient.invalidateQueries({ queryKey: keys.board(board.id) });
  }
}

export async function deleteBoard(board: Board) {
  queryClient.setQueryData<Board[]>(keys.boards, (list) => list?.filter((b) => b.id !== board.id));
  useVault.getState().forgetBoard(board.id);
  await attempt(() => api.deleteBoard(board.id), [keys.boards, ["due"]]);
}

/** Changes the cached copy of one board, then asks the server; the board is fetched again either way. */
async function onBoard<T>(boardId: string, edit: (d: BoardDetail) => BoardDetail, work: () => Promise<T>) {
  queryClient.setQueryData<BoardDetail>(keys.board(boardId), (d) => (d ? edit(d) : d));
  return attempt(work, [keys.board(boardId), ["due"]]);
}

export const addColumn = (boardId: string, name: string) => {
  const id = newId();
  return onBoard(
    boardId,
    (d) => ({ ...d, columns: [...d.columns, { id, boardId, name, position: (d.columns.at(-1)?.position ?? 0) + 1 }] }),
    () => api.createColumn(boardId, { id, name }),
  );
};

export const renameColumn = (boardId: string, id: string, name: string) =>
  onBoard(boardId, (d) => ({ ...d, columns: d.columns.map((c) => (c.id === id ? { ...c, name } : c)) }), () => api.updateColumn(id, { name }));

export const moveColumn = (boardId: string, id: string, position: number) =>
  onBoard(
    boardId,
    (d) => ({ ...d, columns: d.columns.map((c) => (c.id === id ? { ...c, position } : c)).sort((a, b) => a.position - b.position) }),
    () => api.updateColumn(id, { position }),
  );

export const deleteColumn = (boardId: string, id: string) =>
  onBoard(boardId, (d) => ({ ...d, columns: d.columns.filter((c) => c.id !== id) }), () => api.deleteColumn(id));

export const addEpic = (boardId: string, title: string, color: string) => {
  const epic: Epic = { id: newId(), boardId, title, color, description: "" };
  return onBoard(boardId, (d) => ({ ...d, epics: [...d.epics, epic] }), () => api.createEpic(boardId, epic));
};

export const updateEpic = (boardId: string, id: string, patch: { title?: string; color?: string; description?: string }) =>
  onBoard(boardId, (d) => ({ ...d, epics: d.epics.map((e) => (e.id === id ? { ...e, ...patch } : e)) }), () => api.updateEpic(id, patch));

export const deleteEpic = (boardId: string, id: string) =>
  onBoard(
    boardId,
    (d) => ({ ...d, epics: d.epics.filter((e) => e.id !== id), stories: d.stories.map((s) => (s.epicId === id ? { ...s, epicId: null } : s)) }),
    () => api.deleteEpic(id),
  );

export function addStory(boardId: string, input: Pick<Story, "columnId" | "title"> & Partial<Pick<Story, "epicId" | "dueOn">>) {
  const now = new Date().toISOString();
  const story: Story = { id: newId(), boardId, epicId: null, description: "", dueOn: null, position: Date.now(), createdAt: now, updatedAt: now, ...input };
  return onBoard(boardId, (d) => ({ ...d, stories: [...d.stories, story] }), () => api.createStory(boardId, story));
}

export const updateStory = (story: Story, patch: StoryPatch) =>
  onBoard(story.boardId, (d) => ({ ...d, stories: d.stories.map((s) => (s.id === story.id ? { ...s, ...patch } : s)) }), () =>
    api.updateStory(story.id, patch),
  );

export const deleteStory = (story: Story) =>
  onBoard(story.boardId, (d) => ({ ...d, stories: d.stories.filter((s) => s.id !== story.id) }), () => api.deleteStory(story.id));

/** A position between two neighbours, for dropping something between them. */
export function between(before: number | undefined, after: number | undefined): number {
  if (before === undefined && after === undefined) return 1;
  if (before === undefined) return after! - 1;
  if (after === undefined) return before + 1;
  return (before + after) / 2;
}
