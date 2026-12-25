// Spec: 5.28.2 (2), INV-135 (2).
// Summary: The module shall hold the measurer that the build puts between mermaid and the widths of its texts (tools/mermaidRepairs.mjs names the place).
// Why: It is not in mermaidRepairs.ts, because mermaid's module of text imports that one, and this one imports the module of text.

import { markMonotone } from "@mermaid-js/core/text";
import { countText } from "./mermaidRepairs.ts";
import { limitedFont } from "./paintLimits.ts";
import { RARE_PIECE } from "./rareScripts.ts";
import type { Measurer } from "@mermaid-js/core/text";

const LONGEST_MEASURED = 500; // Why: Only the time depends on it: the parts of a text have the same width together.
// Why: A part ends before a space, else between two characters, and never inside one that is made of several (a letter with its marks, a family of emoji); only a pile of more than 500 marks is cut anywhere.
const MEASURED_PARTS = /[^]{1,500}(?= |$)|[^]{0,499}[^\u200d](?![\p{M}\p{Emoji_Modifier}\u200d])|[^]{1,500}/gu;

const countingMeasurers = new WeakMap<Measurer, Measurer>();

/**
 * Summary: The function shall return a measurer that counts each text, and measures one of more than 500 characters in parts.
 * Why: Mermaid measures word by word, and a word in one script without a font takes a tenth of the time that it takes to draw; a word of several such scripts takes as long.
 * Why: A JSON diagram measures the whole path to a list for each of its rows, so what is measured can be far more than what is written. In a page with fonts of its own, Chromium also asks for each text whether they are loaded, 0.7 s for a million characters; the table of widths, which Node takes, is far faster.
 * Why: Chromium measures letters from right to left with spaces between them in a time that grows with the square of the length: 0.1 s for 10,000 characters, 1.9 s for 40,000, once. The longest text that 1,762 real diagrams measure has 340 characters, so their widths stay as they are.
 * Why: The new measurer has the old one as its prototype, because mermaid finds the faster way of its table of widths in properties that have no public name.
 * @purity non-pure
 */
export function countingMeasurer(measurer: Measurer): Measurer {
  const known = countingMeasurers.get(measurer);
  if (known) return known;
  /** @purity non-pure */
  const width: Measurer["width"] = (text, font, style) => {
    countText(text, 0.5, RARE_PIECE / 10);
    const parts = text.length <= LONGEST_MEASURED ? [text] : (text.match(MEASURED_PARTS) as string[]);
    return parts.reduce((sum, part) => sum + measurer.width(part, limitedFont(font), style), 0);
  };
  /** @purity semi-pure-mutable */
  const metrics: Measurer["metrics"] = (font) => measurer.metrics(limitedFont(font));
  const counting = markMonotone(Object.create(measurer, { width: { value: width }, metrics: { value: metrics } }) as Measurer);
  countingMeasurers.set(measurer, counting);
  return counting;
}
