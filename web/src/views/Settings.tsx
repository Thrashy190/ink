import { ArrowDown, ArrowUp, Plus, Trash } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { IconButton } from "../components/ui";
import { folderPath } from "../lib/folders";
import { type CommandId, COMMANDS, comboFor, comboOf, parseShortcuts, showCombo, writeShortcuts } from "../lib/shortcuts";
import { DAILY_FORMATS, dailyTitle } from "../lib/templates";
import type { ClockStyle, WeekStart } from "../lib/dates";
import type { Accent, Theme } from "../lib/theme";
import type { AttachmentPlace, StartScreen, UserSettings, VaultSettings } from "../lib/types";
import { cx, ui } from "../lib/ui";
import { useMe } from "../stores/me";
import { useVault } from "../stores/vault";
import { useOpenVault } from "../stores/vaults";

const PLACES: { value: AttachmentPlace["where"]; label: string }[] = [
  { value: "folder", label: "In one folder" },
  { value: "same", label: "In the note's folder" },
  { value: "subfolder", label: "In a folder inside the note's folder" },
  { value: "root", label: "At the root of the vault" },
];

const THEMES = [
  { value: "dark", label: "Dark" },
  { value: "light", label: "Light" },
  { value: "system", label: "The same as this device" },
];

const WEEK_STARTS = [
  { value: "1", label: "Monday" },
  { value: "7", label: "Sunday" },
  { value: "6", label: "Saturday" },
];

const STARTS = [
  { value: "left", label: "Where you left off" },
  { value: "today", label: "Today" },
  { value: "note", label: "The last note you had open" },
  { value: "calendar", label: "The calendar" },
];

const TEXT_SIZES = [
  { value: "small", label: "Small" },
  { value: "medium", label: "Medium" },
  { value: "large", label: "Large" },
];

const NOTE_WIDTHS = [
  { value: "narrow", label: "Narrow" },
  { value: "medium", label: "Medium" },
  { value: "wide", label: "Wide" },
  { value: "full", label: "The whole window" },
];

const EDITOR_MODES = [
  { value: "preview", label: "Formatted as you type" },
  { value: "plain", label: "Plain Markdown, as written" },
];

const NOTE_FONTS = [
  { value: "sans", label: "Sans serif (Geist)" },
  { value: "serif", label: "Serif (Newsreader)" },
  { value: "mono", label: "Monospaced (Geist Mono)" },
];

const CLOCKS = [
  { value: "24h", label: "24-hour (14:30)" },
  { value: "12h", label: "12-hour (2:30 PM)" },
];

