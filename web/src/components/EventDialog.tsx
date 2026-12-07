import { NotePencil, Trash } from "@phosphor-icons/react";
import { useState } from "react";
import { defaultColor } from "../lib/calendars";
import { addDays, clock, daysBetween, formatDay, minutes } from "../lib/dates";
import { PALETTE } from "../lib/palette";
import type { Area, CalendarEvent, Day, RoutineScope } from "../lib/types";
import { cx, ui } from "../lib/ui";
import { useSession } from "../stores/session";
import { openTiedNote, tiedNote } from "../stores/ties";
import { changeRoutine, createEvent, deleteEvent, deleteRoutineDays, updateEvent } from "../stores/planner";
import { mayChangePage, mayCreateIn, useVault } from "../stores/vault";
import { ColorPicker, Field, Modal, TimeField } from "./forms";
import { LinkedFrom } from "./LinkedFrom";
import { eventName } from "../lib/plannerLinks";
import { RepeatField } from "./RepeatField";

export interface EventDraft {
  day: Day;
  /** The last of several days, for an all-day event. */
  lastDay?: Day | null;
  starts: string | null;
  ends: string | null;
  /** The calendar page it goes on; none: the person's own. */
  calendarId?: string | null;
}

export type EventValues = Parameters<typeof createEvent>[0];

/** What of an event the values change, times together. */
function changes(event: CalendarEvent, day: Day, values: EventValues): Partial<EventValues> {
  const out: Partial<EventValues> = {};
  for (const key of ["title", "lastDay", "areaId", "notes", "repeat", "until", "checkable", "color", "calendarId"] as const) {
    if (values[key] !== event[key]) Object.assign(out, { [key]: values[key] });
  }
  if (values.day !== day) out.day = values.day;
  if (values.starts !== event.starts || values.ends !== event.ends) Object.assign(out, { starts: values.starts, ends: values.ends });
  return out;
}

const SCOPES: { value: RoutineScope; label: string }[] = [
  { value: "day", label: "This day" },
  { value: "following", label: "This day and the following" },
  { value: "all", label: "All days" },
];

/**
 * Creates an event from a draft, or edits an existing one: on the person's own calendar or a calendar page. A routine
 * opens on one of its days (day), and changing or deleting it asks which days, as Google Calendar does.
 */
