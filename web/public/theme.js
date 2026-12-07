// Applies the theme this browser last showed before Ink draws, so a light page does not flash dark first. Ink keeps
// it up to date from the account's choice (web/src/lib/theme.ts).
(function () {
  var chosen = localStorage.getItem("ink-theme");
  if (chosen === "light" || (chosen === "system" && matchMedia("(prefers-color-scheme: light)").matches)) {
    document.documentElement.dataset.theme = "light";
  }
})();
