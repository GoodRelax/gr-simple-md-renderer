// Summary: The tool shall apply the renames of the glossary original (spec/data/glossary.json, terms[].renames) to the spec, the code and the tests at once.
// Summary: The tool shall only print what it would change unless --write is given.
// Why: A renamed term is left behind in some file when the names are replaced by hand.
//
//   node tools/rename.mjs                       dry run of every rename of the glossary
//   node tools/rename.mjs --from NAME           dry run of the renames of NAME (--from may be repeated)
//   node tools/rename.mjs --from NAME --write   write the changes
//   node tools/rename.mjs --path PATH           read only the file PATH or the files under it (may be repeated)
//
// The new name of a rename is its "xTo" key, or else the key of its term. A rename with "xIsDone": true is history: --write refuses it.

import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * @typedef {{from: string, to: string, isDone?: boolean}} Pair
 * @typedef {{key: string, renames?: {from: string, xTo?: string, xIsDone?: boolean}[]}} Term
 * @typedef {{line: number, from: string, to: string}} Change
 * @typedef {{line: number, name: string}} Manual
 * @typedef {{text: string, changes: Change[], manual: Manual[]}} Result
 */

export const SCAN_ROOTS = Object.freeze(["src", "tools", "e2e", "spec", "vite.config.js"]);
const EXTENSIONS = new Set([".ts", ".js", ".mjs", ".json", ".html", ".css", ".md"]);

// Why: These hold the history of the names (the old names must stay there), a copy of the upstream text, or the names this tool is tested with.
const EXCLUDED = Object.freeze([
  "spec/data/glossary.json",
  "spec/reports/",
  "spec/studies/",
  "spec/review_findings_ja.md",
  "spec/grsmd_gen2_spec_changelog_ja.md",
  "spec/gen2_prerelease_test_spec_changelog_ja.md",
  "spec/upstream_review_standards_ja.md",
  "src/__tests__/rename.test.ts",
  "tools/rename.mjs",
  // Why: These are generated or copied from the packages, so their names are not the project's to change.
  "src/js/fileTypes.ts",
  "src/js/uiTexts.ts",
  "tools/third-party-licenses/",
]);

