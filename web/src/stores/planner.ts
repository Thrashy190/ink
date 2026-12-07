// Areas, tasks, events and boards: read with react-query, changed through the functions below. Changes show at once
// (the cached lists are updated before the server answers) and are put right by a refetch if the server disagrees.
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { shownEvent } from "../lib/calendars";
import { PALETTE } from "../lib/palette";
import { api, errorMessage, type StoryPatch, type TaskPatch } from "../lib/api";
import { newId } from "../lib/folders";
import { queryClient } from "../lib/query";
import { addDays, today as todayOf } from "../lib/dates";
import type { Area, Board, BoardDetail, CalendarEvent, ChecklistItem, ColumnCategory, Day, DueStory, Epic, RoutineScope, Story, Task } from "../lib/types";
import { useVault } from "./vault";

export const keys = {
  areas: ["areas"] as const,
  tasks: (from: Day, to: Day) => ["tasks", from, to] as const,
  events: (from: Day, to: Day) => ["events", from, to] as const,
  boards: ["boards"] as const,
  board: (id: string) => ["board", id] as const,
  due: (from: Day, to: Day) => ["due", from, to] as const,
  log: (day: Day) => ["log", day] as const,
  // Under "due", so that what changes stories due changes these too
  todayStories: (day: Day) => ["due", "today", day] as const,
};

export const useAreas = () => useQuery({ queryKey: keys.areas, queryFn: api.areas });
export const useTasks = (from: Day, to: Day) =>
  useQuery({ queryKey: keys.tasks(from, to), queryFn: () => api.tasks(from, to), placeholderData: keepPreviousData });
export const useEvents = (from: Day, to: Day) =>
  useQuery({ queryKey: keys.events(from, to), queryFn: () => api.events(from, to), placeholderData: keepPreviousData });
/** The events between from and to that show where the person is: on a calendar page, its own; elsewhere, those of
 * every calendar not hidden. */
export function useShownEvents(from: Day, to: Day): CalendarEvent[] | undefined {
  const data = useEvents(from, to).data;
  const page = useVault((s) => (s.view === "calendar" ? s.activeCalendarId : null));
  const hidden = useVault((s) => s.hiddenCalendars);
  return useMemo(() => data?.filter((e) => shownEvent(e, page, hidden)), [data, page, hidden]);
}
export const useBoards = () => useQuery({ queryKey: keys.boards, queryFn: api.boards });
export const useBoard = (id: string | null) =>
  useQuery({ queryKey: keys.board(id ?? ""), queryFn: () => api.board(id!), enabled: !!id });
/** The stories in progress or due by day, for Today. */
export const useTodayStories = (day: Day, enabled: boolean) =>
  useQuery({ queryKey: keys.todayStories(day), queryFn: () => api.todayStories(day), enabled });

/** What was done on a day. */
export const useLog = (day: Day) => useQuery({ queryKey: keys.log(day), queryFn: () => api.log(day) });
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

export const AREA_COLORS = PALETTE;

/** A card's key, as Jira's: WEB-12; for one just made, whose number the server has not given yet, the board's key. */
export const cardKey = (boardKey: string, number: number) => (number > 0 ? `${boardKey}-${number}` : boardKey);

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
  const draft: Task = { id: newId(), doneOn: null, until: null, checks: [], items: [], position: Date.now(), createdAt: now, updatedAt: now, ...input };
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
  await attempt(() => api.setTaskDone(task.id, day, done), [["tasks"], ["log"]]);
}

export async function deleteTask(task: Task) {
  editLists<Task>("tasks", without(task.id));
  await attempt(() => api.deleteTask(task.id), [["tasks"]]);
}

// ---- Events ----

export async function createEvent(input: Omit<CalendarEvent, "id" | "checks" | "skips" | "seriesId" | "seriesDay">) {
  const draft: CalendarEvent = { id: newId(), checks: [], skips: [], seriesId: null, seriesDay: null, ...input };
  editLists<CalendarEvent>("events", (list) => [...list, draft]);
  await attempt(() => api.createEvent(draft), [["events"]]);
}

