// Spec: 11-b, AT-MRO-05.
// Why: The state transition tables of the spec are prose-rich Markdown; this reader turns one table (the spec's or the one tools/specTables.mjs makes) into plain alternatives, so a test compares their content and not their wording.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const SPEC = resolve(here, "../../../spec/grsmd_gen2_spec_ja.md");

// Why: The test files stay ASCII (AT-STA-20), so the Japanese and typographic marks of the tables are escapes.
const ARROW = "\u2192";
const DASH = "\u2014";
const DOT = "\u30fb";
const AND = " \u304b\u3064 ";
const END_TARGET = "(\u7d42\u4e86)";
const FALSE_IGNORED = "\u3002\u507d\u306a\u3089 \u2014";
const HEAD_CELL = "\u51fa\u6765\u4e8b \\ \u4eca\u306e\u72b6\u614b";

const GUARD = new RegExp(`^(?:else|\\w+(?:${AND}\\w+)*)$`);

// Section: reading the spec

/**
 * Summary: The function shall return the text of a spec section, from its bold title to the next bold 11- title or heading.
 * @param title - the bold section title, e.g. "11-c"
 * @purity non-pure
 */
function sectionText(title: string): string {
  const text = readFileSync(SPEC, "utf8").replace(/\r\n/g, "\n");
  const start = text.indexOf(`\n**${title} `);
  if (start < 0) throw new Error(`No section ${title} in the spec`);
  const rest = text.slice(start + 1);
  const end = rest.slice(1).search(/\n(?:\*\*\d+-[a-z] |#{1,4} )/);
  return end < 0 ? rest : rest.slice(0, end + 1);
}

/**
 * Summary: The function shall return the lines of one transition table of a spec section, from its head row to its last row.
 * @param title - the bold section title, e.g. "11-c"
 * @param index - which table of the section, counted from 0 (11-g has two)
 * @purity non-pure
 */
export function specTableLines(title: string, index = 0): string[] {
  const lines = sectionText(title).split("\n");
  const heads = lines.flatMap((line, i) => (line.startsWith(`| ${HEAD_CELL} |`) ? [i] : []));
  const head = heads[index];
  if (head === undefined) throw new Error(`No table ${index} in section ${title}`);
  const end = lines.findIndex((line, i) => i > head && !line.startsWith("| "));
  return lines.slice(head, end < 0 ? lines.length : end);
}

/**
 * Summary: The function shall return the initial transitions ("[*] --> state : trigger" with an optional guard) of a Mermaid diagram of a spec section, in the written order.
 * @param title - the bold section title, e.g. "11-g"
 * @param index - which diagram of the section, counted from 0
 * @purity non-pure
 */
export function diagramInitials(title: string, index = 0): string[] {
  const text = sectionText(title);
  let open = text.indexOf("```mermaid\n");
  for (let i = 0; i < index && open >= 0; i++) open = text.indexOf("```mermaid\n", open + 1);
  if (open < 0) throw new Error(`No diagram ${index} in section ${title}`);
  const close = text.indexOf("\n```", open + 1);
  return text
    .slice(open, close)
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("[*] --> "));
}

// Section: parsing a table

/**
 * Summary: The function shall split a string at a separator that stands outside parentheses, brackets and code spans.
 * @purity pure
 */
export function splitTopLevel(text: string, separator: string): string[] {
  const parts = [];
  let depth = 0;
  let code = false;
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "`") code = !code;
    else if (!code && (c === "(" || c === "[")) depth++;
    else if (!code && (c === ")" || c === "]")) depth--;
    else if (!code && depth === 0 && text.startsWith(separator, i)) {
      parts.push(text.slice(from, i));
      from = i + separator.length;
      i = from - 1;
    }
  }
  parts.push(text.slice(from));
  return parts;
}

/**
 * Summary: The function shall return the end index (exclusive) of the balanced group that opens at the given index.
 * @param open - the index of "(" or "["
 * @purity pure
 */
function groupEnd(text: string, open: number): number {
  let depth = 0;
  let code = false;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (c === "`") code = !code;
    else if (!code && (c === "(" || c === "[")) depth++;
    else if (!code && (c === ")" || c === "]") && --depth === 0) return i + 1;
  }
  throw new Error(`Unbalanced group in: ${text}`);
}

/**
 * Summary: The function shall return a guard in the form of the code ("a&&b") for a guard text of a table.
 * @param text - two guard names joined by the Japanese word for "and", e.g. isInSessionTable and canKeepTableId
 * @purity pure
 */
function guardOf(text: string): string {
  return text.split(AND).join("&&");
}

/** Summary: The type shall hold one alternative of a cell of a transition table. */
export interface TransitionAlternative {
  guard: string | null;
  target: string | null;
  handling: "error" | "ignore" | null;
  effect: string[];
  note: string | null;
  guardNote: string | null;
  elseIgnored: boolean;
}

/** Summary: The type shall hold a transition table as written: its states, and per trigger the alternatives of each state. */
export interface TransitionTable {
  states: string[];
  rows: { trigger: string; note: string | null; cells: TransitionAlternative[][] }[];
}

