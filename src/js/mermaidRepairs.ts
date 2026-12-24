// Spec: 5.28.2 (2), INV-135 (2).
// Summary: The module shall hold what the build puts into mermaid, so that a long text that many parts repeat takes no seconds (tools/mermaidRepairs.mjs names the places).

import { LimitError } from "@mermaid-js/core/limits";
import { mixedCodesOf } from "./ranges.ts";

const LONGEST_ID = 1000;
const HEAD = 850;
const TAIL = 100;
const HALF_LEFT = /[\ud800-\udbff]$/; // Why: A character of two units must not be cut in two, because no picture may hold a half.
const HALF_RIGHT = /^[\udc00-\udfff]/;

// Summary: The object shall keep the last long id and its short one, because mermaid asks for the name of a class again for each of its members.
const last = { id: "", short: "" };

/**
 * Summary: The function shall return 53 bits that nearly always differ for two texts (the hash "cyrb53", in the public domain).
 * @purity pure
 */
function digestOf(text: string): string {
  let [a, b] = mixedCodesOf(text);
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/**
 * Summary: The function shall return an id of a part as it is, or for a long one its two ends with its length and a digest of all of it between them.
 * Why: The id of each part holds the names of all parts around it, so a name of 20,000 characters over 2,000 parts gives ids of 40 million characters. From 16,384 characters on, V8 (Chrome, Node) puts all texts of one length into the same place of a table, so the time grows with the square of their number.
 * Why: The same id always gives the same one again, so the second drawing of a text is as the first one, and a style finds the part that it names. The ids of the parts inside begin with this one, so they stay short too.
 * @purity pure
 */
export function shortId(id: string): string {
  if (id.length <= LONGEST_ID) return id;
  if (id !== last.id) {
    const parts = [id.slice(0, HEAD).replace(HALF_LEFT, ""), id.length.toString(36), digestOf(id), id.slice(-TAIL).replace(HALF_RIGHT, "")];
    Object.assign(last, { id, short: parts.join("~") });
  }
  return last.short;
}

/** Why: Of 2,035 attacks at and below the limits, the slowest took 0.9 s in Chromium, and 1.0 s in WebKit and in Firefox (one PC, 2026-12-25); the largest of 1,762 real diagrams counts 43,000. */
export const MOST_TEXT = 450_000;

/** Why: The time for one label or one measured text grows with the square of its length for some letters in some browsers; the longest label of 1,762 real diagrams has 388 characters. */
export const LONGEST_LABEL = 4_000;

// Summary: The object shall count the characters that the diagrams of one drawing have laid out and measured.
const laidOut = { chars: 0 };

/** @purity non-pure */
export const resetText = () => void (laidOut.chars = 0);

/**
 * Summary: The function shall count the characters of a text that mermaid is about to lay out, or a share of them.
 * Why: One label of 45,000 characters on 499 edges is laid out 499 times. The number of characters and not the time decides, so the same text always gives the same picture.
 * @param share - how much one character counts, because some work takes less time for it, and some more, than to lay it out
 * @throws {LimitError} the text is too long, or the texts of this drawing have too many characters together
 * @purity non-pure
 */
export function countText(text: string, share = 1) {
  laidOut.chars += text.length * share;
  if (text.length > LONGEST_LABEL || laidOut.chars > MOST_TEXT) throw new LimitError("maxSourceLength", MOST_TEXT, undefined, "This diagram has too much text to draw.");
}
