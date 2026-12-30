// Why: The start is in a range and the end is not, so a length is end - start and ranges join without a +1.
// Why: Only this module moves an index by hand, so the bounds are written and tested once; the walks here make nothing for each step, where a generator or a string iterator makes an object for each character (3 to 7 times as slow on a long text, measured 2026-12-23).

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
 * Summary: The function shall call visit with each index of [start, end) in order.
 * @purity pure
 */
export function forEachIndex(start: number, end: number, visit: (index: number) => void): void {
  for (let index = start; index < end; index++) visit(index);
}

/**
 * Summary: The function shall return the first index of [start, end) that holds, or the end when none does.
 * @purity pure
 */
export function firstIndexIn(start: number, end: number, holds: (index: number) => boolean): number {
  for (let index = start; index < end; index++) if (holds(index)) return index;
  return Math.max(start, end);
}

/**
 * Summary: The function shall return the last index of [start, end) that holds, or start - 1 when none does (-1 for a range from 0, as in findLastIndex).
 * @purity pure
 */
export function lastIndexIn(start: number, end: number, holds: (index: number) => boolean): number {
  for (let index = end - 1; index >= start; index--) if (holds(index)) return index;
  return start - 1;
}

/**
 * Summary: The function shall halve [start, end) down to the first index that is not passed, or the end when all are.
 * Why: One probe can show that more than the middle is passed, and then the search reads no index twice.
 * @purity pure
 * @param passedFrom - returns the middle when it is not passed, else the end of the part from the middle on that is known to be passed; end is the search's present end
 */
export function halveTo(start: number, end: number, passedFrom: (middle: number, end: number) => number): number {
  let low = start;
  let high = end;
  while (low < high) {
    const middle = (low + high) >> 1;
    const passed = passedFrom(middle, high);
    if (passed > middle) low = passed;
    else high = middle;
  }
  return low;
}

/**
 * Summary: The function shall return the first index of [start, end) that holds, or the end when none does, by a binary search.
 * @purity pure
 * @param holds - once it holds for an index, it holds for all after it
 */
export function firstInOrder(start: number, end: number, holds: (index: number) => boolean): number {
  return halveTo(start, end, (middle) => (holds(middle) ? middle : middle + 1));
}

/**
 * Summary: The function shall go from start to the position next gives, again and again, and return the position where next stays or, at most, the end.
 * Why: A scanner takes steps of different lengths (an escaped character is two), so it says how far a step goes and never counts.
 * @purity pure
 * @param next - returns the position after the piece at the given one, or the given one to stop there
 */
export function walkWhile(start: number, end: number, next: (at: number) => number): number {
  let at = start;
  while (at < end) {
    const after = next(at);
    if (after <= at) return at;
    at = after;
  }
  return Math.min(at, Math.max(start, end));
}

/**
 * Summary: The function shall go from end back to the position before gives, again and again, and return the position where before stays or, at least, the start.
 * @purity pure
 * @param before - returns the start of the piece that ends at the given position, or the given one to stop there
 */
export function walkBackWhile(start: number, end: number, before: (at: number) => number): number {
  let at = end;
  while (at > start) {
    const earlier = before(at);
    if (earlier >= at) return at;
    at = earlier;
  }
  return Math.max(at, Math.min(start, end));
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

/**
 * Summary: The function shall return the total size of the items [0, end).
 * @purity pure
 */
export function sizeBefore<T>(items: ReadonlyArray<T>, end: number, sizeOf: (item: T) => number): number {
  let size = 0;
  for (let index = 0; index < end; index++) size += sizeOf(items[index]);
  return size;
}

/**
 * Summary: The function shall return how many items from the start on are the same in both lists.
 * @purity pure
 */
export function sameStartLength<T>(a: ArrayLike<T>, b: ArrayLike<T>): number {
  const limit = Math.min(a.length, b.length);
  let length = 0;
  while (length < limit && a[length] === b[length]) length++;
  return length;
}

/**
 * Why: One kind of list keeps the loop as fast as the machine allows, and a file of many MB is compared at a save.
 * @purity pure
 */
export function areSameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index++) if (a[index] !== b[index]) return false;
  return true;
}

