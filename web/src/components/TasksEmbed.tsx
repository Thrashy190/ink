// A ```tasks block in a note, drawn as a list (lib/taskQuery.ts says what it holds): the tasks of the person reading it,
// for a day or a week, checked off right there; and the stories due those days on the boards the filters keep. Each
// person sees their own tasks in a shared note: tasks are theirs.
import { CheckSquare } from "@phosphor-icons/react";
import { useMemo } from "react";
import { addDays, daysBetween, formatDay, relativeDay, today as todayOf } from "../lib/dates";
import { folderPath } from "../lib/folders";
import { doneOn, onDay } from "../lib/tasks";
import { checkOnDay, type NoteCheck } from "../lib/noteChecks";
import { inFolder, parseTaskQuery } from "../lib/taskQuery";
import type { Board, Day, DueStory, Task } from "../lib/types";
import { cx } from "../lib/ui";
import { useMe } from "../stores/me";
import { useMyChecks } from "../stores/noteChecks";
import { cardKey, useAreas, useBoards, useDueStories, useTasks } from "../stores/planner";
import { useVault } from "../stores/vault";
import { KINDS } from "../views/boardParts";
import { Frame } from "./PageEmbed";
import { NoteCheckItem } from "./NoteChecks";
import { TaskItem } from "./TaskItem";

