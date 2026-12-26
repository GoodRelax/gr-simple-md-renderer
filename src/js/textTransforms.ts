import { startOfRun } from "./ranges.ts";
import { countLineEndings, majorityLineEnding } from "./textEncoding.ts";

// Spec: 5.13.
// Why: Each blank line is white space other than a newline, then the newline, so the
// lines split one way only and the time is linear in their number; with \s (which
// holds the newline) in its place, each line doubled the time on a text without the
// wrapper (ReDoS).
const WRAPPER_OPEN_RE = /^(?:[^\S\n]*\n)*(`{3,})markdown\s*\n/i;

/**
 * Spec: 5.13.
 * @purity pure
 * @param text - LF-normalized text
 */
export function splitMarkdownWrapper(text: string): { prefix: string; body: string; suffix: string } {
  const unchanged = { prefix: "", body: text, suffix: "" };
  const open = WRAPPER_OPEN_RE.exec(text);
  if (!open) return unchanged;

  const fence = open[1];
  // Spec: 5.13.
  const close = new RegExp("\\n`{" + fence.length + "}\\s*$").exec(text);
  if (!close) return unchanged;

  const prefix = open[0];
  const suffix = close[0];
  // Why: The two fences must not share characters, as in an empty wrapper.
  if (prefix.length > close.index) return unchanged;

  return {
    prefix,
    body: text.slice(prefix.length, close.index),
    suffix,
  };
}

/**
 * Spec: INV-44.
 * Why: A file with mostly lone CRs is saved with LF, so CR has no vote.
 * @purity pure
 * @param text - decoded file text, before normalization
 */
export function detectLineEnding(text: string): "\n" | "\r\n" {
  return majorityLineEnding({ ...countLineEndings(text), cr: 0 }) as "\n" | "\r\n";
}

/**
 * Spec: INV-44.
 * @purity pure
 */
export function normalizeLineEndings(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

/** @purity pure */
export function convertLineEndings(lfText: string, lineEnding: "\n" | "\r\n"): string {
  return lineEnding === "\r\n" ? lfText.replace(/\n/g, "\r\n") : lfText;
}

/**
 * Why: Counting from the end is linear in the run, where a pattern like /[ \t]+$/ or /\n*$/
 * reads a long run that is not at the end again from every start in it (quadratic, ReDoS),
 * and a lookbehind cannot be parsed by Safari before 16.4 (P-05).
 * @purity pure
 * @param chars - the characters of the run, e.g. " \t"
 */
export function trailingRunLength(text: string, chars: string): number {
  return text.length - startOfRun(text, text.length, (character) => chars.includes(character));
}

/** @purity pure */
export function trimTrailingRun(text: string, chars: string): string {
  return text.slice(0, text.length - trailingRunLength(text, chars));
}

/** @purity pure */
export function trailingRun(text: string, chars: string): string {
  return text.slice(text.length - trailingRunLength(text, chars));
}

/**
 * Why: A message can quote the document (a Mermaid syntax error quotes the bad line), and CON-03 keeps the document out of the console.
 * Spec: CON-03, INV-109 (4).
 * @purity pure
 * @param error - the thrown value
 * @returns the error's name; for a value that is not an object, its type; "unknown" when nothing is left
 */
export function errorNameForLog(error: unknown): string {
  const hasName = error !== null && typeof error === "object" && "name" in error;
  const raw = hasName ? String(error.name) : typeof error;
  return raw.replace(/[^A-Za-z0-9_]/g, "").slice(0, 64) || "unknown";
}

/** @purity pure */
export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Spec: INV-73.
 * Summary: The function shall return value without the leading blank lines and trailing white space of a gap editor, which belong to the gap and not to the block, and lead, the length taken off the start.
 * @purity pure
 */
export function gapText(value: string): { text: string; lead: number } {
  const lead = (/^(?:[ \t]*\n)*/.exec(value) as RegExpExecArray)[0].length;
  return { text: value.slice(lead).trimEnd(), lead };
}

/** @purity semi-pure-immutable */
export function formatDateTime(ms: number): string {
  const d = new Date(ms);
  const pad: (n: number) => string = (n) => String(n).padStart(2, "0");
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  );
}
