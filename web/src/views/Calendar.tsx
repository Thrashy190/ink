import { ArrowSquareOut, ArrowsClockwise, CaretLeft, CaretRight, Check, NotePencil, Plus, SquaresFour, X } from "@phosphor-icons/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { DailyNoteCard, DoneLog, DueSoon, eventsOn, RailTitle, Schedule } from "../components/Agenda";
import { EventDialog, type EventDraft, type EventValues, RoutineScopeDialog } from "../components/EventDialog";
import { ColorPicker, QuickAdd, Segmented } from "../components/forms";
import { TaskItem } from "../components/TaskItem";
import { IconButton } from "../components/ui";
import { addDays, addMonths, clock, formatDay, minutes, monthGrid, startOfMonth, today as todayOf, weekday, weekDays, weekOrder } from "../lib/dates";
import { doneOn, onDay } from "../lib/tasks";
import { eventFill, MY_EVENTS } from "../lib/calendars";
import { layoutDay, placeStyle } from "../lib/dayLayout";
import { folderPath } from "../lib/folders";
import { PALETTE } from "../lib/palette";
import type { Area, Calendar, CalendarEvent, Day, DueStory, Note, RoutineScope, Task } from "../lib/types";
import { cx, ui } from "../lib/ui";
import { findDailyNote, openDailyNote } from "../stores/daily";
import { useClock, useMe } from "../stores/me";
import { changeRoutine, createTask, updateEvent, useAreas, useDueStories, useShownEvents, useTasks } from "../stores/planner";
import { mayChangePage, mayCreateIn, useVault } from "../stores/vault";

type Mode = "month" | "week";

interface DayItems {
  tasks: Task[];
  events: CalendarEvent[];
  stories: DueStory[];
  note: Note | undefined;
}

/** Everything that happens on each day of a range, so cells and panels read it without filtering again. A calendar
 * page holds only its events. */
function useDays(days: Day[], page: boolean) {
  const from = days[0];
  const to = days.at(-1)!;
  const now = todayOf();
  const tasks = useTasks(from, to).data;
  const events = useShownEvents(from, to);
  const stories = useDueStories(from, to).data;
  const notes = useVault((s) => s.notes);
  const routines = useVault((s) => s.showRoutines);
  return useMemo(() => {
    const map = new Map<Day, DayItems>();
    for (const d of days) {
      map.set(d, {
        tasks: page ? [] : (tasks ?? []).filter((t) => onDay(t, d, now)),
        // Routines, and their days changed alone
        events: eventsOn(events ?? [], d).filter((e) => routines || (!e.repeat && !e.seriesId)),
        stories: page ? [] : (stories ?? []).filter((s) => s.dueOn === d),
        note: page ? undefined : findDailyNote(notes, d),
      });
    }
    return map;
  }, [days, tasks, events, stories, notes, now, routines, page]);
}

/**
 * Month and week calendars of tasks, events, stories due and daily notes, with the chosen day's agenda beside them:
 * everything, from the person's own events and every calendar page not hidden; or, on a calendar page, its events.
 */
