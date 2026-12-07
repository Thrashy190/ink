import { ArrowSquareOut, ArrowsClockwise, CaretLeft, CaretRight, Check, NotePencil, Plus, SquaresFour, X } from "@phosphor-icons/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { DailyNoteCard, DoneLog, DueSoon, eventsOn, RailTitle, Schedule } from "../components/Agenda";
import { EventDialog, type EventDraft, type EventValues, RoutineScopeDialog } from "../components/EventDialog";
import { ColorPicker, QuickAdd, Segmented } from "../components/forms";
import { NoteCheckItem } from "../components/NoteChecks";
import { TaskItem } from "../components/TaskItem";
import { IconButton } from "../components/ui";
import { addDays, addMonths, clock, daysBetween, formatDay, formatDays, minutes, monthGrid, startOfMonth, today as todayOf, weekday, weekDays, weekOrder } from "../lib/dates";
import { checkOnDay, type NoteCheck } from "../lib/noteChecks";
import { doneOn, onDay } from "../lib/tasks";
import { eventFill, MY_EVENTS } from "../lib/calendars";
import { layoutDay, placeStyle, rowLanes } from "../lib/dayLayout";
import { folderPath } from "../lib/folders";
import { PALETTE } from "../lib/palette";
import type { Area, Calendar, CalendarEvent, Day, DueStory, Note, RoutineScope, Task } from "../lib/types";
import { cx, ui } from "../lib/ui";
import { findDailyNote, openDailyNote } from "../stores/daily";
import { useMyChecks } from "../stores/noteChecks";
import { useClock, useMe } from "../stores/me";
import { cardKey, changeRoutine, createTask, updateEvent, useAreas, useDueStories, useEvents, useShownEvents, useTasks } from "../stores/planner";
import { mayChangePage, mayCreateIn, useVault } from "../stores/vault";

type Mode = "month" | "week";

interface DayItems {
  tasks: Task[];
  events: CalendarEvent[];
  stories: DueStory[];
  /** Dated checkboxes of notes: "- [ ] Send the report 📅 2026-12-08". */
  checks: NoteCheck[];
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
  const checks = useMyChecks();
  return useMemo(() => {
    const map = new Map<Day, DayItems>();
    for (const d of days) {
      map.set(d, {
        tasks: page ? [] : (tasks ?? []).filter((t) => onDay(t, d, now)),
        // Routines, and their days changed alone
        events: eventsOn(events ?? [], d).filter((e) => routines || (!e.repeat && !e.seriesId)),
        stories: page ? [] : (stories ?? []).filter((s) => s.dueOn === d),
        checks: page ? [] : checks.filter((c) => checkOnDay(c, d, now)),
        note: page ? undefined : findDailyNote(notes, d),
      });
    }
    return map;
  }, [days, tasks, events, stories, checks, notes, now, routines, page]);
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
    if (!event.repeat) {
      // From the day it was taken by to the one it was dropped on: all its days, when it lasts several
      const by = daysBetween(from, to.day);
      return void updateEvent(event, { starts: to.starts, ends: to.ends, day: addDays(event.day, by), lastDay: event.lastDay && addDays(event.lastDay, by) });
    }
    const patch: Partial<EventValues> = { starts: to.starts, ends: to.ends, ...(moved ? { day: to.day } : {}) };
    setMoving({ event, day: from, patch, scopes: moved ? ["day", "following"] : ["day", "following", "all"] });
  };

  const weekStart = useMe((s) => s.settings.weekStart);
  const days = useMemo(() => (mode === "month" ? monthGrid(cursor, weekStart) : weekDays(cursor, weekStart)), [mode, cursor, weekStart]);
  const items = useDays(days, !!page);
  // Arriving from a link to an event: its day, and the event open on it once it has loaded
  const focus = useVault((s) => s.focusEvent);
  useEffect(() => {
    if (!focus) return;
    setCursor(focus.day);
    setSelected(focus.day);
  }, [focus]);
  const focusDay = useEvents(focus?.day ?? now, focus?.day ?? now).data;
  useEffect(() => {
    const event = focus && focusDay?.find((e) => e.id === focus.id);
    if (!event) return;
    setDialog({ event, day: focus.day });
    useVault.setState({ focusEvent: null });
  }, [focus, focusDay]);
  const step = (n: number) => setCursor(mode === "month" ? addMonths(startOfMonth(cursor), n) : addDays(cursor, 7 * n));
  const title = mode === "month" ? formatDay(cursor, "month") : formatDays(days[0], days[6]);

  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col">
        <CalendarBar page={page} mode={mode} />
        {/* Too narrow for the title and the buttons, the buttons go below it */}
        <div className="flex shrink-0 flex-wrap items-end gap-3 px-8 pt-4 pb-5">
          <h1 className={cx(ui.pageTitle, "max-w-full grow truncate")}>{title}</h1>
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
          <MonthGrid
            days={days}
            month={cursor.slice(0, 7)}
            items={items}
            areas={areas}
            selected={selected}
            draft={dialog?.draft ?? null}
            onSelect={setSelected}
            onOpenEvent={(event, day) => setDialog({ event, day })}
            onCreate={canAdd ? (draft) => setDialog({ draft: { ...draft, calendarId } }) : undefined}
            onMove={moveEvent}
          />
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

