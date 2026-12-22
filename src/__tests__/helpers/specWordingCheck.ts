// Spec: 5.16.4, AT-SNT-01, AT-SNT-02, AT-SNT-03, AT-SNT-04, AT-SNT-05.
// Why: Other teams copy this core, so it imports nothing; the files stay ASCII, so the Japanese words are escapes.

// Section: items and rule IDs

/** Spec: 5.16.4. */
export const WORDING_ITEMS: { key: string; rule: string }[] = [
  { key: "nado", rule: "R1 Sentence rules (all chapters of the spec)" },
  { key: "tou", rule: "R1 Sentence rules (all chapters of the spec)" },
  { key: "demonstrative-en", rule: "R1 Sentence rules (all chapters of the spec)" },
  { key: "shite-wa-naranai", rule: "R1 Requirements notation (EARS)" },
];

// Why: U+306A U+3069 is the Japanese for "and so on", in escapes because this file stays ASCII.
const NADO = /\u306a\u3069/g;
// Why: The kanji tou (U+7B49) means "and so on" alone, and other words in compounds such as the ones for "equal", "even", "monospace" and "grade".
const TOU = /(?<![\u540c\u5e73\u5747\u5bfe\u4e0a\u9ad8\u521d\u52a3\u512a\u76f8\u4e0d\u4e00\u4e8c\u4e09])\u7b49(?![\u5e45\u3057\u4fa1\u53f7\u9593\u5206\u500d\u7d1a\u5f0f\u8eab\u5727\u901f\u89d2\u6bd4\u5dee\u8fba\u8cea])/g;
// Why: The endings te-wa-naranai and de-wa-naranai (U+3066 or U+3067, then U+306F U+306A U+3089 U+306A U+3044) say "shall not" in the form that the requirement level table replaces.
const SHITE_WA_NARANAI = /[\u3066\u3067]\u306f\u306a\u3089\u306a\u3044/g;
// Why: The upstream sentence rule lists these English words; "that" and "those" also work as relative pronouns and conjunctions, so the reviewer judges them.
const DEMONSTRATIVE_EN = /(?<![\w.@#/-])(?:it|its|this|these|they|them|their|itself)(?![\w/-]|\.\w)/gi;

const COUNTED: [item: string, pattern: RegExp][] = [
  ["nado", NADO],
  ["tou", TOU],
  ["demonstrative-en", DEMONSTRATIVE_EN],
  ["shite-wa-naranai", SHITE_WA_NARANAI],
];

const FENCE = /^\s*(`{3,}|~{3,})\s*([\w-]*)/;
// Why: Gherkin steps follow the sentence rule, so the lint reads a gherkin fence as text.
const TEXT_FENCES = new Set(["gherkin", "feature"]);
const GLOSSARY_HEADER = /^\|\s*(?:Term|\u7528\u8a9e)\s*\|/;

// Section: masking

/**
 * Summary: The function shall blank the lines of each closed fenced code block except gherkin blocks, and keep the lines of a fence that never closes.
 * @param text - one spec file
 * @returns a text of the same length and the same line breaks
 */
export function blankFences(text: string): string {
  const lines = text.split("\n");
  const blank = new Array(lines.length).fill(false);
  let fence: { mark: string; text: boolean; start: number } | null = null;
  lines.forEach((line, index) => {
    const open = FENCE.exec(line);
    if (fence === null) {
      if (open) fence = { mark: open[1], text: TEXT_FENCES.has(open[2].toLowerCase()), start: index };
      return;
    }
    if (open && open[1][0] === fence.mark[0] && open[1].length >= fence.mark.length && open[2] === "") {
      for (let i = fence.start; i <= index; i++) blank[i] = !fence.text || i === fence.start || i === index;
      fence = null;
    }
  });
  return lines.map((line, index) => (blank[index] ? " ".repeat(line.length) : line)).join("\n");
}

/**
 * Summary: The function shall blank every character of each match except newlines, so offsets and line numbers stay true.
 * @param pattern - a global pattern
 */
function blankMatches(text: string, pattern: RegExp): string {
  return text.replace(pattern, (match) => match.replace(/[^\n]/g, " "));
}

/**
 * Summary: The function shall return the text of one spec with the fenced code blocks (all but gherkin), the code spans, the link targets and the quotes blanked.
 * @param text - one spec file
 * @returns a text of the same length and the same line breaks
 */
export function maskSpecText(text: string): string {
  let out = blankFences(text);
  out = blankMatches(out, /(`+)[^`\n]*?\1/g);
  out = blankMatches(out, /\]\([^)\n]*\)/g);
  // Why: The spec quotes the words of people and the strings that the product shows in these brackets, and the upstream rule puts both outside the sentence rule.
  out = blankMatches(out, /\u300c[^\u300c\u300d\n]*\u300d/g);
  out = blankMatches(out, /\u300e[^\u300e\u300f\n]*\u300f/g);
  out = blankMatches(out, /"[^"\n]*"/g);
  out = blankMatches(out, /\u201c[^\u201c\u201d\n]*\u201d/g);
  return out;
}

/**
 * Summary: The function shall return the terms in the first column of the glossary tables (header Term or the Japanese word for term) outside the fenced code blocks.
 * @param text - one spec file
 */
export function glossaryTerms(text: string): string[] {
  const terms = [];
  let inGlossary = false;
  for (const line of blankFences(text).split("\n")) {
    if (GLOSSARY_HEADER.test(line)) {
      inGlossary = true;
      continue;
    }
    if (!line.trimStart().startsWith("|")) {
      inGlossary = false;
      continue;
    }
    if (!inGlossary || /^\|\s*:?-{3,}/.test(line)) continue;
    const term = line.split(/(?<!\\)\|/)[1].replace(/[*`]/g, "").replace(/\\\|/g, "|").trim();
    if (term !== "") terms.push(term);
  }
  return terms;
}

/** Summary: The function shall blank every place of each glossary term of 3 or more characters that holds a counted word, as a whole word when the term starts and ends with an ASCII letter or digit. */
export function maskTerms(text: string, terms: string[]): string {
  let out = text;
  for (const term of terms) {
    if ([...term].length < 3 || !COUNTED.some(([, pattern]) => new RegExp(pattern.source, pattern.flags).test(term))) continue;
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const left = /^\w/.test(term) ? "(?<!\\w)" : "";
    const right = /\w$/.test(term) ? "(?!\\w)" : "";
    out = blankMatches(out, new RegExp(`${left}${escaped}${right}`, "g"));
  }
  return out;
}

// Section: counting

/**
 * Summary: The function shall return one finding per counted word of one spec, with the line it is on.
 * @param text - one spec file
 */
export function judgeSpecText(text: string): { line: number; item: string; word: string }[] {
  const masked = maskTerms(maskSpecText(text), glossaryTerms(text));
  const starts = [0];
  for (let i = 0; i < masked.length; i++) if (masked[i] === "\n") starts.push(i + 1);
  const lineOf = (offset: number) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (starts[mid] <= offset) low = mid;
      else high = mid - 1;
    }
    return low + 1;
  };
  const out = [];
  for (const [item, pattern] of COUNTED) {
    for (const match of masked.matchAll(pattern)) out.push({ line: lineOf(match.index), item, word: match[0] });
  }
  return out.sort((a, b) => a.line - b.line);
}
