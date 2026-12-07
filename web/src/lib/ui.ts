// Tailwind classes more than one component shares. Write classes out in full: Tailwind finds them by reading the source.

export const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");

export const ui = {
  // ---- Frame ----
  /** The bar at the top of the page and of each sidebar: the same height everywhere, so their lines meet. */
  bar: "flex h-11 shrink-0 items-center gap-1 px-2",
  sectionTitle: "text-[12px] font-medium tracking-[0.08em] text-muted uppercase",

  // ---- Buttons ----
  iconButton:
    "grid size-7 shrink-0 place-items-center rounded-md text-muted transition-colors hover:bg-hover hover:text-fg active:bg-press disabled:pointer-events-none disabled:opacity-30 aria-pressed:text-fg aria-pressed:bg-hover",
  primary:
    "inline-flex items-center justify-center gap-2 rounded-md bg-brand px-3 py-1.5 text-[14px] font-medium text-white transition-colors hover:bg-brand-hover active:scale-[0.98]",
  quiet: "inline-flex items-center gap-2 rounded-md px-2.5 py-1.5 text-[14px] text-soft transition-colors hover:bg-hover hover:text-fg",

  // ---- Lists ----
  /** A row in a sidebar list. data-on marks the one that is open; aria-selected the one chosen with the keyboard. */
  row: "group relative flex h-7 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-[14px] text-soft outline-none select-none transition-colors hover:bg-hover hover:text-fg focus-visible:bg-hover data-on:bg-accent-soft data-on:text-fg",
  empty: "px-2 py-2 text-[14px] text-muted",

  // ---- Fields ----
  field:
    "flex h-8 items-center gap-2 rounded-md border border-line bg-bg px-2 text-muted transition-colors focus-within:border-line-strong focus-within:text-soft",
  input: "h-full min-w-0 flex-1 bg-transparent text-[14px] text-fg outline-none placeholder:text-faint",
  kbd: "rounded border border-line-strong px-1 font-mono text-[11.5px] leading-[1.6] text-muted",
  /** A boxed field in a form or dialog. */
  textField:
    "h-8 w-full min-w-0 rounded-md border border-line bg-bg px-2.5 text-[14px] text-fg outline-none transition-colors placeholder:text-faint focus:border-line-strong",
  /** A boxed field as wide as its classes say, beside other things in a row (textField fills its line). */
  inlineField:
    "h-8 min-w-0 rounded-md border border-line bg-bg px-2.5 text-[14px] text-fg outline-none transition-colors placeholder:text-faint focus:border-line-strong disabled:opacity-50",
  /** A drop-down that is only as wide as its choices, beside other things in a row. */
  select:
    "h-8 shrink-0 rounded-md border border-line bg-bg px-2 text-[14px] text-fg outline-none transition-colors focus:border-line-strong disabled:opacity-50",
  textarea:
    "min-h-24 w-full resize-y rounded-md border border-line bg-bg px-2.5 py-2 text-[14px] leading-relaxed text-fg outline-none transition-colors placeholder:text-faint focus:border-line-strong",
  label: "grid gap-1.5 text-[13px] text-muted",
  danger: "inline-flex items-center gap-2 rounded-md px-2.5 py-1.5 text-[14px] text-danger transition-colors hover:bg-danger/10",

  // ---- Choices ----
  segmented: "flex h-7 items-center gap-0.5 rounded-md border border-line p-0.5",
  segment: "h-full rounded px-2.5 text-[13.5px] text-muted transition-colors hover:text-fg aria-pressed:bg-hover aria-pressed:text-fg",
  /** The square a task is checked with: the same as a checkbox in a note. */
  check:
    "grid size-4 shrink-0 place-items-center rounded-[4px] border-[1.5px] border-muted text-white transition-colors hover:border-accent data-on:border-brand data-on:bg-brand",

  // ---- Floating things ----
  popover: "rounded-lg border border-line-strong bg-raised shadow-[0_12px_32px_-12px_var(--ink-shadow)]",
  /** A page that is not a note: the planner's screens share its margins and title. */
  page: "mx-auto w-full max-w-[1180px] px-8 pt-10 pb-24",
  pageTitle: "font-serif text-[2.3rem] leading-[1.1] font-medium tracking-[-0.02em] text-fg",
  pageMeta: "mt-2 text-[13.5px] text-muted",
  /** A coloured mark for an area or an epic. */
  dot: "inline-block size-2 shrink-0 rounded-full",
  // An event filled with its colour (lib/calendars.ts eventFill gives the background and the text)
  eventCard: "text-left text-[12.5px] font-medium transition-shadow hover:shadow-[inset_0_0_0_1px_rgb(0_0_0/0.4)]",
};
