// Spec: AT-MRO-12.
// Summary: The tool shall write the glossary (1.11) and the ID registry (A.4) of the launcher spec from spec/data/launcher-glossary.json and spec/data/launcher-id-registry.json.
// Why: The launcher spec shares terms and ID prefixes with the main spec, so a shared row names the row of the main original (xMainTerm, xMainPrefix) and nothing is written twice.
//
//   node tools/launcherTables.mjs            write the tables into the launcher spec
//   node tools/launcherTables.mjs --check    exit 1 when an original breaks a rule or the launcher spec differs

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { arrayOf, cellTextProblems, duplicates, glossaryProblems, isObject, keyProblems, SOURCES, textProblems, withSectionTables } from "./specTables.mjs";
import { readMarks } from "./textMarks.mjs";

/**
 * Summary: The types shall hold the rows of the launcher originals, as the tables read them once the checks pass.
 * @typedef {{en: string}} EnglishText
 * @typedef {{key: string, id?: string, label: EnglishText, definition: EnglishText, avoid?: string[], renames?: {from: string, version: string}[], checkedBasis?: string, provisional?: string}} Term
 * @typedef {{xMainTerm: string}} MainTerm
 * @typedef {{prefix: string, standsFor: string, meaning: EnglishText, section: string}} Prefix
 * @typedef {{xMainPrefix: string, section: string, xNote?: EnglishText}} MainPrefix
 * @typedef {{tag: string, standsFor?: string, meaning: EnglishText, source: string}} Tag
 * @typedef {{glossary: {terms: (Term|MainTerm)[]}, ids: {prefixes: (Prefix|MainPrefix)[], xRecordTags: Tag[]}, mainGlossary: {terms: Term[]}, mainIds: {prefixes: Prefix[], xRecordTags: Tag[]}}} LauncherOriginals
 */

export const LAUNCHER_SOURCES = Object.freeze({
  glossary: "spec/data/launcher-glossary.json",
  ids: "spec/data/launcher-id-registry.json",
});
export const LAUNCHER_SPEC = "spec/grsmd_launcher_spec_en.md";
const GLOSSARY_HEADING = /^### 1\.11 /;
const IDS_HEADING = /^### A\.4 /;
const NONE = "\u2014";
const PREFIX = /^[A-Z]+(?:-[A-Z]+)*$/;

/**
 * Summary: The function shall return the row of the main registry, a prefix or a record tag, or null.
 * @param {LauncherOriginals} originals
 * @param {string} prefix
 * @returns {{standsFor?: string, meaning: EnglishText}|null}
 * @purity pure
 */
function mainRowOf({ mainIds }, prefix) {
  return mainIds.prefixes.find((row) => row.prefix === prefix) ?? mainIds.xRecordTags.find((row) => row.tag === prefix) ?? null;
}

/**
 * Summary: The function shall return the problems of the launcher's ID registry: a bad row, a row that names no row of the main registry, and a prefix twice.
 * @param {LauncherOriginals} originals
 * @returns {string[]}
 * @purity pure
 */
function idProblems(originals) {
  const { ids } = originals;
  const lists = ["prefixes", "xRecordTags"].map((key) => arrayOf(ids, key, "registry"));
  /** @purity pure */
  const rowProblems = (/** @type {unknown} */ row, /** @type {string} */ at) => {
    const isMain = isObject(row) && "xMainPrefix" in row;
    const isTag = isObject(row) && "tag" in row;
    const required = isTag ? ["tag", "meaning", "source"] : ["prefix", "standsFor", "meaning", "section"];
    const problems = keyProblems(row, isMain ? ["section"] : required, isTag ? ["standsFor"] : [], at);
    if (problems.length > 0 || !isObject(row)) return problems;
    if (isMain && !mainRowOf(originals, String(row.xMainPrefix))) problems.push(`${at}: ${SOURCES.ids} has no ${row.xMainPrefix}`);
    if (!isMain && !isTag && !PREFIX.test(String(row.prefix))) problems.push(`${at}: bad prefix ${JSON.stringify(row.prefix)}`);
    for (const key of ["tag", "standsFor", "section", "source"]) if (key in row) problems.push(...cellTextProblems(row[key], `${at}.${key}`));
    for (const key of ["meaning", "xNote"]) if (key in row) problems.push(...textProblems(row[key], `${at}.${key}`, ["en"]));
    return problems;
  };
  const rows = lists.flatMap(({ list }) => list);
  /** @purity pure */
  const nameOf = (/** @type {unknown} */ row) => (isObject(row) ? (row.xMainPrefix ?? row.prefix ?? row.tag) : row);
  return [...lists.flatMap(({ problems }) => problems), ...rows.flatMap((row, i) => rowProblems(row, `row ${i + 1}`)), ...duplicates(rows.map(nameOf)).map((name) => `${name} is there twice`)];
}