/**
 * The events that last several days, in lanes across a row of days so each keeps one line: for each day, what each
 * lane holds there (null: nothing, a gap that keeps the lanes below in line).
 */
function spanRow(row: Day[], items: Map<Day, DayItems>): Map<Day, (CalendarEvent | null)[]> {
  const spans = new Map<string, { event: CalendarEvent; from: number; to: number }>();
  row.forEach((d, i) => {
    for (const e of items.get(d)!.events) {
      if (!e.lastDay) continue;
      const span = spans.get(e.id);
      if (span) span.to = i;
      else spans.set(e.id, { event: e, from: i, to: i });
    }
  });
  const lanes = rowLanes([...spans.values()].map((s) => ({ id: s.event.id, from: s.from, to: s.to })));
  const count = lanes.size ? Math.max(...lanes.values()) + 1 : 0;
  const all = [...spans.values()];
  return new Map(row.map((d, i) => [d, Array.from({ length: count }, (_, lane) => all.find((s) => lanes.get(s.event.id) === lane && s.from <= i && i <= s.to)?.event ?? null)]));
}

/**
 * Dragging across days, in the month and the week's all-day row, with the mouse: over empty space it picks days for a
 * new all-day event; from an event, it moves it (one over several days keeps its length). over is the day under the
 * pointer; the cells say so as it enters them.
 */
