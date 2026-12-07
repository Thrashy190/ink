// Markdown helpers shared by the editor, the side panels and the graph.
// The parts that deal with links follow the same rules as api/internal/markdown.

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const INLINE_CODE_RE = /`[^`\n]*`/g;
const WIKILINK_RE = /\[\[([^[\]\n]+)\]\]/g;
const TAG_RE = /(^|[\s(])#([\p{L}\p{N}_/-]+)/gu;
const HEADING_RE = /^(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/;

const blank = (s: string) => s.replace(/[^\n]/g, " ");

/** Replaces fenced code blocks and inline code with spaces, keeping every offset where it was. */
export function maskCode(content: string): string {
  let inFence = false;
  let fence = "";
  return content
    .split("\n")
    .map((line) => {
      let m = FENCE_RE.exec(line);
      // A backtick fence's info string can't contain backticks: "```a```" is inline code.
      if (m && m[1][0] === "`" && m[2].includes("`")) m = null;
      if (!inFence && m) {
        inFence = true;
        fence = m[1];
        return blank(line);
      }
      if (inFence) {
        if (m && m[1][0] === fence[0] && m[1].length >= fence.length && !m[2].trim()) inFence = false;
        return blank(line);
      }
      return line.replace(INLINE_CODE_RE, blank);
    })
    .join("\n");
}

export interface WikiLink {
  target: string;
  heading: string | null;
  alias: string | null;
  from: number;
  to: number;
}

/** Splits the text between [[ and ]] into target, heading and alias. */
export function parseWikiLinkInner(inner: string): Pick<WikiLink, "target" | "heading" | "alias"> {
  const pipe = inner.indexOf("|");
  const ref = pipe === -1 ? inner : inner.slice(0, pipe);
  const alias = pipe === -1 ? null : inner.slice(pipe + 1).trim() || null;
  const hash = ref.indexOf("#");
  const target = (hash === -1 ? ref : ref.slice(0, hash)).trim();
  const heading = hash === -1 ? null : ref.slice(hash + 1).trim() || null;
  return { target, heading, alias };
}

/** Every [[wikilink]] outside code. */
export function parseWikiLinks(content: string): WikiLink[] {
  const links: WikiLink[] = [];
  for (const m of maskCode(content).matchAll(WIKILINK_RE)) {
    const parsed = parseWikiLinkInner(m[1]);
    if (!parsed.target) continue;
    links.push({ ...parsed, from: m.index, to: m.index + m[0].length });
  }
  return links;
}

/** Tags written as #tag outside code. A tag needs at least one character that isn't a digit. */
export function parseTags(content: string): string[] {
  const seen = new Map<string, string>();
  for (const m of maskCode(content).matchAll(TAG_RE)) {
    const tag = m[2];
    if (/^[\p{N}_/-]+$/u.test(tag) || !/[\p{L}]/u.test(tag)) continue;
    const key = tag.toLowerCase();
    if (!seen.has(key)) seen.set(key, tag);
  }
  return [...seen.values()];
}

export interface Heading {
  level: number;
  text: string;
  from: number;
}

/** ATX headings (# Title) outside code, with Markdown syntax stripped from their text. */
export function parseHeadings(content: string): Heading[] {
  const headings: Heading[] = [];
  let offset = 0;
  for (const line of maskCode(content).split("\n")) {
    const m = HEADING_RE.exec(line);
    if (m) headings.push({ level: m[1].length, text: plainInline(content.slice(offset, offset + line.length).replace(/^#+\s+/, "")), from: offset });
    offset += line.length + 1;
  }
  return headings;
}

/** Strips the usual inline Markdown so text reads cleanly outside the editor. */
export function plainInline(text: string): string {
  return text
    .replace(/\[\[([^[\]|]+)(?:\|([^[\]]*))?\]\]/g, (_, target: string, alias?: string) => alias || target)
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_~`]+/g, "")
    .replace(/\s+#*\s*$/, "")
    .trim();
}

/** Titles compare like this everywhere, matching the unique index in Postgres. */
export const titleKey = (title: string) => title.trim().toLowerCase();

/** Same rules as the API: no characters that would break a [[link]], single spaces, at most 200 characters. */
export function sanitizeTitle(raw: string): string {
  return [...raw.replace(/[[\]|#^]/g, "").replace(/\s+/g, " ").trim()].slice(0, 200).join("").trim();
}

export function sanitizeFolderName(raw: string): string {
  return [...raw.replace(/[/\\]/g, "").replace(/\s+/g, " ").trim()].slice(0, 100).join("").trim();
}

/** A line of Markdown as plain text, without its block prefix ("- [ ] ", "> ", "## "…). */
export function plainLine(line: string): string {
  return plainInline(line.replace(/^\s*(?:>\s?)*(?:#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)?/, ""));
}

/** A one-line search snippet without Markdown block marks ("## ", "- [ ] ", "> ") or inline syntax. */
export function plainSnippet(snippet: string): string {
  return plainInline(snippet)
    .replace(/(^|\s)(?:#{1,6}|>|[-*+](?: \[[ xX]\])?|\d+[.)])(?=\s)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

/** The line around `pos`, for showing where a link or match sits. */
export function lineAround(content: string, pos: number): { text: string; from: number } {
  const start = content.lastIndexOf("\n", pos - 1) + 1;
  const end = content.indexOf("\n", pos);
  return { text: content.slice(start, end === -1 ? undefined : end), from: start };
}

export function countWords(content: string): number {
  const words = content.match(/[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu);
  return words ? words.length : 0;
}
