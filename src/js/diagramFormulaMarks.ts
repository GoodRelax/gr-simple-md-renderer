// Spec: 5.28.6, INV-135 (9).
// Summary: The module shall put a mark in place of each formula ($$...$$) in the text of a diagram, and the formula back in place of a mark that is left in the picture.
// Why: Each kind of diagram reads some characters of a formula as its own: "#" and ";" end a message, "$" at the end of a class member means static, and "\f" in a string is one character. A mark has none of them.

import { displayFormulasIn } from "./formulaRules.ts";
import type { LineFormula } from "./formulaRules.ts";

/** Summary: The type shall be a formula of a diagram: as written, with its delimiters; its TeX; whether it stands where mermaid keeps the height of one line of text for it; whether an arrow lies right under it; how often the text holds it; and how many copies of one label the picture has. */
export type MarkedFormula = { source: string; tex: string; isLow: boolean; isOverArrow: boolean; uses: number; copies: number };
/** Summary: The type shall be the text for mermaid and the formulas that its marks count. */
export type MarkedText = { text: string; formulas: MarkedFormula[] };

export const FORMULA_DELIMITER = "$$";
const OPEN = "\uE000"; // Why: These characters are for private use, so no text of a diagram needs them.
const CLOSE = "\uE001";
/**
 * Summary: The constants shall be what fills a mark up to the width of its formula: first the wide one, then the narrow one.
 * Why: Mermaid measures the labels of some kinds of diagrams as text (gitGraph, ZenUML, treeView, railroad, eventmodeling), and all titles, so every mark is as wide as its formula. Letters are allowed in every name.
 */
export const FILLERS = Object.freeze({ wide: "m", narrow: "l" });
export const MARK = /\uE000(\d+)m*l*\uE001/;
/**
 * Summary: The function shall return the mark of a formula.
 * @purity pure
 */
export const markOf = (index: number, fillers = "") => `${OPEN}${index}${fillers}${CLOSE}`;

