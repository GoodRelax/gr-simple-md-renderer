// Spec: 5.28.2 (2), INV-135 (2).
// Summary: The module shall read the values in the styles of a diagram that a browser can paint for seconds: it limits the size of letters and the width of lines, and counts the dashes of a line.
// Why: A label is laid out with a size and drawn with the same size, so both ask here, and the box fits its letters.

/** Why: A drawing with letters of 300 px took 2.5 s in Safari, one with 100 px less than 1 s; the letters of 1,762 real diagrams have 28 px at most. */
export const LARGEST_LETTERS_PX = 100;

/** Why: The time to paint a line grows with its width: Firefox took 1.3 to 2.0 s for 150 lines and boxes of 2,000 px that fill the window; the widest line of 907 real diagrams has 250 px (a band of a sankey diagram). */
export const WIDEST_LINE_PX = 1000;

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

/** Why: A wider line is drawn plain: the time for one dash grows with the width of the line. No dashed line of 5,372 real pictures is wider than 2 px. */
export const WIDEST_STYLED_LINE_PX = 20;

const PLAIN_SHARE = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(%?)$/i;

/**
 * Summary: The function shall return an opacity (a number or %) as a number from 0 to 1, or NaN for a text that is neither.
 * @purity pure
 */
function shareOf(opacity: unknown): number {
  const [, number, unit] = PLAIN_SHARE.exec(String(opacity).trim()) ?? [];
  return Math.min(1, Math.max(0, Number(number) * (unit ? 0.01 : 1)));
}

/**
 * Summary: The function shall return the opacity of an element as one of its line and one of its filling, or no attributes when it cannot read an opacity.
 * Why: The opacity of a whole element takes long to paint when its line is wide; the picture of a line without a filling stays the same.
 * @purity pure
 */
export function partedOpacity(attrs: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const [whole, line, filling] = [attrs.opacity, attrs["stroke-opacity"], attrs["fill-opacity"]].map((opacity) => shareOf(opacity ?? 1));
  const isReadable = ![whole, line, filling].some(Number.isNaN);
  if (!isReadable) return {};
  return { opacity: undefined, "stroke-opacity": whole * line, "fill-opacity": whole * filling };
}

const PLAIN_PX = /^(?:\d+\.?\d*|\.\d+)(?:px)?$/i;

/**
 * Summary: The function shall return how many dashes a pattern (stroke-dasharray) puts on a line, 0 for the word "none", or Infinity for a pattern that only a crafted text has: a part that is not a number of px, a part between 0 and 1 px, or no part above 0.
 * Why: What a unit (em, %) comes to depends on the letters and the picture around the line, and a browser may read a part that this function cannot (-0), so such a pattern is not counted at all. Every dash and gap of 5,372 real pictures has 2 px or more.
 * @param length - the length of the line in px
 * @purity pure
 */
export function dashesOn(pattern: string, length: number): number {
  if (pattern === "none") return 0;
  const parts = pattern.split(/[\s,]+/);
  const lengths = parts.filter((part) => PLAIN_PX.test(part)).map(parseFloat);
  const sum = lengths.reduce((total, part) => total + part, 0);
  const isOnlyCrafted = lengths.length < parts.length || sum === 0 || lengths.some((part) => part > 0 && part < 1);
  if (isOnlyCrafted) return Infinity;
  return ((length / sum) * lengths.length) / 2; // Why: Each second part is a gap; a pattern of an odd number of parts starts over with a gap.
}
