import { ArrowsClockwise, CaretRight, Check, DotsThree, Trash } from "@phosphor-icons/react";
import { useState, useSyncExternalStore } from "react";
import { addDays, relativeDay, today, weekday } from "../lib/dates";
import { describeRepeat, doneOn, isOverdue, REPEAT_CHOICES, repeatRule, repeats } from "../lib/tasks";
import type { Area, Day, Task } from "../lib/types";
import { cx, ui } from "../lib/ui";
import { queryClient } from "../lib/query";
import { deleteTask, setTaskDone, updateTask, useAreas } from "../stores/planner";
import { useVault } from "../stores/vault";
import { Checklist, stepCount } from "./Checklist";
import { Field, Modal } from "./forms";
import { IconButton } from "./ui";

/** A task on a day's list: its box, its title (click to rename), and what makes it special. */
export function TaskItem({ task, day, areas, showArea, compact }: { task: Task; day: Day; areas: Area[]; showArea?: boolean; compact?: boolean }) {
  const [renaming, setRenaming] = useState(false);
  const [open, setOpen] = useState(false);
  const steps = stepCount(task.items, repeats(task), day);
  const done = doneOn(task, day);
  const late = isOverdue(task, day);
  const area = showArea ? areas.find((a) => a.id === task.areaId) : undefined;

  return (
    <div>
      <div className={cx("group flex items-center gap-2.5 rounded-md px-2 transition-colors hover:bg-hover", compact ? "min-h-7" : "min-h-8")}>
        <button
          type="button"
          role="checkbox"
          aria-checked={done}
          aria-label={done ? `Mark “${task.title}” as not done` : `Mark “${task.title}” as done`}
          data-on={done || undefined}
          className={ui.check}
          onClick={() => void setTaskDone(task, day, !done)}
        >
          {done && <Check weight="bold" className="size-2.5" />}
        </button>
        {renaming ? (
          <input
            autoFocus
            defaultValue={task.title}
            aria-label="Task"
            className="h-7 min-w-0 flex-1 bg-transparent text-[14.5px] text-fg outline-none"
            onBlur={(e) => {
              setRenaming(false);
              const title = e.target.value.trim();
              if (title && title !== task.title) void updateTask(task, { title });
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") {
                e.currentTarget.value = task.title;
                e.currentTarget.blur();
              }
            }}
          />
        ) : (
          <button
            type="button"
            onClick={() => setRenaming(true)}
            className={cx("min-w-0 flex-1 truncate py-1 text-left text-[14.5px]", done ? "text-muted line-through decoration-faint" : "text-fg")}
          >
            {task.title}
          </button>
        )}
        {area && (
          <span className="flex shrink-0 items-center gap-1.5 text-[13px] text-muted" title={area.name}>
            <span className={ui.dot} style={{ background: area.color }} />
            {!compact && area.name}
          </span>
        )}
        {late && (
          <span className="shrink-0 rounded px-1.5 text-[12.5px] text-accent" title={`Planned for ${task.day}`}>
            from {relativeDay(task.day, day)}
          </span>
        )}
        {repeats(task) && (
          <span className="flex shrink-0 items-center gap-1 text-[12.5px] text-muted" title={describeRepeat(task.repeat)}>
            <ArrowsClockwise className="size-3" />
            {!compact && describeRepeat(task.repeat)}
          </span>
        )}
        {steps && (
          <button
            type="button"
            aria-expanded={open}
            aria-label={`${open ? "Hide" : "Show"} the steps of “${task.title}”: ${steps} done`}
            className="flex shrink-0 items-center gap-1 rounded px-1 font-mono text-[12.5px] text-muted tabular-nums hover:text-fg"
            onClick={() => setOpen(!open)}
          >
            {steps}
            <CaretRight weight="bold" className={cx("size-2.5 transition-transform", open && "rotate-90")} />
          </button>
        )}
        <IconButton
          icon={DotsThree}
          label={`Details of “${task.title}”`}
          className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
          onClick={() => useVault.getState().editTask(task.id)}
        />
      </div>
      {open && (
        <div className="ml-6.5">
          <Checklist items={task.items} parent={{ taskId: task.id }} repeating={repeats(task)} day={day} compact />
        </div>
      )}
    </div>
  );
}

/** The latest copy of a task in any cached list of tasks. */
function findCachedTask(id: string | null): Task | undefined {
  if (!id) return undefined;
  for (const [, list] of queryClient.getQueriesData<Task[]>({ queryKey: ["tasks"] })) {
    const found = list?.find((t) => t.id === id);
    if (found) return found;
  }
  return undefined;
}

/** The task details dialog, kept at the top of the app so it stays open whatever list the task was opened from. */
export function TaskDialogHost() {
  const id = useVault((s) => s.editingTaskId);
  const areas = useAreas().data ?? [];
  const task = useSyncExternalStore(
    (onChange) => queryClient.getQueryCache().subscribe(onChange),
    () => findCachedTask(id),
  );
  if (!task) return null;
  return <TaskDialog task={task} areas={areas} onClose={() => useVault.getState().editTask(null)} />;
}

function TaskDialog({ task, areas, onClose }: { task: Task; areas: Area[]; onClose: () => void }) {
  const standard = REPEAT_CHOICES.some((c) => c.value === task.repeat) || task.repeat === `weekly:${weekday(task.day)}`;
  const repeatValue = task.repeat === `weekly:${weekday(task.day)}` ? "weekly" : task.repeat;
  return (
    <Modal
      title="Task"
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            className={ui.danger}
            onClick={() => {
              onClose();
              void deleteTask(task);
            }}
          >
            <Trash className="size-4" /> Delete
          </button>
          <span className="flex-1" />
          {!repeats(task) && (
            <button type="button" className={ui.quiet} onClick={() => void updateTask(task, { day: addDays(task.day, 1) })}>
              Move a day later
            </button>
          )}
          <button type="button" className={ui.primary} onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <Field label="Task">
        <input
          className={ui.textField}
          defaultValue={task.title}
          onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== task.title && void updateTask(task, { title: e.target.value.trim() })}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label={repeats(task) ? "Starts" : "Day"}>
          <input type="date" className={ui.textField} value={task.day} onChange={(e) => e.target.value && void updateTask(task, { day: e.target.value })} />
        </Field>
        <Field label="Repeats">
          <select className={ui.textField} value={repeatValue} onChange={(e) => void updateTask(task, { repeat: repeatRule(e.target.value, task.day) })}>
            {REPEAT_CHOICES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
            {!standard && <option value={task.repeat}>{describeRepeat(task.repeat)}</option>}
          </select>
        </Field>
      </div>
      <Field label="Area">
        <select className={ui.textField} value={task.areaId ?? ""} onChange={(e) => void updateTask(task, { areaId: e.target.value || null })}>
          <option value="">No area</option>
          {areas.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </Field>
      <div className="grid gap-1.5">
        <span className="text-[13px] text-muted">Steps{repeats(task) ? ", checked again on each of its days" : ""}</span>
        <Checklist items={task.items} parent={{ taskId: task.id }} repeating={repeats(task)} day={repeats(task) ? today() : task.day} />
      </div>
      {repeats(task) && <p className="text-[13px] text-muted">A repeating task shows on each of its days. A day you miss does not carry over to the next.</p>}
    </Modal>
  );
}
