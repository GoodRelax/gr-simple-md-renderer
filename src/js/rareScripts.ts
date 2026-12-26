// Spec: 5.28.2 (2), INV-135 (2).
// Summary: The module shall count the parts of a text that a browser looks for in more than one font.
// Why: Chromium looks through all fonts again, 1.3 to 5 ms, each time the script changes to one that no font has. Which fonts there are differs from computer to computer, so a list decides and not the computer: the same diagram is drawn or refused everywhere.
// Why: Letters of one script that follow each other take as long as one letter, so a part of a text counts once.

/** Why: At 300 characters for a millisecond (MOST_TEXT for 1.5 s), 5 ms count for this many. */
export const RARE_PART = 1500;

/** Why: At the rate of RARE_PART, this covers the slowest letter of the ordinary ranges in three browsers. */
export const SLOW_PART = 100;

/**
 * Summary: The list shall hold the scripts that people write with today and that ORDINARY_RANGES leaves out.
 * Why: The letters of all other scripts count one by one: most of these scripts are old, and of one (Hanifi Rohingya) a computer has a font for some letters only, so that each letter is slow.
 */
const RARE_SCRIPTS = [
  "Adlam", "Balinese", "Bamum", "Batak", "Buginese", "Chakma", "Cham", "Cherokee", "Javanese", "Kayah_Li", "Lepcha", "Limbu", "Lisu", "Meetei_Mayek",
  "Miao", "Mro", "New_Tai_Lue", "Newa", "Nko", "Nyiakeng_Puachue_Hmong", "Ol_Chiki", "Osage", "Pahawh_Hmong", "Pau_Cin_Hau", "Rejang", "Samaritan",
  "Saurashtra", "Sora_Sompeng", "Sundanese", "Syloti_Nagri", "Syriac", "Tai_Le", "Tai_Tham", "Tai_Viet", "Tifinagh", "Toto", "Vai", "Wancho",
  "Warang_Citi", "Yezidi",
];

/** Why: Chromium looks for a font of these scripts more than once. */
const SLOWEST_SCRIPTS = ["Chakma", "Sora_Sompeng"];
const SLOWEST_COUNT = 3;

/**
 * Summary: The list shall hold the ranges of Unicode that people write with today in most countries, with signs and emoji.
 * Why: They are the first blocks of the scripts that Unicode recommends for names (UAX #31, table 5), with Canadian syllables and Yi. The blocks that such a script got later (U+11FC0 for Tamil) are not here, because many computers have no font for them, and three signs are not for the same reason.
 * Why: The ranges stand for, in turn: Latin to Arabic; Arabic and Thaana; the scripts of India to Ethiopic, with Thai, Lao, Tibetan, Myanmar, Georgian and Hangul; Canadian syllables; Khmer; small letters above a line, Latin, Greek and signs; Chinese, Japanese, Korean and Yi; Hangul; other forms of letters; the letters of mathematics; emoji; more ideographs; the parts of flags.
 */
const ORDINARY_RANGES = [
  "\\0-\\u06ff",
  "\\u0750-\\u07bf",
  "\\u0900-\\u139f",
  "\\u1400-\\u167f",
  "\\u1780-\\u17ff",
  "\\u1d00-\\u24fe\\u2500-\\u2bff",
  "\\u2e00-\\ua4cf",
  "\\uac00-\\ud7ff",
  "\\uf900-\\ufe1f\\ufe30-\\ufe46\\ufe49-\\uffff",
  "\\u{1d400}-\\u{1d7ff}",
  "\\u{1f000}-\\u{1faff}",
  "\\u{20000}-\\u{3ffff}",
  "\\u{e0000}-\\u{e0fff}",
];

/**
 * Summary: The list shall hold the scripts that follow the letters of a label as a part of their own.
 * Why: They take a font of their own, and their letters beside each other are quick.
 */
