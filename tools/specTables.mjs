// Spec: 11-b, AT-MRO-01, AT-MRO-02, AT-MRO-05, AT-MRO-06, AT-MRO-08.
// Why: The upstream review standard (NDD machine-readable sources, appendix A.6) makes the JSON files the originals and the spec tables their output; this tool checks the originals and makes the tables, with no dependencies and no network.
//
//   node tools/specTables.mjs --check                 exit 1 when an original breaks a rule
//   node tools/specTables.mjs glossary                print the glossary table
//   node tools/specTables.mjs ids                     print the ID registry table
//   node tools/specTables.mjs states [name]           print the state transition tables (or one) and the legend
//
// A rule of this project, outside A.6: the target "final" is the end of a state machine (the diagram's [*] as a target), as "initial" is its start.

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readMarks } from "./textMarks.mjs";

/**
 * Summary: The types shall hold the rows of the originals, as the tables read them once the checks pass, where the x keys are the project keys.
 * @typedef {Record<string, string>} TextByLanguage
 * @typedef {{key: string, label: TextByLanguage, definition: TextByLanguage, xSpecTerm?: string}} GlossaryTerm
 * @typedef {{terms: GlossaryTerm[]}} Glossary
 * @typedef {{prefix: string, standsFor: string, meaning: TextByLanguage, section: string}} IdPrefix
 * @typedef {{prefixes: IdPrefix[], xRecordTags: {tag: string, meaning: TextByLanguage, source: string, standsFor?: string}[], xNotIds: string[]}} IdRegistry
 * @typedef {{source: string, trigger: string, guard?: string, xNote?: TextByLanguage, xGuardNote?: TextByLanguage}} MachineRow
 * @typedef {MachineRow & {target: string, effect?: string[], handling?: undefined}} MachineTransition
 * @typedef {MachineRow & {handling: string, target?: undefined, effect?: undefined}} UnhandledEntry
 * @typedef {MachineTransition|UnhandledEntry} Alternative
 * @typedef {{name: string, states: string[], transitions: MachineTransition[], unhandled?: UnhandledEntry[], finalStates?: string[], xTriggers?: {trigger: string, note?: TextByLanguage}[], xSection?: string}} StateMachine
 * @typedef {{stateMachines: StateMachine[]}} StateMachines
 * @typedef {{glossary: Glossary, ids: IdRegistry, states: StateMachines}} Originals
 */

export const SOURCES = Object.freeze({
  glossary: "spec/data/glossary.json",
  ids: "spec/data/id-registry.json",
  states: "spec/data/state-machines.json",
});

// Why: The spec is Japanese and this file stays ASCII, so the table words are escapes.
const JA = Object.freeze({
  stateHead: "\u51fa\u6765\u4e8b \\ \u4eca\u306e\u72b6\u614b",
  arrow: "\u2192",
  separator: "\u30fb",
  and: " \u304b\u3064 ",
  end: "(\u7d42\u4e86)",
  glossaryHead: "| \u7528\u8a9e | \u5b9a\u7fa9 |",
  idHead: "| \u982d\u6587\u5b57 | \u8868\u3059\u82f1\u8a9e | \u610f\u5473 | \u4f7f\u3046\u7bc0 |",
});

// Summary: The legend of a table made from JSON shall explain ignore and error (A.6).
export const STATE_TABLE_LEGEND = Object.freeze([
  "\u51e1\u4f8b: `\u2192 \u72b6\u614b` \u306f\u6b21\u306e\u72b6\u614b\u3001`[\u30ac\u30fc\u30c9]` \u306f\u4e0a\u304b\u3089\u9806\u306b\u8a66\u3059\u30ac\u30fc\u30c9 (`\u304b\u3064` \u306f\u4e21\u65b9)\u3001`/` \u306e\u5f8c\u306f\u51e6\u7406\u3001`(\u7d42\u4e86)` \u306f\u7d42\u308f\u308a\u3002`ignore` \u306f\u4f55\u3082\u3057\u306a\u3044 (\u7121\u8996)\u3001`error` \u306f\u7570\u5e38\u3068\u3057\u3066\u6271\u3046\u3002",
]);

