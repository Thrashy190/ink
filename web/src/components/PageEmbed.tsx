import { ArrowSquareOut, CalendarBlank, SquaresFour } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { addDays, relativeDay, today as todayOf } from "../lib/dates";
import type { CalendarEvent, Day } from "../lib/types";
import { cx, ui } from "../lib/ui";
import { useClock } from "../stores/me";
import { isDone, useBoard, useEvents } from "../stores/planner";
import { useVault } from "../stores/vault";
import { KINDS } from "../views/Board";
import { eventsOn } from "./Agenda";

// A board or a calendar of the notes tree shown inside a note, where ![[its name]] is written: to read at a glance
// and open; changing it happens on its page.

const CARDS_PER_COLUMN = 5;
const CALENDAR_DAYS = 14;

function Frame({ icon, name, meta, onOpen, children }: { icon: ReactNode; name: string; meta?: string; onOpen: () => void; children: ReactNode }) {
  return (
    <div className="my-1.5 overflow-hidden rounded-lg border border-line bg-sidebar font-sans text-[14px] leading-normal">
      <div className="flex h-10 items-center gap-2 border-b border-line pr-1.5 pl-3">
        {icon}
        <button type="button" onClick={onOpen} className="truncate font-medium text-fg hover:underline">
          {name}
        </button>
        {meta && <span className="truncate text-[13px] text-muted">{meta}</span>}
        <span className="flex-1" />
        <button type="button" aria-label={`Open ${name}`} title={`Open ${name}`} onClick={onOpen} className="grid size-7 place-items-center rounded-md text-muted hover:bg-hover hover:text-fg">
          <ArrowSquareOut className="size-4" />
        </button>
      </div>
      {children}
    </div>
  );
}

/** A board's columns, each with its first cards; a card opens the story on the board. */
export function BoardEmbed({ id }: { id: string }) {
  const name = useVault((s) => s.boardPages[id]?.name ?? "Board");
  const { data, error } = useBoard(id);
  const v = useVault.getState();
  const icon = <SquaresFour className="size-4 shrink-0 text-muted" />;
  if (error) {
    return (
      <Frame icon={icon} name={name} onOpen={() => v.openBoard(id)}>
        <p className="px-3 py-3 text-[13.5px] text-muted">This board can't be loaded.</p>
      </Frame>
    );
  }
  if (!data) return <Frame icon={icon} name={name} onOpen={() => v.openBoard(id)}>{<div className="h-28" />}</Frame>;
  const done = data.stories.filter((s) => isDone(s, data)).length;
  const columns = [...data.columns].sort((a, b) => a.position - b.position);
  return (
    <Frame icon={icon} name={name} meta={`${data.stories.length} ${data.stories.length === 1 ? "story" : "stories"} · ${done} done`} onOpen={() => v.openBoard(id)}>
      <div className="grid auto-cols-[minmax(170px,1fr)] grid-flow-col gap-2 overflow-x-auto p-2">
        {columns.map((column) => {
          const stories = data.stories.filter((s) => s.columnId === column.id).sort((a, b) => a.position - b.position);
          return (
            <section key={column.id} aria-label={column.name} className="flex min-w-0 flex-col gap-1">
              <div className="flex items-center gap-2 px-1.5 py-1">
                <span className="truncate text-[13px] font-medium text-soft">{column.name}</span>
                <span className="font-mono text-[12px] text-muted tabular-nums">{stories.length}</span>
              </div>
              {stories.slice(0, CARDS_PER_COLUMN).map((story) => {
                const kind = KINDS[story.kind] ?? KINDS.story;
                return (
                  <button
                    key={story.id}
                    type="button"
                    onClick={() => v.openStory(id, story.id)}
                    className="flex min-w-0 items-center gap-2 rounded-md border border-line bg-bg px-2 py-1.5 text-left transition-colors hover:border-line-strong"
                  >
                    <kind.icon className={cx("size-3.5 shrink-0", kind.className)} aria-label={kind.label} />
                    <span className={cx("truncate text-[13.5px]", column.category === "done" ? "text-muted line-through decoration-faint" : "text-fg")}>{story.title}</span>
                  </button>
                );
              })}
              {stories.length > CARDS_PER_COLUMN && <span className="px-1.5 text-[12.5px] text-muted">+{stories.length - CARDS_PER_COLUMN} more</span>}
            </section>
          );
        })}
      </div>
    </Frame>
  );
}

/** A calendar's events over the next two weeks, by day; the calendar opens from any of them. */
export function CalendarEmbed({ id }: { id: string }) {
  const calendar = useVault((s) => s.calendars[id]);
  const clock = useClock();
  const now = todayOf();
  const to = addDays(now, CALENDAR_DAYS - 1);
  const events = (useEvents(now, to).data ?? []).filter((e) => e.calendarId === id);
  const v = useVault.getState();
  const name = calendar?.name ?? "Calendar";
  const days: { day: Day; events: CalendarEvent[] }[] = [];
  for (let day = now; day <= to; day = addDays(day, 1)) {
    const on = eventsOn(events, day);
    if (on.length) days.push({ day, events: on });
  }
  return (
    <Frame icon={<CalendarBlank className="size-4 shrink-0" style={{ color: calendar?.color }} />} name={name} meta="Next two weeks" onOpen={() => v.openCalendar(id)}>
      {days.length === 0 ? (
        <p className="px-3 py-3 text-[13.5px] text-muted">Nothing in the next two weeks.</p>
      ) : (
        <div className="flex flex-col gap-2 px-3 py-2.5">
          {days.map(({ day, events }) => (
            <div key={day} className="grid grid-cols-[110px_1fr] gap-3">
              <span className={cx("pt-0.5 text-[13px]", day === now ? "text-accent" : "text-muted")}>{relativeDay(day, now)}</span>
              <div className="flex min-w-0 flex-col gap-0.5">
                {events.map((e) => (
                  <button key={e.id} type="button" onClick={() => v.openCalendar(id)} className="flex min-w-0 items-center gap-2 text-left hover:underline">
                    <span className={ui.dot} style={{ background: calendar?.color }} />
                    <span className={cx(clock.style === "12h" ? "w-[124px]" : "w-[92px]", "shrink-0 font-mono text-[12.5px] whitespace-nowrap text-muted")}>
                      {e.starts ? clock.span(e.starts, e.ends!) : "All day"}
                    </span>
                    <span className="truncate text-fg">{e.title}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </Frame>
  );
}
