// Applies the theme and accent this browser last showed before Ink draws, so a light page does not flash dark first.
// Ink keeps them up to date from the account's choice (web/src/lib/theme.ts).
(function () {
  var chosen = localStorage.getItem("ink-theme");
  if (chosen === "light" || (chosen === "system" && matchMedia("(prefers-color-scheme: light)").matches)) {
    document.documentElement.dataset.theme = "light";
  }
  var accent = localStorage.getItem("ink-accent");
  if (accent && accent !== "aqua") document.documentElement.dataset.accent = accent;
})();
