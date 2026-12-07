import { tags as t } from "@lezer/highlight";
import type { MarkdownConfig } from "@lezer/markdown";

const OPEN = 91; // [
const CLOSE = 93; // ]
const NEWLINE = 10;
const HASH = 35; // #
const PAREN = 40; // (

/** [[Note]], [[Note#Heading]] and [[Note|alias]] as WikiLink nodes with WikiLinkMark children. */
export const WikiLinkSyntax: MarkdownConfig = {
  defineNodes: [{ name: "WikiLink" }, { name: "WikiLinkMark", style: t.processingInstruction }],
  parseInline: [
    {
      name: "WikiLink",
      before: "Link",
      parse(cx, next, pos) {
        if (next !== OPEN || cx.char(pos + 1) !== OPEN) return -1;
        for (let i = pos + 2; i < cx.end; i++) {
          const c = cx.char(i);
          if (c === NEWLINE || c === OPEN) return -1;
          if (c === CLOSE) {
            if (cx.char(i + 1) !== CLOSE || i === pos + 2) return -1;
            return cx.addElement(cx.elt("WikiLink", pos, i + 2, [cx.elt("WikiLinkMark", pos, pos + 2), cx.elt("WikiLinkMark", i, i + 2)]));
          }
        }
        return -1;
      },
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
