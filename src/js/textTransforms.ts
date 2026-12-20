
// Spec: 5.13.
// Why: Each blank line is white space other than a newline, then the newline, so the
// lines split one way only and the time is linear in their number; with \s (which
// holds the newline) in its place, each line doubled the time on a text without the
// wrapper (ReDoS).
const WRAPPER_OPEN_RE = /^(?:[^\S\n]*\n)*(`{3,})markdown\s*\n/i;

/**
 * Spec: 5.13.
 * Summary: The function shall remove the wrapper only when both the opening fence and a closing fence with the same number of backticks are present, and trim nothing, so prefix + body + suffix always equals the input.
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
 * Summary: The function shall return the majority of CRLF and LF, not counting the LF of a CRLF as LF, and LF for a tie, no newline, or a file of lone CRs.
 * @purity pure
 * @param text - decoded file text, before normalization
 */
export function detectLineEnding(text: string): "\n" | "\r\n" {
  const crlf = (text.match(/\r\n/g) || []).length;
  const lf = (text.match(/\n/g) || []).length - crlf;
  return crlf > lf ? "\r\n" : "\n";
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
  let i = text.length;
  while (i > 0 && chars.includes(text[i - 1])) i--;
  return text.length - i;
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
 * @purity pure
 * @param bytes - the head of the file (at least 3 bytes to be true)
 */
export function hasUtf8Bom(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
}

/**
 * Summary: The function shall return the name of an error for a console line, without its message.
 * Why: A message can quote the document (a Mermaid syntax error quotes the bad line), and CON-03 keeps the document out of the console.
 * Spec: CON-03, INV-109 (4).
 * @purity pure
 * @param error - the thrown value
 * @returns the error's name; for a value that is not an object, its type; "unknown" when nothing is left
 */
export function errorNameForLog(error: unknown): string {
  const raw = error !== null && typeof error === "object" && "name" in error ? String(error.name) : typeof error;
  return raw.replace(/[^A-Za-z0-9_]/g, "").slice(0, 64) || "unknown";
}