/** Settings: for the open vault, chosen by its owners; and for this browser. */
export function SettingsView() {
  const vault = useOpenVault();
  const owner = vault?.role === "owner";
  const settings = useVault((s) => s.settings);
  const showFiles = useVault((s) => s.showAttachments);
  const graph = useVault((s) => s.graph);
  const me = useMe((s) => s.settings);
  const setMine = (patch: Partial<UserSettings>) => void useMe.getState().set(patch);
  // Opened at a section (the person's own, from their account's menu): scrolled to it
  const section = useVault((s) => s.settingsSection);
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!section) return;
    scroller.current?.querySelector(`section[aria-label="${section}"]`)?.scrollIntoView({ block: "start" });
    useVault.setState({ settingsSection: null });
  }, [section]);

  return (
    <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto">
      <div className={cx(ui.page, "max-w-[760px]")}>
        <h1 className={ui.pageTitle}>Settings</h1>
        <p className={ui.pageMeta}>{owner ? `For ${vault?.name}, and for you in it.` : `Chosen by the owners of ${vault?.name}; and yours, below.`}</p>

        <Section title="Attachments" note={`Images (PNG, JPEG, GIF, WebP) and PDFs, up to ${settings.uploadMaxMB ?? 10} MB each. Drop or paste them in a note, or type /file. They show where they are written as ![[name]].`}>
          <AttachmentSettings settings={settings} editable={owner} />
        </Section>

        <Section title="Daily notes" note="One note for each day, opened from Today and the calendar. {{title}}, {{date}} and {{time}} in the template become the note's title and the moment it is made.">
          <DailySettings settings={settings} editable={owner} />
        </Section>

        <Section title="New boards" note="The columns each new board starts with; each board's own can change after.">
          <BoardColumnSettings settings={settings} editable={owner} />
        </Section>

        <Section title="Note templates" note="What new notes start with in a folder and in the folders inside it; the nearest one wins. {{date}} and {{time}} work here too, and {{title}} is the title a note has when it is made (Untitled, for a new note you name after).">
          <TemplateSettings settings={settings} editable={owner} />
        </Section>

        <Section title="Just for you" note="Kept with your account, in every vault.">
          <Choice label="Theme" value={me.theme} options={THEMES} onChange={(v) => setMine({ theme: v as Theme })} />
          <AccentChoice value={me.accent} onChange={(accent) => setMine({ accent })} />
          <SidebarSections order={me.sidebar} hidden={me.sidebarHidden} onChange={(sidebar, sidebarHidden) => setMine({ sidebar, sidebarHidden })} />
          <Choice label="Notes show" value={me.editorMode} options={EDITOR_MODES} onChange={(v) => setMine({ editorMode: v as typeof me.editorMode })} />
          <Choice label="Text in notes" value={me.textSize} options={TEXT_SIZES} onChange={(v) => setMine({ textSize: v as typeof me.textSize })} />
          <Choice label="Width of notes" value={me.noteWidth} options={NOTE_WIDTHS} onChange={(v) => setMine({ noteWidth: v as typeof me.noteWidth })} />
          <Choice label="Font of notes" value={me.noteFont} options={NOTE_FONTS} onChange={(v) => setMine({ noteFont: v as typeof me.noteFont })} />
          <Choice label="Weeks start on" value={String(me.weekStart)} options={WEEK_STARTS} onChange={(v) => setMine({ weekStart: Number(v) as WeekStart })} />
          <Choice label="Clock" value={me.clock} options={CLOCKS} onChange={(v) => setMine({ clock: v as ClockStyle })} />
          <Choice label="Ink opens on" value={me.start} options={STARTS} onChange={(v) => setMine({ start: v as StartScreen })} />
          <Check
            label="Show in Today the stories in progress or due on your boards, and those given to you"
            checked={me.storiesInToday}
            onChange={(v) => setMine({ storiesInToday: v })}
          />
        </Section>

        <Section title="Keyboard shortcuts" note="Yours, in every vault. Click a command's keys, then press the ones you want: Ctrl or Alt with a key, or F1 to F12.">
          <Shortcuts list={me.shortcuts} onChange={(shortcuts) => setMine({ shortcuts })} />
        </Section>

        <Section title="On this computer" note="Kept in this browser, for this vault.">
          <Check label="Show attachments in the file tree" checked={showFiles} onChange={(v) => useVault.getState().setShowAttachments(v)} />
          <Check label="Show attachments in the graph" checked={graph.showAttachments} onChange={(v) => useVault.getState().setGraph({ showAttachments: v })} />
        </Section>
      </div>
    </div>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="mt-10 border-t border-line pt-5" aria-label={title}>
      <h2 className="font-serif text-[1.35rem] font-medium text-fg">{title}</h2>
      {note && <p className="mt-1 text-[13.5px] text-muted">{note}</p>}
      <div className="mt-4 grid gap-3">{children}</div>
    </section>
  );
}

