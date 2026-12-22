// Why: The start is in a range and the end is not, so a length is end - start and ranges join without a +1.

/**
 * Summary: The function shall return the indexes [start, end) in order, none when end is not after start.
 * Why: The loop is faster than Array.from with a mapping function, and the text of a block is walked by index many times.
 * @purity pure
 */
export function indexRange(start: number, end: number): number[] {
  const indexes: number[] = [];
  for (let index = start; index < end; index++) indexes.push(index);
  return indexes;
}

/**
 * Summary: The function shall return the end of the longest run [start, end) of items that all hold (start when the item there does not).
 * @purity pure
 */
export function endOfRun<T>(items: ArrayLike<T>, start: number, holds: (item: T, index: number) => boolean): number {
  let end = start;
  while (end < items.length && holds(items[end], end)) end++;
  return end;
}

/**
 * Summary: The function shall return the start of the longest run [start, end) of items that all hold (end when the item before it does not).
 * @purity pure
 */
export function startOfRun<T>(items: ArrayLike<T>, end: number, holds: (item: T, index: number) => boolean): number {
  let start = end;
  while (start > 0 && holds(items[start - 1], start - 1)) start--;
  return start;
}
