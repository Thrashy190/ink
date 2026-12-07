import { CheckSquare, NotePencil, Plus, SquaresFour } from "@phosphor-icons/react";
import { type ReactNode, useState } from "react";
import { addDays, formatDay, relativeDay, today as todayOf } from "../lib/dates";
import { plainLine } from "../lib/markdown";
import type { Area, CalendarEvent, Day } from "../lib/types";
import { cx, ui } from "../lib/ui";
import { findDailyNote, openDailyNote } from "../stores/daily";
import { useDueStories, useEvents, useLog } from "../stores/planner";
import { mayCreateIn, useVault } from "../stores/vault";
import { EventDialog, type EventDraft } from "./EventDialog";
import { IconButton } from "./ui";

// The pieces that describe one day beside its tasks: in Today and in the calendar's day panel.

export function RailTitle({ children, action }: { children: string; action?: ReactNode }) {
  return (
    <div className="mb-2 flex h-7 items-center">
      <h2 className={cx(ui.sectionTitle, "flex-1")}>{children}</h2>
      {action}
    </div>
  );
}

export function DailyNoteCard({ day }: { day: Day }) {
  const note = useVault((s) => findDailyNote(s.notes, day));
  // Daily notes are kept in a folder at the root of the vault
  const canWrite = useVault((s) => mayCreateIn(null, s));
  const preview = note ? note.content.split("\n").map(plainLine).filter(Boolean).slice(0, 3).join(" ") : "";
  // A reader can open the day's note, not start one
  if (!note && !canWrite) return null;
  return (
    <section>
      <RailTitle>Day's note</RailTitle>
      <button
        type="button"
        onClick={() => void openDailyNote(day)}
        className="block w-full rounded-md border border-line px-3 py-2.5 text-left transition-colors hover:border-line-strong hover:bg-hover"
      >
        <span className="flex items-center gap-2 text-[14px] text-fg">
          <NotePencil className="size-4 text-muted" />
          {note ? note.title : `Write about ${formatDay(day, "dayMonth")}`}
        </span>
        <span className="mt-1 line-clamp-2 block text-[13px] text-muted">{note ? preview || "Empty so far." : "A note for this day, kept in Daily notes."}</span>
      </button>
    </section>
  );
}

export function Schedule({ day, areas }: { day: Day; areas: Area[] }) {
  const events = useEvents(day, day).data?.filter((e) => e.day === day) ?? [];
  const [dialog, setDialog] = useState<{ event?: CalendarEvent; draft?: EventDraft } | null>(null);
  return (
    <section>
      <RailTitle action={<IconButton icon={Plus} label="Add an event" onClick={() => setDialog({ draft: { day, starts: "09:00", ends: "10:00" } })} />}>Schedule</RailTitle>
      {events.length === 0 && <p className="text-[13.5px] text-muted">No events.</p>}
      <div className="flex flex-col gap-1">
        {events.map((e) => {
          const area = areas.find((a) => a.id === e.areaId);
          return (
            <button
              key={e.id}
              type="button"
              onClick={() => setDialog({ event: e })}
              className="flex items-stretch gap-2.5 rounded-md py-1 pr-2 text-left transition-colors hover:bg-hover"
            >
              <span className="w-0.5 shrink-0 rounded-full" style={{ background: area?.color ?? "var(--ink-line-strong)" }} />
              <span className="w-[86px] shrink-0 font-mono text-[12.5px] leading-5 text-muted">{e.starts ? `${e.starts}–${e.ends}` : "All day"}</span>
              <span className="min-w-0 flex-1 truncate text-[14px] leading-5 text-fg">{e.title}</span>
            </button>
          );
        })}
      </div>
      {dialog && <EventDialog {...dialog} areas={areas} onClose={() => setDialog(null)} />}
    </section>
  );
}

/** Stories still open that are due from day on: over the next week, or on that day only. */
export function DueSoon({ day, onlyThatDay }: { day: Day; onlyThatDay?: boolean }) {
  const stories = useDueStories(day, onlyThatDay ? day : addDays(day, 7)).data?.filter((s) => !s.done) ?? [];
  const openStory = useVault((s) => s.openStory);
  return (
    <section>
      <RailTitle>{onlyThatDay ? "Stories due" : "Due this week"}</RailTitle>
      {stories.length === 0 && <p className="text-[13.5px] text-muted">No stories due.</p>}
      <div className="flex flex-col gap-0.5">
        {stories.map((s) => (
          <button key={s.id} type="button" onClick={() => openStory(s.boardId, s.id)} className="flex items-center gap-2.5 rounded-md px-1 py-1 text-left transition-colors hover:bg-hover">
            <SquaresFour className="size-3.5 shrink-0 text-muted" />
            <span className="min-w-0 flex-1 truncate text-[14px] text-fg">{s.title}</span>
            <span className="shrink-0 text-[12.5px] text-muted">{relativeDay(s.dueOn!, day)}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

/** What was done on a day, kept with the day: tasks closed, steps checked, stories finished. Nothing for days to come. */
export function DoneLog({ day, areas }: { day: Day; areas: Area[] }) {
  const future = day > todayOf();
  const log = useLog(day);
  const openStory = useVault((s) => s.openStory);
  if (future) return null;
  const l = log.data;
  const count = l ? l.tasks.length + l.items.length + l.stories.length : 0;
  const color = (areaId: string | null) => areas.find((a) => a.id === areaId)?.color ?? "var(--ink-faint)";
  return (
    <section aria-label="Done on this day">
      <RailTitle>{day === todayOf() ? "Done today" : "Done that day"}</RailTitle>
      {l && count === 0 && <p className="text-[13.5px] text-muted">Nothing checked yet.</p>}
      <ul className="flex flex-col gap-0.5 text-[14px]">
        {l?.tasks.map((t) => (
          <li key={t.id} className="flex items-center gap-2.5 px-1 py-0.5">
            <span className={ui.dot} style={{ background: color(t.areaId) }} />
            <span className="min-w-0 flex-1 truncate text-soft">{t.title}</span>
          </li>
        ))}
        {l?.items.map((i) => (
          <li key={i.id} className="flex items-center gap-2.5 px-1 py-0.5" title={`A step of “${i.of}”`}>
            <CheckSquare className="size-3.5 shrink-0 text-muted" />
            <span className="min-w-0 flex-1 truncate text-soft">
              {i.text} <span className="text-muted">· {i.of}</span>
            </span>
          </li>
        ))}
        {l?.stories.map((st) => (
          <li key={st.id}>
            <button type="button" onClick={() => openStory(st.boardId, st.id)} className="flex w-full items-center gap-2.5 rounded-md px-1 py-0.5 text-left transition-colors hover:bg-hover">
              <SquaresFour className="size-3.5 shrink-0 text-muted" />
              <span className="min-w-0 flex-1 truncate text-soft">
                {st.title} <span className="text-muted">· {st.boardName}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
