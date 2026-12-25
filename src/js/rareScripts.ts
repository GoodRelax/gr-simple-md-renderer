// Spec: 5.28.2 (2), INV-135 (2).
// Summary: The module shall tell how many pieces of a text are in scripts that a computer may have no font for.
// Why: Chromium looks through all fonts again for each piece in one script that no font has: 2.5 to 5 ms for a piece, however long it is; blanks between the words do not part it. Which fonts there are differs from computer to computer, so a list decides and not the computer: the same diagram is drawn or refused everywhere.

/** Why: At 300 characters for a millisecond (MOST_TEXT for 1.5 s), 5 ms count for this many. */
export const RARE_PIECE = 1500;

/**
 * Summary: The list shall hold the scripts that people write today in most countries.
 * Why: They are the scripts that Unicode recommends for names (UAX #31, table 5), with Canadian syllables and Yi, which have more letters than a block of BLOCK_BITS holds; every script that is not here counts as rare.
 */
const ORDINARY_SCRIPTS = ["Arabic", "Armenian", "Bengali", "Bopomofo", "Canadian_Aboriginal", "Cyrillic", "Devanagari", "Ethiopic", "Georgian", "Greek", "Gujarati", "Gurmukhi", "Han", "Hangul", "Hebrew", "Hiragana", "Kannada", "Katakana", "Khmer", "Lao", "Latin", "Malayalam", "Myanmar", "Oriya", "Sinhala", "Tamil", "Telugu", "Thaana", "Thai", "Tibetan", "Yi"];
const BETWEEN_LETTERS = /[\p{Script=Common}\p{Script=Inherited}]+/gu; // Summary: The pattern shall match blanks, signs, digits, emoji and marks.
const NO_LETTER = "\\p{Co}\\p{Cn}\\p{Cs}"; // Why: What has no script (private use, not assigned) is quick; the marks of the formulas are such letters.
const RARE_LETTERS = new RegExp(`[^${NO_LETTER}${ORDINARY_SCRIPTS.map((script) => `\\p{Script=${script}}`).join("")}]+`, "gu");
const BLOCK_BITS = 7; // Why: Two scripts never share a block of 128 letters.

/**
 * Summary: The function shall count the pieces of a text that are in one rare script each.
 * @purity pure
 */
export function rareRuns(text: string): number {
  /** @purity pure */
  const blocksOf = (letters: string) => Array.from(letters, (letter) => (letter.codePointAt(0) as number) >> BLOCK_BITS);
  /** @purity pure */
  const isNew = (block: number, index: number, blocks: number[]) => block !== blocks[index - 1];
  const pieces = text.replace(BETWEEN_LETTERS, "").match(RARE_LETTERS) ?? [];
  return pieces.reduce((sum, letters) => sum + blocksOf(letters).filter(isNew).length, 0);
}
