import { Check, X } from "@phosphor-icons/react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { clock, parseTime } from "../lib/dates";
import { cx, ui } from "../lib/ui";
import { useClock } from "../stores/me";
import { IconButton } from "./ui";

/** A dialog over the app. Escape and a click outside close it. */
export function Modal({ title, onClose, children, footer, width = 440 }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; width?: number }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return createPortal(
    <div className="fixed inset-0 z-40 flex items-start justify-center bg-black/40 pt-[12vh]" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-label={title}
        style={{ width }}
        className={cx(ui.popover, "flex max-h-[84vh] max-w-[92vw] animate-enter flex-col")}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex h-11 shrink-0 items-center border-b border-line pr-2 pl-4">
          <h2 className="flex-1 text-[14px] font-medium text-fg">{title}</h2>
          <IconButton icon={X} label="Close (Esc)" onClick={onClose} />
        </div>
        {/* Taller than the window, what is inside scrolls between the title and the buttons */}
        <div className="grid min-h-0 gap-3.5 overflow-y-auto p-4">{children}</div>
        {footer && <div className="flex shrink-0 items-center gap-2 border-t border-line px-4 py-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export const Field = ({ label, children, className }: { label: string; children: ReactNode; className?: string }) => (
  <label className={cx(ui.label, className)}>
    {label}
    {children}
  </label>
);

export function Segmented<T extends string>({ options, value, onChange, label }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div className={ui.segmented} role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} className={ui.segment} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function ColorPicker({ colors, value, onChange }: { colors: string[]; value: string; onChange: (c: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Colour">
      {colors.map((c) => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={c === value}
          aria-label={c}
          onClick={() => onChange(c)}
          style={{ background: c }}
          className="grid size-5 place-items-center rounded-full ring-offset-2 ring-offset-raised transition-transform hover:scale-110 aria-checked:ring-1 aria-checked:ring-fg"
        >
          {c === value && <Check weight="bold" className="size-3 text-black/70" />}
        </button>
      ))}
    </div>
  );
}

/**
 * A one-line input that adds something on Enter and clears itself, for "Add a task", "Add a story"…
 * Escape clears it and gives the focus back.
 */
export function QuickAdd({ placeholder, onAdd, className, autoFocus, onCancel }: { placeholder: string; onAdd: (text: string) => void; className?: string; autoFocus?: boolean; onCancel?: () => void }) {
  const [value, setValue] = useState("");
  const ref = useRef<HTMLInputElement>(null);
  return (
    <input
      ref={ref}
      value={value}
      autoFocus={autoFocus}
      placeholder={placeholder}
      aria-label={placeholder}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter" && value.trim()) {
          onAdd(value.trim());
          setValue("");
        } else if (e.key === "Escape") {
          setValue("");
          ref.current?.blur();
          onCancel?.();
        }
      }}
      onBlur={() => !value.trim() && onCancel?.()}
      className={cx("h-8 w-full min-w-0 bg-transparent text-[14.5px] text-fg outline-none placeholder:text-muted", className)}
    />
  );
}

/** Text that turns into an input when clicked, and saves on Enter or when it loses focus. */
export function EditableText({ value, onSave, className, label }: { value: string; onSave: (v: string) => void; className?: string; label: string }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  if (!editing)
    return (
      <button type="button" title={`Rename ${label}`} className={cx("min-w-0 truncate text-left", className)} onClick={() => setEditing(true)}>
        {value}
      </button>
    );
  const save = () => {
    setEditing(false);
    if (draft.trim() && draft.trim() !== value) onSave(draft.trim());
    else setDraft(value);
  };
  return (
    <input
      autoFocus
      value={draft}
      aria-label={label}
      onChange={(e) => setDraft(e.target.value)}
      onFocus={(e) => e.target.select()}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === "Enter") save();
        if (e.key === "Escape") {
          setDraft(value);
          setEditing(false);
        }
      }}
      className={cx("min-w-0 rounded bg-transparent outline-1 outline-line-strong", className)}
    />
  );
}

const QUARTERS = Array.from({ length: 96 }, (_, i) => clock(i * 15));

/** A time of day ("09:30") shown and picked on the person's own clock, 12 or 24 hours, whatever the browser's language:
 * typed ("930", "9:30 pm") or chosen from the quarters of the day. */
export function TimeField({ value, onChange, label, min }: { value: string; onChange: (v: string) => void; label?: string; min?: string }) {
  const { time } = useClock();
  const [text, setText] = useState(time(value));
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  // Whether the arrows chose the quarter lit since anything was typed: Enter takes it then, and what was typed otherwise
  const [arrowed, setArrowed] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const id = useId();
  useEffect(() => setText(time(value)), [value, time]);
  const choices = min ? QUARTERS.filter((q) => q > min) : QUARTERS;
  // Opened, the list shows the time chosen, or the quarter after it
  useEffect(() => {
    if (!open) return;
    const at = Math.max(0, choices.findIndex((q) => q >= value));
    setActive(at);
    list.current?.children[at]?.scrollIntoView({ block: "center" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  useEffect(() => {
    if (open && active >= 0) list.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [open, active]);
  const pick = (v: string) => {
    setOpen(false);
    setArrowed(false);
    setText(time(v));
    if (v !== value) onChange(v);
  };
  const commit = () => {
    const v = parseTime(text);
    if (v) pick(v);
    else (setText(time(value)), setOpen(false));
  };
  return (
    <div className="relative">
      <input
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={`${id}-times`}
        aria-activedescendant={open && active >= 0 ? `${id}-${active}` : undefined}
        className={ui.textField}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setArrowed(false);
          setOpen(true);
        }}
        onFocus={(e) => e.target.select()}
        onClick={() => setOpen(true)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (!open) return setOpen(true);
            setArrowed(true);
            setActive((a) => Math.max(0, Math.min(choices.length - 1, a + (e.key === "ArrowDown" ? 1 : -1))));
          } else if (e.key === "Enter") {
            e.preventDefault();
            if (open && arrowed && active >= 0) pick(choices[active]);
            else commit();
          } else if (e.key === "Escape" && open) {
            e.stopPropagation();
            e.nativeEvent.stopImmediatePropagation();
            setOpen(false);
            setText(time(value));
          }
        }}
      />
      {open && (
        <ul
          ref={list}
          id={`${id}-times`}
          role="listbox"
          aria-label={label ? `${label}: times` : "Times"}
          className={cx(ui.popover, "absolute inset-x-0 top-full z-10 mt-1 max-h-52 overflow-y-auto p-1")}
          // Keeps the field focused, so choosing does not blur it first
          onMouseDown={(e) => e.preventDefault()}
        >
          {choices.map((q, i) => (
            <li
              key={q}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseEnter={() => setActive(i)}
              onClick={() => pick(q)}
              className={cx("cursor-pointer rounded px-2 py-1 font-mono text-[13px] text-soft aria-selected:bg-hover aria-selected:text-fg", q === value && "text-accent")}
            >
              {time(q)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