const CAMEL = /^[a-z][A-Za-z0-9]*$/;
const PROJECT_KEY = /^x[A-Z][A-Za-z0-9]*$/;
const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;
const GUARD = /^(?:else|[a-z]\w*(?:&&[a-z]\w*)*)$/;
const PREFIX = /^[A-Z][A-Z0-9]*(?:-[A-Z][A-Z0-9]*)*$/;
// Summary: A language tag shall be a BCP 47 tag: a language, then optional subtags (e.g. en, ja, en-US, zh-Hans).
const LANGUAGE_TAG = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;
const VERSION = /^(?:\d{8}T\d{6}Z|unreleased)$/;
const PSEUDO_STATES = Object.freeze(["initial", "final"]);
const HANDLINGS = Object.freeze(["ignore", "error"]);
const BOTH = Object.freeze(["en", "ja"]);

// Section: shared checks

/**
 * Summary: The function shall tell whether a value is a plain object (not null, not an array).
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 * @purity pure
 */
export function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Summary: The function shall return the problems of the keys of one object: a missing required key, or a key that is neither allowed nor a project key.
 * @param {unknown} object
 * @param {string[]} required
 * @param {string[]} optional
 * @param {string} at where the object is, for the messages
 * @returns {string[]}
 * @purity pure
 */
export function keyProblems(object, required, optional, at) {
  if (!isObject(object)) return [`${at}: not an object`];
  const problems = required.filter((key) => !(key in object)).map((key) => `${at}: missing key "${key}"`);
  for (const key of Object.keys(object)) {
    if (!required.includes(key) && !optional.includes(key) && !PROJECT_KEY.test(key)) problems.push(`${at}: unknown key "${key}"`);
  }
  return problems;
}

/**
 * Summary: The function shall return the problems of a text by language: an object of non-empty one-line strings under BCP 47 tags that holds the needed languages.
 * @param {unknown} value
 * @param {string} at
 * @param {readonly string[]} needed the languages that must be there
 * @returns {string[]}
 * @purity pure
 */
function textProblems(value, at, needed) {
  if (!isObject(value)) return [`${at}: not a text by language`];
  const problems = needed.filter((tag) => !(tag in value)).map((tag) => `${at}: no "${tag}" text`);
  for (const [tag, text] of Object.entries(value)) {
    if (!LANGUAGE_TAG.test(tag)) problems.push(`${at}: bad language tag "${tag}"`);
    problems.push(...cellTextProblems(text, `${at}.${tag}`));
  }
  return problems;
}

/**
 * Summary: The function shall return the problem of a string that goes into a table cell: not a string, empty, or holding "|" or a line break.
 * @param {unknown} text
 * @param {string} at
 * @returns {string[]}
 * @purity pure
 */
function cellTextProblems(text, at) {
  if (typeof text !== "string" || text.trim() === "") return [`${at}: empty or not a string`];
  return /[|\n]/.test(text) ? [`${at}: holds "|" or a line break, which a table cell cannot`] : [];
}

/**
 * Summary: The function shall return the values that occur more than once, in their first order.
 * @param {unknown[]} values
 * @returns {unknown[]}
 * @purity pure
 */
export function duplicates(values) {
  const seen = new Set();
  const twice = new Set();
  for (const value of values) (seen.has(value) ? twice : seen).add(value);
  return [...twice];
}

/**
 * Summary: The function shall return the array of a key, or an empty array when it is missing, and a problem when it is there but not an array.
 * @param {Record<string, unknown>} object
 * @param {string} key
 * @param {string} at
 * @returns {{list: unknown[], problems: string[]}}
 * @purity pure
 */
function arrayOf(object, key, at) {
  if (!(key in object)) return { list: [], problems: [] };
  const list = object[key];
  return Array.isArray(list) ? { list, problems: [] } : { list: [], problems: [`${at}: ${key} is not an array`] };
}

// Section: glossary

/**
 * Summary: The function shall return the problems of the old names of one row (A.6 "renames[]").
 * @param {unknown} renames
 * @param {string} at
 * @returns {string[]}
 * @purity pure
 */
