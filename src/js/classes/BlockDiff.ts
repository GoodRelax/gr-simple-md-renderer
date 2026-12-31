import { firstIndexIn, indexRange, sameEndLength, sameStartLength } from "../ranges.ts";

/**
 * Spec: 5.14.2, INV-42.
 */
export default class BlockDiff {
  /**
   * Summary: The function shall pair old and new blocks whose raw text is equal, in order, matching the equal head and tail linearly and the middle range by LCS only when k * m <= maxCells (otherwise all its blocks count as new).
   * Summary: The method shall compare only `raw`, so a different separatorAfter makes no change.
   * @purity pure
   * @param maxCells - upper bound of the LCS table for the middle range
   * @returns ascending in both indexes
   */
  static diffBlocks(
    oldBlocks: ReadonlyArray<{ raw: string }>,
    newBlocks: ReadonlyArray<{ raw: string }>,
    maxCells: number,
  ): { oldIndex: number; newIndex: number }[] {
    const oldRaws = oldBlocks.map(({ raw }) => raw);
    const newRaws = newBlocks.map(({ raw }) => raw);
    const start = sameStartLength(oldRaws, newRaws);
    const tailLength = sameEndLength(oldRaws, newRaws, Math.min(oldRaws.length, newRaws.length) - start);
    const oldEnd = oldRaws.length - tailLength;
    const newEnd = newRaws.length - tailLength;

    const head = indexRange(0, start).map((index) => ({ oldIndex: index, newIndex: index }));
    const cells = (oldEnd - start) * (newEnd - start);
    const isMiddleComparable = cells > 0 && cells <= maxCells;
    const middle = isMiddleComparable
      ? BlockDiff._lcs(oldRaws.slice(start, oldEnd), newRaws.slice(start, newEnd)).map(({ oldIndex, newIndex }) => ({ oldIndex: start + oldIndex, newIndex: start + newIndex }))
      : [];
    const tail = indexRange(0, tailLength).map((index) => ({ oldIndex: oldEnd + index, newIndex: newEnd + index }));
    return [...head, ...middle, ...tail];
  }

  /**
   * @purity pure
   * @returns the pairs of a longest common subsequence, ascending in both indexes
   */
  static _lcs(oldRaws: string[], newRaws: string[]): { oldIndex: number; newIndex: number }[] {
    const width = newRaws.length + 1;
    // Summary: table[i * width + j] shall hold the LCS length of old [i ..) and new [j ..).
    const table = new Uint32Array((oldRaws.length + 1) * width);
    const newIndexesBack = indexRange(0, newRaws.length).reverse();
    for (const i of indexRange(0, oldRaws.length).reverse()) {
      for (const j of newIndexesBack) {
        table[i * width + j] =
          oldRaws[i] === newRaws[j]
            ? table[(i + 1) * width + j + 1] + 1
            : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
      }
    }
    const out: { oldIndex: number; newIndex: number }[] = [];
    let from = 0;
    for (const [i, oldRaw] of oldRaws.entries()) {
      // Summary: The function shall pass over the new blocks that a longest common subsequence leaves out before old block i, and stop where i pairs or is left out itself.
      const j = firstIndexIn(from, newRaws.length, (index) => oldRaw === newRaws[index] || table[(i + 1) * width + index] >= table[i * width + index + 1]);
      if (j === newRaws.length) break;
      const isPair = oldRaw === newRaws[j];
      if (isPair) out.push({ oldIndex: i, newIndex: j });
      from = isPair ? j + 1 : j;
    }
    return out;
  }
}
