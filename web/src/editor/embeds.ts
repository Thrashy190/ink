import { QueryClientProvider } from "@tanstack/react-query";
import { type EditorView, WidgetType } from "@codemirror/view";
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { BoardEmbed, CalendarEmbed, DiagramEmbed } from "../components/PageEmbed";
import { queryClient } from "../lib/query";
import type { PageKind } from "../stores/vault";

const mounted = new WeakMap<HTMLElement, { root: Root; observer: ResizeObserver }>();

/** A board, calendar or diagram of the tree, where ![[its name]] is written: a React component inside the editor. */
export class PageEmbedWidget extends WidgetType {
  constructor(
    readonly kind: PageKind,
    readonly id: string,
  ) {
    super();
  }
  eq(other: PageEmbedWidget) {
    return other.kind === this.kind && other.id === this.id;
  }
  get estimatedHeight() {
    return this.kind === "board" ? 200 : this.kind === "diagram" ? 360 : 150;
  }
  toDOM(view: EditorView) {
    const wrap = document.createElement("span");
    wrap.className = "cm-ink-embed";
    const root = createRoot(wrap);
    const embed = this.kind === "board" ? BoardEmbed : this.kind === "calendar" ? CalendarEmbed : DiagramEmbed;
    root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(embed, { id: this.id })));
    // Its height changes as it loads: the editor measures its lines again
    const observer = new ResizeObserver(() => view.requestMeasure());
    observer.observe(wrap);
    mounted.set(wrap, { root, observer });
    return wrap;
  }
  destroy(dom: HTMLElement) {
    const m = mounted.get(dom);
    if (!m) return;
    m.observer.disconnect();
    // Not while React may be rendering: CodeMirror can destroy widgets during an update
    setTimeout(() => m.root.unmount());
  }
  /** Clicks inside belong to the embed, not to the editor's cursor. */
  ignoreEvent() {
    return true;
  }
}
