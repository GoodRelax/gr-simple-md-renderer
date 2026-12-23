// Spec: 5.28 (2), INV-135 (2).
// Summary: The module shall give the kinds of diagrams whose time grows much faster than their text with limits of their own.
// Why: A diagram can hold other diagrams, so the limits sit in the kinds themselves and not in a look at the first word, and what a drawing has spent is counted over all of its diagrams.
import { LimitError, resolveLimits } from "@mermaid-js/core/limits";
import { detectFlowchart } from "@mermaid-js/diagram-flowchart/language";
import { detectYaml } from "@mermaid-js/diagram-json/language";
import { flowchart } from "@mermaid-js/diagram-flowchart";
import { handDrawn } from "@mermaid-js/plugin-hand-drawn";
import { json } from "@mermaid-js/diagram-json";
import { venn } from "@mermaid-js/diagram-venn";
import type { MermaidPlugin } from "mermaid";

/**
 * Why: Above these values, a text of a few hundred characters stops the page for seconds.
 * Why: A YAML file with more aliases than this is ordinary, so it is drawn without the lines from its aliases, and a shape above the length is drawn with a plain outline.
 */
export const SLOW_KINDS = Object.freeze({ vennParts: 40, laneEdges: 50, jsonOutsideRun: 250, jsonOutside: 2000, yamlAliasLines: 10, handDrawnPx: 100_000 });

type JsonModel = Parameters<typeof json.layout>[0];
type JsonValue = NonNullable<JsonModel["root"]>;
type Outline = NonNullable<typeof handDrawn.outline>;

/** Summary: The type shall count what the diagrams of one drawing have used up. */
export type Spent = { vennParts: number; aliasLines: number; handDrawnPx: number };

// Section: venn and swimlane

/** @purity pure */
const parseVenn: typeof venn.parse = (text, context) => venn.parse(text, { ...context, limits: { ...resolveLimits(), ...context.limits, maxNodes: SLOW_KINDS.vennParts } });

/** @purity pure */
const parseFlowchart: typeof flowchart.parse = (text, context) => {
  const isLanes = detectFlowchart(text, context.preprocessed) === "swimlane";
  return flowchart.parse(text, isLanes ? { ...context, limits: { ...resolveLimits(), ...context.limits, maxEdges: SLOW_KINDS.laneEdges } } : context);
};

// Section: JSON and YAML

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
    if (run > SLOW_KINDS.jsonOutsideRun || outside > SLOW_KINDS.jsonOutside) return true;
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
  return first !== undefined && first.length > SLOW_KINDS.jsonOutsideRun;
}

/**
 * @throws {LimitError} the text would be read slowly
 * @purity pure
 */
const parseJson: typeof json.parse = (text, context) => {
  const isSlow = detectYaml(text, context.preprocessed) ? isSlowYaml : isSlowJson;
  if (isSlow(text, context.preprocessed?.bodyStart)) {
    throw new LimitError("maxSourceLength", SLOW_KINDS.jsonOutsideRun, undefined, `Too many characters stand outside the JSON or YAML value: at most ${SLOW_KINDS.jsonOutsideRun} on a line and ${SLOW_KINDS.jsonOutside} in all.`);
  }
  return json.parse(text, context);
};

/**
 * Summary: The function shall return the values of a YAML diagram in which an alias that hasLine() refuses is cut off from what it names, so that it shows its name without a line.
 * @purity non-pure
 */
function withoutAliasLines(value: JsonValue, hasLine: () => boolean): JsonValue {
  if (value.type === "alias") return value.scalar || hasLine() ? value : { ...value, target: "" };
  if (value.type === "array") return { ...value, items: value.items.map((item) => withoutAliasLines(item, hasLine)) };
  if (value.type === "object") return { ...value, members: value.members.map((member) => ({ ...member, value: withoutAliasLines(member.value, hasLine) })) };
  return value;
}

// Section: the hand-drawn look

/** @purity pure */
const lengthOfNumbers = (numbers: readonly number[]) => numbers.reduce((longest, value) => Math.max(longest, Math.abs(value)), 0) * 2;

/**
 * Summary: The function shall return about how long a shape is, in px.
 * Why: The number of strokes that fill a hand-drawn shape grows with it, whatever its text is.
 * @purity pure
 */
function shapeLength(attributes: Parameters<Outline["draw"]>[2]): number {
  const sides = ["width", "height", "r", "rx", "ry"].map((name) => Number(attributes[name as keyof typeof attributes]) || 0);
  const { d, points } = attributes as { d?: unknown; points?: unknown };
  const outline = [d, points].flatMap((given) => (Array.isArray(given) ? given : String(given ?? "").match(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi) ?? [])).map(Number).filter(Number.isFinite);
  return sides.reduce((sum, side) => sum + side, 0) * 2 + lengthOfNumbers(outline);
}

// Section: all of them

/**
 * Summary: The function shall return the kinds with their limits, which add to what the drawing has spent.
 * @purity pure
 */
export function limitedKinds(spent: Spent): { kinds: MermaidPlugin[]; look: MermaidPlugin } {
  /**
   * @throws {LimitError} the venn diagrams of this drawing have too many parts together
   * @purity non-pure
   */
  const layoutVenn: typeof venn.layout = (model, context) => {
    spent.vennParts += model.subsets.length + model.textNodes.length;
    if (spent.vennParts > SLOW_KINDS.vennParts) throw new LimitError("maxNodes", SLOW_KINDS.vennParts, spent.vennParts, `The venn diagrams of one diagram have more than ${SLOW_KINDS.vennParts} parts.`);
    return venn.layout(model, context);
  };
  /** @purity non-pure */
  const countAlias = () => void spent.aliasLines++;
  /** @purity non-pure */
  const layoutJson: typeof json.layout = (model, context) => {
    const { root } = model;
    if (!root) return json.layout(model, context);
    withoutAliasLines(root, () => (countAlias(), true));
    const hasLines = spent.aliasLines <= SLOW_KINDS.yamlAliasLines;
    return json.layout(hasLines ? model : { ...model, root: withoutAliasLines(root, () => false) }, context);
  };
  const { active, draw } = handDrawn.outline as Outline;
  /** @purity non-pure */
  const drawOutline: Outline["draw"] = (role, tag, attributes, sink, context) => {
    spent.handDrawnPx += shapeLength(attributes);
    return spent.handDrawnPx <= SLOW_KINDS.handDrawnPx && draw(role, tag, attributes, sink, context);
  };
  return {
    kinds: [{ ...venn, parse: parseVenn, layout: layoutVenn }, { ...flowchart, parse: parseFlowchart }, { ...json, parse: parseJson, layout: layoutJson }] as MermaidPlugin[],
    look: { ...handDrawn, outline: { active, draw: drawOutline } } as MermaidPlugin,
  };
}