/**
 * Summary: The function shall return how many items from the end back are the same in both lists, at most limit.
 * @purity pure
 */
export function sameEndLength<T>(a: ArrayLike<T>, b: ArrayLike<T>, limit: number): number {
  let length = 0;
  while (length < limit && a[a.length - 1 - length] === b[b.length - 1 - length]) length++;
  return length;
}

// Section: Text

// Why: Blocks compared as strings run as native code, so only the last part, up to this many chars, is compared char by char (N1).
const BLOCK_CHARS = 256;

/**
 * Why: Blocks are compared whole, doubling while they match and halving once one does not, so the work is linear in the common part with a small factor (no char loop over it).
 * @purity pure
 */
function sameTextLength(a: string, b: string, limit: number, atEnd: boolean): number {
  const blockOf = (s: string, from: number, size: number) => (atEnd ? s.slice(s.length - from - size, s.length - from) : s.slice(from, from + size));
  const charOf = (s: string, i: number) => (atEnd ? s.charCodeAt(s.length - 1 - i) : s.charCodeAt(i));
  let n = 0;
  let hi = limit; // Summary: The search shall stop at the longest length that the common part can have.
  let size = BLOCK_CHARS;
  while (hi - n > BLOCK_CHARS) {
    const m = Math.min(size, hi - n);
    if (blockOf(a, n, m) === blockOf(b, n, m)) {
      n += m;
      size = m * 2;
    } else {
      hi = n + m - 1;
      size = Math.ceil(m / 2);
    }
  }
  while (n < hi && charOf(a, n) === charOf(b, n)) n++;
  return n;
}

/**
 * Summary: The function shall return the length of the longest start that both texts have.
 * @purity pure
 */
export function sameTextStart(a: string, b: string): number {
  return sameTextLength(a, b, Math.min(a.length, b.length), false);
}

/**
 * Summary: The function shall return the length of the longest end that both texts have, at most limit.
 * @purity pure
 */
export function sameTextEnd(a: string, b: string, limit: number): number {
  return sameTextLength(a, b, limit, true);
}

/**
 * Summary: The function shall return the UTF-16 code units of a text.
 * @purity pure
 */
export function charCodesOf(text: string): Uint16Array<ArrayBuffer> {
  const codes = new Uint16Array(text.length);
  for (let index = 0; index < text.length; index++) codes[index] = text.charCodeAt(index);
  return codes;
}

/**
 * Summary: The function shall return two numbers of 32 bits into which every code unit of a text is mixed (the loop of the hash "cyrb53", in the public domain).
 * Why: With a call for each unit it takes four to eight times as long, and one diagram can ask for 500 texts of 46,000 characters (mermaidRepairs.ts; measured in three browsers, 2026-12-24).
 * @purity pure
 */
export function mixedCodesOf(text: string): [number, number] {
  let first = 0xdeadbeef;
  let second = 0x41c6ce57;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    first = Math.imul(first ^ code, 2654435761);
    second = Math.imul(second ^ code, 1597334677);
  }
  return [first, second];
}

/**
 * Summary: The function shall return the code units with the two bytes of each changed over.
 * @purity pure
 */
export function swappedBytesOf(codes: Uint16Array): Uint16Array<ArrayBuffer> {
  const swapped = new Uint16Array(codes.length);
  for (let index = 0; index < codes.length; index++) swapped[index] = ((codes[index] & 0xff) << 8) | (codes[index] >> 8);
  return swapped;
}

/**
 * Summary: The function shall call visit with each code point of a text and its index in order, where a lone surrogate is a code point of its own.
 * @purity pure
 */