/**
 * Summary: The function shall return the problems of the launcher's glossary: a bad row, a row that names no term of the main glossary, and a key or a wording ID that a term of either glossary has already.
 * @param {LauncherOriginals} originals
 * @returns {string[]}
 * @purity pure
 */
function termProblems({ glossary, mainGlossary }) {
  const top = keyProblems(glossary, ["terms"], [], "glossary");
  if (top.length > 0) return top;
  if (!Array.isArray(glossary.terms)) return ["terms is not an array"];
  const main = /** @type {MainTerm[]} */ (glossary.terms.filter((term) => isObject(term) && "xMainTerm" in term));
  const own = /** @type {Term[]} */ (glossary.terms.filter((term) => !(isObject(term) && "xMainTerm" in term)));
  const all = [...mainGlossary.terms, ...own];
  return [
    ...glossaryProblems({ terms: own }),
    ...main.flatMap((term) => keyProblems(term, [], [], term.xMainTerm)),
    ...main.filter((term) => !mainGlossary.terms.some((each) => each.id === term.xMainTerm)).map((term) => `${SOURCES.glossary} has no ${term.xMainTerm}`),
    ...own.filter((term) => !/^TRM-[1-9]\d*$/.test(term?.id ?? "")).map((term) => `${term?.key} has no id TRM-n`),
    ...duplicates(all.flatMap((term) => term?.id ?? [])).map((id) => `duplicate id ${id}`),
    ...duplicates(all.map((term) => term?.key)).map((key) => `duplicate key ${key} (name a main term by xMainTerm)`),
  ];
}

/**
 * Summary: The function shall return every problem of the launcher originals, each with its file.
 * @param {LauncherOriginals} originals
 * @returns {string[]}
 * @purity pure
 */
export function launcherProblems(originals) {
  return [...termProblems(originals).map((problem) => `${LAUNCHER_SOURCES.glossary}: ${problem}`), ...idProblems(originals).map((problem) => `${LAUNCHER_SOURCES.ids}: ${problem}`)];
}

/**
 * Summary: The function shall return the glossary table of the launcher spec (ANMS form), where a term that waits for a ruling shows its open item as the ruling record.
 * @param {LauncherOriginals} originals
 * @returns {string[]}
 * @purity pure
 */
export function launcherGlossaryTable({ glossary, mainGlossary }) {
  /** @purity pure */
  const rowOf = (/** @type {Term|MainTerm} */ each) => {
    const term = "xMainTerm" in each ? /** @type {Term} */ (mainGlossary.terms.find((main) => main.id === each.xMainTerm)) : each;
    const renames = (term.renames ?? []).map(({ from, version }) => `${from} (${version})`).join(", ");
    const record = term.checkedBasis ?? (term.provisional ? `(provisional: ${term.provisional})` : NONE);
    return `| ${[term.key, term.label.en, readMarks(term.definition.en), term.avoid?.join(", ") || NONE, renames || NONE, record].join(" | ")} |`;
  };
  return ["| Key | Term (label) | Definition | Rephrasings to Avoid | Rename History | Ruling Record |", "| --- | --- | --- | --- | --- | --- |", ...glossary.terms.map(rowOf)];
}