export async function updateEvent(event: CalendarEvent, patch: Partial<Omit<CalendarEvent, "id">>) {
  editLists<CalendarEvent>("events", replace({ ...event, ...patch }));
  await attempt(() => api.updateEvent(event.id, patch), [["events"]]);
}

/** Checks a checkable event or routine off on day, or not. */
export async function setEventDone(event: CalendarEvent, day: Day, done: boolean) {
  const checks = done ? [...new Set([...event.checks, day])].sort() : event.checks.filter((d) => d !== day);
  editLists<CalendarEvent>("events", replace({ ...event, checks }));
  await attempt(() => api.setEventDone(event.id, day, done), [["events"], ["log"]]);
}

export async function deleteEvent(event: CalendarEvent) {
  // Days of a routine changed alone go with it
  editLists<CalendarEvent>("events", (list) => list.filter((e) => e.id !== event.id && e.seriesId !== event.id));
  await attempt(() => api.deleteEvent(event.id), [["events"]]);
}

/**
 * Changes the days of a routine that scope says, from day (one of its days): only that day, which becomes an event of
 * its own; that day and the following, a routine of their own while the first ends the day before; or all of them.
 * Until the server answers, the lists show the same.
 */
export async function changeRoutine(event: CalendarEvent, day: Day, scope: RoutineScope, patch: Partial<Omit<CalendarEvent, "id" | "checks">>) {
  if (scope === "all" || (scope === "following" && day === event.day)) return updateEvent(event, patch);
  const fresh = { ...event, ...patch, id: newId(), day: patch.day ?? day };
  editLists<CalendarEvent>("events", (list) => [
    ...list.map((e) => (e.id !== event.id ? e : scope === "day" ? { ...e, skips: [...e.skips, day] } : endBefore(e, day))),
    scope === "day"
      ? { ...fresh, repeat: "", until: null, skips: [], checks: [], seriesId: event.id, seriesDay: day }
      : { ...fresh, skips: event.skips.filter((d) => d >= day), checks: event.checks.filter((d) => d >= day), seriesId: null, seriesDay: null },
  ]);
  await attempt(() => api.changeRoutine(event.id, day, scope, patch), [["events"]]);
}

/** Deletes the days of a routine that scope says, from day: only that day, that day and the following, or all. */
export async function deleteRoutineDays(event: CalendarEvent, day: Day, scope: RoutineScope) {
  if (scope === "all" || (scope === "following" && day === event.day)) return deleteEvent(event);
  editLists<CalendarEvent>("events", (list) =>
    scope === "day"
      ? list.map((e) => (e.id === event.id ? { ...e, skips: [...e.skips, day], checks: e.checks.filter((d) => d !== day) } : e))
      : list.filter((e) => !(e.seriesId === event.id && e.seriesDay! >= day)).map((e) => (e.id === event.id ? endBefore(e, day) : e)),
  );
  await attempt(() => api.deleteRoutineDays(event.id, day, scope), [["events"], ["log"]]);
}

/** A routine that ends the day before day, keeping what it skipped and checked before then. */
const endBefore = (e: CalendarEvent, day: Day): CalendarEvent => ({
  ...e,
  until: addDays(day, -1),
  skips: e.skips.filter((d) => d < day),
  checks: e.checks.filter((d) => d < day),
});

// ---- Boards ----

/** Makes a board: the person's own, or (page given) a page of the tree in page.folderId. */
export async function createBoard(name: string, areaId: string | null, page?: { folderId: string | null }): Promise<Board | null> {
  const body = page ? { id: newId(), name, areaId: null, place: "tree" as const, folderId: page.folderId } : { id: newId(), name, areaId };
  const board = await attempt(() => api.createBoard(body), [keys.boards]);
  if (board) {
    queryClient.setQueryData<Board[]>(keys.boards, (list) => [...(list ?? []), board]);
    if (page) useVault.getState().upsertPage("board", board);
    useVault.getState().openBoard(board.id);
  }
  return board;
}

