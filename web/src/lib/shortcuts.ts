import { useEffect } from "react";
import { currentFolderId, useVault } from "../stores/vault";

/**
 * App-wide keys. Browsers keep Ctrl+N and Ctrl+T for themselves, so new notes use Alt+N.
 *   Ctrl/⌘ O        quick switcher
 *   Ctrl/⌘ Shift F  search
 *   Ctrl/⌘ G        graph view
 *   Ctrl/⌘ \        toggle the sidebar
 *   Alt N           new note
 *   Alt 1 / Alt 2   Today / Calendar
 *   Alt ← / →       back / forward
 */
export function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = useVault.getState();
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      let handled = true;
      if (mod && !e.shiftKey && !e.altKey && key === "o") s.setSwitcherOpen(true);
      else if (mod && e.shiftKey && key === "f") s.openSearch();
      else if (mod && !e.shiftKey && !e.altKey && key === "g") s.setView(s.view === "graph" ? "editor" : "graph");
      else if (mod && e.key === "\\") s.setSidebarOpen(!s.sidebarOpen);
      else if (e.altKey && !mod && e.code === "KeyN") void s.createNote({ folderId: currentFolderId() });
      else if (e.altKey && !mod && e.code === "Digit1") s.go("today");
      else if (e.altKey && !mod && e.code === "Digit2") s.go("calendar");
      else if (e.altKey && !mod && e.key === "ArrowLeft") s.goBack();
      else if (e.altKey && !mod && e.key === "ArrowRight") s.goForward();
      else handled = false;
      if (handled) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** How a shortcut is written on this computer: "Ctrl O" on Linux and Windows, "⌘ O" on a Mac. */
export const keys = (combo: string) => (isMac ? combo.replace(/\bCtrl\b/g, "⌘").replace(/\bAlt\b/g, "⌥").replace(/\bShift\b/g, "⇧") : combo);
