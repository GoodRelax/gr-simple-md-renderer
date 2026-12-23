import { endOfRun, startOfRun } from "./ranges.ts";

/** @purity pure */
const isStripped = (character: string): boolean => character <= " ";

/**
 * Spec: INV-19, INV-110 (2).
 * Why: URL parsing in the browser strips only C0 controls and SPACE, so stripping another space, such as U+00A0, would change where the URL points.
 * @purity pure
 */
export function trimUrlWhitespace(url: string): string {
  const rest = url.slice(endOfRun(url, 0, isStripped));
  return rest.slice(0, startOfRun(rest, rest.length, isStripped));
}