/** Renames a board, changes its area, or moves it: into the tree (folderId), within it, or out to its owner's own
 * (place "personal"). */
export async function updateBoard(board: Board, patch: { name?: string; key?: string; areaId?: string | null; place?: Board["place"]; folderId?: string | null }): Promise<string | null> {
  try {
    const changed = await api.updateBoard(board.id, patch);
    if (changed.place === "tree" || board.place === "tree") useVault.getState().upsertPage("board", changed);
    return null;
  } catch (err) {
    return errorMessage(err);
  } finally {
    void queryClient.invalidateQueries({ queryKey: keys.boards });
    void queryClient.invalidateQueries({ queryKey: keys.board(board.id) });
  }
}

export async function deleteBoard(board: Pick<Board, "id">) {
  queryClient.setQueryData<Board[]>(keys.boards, (list) => list?.filter((b) => b.id !== board.id));
  useVault.getState().forgetBoard(board.id);
  useVault.getState().removePage("board", board.id);
  await attempt(() => api.deleteBoard(board.id), [keys.boards, ["due"]]);
}

/** Changes the cached copy of one board, then asks the server; the board is fetched again either way. */
async function onBoard<T>(boardId: string, edit: (d: BoardDetail) => BoardDetail, work: () => Promise<T>) {
  queryClient.setQueryData<BoardDetail>(keys.board(boardId), (d) => (d ? edit(d) : d));
  return attempt(work, [keys.board(boardId), ["due"], ["log"]]);
}

export const addColumn = (boardId: string, name: string) => {
  const id = newId();
  return onBoard(
    boardId,
    (d) => ({ ...d, columns: [...d.columns, { id, boardId, name, position: (d.columns.at(-1)?.position ?? 0) + 1, category: "doing" }] }),
    () => api.createColumn(boardId, { id, name }),
  );
};

/** Says what a column's stories are: to do, in progress or done. Stories in a column made done are done today. */
export const setColumnCategory = (boardId: string, id: string, category: ColumnCategory) => {
  const today = todayOf();
  return onBoard(
    boardId,
    (d) => ({
      ...d,
      columns: d.columns.map((c) => (c.id === id ? { ...c, category } : c)),
      stories: d.stories.map((s) => (s.columnId === id ? { ...s, doneOn: category === "done" ? (s.doneOn ?? today) : null } : s)),
    }),
    () => api.updateColumn(id, { category, today }),
  );
};

/** Whether a story is in a done column of its board. */
export const isDone = (story: Pick<Story, "columnId">, d: Pick<BoardDetail, "columns">) => d.columns.find((c) => c.id === story.columnId)?.category === "done";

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
  // Its number comes from the server, which gives each once: none until it answers
  const epic: Epic = { id: newId(), boardId, number: 0, title, color, description: "" };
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
  const story: Story = {
    id: newId(),
    boardId,
    // Its number comes from the server, which gives each once: none until it answers
    number: 0,
    epicId: null,
    description: "",
    dueOn: null,
    doneOn: null,
    kind: "story",
    labelIds: [],
    blockedBy: [],
    items: [],
    assigneeId: null,
    position: Date.now(),
    createdAt: now,
    updatedAt: now,
    ...input,
  };
  return onBoard(boardId, (d) => ({ ...d, stories: [...d.stories, story] }), () => api.createStory(boardId, story));
}

/** Changes a story. Moving it to a done column marks it done today, in the person's own day; out of them, not done. */
export const updateStory = (story: Story, patch: StoryPatch) => {
  const sent = patch.columnId ? { ...patch, today: todayOf() } : patch;
  return onBoard(
    story.boardId,
    (d) => ({
      ...d,
      stories: d.stories.map((s) => {
        if (s.id !== story.id) return s;
        const next = { ...s, ...patch };
        if (patch.columnId) {
          const done = isDone(next, d);
          next.doneOn = done ? (isDone(s, d) ? s.doneOn : sent.today!) : null;
        }
        return next;
      }),
    }),
    () => api.updateStory(story.id, sent),
  );
};

