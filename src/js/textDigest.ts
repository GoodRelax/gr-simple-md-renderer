// Spec: INV-135.
// Summary: The module shall compute a short digest of a text.

import { mixedCodesOf } from "./ranges.ts";

/**
 * Summary: The function shall return 53 bits that nearly always differ for two texts (the hash "cyrb53", in the public domain).
 * @purity pure
 */
export function digestOf(text: string): string {
  let [a, b] = mixedCodesOf(text);
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
