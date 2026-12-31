// Spec: INV-70.
// Summary: The module shall cut the text of an editor into the segments of the layer behind it.

import MarkdownTextOps from "./classes/MarkdownTextOps.ts";
import { flagTagLength, HIDDEN_CHAR_CLASS_NO_ZWJ } from "./hiddenChars.ts";
import { walkWhile, endOfRun } from "./ranges.ts";

// Spec: INV-70, INV-101 (1), INV-101 (2) (b).
// Why: Owner ruling AQ10 puts the hidden characters but ZWJ here, from the one list in hiddenChars.ts.
// Summary: The pattern shall match the characters that look like a space (U+00A0, U+2007, U+202F), the soft hyphen (U+00AD), and the hidden characters but ZWJ (the zero width characters, the tag characters and the characters that change the text direction).
// Why: ZWJ (U+200D), the variation selectors and the tags of an RGI flag (segments() leaves the tags out) are not marked, so an emoji stays one glyph.
const MARKED_RUN = new RegExp(`[\\u00a0\\u2007\\u202f\\u00ad${HIDDEN_CHAR_CLASS_NO_ZWJ}]+`, "gu");

/**
 * Summary: The function shall make one part of neighbours of the same kind.
 * @purity pure
 * @param lineEndFlags - per line: mark its end spaces (two or more)
 */
export function segments(text: string, lineEndFlags: boolean[] = []): { text: string; mark: boolean }[] {
  const out: { text: string; mark: boolean }[] = [];
  /** @purity pure */
  const push = (part: string, mark: boolean) => {
    if (part === "") return;
    const last = out[out.length - 1];
    if (last && last.mark === mark) last.text += part;
    else out.push({ text: part, mark });
  };
  for (const [n, line] of text.split("\n").entries()) {
    if (n > 0) push("\n", false);
    let body = line;
    let tail = "";
    const end = lineEndFlags[n] ? MarkdownTextOps.lineBreakSpaceCount(line) : 0;
    if (end > 0) {
      body = line.slice(0, line.length - end);
      tail = line.slice(line.length - end);
    }
    let last = 0;
    for (const m of body.matchAll(MARKED_RUN)) {
      push(body.slice(last, m.index), false);
      // Why: A flag's tags can only start a run: right after U+1F3F4.
      const flag = flagTagLength(body, m.index);
      push(m[0].slice(0, flag), false);
      push(m[0].slice(flag), true);
      last = m.index + m[0].length;
    }
    push(body.slice(last), false);
    push(tail, true);
  }
  return out;
}

/**
 * Summary: The function shall return the parts of segments() cut again where suspect words are, each part with its kind.
 * @purity pure
 * @param ranges - sorted, not overlapping
 */
export function withSpellMarks(
  parts: { text: string; mark: boolean }[],
  ranges: Array<{ start: number; length: number }>,
): { text: string; kind: "invisible" | "spell" | null }[] {
  const out: { text: string; kind: "invisible" | "spell" | null }[] = [];
  let offset = 0;
  let r = 0;
  for (const part of parts) {
    const end = offset + part.text.length;
    const start = offset;
    /** @purity non-pure */
    walkWhile(start, end, (at) => {
      r = endOfRun(ranges, r, (range) => range.start + range.length <= at);
      const range = ranges[r];
      const isPlain = part.mark || !range || range.start > at;
      const stop = part.mark || !range ? end : Math.min(end, isPlain ? range.start : range.start + range.length);
      const plainKind = part.mark ? "invisible" : null;
      out.push({ text: part.text.slice(at - start, stop - start), kind: isPlain ? plainKind : "spell" });
      return stop;
    });
    offset = end;
  }
  return out;
}
