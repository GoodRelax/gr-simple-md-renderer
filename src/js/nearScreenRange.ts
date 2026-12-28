// Spec: SC-44, INV-148, 5.31.
// Summary: The module shall find the lines and pieces near the screen from recorded positions.

import { firstInOrder, forEachIndex, placesOf } from "./ranges.ts";

type Change = { at: number; removed: string; inserted: string };

export type NearRange = { first: number; end: number };
export type LinePositions = {
  top: (line: number) => number;
  near: (low: number, high: number) => NearRange;
};

/** Spec: INV-148. @purity pure */
export function lineStarts(text: string): number[] {
  const starts = placesOf(text, "\n");
  forEachIndex(0, starts.length, (index) => starts[index]++);
  starts.unshift(0);
  return starts;
}

/** Spec: INV-148. @purity pure */
export function lineAt(starts: readonly number[], offset: number): number {
  return Math.max(0, firstInOrder(0, starts.length, (index) => starts[index] > offset) - 1);
}

/** Spec: INV-148. @purity pure */
export function lineEnd(starts: readonly number[], line: number, length: number): number {
  return line + 1 < starts.length ? starts[line + 1] - 1 : length;
}

/**
 * Spec: INV-148.
 * Summary: The function shall keep the starts before the edit and move the suffix by the change in length.
 * Why: A line feed at the end of the removed part belongs to the edit, including when the last line is empty.
 * @purity pure
 */
export function changedLineStarts(starts: readonly number[], change: Change): number[] {
  const { at, removed, inserted } = change;
  const first = lineAt(starts, at) + 1;
  const after = lineAt(starts, at + removed.length) + 1;
  const added = placesOf(inserted, "\n").map((offset) => at + offset + 1);
  const delta = inserted.length - removed.length;
  const next = starts.slice(0, first).concat(added, starts.slice(after));
  if (delta !== 0) forEachIndex(first + added.length, next.length, (index) => next[index] += delta);
  return next;
}

/**
 * Spec: INV-148.
 * Summary: The function shall return the items intersecting [low, high), with the end of the last item recorded too.
 * @purity pure
 */
export function nearScreenRange(count: number, position: (index: number) => number, low: number, high: number): NearRange {
  const first = firstInOrder(0, count, (index) => position(index + 1) > low);
  const end = firstInOrder(first, count, (index) => position(index) >= high);
  return { first, end };
}

/**
 * Spec: INV-148.
 * Why: The step in a browser's sum can change far down a text. A straight part has to agree at both quarter points too.
 * Why: The values are in the editor's px. The tolerance is in screen px.
 * @purity semi-pure-mutable
 */
export function recordedLinePositions(count: number, height: number, scale: number, read: (line: number) => number): LinePositions {
  const known = new Map<number, number>([[0, 0]]);
  const straight = new Set<number>();
  const checked = new Set<number>();
  const last = count - 1;
  const tolerance = 0.5 / scale;

  /** Spec: INV-148. @purity semi-pure-mutable */
  const measured = (line: number): number => {
    const saved = known.get(line);
    if (saved !== undefined) return saved;
    const value = read(line);
    known.set(line, value);
    return value;
  };

  /** Spec: INV-148. @purity semi-pure-mutable */
  const between = (from: number, to: number, line: number) =>
    measured(from) + (measured(to) - measured(from)) * (line - from) / (to - from);

  /** Spec: INV-148. @purity semi-pure-mutable */
  const fitted = (from: number, to: number, line: number, key: number): number => {
    if (line === from || line === to) return measured(line);
    const middle = (from + to) >> 1;
    if (!checked.has(key)) {
      checked.add(key);
      const probes = [(from + middle) >> 1, middle, (middle + to) >> 1];
      const agrees = probes.every((at) => Math.abs(measured(at) - between(from, to, at)) <= tolerance);
      if (agrees) straight.add(key);
    }
    if (straight.has(key)) return between(from, to, line);
    return line <= middle ? fitted(from, middle, line, key * 2) : fitted(middle, to, line, key * 2 + 1);
  };

  /** Spec: INV-148. @purity semi-pure-mutable */
  const top = (line: number): number => {
    if (line <= 0) return 0;
    if (line >= count) return measured(last) + height * (line - last);
    return fitted(0, last, line, 1);
  };
  return { top, near: (low, high) => nearScreenRange(count, top, low, high) };
}

/**
 * Spec: INV-148.
 * Why: The largest sum determines the step that a 32-bit float can still represent. The spacing is applied before CSS zoom.
 * @purity pure
 */
export function jsonSpacingPx(width: number, scale: number, length: number, minimumStep: number, maximumChange: number): number | null {
  if (!(width > 0) || !(scale > 0)) return null;
  const screenWidth = width * scale;
  const step = Math.max(minimumStep, 2 ** Math.ceil(Math.log2(screenWidth * length / 2 ** 24)));
  const nearest = Math.round(screenWidth / step) * step;
  const spacing = nearest / scale - width;
  return Math.abs(spacing) <= width * maximumChange ? spacing : null;
}