export function CalendarView() {
  const now = todayOf();
  const [mode, setMode] = useState<Mode>("month");
  const [cursor, setCursor] = useState<Day>(now);
  const [selected, setSelected] = useState<Day>(now);
  const [dialog, setDialog] = useState<{ event?: CalendarEvent; day?: Day; draft?: EventDraft } | null>(null);
  const areas = useAreas().data ?? [];
  const page = useVault((s) => (s.activeCalendarId ? (s.calendars[s.activeCalendarId] ?? null) : null));
  // New events on a calendar page go on it, when the person may add to it
  const canAdd = useVault((s) => !page || mayCreateIn(page.folderId, s));
  const calendarId = page?.id ?? null;
  // Moving one of a routine's days asks which days first
  const [moving, setMoving] = useState<{ event: CalendarEvent; day: Day; patch: Partial<EventValues>; scopes: RoutineScope[] } | null>(null);
  const moveEvent = (event: CalendarEvent, from: Day, to: EventMove) => {
    const moved = to.day !== from;
    const patch: Partial<EventValues> = { starts: to.starts, ends: to.ends, ...(moved ? { day: to.day } : {}) };
    if (!event.repeat) return void updateEvent(event, { ...patch, day: to.day });
    setMoving({ event, day: from, patch, scopes: moved ? ["day", "following"] : ["day", "following", "all"] });
  };

  const weekStart = useMe((s) => s.settings.weekStart);
  const days = useMemo(() => (mode === "month" ? monthGrid(cursor, weekStart) : weekDays(cursor, weekStart)), [mode, cursor, weekStart]);
  const items = useDays(days, !!page);
  const step = (n: number) => setCursor(mode === "month" ? addMonths(startOfMonth(cursor), n) : addDays(cursor, 7 * n));
  const title =
    mode === "month" ? formatDay(cursor, "month") : `${formatDay(days[0], "dayMonth")} – ${formatDay(days[6], "dayMonth")}, ${days[6].slice(0, 4)}`;

  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col">
        <CalendarBar page={page} mode={mode} />
        <div className="flex shrink-0 items-end gap-3 px-8 pt-4 pb-5">
          <h1 className={cx(ui.pageTitle, "min-w-0 flex-1 truncate")}>{title}</h1>
          <div className="flex items-center gap-1">
            <IconButton icon={CaretLeft} label={mode === "month" ? "Previous month" : "Previous week"} onClick={() => step(-1)} />
            <button
              type="button"
              className={ui.quiet}
              onClick={() => {
                setCursor(now);
                setSelected(now);
              }}
            >
              Today
            </button>
            <IconButton icon={CaretRight} label={mode === "month" ? "Next month" : "Next week"} onClick={() => step(1)} />
          </div>
          <Segmented
            label="Calendar view"
            value={mode}
            onChange={(m) => {
              setMode(m);
              setCursor(selected);
            }}
            options={[
              { value: "month", label: "Month" },
              { value: "week", label: "Week" },
            ]}
          />
          {canAdd && (
            <button type="button" className={ui.primary} onClick={() => setDialog({ draft: { day: selected, starts: "09:00", ends: "10:00", calendarId } })}>
              <Plus className="size-4" /> Event
            </button>
          )}
        </div>
        {mode === "month" ? (
          <MonthGrid days={days} month={cursor.slice(0, 7)} items={items} areas={areas} selected={selected} onSelect={setSelected} onOpenEvent={(event, day) => setDialog({ event, day })} />
        ) : (
          <WeekGrid
            days={days}
            items={items}
            areas={areas}
            selected={selected}
            draft={dialog?.draft ?? null}
            onSelect={setSelected}
            onOpenEvent={(event, day) => setDialog({ event, day })}
            onCreate={canAdd ? (draft) => setDialog({ draft: { ...draft, calendarId } }) : undefined}
            onMove={moveEvent}
          />
        )}
      </div>
      <DayPanel day={selected} items={items.get(selected)} areas={areas} calendarId={calendarId} />
      {dialog && <EventDialog {...dialog} areas={areas} onClose={() => setDialog(null)} />}
      {moving && (
        <RoutineScopeDialog
          event={moving.event}
          day={moving.day}
          what="change"
          scopes={moving.scopes}
          onClose={() => setMoving(null)}
          onConfirm={(scope) => {
            void changeRoutine(moving.event, moving.day, scope, moving.patch);
            setMoving(null);
          }}
        />
      )}
    </div>
  );
}

const WEEKDAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Where an event was dragged to: a day, and its times (null for all day). */
interface EventMove {
  day: Day;
  starts: string | null;
  ends: string | null;
}

/** Whether the person may change an event: their own, or one on a calendar page they may change. */
const mayChange = (e: CalendarEvent) => !e.calendarId || mayChangePage("calendar", e.calendarId);