function useDayDrags(onCreate?: (d: EventDraft) => void, onMove?: (e: CalendarEvent, from: Day, to: EventMove) => void) {
  type Drag = { anchor: Day; over: Day; event?: CalendarEvent };
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragNow = useRef(drag);
  dragNow.current = drag;
  // A drag ends with a click that must neither select a day nor open the event
  const swallow = useRef(false);
  const active = drag !== null;
  useEffect(() => {
    if (!active) return;
    const up = () => {
      const d = dragNow.current;
      setDrag(null);
      if (!d || d.over === d.anchor) return;
      swallow.current = true;
      setTimeout(() => (swallow.current = false));
      if (d.event) onMove?.(d.event, d.anchor, { day: d.over, starts: d.event.starts, ends: d.event.ends });
      else onCreate?.({ day: d.anchor < d.over ? d.anchor : d.over, lastDay: d.anchor < d.over ? d.over : d.anchor, starts: null, ends: null });
    };
    window.addEventListener("pointerup", up);
    return () => window.removeEventListener("pointerup", up);
    // The drag uses what it started with
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);
  const mouse = (e: React.PointerEvent) => e.button === 0 && e.pointerType === "mouse";
  return {
    swallow,
    /** The pointer handlers of a day's cell. */
    cell: (day: Day) => ({
      onPointerDown: (e: React.PointerEvent) => {
        if (!onCreate || !mouse(e)) return;
        e.preventDefault();
        setDrag({ anchor: day, over: day });
      },
      onPointerEnter: () => dragNow.current && setDrag({ ...dragNow.current, over: day }),
    }),
    /** Takes an event from a day's cell to move it. */
    grab: (event: CalendarEvent, day: Day) => (e: React.PointerEvent) => {
      e.stopPropagation();
      if (!onMove || !mouse(e) || !mayChange(event)) return;
      e.preventDefault();
      setDrag({ anchor: day, over: day, event });
    },
    /** Whether a day is among those picked, or where the event moved would be. */
    lit: (day: Day): boolean => {
      if (!drag || drag.over === drag.anchor) return false;
      if (!drag.event) return (day >= drag.anchor && day <= drag.over) || (day <= drag.anchor && day >= drag.over);
      const first = addDays(drag.event.repeat ? drag.anchor : drag.event.day, daysBetween(drag.anchor, drag.over));
      return day >= first && day <= addDays(first, drag.event.lastDay && !drag.event.repeat ? daysBetween(drag.event.day, drag.event.lastDay) : 0);
    },
  };
}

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
  /** The new event being made, its days lit. */
  draft: EventDraft | null;
  onSelect: (d: Day) => void;
  /** Opens an event, on the day it was chosen (one of a routine's). */
  onOpenEvent: (e: CalendarEvent, day: Day) => void;
  onCreate?: (d: EventDraft) => void;
  onMove: (e: CalendarEvent, from: Day, to: EventMove) => void;
}) {
  const { days, month, items, areas, selected, draft, onSelect, onOpenEvent, onCreate, onMove } = props;
  const now = todayOf();
  const weekStart = useMe((s) => s.settings.weekStart);
  const drags = useDayDrags(onCreate, onMove);
  // Each week of the month lays out its events of several days
  const spans = useMemo(() => {
    const out = new Map<Day, (CalendarEvent | null)[]>();
    for (let i = 0; i < days.length; i += 7) for (const [d, lanes] of spanRow(days.slice(i, i + 7), items)) out.set(d, lanes);
    return out;
  }, [days, items]);
  return (
    <div className="flex min-h-0 flex-1 flex-col px-8 pb-8">
      {/* Every part keeps room for a scroll bar, so the columns line up whether or not each one scrolls */}
      <div className="grid grid-cols-7 overflow-hidden border-b border-line [scrollbar-gutter:stable]">
        {weekOrder(weekStart).map((i) => WEEKDAY_NAMES[i - 1]).map((d) => (
          <div key={d} className={cx(ui.sectionTitle, "px-2 pb-2")}>
            {d}
          </div>
        ))}
      </div>
      <div className="grid min-h-0 flex-1 auto-rows-fr grid-cols-7 overflow-y-auto border-l border-line [scrollbar-gutter:stable]">
        {days.map((day) => {
          const it = items.get(day)!;
          const inMonth = day.startsWith(month);
          // Repeating tasks and routines would fill every cell: the month counts one-off tasks and shows one-off events,
          // the day panel and the week show all
          // Dated checkboxes of notes count as one-off tasks
          const oneOff = it.tasks.filter((t) => !t.repeat);
          const doneTasks = oneOff.filter((t) => doneOn(t, day)).length + it.checks.filter((c) => c.done).length;
          const taskCount = oneOff.length + it.checks.length;
          const lanes = spans.get(day)!;
          const entries = [
            ...lanes.map((e, lane) =>
              e ? (
                <EventChip key={e.id} event={e} day={day} areas={areas} span={spanOf(e, day, days)} pad="month" onOpen={() => onOpenEvent(e, day)} onGrab={drags.grab(e, day)} />
              ) : (
                <span key={`lane-${lane}`} aria-hidden className="h-5 shrink-0" />
              ),
            ),
            ...it.events
              .filter((e) => !e.repeat && !e.seriesId && !e.lastDay)
              .map((e) => <EventChip key={e.id} event={e} day={day} areas={areas} onOpen={() => onOpenEvent(e, day)} onGrab={drags.grab(e, day)} />),
            ...it.stories.map((s) => <StoryChip key={s.id} story={s} />),
          ];
          const picked = drags.lit(day) || (!!draft?.lastDay && day >= draft.day && day <= draft.lastDay);
          return (
            <div
              key={day}
              role="button"
              tabIndex={0}
              aria-label={formatDay(day)}
              aria-pressed={day === selected}
              onClick={() => !drags.swallow.current && onSelect(day)}
              onKeyDown={(e) => e.key === "Enter" && onSelect(day)}
              onDoubleClick={() => void openDailyNote(day)}
              {...drags.cell(day)}
              className={cx(
                "flex min-h-[104px] min-w-0 cursor-pointer flex-col gap-1 border-r border-b border-line p-1.5 text-left transition-colors outline-none hover:bg-hover focus-visible:bg-hover",
                day === selected && "bg-hover shadow-[inset_0_0_0_1px_var(--ink-line-strong)]",
                !inMonth && "bg-sidebar/60",
                picked && "bg-accent-soft hover:bg-accent-soft",
              )}
            >
              <div className={cx("flex items-center gap-1", !inMonth && "opacity-50")}>
                <DayNumber day={day} today={day === now} />
                <span className="flex-1" />
                {it.note && <NotePencil className="size-3.5 text-muted" aria-label="Has a note" />}
              </div>
              {taskCount > 0 && (
                <span className={cx("flex items-center gap-1.5 px-1 text-[12.5px]", doneTasks === taskCount ? "text-muted" : "text-soft")}>
                  <Check weight="bold" className="size-3 text-muted" />
                  {doneTasks}/{taskCount} {taskCount === 1 ? "task" : "tasks"}
                </span>
              )}
              {entries.slice(0, 3)}
              {entries.length > 3 && <span className="px-1 text-[12.5px] text-muted">+{entries.length - 3} more</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Where a day is in an event of several days shown on a row of days: whether it goes on before and after it there. */
function spanOf(e: CalendarEvent, day: Day, days: Day[]): { before: boolean; after: boolean } {
  const i = days.indexOf(day);
  const rowStart = i - (i % 7);
  return { before: day > e.day && i > rowStart, after: day < e.lastDay! && i < rowStart + 6 };
}

/**
 * An event in a day's cell, filled with its colour. One of several days joins the cells beside it on its row, over
 * their padding (pad: the cell's), and says its title where it starts on the row.
 */
function EventChip(props: {
  event: CalendarEvent;
  day: Day;
  areas: Area[];
  onOpen: () => void;
  onGrab?: (e: React.PointerEvent) => void;
  span?: { before: boolean; after: boolean };
  pad?: "month" | "week";
}) {
  const { event, day, areas, onOpen, onGrab, span, pad } = props;
  const calendars = useVault((s) => s.calendars);
  const { time } = useClock();
  const done = event.checkable && event.checks.includes(day);
  return (
    <button
      type="button"
      title={span?.before ? event.title : undefined}
      onPointerDown={onGrab}
      onClick={(e) => {
        e.stopPropagation();
        onOpen();
      }}
      style={eventFill(event, areas, calendars)}
      className={cx(
        ui.eventCard,
        "relative z-10 flex h-5 min-w-0 shrink-0 items-center gap-1.5 rounded px-1.5 leading-5",
        span?.before && (pad === "month" ? "-ml-1.5 rounded-l-none" : "-ml-1 rounded-l-none"),
        span?.after && (pad === "month" ? "-mr-[7px] rounded-r-none" : "-mr-[5px] rounded-r-none"),
      )}
    >
      {span?.before ? (
        <span className="sr-only">{event.title}</span>
      ) : (
        <>
          {event.starts && <span className="shrink-0 font-mono text-[11.5px] font-normal">{time(event.starts)}</span>}
          <span className={cx("truncate", done && "line-through")}>{event.title}</span>
        </>
      )}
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
      title={`${cardKey(story.boardKey, story.number)} ${story.title} · ${story.boardName}`}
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
  // The all-day row: days dragged over for a new all-day event, and its events moved by dragging
  const allDay = useDayDrags(onCreate, onMove);
  const spans = useMemo(() => spanRow(days, items), [days, items]);

  return (
    <div className="flex min-h-0 flex-1 flex-col px-8 pb-8">
      {/* Every part keeps room for a scroll bar, so the days' columns line up whether or not each one scrolls */}
      <div className={cx("grid overflow-hidden border-b border-line [scrollbar-gutter:stable]", cols)}>
        <span />
        {days.map((d) => (
          <button key={d} type="button" onClick={() => onSelect(d)} className={cx("flex items-center gap-2 px-2 pb-2 text-left", d === selected && "text-fg")}>
            <span className={ui.sectionTitle}>{WEEKDAY_NAMES[weekday(d) - 1]}</span>
            <DayNumber day={d} today={d === now} />
          </button>
        ))}
      </div>
      {/* All-day: events without a time, those of several days in lanes across the week, then tasks and stories due */}
      <div className={cx("grid max-h-40 overflow-y-auto border-b border-line [scrollbar-gutter:stable]", cols)}>
        <span className="pt-1.5 pr-2 text-right text-[11.5px] text-muted">all day</span>
        {days.map((d) => {
          const it = items.get(d)!;
          const picked = allDay.lit(d) || (!!draft && !draft.starts && d >= draft.day && d <= (draft.lastDay ?? draft.day));
          return (
            <div
              key={d}
              className={cx("grid min-w-0 content-start gap-0.5 border-l border-line p-1", picked && "bg-accent-soft")}
              onClick={() => !allDay.swallow.current && onSelect(d)}
              {...allDay.cell(d)}
            >
              {spans.get(d)!.map((e, lane) =>
                e ? (
                  <EventChip key={e.id} event={e} day={d} areas={areas} span={spanOf(e, d, days)} pad="week" onOpen={() => onOpenEvent(e, d)} onGrab={allDay.grab(e, d)} />
                ) : (
                  <span key={`lane-${lane}`} aria-hidden className="h-5" />
                ),
              )}
              {it.events
                .filter((e) => !e.starts && !e.lastDay)
                .map((e) => (
                  <EventChip key={e.id} event={e} day={d} areas={areas} onOpen={() => onOpenEvent(e, d)} onGrab={allDay.grab(e, d)} />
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
              {it.checks.map((c) => (
                <span key={`${c.noteId}:${c.from}`} className={cx("flex min-w-0 items-center gap-1.5 px-1 text-[12.5px] leading-5", c.done ? "text-muted line-through" : "text-soft")}>
                  <span className={cx("size-2.5 shrink-0 rounded-[3px] border", c.done ? "border-brand bg-brand" : "border-muted")} />
                  <span className="truncate">{c.text}</span>
                </span>
              ))}
            </div>
          );
        })}
      </div>
      {/* isolate keeps the events' stacking inside the grid, under dialogs */}
      <div ref={scroller} className="isolate min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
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
              {items.checks.map((c) => (
                <NoteCheckItem key={`${c.noteId}:${c.from}`} check={c} compact />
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
