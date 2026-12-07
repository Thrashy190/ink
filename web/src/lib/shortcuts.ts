import { useEffect } from "react";
import { useMe } from "../stores/me";
import { currentFolderId, openMySettings, useVault } from "../stores/vault";

/**
 * App-wide commands and their keys, which each person may change (Settings; kept with the account as
 * "command=combo" pairs, internal/store/users.go). A combo is Ctrl (⌘ on a Mac), Alt and Shift and the code of a key,
 * where it is on the keyboard whatever its layout: "Alt+KeyN". Browsers keep Ctrl+N and Ctrl+T, so new notes use Alt+N.
 */
export const COMMANDS = [
  { id: "switcher", label: "Quick open", combo: "Ctrl+KeyO" },
  { id: "search", label: "Search", combo: "Ctrl+Shift+KeyF" },
  { id: "graph", label: "Graph", combo: "Ctrl+KeyG" },
  { id: "sidebar", label: "Show or hide the sidebar", combo: "Ctrl+Backslash" },
  { id: "newNote", label: "New note", combo: "Alt+KeyN" },
  { id: "today", label: "Today", combo: "Alt+Digit1" },
  { id: "calendar", label: "Calendar", combo: "Alt+Digit2" },
  { id: "back", label: "Back", combo: "Alt+ArrowLeft" },
  { id: "forward", label: "Forward", combo: "Alt+ArrowRight" },
  { id: "settings", label: "Your settings", combo: "Ctrl+Comma" },
  { id: "guide", label: "The guide", combo: "F1" },
] as const;

export type CommandId = (typeof COMMANDS)[number]["id"];

/** The person's own keys, from how the account keeps them. */
export function parseShortcuts(list: string): Partial<Record<CommandId, string>> {
  return Object.fromEntries(list.split(",").filter(Boolean).map((pair) => pair.split("=") as [CommandId, string]));
}

export const writeShortcuts = (own: Partial<Record<CommandId, string>>) =>
  Object.entries(own)
    .map(([id, combo]) => `${id}=${combo}`)
    .join(",");

/** The keys a command has: the person's own, or Ink's. */
export function comboFor(id: CommandId, list = useMe.getState().settings.shortcuts): string {
  return parseShortcuts(list)[id] ?? COMMANDS.find((c) => c.id === id)!.combo;
}

// Keys whose code depends on the layout less than their character: Ctrl+\ is that wherever \ is
const BY_KEY: Record<string, string> = { "\\": "Backslash", "/": "Slash", ",": "Comma", ".": "Period", ";": "Semicolon", "'": "Quote", "[": "BracketLeft", "]": "BracketRight", "-": "Minus", "=": "Equal" };

const mods = (e: KeyboardEvent) => `${e.ctrlKey || e.metaKey ? "Ctrl+" : ""}${e.altKey ? "Alt+" : ""}${e.shiftKey ? "Shift+" : ""}`;

/** The combo a key press makes, by where the key is; none for a modifier alone. */
export function comboOf(e: KeyboardEvent): string | null {
  if (["Control", "Meta", "Alt", "Shift", "AltGraph"].includes(e.key)) return null;
  return mods(e) + e.code;
}

/** Whether a key press is a combo: by the key's place, or by its character for punctuation. */
const pressed = (e: KeyboardEvent, combo: string) => comboOf(e) === combo || (BY_KEY[e.key] !== undefined && mods(e) + BY_KEY[e.key] === combo);

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** How a shortcut is written on this computer: "Ctrl O" on Linux and Windows, "⌘ O" on a Mac. */
export const keys = (combo: string) => (isMac ? combo.replace(/\bCtrl\b/g, "⌘").replace(/\bAlt\b/g, "⌥").replace(/\bShift\b/g, "⇧") : combo);

const SHOWN: Record<string, string> = {
  ArrowLeft: "←",
  ArrowRight: "→",
  ArrowUp: "↑",
  ArrowDown: "↓",
  Backslash: "\\",
  Slash: "/",
  Comma: ",",
  Period: ".",
  Semicolon: ";",
  Quote: "'",
  BracketLeft: "[",
  BracketRight: "]",
  Minus: "-",
  Equal: "=",
};

/** A combo as people read it: "Alt+KeyN" is "Alt N" (or "⌥ N"). */
export const showCombo = (combo: string) => keys(combo.split("+").map((part) => SHOWN[part] ?? part.replace(/^Key|^Digit/, "")).join(" "));

/** The keys of a command, as people read them, following the person's choice. */
export const useKeys = (id: CommandId) => showCombo(comboFor(id, useMe((s) => s.settings.shortcuts)));

const RUN: Record<CommandId, () => void> = {
  switcher: () => useVault.getState().setSwitcherOpen(true),
  search: () => useVault.getState().openSearch(),
  graph: () => {
    const s = useVault.getState();
    s.setView(s.view === "graph" ? "editor" : "graph");
  },
  sidebar: () => {
    const s = useVault.getState();
    s.setSidebarOpen(!s.sidebarOpen);
  },
  newNote: () => void useVault.getState().createNote({ folderId: currentFolderId() }),
  today: () => useVault.getState().go("today"),
  calendar: () => useVault.getState().go("calendar"),
  back: () => useVault.getState().goBack(),
  forward: () => useVault.getState().goForward(),
  settings: () => openMySettings(),
  guide: () => useVault.getState().openGuide(),
};

export function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A combo being chosen in Settings is not one being used
      if ((e.target as HTMLElement).closest?.("[data-recording-keys]")) return;
      const list = useMe.getState().settings.shortcuts;
      const command = COMMANDS.find((c) => pressed(e, comboFor(c.id, list)));
      if (!command) return;
      e.preventDefault();
      RUN[command.id]();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
