// What a day holds, shown above its daily note by itself (none of it is the note's text): the person's tasks, the
// dated checkboxes of notes, the events and the stories due, as Today shows them. Folded away, it stays folded.
import { CaretDown, CaretRight } from "@phosphor-icons/react";
import { useState } from "react";
import { formatDay, today as todayOf } from "../lib/dates";
import { onDay } from "../lib/tasks";
import type { Day } from "../lib/types";
import { cx } from "../lib/ui";
import { useAreas, useTasks } from "../stores/planner";
import { DueSoon, Schedule } from "./Agenda";
import { NoteCheckItem, useChecksOn } from "./NoteChecks";
import { TaskItem } from "./TaskItem";

const FOLDED = "ink-daily-agenda-folded";

export function DailyAgenda({ day }: { day: Day }) {
  const [folded, setFolded] = useState(() => localStorage.getItem(FOLDED) === "1");
  const now = todayOf();
  const areas = useAreas().data ?? [];
  const tasks = (useTasks(day, day).data ?? []).filter((t) => onDay(t, day, now));
  const checks = useChecksOn(day);
  const fold = () => {
    localStorage.setItem(FOLDED, folded ? "0" : "1");
    setFolded(!folded);
  };
  return (
    <section aria-label={`What ${formatDay(day)} holds`} className="mb-8 rounded-lg border border-line bg-sidebar font-sans">
      <button type="button" onClick={fold} aria-expanded={!folded} className="flex h-10 w-full items-center gap-2 px-3 text-left text-[13px] text-muted hover:text-fg">
        {folded ? <CaretRight className="size-3.5" /> : <CaretDown className="size-3.5" />}
        <span className="font-medium text-soft">{day === now ? "Today" : formatDay(day)}</span>
        <span>
          · {tasks.length + checks.length} {tasks.length + checks.length === 1 ? "task" : "tasks"}
        </span>
      </button>
      {!folded && (
        <div className={cx("grid gap-6 border-t border-line p-3 sm:grid-cols-2")}>
          <div className="min-w-0">
            <p className="mb-1 px-2 text-[12px] font-medium tracking-[0.08em] text-muted uppercase">Tasks</p>
            {tasks.length + checks.length === 0 && <p className="px-2 text-[13.5px] text-muted">Nothing for this day.</p>}
            {tasks.map((t) => (
              <TaskItem key={t.id} task={t} day={day} areas={areas} showArea compact />
            ))}
            {checks.map((c) => (
              <NoteCheckItem key={`${c.noteId}:${c.from}`} check={c} compact />
            ))}
          </div>
          <div className="flex min-w-0 flex-col gap-5">
            <Schedule day={day} areas={areas} />
            <DueSoon day={day} onlyThatDay />
          </div>
        </div>
      )}
    </section>
  );
}