const IDENTIFIER = "[A-Za-z_$][A-Za-z0-9_$]*";
const WHOLE_IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const PARTS = /[A-Z]+(?![a-z])|[A-Z]?[a-z]+|[0-9]+|_+|\$+/g;
const SEPARATOR = /^[_$]+$/;
// Why: A character of these classes beside the same class at the edge of a name means a longer word; \u30fc and \u3005 are the long-vowel and repetition marks, which have no script of their own.
const WORD_CLASSES = Object.freeze(["[A-Za-z0-9_]", "[\\p{sc=Han}\\p{sc=Katakana}\\u30fc\\u3005]"]);
// Why: A revision history line of the spec records the old names; the escapes are the Japanese word for "revision", so this file stays ASCII.
const HISTORY_LINE = /^\*\*\u6539\u8a02:\*\*/;
// Why: An apostrophe inside a word ("don't") opens no quotation; \u300c and \u300d are the Japanese corner brackets.
const ENCLOSED = /`[^`]*`|"[^"]*"|(?<![A-Za-z])'[^']*'(?![A-Za-z])|\u300c[^\u300d]*\u300d/g;

/**
 * Summary: The function shall return the pairs of the glossary's renames, of the names in only when it has any.
 * @param {{terms: Term[]}} glossary
 * @param {string[]} [only]
 * @returns {Pair[]}
 * @purity pure
 */
export function renamePairs(glossary, only = []) {
  /** @purity pure */
  const pairsOf = (/** @type {Term} */ term) =>
    (term.renames ?? []).map((entry) => ({ from: entry.from, to: entry.xTo ?? term.key, ...(entry.xIsDone ? { isDone: true } : {}) }));
  const all = glossary.terms.flatMap(pairsOf);
  return only.length === 0 ? all : all.filter((pair) => only.includes(pair.from));
}

/**
 * Summary: The function shall return the words of an identifier in lower case, without its separators.
 * @param {string} name
 * @returns {string[]}
 * @purity pure
 */
function wordsOf(name) {
  return (name.match(PARTS) ?? []).filter((part) => !SEPARATOR.test(part)).map((part) => part.toLowerCase());
}

/**
 * Summary: The function shall return the pairs that send one old name to two names, and the pairs whose new name is already the key of another term that keeps it.
 * @param {Pair[]} pairs
 * @param {{terms: Term[]}} glossary
 * @returns {string[]}
 * @purity pure
 */
export function dangersOf(pairs, glossary) {
  const problems = [];
  const toOf = new Map();
  const fromOf = new Map();
  for (const { from, to } of pairs) {
    // Why: Such a new name would break the code that holds the old one, and would grow on a second run.
    if (WHOLE_IDENTIFIER.test(from) && !WHOLE_IDENTIFIER.test(to)) problems.push(`"${from}" is an identifier and "${to}" is not one`);
    if (toOf.has(from) && toOf.get(from) !== to) problems.push(`"${from}" goes to two names: "${toOf.get(from)}" and "${to}"`);
    if (fromOf.has(to) && fromOf.get(to) !== from) problems.push(`"${to}" would name two terms: "${fromOf.get(to)}" and "${from}"`);
    toOf.set(from, to);
    fromOf.set(to, from);
  }
  for (const { from, to } of pairs) {
    const owner = glossary.terms.find((term) => term.key === to);
    const isOwnRename = owner?.renames?.some((entry) => entry.from === from);
    if (owner && !isOwnRename && !toOf.has(to)) problems.push(`"${to}" already names another term, so "${from}" cannot take it`);
  }
  return problems;
}

/**
 * Summary: The function shall return the new words in the letter case and with the separator of the parts they replace.
 * @param {string[]} replaced the parts of the old name, separators included
 * @param {string} to
 * @returns {string}
 * @purity pure
 */
function inCaseOf(replaced, to) {
  const words = wordsOf(to);
  const text = replaced.join("");
  const separator = text.includes("_") ? "_" : "";
  /** @purity pure */
  const capital = (/** @type {string} */ word) => word.charAt(0).toUpperCase() + word.slice(1);
  if (text === text.toUpperCase() && text !== text.toLowerCase()) return words.map((word) => word.toUpperCase()).join("_");
  const isCapitalized = /^[A-Z]/.test(text);
  if (separator && text === text.toLowerCase()) return words.join(separator);
  /** @purity pure */
  const cased = (/** @type {string} */ word, /** @type {number} */ i) => (i === 0 && !isCapitalized ? word : capital(word));
  return words.map(cased).join(separator);
}

/**
 * Summary: The function shall return true when the words from the index on stand inside an occurrence of a new name that is longer than the old one.
 * Why: A new name may hold the old one (idleTurnGranted holds idleTurn), and renaming inside it again would damage it on a second run.
 * @param {string[]} words the words of the identifier
 * @param {number} index where the old name was found
 * @param {string[]} from the words of the old name
 * @param {string[]} to the words of the new name
 * @returns {boolean}
 * @purity pure
 */
function isInNewName(words, index, from, to) {
  // Why: A new name of the same length that holds the old one is that name, which a cycle of renames must still replace.
  if (to.length <= from.length) return false;
  for (let start = Math.max(0, index + from.length - to.length); start <= index; start++) {
    if (words.slice(start, start + to.length).join(" ") === to.join(" ")) return true;
  }
  return false;
}

/**
 * Summary: The function shall return the identifier renamed: as a whole when it is an old name, unchanged when it is the key of another term, and else with each old name inside it replaced (taskCount becomes jobCount).
 * Why: All pairs are matched against the old identifier in one pass, so a cycle of renames does not chain.
 * @param {string} token
 * @param {Pair[]} pairs
 * @param {Set<string>} rows the words of each term key, joined by spaces
 * @returns {string}
 * @purity pure
 */
export function renameIdentifier(token, pairs, rows) {
  const exact = pairs.find((pair) => pair.from === token);
  if (exact) return exact.to;
  const olds = pairs
    .filter((pair) => WHOLE_IDENTIFIER.test(pair.from))
    .map((pair) => ({ words: wordsOf(pair.from), to: pair.to }))
    .filter((old) => old.words.length > 0)
    .sort((a, b) => b.words.length - a.words.length);
  const words = wordsOf(token);
  const joined = words.join(" ");
  if (rows.has(joined) && !olds.some((old) => old.words.join(" ") === joined)) return token;
  const news = olds.map((old) => wordsOf(old.to));
  const parts = token.match(PARTS) ?? [];
  let out = "";
  let i = 0;
  let index = 0;
  while (i < parts.length) {
    if (SEPARATOR.test(parts[i])) {
      out += parts[i++];
      continue;
    }
    const old = olds.find(
      (each) => words.slice(index, index + each.words.length).join(" ") === each.words.join(" ") && !news.some((to) => isInNewName(words, index, each.words, to)),
    );
    if (!old) {
      out += parts[i++];
      index++;
      continue;
    }
    let end = i;
    for (let left = old.words.length; left > 0; end++) if (!SEPARATOR.test(parts[end])) left--;
    out += inCaseOf(parts.slice(i, end), old.to);
    i = end;
    index += old.words.length;
  }
  return out;
}

/**
 * Summary: The function shall return the pattern of one name that is not an identifier, which matches it only where it is not a part of a longer word.
 * @param {string} name
 * @param {boolean} isEndChecked
 * @returns {string}
 * @purity pure
 */
function patternOf(name, isEndChecked) {
  /** @purity pure */
  const classOf = (/** @type {string} */ char) => WORD_CLASSES.find((each) => new RegExp(each, "u").test(char));
  const first = classOf(name[0]);
  const last = classOf(name[name.length - 1]);
  const before = first ? `(?<!${first})` : "";
  const after = last && isEndChecked ? `(?!${last})` : "";
  return `${before}${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}${after}`;
}

/**
 * Summary: The function shall return one pattern that matches, in one pass over a text, the old names that are not identifiers, the new names that hold one of them, and the identifiers.
 * Why: Pairs applied one after another would chain (a swap), and a new name that holds the old one would grow on a second run.
 * @param {Pair[]} pairs
 * @returns {RegExp}
 * @purity pure
 */
function scannerOf(pairs) {
  const literal = pairs.filter((pair) => !WHOLE_IDENTIFIER.test(pair.from));
  const kept = pairs.filter((pair) => literal.some((each) => pair.to.includes(each.from)) && !literal.some((each) => each.from === pair.to));
  const names = [...literal.map((pair) => ({ name: pair.from, isEndChecked: true })), ...kept.map((pair) => ({ name: pair.to, isEndChecked: false }))];
  names.sort((a, b) => b.name.length - a.name.length);
  return new RegExp([...names.map((each) => patternOf(each.name, each.isEndChecked)), IDENTIFIER].join("|"), "gu");
}

/**
 * Summary: The function shall return the new text of one match of the scanner.
 * @param {string} token
 * @param {Pair[]} pairs
 * @param {Set<string>} rows
 * @returns {string}
 * @purity pure
 */
function replacementOf(token, pairs, rows) {
  const literal = pairs.find((pair) => pair.from === token);
  if (literal) return literal.to;
  return WHOLE_IDENTIFIER.test(token) ? renameIdentifier(token, pairs, rows) : token;
}

/**
 * Summary: The function shall return a piece of text with its names renamed, add each change to changes, and add to manual each old name that is not an identifier when the piece is code.
 * @param {string} piece
 * @param {{line: number, pairs: Pair[], rows: Set<string>, isCode: boolean, changes: Change[], manual: Manual[]}} options
 * @returns {string}
 * @purity non-pure
 */
function renamePiece(piece, { line, pairs, rows, isCode, changes, manual }) {
  /** @purity non-pure */
  const replace = (/** @type {string} */ token) => {
    const next = replacementOf(token, pairs, rows);
    if (next === token) return token;
    if (isCode && !WHOLE_IDENTIFIER.test(token)) {
      manual.push({ line, name: token });
      return token;
    }
    changes.push({ line, from: token, to: next });
    return next;
  };
  return piece.replace(scannerOf(pairs), replace);
}

/**
 * Summary: The function shall return the old names that stand bare in a text: each must be read and mended by a person.
 * @param {string} text
 * @param {number} line
 * @param {Pair[]} pairs
 * @param {Set<string>} rows
 * @returns {Manual[]}
 * @purity pure
 */
function namesLeft(text, line, pairs, rows) {
  const found = (text.match(scannerOf(pairs)) ?? []).filter((token) => replacementOf(token, pairs, rows) !== token);
  return found.map((name) => ({ line, name }));
}

/**
 * Summary: The function shall return the places where an old name that is not an identifier stands inside a longer word, so no match of the scanner holds it.
 * Why: Such a place is not replaced, and a missed rename must not stay unseen.
 * @param {string} text
 * @param {number} line
 * @param {Pair[]} pairs
 * @returns {Manual[]}
 * @purity pure
 */
function namesInside(text, line, pairs) {
  const spans = [...text.matchAll(scannerOf(pairs))].map((match) => ({ start: match.index, end: match.index + match[0].length }));
  /** @type {Manual[]} */
  const found = [];
  for (const { from } of pairs.filter((pair) => !WHOLE_IDENTIFIER.test(pair.from))) {
    for (let at = text.indexOf(from); at >= 0; at = text.indexOf(from, at + from.length)) {
      if (!spans.some((span) => span.start <= at && at + from.length <= span.end)) found.push({ line, name: from });
    }
  }
  return found;
}

/**
 * Summary: The function shall rename one file's text: in code every identifier, and in a Markdown text only the enclosed names, the table cells that are a name, and the fenced code, listing the other names for a person.
 * Why: A name that stands bare in a sentence may be an ordinary word, and a revision history line keeps the old names.
 * @param {string} text
 * @param {{isMarkdown: boolean, pairs: Pair[], rows: Set<string>}} options
 * @returns {Result}
 * @purity pure
 */
export function renameText(text, { isMarkdown, pairs, rows }) {
  /** @type {Change[]} */
  const changes = [];
  /** @type {Manual[]} */
  const manual = [];
  let isFenced = false;
  /** @purity non-pure */
  const renameLine = (/** @type {string} */ source, /** @type {number} */ index) => {
    const line = index + 1;
    const found = { line, pairs, rows, changes, manual };
    if (isMarkdown && /^\s*```/.test(source)) {
      isFenced = !isFenced;
      return source;
    }
    if (isMarkdown && !isFenced && HISTORY_LINE.test(source)) return source;
    manual.push(...namesInside(source, line, pairs));
    if (!isMarkdown || isFenced) return renamePiece(source, { ...found, isCode: true });
    // Why: A renamed cell is set aside until the rest of the line is read, so it is not renamed or listed a second time.
    /** @type {string[]} */
    const cells = [];
    let next = source;
    if (next.startsWith("|")) {
      /** @purity non-pure */
      const renameCell = (/** @type {string} */ cell) => {
        const pair = pairs.find((each) => each.from === cell.trim());
        if (!pair) return cell;
        changes.push({ line, from: pair.from, to: pair.to });
        cells.push(cell.replace(pair.from, () => pair.to));
        return "\u0000";
      };
      next = next.split("|").map(renameCell).join("|");
    }
    /** @purity non-pure */
    const renameEnclosed = (/** @type {string} */ span) => renamePiece(span, { ...found, isCode: false });
    next = next.replace(ENCLOSED, renameEnclosed);
    manual.push(...namesLeft(next.replace(ENCLOSED, " "), line, pairs, rows));
    let restored = 0;
    return next.replace(/\u0000/g, /** @purity non-pure */ () => cells[restored++]);
  };
  return { text: text.split("\n").map(renameLine).join("\n"), changes, manual };
}

