// Summary: Fold and unfold shall work one level at a time and rewrite the text, and the root pair is never folded (NE-10, NE-21, NE-22).

import { endOfMarksIn, marksOf, nextMarkIn, walkWhile } from "./ranges.ts";

// Summary: The marks shall be the characters that mean something to each scanner.
const PAIR_MARKS = marksOf('"\n{}[]');
const MEMBER_MARKS = marksOf('"{}[],');
const STRING_MARKS = marksOf('"\\');
const BLANKS = marksOf(" \t");
const JSON_SPACES = marksOf(" \t\n\r");

/**
 * @purity pure
 * @param i - the index of the opening quote
 * @returns the index of the closing quote, or the text's length
 */
function stringEnd(text: string, i: number): number {
  return walkWhile(nextMarkIn(text, i + 1, STRING_MARKS), text.length, (at) => (text[at] === '"' ? at : nextMarkIn(text, at + 2, STRING_MARKS)));
}

/** @purity pure */
function isClosingBracket(c: string): boolean {
  return c === "}" || c === "]";
}

/**
 * Summary: The function shall return the bracket pairs in the order they close, skipping strings, with depth 0 for the root value's pair.
 * @purity pure
 * @param text - LF text
 */
function bracketPairs(text: string): { open: number; close: number; openLine: number; closeLine: number; depth: number }[] {
  const pairs: { open: number; close: number; openLine: number; closeLine: number; depth: number }[] = [];
  const stack: { open: number; openLine: number; depth: number }[] = [];
  let line = 0;
  /** @purity non-pure */
  walkWhile(0, text.length, (at) => {
    const c = text[at];
    if (c === '"') return stringEnd(text, at) + 1;
    if (c === "\n") line++;
    else if (c === "{" || c === "[") stack.push({ open: at, openLine: line, depth: stack.length });
    else if (isClosingBracket(c) && stack.length > 0) {
      const p = stack.pop() as { open: number; openLine: number; depth: number };
      pairs.push({ open: p.open, close: at, openLine: p.openLine, closeLine: line, depth: p.depth });
    }
    return nextMarkIn(text, at + 1, PAIR_MARKS);
  });
  return pairs;
}

/** @purity pure */
function isValidJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Summary: The function shall trim the lines of a member, drop the empty ones and join the rest with one space, leaving text within a line as it is.
 * @purity pure
 * @param member - trimmed
 */
function oneLineMember(member: string): string {
  if (!member.includes("\n")) return member;
  return member
    .split("\n")
    .map((piece) => piece.trim())
    .filter((piece) => piece !== "")
    .join(" ");
}

/**
 * Summary: The function shall put each pair of the greatest depth >= 1 (never the root) whose brackets are on different lines on one line, as the open bracket, a space, the members joined with ", ", a space and the close bracket, and leave everything outside those pairs as it is.
 * @purity pure
 * @param text - LF text
 */
export function foldJsonOnce(
  text: string,
): { text: string; changed: boolean; error?: undefined } | { error: "invalid"; text?: undefined; changed?: undefined } {
  if (!isValidJson(text)) return { error: "invalid" };
  const spread = bracketPairs(text).filter((p) => p.depth >= 1 && p.openLine !== p.closeLine);
  if (spread.length === 0) return { text, changed: false };
  let deepest = 0;
  for (const p of spread) if (p.depth > deepest) deepest = p.depth;
  // Why: Pairs of one depth never nest, so they do not overlap.
  const chosen = spread.filter((p) => p.depth === deepest).sort((a, b) => a.open - b.open);

  const parts = [];
  let from = 0;
  for (const p of chosen) {
    parts.push(text.slice(from, p.open + 1), " ");
    if (!isEmptyPair(text, p.open, p.close)) {
      parts.push(membersInBrackets(text, p.open, p.close).map(oneLineMember).join(", "), " ");
    }
    parts.push(text[p.close]);
    from = p.close + 1;
  }
  parts.push(text.slice(from));
  return { text: parts.join(""), changed: true };
}

/**
 * Summary: The function shall return the members between the brackets of a non-empty pair, split at commas outside nested pairs and strings, each trimmed.
 * @purity pure
 * @param open - the index of the open bracket
 * @param close - the index of the close bracket
 */
function membersInBrackets(text: string, open: number, close: number): string[] {
  const members: string[] = [];
  let depth = 0;
  let from = open + 1;
  /** @purity non-pure */
  walkWhile(open + 1, close, (at) => {
    const c = text[at];
    if (c === '"') return stringEnd(text, at) + 1;
    if (c === "{" || c === "[") depth++;
    else if (c === "}" || c === "]") depth--;
    else if (c === "," && depth === 0) {
      members.push(text.slice(from, at).trim());
      from = at + 1;
    }
    return nextMarkIn(text, at + 1, MEMBER_MARKS);
  });
  members.push(text.slice(from, close).trim());
  return members;
}

/** @purity pure */
function isEmptyPair(text: string, open: number, close: number): boolean {
  return endOfMarksIn(text, open + 1, JSON_SPACES) === close;
}

/** @purity pure */
function lineIndentAt(text: string, offset: number): string {
  const start = offset > 0 ? text.lastIndexOf("\n", offset - 1) + 1 : 0;
  return text.slice(start, endOfMarksIn(text, start, BLANKS));
}

/**
 * Spec: INV-92 (1).
 * Summary: Of the pairs with both brackets on one line and at least one member, the function shall spread out all those of the smallest depth (the root included) in one call, even several pairs on one line.
 * @purity pure
 * @param text - LF text
 * @param unit - the indent unit, e.g. "  "
 */
export function unfoldJsonOnce(
  text: string,
  unit: string,
): { text: string; changed: boolean; error?: undefined } | { error: "invalid"; text?: undefined; changed?: undefined } {
  if (!isValidJson(text)) return { error: "invalid" };
  const candidates = bracketPairs(text).filter((p) => p.openLine === p.closeLine && !isEmptyPair(text, p.open, p.close));
  let shallowest = Infinity;
  for (const p of candidates) if (p.depth < shallowest) shallowest = p.depth;
  const chosen = candidates.filter((p) => p.depth === shallowest).sort((a, b) => a.open - b.open);
  if (chosen.length === 0) return { text, changed: false };

  const parts = [];
  let from = 0;
  let indentedLine: number | null = null;
  let indent = "";
  for (const p of chosen) {
    if (p.openLine !== indentedLine) {
      indent = lineIndentAt(text, p.open);
      indentedLine = p.openLine;
    }
    const members = membersInBrackets(text, p.open, p.close);
    parts.push(text.slice(from, p.open + 1), "\n");
    members.forEach((m, i) => parts.push(indent, unit, m, i < members.length - 1 ? ",\n" : "\n"));
    parts.push(indent, text[p.close]);
    from = p.close + 1;
  }
  parts.push(text.slice(from));
  return { text: parts.join(""), changed: true };
}