export function TasksEmbed({ source }: { source: string }) {
  const today = todayOf();
  const weekStart = useMe((s) => s.settings.weekStart);
  const q = useMemo(() => parseTaskQuery(source, today, weekStart), [source, today, weekStart]);
  const areas = useAreas().data ?? [];
  const tasks = useTasks(q.from, q.to).data;
  const stories = useDueStories(q.from, q.to).data;
  const boards = useBoards().data ?? [];
  const folders = useVault((s) => s.folders);
  const notes = useVault((s) => s.notes);
  const myChecks = useMyChecks();

  const named = (name: string) => areas.find((a) => a.name.toLowerCase() === name.toLowerCase());
  const wantedAreas = areas.filter((a) => q.areas.some((name) => named(name) === a));
  const unknownAreas = q.areas.filter((name) => !named(name));
  // Each day of the list with its tasks: a one-off on its day (or today, carried over), a repeating one once, today
  // when it happens today, or the first day it happens
  const days = useMemo(() => {
    const list: { day: Day; tasks: Task[]; checks: NoteCheck[] }[] = [];
    const length = daysBetween(q.from, q.to) + 1;
    const placed = new Set<string>();
    const keep = (t: Task) => !q.folder && (!q.areas.length || wantedAreas.some((a) => a.id === t.areaId));
    const order = [...Array(length).keys()].map((i) => addDays(q.from, i));
    // Today first among the days, for the repeating tasks it has
    const visit = order.includes(today) ? [today, ...order.filter((d) => d !== today)] : order;
    const byDay = new Map<Day, Task[]>();
    for (const day of visit) {
      const mine = (tasks ?? []).filter((t) => keep(t) && !placed.has(t.id) && onDay(t, day, today));
      for (const t of mine) placed.add(t.id);
      byDay.set(day, mine);
    }
    // The dated checkboxes of notes: they have no area, and are in their notes' folders
    const checkPlaced = new Set<NoteCheck>();
    const keepCheck = (c: NoteCheck) => {
      if (q.areas.length) return false;
      if (!q.folder) return true;
      const note = notes[c.noteId];
      return !!note && inFolder(folderPath(note.folderId, folders), q.folder);
    };
    const checksOn = new Map<Day, NoteCheck[]>();
    for (const day of visit) {
      const mine = myChecks.filter((c) => keepCheck(c) && !checkPlaced.has(c) && checkOnDay(c, day, today));
      for (const c of mine) checkPlaced.add(c);
      checksOn.set(day, mine);
    }
    for (const day of order) if (byDay.get(day)!.length || checksOn.get(day)!.length) list.push({ day, tasks: byDay.get(day)!, checks: checksOn.get(day)! });
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, q, today, areas, myChecks, notes, folders]);

  // Stories due those days, on the boards the filters keep: by area (one's own boards) and folder (pages of the tree)
  const boardById = new Map(boards.map((b) => [b.id, b]));
  const keepBoard = (b: Board | undefined) =>
    !!b &&
    (!q.areas.length || wantedAreas.some((a) => a.id === b.areaId)) &&
    (!q.folder || (b.place === "tree" && inFolder(folderPath(b.folderId, folders), q.folder)));
  const due = (stories ?? []).filter((s) => keepBoard(boardById.get(s.boardId)));

  const all = days.flatMap((d) => d.tasks.map((t) => ({ t, day: d.day })));
  const checks = days.flatMap((d) => d.checks);
  const done = all.filter(({ t, day }) => doneOn(t, day)).length + checks.filter((c) => c.done).length + due.filter((s) => s.done).length;
  const total = all.length + checks.length + due.length;
  const range = q.from === q.to ? (q.from === today ? "Today" : relativeDay(q.from, today)) : `${formatDay(q.from, "dayMonth")} – ${formatDay(q.to, "dayMonth")}`;
  const meta = [range, ...wantedAreas.map((a) => a.name), q.folder && `in ${q.folder}`].filter(Boolean).join(" · ");
  const single = q.from === q.to;

  return (
    <Frame
      icon={<CheckSquare className="size-4 shrink-0 text-muted" />}
      name="Tasks"
      meta={meta}
      onOpen={() => useVault.getState().go("today")}
      actions={
        <span className="mr-1 font-mono text-[12px] text-muted tabular-nums" title="Done">
          {done}/{total}
        </span>
      }
    >
      <div className="grid gap-1 px-1.5 py-2">
        {(q.problems.length > 0 || unknownAreas.length > 0) && (
          <p className="px-2 pb-1 text-[13px] text-muted">
            {unknownAreas.length > 0 && `No area named ${unknownAreas.map((a) => `“${a}”`).join(", ")}. `}
            {q.problems.length > 0 && `Not understood: ${q.problems.join("; ")}. Write area:, day: (today, tomorrow, this week, next week or 2026-12-08) or folder:.`}
          </p>
        )}
        {tasks && total === 0 && <p className="px-2 py-1 text-[13.5px] text-muted">Nothing {single ? "for this day" : "these days"}.</p>}
        {days.map(({ day, tasks, checks }) => (
          <div key={day}>
            {!single && <p className="px-2 pt-1 text-[12px] font-medium tracking-[0.06em] text-muted uppercase">{relativeDay(day, today)}</p>}
            {tasks.map((t) => (
              <TaskItem key={t.id} task={t} day={day} areas={areas} showArea={wantedAreas.length !== 1} compact />
            ))}
            {checks.map((c) => (
              <NoteCheckItem key={`${c.noteId}:${c.from}`} check={c} compact />
            ))}
          </div>
        ))}
        {due.length > 0 && (
          <div>
            <p className="px-2 pt-1 text-[12px] font-medium tracking-[0.06em] text-muted uppercase">Stories due</p>
            {due.map((s) => (
              <StoryRow key={s.id} story={s} today={today} single={single} />
            ))}
          </div>
        )}
      </div>
    </Frame>
  );
}

function StoryRow({ story, today, single }: { story: DueStory; today: Day; single: boolean }) {
  const kind = KINDS[story.kind] ?? KINDS.story;
  return (
    <button
      type="button"
      onClick={() => useVault.getState().openStory(story.boardId, story.id)}
      className="flex min-h-7 w-full items-center gap-2.5 rounded-md px-2 text-left transition-colors hover:bg-hover"
    >
      <kind.icon className={cx("size-4 shrink-0", kind.className)} aria-label={kind.label} />
      <span className="shrink-0 font-mono text-[12px] text-muted">{cardKey(story.boardKey, story.number)}</span>
      <span className={cx("min-w-0 flex-1 truncate text-[14.5px]", story.done ? "text-muted line-through" : "text-fg")}>{story.title}</span>
      <span className="shrink-0 text-[12.5px] text-muted">
        {story.boardName}
        {!single && story.dueOn && ` · ${relativeDay(story.dueOn, today)}`}
      </span>
    </button>
  );
}