export function forEachCodePoint(text: string, visit: (codePoint: number, index: number) => void): void {
  for (let index = 0; index < text.length; index++) {
    const codePoint = text.codePointAt(index) as number;
    visit(codePoint, index);
    if (codePoint > 0xffff) index++;
  }
}

/**
 * Summary: The function shall go through the places of needle in the text from an index on, in order and not overlapping.
 * @purity pure
 * @param needle - not empty
 */
export function* occurrences(text: string, needle: string, from = 0): Generator<number> {
  for (let at = text.indexOf(needle, from); at >= 0; at = text.indexOf(needle, at + needle.length)) yield at;
}

/**
 * Summary: The function shall return the places of needle that start in [start, end), in order and not overlapping.
 * Why: The whole list takes less time than occurrences, which is for a walk that may stop early.
 * @purity pure
 * @param needle - not empty
 */
export function placesOf(text: string, needle: string, start = 0, end: number = text.length): number[] {
  const places: number[] = [];
  for (let at = text.indexOf(needle, start); at >= 0 && at < end; at = text.indexOf(needle, at + needle.length)) places.push(at);
  return places;
}

/**
 * Summary: The function shall count the places of needle that start before end, not overlapping, 0 for an empty needle.
 * @purity pure
 */
export function countBefore(text: string, needle: string, end: number = text.length): number {
  if (needle === "") return 0;
  let count = 0;
  for (let at = text.indexOf(needle); at >= 0 && at < end; at = text.indexOf(needle, at + needle.length)) count++;
  return count;
}

const ASCII_CODES = 0x80;

/**
 * Summary: The function shall return the list that nextMarkIn reads: 1 at the code of each of the characters.
 * @purity pure
 * @param characters - ASCII
 */
export function marksOf(characters: string): Uint8Array {
  const marks = new Uint8Array(ASCII_CODES);
  for (const character of characters) marks[character.charCodeAt(0)] = 1;
  return marks;
}

/**
 * Summary: The function shall return the first index from start on that holds one of the marks, or the text's length when none does (start when it is past that).
 * Why: Most characters of a file mean nothing to a scanner, and passing them here costs no call for each (a quarter of the time of a walk that asks about every character of a .js file, measured 2026-12-23).
 * @purity pure
 * @param marks - from marksOf
 */
export function nextMarkIn(text: string, start: number, marks: Uint8Array): number {
  for (let index = start; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (code < ASCII_CODES && marks[code] === 1) return index;
  }
  return Math.max(start, text.length);
}

/**
 * Summary: The function shall return the end of the longest run [start, end) of marks (start when the character there is none).
 * @purity pure
 * @param marks - from marksOf
 */
export function endOfMarksIn(text: string, start: number, marks: Uint8Array): number {
  for (let index = start; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (code >= ASCII_CODES || marks[code] === 0) return index;
  }
  return Math.max(start, text.length);
}

/**
 * Summary: The function shall return the index where a line (0-based, LF text) starts, or the text's length when the text has fewer lines.
 * @purity pure
 */
export function lineStartIn(text: string, line: number): number {
  let start = 0;
  for (let passed = 0; passed < line; passed++) {
    const end = text.indexOf("\n", start);
    if (end < 0) return text.length;
    start = end + 1;
  }
  return start;
}

/**
 * Spec: INV-91.
 * Summary: The function shall return the part of a list that changed: [head, tail) of the new items in the place of [head, oldTail) of the old ones.
 * @purity pure
 */
export function changedRange<Item>(old: readonly Item[], next: readonly Item[], isSame: (a: Item, b: Item) => boolean): { head: number; tail: number; oldTail: number } {
  const longer = old.length - next.length;
  const head = endOfRun(next, 0, (item, index) => index < old.length && isSame(old[index], item));
  const first = Math.max(head, head - longer);
  const tail = startOfRun(next, next.length, (item, index) => index >= first && isSame(old[index + longer], item));
  return { head, tail, oldTail: tail + longer };
}
