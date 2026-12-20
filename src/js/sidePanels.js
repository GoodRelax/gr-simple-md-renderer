// Spec: INV-77 (6), INV-80 (8), FS-15.
// Why: ScrollMemento knows whether #preview or the page scrolls, so it tells where the right edge of what is shown is.

/** Summary: The constant shall hold the least room in pixels between the panels and the edges of what is shown. */
const EDGE_MARGIN_PX = 8;

/**
 * @purity non-pure
 * @param {HTMLElement} column
 * @param {import("./classes/ScrollMemento.js").default} scrollMemento
 */
export function placeSidePanels(column, scrollMemento) {
  const top = scrollMemento.shownTop() + EDGE_MARGIN_PX / 2;
  column.style.top = `${top}px`;
  column.style.right = `${window.innerWidth - scrollMemento.shownRight() + EDGE_MARGIN_PX}px`;
  column.style.maxHeight = `${Math.max(window.innerHeight - top - EDGE_MARGIN_PX, 0)}px`;
}
