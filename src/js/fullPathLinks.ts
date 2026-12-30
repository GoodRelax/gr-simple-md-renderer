// Spec: INV-147.
// Summary: The module shall count links and images with full paths in Markdown tokens and return the first target for the notice.

import type { DocumentToken } from "./documentTokens.ts";
import { tableLinkExample } from "./fullPathLinkExamples.ts";
import { firstIndexIn, sameTextStart, walkWhile } from "./ranges.ts";

export type FullPathLinkNotice = { documentId: number; count: number; path: string };

const FULL_PATH = /^(?:[a-zA-Z]:[\\/]|[fF][iI][lL][eE]:\/\/\/[a-zA-Z]:[\\/]|\\\\[^\\/\s]+\\[^\\/]+\\|\/(?:Users|home)\/[^/]+\/)/;
const DESTINATION_SPACE = /[\s\x00-\x1f]/;
const HTML_START = /<!--|<!\[CDATA\[|<\/?([a-z][a-z0-9:-]*)(?=[\t\n\f\r />])/gi;
const HTML_ATTRIBUTE = /(?:[\t\n\f\r ]+|\/?>|([^\s"'<>/=][^\s"'<>/=]*)(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?)/y;
const RAW_TEXT_TAGS = new Set(["script", "style", "textarea", "title", "iframe", "xmp", "noembed", "noframes"]);

type HtmlState = { rawTextTag: string | null; svgDepth: number };

/** @purity pure */
function asFullPath(path: string): string | null {
  return FULL_PATH.test(path.trim()) ? path : null;
}

/**
 * Spec: INV-147.
 * Summary: The function shall read a destination from the raw text of a link or definition already recognized by the lexer.
 * @purity pure
 */
function writtenDestination(raw: string, from: number, end = raw.length): string {
  const first = firstIndexIn(from, end, (at) => !/\s/.test(raw[at]));
  const isAngled = raw[first] === "<";
  const start = isAngled ? first + 1 : first;
  const stop = walkWhile(start, end, /** @purity pure */ (at) => {
    const character = raw[at];
    if (isAngled ? character === ">" : DESTINATION_SPACE.test(character)) return at;
    if (character === "\\" && at + 1 < end) {
      const next = raw[at + 1];
      if (isAngled ? next !== "\n" : !DESTINATION_SPACE.test(next)) return at + 2;
    }
    return at + 1;
  });
  return raw.slice(start, stop);
}

/**
 * Spec: INV-147.
 * Summary: The function shall index the full-path reference definitions by their lexer-normalized labels.
 * Why: Reading each definition once keeps repeated uses of a long destination cheap. The first definition wins.
 * @purity pure
 */
function collectReferencePaths(tokens: readonly DocumentToken[]): Map<string, string | null> {
  const paths = new Map<string, string | null>();
  /** @purity non-pure */
  const indexReferencePaths = (items: readonly DocumentToken[]) => {
    for (const token of items) {
      const isFirstDefinition = token.type === "def" && "tag" in token && typeof token.tag === "string" && !paths.has(token.tag);
      if (isFirstDefinition) {
        const raw = token.raw;
        const close = walkWhile(raw.indexOf("[") + 1, raw.length, /** @purity pure */ (at) => {
          const character = raw[at];
          if (character === "]") return at;
          return at + (character === "\\" ? 2 : 1);
        });
        paths.set(token.tag as string, asFullPath(writtenDestination(raw, close + 2)));
      }
      const children = token.tokens ?? token.items;
      if (children) indexReferencePaths(children);
    }
  };
  indexReferencePaths(tokens);
  return paths;
}

/**
 * Spec: INV-147.
 * Summary: The function shall locate the closing bracket of the written Markdown label by matching the lexer text.
 * Why: marked removes backslashes before brackets in the label.
 * @purity pure
 */
function writtenLabelEnd(raw: string, start: number, text: string): number | null {
  let remaining = text;
  const close = walkWhile(start, raw.length, /** @purity non-pure */ (at) => {
    if (remaining.length === 0) return at;
    const matched = sameTextStart(raw.slice(at, at + remaining.length), remaining);
    const afterMatch = at + matched;
    if (matched === remaining.length) {
      remaining = "";
      return afterMatch;
    }

    const character = remaining[matched];
    const isEscapedBracket = (character === "[" || character === "]") && raw[afterMatch] === "\\" && raw[afterMatch + 1] === character;
    if (!isEscapedBracket) return at;
    remaining = remaining.slice(matched + 1);
    return afterMatch + 2;
  });
  return remaining.length === 0 && raw[close] === "]" ? close : null;
}

/**
 * Spec: INV-147.
 * Summary: The function shall find the written destination of an inline link or image, or look up its reference.
 * @purity pure
 */
function markdownTarget(token: DocumentToken, references: Map<string, string | null>, isInTableCell: boolean): string | null {
  const { raw, text, href } = token;
  if (href === undefined) return null;
  const open = raw.startsWith("![") ? 1 : 0;
  if (raw[open] !== "[" || text === undefined) {
    return asFullPath(raw.startsWith("<") && raw.endsWith(">") ? raw.slice(1, -1) : href);
  }

  const close = writtenLabelEnd(raw, open + 1, text);
  if (close === null) return asFullPath(href);
  if (raw[close + 1] === "(") {
    const path = asFullPath(writtenDestination(raw, close + 2, raw.length - 1));
    return isInTableCell && path !== null ? tableLinkExample(path) : path;
  }

  const suffix = raw.slice(close + 1).trimStart();
  const explicitLabel = suffix.startsWith("[") ? suffix.slice(1, -1) : "";
  const label = explicitLabel || raw.slice(open + 1, close);
  const key = label.replace(/\s+/g, " ").toLowerCase();
  const writtenPath = references.get(key);
  if (writtenPath !== undefined) return writtenPath;

  // Why: A link token already resolved in the lexer. Some marked versions store its definition under a trimmed, case-folded tag.
  const foldedPath = references.get(key.trim().toUpperCase().toLowerCase());
  return foldedPath === undefined ? asFullPath(href) : foldedPath;
}

/**
 * Spec: INV-147.
 * Summary: The function shall read the attributes of one HTML tag and return the first value of the requested attribute.
 * @purity pure
 */
function readTag(raw: string, from: number, attribute: string | null): { end: number; path: string | null; isComplete: boolean; isSelfClosing: boolean } {
  const parts = new RegExp(HTML_ATTRIBUTE);
  parts.lastIndex = from;
  let end = from;
  let path: string | null = null;
  for (let part = parts.exec(raw); part !== null; part = parts.exec(raw)) {
    end = parts.lastIndex;
    const terminator = part[0] === ">" || part[0] === "/>";
    if (terminator) return { end, path, isComplete: true, isSelfClosing: part[0] === "/>" };
    if (path === null && part[1]?.toLowerCase() === attribute) path = part[2] ?? part[3] ?? part[4] ?? "";
  }
  // Why: Continue from the unread part of a malformed tag to avoid rescanning its attributes.
  return { end, path: null, isComplete: false, isSelfClosing: false };
}

/**
 * Spec: INV-147.
 * Why: Reading a complete tag keeps tags written inside its quoted attributes out of the count.
 * @purity pure
 */
function* htmlTargets(raw: string, state: HtmlState): Generator<string, HtmlState> {
  let { rawTextTag, svgDepth } = state;
  const starts = new RegExp(HTML_START);
  for (let start = starts.exec(raw); start !== null; start = starts.exec(raw)) {
    const name = start[1]?.toLowerCase();
    if (name === undefined) {
      if (rawTextTag !== null) continue;
      const close = start[0] === "<!--" ? /-->/g : /\]\]>/g;
      close.lastIndex = starts.lastIndex;
      if (close.exec(raw) === null) break;
      starts.lastIndex = close.lastIndex;
      continue;
    }
    const isClosing = start[0].startsWith("</");
    const isRawTextEnd = isClosing && name === rawTextTag;
    if (rawTextTag !== null && !isRawTextEnd) continue;
    const attribute = isClosing ? null : name === "a" ? "href" : name === "img" ? "src" : null;
    const tag = readTag(raw, starts.lastIndex, attribute);
    starts.lastIndex = tag.end;
    if (!tag.isComplete) continue;
    if (name === "svg" && !tag.isSelfClosing) svgDepth = Math.max(0, svgDepth + (isClosing ? -1 : 1));
    const isSelfClosed = tag.isSelfClosing && svgDepth > 0;
    const isRawTextStart = !isClosing && !isSelfClosed && RAW_TEXT_TAGS.has(name);
    if (isRawTextEnd) rawTextTag = null;
    else if (isRawTextStart) rawTextTag = name;
    const path = tag.path === null ? null : asFullPath(tag.path);
    if (path !== null) yield path;
  }
  return { rawTextTag, svgDepth };
}

/**
 * Spec: INV-147.
 * Summary: The function shall yield full-path targets in source order, with reference targets at their uses.
 * @purity pure
 */
function* targetsOf(
  tokens: readonly DocumentToken[],
  references: Map<string, string | null>,
  html: HtmlState = { rawTextTag: null, svgDepth: 0 },
  isInTableCell = false,
): Generator<string, HtmlState> {
  for (const token of tokens) {
    if (token.type === "code" || token.type === "codespan") continue;
    if (token.type === "html") html = yield* htmlTargets(token.raw, html);

    const inRawText = html.rawTextTag !== null;
    const children = token.tokens ?? token.items;
    if (children && token.type !== "image") html = yield* targetsOf(children, references, html, isInTableCell);
    if (token.type === "table") {
      const cells = [...(token.header ?? []), ...(token.rows ?? []).flat()];
      for (const cell of cells) html = yield* targetsOf(cell.tokens, references, html, true);
    }
    const isVisibleMarkdownTarget = !inRawText && (token.type === "link" || token.type === "image");
    if (isVisibleMarkdownTarget) {
      const path = markdownTarget(token, references, isInTableCell);
      if (path !== null) yield path;
    }
  }
  return html;
}

/**
 * Spec: INV-147.
 * Summary: The function shall return the number of full-path targets and the first one, or null if there are none.
 * @param tokens - Markdown tokens from the preview lexer, including reference definitions
 * @purity pure
 */
export function findFullPathLinks(tokens: readonly DocumentToken[]): Pick<FullPathLinkNotice, "count" | "path"> | null {
  const references = collectReferencePaths(tokens);
  let count = 0;
  let first: string | null = null;
  for (const path of targetsOf(tokens, references)) {
    first ??= path;
    count++;
  }
  return first === null ? null : { count, path: first };
}
