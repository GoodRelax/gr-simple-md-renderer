// Spec: INV-135.
// Summary: The module shall measure the texts, the shapes and the pictures that the limits of mermaid need, and make the errors of a text that is slow and of a picture that is too long.

import { LimitError, resolveLimits } from "@mermaid-js/core/limits";
import { indexRange } from "../ranges.ts";
import { esc, num } from "@mermaid-js/core/svg";
import type { json } from "@mermaid-js/diagram-json";

/** Why: Above these values, a text of a few hundred characters stops the page for seconds; a shape above the length is drawn with a plain outline, and one above the dashes with a plain line. */
export const SLOW_DIAGRAM_LIMITS = Object.freeze({ vennParts: 40, laneEdges: 50, jsonOutsideRun: 250, jsonOutside: 2000, handDrawnPx: 80_000, dashes: 100_000, dashesOfLine: 10_000 });

type JsonValue = NonNullable<Parameters<typeof json.layout>[0]["root"]>;

export type Attributes = Readonly<Record<string, unknown>>;

/** @purity pure */
export const longestWord = (text: string) => text.split(" ").reduce((most, word) => Math.max(most, word.length), 0);

/**
 * Summary: The function shall return the error of a picture that is longer than mermaid allows.
 * @purity pure
 */
export function pictureTooLong(): LimitError {
  const { maxOutputLength } = resolveLimits();
  return new LimitError("maxOutputLength", maxOutputLength, undefined, `The rendered SVG is longer than the limit of ${maxOutputLength} characters.`);
}

/** @purity pure */
const lengthOfValue = (value: unknown): number => {
  if (typeof value === "string") return esc(value).length;
  if (typeof value === "number") return num(value).length;
  if (!Array.isArray(value) || value.length === 0) return 0;
  return value.reduce<number>((sum, item) => sum + lengthOfValue(item) + 1, -1); // Why: One character stands between two numbers.
};

/**
 * Summary: The function shall return the length of an element without what it holds, as in <path d="..."/>.
 * @purity pure
 */
export const lengthOfElement = (tag: string, attrs: Readonly<Record<string, unknown>> = {}) =>
  Object.entries(attrs).reduce<number>((sum, [name, value]) => (value === undefined ? sum : sum + ` ${name}=""`.length + lengthOfValue(value)), `<${tag}/>`.length);

// Why: Mermaid reads the rest of such a line in one step.
const JSON_STATEMENT = /^(?:%%|(?:style|class|classDef)[\t ]|acc(?:Title|Descr)[\t ]*:)/;

/**
 * Summary: The function shall tell whether the text outside the JSON value is long.
 * Why: From each mark there, mermaid looks for the end of a path up to the end of the line, so the time grows with the cube of its length; brackets that close too early leave the rest of the text outside.
 * @param from - where the diagram starts, after the front matter
 * @purity pure
 */
export function isSlowJson(text: string, from = 0): boolean {
  let depth = 0;
  let outside = 0;
  for (const line of text.slice(from).split(/\r\n?|\n/)) {
    if (depth === 0 && JSON_STATEMENT.test(line.trimStart())) continue;
    let run = 0;
    let isInString = false;
    let isEscaped = false;
    for (const char of line) {
      if (depth === 0 && char.trim() !== "") run++;
      if (isInString) {
        isInString = isEscaped || char !== '"';
        isEscaped = !isEscaped && char === "\\";
      } else if (char === '"') isInString = true;
      else if ("{[".includes(char)) depth++;
      else if ("}]".includes(char)) depth = Math.max(0, depth - 1);
    }
    outside += run;
    if (run > SLOW_DIAGRAM_LIMITS.jsonOutsideRun || outside > SLOW_DIAGRAM_LIMITS.jsonOutside) return true;
  }
  return false;
}

/**
 * Summary: The function shall tell whether the line with the word "yaml" is long.
 * Why: Mermaid takes only the word there, and looks for the end of a long line of quotes as slowly as outside a JSON value.
 * @param from - where the diagram starts, after the front matter
 * @purity pure
 */
export function isSlowYaml(text: string, from = 0): boolean {
  const first = text.slice(from).split(/\r\n?|\n/).find((line) => line.trim() !== "" && !line.trimStart().startsWith("%%"));
  return first !== undefined && first.length > SLOW_DIAGRAM_LIMITS.jsonOutsideRun;
}

/**
 * @throws {LimitError} the text would be read slowly
 * @purity pure
 * @param from - where the diagram starts, after the front matter
 */