function DayNumber({ day, today }: { day: Day; today: boolean }) {
  return (
    <span
      className={cx(
        "grid h-6 min-w-6 place-items-center rounded-full px-1 font-mono text-[13px] tabular-nums",
        today ? "bg-brand font-medium text-white" : "text-soft",
      )}
    >
      {Number(day.slice(8))}
    </span>
  );
}

function MonthGrid(props: {
  days: Day[];
  month: string;
  items: Map<Day, DayItems>;
  areas: Area[];
  selected: Day;
  onSelect: (d: Day) => void;
  /** Opens an event, on the day it was chosen (one of a routine's). */
  onOpenEvent: (e: CalendarEvent, day: Day) => void;
}) {
  const { days, month, items, areas, selected, onSelect, onOpenEvent } = props;
  const now = todayOf();
  const weekStart = useMe((s) => s.settings.weekStart);
  return (
    <div className="flex min-h-0 flex-1 flex-col px-8 pb-8">
      <div className="grid grid-cols-7 border-b border-line">
        {weekOrder(weekStart).map((i) => WEEKDAY_NAMES[i - 1]).map((d) => (
          <div key={d} className={cx(ui.sectionTitle, "px-2 pb-2")}>
            {d}
          </div>
        ))}
      </div>
      <div className="grid min-h-0 flex-1 auto-rows-fr grid-cols-7 overflow-y-auto border-l border-line">
        {days.map((day) => {
          const it = items.get(day)!;
          const inMonth = day.startsWith(month);
          // Repeating tasks and routines would fill every cell: the month counts one-off tasks and shows one-off events,
          // the day panel and the week show all
          const oneOff = it.tasks.filter((t) => !t.repeat);
          const doneTasks = oneOff.filter((t) => doneOn(t, day)).length;
          const entries = [
            ...it.events.filter((e) => !e.repeat && !e.seriesId).map((e) => ({ key: e.id, node: <EventChip key={e.id} event={e} day={day} areas={areas} onOpen={() => onOpenEvent(e, day)} /> })),
            ...it.stories.map((s) => ({ key: s.id, node: <StoryChip key={s.id} story={s} /> })),
          ];
          return (
            <div
              key={day}
              role="button"
              tabIndex={0}
              aria-label={formatDay(day)}
              aria-pressed={day === selected}
              onClick={() => onSelect(day)}
              onKeyDown={(e) => e.key === "Enter" && onSelect(day)}
              onDoubleClick={() => void openDailyNote(day)}
              className={cx(
                "flex min-h-[104px] min-w-0 cursor-pointer flex-col gap-1 border-r border-b border-line p-1.5 text-left transition-colors outline-none hover:bg-hover focus-visible:bg-hover",
                day === selected && "bg-hover shadow-[inset_0_0_0_1px_var(--ink-line-strong)]",
                !inMonth && "bg-sidebar/60",
              )}
            >
              <div className={cx("flex items-center gap-1", !inMonth && "opacity-50")}>
                <DayNumber day={day} today={day === now} />
                <span className="flex-1" />
                {it.note && <NotePencil className="size-3.5 text-muted" aria-label="Has a note" />}
              </div>
              {oneOff.length > 0 && (
                <span className={cx("flex items-center gap-1.5 px-1 text-[12.5px]", doneTasks === oneOff.length ? "text-muted" : "text-soft")}>
                  <Check weight="bold" className="size-3 text-muted" />
                  {doneTasks}/{oneOff.length} {oneOff.length === 1 ? "task" : "tasks"}
                </span>
              )}
              {entries.slice(0, 3).map((e) => e.node)}
              {entries.length > 3 && <span className="px-1 text-[12.5px] text-muted">+{entries.length - 3} more</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function EventChip({ event, day, areas, onOpen }: { event: CalendarEvent; day: Day; areas: Area[]; onOpen: () => void }) {
  const calendars = useVault((s) => s.calendars);
  const { time } = useClock();
  const done = event.checkable && event.checks.includes(day);
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onOpen();
      }}
      style={eventFill(event, areas, calendars)}
      className={cx(ui.eventCard, "flex min-w-0 shrink-0 items-center gap-1.5 rounded px-1.5 leading-5")}
    >
      {event.starts && <span className="shrink-0 font-mono text-[11.5px] font-normal">{time(event.starts)}</span>}
      <span className={cx("truncate", done && "line-through")}>{event.title}</span>
    </button>
  );
}

/**
 * Above the calendar of everything, the calendars in it, each shown or hidden (in Today too) and each opening as its
 * own page; above a calendar page, the way back to everything, where the page is, and its colour. In the week, both
 * show or hide routines (the month never shows them).
 */
function CalendarBar({ page, mode }: { page: Calendar | null; mode: Mode }) {
  const calendars = useVault((s) => s.calendars);
  const hidden = useVault((s) => s.hiddenCalendars);
  const folders = useVault((s) => s.folders);
  const v = useVault.getState();
  if (page) {
    const where = page.folderId ? folderPath(page.folderId, folders).join(" / ") : "";
    return (
      <div className="flex shrink-0 flex-wrap items-center gap-3 px-8 pt-5">
        <button type="button" className={cx(ui.quiet, "-ml-2")} onClick={() => v.openCalendar(null)}>
          <CaretLeft className="size-3.5" /> All calendars
        </button>
        <span className="flex min-w-0 items-center gap-2 text-[14px] text-fg">
          <span className={ui.dot} style={{ background: page.color }} />
          <span className="truncate">{page.name}</span>
          {where && <span className="truncate text-muted">in {where}</span>}
        </span>
        <span className="flex-1" />
        {mayChangePage("calendar", page.id) && <ColorPicker colors={PALETTE} value={page.color} onChange={(color) => void v.updateCalendar(page.id, { color })} />}
        {mode === "week" && <RoutinesToggle />}
      </div>
    );
  }
  const list = Object.values(calendars).sort((a, b) => a.name.localeCompare(b.name));
  const chip = (key: string, name: string, color: string, id?: string) => (
    <span key={key} className="group flex items-center rounded-md border border-line">
      <button
        type="button"
        aria-pressed={!hidden[key]}
        title={hidden[key] ? `Show ${name}` : `Hide ${name}`}
        onClick={() => v.toggleCalendar(key)}
        className="flex h-7 items-center gap-1.5 rounded-md px-2 text-[13px] text-muted transition-colors hover:text-fg aria-pressed:text-soft"
      >
        <span className={ui.dot} style={{ background: hidden[key] ? "transparent" : color, boxShadow: `inset 0 0 0 1.5px ${color}` }} />
        {name}
      </button>
      {id && (
        <button
          type="button"
          aria-label={`Open ${name}`}
          onClick={() => v.openCalendar(id)}
          className="grid h-7 w-6 place-items-center text-muted opacity-0 transition-opacity group-hover:opacity-100 hover:text-fg focus-visible:opacity-100"
        >
          <ArrowSquareOut className="size-3.5" />
        </button>
      )}
    </span>
  );
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-1.5 px-8 pt-5" role="group" aria-label="Calendars">
      {list.length > 0 && chip(MY_EVENTS, "Mine", "var(--ink-accent)")}
      {list.map((c) => chip(c.id, c.name, c.color, c.id))}
      <span className="flex-1" />
      {mode === "week" && <RoutinesToggle />}
    </div>
  );
}

/** Shows or hides routines, the events that repeat. */
function RoutinesToggle() {
  const on = useVault((s) => s.showRoutines);
  return (
    <button
      type="button"
      aria-pressed={on}
      title={on ? "Hide routines" : "Show routines"}
      onClick={() => useVault.getState().setShowRoutines(!on)}
      className="flex h-7 items-center gap-1.5 rounded-md border border-line px-2 text-[13px] text-muted transition-colors hover:text-fg aria-pressed:text-soft"
    >
      <ArrowsClockwise className="size-3.5" />
      Routines
    </button>
  );
}

function StoryChip({ story }: { story: DueStory }) {
  const openStory = useVault((s) => s.openStory);
  return (
    <button
      type="button"
      title={`${story.title} · ${story.boardName}`}
      onClick={(e) => {
        e.stopPropagation();
        openStory(story.boardId, story.id);
      }}
      className={cx("flex min-w-0 items-center gap-1.5 rounded px-1 text-left text-[12.5px] leading-5 transition-colors hover:bg-press", story.done ? "text-muted line-through" : "text-fg")}
    >
      <SquaresFour className="size-3 shrink-0 text-accent" />
      <span className="truncate">{story.title}</span>
    </button>
  );
}

const HOUR = 44;

function WeekGrid(props: {
  days: Day[];
  items: Map<Day, DayItems>;
  areas: Area[];
  selected: Day;
  /** The new event being made, shown where it goes. */
  draft: EventDraft | null;
  onSelect: (d: Day) => void;
  /** Opens an event, on the day it was chosen (one of a routine's). */
  onOpenEvent: (e: CalendarEvent, day: Day) => void;
  /** Opens a new event; none when the person may not add one here. */
  onCreate?: (d: EventDraft) => void;
  /** An event dragged to another time or day, or made longer or shorter (from: the day it was on). */
  onMove: (e: CalendarEvent, from: Day, to: EventMove) => void;
}) {
  const { days, items, areas, selected, draft, onSelect, onOpenEvent, onCreate, onMove } = props;
  const calendars = useVault((s) => s.calendars);
  const now = todayOf();
  const scroller = useRef<HTMLDivElement>(null);
  const [nowMinutes, setNowMinutes] = useState(() => new Date().getHours() * 60 + new Date().getMinutes());
  useEffect(() => {
    scroller.current?.scrollTo({ top: HOUR * 7 - 10 });
    const timer = setInterval(() => setNowMinutes(new Date().getHours() * 60 + new Date().getMinutes()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const { time, span, hour } = useClock();
  const cols = "grid-cols-[52px_repeat(7,minmax(0,1fr))]";
  // Dragging over the hours of a day picks them, in quarters of an hour, from the one where it started; picked says
  // the click that ends a drag is not one that makes a one-hour event
  const [picking, setPicking] = useState<{ day: Day; anchor: number; from: number; to: number } | null>(null);
  // A drag ends with a click that must neither open the event dragged nor make a new one
  const swallowClick = useRef(false);
  const swallowNextClick = () => {
    swallowClick.current = true;
    setTimeout(() => (swallowClick.current = false));
  };
  // Dragging an event by its middle moves it, in quarters of an hour and across days; by its bottom edge, it ends
  // earlier or later. grab is how far below its start it was taken.
  const grid = useRef<HTMLDivElement>(null);
  const [moving, setMoving] = useState<{ event: CalendarEvent; from: Day; resize: boolean; grab: number; day: Day; start: number; end: number; x: number; y: number; moved: boolean } | null>(null);
  const movingNow = useRef(moving);
  movingNow.current = moving;
  const pointAt = (clientX: number, clientY: number) => {
    const r = grid.current!.getBoundingClientRect();
    const column = Math.floor((clientX - r.left - 52) / ((r.width - 52) / 7));
    return { day: days[Math.max(0, Math.min(6, column))], minute: ((clientY - r.top) / HOUR) * 60 };
  };
  const startMove = (ev: React.PointerEvent<HTMLElement>, event: CalendarEvent, day: Day, resize: boolean) => {
    ev.stopPropagation();
    if (ev.button !== 0 || ev.pointerType !== "mouse" || !mayChange(event)) return;
    ev.preventDefault();
    ev.currentTarget.setPointerCapture(ev.pointerId);
    const start = minutes(event.starts!);
    const { minute } = pointAt(ev.clientX, ev.clientY);
    setMoving({ event, from: day, resize, grab: minute - start, day, start, end: minutes(event.ends!), x: ev.clientX, y: ev.clientY, moved: false });
  };
  const dragMove = (ev: React.PointerEvent<HTMLElement>) => {
    const m = movingNow.current;
    if (!m) return;
    const moved = m.moved || Math.abs(ev.clientX - m.x) + Math.abs(ev.clientY - m.y) > 4;
    if (!moved) return;
    const { day, minute } = pointAt(ev.clientX, ev.clientY);
    const quarter = (n: number) => Math.round(n / 15) * 15;
    if (m.resize) return setMoving({ ...m, moved, end: Math.min(Math.max(quarter(minute), m.start + 15), 24 * 60) });
    const length = m.end - m.start;
    const start = Math.max(0, Math.min(quarter(minute - m.grab), 24 * 60 - length));
    setMoving({ ...m, moved, day, start, end: start + length });
  };
  const dragEnd = () => {
    const m = movingNow.current;
    setMoving(null);
    if (!m?.moved) return;
    swallowNextClick();
    if (m.day === m.from && m.start === minutes(m.event.starts!) && m.end === minutes(m.event.ends!)) return;
    onMove(m.event, m.from, { day: m.day, starts: clock(m.start), ends: clock(Math.min(m.end, 23 * 60 + 59)) });
  };
  const quarterAt = (e: React.PointerEvent<HTMLElement>) => {
    const y = e.clientY - e.currentTarget.getBoundingClientRect().top;
    return Math.max(0, Math.min(Math.floor((y / HOUR) * 4) * 15, 24 * 60 - 15));
  };
  const ghost = picking ?? (draft?.starts ? { day: draft.day, from: minutes(draft.starts), to: minutes(draft.ends!) } : null);

  return (
    <div className="flex min-h-0 flex-1 flex-col px-8 pb-8">
      <div className={cx("grid border-b border-line", cols)}>
        <span />
        {days.map((d) => (
          <button key={d} type="button" onClick={() => onSelect(d)} className={cx("flex items-center gap-2 px-2 pb-2 text-left", d === selected && "text-fg")}>
            <span className={ui.sectionTitle}>{WEEKDAY_NAMES[weekday(d) - 1]}</span>
            <DayNumber day={d} today={d === now} />
          </button>
        ))}
      </div>
      {/* All-day: events without a time, tasks and stories due */}
      <div className={cx("grid border-b border-line", cols)}>
        <span className="pt-1.5 pr-2 text-right text-[11.5px] text-muted">all day</span>
        {days.map((d) => {
          const it = items.get(d)!;
          return (
            <div key={d} className="grid max-h-36 min-w-0 content-start gap-0.5 overflow-y-auto border-l border-line p-1" onClick={() => onSelect(d)}>
              {it.events.filter((e) => !e.starts).map((e) => (
                <EventChip key={e.id} event={e} day={d} areas={areas} onOpen={() => onOpenEvent(e, d)} />
              ))}
              {it.stories.map((s) => (
                <StoryChip key={s.id} story={s} />
              ))}
              {it.tasks.map((t) => (
                <span key={t.id} className={cx("flex min-w-0 items-center gap-1.5 px-1 text-[12.5px] leading-5", doneOn(t, d) ? "text-muted line-through" : "text-soft")}>
                  <span className={cx("size-2.5 shrink-0 rounded-[3px] border", doneOn(t, d) ? "border-brand bg-brand" : "border-muted")} />
                  <span className="truncate">{t.title}</span>
                </span>
              ))}
            </div>
          );
        })}
      </div>
      {/* isolate keeps the events' stacking inside the grid, under dialogs */}
      <div ref={scroller} className="isolate min-h-0 flex-1 overflow-y-auto">
        <div ref={grid} className={cx("relative grid", cols, moving?.moved && "cursor-grabbing select-none")} style={{ height: HOUR * 24 }}>
          <div className="relative">
            {Array.from({ length: 23 }, (_, h) => (
              <span key={h} className="absolute right-2 -translate-y-1/2 font-mono text-[11.5px] text-muted" style={{ top: HOUR * (h + 1) }}>
                {hour(h + 1)}
              </span>
            ))}
          </div>
          {days.map((d) => {
            const it = items.get(d)!;
            const layout = layoutDay(it.events.filter((e) => e.starts).map((e) => ({ id: e.id, start: minutes(e.starts!), end: minutes(e.ends!) })));
            return (
              <div
                key={d}
                className={cx("relative border-l border-line", d === selected && "bg-hover/50")}
                style={{ backgroundImage: `repeating-linear-gradient(to bottom, transparent 0 ${HOUR - 1}px, var(--ink-line) ${HOUR - 1}px ${HOUR}px)` }}
                onPointerDown={(e) => {
                  // A mouse drags; touch scrolls, and a tap makes a one-hour event
                  if (!onCreate || e.button !== 0 || e.pointerType !== "mouse") return;
                  const q = quarterAt(e);
                  e.currentTarget.setPointerCapture(e.pointerId);
                  setPicking({ day: d, anchor: q, from: q, to: q + 15 });
                }}
                onPointerMove={(e) => {
                  if (picking?.day !== d) return;
                  const q = quarterAt(e);
                  setPicking({ ...picking, from: Math.min(picking.anchor, q), to: Math.max(picking.anchor, q) + 15 });
                }}
                onPointerUp={() => {
                  if (!picking) return;
                  setPicking(null);
                  // More than the quarter where it started: the hours picked
                  if (picking.to - picking.from > 15 && onCreate) {
                    swallowNextClick();
                    onSelect(d);
                    onCreate({ day: d, starts: clock(picking.from), ends: clock(Math.min(picking.to, 23 * 60 + 59)) });
                  }
                }}
                onPointerCancel={() => setPicking(null)}
                onClick={(e) => {
                  if (swallowClick.current) return;
                  const y = e.clientY - e.currentTarget.getBoundingClientRect().top;
                  const start = Math.min(Math.floor(y / HOUR) * 60, 23 * 60);
                  onSelect(d);
                  onCreate?.({ day: d, starts: clock(start), ends: clock(Math.min(start + 60, 23 * 60 + 59)) });
                }}
              >
                {it.events
                  .filter((e) => e.starts)
                  .map((e) => {
                    const top = (minutes(e.starts!) / 60) * HOUR;
                    const height = Math.max(((minutes(e.ends!) - minutes(e.starts!)) / 60) * HOUR, 20);
                    const place = layout.get(e.id)!;
                    const done = e.checkable && e.checks.includes(d);
                    return (
                      <button
                        key={e.id}
                        type="button"
                        onPointerDown={(ev) => startMove(ev, e, d, false)}
                        onPointerMove={dragMove}
                        onPointerUp={dragEnd}
                        onPointerCancel={() => setMoving(null)}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          if (!swallowClick.current) onOpenEvent(e, d);
                        }}
                        style={{ top, height, zIndex: place.z, ...placeStyle(place), ...eventFill(e, areas, calendars) }}
                        className={cx(
                          ui.eventCard,
                          "absolute flex flex-col overflow-hidden rounded-md border border-bg px-1.5 py-0.5 leading-tight [&>*]:shrink-0",
                          moving?.moved && moving.event.id === e.id && moving.from === d && "opacity-40",
                        )}
                      >
                        {height < 34 ? (
                          <span className="block truncate">
                            <span className={cx(done && "line-through")}>{e.title}</span>{" "}
                            <span className="font-mono text-[11.5px] font-normal">{time(e.starts!)}</span>
                          </span>
                        ) : (
                          <>
                            <span className={cx("block truncate", done && "line-through")}>{e.title}</span>
                            <span className="block truncate font-mono text-[11.5px] font-normal">{span(e.starts!, e.ends!)}</span>
                          </>
                        )}
                        {mayChange(e) && <span aria-hidden className="absolute inset-x-0 bottom-0 h-1.5 cursor-ns-resize" onPointerDown={(ev) => startMove(ev, e, d, true)} />}
                      </button>
                    );
                  })}
                {moving?.moved && moving.day === d && (
                  <div
                    className="pointer-events-none absolute right-[3px] left-px z-[95] flex flex-col overflow-hidden rounded-md border border-bg px-1.5 py-0.5 text-[12.5px] leading-tight font-medium"
                    style={{ top: (moving.start / 60) * HOUR, height: Math.max(((moving.end - moving.start) / 60) * HOUR, 20), ...eventFill(moving.event, areas, calendars) }}
                  >
                    <span className="truncate">{moving.event.title}</span>
                    <span className="truncate font-mono text-[11.5px] font-normal">{span(clock(moving.start), clock(Math.min(moving.end, 23 * 60 + 59)))}</span>
                  </div>
                )}
                {ghost?.day === d && (
                  <div
                    className="pointer-events-none absolute right-[3px] left-px z-[90] flex flex-col overflow-hidden rounded-md border border-bg bg-brand px-1.5 py-0.5 text-[12.5px] leading-tight font-medium text-white"
                    style={{ top: (ghost.from / 60) * HOUR, height: Math.max(((ghost.to - ghost.from) / 60) * HOUR, 20) }}
                  >
                    <span className="truncate">(No title)</span>
                    <span className="truncate font-mono text-[11.5px] font-normal">{span(clock(ghost.from), clock(Math.min(ghost.to, 23 * 60 + 59)))}</span>
                  </div>
                )}
                {d === now && (
                  <div className="pointer-events-none absolute inset-x-0 z-[100] h-px bg-accent" style={{ top: (nowMinutes / 60) * HOUR }}>
                    <span className="absolute -top-[3px] -left-[3px] size-[7px] rounded-full bg-accent" />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** The chosen day in full: its note, tasks, events and stories, and a way to add to each; on a calendar page, its
 * events. */
function DayPanel({ day, items, areas, calendarId }: { day: Day; items: DayItems | undefined; areas: Area[]; calendarId: string | null }) {
  const [hidden, setHidden] = useState(false);
  const now = todayOf();
  useEffect(() => setHidden(false), [day]);
  if (hidden || !items) return null;
  return (
    <aside className="flex w-[360px] shrink-0 flex-col border-l border-line bg-sidebar" aria-label={`Agenda for ${formatDay(day)}`}>
      <div className={cx(ui.bar, "border-b border-line pl-4")}>
        <h2 className="flex-1 truncate text-[14px] font-medium text-fg">{day === now ? `Today, ${formatDay(day, "dayMonth")}` : formatDay(day)}</h2>
        <IconButton icon={X} label="Close the day" onClick={() => setHidden(true)} />
      </div>
      {calendarId ? (
        <div className="flex min-h-0 flex-1 flex-col gap-7 overflow-y-auto p-4">
          <Schedule day={day} areas={areas} calendarId={calendarId} />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-7 overflow-y-auto p-4">
          <DailyNoteCard day={day} />
          <section>
            <RailTitle>Tasks</RailTitle>
            <div className="-mx-2 flex flex-col">
              {items.tasks.map((t) => (
                <TaskItem key={t.id} task={t} day={day} areas={areas} showArea compact />
              ))}
              <div className="flex items-center gap-2.5 px-2">
                <Plus className="size-4 shrink-0 text-muted" />
                <QuickAdd placeholder="Add a task" onAdd={(title) => void createTask({ title, areaId: null, day, repeat: "" })} />
              </div>
            </div>
          </section>
          <Schedule day={day} areas={areas} />
          <DueSoon day={day} onlyThatDay />
          <DoneLog day={day} areas={areas} />
        </div>
      )}
    </aside>
  );
}