const PARTED_SCRIPTS = [
  "Armenian", "Bengali", "Canadian_Aboriginal", "Devanagari", "Ethiopic", "Georgian", "Gujarati", "Gurmukhi", "Kannada", "Khmer", "Lao", "Malayalam",
  "Myanmar", "Oriya", "Sinhala", "Tamil", "Telugu", "Thaana", "Tibetan", "Yi",
];

/**
 * Summary: The list shall hold the ordinary letters that are quick in three browsers wherever they stand.
 * Why: The ranges stand for, in turn: Latin to Arabic; Arabic; Thai; Hangul; Latin, Greek and signs; arrows and mathematics; technical signs; numbers in circles; lines, blocks and signs; Chinese, Japanese and Korean; Hangul; ideographs; the look of an emoji; Arabic; wide and narrow letters; flags; emoji (without one that few fonts have).
 */
const QUICK_RANGES = [
  "\\0-\\u06ff",
  "\\u0750-\\u077f",
  "\\u0e00-\\u0e7f",
  "\\u1100-\\u11ff",
  "\\u1e00-\\u2189",
  "\\u2190-\\u22ff",
  "\\u2300-\\u2328\\u2330-\\u23cf\\u23e9-\\u23f3\\u23f8-\\u23fa",
  "\\u2460-\\u24fe",
  "\\u2500-\\u2595\\u25a0-\\u2bff",
  "\\u3000-\\u312d\\u3130-\\u31b7\\u31c0-\\u327e\\u3280-\\u4dbf\\u4e00-\\u9fff",
  "\\uac00-\\ud7a3",
  "\\uf900-\\ufa6f",
  "\\ufe00-\\ufe0f",
  "\\ufe70-\\ufefc",
  "\\uff01-\\uffef",
  "\\u{1f1e6}-\\u{1f1ff}",
  "\\u{1f300}-\\u{1f64f}\\u{1f680}-\\u{1f6ff}\\u{1f7e0}-\\u{1f7eb}\\u{1f900}-\\u{1f93a}\\u{1f93c}-\\u{1faff}",
];
const NO_LETTER = "\\p{Co}\\p{Cn}\\p{Cs}"; // Why: What has no script (private use, not assigned) is quick; the marks of the formulas are such letters.
// Why: A blank between two words does not make the browser look again.
/** @purity pure */
const partsOf = (scripts: readonly string[], length: string) => scripts.map((script) => `(?: ?\\p{Script=${script}})${length}`).join("|");
/** @purity pure */
const othersThan = (ranges: readonly string[]) => `[^${NO_LETTER}${ranges.join("")}]`;
// Why: A part ends after 10 letters, so that a script of which a computer has only some letters cannot stop the page.
const PART_LENGTH = "{1,10}";
const RARE_PARTS = new RegExp(`${partsOf(RARE_SCRIPTS, PART_LENGTH)}|${othersThan(ORDINARY_RANGES)}`, "gu");
const SLOWEST_PARTS = new RegExp(partsOf(SLOWEST_SCRIPTS, PART_LENGTH), "gu");
const SLOW_PARTS = new RegExp(`${partsOf(PARTED_SCRIPTS, "+")}|${othersThan(QUICK_RANGES)}`, "gu");

/** @purity pure */
const countOf = (parts: RegExp, text: string) => text.match(parts)?.length ?? 0;

/**
 * Summary: The function shall return the number of parts of a text for which a browser may look through all fonts, with those of SLOWEST_SCRIPTS three times.
 * @purity pure
 */
export const rareParts = (text: string) => countOf(RARE_PARTS, text) + (SLOWEST_COUNT - 1) * countOf(SLOWEST_PARTS, text);

/**
 * Summary: The function shall return the number of parts of ordinary letters of a text that take a font of their own.
 * Why: The parts in rare scripts have a weight of their own, so a quick letter takes their place.
 * @purity pure
 */
export const slowParts = (text: string) => countOf(SLOW_PARTS, text.replace(RARE_PARTS, "a"));

/**
 * Summary: The function shall return how many characters the search for the fonts of a text counts for.
 * @purity pure
 */
export const fontSearchCost = (text: string) => rareParts(text) * RARE_PART + slowParts(text) * SLOW_PART;
