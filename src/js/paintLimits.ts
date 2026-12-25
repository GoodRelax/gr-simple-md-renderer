// Spec: 5.28.2 (2), INV-135 (2).
// Summary: The module shall read the values in the styles of a diagram that a browser can paint for seconds: it limits the size of letters and the width of lines, and counts the dashes of a line.
// Why: A label is laid out with a size and drawn with the same size, so both ask here, and the box fits its letters.

/** Why: A drawing with letters of 300 px took 2.5 s in Safari, one with 100 px less than 1 s; the letters of 1,762 real diagrams have 28 px at most. */
export const LARGEST_LETTERS_PX = 100;

/** Why: Firefox paints 300 lines and boxes of 2,000 px in 0.2 s, of 10,000 px in 0.7 s and of 100,000 px in 3.4 s; the widest line of 907 real diagrams has 250 px (a band of a sankey diagram). */
export const WIDEST_LINE_PX = 2000;

// Why: A window is taken as 2,000 x 1,000 px.
const PX_PER_UNIT: Readonly<Record<string, number>> = { "": 1, px: 1, pt: 4 / 3, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, rem: 16, vw: 20, vh: 10 };
const SHARE_PER_UNIT: Readonly<Record<string, number>> = { em: 1, ex: 0.5, ch: 0.5, "%": 0.01 };

/**
 * Summary: The function shall return a length of a style in px, or null for a word (large, none).
 * @param whole - what a share (em, %) is a share of, in px
 * @purity pure
 */
function pxOf(length: string, whole: number): number | null {
  const [, number, unit] = /^(\d*\.?\d+)([a-z%]*)$/i.exec(length) ?? [];
  if (number === undefined) return null;
  const name = unit.toLowerCase();
  return Number(number) * (PX_PER_UNIT[name] ?? (SHARE_PER_UNIT[name] ?? 1) * whole);
}

/**
 * Summary: The function shall return a size of letters in px, at most the largest one, or null for a word.
 * @param around - the size of the letters around it in px
 * @purity pure
 */
export function limitedLetters(size: string | number, around: number): number | null {
  const px = pxOf(String(size).trim(), around);
  return px === null ? null : Math.min(px, LARGEST_LETTERS_PX);
}

/**
 * Summary: The function shall return a width of a line in px, at most the widest one, or null for a word.
 * @param whole - what a share is a share of, in px: the letters around the line (em), or the diagonal of the picture (%)
 * @purity pure
 */
export function limitedWidth(width: string, whole: number): number | null {
  const px = pxOf(width.trim(), whole);
  return px === null ? null : Math.min(px, WIDEST_LINE_PX);
}

/** @purity pure */
export const limitedFont = <F extends { readonly size: number }>(font: F): F => (font.size > LARGEST_LETTERS_PX ? { ...font, size: LARGEST_LETTERS_PX } : font);

/**
 * Summary: The function shall return how many dashes a pattern (stroke-dasharray) puts on a line, or 0 for one that shows none.
 * @param length - the length of the line in px
 * @purity pure
 */
export function dashesOn(pattern: string, length: number): number {
  const lengths = pattern.split(/[\s,]+/).flatMap((part) => pxOf(part, 100) ?? []);
  const sum = lengths.reduce((total, part) => total + part, 0);
  return sum > 0 ? ((length / sum) * lengths.length) / 2 : 0; // Why: Each second part is a gap; a pattern of an odd number of parts starts over with a gap.
}
