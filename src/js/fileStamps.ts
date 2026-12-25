// Spec: INV-111.
// Summary: The module shall compare the stamps of a file, and what a check of a file was about.

import type { DiskTarget } from "./savingPorts.ts";

/**
 * Spec: INV-112 (6).
 * Summary: The function shall tell whether a target is still the document to check: the same handle and the same baseline bytes.
 * Why: A save and a Reload make new baseline bytes, so what was found out before them is about another version of the file.
 * @purity pure
 * @param now - the document to check now, or null for none
 */
export function isSameDiskTarget(now: DiskTarget | null, target: DiskTarget): boolean {
  return now !== null && now.fileHandle === target.fileHandle && now.baselineBytes === target.baselineBytes;
}

/**
 * Summary: The function shall tell whether two stamps name the same version of a file (null only equals null).
 * @purity pure
 */
export function isSameStamp(
  a: { size: number; lastModified: number } | null,
  b: { size: number; lastModified: number } | null,
): boolean {
  if (a === null || b === null) return a === b;
  return a.size === b.size && a.lastModified === b.lastModified;
}
