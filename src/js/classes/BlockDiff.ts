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
    const head = [];
    let start = 0;
    const minLen = Math.min(oldBlocks.length, newBlocks.length);
    while (start < minLen && oldBlocks[start].raw === newBlocks[start].raw) {
      head.push({ oldIndex: start, newIndex: start });
      start++;
    }

    let oldEnd = oldBlocks.length;
    let newEnd = newBlocks.length;
    const tail = [];
    const isLastBlockSame = () => oldEnd > start && newEnd > start && oldBlocks[oldEnd - 1].raw === newBlocks[newEnd - 1].raw;
    while (isLastBlockSame()) {
      oldEnd--;
      newEnd--;
      tail.push({ oldIndex: oldEnd, newIndex: newEnd });
    }
    tail.reverse();

    const k = oldEnd - start;
    const m = newEnd - start;
    const isMiddleComparable = k > 0 && m > 0 && k * m <= maxCells;
    const middle = isMiddleComparable ? BlockDiff._lcs(oldBlocks, newBlocks, start, oldEnd, start, newEnd) : [];
    return [...head, ...middle, ...tail];
  }

  /** @purity pure */
  static _lcs(
    oldBlocks: ReadonlyArray<{ raw: string }>,
    newBlocks: ReadonlyArray<{ raw: string }>,
    o0: number,
    o1: number,
    n0: number,
    n1: number,
  ): { oldIndex: number; newIndex: number }[] {
    const k = o1 - o0;
    const m = n1 - n0;
    const width = m + 1;
    // Summary: table[i * width + j] shall hold the LCS length of old[o0 + i ..) and new[n0 + j ..).
    const table = new Uint32Array((k + 1) * width);
    for (let i = k - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        table[i * width + j] =
          oldBlocks[o0 + i].raw === newBlocks[n0 + j].raw
            ? table[(i + 1) * width + j + 1] + 1
            : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
      }
    }
    const out = [];
    let i = 0;
    let j = 0;
    while (i < k && j < m) {
      if (oldBlocks[o0 + i].raw === newBlocks[n0 + j].raw) {
        out.push({ oldIndex: o0 + i, newIndex: n0 + j });
        i++;
        j++;
      } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
        i++;
      } else {
        j++;
      }
    }
    return out;
  }
}