export const deleteStory = (story: Story) =>
  onBoard(story.boardId, (d) => ({ ...d, stories: d.stories.filter((s) => s.id !== story.id) }), () => api.deleteStory(story.id));

/** A position between two neighbours, for dropping something between them. */
export function between(before: number | undefined, after: number | undefined): number {
  if (before === undefined && after === undefined) return 1;
  if (before === undefined) return after! - 1;
  if (after === undefined) return before + 1;
  return (before + after) / 2;
}

// ---- Checklists ----

/** Whether a step is done on day: once checked for a step of a one-off task or a story; on that day for a repeating task's. */
export const itemDone = (item: ChecklistItem, repeating: boolean, day: Day) => (repeating ? item.checks.includes(day) : item.checks.length > 0);

/** Changes the cached steps of the item's task or story, then asks the server; tasks, boards and the log are fetched again. */
async function onItems<T>(parent: { taskId?: string | null; storyId?: string | null }, edit: (items: ChecklistItem[]) => ChecklistItem[], work: () => Promise<T>) {
  if (parent.taskId) editLists<Task>("tasks", (list) => list.map((t) => (t.id === parent.taskId ? { ...t, items: edit(t.items) } : t)));
  if (parent.storyId) {
    queryClient.setQueriesData<BoardDetail>({ queryKey: ["board"] }, (d) =>
      d ? { ...d, stories: d.stories.map((s) => (s.id === parent.storyId ? { ...s, items: edit(s.items) } : s)) } : d,
    );
  }
  return attempt(work, [["tasks"], ["board"], ["log"]]);
}

export function addItem(parent: { taskId?: string; storyId?: string }, text: string) {
  const item: ChecklistItem = { id: newId(), taskId: parent.taskId ?? null, storyId: parent.storyId ?? null, text, position: Date.now(), checks: [] };
  return onItems(parent, (items) => [...items, item], () =>
    api.addItem(parent.taskId ? "tasks" : "stories", (parent.taskId ?? parent.storyId)!, { id: item.id, text }),
  );
}

export const renameItem = (item: ChecklistItem, text: string) =>
  onItems(item, (items) => items.map((i) => (i.id === item.id ? { ...i, text } : i)), () => api.updateItem(item.id, { text }));

export const deleteItem = (item: ChecklistItem) => onItems(item, (items) => items.filter((i) => i.id !== item.id), () => api.deleteItem(item.id));

export function setItemDone(item: ChecklistItem, repeating: boolean, day: Day, done: boolean) {
  const checks = repeating ? (done ? [...new Set([...item.checks, day])].sort() : item.checks.filter((d) => d !== day)) : done ? [day] : [];
  return onItems(item, (items) => items.map((i) => (i.id === item.id ? { ...i, checks } : i)), () => api.setItemDone(item.id, day, done));
}

// ---- Labels, and stories from Today ----

export function addLabel(boardId: string, name: string, color: string) {
  const id = newId();
  return onBoard(boardId, (d) => ({ ...d, labels: [...d.labels, { id, boardId, name, color }] }), () => api.createLabel(boardId, { id, name, color }));
}

export const deleteLabel = (boardId: string, id: string) =>
  onBoard(
    boardId,
    (d) => ({ ...d, labels: d.labels.filter((l) => l.id !== id), stories: d.stories.map((s) => ({ ...s, labelIds: s.labelIds.filter((l) => l !== id) })) }),
    () => api.deleteLabel(id),
  );

/** Checks a story off from Today: it goes to its board's first done column, done today. */
export async function completeStory(story: DueStory) {
  if (!story.doneColumnId) return;
  queryClient.setQueriesData<DueStory[]>({ queryKey: ["due", "today"] }, (list) => list?.filter((s) => s.id !== story.id));
  await attempt(() => api.updateStory(story.id, { columnId: story.doneColumnId, position: Date.now(), today: todayOf() }), [["due"], ["board"], ["log"]]);
}