function Choice({ label, value, options, onChange }: { label: string; value: string; options: { value: string; label: string }[]; onChange: (v: string) => void }) {
  return (
    <label className="flex items-center gap-2.5 text-[14px] text-soft">
      <span className="w-40 shrink-0">{label}</span>
      <select className={ui.select} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

// The fill of each accent, for its swatch (styles.css has every colour of each)
const ACCENTS: { value: Accent; label: string; fill: string }[] = [
  { value: "aqua", label: "Aqua", fill: "#05696b" },
  { value: "blue", label: "Blue", fill: "#2c5fa8" },
  { value: "violet", label: "Violet", fill: "#6247aa" },
  { value: "rose", label: "Rose", fill: "#a8355a" },
  { value: "amber", label: "Amber", fill: "#8a5300" },
  { value: "green", label: "Green", fill: "#2f7038" },
];

function AccentChoice({ value, onChange }: { value: Accent; onChange: (a: Accent) => void }) {
  return (
    <div className="flex items-center gap-2.5 text-[14px] text-soft" role="radiogroup" aria-label="Accent">
      <span className="w-40 shrink-0">Accent</span>
      <div className="flex gap-2">
        {ACCENTS.map((a) => (
          <button
            key={a.value}
            type="button"
            role="radio"
            aria-checked={a.value === value}
            aria-label={a.label}
            title={a.label}
            onClick={() => onChange(a.value)}
            style={{ background: a.fill }}
            className="size-6 rounded-full ring-offset-2 ring-offset-bg transition-transform hover:scale-110 aria-checked:ring-2 aria-checked:ring-fg"
          />
        ))}
      </div>
    </div>
  );
}

const SECTION_NAMES: Record<string, string> = { pinned: "Pinned", boards: "Boards", diagrams: "Diagrams" };

/** The sidebar's sections above the notes: shown or hidden, and in which order. */
function SidebarSections({ order, hidden, onChange }: { order: string; hidden: string; onChange: (order: string, hidden: string) => void }) {
  const list = order.split(",");
  const off = new Set(hidden.split(",").filter(Boolean));
  const move = (i: number, by: -1 | 1) => {
    const next = [...list];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    onChange(next.join(","), hidden);
  };
  const toggle = (name: string) => {
    if (off.has(name)) off.delete(name);
    else off.add(name);
    onChange(order, [...off].join(","));
  };
  return (
    <div className="flex items-start gap-2.5 text-[14px] text-soft" role="group" aria-label="Sidebar">
      <span className="w-40 shrink-0 pt-1">Sidebar</span>
      <ol className="grid gap-1">
        {list.map((name, i) => (
          <li key={name} className="flex items-center gap-2">
            <label className="flex w-28 items-center gap-2">
              <input type="checkbox" className="size-4 accent-[var(--ink-brand)]" checked={!off.has(name)} onChange={() => toggle(name)} />
              {SECTION_NAMES[name]}
            </label>
            <IconButton icon={ArrowUp} label={`Move ${SECTION_NAMES[name]} up`} disabled={i === 0} onClick={() => move(i, -1)} />
            <IconButton icon={ArrowDown} label={`Move ${SECTION_NAMES[name]} down`} disabled={i === list.length - 1} onClick={() => move(i, 1)} />
          </li>
        ))}
        <li className="pt-0.5 text-[13px] text-muted">Then the notes.</li>
      </ol>
    </div>
  );
}

function Shortcuts({ list, onChange }: { list: string; onChange: (list: string) => void }) {
  const [recording, setRecording] = useState<CommandId | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const own = parseShortcuts(list);
  const choose = (id: CommandId, e: React.KeyboardEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Escape") return setRecording(null);
    const combo = comboOf(e.nativeEvent);
    if (!combo) return;
    if (!/^(Ctrl|Alt)\+|^(Shift\+)?F\d+$/.test(combo)) return setProblem("Use Ctrl or Alt with the key (or one of F1 to F12).");
    const taken = COMMANDS.find((c) => c.id !== id && comboFor(c.id, list) === combo);
    if (taken) return setProblem(`${showCombo(combo)} is already ${taken.label}.`);
    const next = { ...own, [id]: combo };
    if (combo === COMMANDS.find((c) => c.id === id)!.combo) delete next[id];
    setProblem(null);
    setRecording(null);
    onChange(writeShortcuts(next));
  };
  return (
    <div className="grid gap-1.5">
      {COMMANDS.map((c) => (
        <div key={c.id} className="flex items-center gap-2.5 text-[14px] text-soft">
          <span className="w-56 shrink-0">{c.label}</span>
          <button
            type="button"
            data-recording-keys={recording === c.id || undefined}
            onClick={() => (setProblem(null), setRecording(recording === c.id ? null : c.id))}
            onKeyDown={(e) => recording === c.id && choose(c.id, e)}
            onBlur={() => recording === c.id && setRecording(null)}
            className={cx(ui.kbd, "inline-flex min-w-28 justify-center px-2 py-1 text-[13px]", recording === c.id && "ring-1 ring-accent")}
          >
            {recording === c.id ? "Press the keys…" : showCombo(comboFor(c.id, list))}
          </button>
          {own[c.id] && (
            <button
              type="button"
              className="text-[13px] text-muted hover:text-fg"
              onClick={() => {
                const next = { ...own };
                delete next[c.id];
                onChange(writeShortcuts(next));
              }}
            >
              Back to {showCombo(c.combo)}
            </button>
          )}
        </div>
      ))}
      {problem && <p className="text-[13px] text-danger">{problem}</p>}
    </div>
  );
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center gap-2.5 text-[14px] text-soft">
      <input type="checkbox" className="size-4 accent-[var(--ink-brand)]" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

/** Where a place puts files, as a phrase: "in Assets/Images". */
function describe(p: AttachmentPlace): string {
  switch (p.where) {
    case "folder":
      return `in the folder ${p.folder || "…"}`;
    case "same":
      return "in the note's folder";
    case "subfolder":
      return `in ${p.subfolder || "…"}, inside the note's folder`;
    case "root":
      return "at the root";
  }
}

function PlaceFields({ place, onChange, disabled, label }: { place: AttachmentPlace; onChange: (p: AttachmentPlace) => void; disabled: boolean; label: string }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select aria-label={label} className={ui.select} value={place.where} disabled={disabled} onChange={(e) => onChange({ ...place, where: e.target.value as AttachmentPlace["where"] })}>
        {PLACES.map((p) => (
          <option key={p.value} value={p.value}>
            {p.label}
          </option>
        ))}
      </select>
      {place.where === "folder" && (
        <input
          aria-label="The folder, as a path"
          className={cx(ui.inlineField, "w-56")}
          placeholder="Attachments"
          value={place.folder ?? ""}
          disabled={disabled}
          onChange={(e) => onChange({ ...place, folder: e.target.value })}
        />
      )}
      {place.where === "subfolder" && (
        <input
          aria-label="The folder's name"
          className={cx(ui.inlineField, "w-56")}
          placeholder="attachments"
          value={place.subfolder ?? ""}
          disabled={disabled}
          onChange={(e) => onChange({ ...place, subfolder: e.target.value })}
        />
      )}
    </div>
  );
}

/** Where new attachments go, and the folders with a place of their own. */
const CATEGORIES = [
  { value: "todo", label: "To do" },
  { value: "doing", label: "In progress" },
  { value: "done", label: "Done" },
];

function BoardColumnSettings({ settings, editable }: { settings: VaultSettings; editable: boolean }) {
  const saved = settings.boardColumns ?? [];
  const [draft, setDraft] = useState(saved);
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null);
  const changed = JSON.stringify(draft) !== JSON.stringify(saved);
  if (!editable) return <p className="text-[14px] text-soft">{saved.map((c) => c.name).join(", ")}.</p>;
  const set = (i: number, patch: Partial<(typeof draft)[number]>) => setDraft(draft.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  return (
    <>
      <ol className="grid gap-1.5">
        {draft.map((c, i) => (
          <li key={i} className="flex items-center gap-2">
            <input aria-label={`Column ${i + 1}`} className={cx(ui.textField, "max-w-56")} value={c.name} onChange={(e) => set(i, { name: e.target.value })} />
            <select aria-label={`What column ${i + 1} holds`} className={ui.select} value={c.category} onChange={(e) => set(i, { category: e.target.value as typeof c.category })}>
              {CATEGORIES.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            <IconButton icon={ArrowUp} label="Move up" disabled={i === 0} onClick={() => setDraft(draft.map((x, j) => (j === i - 1 ? draft[i] : j === i ? draft[i - 1] : x)))} />
            <IconButton icon={Trash} label={`Remove ${c.name || "this column"}`} disabled={draft.length === 1} onClick={() => setDraft(draft.filter((_, j) => j !== i))} />
          </li>
        ))}
      </ol>
      <div className="flex items-center gap-3">
        {draft.length < 12 && (
          <button type="button" className={ui.quiet} onClick={() => setDraft([...draft, { name: "", category: "doing" }])}>
            <Plus className="size-4" /> Column
          </button>
        )}
        <button
          type="button"
          className={ui.primary}
          disabled={!changed || draft.some((c) => !c.name.trim())}
          onClick={async () => {
            const err = await useVault.getState().setSettings({ boardColumns: draft });
            setNote(err ? { text: err, error: true } : { text: "Saved. Boards already made keep theirs." });
          }}
        >
          Save
        </button>
        {note && <span className={cx("text-[13px]", note.error ? "text-danger" : "text-muted")}>{note.text}</span>}
      </div>
    </>
  );
}

const DAILY_EXAMPLE = "2026-12-07";

function DailySettings({ settings, editable }: { settings: VaultSettings; editable: boolean }) {
  const saved = settings.daily ?? { folder: "Daily notes", format: "YYYY-MM-DD", template: "" };
  const [draft, setDraft] = useState(saved);
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null);
  const changed = JSON.stringify(draft) !== JSON.stringify(saved);
  if (!editable) return <p className="text-[14px] text-soft">Kept in {saved.folder}, titled like {dailyTitle(DAILY_EXAMPLE, saved.format)}.</p>;
  return (
    <>
      <label className="flex items-center gap-2.5 text-[14px] text-soft">
        <span className="w-40 shrink-0">Folder</span>
        <input className={cx(ui.textField, "max-w-72")} value={draft.folder} onChange={(e) => setDraft({ ...draft, folder: e.target.value })} placeholder="Daily notes" />
      </label>
      <label className="flex items-center gap-2.5 text-[14px] text-soft">
        <span className="w-40 shrink-0">Titled like</span>
        <select className={ui.select} value={draft.format} onChange={(e) => setDraft({ ...draft, format: e.target.value })}>
          {DAILY_FORMATS.map((f) => (
            <option key={f} value={f}>
              {dailyTitle(DAILY_EXAMPLE, f)}
            </option>
          ))}
        </select>
      </label>
      <label className="grid gap-1.5 text-[14px] text-soft">
        Each starts with
        <textarea className={cx(ui.textarea, "min-h-28 font-mono text-[13px]")} value={draft.template} onChange={(e) => setDraft({ ...draft, template: e.target.value })} placeholder={"## Plan\n\n## Notes\n"} />
      </label>
      <div className="flex items-center gap-3">
        <button
          type="button"
          className={ui.primary}
          disabled={!changed}
          onClick={async () => {
            const err = await useVault.getState().setSettings({ daily: draft });
            setNote(err ? { text: err, error: true } : { text: "Saved. Daily notes already made keep their titles." });
          }}
        >
          Save
        </button>
        {note && <span className={cx("text-[13px]", note.error ? "text-danger" : "text-muted")}>{note.text}</span>}
      </div>
    </>
  );
}

function TemplateSettings({ settings, editable }: { settings: VaultSettings; editable: boolean }) {
  const folders = useVault((s) => s.folders);
  const saved = settings.templates ?? [];
  const [draft, setDraft] = useState(saved);
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null);
  const changed = JSON.stringify(draft) !== JSON.stringify(saved);
  const pathOf = (id: string) => folderPath(id, folders).join(" / ") || "(a deleted folder)";
  const free = Object.values(folders)
    .filter((f) => !draft.some((t) => t.folderId === f.id))
    .sort((a, b) => pathOf(a.id).localeCompare(pathOf(b.id)));
  if (!editable) {
    return saved.length ? (
      <div className="grid gap-1 text-[14px] text-soft">
        {saved.map((t) => (
          <p key={t.folderId}>New notes in {pathOf(t.folderId)} start with a template.</p>
        ))}
      </div>
    ) : (
      <p className="text-[14px] text-muted">No folder has a template.</p>
    );
  }
  return (
    <>
      {draft.map((t, i) => (
        <div key={t.folderId} className="grid gap-1.5">
          <div className="flex items-center gap-2">
            <span className="flex-1 truncate text-[14px] text-soft">{pathOf(t.folderId)}</span>
            <IconButton icon={Trash} label={`Remove the template of ${pathOf(t.folderId)}`} onClick={() => setDraft(draft.filter((_, j) => j !== i))} />
          </div>
          <textarea
            aria-label={`Template for ${pathOf(t.folderId)}`}
            className={cx(ui.textarea, "min-h-28 font-mono text-[13px]")}
            value={t.content}
            onChange={(e) => setDraft(draft.map((x, j) => (j === i ? { ...x, content: e.target.value } : x)))}
          />
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-3">
        {free.length > 0 && (
          <select
            aria-label="Give a folder a template"
            className={ui.select}
            value=""
            onChange={(e) => e.target.value && setDraft([...draft, { folderId: e.target.value, content: "## Attendees\n\n## Decisions\n\n## To do\n- [ ] " }])}
          >
            <option value="">Give a folder a template…</option>
            {free.map((f) => (
              <option key={f.id} value={f.id}>
                {pathOf(f.id)}
              </option>
            ))}
          </select>
        )}
        <button
          type="button"
          className={ui.primary}
          disabled={!changed}
          onClick={async () => {
            const err = await useVault.getState().setSettings({ templates: draft });
            setNote(err ? { text: err, error: true } : { text: "Saved." });
          }}
        >
          Save
        </button>
        {note && <span className={cx("text-[13px]", note.error ? "text-danger" : "text-muted")}>{note.text}</span>}
      </div>
    </>
  );
}

function AttachmentSettings({ settings, editable }: { settings: VaultSettings; editable: boolean }) {
  const folders = useVault((s) => s.folders);
  const [draft, setDraft] = useState(settings.attachments);
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null);
  const rules = draft.rules ?? [];
  const changed = JSON.stringify(draft) !== JSON.stringify(settings.attachments);
  const pathOf = (id: string) => folderPath(id, folders).join(" / ") || "(a deleted folder)";
  const free = Object.values(folders)
    .filter((f) => !rules.some((r) => r.folderId === f.id))
    .sort((a, b) => pathOf(a.id).localeCompare(pathOf(b.id)));

  const save = async () => {
    const err = await useVault.getState().setSettings({ attachments: draft });
    setNote(err ? { text: err, error: true } : { text: "Saved." });
  };

  if (!editable) {
    return (
      <div className="grid gap-1 text-[14px] text-soft">
        <p>New attachments go {describe(settings.attachments)}.</p>
        {(settings.attachments.rules ?? []).map((r) => (
          <p key={r.folderId}>
            For notes in {pathOf(r.folderId)}: {describe(r)}.
          </p>
        ))}
      </div>
    );
  }

  return (
    <>
      <div className="grid gap-1.5">
        <span className="text-[13px] text-muted">New attachments go</span>
        <PlaceFields place={draft} label="Where new attachments go" disabled={false} onChange={(p) => setDraft({ ...draft, ...p })} />
      </div>
      <div className="grid gap-2">
        <span className="text-[13px] text-muted">Folders with a place of their own (for the notes in them and in the folders inside; the nearest one wins)</span>
        {rules.map((r, i) => (
          <div key={r.folderId} className="flex flex-wrap items-center gap-2">
            <span className="w-56 truncate text-[14px] text-soft" title={pathOf(r.folderId)}>
              {pathOf(r.folderId)}
            </span>
            <PlaceFields
              place={r}
              label={`Where attachments go for notes in ${pathOf(r.folderId)}`}
              disabled={false}
              onChange={(p) => setDraft({ ...draft, rules: rules.map((x, j) => (j === i ? { ...x, ...p } : x)) })}
            />
            <IconButton icon={Trash} label={`Remove the rule for ${pathOf(r.folderId)}`} onClick={() => setDraft({ ...draft, rules: rules.filter((_, j) => j !== i) })} />
          </div>
        ))}
        {free.length > 0 && (
          <div className="flex items-center gap-2">
            <Plus className="size-4 text-muted" />
            <select
              aria-label="Give a folder its own place"
              className={ui.select}
              value=""
              onChange={(e) => e.target.value && setDraft({ ...draft, rules: [...rules, { folderId: e.target.value, where: "same" }] })}
            >
              <option value="">Give a folder its own place…</option>
              {free.map((f) => (
                <option key={f.id} value={f.id}>
                  {pathOf(f.id)}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
      <div className="flex items-center gap-3">
        <button type="button" className={ui.primary} disabled={!changed} onClick={() => void save()}>
          Save
        </button>
        {changed && (
          <button type="button" className={ui.quiet} onClick={() => setDraft(settings.attachments)}>
            Undo changes
          </button>
        )}
        {note && (
          <span role="status" className={cx("text-[13.5px]", note.error ? "text-danger" : "text-accent")}>
            {note.text}
          </span>
        )}
      </div>
    </>
  );
}
