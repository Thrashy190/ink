// A folder as a project: what is in it and in the folders inside it, together. How far along it is (the stories of its
// boards, the dated checkboxes of its notes), its boards, what comes up on its calendars, what is left to do in its
// notes, its notes by when they changed, and its diagrams.
import { CalendarBlank, FileText, FlowArrow, SquaresFour } from "@phosphor-icons/react";
import { useQueries } from "@tanstack/react-query";
import { useMemo } from "react";
import { NoteCheckItem } from "../components/NoteChecks";
import { api } from "../lib/api";
import { addDays, relativeDay, today as todayOf } from "../lib/dates";
import { folderPath, folderWithDescendants } from "../lib/folders";
import type { BoardDetail, Day } from "../lib/types";
import { cx, ui } from "../lib/ui";
import { useClock } from "../stores/me";
import { useMyChecks } from "../stores/noteChecks";
import { cardKey, isDone, keys, useDueStories, useEvents } from "../stores/planner";
import { useVault } from "../stores/vault";
import { KINDS } from "./boardParts";

const NOTES_SHOWN = 12;
const DAYS_AHEAD = 14;

export function ProjectView() {
  const id = useVault((s) => s.activeProjectId);
  const folders = useVault((s) => s.folders);
  const notes = useVault((s) => s.notes);
  const boardPages = useVault((s) => s.boardPages);
  const calendars = useVault((s) => s.calendars);
  const diagrams = useVault((s) => s.diagrams);
  const checks = useMyChecks();
  const today = todayOf();
  const clock = useClock();
  const folder = id ? folders[id] : undefined;
  const inside = useMemo(() => (id ? folderWithDescendants(id, folders) : new Set<string>()), [id, folders]);
  const within = (folderId: string | null) => folderId !== null && inside.has(folderId);

  const boards = Object.values(boardPages)
    .filter((b) => within(b.folderId))
    .sort((a, b) => a.name.localeCompare(b.name));
  const details = useQueries({ queries: boards.map((b) => ({ queryKey: keys.board(b.id), queryFn: () => api.board(b.id) })) });
  const cals = Object.values(calendars).filter((c) => within(c.folderId));
  const pictures = Object.values(diagrams).filter((d) => within(d.folderId));
  const its = Object.values(notes)
    .filter((n) => within(n.folderId))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const boxes = checks.filter((c) => within(notes[c.noteId]?.folderId ?? null));
  const open = boxes.filter((c) => !c.done).sort((a, b) => a.due.localeCompare(b.due));
  const coming = useEvents(today, addDays(today, DAYS_AHEAD)).data?.filter((e) => e.calendarId && cals.some((c) => c.id === e.calendarId) && !e.repeat) ?? [];
  const due = useDueStories(today, addDays(today, DAYS_AHEAD)).data?.filter((s) => !s.done && boards.some((b) => b.id === s.boardId)) ?? [];

  if (!folder) return <p className="p-8 text-[14px] text-muted">This folder is no longer there.</p>;

  // How far along: the stories of its boards and its notes' dated checkboxes
  const loaded = details.map((q) => q.data).filter((d): d is BoardDetail => !!d);
  const stories = loaded.flatMap((d) => d.stories.map((s) => isDone(s, d)));
  const total = stories.length + boxes.length;
  const done = stories.filter(Boolean).length + boxes.filter((c) => c.done).length;
  const share = total ? Math.round((done / total) * 100) : 0;
  const v = useVault.getState();
  const where = folderPath(folder.parentId, folders);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className={ui.page}>
        <p className="text-[13px] text-muted">{where.length ? `${where.join(" / ")} / ` : ""}Project</p>
        <h1 className={cx(ui.pageTitle, "mt-1")}>{folder.name}</h1>
        <p className={ui.pageMeta}>
          {[
            `${its.length} ${its.length === 1 ? "note" : "notes"}`,
            boards.length > 0 && `${boards.length} ${boards.length === 1 ? "board" : "boards"}`,
            cals.length > 0 && `${cals.length} ${cals.length === 1 ? "calendar" : "calendars"}`,
            total > 0 && `${done} of ${total} done`,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
        <div className="mt-5 h-1 w-full overflow-hidden rounded-full bg-line" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-label="Done">
          <div className="h-full bg-brand transition-[width] duration-500" style={{ width: `${share}%` }} />
        </div>

        <div className="mt-10 grid gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,340px)]">
          <div className="flex min-w-0 flex-col gap-10">
            {boards.length > 0 && (
              <Part title="Boards">
                {boards.map((b, i) => {
                  const d = details[i]?.data;
                  const all = d?.stories.length ?? 0;
                  const finished = d ? d.stories.filter((s) => isDone(s, d)).length : 0;
                  return (
                    <button key={b.id} type="button" onClick={() => v.openBoard(b.id)} className="grid w-full gap-1.5 rounded-md px-2 py-2 text-left transition-colors hover:bg-hover">
                      <span className="flex items-center gap-2">
                        <SquaresFour className="size-4 shrink-0 text-muted" />
                        <span className="min-w-0 flex-1 truncate text-[14.5px] text-fg">{b.name}</span>
                        <span className="font-mono text-[12.5px] text-muted tabular-nums">
                          {finished}/{all}
                        </span>
                      </span>
                      <span className="ml-6 h-0.5 overflow-hidden rounded-full bg-line-strong">
                        <span className="block h-full bg-brand" style={{ width: all ? `${(finished / all) * 100}%` : 0 }} />
                      </span>
                    </button>
                  );
                })}
              </Part>
            )}
            <Part title="To do in its notes" empty={open.length === 0 ? "Nothing left: give a checkbox a day (📅) and it shows here." : undefined}>
              {open.map((c) => (
                <NoteCheckItem key={`${c.noteId}:${c.from}`} check={c} />
              ))}
            </Part>
            <Part title="Notes" empty={its.length === 0 ? "No notes in it yet." : undefined}>
              {its.slice(0, NOTES_SHOWN).map((n) => (
                <button key={n.id} type="button" onClick={() => v.openNote(n.id)} className={cx(ui.row, "h-8")}>
                  <FileText className="size-4 shrink-0 text-muted" />
                  <span className="min-w-0 flex-1 truncate">{n.title}</span>
                  <span className="shrink-0 text-[12.5px] text-muted">{n.folderId !== folder.id ? folders[n.folderId!]?.name : ""}</span>
                </button>
              ))}
              {its.length > NOTES_SHOWN && <p className="px-2 pt-1 text-[13px] text-muted">And {its.length - NOTES_SHOWN} more in the tree.</p>}
            </Part>
          </div>
          <aside className="flex min-w-0 flex-col gap-10">
            <Part title="Coming up" empty={coming.length + due.length === 0 ? `Nothing in the next ${DAYS_AHEAD} days.` : undefined}>
              {[
                ...coming.map((e) => ({ day: e.day, key: e.id, el: <ComingRow day={e.day} today={today} what={e.title} when={e.starts ? clock.time(e.starts) : "All day"} icon={<CalendarBlank className="size-3.5 shrink-0 text-muted" />} onOpen={() => v.openCalendar(e.calendarId)} /> })),
                ...due.map((s) => {
                  const kind = KINDS[s.kind] ?? KINDS.story;
                  return {
                    day: s.dueOn!,
                    key: s.id,
                    el: (
                      <ComingRow
                        day={s.dueOn!}
                        today={today}
                        what={`${cardKey(s.boardKey, s.number)} ${s.title}`}
                        when="Due"
                        icon={<kind.icon className={cx("size-3.5 shrink-0", kind.className)} />}
                        onOpen={() => v.openStory(s.boardId, s.id)}
                      />
                    ),
                  };
                }),
              ]
                .sort((a, b) => a.day.localeCompare(b.day))
                .map((x) => (
                  <div key={x.key}>{x.el}</div>
                ))}
            </Part>
            {cals.length > 0 && (
              <Part title="Calendars">
                {cals.map((c) => (
                  <button key={c.id} type="button" onClick={() => v.openCalendar(c.id)} className={ui.row}>
                    <span className={ui.dot} style={{ background: c.color }} />
                    <span className="truncate">{c.name}</span>
                  </button>
                ))}
              </Part>
            )}
            {pictures.length > 0 && (
              <Part title="Diagrams">
                {pictures.map((d) => (
                  <button key={d.id} type="button" onClick={() => v.openDiagram(d.id)} className={ui.row}>
                    <FlowArrow className="size-4 shrink-0 text-muted" />
                    <span className="truncate">{d.name}</span>
                  </button>
                ))}
              </Part>
            )}
          </aside>
        </div>
      </div>
    </div>
  );
}

function Part({ title, empty, children }: { title: string; empty?: string; children?: React.ReactNode }) {
  return (
    <section aria-label={title}>
      <h2 className={cx(ui.sectionTitle, "mb-2 px-2")}>{title}</h2>
      {empty ? <p className="px-2 text-[13.5px] text-muted">{empty}</p> : <div className="flex flex-col">{children}</div>}
    </section>
  );
}

function ComingRow({ day, today, what, when, icon, onOpen }: { day: Day; today: Day; what: string; when: string; icon: React.ReactNode; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="flex min-h-8 w-full items-center gap-2.5 rounded-md px-2 text-left transition-colors hover:bg-hover">
      {icon}
      <span className="min-w-0 flex-1 truncate text-[14px] text-fg">{what}</span>
      <span className="shrink-0 text-[12.5px] text-muted">
        {relativeDay(day, today)} · {when}
      </span>
    </button>
  );
}