export function renameProblems(renames, at) {
  if (!Array.isArray(renames)) return [`${at}: renames is not an array`];
  /** @type {string[]} */
  const problems = [];
  /** @purity non-pure */
  renames.forEach((entry, i) => {
    const where = `${at}.renames[${i}]`;
    const own = keyProblems(entry, ["from", "version", "reason", "basis"], [], where);
    problems.push(...own);
    if (!isObject(entry)) return;
    if ("xTo" in entry && (typeof entry.xTo !== "string" || entry.xTo === "")) problems.push(`${where}: xTo is not a name`);
    if ("xIsDone" in entry && typeof entry.xIsDone !== "boolean") problems.push(`${where}: xIsDone is not a boolean`);
    if (typeof entry.from !== "string" || entry.from === "") problems.push(`${where}: from is not a name`);
    if (typeof entry.version !== "string" || !VERSION.test(entry.version)) problems.push(`${where}: version is neither YYYYMMDDTHHMMSSZ nor unreleased`);
    if ("reason" in entry) problems.push(...textProblems(entry.reason, `${where}.reason`, BOTH));
    if (typeof entry.basis !== "string" || entry.basis.trim() === "") problems.push(`${where}: basis is not a non-empty string`);
  });
  return problems;
}

/**
 * Summary: The function shall return the problems of the optional keys of one term (A.6: id, avoid, renames, checkedBasis, provisional).
 * @param {Record<string, unknown>} term
 * @param {string} at
 * @returns {string[]}
 * @purity pure
 */
function optionalTermProblems(term, at) {
  const problems = [];
  for (const key of ["id", "checkedBasis", "provisional"]) {
    const value = term[key];
    if (key in term && (typeof value !== "string" || value.trim() === "")) problems.push(`${at}: ${key} is not a non-empty string`);
  }
  if ("avoid" in term && !(Array.isArray(term.avoid) && term.avoid.every((word) => typeof word === "string" && word.trim() !== ""))) {
    problems.push(`${at}: avoid is not an array of words`);
  }
  if ("renames" in term) problems.push(...renameProblems(term.renames, at));
  return problems;
}

/**
 * Summary: The function shall return every problem of the glossary original (A.6 "terms[]"), or an empty array.
 * @param {unknown} doc the parsed glossary
 * @returns {string[]}
 * @purity pure
 */
export function glossaryProblems(doc) {
  const top = keyProblems(doc, ["terms"], [], "glossary");
  if (top.length > 0 || !isObject(doc)) return top;
  if (!Array.isArray(doc.terms)) return ["glossary: terms is not an array"];
  /** @type {string[]} */
  const problems = [];
  /** @purity non-pure */
  doc.terms.forEach((term, i) => {
    const at = `terms[${i}]`;
    const own = keyProblems(term, ["key", "label", "definition"], ["id", "avoid", "renames", "checkedBasis", "provisional"], at);
    problems.push(...own);
    if (!isObject(term)) return;
    if (typeof term.key !== "string" || !CAMEL.test(term.key)) problems.push(`${at}: key ${JSON.stringify(term.key)} is not camelCase`);
    else if (/\d$/.test(term.key)) problems.push(`${at}: key ${term.key} ends with a number`);
    if ("label" in term) problems.push(...textProblems(term.label, `${at}.label`, BOTH));
    if ("definition" in term) problems.push(...textProblems(term.definition, `${at}.definition`, BOTH));
    if ("xSpecTerm" in term) problems.push(...cellTextProblems(term.xSpecTerm, `${at}.xSpecTerm`));
    problems.push(...optionalTermProblems(term, at));
  });
  for (const key of duplicates(doc.terms.map((t) => t?.key))) problems.push(`glossary: duplicate key ${key}`);
  return problems;
}

/**
 * Summary: The function shall return the glossary table of the spec: the term as the spec writes it and the Japanese definition.
 * @param {Glossary} doc
 * @returns {string[]} the lines of the table
 * @purity pure
 */
export function glossaryTable(doc) {
  return [JA.glossaryHead, "| --- | --- |", ...doc.terms.map((t) => `| ${t.xSpecTerm ?? t.label.ja} | ${readMarks(t.definition.ja)} |`)];
}

// Section: ID registry

/**
 * Summary: The function shall return every problem of the ID registry original (A.6 "prefixes[]", with the project keys xRecordTags and xNotIds), or an empty array.
 * @param {unknown} doc the parsed registry
 * @returns {string[]}
 * @purity pure
 */