export function refuseSlowJson(text: string, isYaml: boolean, from?: number) {
  const isSlow = isYaml ? isSlowYaml : isSlowJson;
  if (!isSlow(text, from)) return;
  throw new LimitError("maxSourceLength", SLOW_DIAGRAM_LIMITS.jsonOutsideRun, undefined, `Too many characters stand outside the JSON or YAML value: at most ${SLOW_DIAGRAM_LIMITS.jsonOutsideRun} on a line and ${SLOW_DIAGRAM_LIMITS.jsonOutside} in all.`);
}

/**
 * Summary: The function shall return the values of a YAML diagram with every alias cut off from what it names, so that it shows its name without a line.
 * @purity pure
 */
export function withoutAliasTargets(value: JsonValue): JsonValue {
  if (value.type === "alias") return { ...value, target: "" };
  if (value.type === "array") return { ...value, items: value.items.map(withoutAliasTargets) };
  if (value.type === "object") return { ...value, members: value.members.map((member) => ({ ...member, value: withoutAliasTargets(member.value) })) };
  return value;
}

type Range = { min: number; max: number };

/** @purity pure */
const extentOf = (values: readonly number[]) => {
  const range = values.reduce<Range>(({ min, max }, value) => ({ min: Math.min(min, value), max: Math.max(max, value) }), { min: Infinity, max: -Infinity });
  return Math.max(0, range.max - range.min);
};

// Why: Each command of a path that ends at a point has it in its last two numbers, and an arc has the size of its corner in seven.
const NUMBERS_OF: Record<string, number> = { M: 2, L: 2, T: 2, S: 4, Q: 4, C: 6, A: 7, H: 1, V: 1 };

/**
 * Summary: The function shall return the points at which the commands of a path end.
 * @purity pure
 */
function pointsOfPath(path: string): { x: number; y: number }[] {
  const points: { x: number; y: number }[] = [];
  let at = { x: 0, y: 0 };
  for (const [, command, rest] of path.matchAll(/([MLTSQCAHV])([^A-DF-Za-df-z]*)/gi)) {
    const numbers = (rest.match(/-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi) ?? []).map(Number);
    const kind = command.toUpperCase();
    const from = command === kind ? { x: 0, y: 0 } : null; // Why: The numbers of a small letter count from the point before.
    const size = NUMBERS_OF[kind];
    for (const step of indexRange(0, Math.floor(numbers.length / size))) {
      const end = (step + 1) * size;
      const last = numbers[end - 1];
      const { x, y } = from ?? at;
      if (kind === "H") at = { x: x + last, y: at.y };
      else if (kind === "V") at = { x: at.x, y: y + last };
      else at = { x: x + numbers[end - 2], y: y + last };
      points.push(at);
    }
  }
  return points;
}

/**
 * Summary: The function shall return the length of an outline in px, or a little more: a round one counts as the box around it, and a curve as a line between its ends.
 * @purity pure
 */
export function outlineLength(tag: string, attributes: Attributes): number {
  /** @purity pure */
  const numberAt = (name: string) => Number(attributes[name]) || 0;
  if (tag === "line") return Math.hypot(numberAt("x2") - numberAt("x1"), numberAt("y2") - numberAt("y1"));
  if (tag !== "path") return filledWidthPlusHeight(tag, { ...attributes, fill: "" }) * 2;
  const ends = pointsOfPath(String(attributes.d ?? ""));
  return ends.reduce((sum, { x, y }, index) => sum + (index === 0 ? 0 : Math.hypot(x - ends[index - 1].x, y - ends[index - 1].y)), 0);
}

/**
 * Summary: The function shall return the width and the height of a shape together, in px, or 0 for one without a filling.
 * Why: The strokes that fill a hand-drawn shape stand 1.5 px apart, so their number grows with this length and not with the text; an outline takes a few strokes at any length.
 * @purity pure
 */
export function filledWidthPlusHeight(tag: string, attributes: Readonly<Record<string, unknown>>): number {
  const { fill, points, d } = attributes;
  if (fill === undefined || fill === "none") return 0;
  /** @purity pure */
  const sizeOf = (name: string) => Math.abs(Number(attributes[name] ?? 0)); // Why: It is NaN for a length with a unit, which a style can give an ellipse.
  if (tag === "circle") return sizeOf("r") * 4;
  if (tag === "ellipse") return (sizeOf("rx") + sizeOf("ry")) * 2;
  if (tag === "polygon" && Array.isArray(points)) return extentOf(points.filter((_, i) => i % 2 === 0)) + extentOf(points.filter((_, i) => i % 2 === 1));
  if (tag !== "path") return sizeOf("width") + sizeOf("height");
  const ends = pointsOfPath(String(d ?? ""));
  return extentOf(ends.map(({ x }) => x)) + extentOf(ends.map(({ y }) => y));
}
