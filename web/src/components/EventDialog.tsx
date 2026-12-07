import { Trash } from "@phosphor-icons/react";
import { useState } from "react";
import { defaultColor } from "../lib/calendars";
import { clock, minutes } from "../lib/dates";
import { PALETTE } from "../lib/palette";
import type { Area, CalendarEvent, Day } from "../lib/types";
import { ui } from "../lib/ui";
import { useSession } from "../stores/session";
import { createEvent, deleteEvent, updateEvent } from "../stores/planner";
import { mayChangePage, mayCreateIn, useVault } from "../stores/vault";
import { ColorPicker, Field, Modal } from "./forms";
import { RepeatField } from "./RepeatField";

export interface EventDraft {
  day: Day;
  starts: string | null;
  ends: string | null;
  /** The calendar page it goes on; none: the person's own. */
  calendarId?: string | null;
}

/** Creates an event from a draft, or edits an existing one: on the person's own calendar or a calendar page. */
export function EventDialog({ event, draft, areas, onClose }: { event?: CalendarEvent; draft?: EventDraft; areas: Area[]; onClose: () => void }) {
  const start = event ?? draft!;
  const me = useSession((s) => s.info?.user?.id);
  const calendars = useVault((s) => s.calendars);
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
  const [day, setDay] = useState(start.day);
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

  const save = () => {
    if (readOnly) return onClose();
    if (!title.trim()) return setError("Give the event a title");
    if (!allDay && minutes(ends) <= minutes(starts)) return setError("The event must end after it starts");
    if (until && until < day) return setError("The last day can't be before the first");
    const values = {
      title: title.trim(),
      day,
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
    void (event ? updateEvent(event, values) : createEvent(values));
    onClose();
  };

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
          <Field label={repeat ? "First day" : "Day"}>
            <input type="date" className={ui.textField} value={day} onChange={(e) => e.target.value && setDay(e.target.value)} />
          </Field>
          <label className="flex h-8 items-center gap-2 text-[14px] text-soft">
            <input type="checkbox" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} className="accent-[var(--ink-brand)]" />
            All day
          </label>
        </div>
        {!allDay && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Starts">
              <input
                type="time"
                className={ui.textField}
                value={starts}
                onChange={(e) => {
                  const next = e.target.value;
                  if (!next) return;
                  // Keep the length when the start moves
                  const length = Math.max(15, minutes(ends) - minutes(starts));
                  setStarts(next);
                  setEnds(clock(Math.min(minutes(next) + length, 23 * 60 + 59)));
                }}
              />
            </Field>
            <Field label="Ends">
              <input type="time" className={ui.textField} value={ends} onChange={(e) => e.target.value && setEnds(e.target.value)} />
            </Field>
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
        {event?.repeat && !readOnly && <p className="text-[13px] text-muted">Changes apply to every day of the routine.</p>}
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
    </Modal>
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