/**
 * Summary: The function shall return the files under one scan root, as paths from the repository root with "/".
 * @param {string} root
 * @param {string} path
 * @returns {string[]}
 * @purity semi-pure-mutable
 */
function filesUnder(root, path) {
  const full = join(root, path);
  const stats = statSync(full, { throwIfNoEntry: false });
  if (!stats) return [];
  if (stats.isDirectory()) return readdirSync(full).flatMap((name) => filesUnder(root, `${path}/${name}`));
  const isExcluded = EXCLUDED.some((each) => (each.endsWith("/") ? path.startsWith(each) : path === each));
  return !isExcluded && EXTENSIONS.has(extname(path)) ? [path] : [];
}

/**
 * Summary: The function shall run the tool in one repository and return the exit code and the lines to print.
 * Why: --write needs --from, because the glossary keeps every past rename, and an old name may be in use again for something else.
 * @param {string} root
 * @param {string[]} argv
 * @returns {{code: number, lines: string[]}}
 * @purity non-pure
 */
export function run(root, argv) {
  /** @type {string[]} */
  const only = [];
  /** @type {string[]} */
  const paths = [];
  let isWrite = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--write") isWrite = true;
    else if (argv[i] === "--from" && argv[i + 1] !== undefined) only.push(argv[++i]);
    else if (argv[i] === "--path" && argv[i + 1] !== undefined) paths.push(argv[++i].replace(/\\/g, "/").replace(/\/$/, ""));
    else return { code: 1, lines: [`rename: unknown argument "${argv[i]}"`] };
  }
  if (isWrite && only.length === 0) return { code: 1, lines: ["rename: --write needs --from NAME"] };
  const glossary = JSON.parse(readFileSync(join(root, "spec/data/glossary.json"), "utf8"));
  const pairs = renamePairs(glossary, only);
  const unknown = only.filter((name) => !pairs.some((pair) => pair.from === name));
  if (unknown.length > 0) return { code: 1, lines: unknown.map((name) => `rename: the glossary has no rename from "${name}"`) };
  const done = isWrite ? pairs.filter((pair) => pair.isDone) : [];
  if (done.length > 0) return { code: 1, lines: done.map((pair) => `rename: "${pair.from}" -> "${pair.to}" is done (xIsDone), so --write refuses it`) };
  const dangers = dangersOf(pairs, glossary);
  if (dangers.length > 0) return { code: 1, lines: dangers.map((danger) => `rename: ${danger}`) };
  const rows = new Set(glossary.terms.map((/** @type {Term} */ term) => wordsOf(term.key).join(" ")));

  const all = SCAN_ROOTS.flatMap((each) => filesUnder(root, each));
  /** @purity pure */
  const isUnder = (/** @type {string} */ file, /** @type {string} */ path) => file === path || file.startsWith(`${path}/`);
  const empty = paths.filter((path) => !all.some((file) => isUnder(file, path)));
  if (empty.length > 0) return { code: 1, lines: empty.map((path) => `rename: no file of the scan is at "${path}"`) };
  const files = paths.length === 0 ? all : all.filter((file) => paths.some((path) => isUnder(file, path)));

  const lines = pairs.map((pair) => `rename "${pair.from}" -> "${pair.to}"${pair.isDone ? " (done)" : ""}`);
  let changed = 0;
  let left = 0;
  for (const path of files) {
    const before = readFileSync(join(root, path), "utf8");
    const result = renameText(before, { isMarkdown: path.endsWith(".md"), pairs, rows });
    for (const change of result.changes) lines.push(`${path}:${change.line}: ${change.from} -> ${change.to}`);
    for (const each of result.manual) lines.push(`${path}:${each.line}: by hand: ${each.name}`);
    changed += result.changes.length;
    left += result.manual.length;
    if (isWrite && result.text !== before) writeFileSync(join(root, path), result.text);
  }
  lines.push(`${isWrite ? "changed" : "would change (dry run)"}: ${changed}, left for a person: ${left}`);
  return { code: 0, lines };
}

/** @purity non-pure */
function main() {
  const { code, lines } = run(resolve(dirname(fileURLToPath(import.meta.url)), ".."), process.argv.slice(2));
  (code === 0 ? process.stdout : process.stderr).write(`${lines.join("\n")}\n`);
  return code;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(main());
