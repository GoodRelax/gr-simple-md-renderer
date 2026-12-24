import { createMermaid, renderErrorSvg } from "mermaid";
import DiagramMath from "./diagramMath.ts";
import { applyKindLimits, limitedHandDrawnPlugin, resetSpent } from "./mermaidLimits.ts";
import type { Mermaid, MermaidConfig, MermaidError, MermaidPlugin } from "mermaid";
import type { MermaidLibrary } from "../libraryPorts.ts";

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

const THEMES: MermaidConfig["theme"][] = ["default", "dark", "redux-color", "redux", "redux-dark", "redux-dark-color", "classic", "classic-dark", "forest", "neutral", "base", "neo", "neo-dark"];
const LAYOUTS = ["tree", "compass", "swimlane"];
const NOT_DIAGRAM_KINDS = ["error", "---"]; // Why: Mermaid lists these two beside the kinds of diagrams.
const NESTED_DIAGRAM_SAMPLE = 'flowchart LR\n  mermaid A {\n    pie\n    "a": 1\n  }'; // Why: Mermaid loads the part for a diagram inside a diagram only with such a text.

/**
 * Summary: The function shall load all that renderSync() can need.
 * Why: renderSync() draws only what is loaded; without a network the loading takes a few promise jobs.
 * @purity non-pure
 */
async function loadAll(mermaid: Mermaid, formulas: MermaidPlugin) {
  await mermaid.registerPlugins([limitedHandDrawnPlugin, formulas]);
  const types = mermaid.getRegisteredDiagramsMetadata().map(({ id }) => id).filter((id) => !NOT_DIAGRAM_KINDS.includes(id));
  await mermaid.preload({ types, layouts: LAYOUTS, themes: THEMES as string[] });
  await mermaid.prepare(NESTED_DIAGRAM_SAMPLE);
}

/**
 * Spec: 5.28 (2)(10)(12), INV-81.
 * Summary: The function shall make mermaid with the settings and limits of GRSMD, and load every kind of diagram, layout and theme.
 * @purity non-pure
 */
export function openMermaid(): MermaidLibrary {
  const mermaid = createMermaid();
  applyKindLimits();
  mermaid.initialize(MERMAID_CONFIG);
  const math = new DiagramMath();
  const ready = loadAll(mermaid, math.plugin());
  /** @purity pure */
  const ignore = () => {};
  ready.catch(ignore); // Why: Each drawing waits for the promise and shows the failure itself.
  /** @purity non-pure */
  const renderAs = (text: string, options: Parameters<MermaidLibrary["renderSync"]>[1]) => {
    resetSpent();
    return mermaid.renderSync(text, options);
  };
  /** @purity non-pure */
  const renderSync: MermaidLibrary["renderSync"] = (text, options) => {
    const marked = math.startDrawing(text.length > MERMAID_CONFIG.maxTextSize ? "" : text, MERMAID_CONFIG.maxTextSize) || text;
    if (marked === text) return renderAs(text, options);
    try {
      const drawn = renderAs(marked, options);
      return { ...drawn, svg: math.finishDrawing(drawn.svg) };
    } catch (error) {
      if ((error as MermaidError).code === "LIMIT") throw error; // Why: The time for this diagram is used up.
      // Why: The message and its place are to be those of the text as written, and a few kinds of diagrams (sankey) read no character but ASCII.
      math.startDrawing("", 0);
      return renderAs(text, options);
    }
  };
  /** @purity pure */
  const errorSvg = (error: unknown) => renderErrorSvg(error as MermaidError);
  /** @purity non-pure */
  const useFormulas: MermaidLibrary["useFormulas"] = (formulas) => math.useFormulas(formulas);
  return { ready, renderSync, renderErrorSvg: errorSvg, useFormulas };
}
