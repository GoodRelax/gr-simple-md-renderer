// Spec: 5.28.2 (2), INV-135 (2).
// Summary: The module shall count the parts of a text that a computer may have no font for.
// Why: Chromium looks through all fonts again, 1.3 to 5 ms, each time the script changes to one that no font has. Which fonts there are differs from computer to computer, so a list decides and not the computer: the same diagram is drawn or refused everywhere.
// Why: Letters of one script that follow each other take as long as one letter, so a part of a text counts once.

/** Why: At 300 characters for a millisecond (MOST_TEXT for 1.5 s), 5 ms count for this many. */
export const RARE_PART = 1500;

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
// Why: A blank between two words does not make the browser look again. A part ends after 10 letters, so that a script of which a computer has only some letters cannot stop the page.
const PARTS_OF_ONE_SCRIPT = RARE_SCRIPTS.map((script) => `(?: ?\\p{Script=${script}}){1,10}`);
const RARE_PARTS = new RegExp(`${PARTS_OF_ONE_SCRIPT.join("|")}|[^${NO_LETTER}${ORDINARY_RANGES.join("")}]`, "gu");

/**
 * Summary: The function shall return the number of parts of a text for which a browser may look through all fonts.
 * @purity pure
 */
export const rareParts = (text: string) => text.match(RARE_PARTS)?.length ?? 0;
