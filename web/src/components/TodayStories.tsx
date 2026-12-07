import { CaretRight, Check, SquaresFour } from "@phosphor-icons/react";
import { useState } from "react";
import { relativeDay } from "../lib/dates";
import type { Day, DueStory } from "../lib/types";
import { cx, ui } from "../lib/ui";
import { cardKey, completeStory, useTodayStories } from "../stores/planner";
import { useMe } from "../stores/me";
import { mayChangePage, useVault } from "../stores/vault";
import { Checklist, stepCount } from "./Checklist";

/** The stories in progress or due on the person's boards and those given to them on boards of the tree, when they
 * want them in Today (Settings). Checking one off moves it to its board's done column. */
export function TodayStories({ day, now }: { day: Day; now: Day }) {
  const wanted = useMe((s) => s.settings.storiesInToday);
  const stories = useTodayStories(day, wanted && day === now).data ?? [];
  if (!wanted || day !== now || stories.length === 0) return null;
  return (
    <section aria-label="Stories">
      <div className="mb-1 flex h-7 items-center gap-2 px-2">
        <SquaresFour className="size-3.5 text-muted" />
        <h2 className="text-[14px] font-medium text-fg">Stories</h2>
        <span className="font-mono text-[12.5px] text-muted tabular-nums">{stories.length}</span>
      </div>
      {stories.map((s) => (
        <StoryRow key={s.id} story={s} day={day} />
      ))}
    </section>
  );
}

function StoryRow({ story, day }: { story: DueStory; day: Day }) {
  const [open, setOpen] = useState(false);
  const steps = stepCount(story.items, false, day);
  const late = story.dueOn !== null && story.dueOn < day;
  // A board of the tree the person may only read: the story is theirs to see, not to move
  const canMove = useVault((s) => !s.boardPages[story.boardId] || mayChangePage("board", story.boardId, s));
  return (
    <div>
      <div className="group flex min-h-8 items-center gap-2.5 rounded-md px-2 transition-colors hover:bg-hover">
        <button type="button" role="checkbox" aria-checked={false} aria-label={`Mark “${story.title}” as done`} className={ui.check} disabled={!story.doneColumnId || !canMove} onClick={() => void completeStory(story)}>
          <Check weight="bold" className="size-2.5 opacity-0" />
        </button>
        <button type="button" className="min-w-0 flex-1 truncate py-1 text-left text-[14.5px] text-fg" onClick={() => useVault.getState().openStory(story.boardId, story.id)}>
          {story.title}
        </button>
        <span className="shrink-0 text-[12.5px] text-muted">
          <span className="font-mono text-[12px]">{cardKey(story.boardKey, story.number)}</span> · {story.boardName}
        </span>
        {story.dueOn && <span className={cx("shrink-0 text-[12.5px]", late ? "text-accent" : "text-muted")}>{relativeDay(story.dueOn, day)}</span>}
        {steps && (
          <button
            type="button"
            aria-expanded={open}
            aria-label={`${open ? "Hide" : "Show"} the steps of “${story.title}”: ${steps} done`}
            className="flex shrink-0 items-center gap-1 rounded px-1 font-mono text-[12.5px] text-muted tabular-nums hover:text-fg"
            onClick={() => setOpen(!open)}
          >
            {steps}
            <CaretRight weight="bold" className={cx("size-2.5 transition-transform", open && "rotate-90")} />
          </button>
        )}
      </div>
      {open && (
        <div className="ml-6.5">
          <Checklist items={story.items} parent={{ storyId: story.id }} day={day} compact />
        </div>
      )}
    </div>
  );
}
