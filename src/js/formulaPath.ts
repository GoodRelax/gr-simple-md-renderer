// Spec: 5.28.6.
// Summary: The module shall make outlines of lines and curves, and read those that KaTeX writes for its stretched parts (roots, braces, arrows).

import { indexRange } from "./ranges.ts";
import type { Step } from "./outlineShapes.ts";
import { closeStep } from "./outlineShapes.ts";

/** Summary: The table shall hold how many numbers a command of KaTeX's paths takes. */
const NUMBER_COUNTS: Readonly<Record<string, number>> = Object.freeze({ m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, z: 0 });

/** Summary: The class shall follow the commands of one path, each of which goes on from where the last one ended. */
class PathReader {
  declare steps: Step[];
  declare _at: [number, number];
  declare _start: [number, number];
  declare _handle: [number, number];

  /** @purity non-pure */
  constructor() {
    this.steps = [];
    this._at = [0, 0];
    this._start = [0, 0];
    this._handle = [0, 0]; // Summary: The field shall hold the last handle of the curve before, or the point itself after another step.
  }

  /**
   * @param command - one of NUMBER_COUNTS, small when its numbers count from the point before
   * @purity non-pure
   */
  read(command: string, given: number[]) {
    const kind = command.toLowerCase();
    const [x, y] = kind === command ? this._at : [0, 0];
    if (kind === "h") this._goTo("L", given[0] + x, this._at[1]);
    else if (kind === "v") this._goTo("L", this._at[0], given[0] + y);
    else if (kind === "z") this._close();
    else {
      const points = given.map((value, index) => value + (index % 2 === 0 ? x : y));
      if (kind === "c") this._curve(points);
      else if (kind === "s") this._curve([2 * this._at[0] - this._handle[0], 2 * this._at[1] - this._handle[1], ...points]);
      else this._goTo(kind === "m" ? "M" : "L", points[0], points[1]);
    }
  }

  /** @purity non-pure */
  _goTo(kind: "M" | "L", x: number, y: number) {
    this.steps.push({ kind, points: [x, y] });
    this._at = [x, y];
    this._handle = [x, y];
    if (kind === "M") this._start = [x, y];
  }

  /** @purity non-pure */
  _curve(points: number[]) {
    this.steps.push({ kind: "C", points });
    this._handle = [points[2], points[3]];
    this._at = [points[4], points[5]];
  }

  /** @purity non-pure */
  _close() {
    this.steps.push(closeStep());
    this._at = this._start;
    this._handle = this._start;
  }
}

/**
 * Summary: The function shall read the path data that KaTeX writes.
 * @throws {Error} the path has a command that KaTeX does not use
 * @purity pure
 */
export function readPath(data: string): Step[] {
  const reader = new PathReader();
  for (const [, command, rest] of data.matchAll(/([a-df-z])([^a-df-z]*)/gi)) {
    const numbers = (rest.match(/-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/g) ?? []).map(Number);
    const count = NUMBER_COUNTS[command.toLowerCase()];
    if (count === undefined) throw new Error("another path command");
    if (count === 0) reader.read(command, []);
    else for (const turn of indexRange(0, numbers.length / count)) reader.read(turn > 0 && command.toLowerCase() === "m" ? (command === "m" ? "l" : "L") : command, numbers.slice(turn * count, (turn + 1) * count));
  }
  return reader.steps;
}
