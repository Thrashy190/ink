// What a board's screen and the dialog of one of its cards share.
import { BookmarkSimple, Bug, CheckSquareOffset, type Icon } from "@phosphor-icons/react";
import { createContext, useContext } from "react";
import type { BoardDetail, Story, StoryKind } from "../lib/types";
import { isDone } from "../stores/planner";

/** Whether the open board can be changed: always one's own; a page of the tree, by whoever may edit its folder. */
export const Editable = createContext(true);
export const useEditable = () => useContext(Editable);

export const KINDS: Record<StoryKind, { label: string; icon: Icon; className: string }> = {
  story: { label: "Story", icon: BookmarkSimple, className: "text-accent" },
  task: { label: "Task", icon: CheckSquareOffset, className: "text-soft" },
  bug: { label: "Bug", icon: Bug, className: "text-danger" },
};

/** The stories a story waits for that are not done yet. */
export const waitingFor = (story: Story, detail: BoardDetail) =>
  story.blockedBy.map((id) => detail.stories.find((s) => s.id === id)).filter((s): s is Story => !!s && !isDone(s, detail));
