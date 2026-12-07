import { tags as t } from "@lezer/highlight";
import type { InlineContext, MarkdownConfig } from "@lezer/markdown";

const OPEN = 91; // [
const CLOSE = 93; // ]
const NEWLINE = 10;
const HASH = 35; // #
const PAREN = 40; // (

/** Parses [[...]] at pos into a WikiLink node with WikiLinkMark children; -1 when there is none. */
function wikiLink(cx: InlineContext, pos: number): number {
  if (cx.char(pos) !== OPEN || cx.char(pos + 1) !== OPEN) return -1;
  for (let i = pos + 2; i < cx.end; i++) {
    const c = cx.char(i);
    if (c === NEWLINE || c === OPEN) return -1;
    if (c === CLOSE) {
      if (cx.char(i + 1) !== CLOSE || i === pos + 2) return -1;
      return cx.addElement(cx.elt("WikiLink", pos, i + 2, [cx.elt("WikiLinkMark", pos, pos + 2), cx.elt("WikiLinkMark", i, i + 2)]));
    }
  }
  return -1;
}

const BANG = 33; // !

/** [[Note]], [[Note#Heading]] and [[Note|alias]] as WikiLink nodes with WikiLinkMark children; and ![[file]], an
 * embed: the same node after a "!" that stays plain text (Markdown would read "![" as the start of an image). */
export const WikiLinkSyntax: MarkdownConfig = {
  defineNodes: [{ name: "WikiLink" }, { name: "WikiLinkMark", style: t.processingInstruction }],
  parseInline: [
    {
      name: "WikiEmbed",
      before: "Image",
      parse(cx, next, pos) {
        if (next !== BANG) return -1;
        return wikiLink(cx, pos + 1);
      },
    },
    {
      name: "WikiLink",
      before: "Link",
      parse: (cx, next, pos) => (next === OPEN ? wikiLink(cx, pos) : -1),
    },
  ],
};

const TAG_CHAR = /[\p{L}\p{N}_/-]/u;
const LETTER = /\p{L}/u;

/** #tags, with the same rules as lib/markdown parseTags: after a space or "(", and with at least one letter. */
export const TagSyntax: MarkdownConfig = {
  defineNodes: [{ name: "Tag" }],
  parseInline: [
    {
      name: "Tag",
      parse(cx, next, pos) {
        if (next !== HASH) return -1;
        if (pos > cx.offset) {
          const prev = cx.char(pos - 1);
          if (prev !== PAREN && !/\s/.test(String.fromCharCode(prev))) return -1;
        }
        let end = pos + 1;
        let hasLetter = false;
        while (end < cx.end) {
          const ch = String.fromCharCode(cx.char(end));
          if (!TAG_CHAR.test(ch)) break;
          if (LETTER.test(ch)) hasLetter = true;
          end++;
        }
        if (!hasLetter) return -1;
        return cx.addElement(cx.elt("Tag", pos, end));
      },
    },
  ],
};

const AT = 64; // @
const USER_CHAR = /[a-zA-Z0-9._-]/;
const USER_END = /[a-zA-Z0-9]/;

/** @mentions of usernames, with the rules of the server (internal/markdown Mentions): after a space or "(", not in an
 * email address, and never ending in "." or "-". */
export const MentionSyntax: MarkdownConfig = {
  defineNodes: [{ name: "Mention" }],
  parseInline: [
    {
      name: "Mention",
      parse(cx, next, pos) {
        if (next !== AT) return -1;
        if (pos > cx.offset) {
          const prev = cx.char(pos - 1);
          if (prev !== PAREN && !/\s/.test(String.fromCharCode(prev))) return -1;
        }
        let end = pos + 1;
        while (end < cx.end && end - pos <= 40 && USER_CHAR.test(String.fromCharCode(cx.char(end)))) end++;
        while (end > pos + 1 && !USER_END.test(String.fromCharCode(cx.char(end - 1)))) end--;
        if (end === pos + 1) return -1;
        return cx.addElement(cx.elt("Mention", pos, end));
      },
    },
  ],
};
