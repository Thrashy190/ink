// Whether notes show as written, plain Markdown, instead of formatting themselves: the person's choice (stores/me.ts),
// read by the live preview (editor/livePreview.ts). A module of its own, so the account store need not load the editor.

let plain = false;

export const isPlainMarkdown = () => plain;

/** Shows notes as plain Markdown, or formatted; the open editor redraws on refreshDecorations. */
export function setPlainMarkdown(on: boolean) {
  plain = on;
}
