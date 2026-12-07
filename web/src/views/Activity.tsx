import { ArrowCounterClockwise, CircleNotch } from "@phosphor-icons/react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api, errorMessage } from "../lib/api";
import type { Activity } from "../lib/types";
import { cx, ui } from "../lib/ui";
import { formatStamp } from "../stores/me";
import { useVault } from "../stores/vault";
import { useOpenVault } from "../stores/vaults";
import { Avatar } from "./People";

/** What one entry says happened, after who did it. */
function says(a: Activity): string {
  const it = `“${a.title}”`;
  const where = a.detail ? `“${a.detail}”` : "the root";
  const [person, role] = a.detail.split(":");
  switch (a.action) {
    case "note.create":
      return `created ${it}`;
    case "note.edit":
      return `edited ${it}`;
    case "note.rename":
      return `renamed “${a.detail}” to ${it}`;
    case "note.move":
      return `moved ${it} to ${where}`;
    case "note.delete":
      return `deleted ${it}`;
    case "note.restore":
      return a.detail === "deleted" ? `brought back ${it}` : `restored an earlier version of ${it}`;
    case "folder.create":
      return `created the folder ${it}`;
    case "folder.import":
      return `imported ${a.detail === "1" ? "a note" : `${a.detail} notes`} into the folder ${it}`;
    case "folder.rename":
      return `renamed the folder “${a.detail}” to ${it}`;
    case "folder.move":
      return `moved the folder ${it} to ${where}`;
    case "folder.delete":
      return `deleted the folder ${it}${a.detail && a.detail !== "0" ? ` and the ${a.detail === "1" ? "note" : `${a.detail} notes`} in it` : ""}`;
    case "member.add":
      return `added ${a.title} as ${a.detail === "owner" ? "an owner" : a.detail === "editor" ? "an editor" : "a reader"}`;
    case "member.role":
      return `made ${a.title} ${a.detail === "owner" ? "an owner" : a.detail === "editor" ? "an editor" : "a reader"}`;
    case "member.remove":
      return a.detail === "left" ? "left the vault" : `took ${a.title} out of the vault`;
    case "share.add":
      return `shared ${it} with ${person} to ${role === "editor" ? "edit" : "read"}`;
    case "share.remove":
      return `stopped sharing ${it} with ${a.detail}`;
    case "vault.rename":
      return `renamed the vault “${a.detail}” to ${it}`;
    case "attachment.add":
      return `attached ${it}`;
    case "attachment.rename":
      return `renamed the file “${a.detail}” to ${it}`;
    case "attachment.delete":
      return `deleted the file ${it}`;
    case "board.create":
      return `made the board ${it} in ${where}`;
    case "board.add":
      return `put the board ${it} in ${where}`;
    case "board.move":
      return `moved the board ${it} to ${where}`;
    case "board.rename":
      return `renamed the board “${a.detail}” to ${it}`;
    case "board.remove":
      return `took the board ${it} out of the notes, for themselves`;
    case "board.delete":
      return `deleted the board ${it}`;
    case "calendar.create":
      return `made the calendar ${it} in ${where}`;
    case "calendar.move":
      return `moved the calendar ${it} to ${where}`;
    case "calendar.rename":
      return `renamed the calendar “${a.detail}” to ${it}`;
    case "calendar.delete":
      return `deleted the calendar ${it}`;
    case "diagram.create":
      return `made the diagram ${it} in ${where}`;
    case "diagram.move":
      return `moved the diagram ${it} to ${where}`;
    case "diagram.rename":
      return `renamed the diagram “${a.detail}” to ${it}`;
    case "diagram.restore":
      return `restored an earlier drawing of the diagram ${it}`;
    case "diagram.delete":
      return `deleted the diagram ${it}`;
  }
}

const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });

/** For a vault's owners: what happened in it, newest first, by day. A deleted note can be brought back from here. */
export function ActivityView() {
  const vault = useOpenVault();
  const notes = useVault((s) => s.notes);
  const [restoring, setRestoring] = useState<string | null>(null);
  const activity = useInfiniteQuery({
    queryKey: ["activity"],
    queryFn: ({ pageParam }) => api.activity(pageParam),
    initialPageParam: 0,
    getNextPageParam: (last) => (last.length === 100 ? last[last.length - 1].id : undefined),
    enabled: vault?.role === "owner",
  });

  if (vault?.role !== "owner") {
    return (
      <div className={ui.page}>
        <h1 className={ui.pageTitle}>Activity</h1>
        <p className={ui.pageMeta}>Only the vault's owners see its activity.</p>
      </div>
    );
  }

  const entries = activity.data?.pages.flat() ?? [];
  const days = new Map<string, Activity[]>();
  for (const a of entries) {
    const day = dayFormat.format(new Date(a.createdAt));
    days.set(day, [...(days.get(day) ?? []), a]);
  }

  const bringBack = async (a: Activity) => {
    setRestoring(a.noteId);
    try {
      const note = await api.undelete(a.noteId!);
      useVault.getState().upsertNote(note);
      useVault.getState().openNote(note.id);
    } catch (err) {
      useVault.getState().toast(errorMessage(err));
    } finally {
      setRestoring(null);
      void activity.refetch();
    }
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className={cx(ui.page, "max-w-[760px]")}>
        <h1 className={ui.pageTitle}>Activity</h1>
        <p className={ui.pageMeta}>What happened in {vault.name}, newest first. Only its owners see this.</p>
        {activity.isLoading && <CircleNotch className="mt-8 size-5 animate-spin text-muted" aria-label="Loading" />}
        {[...days].map(([day, list]) => (
          <section key={day} className="mt-8">
            <h2 className={cx(ui.sectionTitle, "mb-2")}>{day}</h2>
            <ul className="grid">
              {list.map((a) => {
                const open = a.noteId && notes[a.noteId];
                const deletedNote = a.action === "note.delete" && a.noteId && !notes[a.noteId];
                return (
                  <li key={a.id} className="flex items-center gap-3 border-b border-line py-2 text-[14px]">
                    {a.user ? <Avatar user={a.user} size={22} /> : <span className="size-[22px]" />}
                    <span className="min-w-0 flex-1 text-soft">
                      <span className="text-fg">{a.user ? a.user.displayName || a.user.username : "Someone"}</span> {says(a)}
                      {open && (
                        <button type="button" className="ml-2 text-accent hover:underline" onClick={() => useVault.getState().openNote(a.noteId!)}>
                          Open
                        </button>
                      )}
                    </span>
                    {deletedNote && (
                      <button type="button" className={cx(ui.quiet, "py-1")} disabled={restoring === a.noteId} onClick={() => void bringBack(a)}>
                        <ArrowCounterClockwise className="size-4" /> Bring back
                      </button>
                    )}
                    <span className="shrink-0 font-mono text-[12.5px] text-muted tabular-nums">{formatStamp(a.createdAt, "time")}</span>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        {!activity.isLoading && entries.length === 0 && <p className="mt-8 text-[14px] text-muted">Nothing yet.</p>}
        {activity.hasNextPage && (
          <button type="button" className={cx(ui.quiet, "mt-6 border border-line")} disabled={activity.isFetchingNextPage} onClick={() => void activity.fetchNextPage()}>
            Show older
          </button>
        )}
      </div>
    </div>
  );
}
