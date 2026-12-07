import { CaretLeft, CaretRight, DotsThree, NoteBlank, Plus } from "@phosphor-icons/react";
import { useMemo, useState } from "react";
import { DailyNoteCard, DoneLog, DueSoon, Schedule } from "../components/Agenda";
import { AreaDialog } from "../components/AreaDialog";
import { QuickAdd } from "../components/forms";
import { NoteCheckItem, useChecksOn } from "../components/NoteChecks";
import { TaskItem } from "../components/TaskItem";
import { TodayStories } from "../components/TodayStories";
import { IconButton } from "../components/ui";
import { addDays, formatDay, relativeDay, today as todayOf } from "../lib/dates";
import { doneOn, groupByArea, isOverdue, onDay } from "../lib/tasks";
import type { Area, Day, Task } from "../lib/types";
import { cx, ui } from "../lib/ui";
import { createTask, useAreas, useTasks } from "../stores/planner";

/**
 * One day in one place: its tasks by area (what was left from earlier days at the top), and beside them the day's
 * note, its events and the stories due soon.
 */
export function TodayView() {
  const now = todayOf();
  const [day, setDay] = useState<Day>(now);
  const areas = useAreas().data ?? [];
  const tasks = useTasks(day, day);
  const shown = useMemo(() => (tasks.data ?? []).filter((t) => onDay(t, day, now)), [tasks.data, day, now]);
  const groups = groupByArea(shown, areas, day);
  const [areaDialog, setAreaDialog] = useState<Area | "new" | null>(null);

  const done = shown.filter((t) => doneOn(t, day)).length;
  const late = shown.filter((t) => isOverdue(t, day)).length;
  const isToday = day === now;

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className={ui.page}>
        <header className="flex items-end gap-4">
          <div className="min-w-0 flex-1">
            <p className="mb-1 text-[13.5px] text-muted">{formatDay(day)}</p>
            <h1 className={ui.pageTitle}>{isToday ? "Today" : relativeDay(day, now)}</h1>
            <p className={ui.pageMeta}>
              {shown.length === 0
                ? "Nothing planned yet."
                : `${shown.length - done} to do · ${done} done${late ? ` · ${late} carried over from earlier days` : ""}`}
            </p>
          </div>
          <div className="flex items-center gap-1">
            <IconButton icon={CaretLeft} label="Previous day" onClick={() => setDay(addDays(day, -1))} />
            <button type="button" className={ui.quiet} disabled={isToday} onClick={() => setDay(now)}>
              Today
            </button>
            <IconButton icon={CaretRight} label="Next day" onClick={() => setDay(addDays(day, 1))} />
          </div>
        </header>
        <Progress done={done} total={shown.length} />

        <div className="mt-8 grid gap-10 lg:grid-cols-[minmax(0,1fr)_300px]">
          <div className="flex min-w-0 flex-col gap-7">
            {groups.map(({ area, tasks: list }) =>
              area || list.length > 0 || areas.length === 0 ? (
                <AreaSection key={area?.id ?? "none"} area={area} tasks={list} day={day} areas={areas} onEdit={() => area && setAreaDialog(area)} />
              ) : null,
            )}
            <FromNotes day={day} />
            <TodayStories day={day} now={now} />
            <button type="button" className={cx(ui.quiet, "justify-self-start text-muted")} onClick={() => setAreaDialog("new")}>
              <Plus className="size-4" /> New area
            </button>
            {areas.length === 0 && (
              <p className="max-w-md text-[13.5px] text-muted">
                Areas are your responsibilities: work, home, university. Each task belongs to one, and the day groups them.
              </p>
            )}
          </div>
          <aside className="flex min-w-0 flex-col gap-8">
            <DailyNoteCard day={day} />
            <Schedule day={day} areas={areas} />
            <DueSoon day={day} />
            <DoneLog day={day} areas={areas} />
          </aside>
        </div>
      </div>
      {areaDialog && <AreaDialog area={areaDialog === "new" ? undefined : areaDialog} used={areas.map((a) => a.color)} onClose={() => setAreaDialog(null)} />}
    </div>
  );
}

/** The dated checkboxes of notes for the day: "- [ ] Send the report 📅 2026-12-08". */
function FromNotes({ day }: { day: Day }) {
  const checks = useChecksOn(day);
  if (!checks.length) return null;
  const done = checks.filter((c) => c.done).length;
  return (
    <section aria-label="From notes">
      <div className="mb-1 flex h-7 items-center gap-2 px-2">
        <NoteBlank className="size-3.5 text-muted" />
        <h2 className="text-[14px] font-medium text-fg">From notes</h2>
        <span className="font-mono text-[12.5px] text-muted tabular-nums">
          {done}/{checks.length}
        </span>
      </div>
      <div className="flex flex-col">
        {checks.map((c) => (
          <NoteCheckItem key={`${c.noteId}:${c.from}`} check={c} />
        ))}
      </div>
    </section>
  );
}

function Progress({ done, total }: { done: number; total: number }) {
  return (
    <div className="mt-5 h-px w-full bg-line" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-label="Done today">
      <div className="h-px bg-brand transition-[width] duration-500" style={{ width: total ? `${(done / total) * 100}%` : 0 }} />
    </div>
  );
}

function AreaSection({ area, tasks, day, areas, onEdit }: { area: Area | null; tasks: Task[]; day: Day; areas: Area[]; onEdit: () => void }) {
  const done = tasks.filter((t) => doneOn(t, day)).length;
  return (
    <section aria-label={area?.name ?? "No area"}>
      <div className="group/area mb-1 flex h-7 items-center gap-2 px-2">
        <span className={ui.dot} style={{ background: area?.color ?? "var(--ink-faint)" }} />
        <h2 className="text-[14px] font-medium text-fg">{area?.name ?? "No area"}</h2>
        <span className="font-mono text-[12.5px] text-muted tabular-nums">
          {done}/{tasks.length}
        </span>
        <span className="flex-1" />
        {area && <IconButton icon={DotsThree} label={`Edit ${area.name}`} className="opacity-0 group-hover/area:opacity-100" onClick={onEdit} />}
      </div>
      <div className="flex flex-col">
        {tasks.map((t) => (
          <TaskItem key={t.id} task={t} day={day} areas={areas} />
        ))}
        <div className="flex items-center gap-2.5 px-2">
          <Plus className="size-4 shrink-0 text-muted" />
          <QuickAdd placeholder="Add a task" onAdd={(title) => void createTask({ title, areaId: area?.id ?? null, day, repeat: "" })} />
        </div>
      </div>
    </section>
  );
}
