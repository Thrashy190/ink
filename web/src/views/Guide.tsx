// The guide inside Ink (guide/pages.ts): its pages on the left, one open on the right, and a search over them.
import { MagnifyingGlass } from "@phosphor-icons/react";
import { useMemo, useState } from "react";
import { MarkdownView } from "../components/MarkdownView";
import { GUIDE } from "../guide/pages";
import { COMMANDS, showCombo, comboFor } from "../lib/shortcuts";
import { cx, ui } from "../lib/ui";
import { useMe } from "../stores/me";
import { useVault } from "../stores/vault";

export function GuideView() {
  const open = useVault((s) => s.activeGuidePage) ?? GUIDE[0].id;
  const [query, setQuery] = useState("");
  const shortcuts = useMe((s) => s.settings.shortcuts);
  const q = query.trim().toLowerCase();
  const found = useMemo(() => (q ? GUIDE.filter((p) => `${p.title} ${p.summary} ${p.body}`.toLowerCase().includes(q)) : GUIDE), [q]);
  const page = GUIDE.find((p) => p.id === open) ?? GUIDE[0];
  // The keys each command has now, the person's own or Ink's
  const keys = COMMANDS.map((c) => `| ${c.label} | ${showCombo(comboFor(c.id, shortcuts))} |`).join("\n");
  const body = page.id === "settings" ? `${page.body}\n\n## Keyboard shortcuts\n\n| Command | Keys |\n| --- | --- |\n${keys}` : page.body;

  return (
    <div className="flex min-h-0 flex-1">
      <nav aria-label="Guide" className="flex w-64 shrink-0 flex-col gap-3 overflow-y-auto border-r border-line p-3">
        <div className={ui.field}>
          <MagnifyingGlass className="size-3.5 shrink-0" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search the guide" aria-label="Search the guide" className={ui.input} />
        </div>
        <div className="flex flex-col gap-0.5">
          {found.map((p) => (
            <button
              key={p.id}
              type="button"
              data-on={p.id === page.id || undefined}
              onClick={() => useVault.getState().openGuide(p.id)}
              className={cx(ui.row, "h-auto flex-col items-start gap-0 py-1.5")}
            >
              <span className="text-fg">{p.title}</span>
              <span className="text-[12.5px] text-muted">{p.summary}</span>
            </button>
          ))}
          {found.length === 0 && <p className={ui.empty}>Nothing in the guide says that.</p>}
        </div>
      </nav>
      <div
        className="min-h-0 flex-1 overflow-y-auto"
        // Links to other pages of the guide: [text](guide:<id>)
        onMouseDownCapture={(e) => {
          const link = (e.target as HTMLElement).closest<HTMLElement>("[data-href^='guide:']");
          if (!link) return;
          e.preventDefault();
          e.stopPropagation();
          useVault.getState().openGuide(link.dataset.href!.slice(6));
        }}
      >
        <article className="mx-auto max-w-[740px] px-8 pt-14 pb-24 sm:px-12">
          <p className="text-[13px] text-muted">Guide</p>
          <h1 className={cx(ui.pageTitle, "mt-1 mb-8")}>{page.title}</h1>
          <MarkdownView key={page.id} text={body} label={`The guide: ${page.title}`} />
        </article>
      </div>
    </div>
  );
}
