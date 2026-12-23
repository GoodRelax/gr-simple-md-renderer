import { createMermaid, renderErrorSvg } from "mermaid";
import { LimitError, resolveLimits } from "@mermaid-js/core/limits";
import { detectFlowchart } from "@mermaid-js/diagram-flowchart/language";
import { flowchart } from "@mermaid-js/diagram-flowchart";
import { json } from "@mermaid-js/diagram-json";
import { handDrawn } from "@mermaid-js/plugin-hand-drawn";
import { venn } from "@mermaid-js/diagram-venn";
import type { Mermaid, MermaidConfig } from "mermaid";
import type { MermaidLibrary } from "../libraryNames.ts";

/**
 * Spec: 5.28 (7).
 * Why: The text of a diagram cannot change any of these. "strict" binds no callback and drops the targets that run a script.
 * Why: Colors written as values stay the same in a copied SVG, and no property of the page reaches the picture.
 * Why: The drawing cannot be stopped while it runs, so its size is limited: these are the limits of mermaid 11, and the others are mermaid's own.
 * Why: The layouts "swimlane" and "compass" are slow for a text that names one of them, so a text does not choose its layout.
 */
export const MERMAID_CONFIG = Object.freeze({
  startOnLoad: false,
  securityLevel: "strict" as const,
  output: { cssVariables: false },
  maxTextSize: 50_000,
  maxEdges: 500,
  secure: ["layout"],
});

/**
 * Spec: 5.28 (2).
 * Why: The time for these kinds grows much faster than their size: above these values, a text of a few hundred characters stops the page for seconds.
 */
export const SLOW_KINDS = Object.freeze({ vennParts: 40, laneEdges: 50, jsonLineChars: 250 });

const THEMES: MermaidConfig["theme"][] = ["default", "dark", "redux-color", "redux", "redux-dark", "redux-dark-color", "classic", "classic-dark", "forest", "neutral", "base", "neo", "neo-dark"];
const LAYOUTS = ["tree", "compass", "swimlane"];
const NO_KINDS = ["error", "---"]; // Why: Mermaid lists these two beside the kinds of diagrams.
const WITH_INNER = 'flowchart LR\n  mermaid A {\n    pie\n    "a": 1\n  }'; // Why: Mermaid loads the part for a diagram inside a diagram only with such a text.

/** @purity pure */
const hasLongLine = (text: string) => text.split(/[\r\n]/).some((line) => line.length > SLOW_KINDS.jsonLineChars);

/**
 * Spec: 5.28 (2).
 * Summary: The function shall tell whether mermaid would read a JSON diagram slowly: a long line outside the JSON value.
 * Why: Mermaid looks from each mark outside the value to the end of its line, and a value that is no JSON has its marks outside.
 * @purity pure
 */
export function isSlowJson(text: string): boolean {
  if (!hasLongLine(text)) return false;
  const body = text.split(/[\r\n]/).filter((line) => !line.startsWith("%%")).join("\n");
  const start = body.search(/[{[]/);
  const end = Math.max(body.lastIndexOf("}"), body.lastIndexOf("]")) + 1;
  try {
    JSON.parse(body.slice(start, end));
  } catch {
    return true;
  }
  return hasLongLine(body.slice(0, start)) || hasLongLine(body.slice(end));
}

/** @purity pure */
const parseVenn: typeof venn.parse = (text, context) => venn.parse(text, { ...context, limits: { ...resolveLimits(), ...context.limits, maxNodes: SLOW_KINDS.vennParts } });

/** @purity pure */
const parseFlowchart: typeof flowchart.parse = (text, context) => {
  const isLanes = detectFlowchart(text, context.preprocessed) === "swimlane";
  return flowchart.parse(text, isLanes ? { ...context, limits: { ...resolveLimits(), ...context.limits, maxEdges: SLOW_KINDS.laneEdges } } : context);
};

/**
 * @throws {LimitError} the text would be read slowly
 * @purity pure
 */
const parseJson: typeof json.parse = (text, context) => {
  if (isSlowJson(text)) throw new LimitError("maxSourceLength", SLOW_KINDS.jsonLineChars, undefined, `The text has a line of more than ${SLOW_KINDS.jsonLineChars} characters outside a valid JSON value.`);
  return json.parse(text, context);
};

/**
 * Summary: The function shall load all that renderSync() can need.
 * Why: renderSync() draws only what is loaded; without a network the loading takes a few promise jobs.
 * @purity non-pure
 */
async function loadAll(mermaid: Mermaid, plugins: Parameters<Mermaid["registerPlugins"]>[0]) {
  await mermaid.registerPlugins(plugins, { replace: true });
  await mermaid.registerPlugins([handDrawn]);
  const types = mermaid.getRegisteredDiagramsMetadata().map(({ id }) => id).filter((id) => !NO_KINDS.includes(id));
  await mermaid.preload({ types, layouts: LAYOUTS, themes: THEMES as string[] });
  await mermaid.prepare(WITH_INNER);
}

/**
 * Spec: 5.28 (2)(10), INV-81.
 * Summary: The function shall make mermaid with the settings and limits of GRSMD, and load every kind of diagram, layout and theme.
 * Why: A diagram can hold other diagrams, so the limits sit in the kinds themselves and not in a look at the first word.
 * @purity non-pure
 */
export function openMermaid(): MermaidLibrary {
  const mermaid = createMermaid();
  let vennParts = 0; // Summary: The variable shall count the parts of all venn diagrams of one drawing.
  /**
   * @throws {LimitError} the venn diagrams of this drawing have too many parts together
   * @purity non-pure
   */
  const layoutVenn: typeof venn.layout = (model, context) => {
    vennParts += model.subsets.length + model.textNodes.length;
    if (vennParts > SLOW_KINDS.vennParts) throw new LimitError("maxNodes", SLOW_KINDS.vennParts, vennParts, `The venn diagrams of one diagram have more than ${SLOW_KINDS.vennParts} parts.`);
    return venn.layout(model, context);
  };
  mermaid.initialize(MERMAID_CONFIG);
  const ready = loadAll(mermaid, [{ ...venn, parse: parseVenn, layout: layoutVenn }, { ...flowchart, parse: parseFlowchart }, { ...json, parse: parseJson }]);
  /** @purity pure */
  const ignore = () => {};
  ready.catch(ignore); // Why: Each drawing waits for the promise and shows the failure itself.
  /** @purity non-pure */
  const renderSync: MermaidLibrary["renderSync"] = (text, options) => {
    vennParts = 0;
    return mermaid.renderSync(text, options);
  };
  return { ready, renderSync, renderErrorSvg };
}
