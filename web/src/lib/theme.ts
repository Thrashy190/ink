// The colour theme each person chooses: dark, light, or the system's. styles.css reads it from <html data-theme>; this
// browser keeps the choice too, so public/theme.js applies it before the page draws, the sign-in screen included.
import { create } from "zustand";

export type Theme = "dark" | "light" | "system";
export type Shown = "dark" | "light";

const KEY = "ink-theme";
const lightSystem = typeof window === "undefined" ? null : window.matchMedia("(prefers-color-scheme: light)");

const kept = (): Theme => {
  const value = typeof localStorage === "undefined" ? null : localStorage.getItem(KEY);
  return value === "light" || value === "system" ? value : "dark";
};
const resolve = (theme: Theme): Shown => (theme === "system" ? (lightSystem?.matches ? "light" : "dark") : theme);

/** The theme chosen, and the one on screen (what "system" came to). */
export const useTheme = create<{ chosen: Theme; shown: Shown }>(() => ({ chosen: kept(), shown: resolve(kept()) }));

/** Shows a theme and keeps it in this browser. */
export function setTheme(theme: Theme) {
  const shown = resolve(theme);
  localStorage.setItem(KEY, theme);
  if (shown === "light") document.documentElement.dataset.theme = "light";
  else delete document.documentElement.dataset.theme;
  // The browser's own bars take the sidebar's colour
  const sidebar = getComputedStyle(document.documentElement).getPropertyValue("--ink-sidebar").trim();
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", sidebar);
  useTheme.setState({ chosen: theme, shown });
}

lightSystem?.addEventListener("change", () => {
  if (useTheme.getState().chosen === "system") setTheme("system");
});
