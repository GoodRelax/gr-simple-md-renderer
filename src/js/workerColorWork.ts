// Spec: INV-127, 5.23.

import type { ColorResult, ColorTask } from "./backgroundWorkPorts.ts";
import type { CodeColorizerPort } from "./libraryPorts.ts";

/** @purity semi-pure-mutable */
export function runColorTask({ text, language }: ColorTask, colorizer: CodeColorizerPort | null): ColorResult {
  if (!colorizer) throw new Error("highlight.js is not there");
  const startedAt = performance.now();
  const { html, isFailed } = colorizer.color(text, language);
  if (isFailed) throw new Error("highlight.js gave up");
  return { html, ms: performance.now() - startedAt };
}
