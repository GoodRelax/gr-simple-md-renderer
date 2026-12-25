// Spec: 5.28.6.
// Summary: The module shall make the prefix codes of Brotli and the first value of each code.

import { indexRange } from "./ranges.ts";

/**
 * Summary: The function shall return the first value of each code, whose values take 2 ** extra numbers each.
 * @purity pure
 */
export function firstValues(first: number, extra: number[]): number[] {
  let next = first;
  return extra.map(/** @purity non-pure */ (bits) => {
    const value = next;
    next += 2 ** bits;
    return value;
  });
}

/** Summary: The type shall be a prefix code as a tree: the two branches of each node, where a number below 0 is a symbol (~symbol); a code of one symbol takes no bits. */
export type PrefixCode = { only: number | null; branches: number[] };

/**
 * Summary: The function shall make the canonical prefix code of these lengths, by symbol, where 0 is a symbol without a code.
 * @purity pure
 */
export function prefixCodeOf(lengths: number[]): PrefixCode {
  const coded = lengths.map((length, symbol) => ({ symbol, length })).filter(({ length }) => length > 0);
  coded.sort((a, b) => a.length - b.length);
  if (coded.length < 2) return { only: coded[0]?.symbol ?? 0, branches: [] };
  const branches = [0, 0];
  let code = 0;
  let lastLength = 0;
  for (const { symbol, length } of coded) {
    code <<= length - lastLength;
    lastLength = length;
    let node = 0;
    for (const depth of indexRange(1, length)) {
      const branch = 2 * node + ((code >> (length - depth)) & 1);
      if (branches[branch] === 0) branches[branch] = branches.push(0, 0) / 2 - 1;
      node = branches[branch];
    }
    branches[2 * node + (code & 1)] = ~symbol;
    code++;
  }
  return { only: null, branches };
}
