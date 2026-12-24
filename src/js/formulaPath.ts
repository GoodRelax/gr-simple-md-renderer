// Spec: 5.28.6.
// Summary: The module shall make outlines of lines and curves, and read those that KaTeX writes for its stretched parts (roots, braces, arrows).

import { indexRange } from "./ranges.ts";

/** Summary: The type shall be one step of an outline, y down: a move, a line, a curve with one or two handles, or the end. */
export type Step = { kind: "M" | "L" | "Q" | "C" | "Z"; points: readonly number[] };

/** Summary: The type shall move a point, such as to another place or size. */
export type PointMap = (x: number, y: number) => readonly [number, number];

/** Summary: The table shall hold how many numbers a command of KaTeX's paths takes. */
const NUMBER_COUNTS: Readonly<Record<string, number>> = Object.freeze({ m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, z: 0 });

/** @purity pure */
const closeStep = (): Step => ({ kind: "Z", points: [] });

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

/** @purity pure */
export function mapSteps(steps: readonly Step[], map: PointMap): Step[] {
  return steps.map(({ kind, points }) => ({ kind, points: indexRange(0, points.length / 2).flatMap((pair) => map(points[2 * pair], points[2 * pair + 1])) }));
}

/**
 * Summary: The function shall return the closed outline through these corners.
 * @purity pure
 */
function polygon([first, ...others]: [number, number][]): Step[] {
  return [{ kind: "M", points: first }, ...others.map((points): Step => ({ kind: "L", points })), closeStep()];
}

/** @purity pure */
export const rectangle = (left: number, top: number, width: number, height: number): Step[] =>
  polygon([
    [left, top],
    [left + width, top],
    [left + width, top + height],
    [left, top + height],
  ]);

/**
 * Summary: The function shall return a line as a thin shape.
 * @purity pure
 */
export function thickLine([x1, y1]: [number, number], [x2, y2]: [number, number], thickness: number): Step[] {
  const half = thickness / 2 / (Math.hypot(x2 - x1, y2 - y1) || 1);
  const [dx, dy] = [(y1 - y2) * half, (x2 - x1) * half];
  return polygon([
    [x1 + dx, y1 + dy],
    [x2 + dx, y2 + dy],
    [x2 - dx, y2 - dy],
    [x1 - dx, y1 - dy],
  ]);
}

/**
 * Summary: The function shall return how an SVG of KaTeX lies in its box: scaled as its preserveAspectRatio says, and cut at the left and the right side.
 * Why: What KaTeX lets stick out are straight bars of 400 em, so moving the points outside to the edge cuts them.
 * @purity pure
 */
export function placeInBox(attributes: Readonly<Record<string, string>>, width: number, height: number): PointMap {
  const [, , viewWidth, viewHeight] = attributes["viewBox"].split(" ").map(Number);
  const ratio = attributes["preserveAspectRatio"] ?? "xMidYMid";
  const [fitX, fitY] = [width / viewWidth, height / viewHeight];
  const fit = ratio.endsWith("slice") ? Math.max(fitX, fitY) : Math.min(fitX, fitY);
  const [scaleX, scaleY] = ratio === "none" ? [fitX, fitY] : [fit, fit];
  const share = ratio.startsWith("xMax") ? 1 : ratio.startsWith("xMid") ? 0.5 : 0;
  const left = (width - scaleX * viewWidth) * share;
  return (x, y) => [Math.min(Math.max(left + scaleX * x, 0), width), scaleY * y];
}