export function idRegistryProblems(doc) {
  const top = keyProblems(doc, ["prefixes"], [], "registry");
  if (top.length > 0 || !isObject(doc)) return top;
  if (!Array.isArray(doc.prefixes)) return ["registry: prefixes is not an array"];
  /** @type {string[]} */
  const problems = [];
  /** @purity non-pure */
  doc.prefixes.forEach((row, i) => {
    const at = `prefixes[${i}]`;
    problems.push(...keyProblems(row, ["prefix", "standsFor", "meaning", "section"], [], at));
    if (!isObject(row)) return;
    if (typeof row.prefix !== "string" || !PREFIX.test(row.prefix)) problems.push(`${at}: bad prefix ${JSON.stringify(row.prefix)}`);
    for (const key of ["standsFor", "section"]) if (key in row) problems.push(...cellTextProblems(row[key], `${at}.${key}`));
    if ("meaning" in row) problems.push(...textProblems(row.meaning, `${at}.meaning`, BOTH));
  });
  const tags = arrayOf(doc, "xRecordTags", "registry");
  problems.push(...tags.problems);
  /** @purity non-pure */
  tags.list.forEach((row, i) => {
    const at = `xRecordTags[${i}]`;
    problems.push(...keyProblems(row, ["tag", "meaning", "source"], ["standsFor"], at));
    if (!isObject(row)) return;
    if (typeof row.tag !== "string" || !PREFIX.test(row.tag)) problems.push(`${at}: bad tag ${JSON.stringify(row.tag)}`);
    for (const key of ["standsFor", "source"]) if (key in row) problems.push(...cellTextProblems(row[key], `${at}.${key}`));
    if ("meaning" in row) problems.push(...textProblems(row.meaning, `${at}.meaning`, BOTH));
  });
  const notIds = arrayOf(doc, "xNotIds", "registry");
  problems.push(...notIds.problems);
  if (!notIds.list.every((w) => typeof w === "string" && PREFIX.test(w))) problems.push("registry: xNotIds is not an array of words");
  const all = [...doc.prefixes.map((r) => r?.prefix), ...tags.list.map((r) => /** @type {{tag?: unknown}|null} */ (r)?.tag), ...notIds.list];
  for (const word of duplicates(all)) problems.push(`registry: ${word} is there twice (prefixes, xRecordTags and xNotIds together)`);
  return problems;
}

/**
 * Summary: The function shall return the ID registry table: the prefix, what it stands for, its Japanese meaning and the section that uses it.
 * @param {IdRegistry} doc
 * @returns {string[]}
 * @purity pure
 */
export function idRegistryTable(doc) {
  return [JA.idHead, "| --- | --- | --- | --- |", ...doc.prefixes.map((r) => `| ${r.prefix} | ${r.standsFor} | ${r.meaning.ja} | ${r.section} |`)];
}

// Section: state transition tables

/**
 * Summary: The function shall return the triggers of a state machine in table order: the xTriggers order, else the order of first use.
 * @param {StateMachine} machine
 * @returns {string[]}
 * @purity pure
 */
export function triggersOf(machine) {
  if (Array.isArray(machine.xTriggers)) return machine.xTriggers.map((t) => t?.trigger);
  const rows = [...(Array.isArray(machine.transitions) ? machine.transitions : []), ...(Array.isArray(machine.unhandled) ? machine.unhandled : [])];
  return [...new Set(rows.filter((t) => isObject(t) && t.source !== "initial").map((t) => t.trigger))];
}

/**
 * Summary: The function shall return the alternatives of one state and trigger in the order they are tried: the transitions, then the unhandled entries.
 * @param {StateMachine} machine
 * @param {string} source
 * @param {string} trigger
 * @returns {Alternative[]}
 * @purity pure
 */
export function alternativesOf(machine, source, trigger) {
  /** @param {Alternative} t */
  const same = (t) => isObject(t) && t.source === source && t.trigger === trigger;
  return [...machine.transitions.filter(same), ...(machine.unhandled ?? []).filter(same)];
}

/**
 * Summary: The function shall return the problems of the guards of one pair: one unguarded alternative alone, or distinct guards that end with "else".
 * @param {Alternative[]} alternatives
 * @param {string} at
 * @returns {string[]}
 * @purity pure
 */
