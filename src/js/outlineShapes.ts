// Spec: 5.28.6.
// Summary: The module shall make the outlines of simple shapes, and place an outline in its box.

import { indexRange } from "./ranges.ts";

/** Summary: The type shall be one step of an outline, y down: a move, a line, a curve with one or two handles, or the end. */
export type Step = { kind: "M" | "L" | "Q" | "C" | "Z"; points: readonly number[] };

/** Summary: The type shall move a point, such as to another place or size. */
type PointMap = (x: number, y: number) => readonly [number, number];

/** @purity pure */
export const closeStep = (): Step => ({ kind: "Z", points: [] });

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
