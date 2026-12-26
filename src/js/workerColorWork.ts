// Spec: INV-127, 5.23.

import type { CodeColorizerPort } from "./libraryPorts.ts";

export type ColorTask = { kind: "color"; text: string; language: string };
/** Summary: The ms shall be the time highlight.js took, without the start of the worker. */
export type ColorResult = { html: string; ms: number };

/** @purity semi-pure-mutable */
export function colorInBackground({ text, language }: ColorTask, colorizer: CodeColorizerPort | null): ColorResult {
  if (!colorizer) throw new Error("highlight.js is not there");
  const startedAt = performance.now();
  const { html, isFailed } = colorizer.color(text, language);
  if (isFailed) throw new Error("highlight.js gave up");
  return { html, ms: performance.now() - startedAt };
}