function guardOrderProblems(alternatives, at) {
  if (alternatives.length === 0) return [`${at}: neither a transition nor an unhandled entry`];
  const guards = alternatives.map((a) => a.guard ?? null);
  if (guards.length === 1 && guards[0] === null) return [];
  if (guards.length === 1 && guards[0] === "else") return [`${at}: "else" without a guard before it`];
  const problems = [];
  if (guards.includes(null)) problems.push(`${at}: an alternative without a guard among guarded ones`);
  if (guards[guards.length - 1] !== "else") problems.push(`${at}: the guarded alternatives do not end with "else"`);
  if (guards.slice(0, -1).includes("else")) problems.push(`${at}: "else" before the last alternative`);
  for (const guard of duplicates(guards.filter((g) => g !== null && g !== "else"))) problems.push(`${at}: guard ${guard} twice`);
  return problems;
}

/**
 * Summary: The function shall return the problems of the project notes of a row (xNote, xGuardNote: one-line Japanese texts).
 * @param {Record<string, unknown>} row a transition, an unhandled entry or an xTriggers entry
 * @param {string} at
 * @returns {string[]}
 * @purity pure
 */
function noteProblems(row, at) {
  return ["xNote", "xGuardNote", "note"].filter((key) => key in row).flatMap((key) => textProblems(row[key], `${at}.${key}`, ["ja"]));
}

/**
 * Summary: The function shall return the problems of the transitions of a machine, one by one.
 * @param {StateMachine} m
 * @param {string} at
 * @param {string[]} triggers
 * @returns {string[]}
 * @purity pure
 */
function transitionProblems(m, at, triggers) {
  const finals = Array.isArray(m.finalStates) ? m.finalStates : [];
  /** @purity pure */
  return m.transitions.flatMap((t, i) => {
    const where = `${at}.transitions[${i}]`;
    const problems = keyProblems(t, ["source", "target", "trigger"], ["guard", "effect"], where);
    if (!isObject(t)) return problems;
    const initial = t.source === "initial";
    if (!initial && !m.states.includes(t.source)) problems.push(`${where}: unknown source ${t.source}`);
    if (finals.includes(t.source)) problems.push(`${where}: a final state is a source`);
    if (t.target !== "final" && !m.states.includes(t.target)) problems.push(`${where}: unknown target ${t.target}`);
    if (!initial && !triggers.includes(t.trigger)) problems.push(`${where}: trigger ${t.trigger} is not in xTriggers`);
    if ("guard" in t && !(typeof t.guard === "string" && GUARD.test(t.guard))) problems.push(`${where}: bad guard ${JSON.stringify(t.guard)}`);
    if ("effect" in t && !(Array.isArray(t.effect) && t.effect.length > 0 && t.effect.every((e) => typeof e === "string" && IDENTIFIER.test(e)))) {
      problems.push(`${where}: effect is not a non-empty array of names`);
    }
    return [...problems, ...noteProblems(t, where)];
  });
}

/**
 * Summary: The function shall return the problems of the unhandled entries of a machine, one by one.
 * @param {UnhandledEntry[]} unhandled
 * @param {StateMachine} m
 * @param {string} at
 * @param {string[]} triggers
 * @returns {string[]}
 * @purity pure
 */
function unhandledProblems(unhandled, m, at, triggers) {
  /** @purity pure */
  return unhandled.flatMap((u, i) => {
    const where = `${at}.unhandled[${i}]`;
    const problems = keyProblems(u, ["source", "trigger", "handling"], ["guard"], where);
    if (!isObject(u)) return problems;
    if (!m.states.includes(u.source)) problems.push(`${where}: unknown source ${u.source}`);
    if (!triggers.includes(u.trigger)) problems.push(`${where}: trigger ${u.trigger} is not in xTriggers`);
    if (!HANDLINGS.includes(u.handling)) problems.push(`${where}: handling ${JSON.stringify(u.handling)} is neither ignore nor error`);
    if ("guard" in u && u.guard !== "else") problems.push(`${where}: the guard of an unhandled entry is not "else"`);
    return [...problems, ...noteProblems(u, where)];
  });
}

/**
 * Summary: The function shall return every problem of one state machine of the original against A.6 and the rules of this tool.
 * @param {unknown} value
 * @param {string} at
 * @returns {string[]}
 * @purity pure
 */