export function EventDialog(props: { event?: CalendarEvent; day?: Day; draft?: EventDraft; areas: Area[]; onClose: () => void }) {
  const { event, draft, areas, onClose } = props;
  const start = event ?? draft!;
  // The day of the routine it was opened on
  const routineDay = event?.repeat ? (props.day ?? event.day) : undefined;
  const me = useSession((s) => s.info?.user?.id);
  const calendars = useVault((s) => s.calendars);
  const tied = useVault((s) => (event ? tiedNote(s.notes, { kind: "event", id: event.id, day: routineDay ?? event.day }) : undefined));
  // Someone else's event on a calendar page they may only read opens to read
  const readOnly = !!event?.calendarId && !mayChangePage("calendar", event.calendarId);
  const [calendarId, setCalendarId] = useState(event?.calendarId ?? draft?.calendarId ?? "");
  // The calendars an event can go on: those the person may change, and the one it is on
  const choices = Object.values(calendars)
    .filter((c) => c.id === event?.calendarId || mayCreateIn(c.folderId))
    .sort((a, b) => a.name.localeCompare(b.name));
  // Only who made an event can make it theirs alone
  const mayBeMine = !event?.calendarId || event.ownerId === me;
  const [title, setTitle] = useState(event?.title ?? "");
  const [day, setDay] = useState(routineDay ?? start.day);
  // An all-day event that does not repeat may last several days: the last one (the first: one day)
  const [lastDay, setLastDay] = useState<Day>(event?.lastDay ?? draft?.lastDay ?? start.day);
  const [allDay, setAllDay] = useState(start.starts === null);
  const [starts, setStarts] = useState(start.starts ?? "09:00");
  const [ends, setEnds] = useState(start.ends ?? "10:00");
  const [areaId, setAreaId] = useState(event?.areaId ?? "");
  const [notes, setNotes] = useState(event?.notes ?? "");
  const [repeat, setRepeat] = useState(event?.repeat ?? "");
  const [until, setUntil] = useState<Day | null>(event?.until ?? null);
  const [checkable, setCheckable] = useState(event?.checkable ?? false);
  const [color, setColor] = useState<string | null>(event?.color ?? null);
  const [error, setError] = useState<string | null>(null);
  // Which days of the routine: asked before saving or deleting, from the choices that make sense for the change
  const [asking, setAsking] = useState<{ what: "save" | "delete"; scopes: RoutineScope[]; patch?: Partial<EventValues> } | null>(null);
  const ask = (what: "save" | "delete", scopes: RoutineScope[], patch?: Partial<EventValues>) => setAsking({ what, scopes, patch });

  const save = () => {
    if (readOnly) return onClose();
    if (!title.trim()) return setError("Give the event a title");
    if (!allDay && minutes(ends) <= minutes(starts)) return setError("The event must end after it starts");
    if ((until && until < day) || lastDay < day) return setError("The last day can't be before the first");
    const values = {
      title: title.trim(),
      day,
      lastDay: allDay && !repeat && lastDay > day ? lastDay : null,
      starts: allDay ? null : starts,
      ends: allDay ? null : ends,
      // Areas are the person's own: an event on a calendar page takes the calendar's colour
      areaId: calendarId ? null : areaId || null,
      notes,
      repeat,
      until: repeat ? until : null,
      checkable,
      color,
      calendarId: calendarId || null,
    };
    if (event && routineDay) {
      const patch = changes(event, routineDay, values);
      if (Object.keys(patch).length === 0) return onClose();
      // One day alone doesn't repeat, and moving a day moves no others
      const rule = "repeat" in patch || "until" in patch;
      const moved = "day" in patch;
      return ask("save", rule ? (moved ? ["following"] : ["following", "all"]) : moved ? ["day", "following"] : ["day", "following", "all"], patch);
    }
    void (event ? updateEvent(event, values) : createEvent(values));
    onClose();
  };

  if (asking) {
    return (
      <RoutineScopeDialog
        event={event!}
        day={routineDay!}
        what={asking.what === "save" ? "change" : "delete"}
        scopes={asking.scopes}
        onBack={() => setAsking(null)}
        onClose={onClose}
        onConfirm={(scope) => {
          void (asking.what === "save" ? changeRoutine(event!, routineDay!, scope, asking.patch!) : deleteRoutineDays(event!, routineDay!, scope));
          onClose();
        }}
      />
    );
  }

  return (
    <Modal
      title={event ? (event.repeat ? "Routine" : "Event") : "New event"}
      onClose={onClose}
      footer={
        <>
          {event && !readOnly && (
            <button
              type="button"
              className={ui.danger}
              onClick={() => {
                if (routineDay) return ask("delete", ["day", "following", "all"]);
                onClose();
                void deleteEvent(event);
              }}
            >
              <Trash className="size-4" /> Delete
            </button>
          )}
          <span className="flex-1 text-[13px] text-danger">{error}</span>
          {readOnly ? (
            <button type="button" className={ui.primary} onClick={onClose}>
              Close
            </button>
          ) : (
            <>
              <button type="button" className={ui.quiet} onClick={onClose}>
                Cancel
              </button>
              <button type="button" className={ui.primary} onClick={save}>
                {event ? "Save" : "Add event"}
              </button>
            </>
          )}
        </>
      }
    >
      <fieldset disabled={readOnly} className="contents">
        <Field label="Title">
          <input autoFocus className={ui.textField} value={title} placeholder="Meeting with Ana" onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === "Enter" && save()} />
        </Field>
        <div className="grid grid-cols-[1fr_auto] items-end gap-3">
          <Field label={repeat && !routineDay ? "First day" : "Day"}>
            <input
              type="date"
              className={ui.textField}
              value={day}
              onChange={(e) => {
                const next = e.target.value;
                if (!next) return;
                // Several days keep their length when the first moves
                setLastDay(addDays(next, Math.max(0, daysBetween(day, lastDay))));
                setDay(next);
              }}
            />
          </Field>
          <label className="flex h-8 items-center gap-2 text-[14px] text-soft">
            <input type="checkbox" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} className="accent-[var(--ink-brand)]" />
            All day
          </label>
        </div>
        {allDay && !repeat && (
          <Field label="Last day">
            <input type="date" className={ui.textField} value={lastDay} min={day} onChange={(e) => e.target.value && setLastDay(e.target.value)} />
          </Field>
        )}
        {!allDay && (
          <div className="grid grid-cols-2 gap-3">
            <div className={ui.label}>
              Starts
              <TimeField
                label="Starts"
                value={starts}
                onChange={(next) => {
                  // Keep the length when the start moves
                  const length = Math.max(15, minutes(ends) - minutes(starts));
                  setStarts(next);
                  setEnds(clock(Math.min(minutes(next) + length, 23 * 60 + 59)));
                }}
              />
            </div>
            <div className={ui.label}>
              Ends
              <TimeField label="Ends" value={ends} min={starts} onChange={setEnds} />
            </div>
          </div>
        )}
        <RepeatField
          day={day}
          repeat={repeat}
          until={until}
          onChange={(r, u) => {
            setRepeat(r);
            setUntil(u);
          }}
        />
        <label className="flex items-center gap-2 text-[14px] text-soft">
          <input type="checkbox" checked={checkable} onChange={(e) => setCheckable(e.target.checked)} className="accent-[var(--ink-brand)]" />
          Can be checked off{repeat ? ", on each day" : ""}
        </label>
        {event?.seriesId && <p className="text-[13px] text-muted">A day of a routine, changed on its own.</p>}
        {(choices.length > 0 || calendarId) && (
          <Field label="Calendar">
            <select className={ui.textField} value={calendarId} onChange={(e) => setCalendarId(e.target.value)}>
              <option value="" disabled={!mayBeMine}>
                Only mine
              </option>
              {choices.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        {!calendarId && (
          <Field label="Area">
            <select className={ui.textField} value={areaId} onChange={(e) => setAreaId(e.target.value)}>
              <option value="">No area</option>
              {areas.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        <EventColor
          value={color}
          onChange={setColor}
          fallback={defaultColor({ calendarId: calendarId || null, areaId: calendarId ? null : areaId || null }, areas, calendars)}
          from={calendarId ? "The calendar's" : areaId ? "The area's" : "Default"}
        />
        <Field label="Notes">
          <textarea className={ui.textarea} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Where, who, what to bring…" />
        </Field>
      </fieldset>
      {/* Its notes for the day it was opened on, and the notes that link to it: to that day, or (a routine's) to it by
          its title alone */}
      {event && <EventNotes event={event} day={routineDay ?? event.day} onClose={onClose} />}
      {event && (
        <LinkedFrom
          names={event.repeat ? [eventName(event.title, routineDay ?? event.day), event.title] : [eventName(event.title, event.day)]}
          noteId={tied?.id}
        />
      )}
    </Modal>
  );
}

/** The notes of an event on a day (a meeting's): opened, or made the first time beside its calendar, or with the daily
 * notes for one's own event. */
function EventNotes({ event, day, onClose }: { event: CalendarEvent; day: Day; onClose: () => void }) {
  const tie = { kind: "event" as const, id: event.id, day };
  const has = useVault((s) => !!tiedNote(s.notes, tie));
  const folderId = useVault((s) => (event.calendarId ? (s.calendars[event.calendarId]?.folderId ?? null) : null));
  const canWrite = useVault((s) => mayCreateIn(event.calendarId ? folderId : null, s));
  if (!has && !canWrite) return null;
  return (
    <button
      type="button"
      className={cx(ui.quiet, "justify-self-start", has ? "text-soft" : "text-muted")}
      onClick={() => {
        onClose();
        void openTiedNote(tie, eventName(event.title, day), event.calendarId ? { id: folderId } : "daily");
      }}
    >
      <NotePencil className="size-4" /> {has ? `Its notes for ${formatDay(day, "dayMonth")}` : `Write its notes for ${formatDay(day, "dayMonth")}`}
    </button>
  );
}

/** An event's own colour, or none to take its area's or its calendar's (fallback, the brand's without either). */
function EventColor({ value, onChange, fallback, from }: { value: string | null; onChange: (c: string | null) => void; fallback?: string; from: string }) {
  return (
    <div className={ui.label} role="group" aria-label="Colour">
      Colour
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          aria-pressed={!value}
          onClick={() => onChange(null)}
          className="flex h-7 items-center gap-1.5 rounded-md border border-line px-2 text-[13px] text-muted transition-colors hover:text-fg aria-pressed:border-line-strong aria-pressed:text-fg"
        >
          <span className={ui.dot} style={{ background: fallback ?? "var(--ink-brand)" }} />
          {from}
        </button>
        <ColorPicker colors={PALETTE} value={value ?? ""} onChange={onChange} />
      </div>
    </div>
  );
}

/** Which days of a routine a change or a deletion is for, from the scopes that make sense for it. */
export function RoutineScopeDialog(props: {
  event: CalendarEvent;
  day: Day;
  what: "change" | "delete";
  scopes: RoutineScope[];
  onConfirm: (scope: RoutineScope) => void;
  onClose: () => void;
  /** Back to what asked; without it, Cancel closes. */
  onBack?: () => void;
}) {
  const { event, day, what, scopes, onConfirm, onClose, onBack } = props;
  const [scope, setScope] = useState<RoutineScope>(scopes[0]);
  const verb = what === "change" ? "Change" : "Delete";
  return (
    <Modal
      title={`${verb} the routine`}
      onClose={onClose}
      width={360}
      footer={
        <>
          <span className="flex-1" />
          <button type="button" className={ui.quiet} onClick={onBack ?? onClose}>
            {onBack ? "Back" : "Cancel"}
          </button>
          <button type="button" className={what === "change" ? ui.primary : ui.danger} onClick={() => onConfirm(scope)} autoFocus>
            {verb}
          </button>
        </>
      }
    >
      <p className="text-[14px] text-soft">
        {event.title}, {formatDay(day)}. Which days?
      </p>
      <div className="grid gap-1" role="radiogroup" aria-label="Which days">
        {SCOPES.filter((s) => scopes.includes(s.value)).map((s) => (
          <label key={s.value} className="flex h-8 items-center gap-2.5 text-[14px] text-fg">
            <input type="radio" name="scope" checked={scope === s.value} onChange={() => setScope(s.value)} className="accent-[var(--ink-brand)]" />
            {s.label}
          </label>
        ))}
      </div>
    </Modal>
  );
}
