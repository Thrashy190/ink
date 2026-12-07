import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, type CompletionSource } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { indentOnInput, syntaxHighlighting } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { search, searchKeymap } from "@codemirror/search";
import { EditorState, type Extension, Prec } from "@codemirror/state";
import { drawSelection, dropCursor, EditorView, keymap, type ViewUpdate } from "@codemirror/view";
import { mayEditNote, useVault } from "../stores/vault";
import { attachFiles, filesIn } from "./files";
import { exitEmptyBlock, formattingKeymap } from "./commands";
import { inkCompletions, renderGlyph } from "./completions";
import { livePreview } from "./livePreview";
import { focusTracking } from "./state";
import { MentionSyntax, TagSyntax, WikiLinkSyntax } from "./syntax";
import { inkHighlightStyle, inkTheme } from "./theme";

/** Only web and mail links open from a note; anything else (javascript:, data:) is ignored. */
export function safeHref(href: string): string | null {
  if (/^(https?:|mailto:)/i.test(href)) return href;
  if (/^www\./i.test(href)) return `https://${href}`;
  return null;
}

/**
 * Clicking rendered links follows them. While a link shows its Markdown (the cursor is in it),
 * Ctrl/⌘+click follows it and a plain click edits it.
 */
const interactions = EditorView.domEventHandlers({
  mousedown(event) {
    if (event.button !== 0) return false;
    const target = event.target as HTMLElement;
    const follow = (el: HTMLElement, renderedClass: string) => el.classList.contains(renderedClass) || event.ctrlKey || event.metaKey;

    const wikilink = target.closest<HTMLElement>("[data-target]");
    if (wikilink && follow(wikilink, "cm-md-wikilink-rendered")) {
      event.preventDefault();
      const s = useVault.getState();
      void s.openByTitle(wikilink.dataset.target!, s.activeNoteId);
      return true;
    }
    const link = target.closest<HTMLElement>("[data-href]");
    if (link && follow(link, "cm-md-link-rendered")) {
      const href = safeHref(link.dataset.href!);
      if (!href) return false;
      event.preventDefault();
      window.open(href, "_blank", "noopener,noreferrer");
      return true;
    }
    const tag = target.closest<HTMLElement>("[data-tag]");
    if (tag && follow(tag, "cm-md-tag-rendered")) {
      event.preventDefault();
      useVault.getState().openSearch(tag.dataset.tag);
      return true;
    }
    return false;
  },
});

/** Pasting a URL over selected text makes a link out of it. */
function pasteLink(event: ClipboardEvent, view: EditorView): boolean {
  const text = event.clipboardData?.getData("text/plain").trim();
  const sel = view.state.selection.main;
  if (!text || sel.empty || !/^https?:\/\/\S+$/.test(text)) return false;
  const label = view.state.sliceDoc(sel.from, sel.to);
  event.preventDefault();
  view.dispatch({
    changes: { from: sel.from, to: sel.to, insert: `[${label}](${text})` },
    selection: { anchor: sel.from + label.length + text.length + 4 },
    userEvent: "input.paste",
  });
  return true;
}

/** In a note: dropping or pasting images or PDFs attaches them where they go. */
const noteFiles = EditorView.domEventHandlers({
  drop(event, view) {
    const files = filesIn(event.dataTransfer);
    if (!files.length || !mayEditNote(useVault.getState().activeNoteId ?? "")) return false;
    event.preventDefault();
    void attachFiles(view, files, view.posAtCoords({ x: event.clientX, y: event.clientY }) ?? undefined);
    return true;
  },

  paste(event, view) {
    const files = filesIn(event.clipboardData);
    if (files.length && mayEditNote(useVault.getState().activeNoteId ?? "")) {
      event.preventDefault();
      void attachFiles(view, files);
      return true;
    }
    return pasteLink(event, view);
  },
});

const linkPasting = EditorView.domEventHandlers({ paste: pasteLink });

export interface EditorOptions {
  /** The editor's one completion source (inkCompletions for a note). */
  completions?: CompletionSource;
  /** Whether files dropped or pasted are attached: only in a note, whose folder they go to. */
  files?: boolean;
  label?: string;
}

/** Everything a note's editor has, or a card's description's (options). onUpdate sees every update: editor/sync.ts
 * sends what was typed in a note. */
export function createExtensions(onUpdate: (u: ViewUpdate) => void, options: EditorOptions = {}): Extension[] {
  const { completions = inkCompletions, files = true, label = "Note content" } = options;
  return [
    focusTracking,
    history(),
    drawSelection(),
    dropCursor(),
    indentOnInput(),
    closeBrackets(),
    EditorView.lineWrapping,
    EditorState.allowMultipleSelections.of(true),
    // Before markdown(): same precedence, and the earlier extension wins
    Prec.high(keymap.of([{ key: "Enter", run: exitEmptyBlock }])),
    markdown({ base: markdownLanguage, codeLanguages: languages, extensions: [WikiLinkSyntax, TagSyntax, MentionSyntax] }),
    syntaxHighlighting(inkHighlightStyle),
    livePreview,
    autocompletion({
      override: [completions],
      icons: false,
      addToOptions: [{ render: renderGlyph, position: 20 }],
      maxRenderedOptions: 60,
      activateOnTypingDelay: 30,
    }),
    Prec.high(keymap.of(formattingKeymap)),
    keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...completionKeymap, indentWithTab]),
    search({ top: true }),
    interactions,
    files ? noteFiles : linkPasting,
    inkTheme,
    EditorView.contentAttributes.of({ spellcheck: "true", autocapitalize: "sentences", "aria-label": label }),
    EditorView.updateListener.of(onUpdate),
  ];
}