function machineProblems(value, at) {
  const m = /** @type {StateMachine & Record<string, unknown>} */ (value);
  const own = keyProblems(m, ["name", "states", "transitions"], ["unhandled", "finalStates"], at);
  if (!isObject(m) || !Array.isArray(m.states) || !Array.isArray(m.transitions)) return own.length > 0 ? own : [`${at}: states or transitions is not an array`];
  const problems = [...own];
  if (typeof m.name !== "string" || !/^[a-z]\w*StateMachine$/.test(m.name)) problems.push(`${at}: name ${JSON.stringify(m.name)} is not a value name ending in StateMachine`);
  for (const s of m.states) {
    if (typeof s !== "string" || !CAMEL.test(s)) problems.push(`${at}: state ${JSON.stringify(s)} is not camelCase`);
    else if (PSEUDO_STATES.includes(s)) problems.push(`${at}: state "${s}" takes a name that A.6 or this tool keeps for a pseudo state`);
  }
  for (const s of duplicates(m.states)) problems.push(`${at}: duplicate state ${s}`);
  const finals = arrayOf(m, "finalStates", at);
  problems.push(...finals.problems);
  for (const s of finals.list) if (!m.states.includes(/** @type {string} */ (s))) problems.push(`${at}: final state ${s} is not in states`);
  const unhandled = arrayOf(m, "unhandled", at);
  problems.push(...unhandled.problems);
  const xTriggers = arrayOf(m, "xTriggers", at);
  problems.push(...xTriggers.problems);
  /** @purity non-pure */
  xTriggers.list.forEach((t, i) => {
    const where = `${at}.xTriggers[${i}]`;
    if (!isObject(t) || typeof t.trigger !== "string" || !CAMEL.test(t.trigger)) problems.push(`${where}: not an object with a camelCase trigger`);
    else problems.push(...noteProblems(t, where));
  });
  if ("xSection" in m && !(typeof m.xSection === "string" && /^\d+-[a-z](?: \(\d+\))?$/.test(m.xSection))) problems.push(`${at}: bad xSection`);
  if (problems.some((p) => p.includes("is not an array") || p.includes("not an object with"))) return problems;
  const triggers = triggersOf(m);
  for (const t of duplicates(triggers)) problems.push(`${at}: duplicate trigger ${t}`);
  problems.push(...transitionProblems(m, at, triggers), ...unhandledProblems(m.unhandled ?? [], m, at, triggers));
  for (const source of m.states.filter((s) => !finals.list.includes(s))) {
    for (const trigger of triggers) problems.push(...guardOrderProblems(alternativesOf(m, source, trigger), `${at} ${trigger} x ${source}`));
  }
  const initials = m.transitions.filter((t) => isObject(t) && t.source === "initial");
  if (initials.length === 0) problems.push(`${at}: no initial transition`);
  for (const trigger of new Set(initials.map((t) => t.trigger))) {
    problems.push(...guardOrderProblems(initials.filter((t) => t.trigger === trigger), `${at} initial ${trigger}`));
  }
  return problems;
}

/**
 * Summary: The function shall return every problem of the state transition table original (A.6 "stateMachines[]"), or an empty array.
 * @param {unknown} doc the parsed original
 * @returns {string[]}
 * @purity pure
 */
export function stateMachineProblems(doc) {
  const top = keyProblems(doc, ["stateMachines"], [], "stateMachines");
  if (top.length > 0 || !isObject(doc)) return top;
  if (!Array.isArray(doc.stateMachines)) return ["stateMachines is not an array"];
  const problems = doc.stateMachines.flatMap((m, i) => machineProblems(m, `stateMachines[${i}]${m?.name ? ` ${m.name}` : ""}`));
  for (const name of duplicates(doc.stateMachines.map((m) => m?.name))) problems.push(`stateMachines: duplicate name ${name}`);
  return problems;
}

/**
 * Summary: The function shall return the text of one alternative of a cell: the guard, the next state or the handling, the effects and the notes.
 * @param {Alternative} alternative a transition or an unhandled entry
 * @returns {string}
 * @purity pure
 */
function alternativeText(alternative) {
  const guard = alternative.guard ? `[${alternative.guard.split("&&").join(JA.and)}] ` : "";
  const move = "handling" in alternative ? alternative.handling : `${JA.arrow} ${alternative.target === "final" ? JA.end : alternative.target}`;
  const guardNote = alternative.xGuardNote ? ` [${alternative.xGuardNote.ja}]` : "";
  const effect = alternative.effect ? ` / ${alternative.effect.join(", ")}` : "";
  const note = alternative.xNote ? ` (${alternative.xNote.ja})` : "";
  return `${guard}${move}${guardNote}${effect}${note}`;
}

