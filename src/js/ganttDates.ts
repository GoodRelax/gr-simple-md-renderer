import { displayWidth } from "./textWidth.ts";

export const GANTT_SELECTOR = 'svg[aria-roledescription="gantt"]'; // Summary: The selector shall match the one kind of diagram whose drawing takes the width of its box (5.28.2).
const HALF_WIDTH_EM = 0.53; // Summary: The number shall be the mean width of a letter in a date in Arial (a digit 0.56, a hyphen 0.33).
const FREE_PX = 2;

/**
 * Spec: 5.28.2.
 * Summary: The function shall take dates out of the axis of a Gantt chart, at even steps, until none of them covers the next one; the lines of the grid stay.
 * Why: Mermaid chooses the dates by the time that the chart spans and not by its width, so on a narrow screen or paper they can cover each other.
 * @purity non-pure
 */
export function thinGanttDates(chart: Element) {
  const dates = [...chart.querySelectorAll(".grid .tick text")];
  const places = dates.map((date) => Number(date.getAttribute("x")));
  const distance = Math.min(...places.slice(1).map((place, i) => place - places[i]));
  const widest = Math.max(...dates.map((date) => displayWidth(date.textContent ?? "") * HALF_WIDTH_EM * Number(date.getAttribute("font-size"))));
  if (!(distance > 0)) return;
  const step = Math.ceil((widest + FREE_PX) / distance);
  for (const [i, date] of dates.entries()) if (i % step !== 0) date.remove();
}
