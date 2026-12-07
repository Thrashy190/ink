import { Check, X } from "@phosphor-icons/react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cx, ui } from "../lib/ui";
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
        className={cx(ui.popover, "max-w-[92vw] animate-enter")}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex h-11 items-center border-b border-line pr-2 pl-4">
          <h2 className="flex-1 text-[14px] font-medium text-fg">{title}</h2>
          <IconButton icon={X} label="Close (Esc)" onClick={onClose} />
        </div>
        <div className="grid gap-3.5 p-4">{children}</div>
        {footer && <div className="flex items-center gap-2 border-t border-line px-4 py-3">{footer}</div>}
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
