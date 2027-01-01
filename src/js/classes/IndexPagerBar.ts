// Spec: INV-144 (5)(6).
// Summary: The class shall show the Index paging controls and mark or reveal the current Full entry.

import { CONFIG } from "../config.ts";
import type { PageDirection } from "../headingPager.ts";

const TEXT = CONFIG.messages.index;

/** Spec: INV-144 (5)(6). @purity non-pure */
function makeButton(id: string): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.id = id;
  return button;
}

/** Spec: INV-144 (5). @purity non-pure */
function makeEdgeButton(id: string, label: string, path: string): HTMLButtonElement {
  const button = makeButton(id);
  button.setAttribute("aria-label", label);
  button.title = label;
  button.innerHTML = `<svg aria-hidden="true" width="1em" height="1em" viewBox="0 0 16 16" fill="currentColor"><path d="${path}"/></svg>`;
  return button;
}

export default class IndexPagerBar {
  declare element: HTMLDivElement;
  declare _current: HTMLButtonElement;
  declare _previous: HTMLButtonElement;
  declare _next: HTMLButtonElement;
  declare _top: HTMLButtonElement;
  declare _bottom: HTMLButtonElement;
  declare _marked: HTMLButtonElement | null;

  /** Spec: INV-144 (5)(6). @purity non-pure */
  constructor(panel: HTMLElement, page: (direction: PageDirection) => void, goToCurrent: () => void, goToEdge: (edge: "top" | "bottom") => void) {
    this.element = document.createElement("div");
    this.element.id = "indexPager";
    this._current = makeButton("indexCurrentBtn");
    this._current.hidden = true;
    this._current.setAttribute("aria-live", "polite");
    this._current.addEventListener("click", goToCurrent);
    this._previous = makeButton("indexPrevBtn");
    this._previous.textContent = "\u25b2";
    this._previous.setAttribute("aria-label", TEXT.previousHeading);
    this._previous.title = TEXT.previousTitle;
    this._previous.addEventListener("click", /** @purity non-pure */ () => {
      if (this._previous.getAttribute("aria-disabled") !== "true") page(-1);
    });
    this._next = makeButton("indexNextBtn");
    this._next.textContent = "\u25bc";
    this._next.setAttribute("aria-label", TEXT.nextHeading);
    this._next.title = TEXT.nextTitle;
    this._next.addEventListener("click", /** @purity non-pure */ () => {
      if (this._next.getAttribute("aria-disabled") !== "true") page(1);
    });
    this._top = makeEdgeButton("indexTopBtn", TEXT.topOfDocument, "M1 2h14v2H1z M1 14l7-8 7 8z");
    this._bottom = makeEdgeButton("indexBottomBtn", TEXT.bottomOfDocument, "M1 2h14l-7 8z M1 12h14v2H1z");
    this._top.addEventListener("click", () => goToEdge("top"));
    this._bottom.addEventListener("click", () => goToEdge("bottom"));
    this._marked = null;
    this.element.append(this._current, this._top, this._previous, this._next, this._bottom);
    panel.prepend(this.element);
  }

  /** Spec: INV-144 (6). @purity non-pure */
  showCurrent(isShown: boolean) {
    this._current.hidden = !isShown;
  }

  /** Spec: INV-144. @purity non-pure */
  update(label: string | null, canGoBack: boolean, canGoNext: boolean, entry: HTMLButtonElement | null, edges: { isAtStart: boolean; isAtEnd: boolean }) {
    const currentText = label ?? TEXT.top;
    if (!this._current.hidden && this._current.textContent !== currentText) this._current.textContent = currentText;
    this._setEnabled(this._previous, canGoBack);
    this._setEnabled(this._next, canGoNext);
    this._top.classList.toggle("index-edge-dimmed", edges.isAtStart);
    this._bottom.classList.toggle("index-edge-dimmed", edges.isAtEnd);
    this.mark(entry);
  }

  /** Spec: INV-144. @purity non-pure */
  mark(entry: HTMLButtonElement | null) {
    if (entry === this._marked) return;
    this._marked?.removeAttribute("aria-current");
    this._marked = entry;
    entry?.setAttribute("aria-current", "true");
  }

  /**
   * Spec: INV-144.
   * Why: Scrolling the entry into view through the browser can move outer scroll containers too.
   * @purity non-pure
   */
  reveal(panel: HTMLElement, entry: HTMLButtonElement) {
    const top = this.element.getBoundingClientRect().bottom;
    const bottom = panel.getBoundingClientRect().top + panel.clientTop + panel.clientHeight;
    const rect = entry.getBoundingClientRect();
    if (rect.top < top) panel.scrollTop += rect.top - top;
    else if (rect.bottom > bottom) panel.scrollTop += Math.min(rect.bottom - bottom, rect.top - top);
  }

  /** Spec: INV-144. @purity non-pure */
  _setEnabled(button: HTMLButtonElement, isEnabled: boolean) {
    if (isEnabled) button.removeAttribute("aria-disabled");
    else button.setAttribute("aria-disabled", "true");
  }
}