/**
 * Summary: The function shall return the ID registry table of the launcher spec: the prefixes, then the record tags.
 * @param {LauncherOriginals} originals
 * @returns {string[]}
 * @purity pure
 */
export function launcherIdTable(originals) {
  /** @purity pure */
  const prefixRow = (/** @type {Prefix|MainPrefix} */ row) => {
    if (!("xMainPrefix" in row)) return `| ${row.prefix} | ${row.standsFor} | ${row.meaning.en} | ${row.section} |`;
    const main = /** @type {NonNullable<ReturnType<typeof mainRowOf>>} */ (mainRowOf(originals, row.xMainPrefix));
    return `| ${row.xMainPrefix} | ${main.standsFor ?? NONE} | ${main.meaning.en}${row.xNote ? `. ${row.xNote.en}` : ""} | ${row.section} |`;
  };
  return [
    "| prefix | standsFor | meaning | section |",
    "| --- | --- | --- | --- |",
    ...originals.ids.prefixes.map(prefixRow),
    ...originals.ids.xRecordTags.map((row) => `| ${row.tag} | ${row.standsFor ?? NONE} | ${row.meaning.en} | ${row.source} |`),
  ];
}

/**
 * Summary: The function shall return the launcher spec with both tables made from the originals.
 * @param {string} specText
 * @param {LauncherOriginals} originals
 * @returns {string}
 * @purity pure
 */
export function launcherSpecOf(specText, originals) {
  const eol = specText.includes("\r\n") ? "\r\n" : "\n";
  const lines = withSectionTables(specText.split(eol), GLOSSARY_HEADING, launcherGlossaryTable(originals), LAUNCHER_SPEC);
  return withSectionTables(lines, IDS_HEADING, launcherIdTable(originals), LAUNCHER_SPEC).join(eol);
}

/**
 * Summary: The function shall return the launcher originals and the main ones they name.
 * @param {string} root
 * @returns {LauncherOriginals}
 * @purity non-pure
 */
export function readLauncherOriginals(root) {
  /** @purity non-pure */
  const read = (/** @type {string} */ path) => {
    return JSON.parse(readFileSync(resolve(root, path), "utf8"));
  };
  return { glossary: read(LAUNCHER_SOURCES.glossary), ids: read(LAUNCHER_SOURCES.ids), mainGlossary: read(SOURCES.glossary), mainIds: read(SOURCES.ids) };
}

/**
 * Summary: The function shall run the command line and return the exit code and the lines to print.
 * @param {string} root
 * @param {string[]} args
 * @returns {{code: number, lines: string[]}}
 * @purity non-pure
 */
export function run(root, args) {
  if (args.length > 1 || (args.length === 1 && args[0] !== "--check")) return { code: 2, lines: ["usage: node tools/launcherTables.mjs [--check]"] };
  try {
    const originals = readLauncherOriginals(root);
    const problems = launcherProblems(originals);
    if (problems.length > 0) return { code: 1, lines: problems };
    const actual = readFileSync(resolve(root, LAUNCHER_SPEC), "utf8");
    const expected = launcherSpecOf(actual, originals);
    if (actual === expected) return { code: 0, lines: [] };
    if (args.length === 1) return { code: 1, lines: [`${LAUNCHER_SPEC}: differs from the originals in spec/data (run node tools/launcherTables.mjs)`] };
    writeFileSync(resolve(root, LAUNCHER_SPEC), expected);
    return { code: 0, lines: [`written: ${LAUNCHER_SPEC}`] };
  } catch (error) {
    return { code: 1, lines: [/** @type {Error} */ (error).message] };
  }
}

/** @purity non-pure */
function main() {
  const { code, lines } = run(resolve(dirname(fileURLToPath(import.meta.url)), ".."), process.argv.slice(2));
  for (const line of lines) (code === 0 ? console.log : console.error)(line);
  process.exitCode = code;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