/** Summary: The type shall hold the content of a transition table, by trigger and state. */
export interface TransitionContent {
  states: string[];
  triggers: { trigger: string; note: string | null }[];
  cells: Record<string, Record<string, Omit<TransitionAlternative, "elseIgnored">[]>>;
}

/**
 * Summary: The function shall parse one alternative of a cell: an optional guard, a next state or an ignore mark, effects and a note.
 * @purity pure
 */
export function parseAlternative(text: string): TransitionAlternative {
  let rest = text.trim();
  const out: TransitionAlternative = { guard: null, target: null, handling: null, effect: [], note: null, guardNote: null, elseIgnored: false };
  if (rest.startsWith("[")) {
    const end = groupEnd(rest, 0);
    out.guard = guardOf(rest.slice(1, end - 1));
    rest = rest.slice(end).trim();
  }
  if (rest.startsWith(ARROW)) {
    rest = rest.slice(ARROW.length).trim();
    if (rest.startsWith(END_TARGET)) {
      out.target = "final";
      rest = rest.slice(END_TARGET.length);
    } else {
      const name = /^\w+/.exec(rest);
      if (!name) throw new Error(`No next state in: ${text}`);
      out.target = name[0];
      rest = rest.slice(name[0].length);
    }
  } else if (rest.startsWith(DASH) || rest.startsWith("ignore") || rest.startsWith("error")) {
    out.handling = rest.startsWith("error") ? "error" : "ignore";
    rest = rest.slice(rest.startsWith(DASH) ? DASH.length : out.handling.length);
  } else {
    throw new Error(`Neither a next state nor an ignore mark: ${text}`);
  }
  rest = rest.trim();
  if (rest.startsWith("[")) {
    const end = groupEnd(rest, 0);
    const inner = rest.slice(1, end - 1);
    if (out.guard === null && GUARD.test(inner)) out.guard = guardOf(inner);
    else out.guardNote = inner;
    rest = rest.slice(end).trim();
  }
  if (rest.startsWith("/ ")) {
    rest = rest.slice(2);
    const effects = /^\w+(?:, \w+)*/.exec(rest);
    if (!effects) throw new Error(`No effects after "/" in: ${text}`);
    out.effect = effects[0].split(", ");
    rest = rest.slice(effects[0].length).trim();
  }
  if (rest.endsWith(FALSE_IGNORED)) {
    out.elseIgnored = true;
    rest = rest.slice(0, -FALSE_IGNORED.length).trim();
  }
  if (rest !== "") {
    if (!rest.startsWith("(") || groupEnd(rest, 0) !== rest.length) throw new Error(`Unparsed text "${rest}" in: ${text}`);
    out.note = rest.slice(1, -1);
  }
  return out;
}

/**
 * Summary: The function shall parse a transition table into its states and its rows of triggers, trigger notes and alternatives.
 * @param lines - the head row, the rule row and the rows
 * @purity pure
 */
export function parseTransitionTable(lines: string[]): TransitionTable {
  const split = (line: string) => line.slice(2, -2).split(" | ").map((c) => c.trim());
  const [headCell, ...states] = split(lines[0]);
  if (headCell !== HEAD_CELL) throw new Error(`Not a transition table: ${lines[0]}`);
  const rows = lines.slice(2).map((line) => {
    const [triggerCell, ...cells] = split(line);
    if (cells.length !== states.length) throw new Error(`${cells.length} cells for ${states.length} states: ${line}`);
    const name = /^\w+/.exec(triggerCell);
    if (!name) throw new Error(`No trigger name at the start of: ${line}`);
    const trigger = name[0];
    const rest = triggerCell.slice(trigger.length).trim();
    const note = rest === "" ? null : rest.slice(1, -1);
    return { trigger, note, cells: cells.map((c) => splitTopLevel(c, DOT).map(parseAlternative)) };
  });
  return { states, rows };
}

// Section: content

/**
 * Summary: The function shall return the content of a parsed table: per trigger and state the alternatives in order, with the implied ignore after guarded ones made explicit.
 * @purity pure
 */
export function contentOf(table: TransitionTable): TransitionContent {
  const out: TransitionContent = { states: table.states, triggers: [], cells: {} };
  for (const row of table.rows) {
    out.triggers.push({ trigger: row.trigger, note: row.note });
    out.cells[row.trigger] = {};
    row.cells.forEach((alternatives, i) => {
      const list: Omit<TransitionAlternative, "elseIgnored">[] = alternatives.map((a) => ({
        guard: a.guard,
        target: a.target,
        handling: a.handling,
        effect: a.effect,
        note: a.note,
        guardNote: a.guardNote,
      }));
      const last = list[list.length - 1];
      const implied = last.guard !== null && last.guard !== "else";
      if (implied || alternatives.some((a) => a.elseIgnored)) {
        list.push({ guard: "else", target: null, handling: "ignore", effect: [], note: null, guardNote: null });
      }
      out.cells[row.trigger][table.states[i]] = list;
    });
  }
  return out;
}
