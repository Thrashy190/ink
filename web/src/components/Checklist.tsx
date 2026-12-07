import { Check, Plus, X } from "@phosphor-icons/react";
import { useState } from "react";
import type { ChecklistItem, Day } from "../lib/types";
import { cx, ui } from "../lib/ui";
import { addItem, deleteItem, itemDone, renameItem, setItemDone } from "../stores/planner";
import { QuickAdd } from "./forms";
import { IconButton } from "./ui";

/**
 * A task's or a story's steps, checked on day. A repeating task's steps start over each day; others stay checked.
 * compact is the inline list under a task in Today: no adding, smaller rows.
 */
export function Checklist({
  items,
  parent,
  repeating = false,
  day,
  compact,
}: {
  items: ChecklistItem[];
  parent: { taskId?: string; storyId?: string };
  repeating?: boolean;
  day: Day;
  compact?: boolean;
}) {
  const sorted = [...items].sort((a, b) => a.position - b.position);
  return (
    <div className="flex flex-col" role="list" aria-label="Steps">
      {sorted.map((item) => (
        <Step key={item.id} item={item} repeating={repeating} day={day} compact={compact} />
      ))}
      {!compact && (
        <div className="flex items-center gap-2.5 px-2">
          <Plus className="size-4 shrink-0 text-muted" />
          <QuickAdd placeholder="Add a step" className="text-[14px]" onAdd={(text) => void addItem(parent, text)} />
        </div>
      )}
    </div>
  );
}

function Step({ item, repeating, day, compact }: { item: ChecklistItem; repeating: boolean; day: Day; compact?: boolean }) {
  const done = itemDone(item, repeating, day);
  const [editing, setEditing] = useState(false);
  return (
    <div role="listitem" className={cx("group flex items-center gap-2.5 rounded-md px-2 transition-colors hover:bg-hover", compact ? "min-h-7" : "min-h-8")}>
      <button
        type="button"
        role="checkbox"
        aria-checked={done}
        aria-label={done ? `Mark “${item.text}” as not done` : `Mark “${item.text}” as done`}
        data-on={done || undefined}
        className={ui.check}
        onClick={() => void setItemDone(item, repeating, day, !done)}
      >
        {done && <Check weight="bold" className="size-2.5" />}
      </button>
      {editing ? (
        <input
          autoFocus
          defaultValue={item.text}
          aria-label="Step"
          className="h-7 min-w-0 flex-1 bg-transparent text-[14px] text-fg outline-none"
          onBlur={(e) => {
            setEditing(false);
            const text = e.target.value.trim();
            if (text && text !== item.text) void renameItem(item, text);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") {
              e.currentTarget.value = item.text;
              e.currentTarget.blur();
            }
          }}
        />
      ) : (
        <button
          type="button"
          onClick={() => setEditing(true)}
          className={cx("min-w-0 flex-1 truncate py-0.5 text-left", compact ? "text-[13.5px]" : "text-[14px]", done ? "text-muted line-through decoration-faint" : "text-soft")}
        >
          {item.text}
        </button>
      )}
      {!compact && <IconButton icon={X} label={`Delete the step “${item.text}”`} className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100" onClick={() => void deleteItem(item)} />}
    </div>
  );
}

/** "2/5": steps done of all, or nothing when there are none. */
export function stepCount(items: ChecklistItem[], repeating: boolean, day: Day): string | null {
  if (!items.length) return null;
  return `${items.filter((i) => itemDone(i, repeating, day)).length}/${items.length}`;
}
