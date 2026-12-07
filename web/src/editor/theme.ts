import { HighlightStyle } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";

/** Editor chrome. The live-preview classes (cm-md-*) are styled in editor.css. */
export const inkTheme = EditorView.theme(
  {
    // The size and font each person chose for notes (stores/me.ts)
    "&": { color: "var(--ink-fg)", backgroundColor: "transparent", fontSize: "var(--ink-note-size, 17px)" },
    "&.cm-focused": { outline: "none" },
    ".cm-scroller": { fontFamily: "var(--ink-note-font, var(--font-sans))", lineHeight: "1.72", overflow: "visible" },
    ".cm-content": { padding: "0 0 2rem", caretColor: "var(--ink-accent)" },
    ".cm-line": { padding: "0 2px" },
    ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--ink-accent)", borderLeftWidth: "2px" },
    "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, ::selection": {
      backgroundColor: "var(--ink-selection) !important",
    },
    ".cm-searchMatch": { backgroundColor: "var(--ink-highlight)", borderRadius: "2px" },
    ".cm-searchMatch.cm-searchMatch-selected": { backgroundColor: "var(--ink-highlight-strong)" },
    ".cm-matchingBracket": { backgroundColor: "var(--ink-press)", outline: "none" },

    ".cm-panels": { backgroundColor: "var(--ink-raised)", color: "var(--ink-fg)", zIndex: "5" },
    ".cm-panels-top": { border: "1px solid var(--ink-line-strong)", borderTop: "none", borderRadius: "0 0 8px 8px" },
    ".cm-search": { fontFamily: "var(--font-sans)", fontSize: "14px", padding: "8px 10px" },
    ".cm-search label": { color: "var(--ink-soft)" },
    ".cm-textfield": {
      backgroundColor: "var(--ink-bg)",
      border: "1px solid var(--ink-line-strong)",
      borderRadius: "6px",
      color: "var(--ink-fg)",
      padding: "3px 8px",
    },
    ".cm-button": {
      backgroundImage: "none",
      backgroundColor: "var(--ink-raised)",
      border: "1px solid var(--ink-line)",
      borderRadius: "6px",
      color: "var(--ink-fg)",
      padding: "3px 10px",
    },
    ".cm-panel.cm-search [name=close]": { color: "var(--ink-muted)", fontSize: "18px" },

    ".cm-tooltip": {
      backgroundColor: "var(--ink-raised)",
      border: "1px solid var(--ink-line-strong)",
      borderRadius: "8px",
      boxShadow: "0 12px 32px -12px var(--ink-shadow)",
      overflow: "hidden",
    },
    ".cm-tooltip.cm-tooltip-autocomplete > ul": {
      fontFamily: "var(--font-sans)",
      fontSize: "14px",
      maxHeight: "340px",
      minWidth: "280px",
      maxWidth: "420px",
      padding: "4px",
    },
    ".cm-tooltip.cm-tooltip-autocomplete > ul > li": {
      display: "flex",
      alignItems: "center",
      gap: "10px",
      padding: "5px 8px",
      borderRadius: "6px",
      lineHeight: "1.35",
      color: "var(--ink-soft)",
    },
    ".cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]": { backgroundColor: "var(--ink-accent-soft)", color: "var(--ink-fg)" },
    ".cm-tooltip.cm-tooltip-autocomplete > ul > completion-section": {
      padding: "8px 8px 4px",
      border: "none",
      fontSize: "12px",
      fontWeight: "500",
      letterSpacing: "0.08em",
      textTransform: "uppercase",
      color: "var(--ink-muted)",
    },
    ".cm-completionLabel": { flex: "0 1 auto", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
    ".cm-completionDetail": {
      marginLeft: "auto",
      paddingLeft: "12px",
      fontStyle: "normal",
      fontSize: "13px",
      color: "var(--ink-muted)",
      whiteSpace: "nowrap",
    },
    ".cm-completionMatchedText": { textDecoration: "none", color: "var(--ink-accent)" },
    ".cm-ink-glyph": {
      display: "grid",
      placeItems: "center",
      flexShrink: "0",
      width: "24px",
      height: "24px",
      borderRadius: "6px",
      border: "1px solid var(--ink-line-strong)",
      backgroundColor: "var(--ink-bg)",
      color: "var(--ink-soft)",
      fontFamily: "var(--font-mono)",
      fontSize: "12px",
      fontWeight: "500",
    },
  },
  // Not marked dark: the colours above come from the tokens, which follow the theme
);

/** Colours for Markdown, and for code inside fenced blocks (their tokens are in styles.css, for each theme). */
export const inkHighlightStyle = HighlightStyle.define([
  { tag: t.heading, color: "var(--ink-fg)" },
  { tag: t.strong, fontWeight: "650", color: "var(--ink-fg)" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strikethrough, textDecoration: "line-through", color: "var(--ink-muted)" },
  { tag: t.link, color: "var(--ink-accent)" },
  { tag: t.url, color: "var(--ink-muted)" },
  { tag: t.processingInstruction, color: "var(--ink-faint)" },
  { tag: t.quote, color: "var(--ink-soft)" },
  { tag: t.monospace, fontFamily: "var(--font-mono)" },
  { tag: t.contentSeparator, color: "var(--ink-faint)" },
  { tag: t.labelName, color: "var(--ink-muted)" },

  { tag: [t.keyword, t.operatorKeyword, t.modifier, t.controlKeyword, t.definitionKeyword], color: "var(--ink-code-keyword)" },
  { tag: [t.string, t.special(t.string), t.regexp], color: "var(--ink-code-string)" },
  { tag: [t.number, t.bool, t.null, t.atom], color: "var(--ink-code-number)" },
  { tag: [t.comment, t.lineComment, t.blockComment], color: "var(--ink-muted)", fontStyle: "italic" },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: "var(--ink-code-function)" },
  { tag: [t.typeName, t.className, t.namespace], color: "var(--ink-code-type)" },
  { tag: [t.propertyName, t.attributeName, t.tagName], color: "var(--ink-code-property)" },
  { tag: [t.operator, t.escape], color: "var(--ink-code-operator)" },
  { tag: t.meta, color: "var(--ink-muted)" },
]);
