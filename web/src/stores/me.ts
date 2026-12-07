// What the person signed in chooses for themselves, in every vault (kept on the server, so it follows them).
import { useMemo } from "react";
import { create } from "zustand";
import { auth, errorMessage } from "../lib/api";
import { showHour, showSpan, showTime } from "../lib/dates";
import { setPlainMarkdown } from "../editor/mode";
import { keptAccent, setAccent, setTheme, useTheme } from "../lib/theme";
import type { UserSettings } from "../lib/types";
import { useVault } from "./vault";

interface MeState {
  settings: UserSettings;
  load(): Promise<void>;
  /** The settings, once they have come from the server (or failed to, leaving the defaults). */
  loaded(): Promise<UserSettings>;
  set(patch: Partial<UserSettings>): Promise<void>;
}

let loading: Promise<void> | null = null;

const SIZES = { small: "15px", medium: "17px", large: "19px" };
const WIDTHS = { narrow: "620px", medium: "740px", wide: "920px", full: "100%" };
const FONTS = { sans: "var(--font-sans)", serif: "var(--font-serif)", mono: "var(--font-mono)" };

/** How notes read: as the CSS variables the editor and the note's column use, and formatted or as written. */
function setReading(s: Pick<UserSettings, "textSize" | "noteWidth" | "noteFont" | "editorMode">) {
  setPlainMarkdown(s.editorMode === "plain");
  const root = document.documentElement.style;
  root.setProperty("--ink-note-size", SIZES[s.textSize] ?? SIZES.medium);
  root.setProperty("--ink-note-width", WIDTHS[s.noteWidth] ?? WIDTHS.medium);
  root.setProperty("--ink-note-font", FONTS[s.noteFont] ?? FONTS.sans);
}

export const useMe = create<MeState>()((set, get) => ({
  // The theme and accent this browser showed last, until the account's arrive
  settings: {
    storiesInToday: false,
    weekStart: 1,
    clock: "24h",
    start: "left",
    theme: useTheme.getState().chosen,
    accent: keptAccent(),
    textSize: "medium",
    noteWidth: "medium",
    noteFont: "sans",
    editorMode: "preview",
    sidebar: "pinned,boards,diagrams",
    sidebarHidden: "",
    shortcuts: "",
  },
  load() {
    loading = (async () => {
      try {
        set({ settings: { ...get().settings, ...(await auth.settings()) } });
        setTheme(get().settings.theme);
        setAccent(get().settings.accent);
        setReading(get().settings);
      } catch {
        // The defaults stay
      }
    })();
    return loading;
  },
  async loaded() {
    await (loading ?? get().load());
    return get().settings;
  },
  async set(patch) {
    const before = get().settings;
    const next = { ...before, ...patch };
    set({ settings: next });
    if (patch.theme) setTheme(patch.theme);
    if (patch.accent) setAccent(patch.accent);
    setReading(next);
    try {
      set({ settings: await auth.setSettings(next) });
    } catch (err) {
      set({ settings: before });
      setTheme(before.theme);
      setAccent(before.accent);
      setReading(before);
      useVault.getState().toast(errorMessage(err));
    }
  },
}));

/** Times as the person reads them, on the clock they chose. */
export function useClock() {
  const style = useMe((s) => s.settings.clock);
  return useMemo(
    () => ({
      style,
      time: (clock: string) => showTime(clock, style),
      span: (from: string, to: string) => showSpan(from, to, style),
      hour: (hour: number) => showHour(hour, style),
    }),
    [style],
  );
}

const STAMPS = {
  time: { hour: "2-digit", minute: "2-digit" },
  dayTime: { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" },
  full: { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" },
} satisfies Record<string, Intl.DateTimeFormatOptions>;
const stampFormats = new Map<string, Intl.DateTimeFormat>();

/** A moment the server recorded, in the browser's language and on the clock the person chose. */
export function formatStamp(iso: string, kind: keyof typeof STAMPS): string {
  const style = useMe.getState().settings.clock;
  let format = stampFormats.get(kind + style);
  if (!format) {
    format = new Intl.DateTimeFormat(undefined, { ...STAMPS[kind], hourCycle: style === "12h" ? "h12" : "h23" });
    stampFormats.set(kind + style, format);
  }
  return format.format(new Date(iso));
}
