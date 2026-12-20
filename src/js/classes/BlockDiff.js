/**
 * Spec: 5.14.2, INV-42.
 */
export default class BlockDiff {
  /**
   * Summary: The function shall pair old and new blocks whose raw text is equal, in order, matching the equal head and tail linearly and the middle range by LCS only when k * m <= maxCells (otherwise all its blocks count as new).
   * Summary: The method shall compare only `raw`, so a different separatorAfter makes no change.
   * @purity pure
   * @param {ReadonlyArray<{raw: string}>} oldBlocks
   * @param {ReadonlyArray<{raw: string}>} newBlocks
   * @param {number} maxCells - upper bound of the LCS table for the middle range
   * @returns {{oldIndex: number, newIndex: number}[]} ascending in both indexes
   */
  static diffBlocks(oldBlocks, newBlocks, maxCells) {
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
    while (oldEnd > start && newEnd > start && oldBlocks[oldEnd - 1].raw === newBlocks[newEnd - 1].raw) {
      oldEnd--;
      newEnd--;
      tail.push({ oldIndex: oldEnd, newIndex: newEnd });
    }
    tail.reverse();

    const k = oldEnd - start;
    const m = newEnd - start;
    const middle =
      k > 0 && m > 0 && k * m <= maxCells
        ? BlockDiff._lcs(oldBlocks, newBlocks, start, oldEnd, start, newEnd)
        : [];
    return [...head, ...middle, ...tail];
  }

  /**
   * @purity pure
   * @param {ReadonlyArray<{raw: string}>} oldBlocks
   * @param {ReadonlyArray<{raw: string}>} newBlocks
   * @param {number} o0
   * @param {number} o1
   * @param {number} n0
   * @param {number} n1
   * @returns {{oldIndex: number, newIndex: number}[]}
   */
  static _lcs(oldBlocks, newBlocks, o0, o1, n0, n1) {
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