/**
 * Summary: The function shall return the transition table of one state machine in the form of spec 11-b: a row per trigger, a column per state.
 * @param {StateMachine} machine
 * @returns {string[]}
 * @purity pure
 */
export function stateMachineTable(machine) {
  const notes = new Map((machine.xTriggers ?? []).map((t) => [t.trigger, t.note?.ja ?? null]));
  const states = machine.states.filter((s) => !(machine.finalStates ?? []).includes(s));
  /** @purity pure */
  const rows = triggersOf(machine).map((trigger) => {
    const head = notes.get(trigger) ? `${trigger} (${notes.get(trigger)})` : trigger;
    const cells = states.map((source) => alternativesOf(machine, source, trigger).map(alternativeText).join(JA.separator));
    return `| ${head} | ${cells.join(" | ")} |`;
  });
  return [`| ${JA.stateHead} | ${states.join(" | ")} |`, `| --- |${" --- |".repeat(states.length)}`, ...rows];
}

// Section: reading the originals

/**
 * Summary: The function shall return the parsed original of a kind (glossary, ids or states) and its problems; a file that cannot be read or parsed is one problem.
 * @template {keyof Originals} K
 * @param {string} root the repository folder
 * @param {K} kind
 * @returns {{doc: Originals[K], problems: string[]}} doc is null when the file cannot be read or parsed
 * @purity non-pure
 */
export function readOriginal(root, kind) {
  let doc;
  try {
    doc = JSON.parse(readFileSync(resolve(root, SOURCES[kind]), "utf8"));
  } catch (error) {
    return { doc: /** @type {Originals[K]} */ (/** @type {unknown} */ (null)), problems: [`cannot read the JSON: ${/** @type {Error} */ (error).message}`] };
  }
  const check = { glossary: glossaryProblems, ids: idRegistryProblems, states: stateMachineProblems }[kind];
  return { doc, problems: check(doc) };
}

/**
 * Summary: The function shall return the problems of all the originals, each with its file.
 * @param {string} root
 * @returns {string[]}
 * @purity non-pure
 */
export function checkOriginals(root) {
  return /** @type {(keyof Originals)[]} */ (Object.keys(SOURCES)).flatMap((k) => readOriginal(root, k).problems.map((p) => `${SOURCES[k]}: ${p}`));
}

/**
 * Summary: The function shall run the command line: check the originals, or print one kind of table.
 * @purity non-pure
 */
function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const args = process.argv.slice(2);
  const [kind, name] = args;
  const allowed = kind === "states" ? 2 : 1;
  if (args.length > allowed) {
    console.error(`unexpected arguments: ${args.slice(allowed).join(" ")}`);
    process.exit(2);
  }
  if (kind === "--check") {
    const problems = checkOriginals(root);
    for (const p of problems) console.error(p);
    process.exit(problems.length > 0 ? 1 : 0);
  }
  if (!Object.hasOwn(SOURCES, kind ?? "")) {
    console.error("usage: node tools/specTables.mjs --check | glossary | ids | states [name]");
    process.exit(2);
  }
  const original = /** @type {keyof Originals} */ (kind);
  const { doc, problems } = readOriginal(root, original);
  if (problems.length > 0) {
    for (const p of problems) console.error(`${SOURCES[original]}: ${p}`);
    process.exit(1);
  }
  if (kind === "glossary") console.log(glossaryTable(/** @type {Glossary} */ (doc)).join("\n"));
  if (kind === "ids") console.log(idRegistryTable(/** @type {IdRegistry} */ (doc)).join("\n"));
  if (kind === "states") {
    const machines = /** @type {StateMachines} */ (doc).stateMachines.filter((m) => !name || m.name === name);
    if (machines.length === 0) {
      console.error(`no state machine named ${name}`);
      process.exit(2);
    }
    console.log(machines.map((m) => [`**${m.name}**`, "", ...stateMachineTable(m), "", ...STATE_TABLE_LEGEND].join("\n")).join("\n\n"));
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
