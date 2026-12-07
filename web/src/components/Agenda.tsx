import { ArrowsClockwise, Check, CheckSquare, NotePencil, Plus, SquaresFour } from "@phosphor-icons/react";
import { type ReactNode, useState } from "react";
import { addDays, formatDay, relativeDay, today as todayOf } from "../lib/dates";
import { plainLine } from "../lib/markdown";
import type { Area, CalendarEvent, Day } from "../lib/types";
import { cx, ui } from "../lib/ui";
import { findDailyNote, openDailyNote } from "../stores/daily";
import { useClock } from "../stores/me";
import { describeRepeat, occurs } from "../lib/recurrence";
import { eventColor } from "../lib/calendars";
import { setEventDone, useDueStories, useLog, useShownEvents } from "../stores/planner";
import { mayChangePage, mayCreateIn, useVault } from "../stores/vault";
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
  const folder = useVault((s) => s.settings.daily?.folder ?? "Daily notes");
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
        <span className="mt-1 line-clamp-2 block text-[13px] text-muted">{note ? preview || "Empty so far." : `A note for this day, kept in ${folder}.`}</span>
      </button>
    </section>
  );
}

/** The events of a day, routines on each of their days included, all-day ones first, then by time. */
export function eventsOn(events: CalendarEvent[], day: Day): CalendarEvent[] {
  return events.filter((e) => occurs(e, day)).sort((a, b) => (a.starts ?? "").localeCompare(b.starts ?? "") || a.title.localeCompare(b.title));
}

/** The events of a day: on a calendar page (calendarId), that calendar's; elsewhere, every calendar not hidden. */
export function Schedule({ day, areas, calendarId = null }: { day: Day; areas: Area[]; calendarId?: string | null }) {
  const events = eventsOn(useShownEvents(day, day) ?? [], day);
  const calendars = useVault((s) => s.calendars);
  const clock = useClock();
  const [dialog, setDialog] = useState<{ event?: CalendarEvent; day?: Day; draft?: EventDraft } | null>(null);
  return (
    <section>
      <RailTitle
        action={
          (!calendarId || mayChangePage("calendar", calendarId)) && (
            <IconButton icon={Plus} label="Add an event" onClick={() => setDialog({ draft: { day, starts: "09:00", ends: "10:00", calendarId } })} />
          )
        }
      >
        Schedule
      </RailTitle>
      {events.length === 0 && <p className="text-[13.5px] text-muted">No events.</p>}
      <div className="flex flex-col gap-1">
        {events.map((e) => {
          const done = e.checkable && e.checks.includes(day);
          return (
            <div key={e.id} className="flex items-center gap-2.5 rounded-md py-1 pr-2 transition-colors hover:bg-hover">
              <span className="w-0.5 self-stretch rounded-full" style={{ background: eventColor(e, areas, calendars, "var(--ink-line-strong)") }} />
              <span className={cx(clock.style === "12h" ? "w-[124px]" : "w-[92px]", "shrink-0 font-mono text-[12.5px] leading-5 whitespace-nowrap text-muted")}>
                {e.starts ? clock.span(e.starts, e.ends!) : "All day"}
              </span>
              {e.checkable && (
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={done}
                  aria-label={done ? `Mark “${e.title}” as not done` : `Mark “${e.title}” as done`}
                  data-on={done || undefined}
                  disabled={!!e.calendarId && !mayChangePage("calendar", e.calendarId)}
                  className={ui.check}
                  onClick={() => void setEventDone(e, day, !done)}
                >
                  {done && <Check weight="bold" className="size-2.5" />}
                </button>
              )}
              <button
                type="button"
                onClick={() => setDialog({ event: e, day })}
                className={cx("min-w-0 flex-1 truncate text-left text-[14px] leading-5", done ? "text-muted line-through decoration-faint" : "text-fg")}
              >
                {e.title}
              </button>
              {/* Where everything shows, the calendar it is on */}
              {e.calendarId && !calendarId && calendars[e.calendarId] && <span className="max-w-28 shrink-0 truncate text-[12.5px] text-muted">{calendars[e.calendarId].name}</span>}
              {e.repeat && <ArrowsClockwise className="size-3 shrink-0 text-muted" aria-label={describeRepeat(e.repeat, e.until)} />}
            </div>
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
  const count = l ? l.tasks.length + l.items.length + l.stories.length + l.events.length : 0;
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
        {l?.events.map((e) => (
          <li key={e.id} className="flex items-center gap-2.5 px-1 py-0.5">
            <span className={ui.dot} style={{ background: color(e.areaId) }} />
            <span className="min-w-0 flex-1 truncate text-soft">{e.title}</span>
            <ArrowsClockwise className="size-3 shrink-0 text-muted" aria-hidden="true" />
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
