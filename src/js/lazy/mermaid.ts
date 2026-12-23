// Spec: INV-81, 5.28.
// Summary: The build shall make the library alone an IIFE in a data block of the file, which hands itself over when MermaidFrame runs it.
// Why: renderSync() draws only what is loaded, so every kind of diagram, layout and theme is loaded at the start; without a network that takes a few promise jobs.
import { createMermaid, renderErrorSvg } from "mermaid";
import { handDrawn } from "@mermaid-js/plugin-hand-drawn";
import type { MermaidConfig } from "mermaid";

const THEMES: MermaidConfig["theme"][] = ["default", "dark", "redux-color", "redux", "redux-dark", "redux-dark-color", "classic", "classic-dark", "forest", "neutral", "base", "neo", "neo-dark"];
const LAYOUTS = ["tree", "compass", "swimlane"];
const NO_KINDS = ["error", "---"]; // Why: Mermaid lists these two beside the kinds of diagrams.

const mermaid = createMermaid();
let isLoaded = false;

/** @purity non-pure */
async function load() {
  await mermaid.registerPlugins([handDrawn]);
  const types = mermaid.getRegisteredDiagramsMetadata().map(({ id }) => id).filter((id) => !NO_KINDS.includes(id));
  await mermaid.preload({ types, layouts: LAYOUTS, themes: THEMES as string[] });
  isLoaded = true;
}
void load();

globalThis.__grsmdBoot.provide("mermaid", {
  initialize: mermaid.initialize,
  renderSync: mermaid.renderSync,
  renderErrorSvg,
  isReady: () => isLoaded,
});
