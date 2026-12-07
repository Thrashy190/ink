import { X } from "@phosphor-icons/react";
import { useState } from "react";
import { weekday, weekOrder } from "../lib/dates";
import { kindOf, type RepeatKind, WEEKDAY_NAMES } from "../lib/recurrence";
import type { Day } from "../lib/types";
import { cx, ui } from "../lib/ui";
import { useMe } from "../stores/me";
import { Field } from "./forms";
import { IconButton } from "./ui";

/**
 * How something repeats, for a task or a routine: once, every day, Monday to Friday, every week, every N days, on
 * chosen weekdays or every month; and, when it repeats, its last day.
 */
export function RepeatField({ day, repeat, until, onChange }: { day: Day; repeat: string; until: Day | null; onChange: (repeat: string, until: Day | null) => void }) {
  // Chosen days stay chosen days while only one is picked, or Monday to Friday: their rule alone reads as every
  // Sunday, or as Monday to Friday, and the days to pick from went away as soon as the choice was made
  const [pickingDays, setPickingDays] = useState(kindOf(repeat) === "days");
  const kind = pickingDays && repeat.startsWith("weekly:") ? "days" : kindOf(repeat);
  const weekStart = useMe((s) => s.settings.weekStart);
  const n = repeat.startsWith("every:") ? Number(repeat.slice(6)) : 2;
  const chosen = repeat.startsWith("weekly:") ? repeat.slice(7).split(",").map(Number) : [weekday(day)];
  const set = (next: string) => onChange(next, next ? until : null);
  const ruleFor = (k: RepeatKind): string => {
    switch (k) {
      case "":
      case "daily":
      case "monthly":
        return k;
      case "weekdays":
        return "weekly:1,2,3,4,5";
      case "weekly":
        return `weekly:${weekday(day)}`;
      case "every":
        return `every:${n}`;
      case "days":
        return `weekly:${chosen.join(",")}`;
    }
  };
  const toggle = (d: number) => {
    const next = chosen.includes(d) ? chosen.filter((x) => x !== d) : [...chosen, d].sort();
    if (next.length) set(`weekly:${next.join(",")}`);
  };

  return (
    <div className="grid gap-2.5">
      <Field label="Repeats">
        <div className="flex flex-wrap items-center gap-2">
          <select
            className={ui.select}
            value={kind}
            onChange={(e) => {
              setPickingDays(e.target.value === "days");
              set(ruleFor(e.target.value as RepeatKind));
            }}
          >
            <option value="">Does not repeat</option>
            <option value="daily">Every day</option>
            <option value="weekdays">Monday to Friday</option>
            <option value="weekly">Every {WEEKDAY_NAMES[weekday(day) - 1]}</option>
            <option value="days">On chosen days of the week</option>
            <option value="every">Every few days</option>
            <option value="monthly">Every month, on the {Number(day.slice(8))}</option>
          </select>
          {kind === "every" && (
            <label className="flex items-center gap-2 text-[14px] text-soft">
              every
              <input
                type="number"
                min={2}
                max={365}
                aria-label="Every how many days"
                className={cx(ui.inlineField, "w-16")}
                value={n}
                onChange={(e) => {
                  const v = Math.round(Number(e.target.value));
                  if (v >= 2 && v <= 365) set(`every:${v}`);
                }}
              />
              days
            </label>
          )}
        </div>
      </Field>
      {kind === "days" && (
        <div className="flex gap-1" role="group" aria-label="On these days">
          {weekOrder(weekStart).map((d) => (
            <button key={d} type="button" aria-pressed={chosen.includes(d)} title={WEEKDAY_NAMES[d - 1]} className={cx(ui.segment, "h-7 border border-line px-2")} onClick={() => toggle(d)}>
              {WEEKDAY_NAMES[d - 1].slice(0, 2)}
            </button>
          ))}
        </div>
      )}
      {kind !== "" && (
        <Field label="Last day">
          <div className="flex items-center gap-1">
            <input type="date" aria-label="Last day" className={cx(ui.inlineField, "w-44")} min={day} value={until ?? ""} onChange={(e) => onChange(repeat, e.target.value || null)} />
            {until ? <IconButton icon={X} label="No last day" onClick={() => onChange(repeat, null)} /> : <span className="text-[13px] text-muted">none: it goes on</span>}
          </div>
        </Field>
      )}
    </div>
  );
}