const FILLED_MARK = /(\uE000\d+)m*l*\uE001/g;
const MOST_TEX = 1000; // Why: A longer formula is not drawn (FORMULA_LIMITS), and the search from each "$$" to the end of a long line would take seconds.
const WRITTEN_MARK = /[\uE000\uE001]|[#&]#?(?:0*5734[45]|x0*e00[01])(?![\da-f])|\\u\{?0*e00[01]/i; // Why: Mermaid turns the last two forms into the characters of a mark after the marks are in; a number needs no ";" at its end.
const DATA_KINDS = ["json", "yaml"];
const DATA_INSIDE = /^[ \t]*mermaid\b.*\{\s*(?:%%.*\n\s*)*(?:json|yaml)\b/m; // Why: A flowchart can hold such a diagram, and notes can stand before its first word.
const NOTE_LINE = /^\s*%%/; // Why: Mermaid draws nothing of such a line.
const KIND = /^\s*(?!%%)([\w-]+)/;
const TITLE = /^\s*(?:pie\b.*\s)?title[\s:]/;
const NOTE = /^\s*note\b/i;
const SEQUENCE_BLOCK = /^\s*(?:loop|alt|else|opt|par|and|critical|option|break)\b/;
const PARTICIPANT = /^\s*(?:create\s+)?(?:participant|actor)\b/; // Why: Mermaid draws the box of a participant above and below the messages.
const LOW_KINDS = /^(?:gantt|gitGraph|zenuml|pie|packet|treemap|radar|treeView|kanban|quadrantChart|xychart|railroad|eventmodeling)/; // Why: The labels of these kinds stand in rows or places of a fixed height.
const ESCAPED_KINDS = /^(?:stateDiagram|erDiagram|requirementDiagram|pie|mindmap|packet|kanban|architecture|radar|gitGraph)/; // Why: A string of these kinds holds "\\" for one backslash, as in YAML.
const NAME_COPIES = 2;
const FRONT_MATTER = "---";
const BRACKETS = ["[]", "()", "{}"];
const LINKS = ["-->", "->>", '"'];

/** @purity pure */
function hasReopened(tex: string, [open, close]: string): boolean {
  let depth = 0;
  let isClosedTooOften = false;
  for (const character of tex) {
    if (character === open && isClosedTooOften) return true;
    if (character === open) depth++;
    if (character === close) depth--;
    if (depth < 0) isClosedTooOften = true;
  }
  return false;
}

/**
 * Summary: The function shall tell whether the text between two delimiters stands in one label, and not in what is between two labels that hold a "$$" each (A["$$"] --> B["$$"]).
 * @purity pure
 */
const isInOneLabel = (tex: string) => !LINKS.some((link) => tex.includes(link)) && !BRACKETS.some((pair) => hasReopened(tex, pair));

/**
 * Why: Who knows mermaid writes "\\frac" in such a string, and who does not writes "\frac"; a formula of the second kind has some single backslash.
 * @purity pure
 */
const withoutEscapes = (tex: string) => ((tex.match(/\\+/g) ?? []).every((run) => run.length % 2 === 0) ? tex.replace(/\\\\/g, "\\") : tex);

/** Summary: The type shall be what a line says of its formulas. */
type LineRole = { isLow: boolean; isMessage: boolean; isEscaped: boolean; copies: number };
/** Summary: The type shall be the kind of a diagram, and the line at which its front matter ends (-1 without one). */
type DiagramHead = { kind: string; frontEnd: number };

/** @purity pure */
function headOf(lines: string[]): DiagramHead {
  const first = lines.findIndex((line) => line.trim() !== "");
  const frontEnd = lines[first]?.trim() === FRONT_MATTER ? lines.findIndex((line, index) => index > first && line.trim() === FRONT_MATTER) : -1;
  const kind = lines.slice(frontEnd + 1).map((line) => KIND.exec(line)?.[1]).find(Boolean) ?? "";
  return { kind, frontEnd };
}

/**
 * Summary: The function shall return the role of each line of a diagram.
 * @purity pure
 */
function rolesOf(lines: string[], { kind, frontEnd }: DiagramHead): LineRole[] {
  return lines.map(/** @purity pure */ (line, index) => {
    const isFront = index <= frontEnd;
    const isTitle = TITLE.test(line);
    const isSequence = kind === "sequenceDiagram";
    const isParticipant = isSequence && PARTICIPANT.test(line);
    const isBlockTitle = isSequence && SEQUENCE_BLOCK.test(line);
    const isOther = isParticipant || isBlockTitle || isTitle;
    const isLow = isTitle || isBlockTitle || LOW_KINDS.test(kind);
    const isYaml = isFront || line.includes("@{");
    return { isLow, isMessage: isSequence && !isOther, isEscaped: isYaml || ESCAPED_KINDS.test(kind), copies: isParticipant ? NAME_COPIES : 1 };
  });
}

/**
 * Spec: 5.28.6.
 * Summary: The function shall return the text of a diagram with a mark in place of each formula that stands in one line; the same formula gets the same mark.
 * Why: JSON and YAML diagrams show data as written, so nothing in them is a formula.
 * @param fillerOf - what makes a mark as wide as the formula
 * @param mostLength - how long a text mermaid takes; when the fillers make it longer, the marks go without them
 * @purity pure
 */
export function markFormulas(text: string, fillerOf: (formula: MarkedFormula) => string, mostLength: number): MarkedText {
  const formulas: MarkedFormula[] = [];
  const isLeftAlone = !text.includes(FORMULA_DELIMITER) || WRITTEN_MARK.test(text) || DATA_INSIDE.test(text);
  if (isLeftAlone) return { text, formulas };
  const known = new Map<string, { formula: MarkedFormula; mark: string }>();
  const lines = text.split("\n");
  const head = headOf(lines);
  if (DATA_KINDS.includes(head.kind)) return { text, formulas };
  const roles = rolesOf(lines, head);
  /** @purity non-pure */
  const markAt = (formula: MarkedFormula) => {
    const { source, tex, isLow, isOverArrow } = formula;
    const key = JSON.stringify([source, tex, isLow, isOverArrow]); // Why: Only what changes the picture of the formula is here, because the same name must get the same mark in every line.
    const before = known.get(key);
    if (before) {
      before.formula.uses++;
      before.formula.copies = Math.max(before.formula.copies, formula.copies);
      return before.mark;
    }
    const mark = markOf(formulas.length, fillerOf(formula));
    formulas.push(formula);
    known.set(key, { formula, mark });
    return mark;
  };
  const marked = lines.map(/** @purity non-pure */ (line, index) => {
    const { isLow, isMessage, isEscaped, copies } = roles[index];
    if (NOTE_LINE.test(line)) return line;
    const canHaveArrow = isMessage && !NOTE.test(line);
    // Why: These tell of the line up to the formula without the formulas in it, because a formula can hold a ":" of its own; each part of the line is read once.
    let end = 0;
    let isInString = false;
    let isAfterColon = false;
    /** @purity non-pure */
    const replacedAt = ({ source, tex: written, at }: LineFormula) => {
      if (!isInOneLabel(written)) return source;
      const between = line.slice(end, at);
      end = at + source.length;
      if (between.split('"').length % 2 === 0) isInString = !isInString;
      isAfterColon ||= between.includes(":");
      const tex = isEscaped && isInString ? withoutEscapes(written) : written;
      const isName = isMessage && !isAfterColon; // Why: The name of a participant stands before the colon, and a message makes a participant of a name that has no line of its own.
      return markAt({ source, tex, isLow, isOverArrow: canHaveArrow && isAfterColon, uses: 1, copies: isName ? NAME_COPIES : copies });
    };
    let done = 0;
    const pieces = displayFormulasIn(line, MOST_TEX).map(/** @purity non-pure */ (formula) => {
      const before = line.slice(done, formula.at);
      done = formula.at + formula.source.length;
      return before + replacedAt(formula);
    });
    return pieces.join("") + line.slice(done);
  });
  const filled = marked.join("\n");
  const markedText = filled.length > mostLength ? filled.replace(FILLED_MARK, `$1${CLOSE}`) : filled;
  // Why: Thousands of formulas of one character are shorter than their marks.
  return markedText.length > mostLength ? { text, formulas: [] } : { text: markedText, formulas };
}

/**
 * Spec: 5.28.6.
 * Summary: The function shall put the formulas as written in place of the marks that are left in a text.
 * @purity pure
 */
export const withSources = (text: string, formulas: MarkedFormula[], escape: (source: string) => string) => text.replace(new RegExp(MARK, "g"), (mark, index) => (formulas[index] ? escape(formulas[index].source) : mark));
