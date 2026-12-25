// Spec: 5.28.2 (2), INV-135 (2).
// Summary: The module shall count the letters of a text that a computer may have no font for.
// Why: Chromium looks through all fonts again, 1.3 to 5 ms, each time the script changes to one that no font has. Which fonts there are differs from computer to computer, so a list decides and not the computer: the same diagram is drawn or refused everywhere.
// Why: Letters of one script that follow each other are quick, but each letter counts: many scripts share a block of Unicode, so nothing simple tells where one ends and the next begins.

/** Why: At 300 characters for a millisecond (MOST_TEXT for 1.5 s), 5 ms count for this many. */
export const RARE_LETTER = 1500;

/**
 * Summary: The list shall hold the ranges of Unicode that people write with today in most countries, with signs and emoji.
 * Why: They are the first blocks of the scripts that Unicode recommends for names (UAX #31, table 5), with Canadian syllables and Yi. The blocks that such a script got later (U+11FC0 for Tamil) are not here, because many computers have no font for them.
 * Why: The ranges stand for, in turn: Latin to Arabic; Arabic and Thaana; the scripts of India to Ethiopic, with Thai, Lao, Tibetan, Myanmar, Georgian and Hangul; Canadian syllables; Khmer; small letters above a line, Latin, Greek and signs; Chinese, Japanese, Korean and Yi; Hangul; other forms of letters; the letters of mathematics; emoji; more ideographs; the parts of flags.
 */
const ORDINARY_RANGES = [
  "\\0-\\u06ff",
  "\\u0750-\\u07bf",
  "\\u0900-\\u139f",
  "\\u1400-\\u167f",
  "\\u1780-\\u17ff",
  "\\u1d00-\\u2bff",
  "\\u2e00-\\ua4cf",
  "\\uac00-\\ud7ff",
  "\\uf900-\\ufe1f\\ufe30-\\uffff",
  "\\u{1d400}-\\u{1d7ff}",
  "\\u{1f000}-\\u{1faff}",
  "\\u{20000}-\\u{3ffff}",
  "\\u{e0000}-\\u{e0fff}",
];
const NO_LETTER = "\\p{Co}\\p{Cn}\\p{Cs}"; // Why: What has no script (private use, not assigned) is quick; the marks of the formulas are such letters.
const RARE_LETTERS = new RegExp(`[^${NO_LETTER}${ORDINARY_RANGES.join("")}]`, "gu");

/** @purity pure */
export const rareLetters = (text: string) => text.match(RARE_LETTERS)?.length ?? 0;
