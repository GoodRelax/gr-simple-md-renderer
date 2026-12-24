import { displayWidth } from "./textWidth.ts";

export const GANTT_SELECTOR = 'svg[aria-roledescription="gantt"]'; // Summary: The selector shall match the one kind of diagram whose drawing takes the width of its box (5.28.2).
const HALF_WIDTH_EM = 0.53; // Summary: The number shall be the mean width of a letter in a date in Arial (a digit 0.56, a hyphen 0.33).
const FREE_PX = 2;

/** @purity semi-pure-mutable */
const placeOf = (date: Element) => Number(date.getAttribute("x"));

/**
 * Spec: 5.28.2.
 * Summary: The function shall take each date out of the axis of a Gantt chart that would cover the date kept before it; the lines of the grid stay.
 * Why: Mermaid chooses the dates by the time that the chart spans and not by its width, so on a narrow screen or paper they can cover each other.
 * Why: A chart can have a second axis at its top, whose dates stand above the same places.
 * @purity non-pure
 */
export function thinGanttDates(chart: Element) {
  const dates = [...chart.querySelectorAll(".grid .tick text")];
  const widest = Math.max(...dates.map((date) => displayWidth(date.textContent ?? "") * HALF_WIDTH_EM * Number(date.getAttribute("font-size"))));
  for (const height of new Set(dates.map((date) => date.getAttribute("y")))) {
    let free = -Infinity;
    for (const date of dates.filter((other) => other.getAttribute("y") === height)) {
      if (placeOf(date) < free) date.remove();
      else free = placeOf(date) + widest + FREE_PX;
    }
  }
}
