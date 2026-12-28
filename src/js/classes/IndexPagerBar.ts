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

export default class IndexPagerBar {
  declare element: HTMLDivElement;
  declare _current: HTMLButtonElement;
  declare _previous: HTMLButtonElement;
  declare _next: HTMLButtonElement;
  declare _marked: HTMLButtonElement | null;

  /** Spec: INV-144 (5)(6). @purity non-pure */
  constructor(panel: HTMLElement, page: (direction: PageDirection) => void, goToCurrent: () => void) {
    this.element = document.createElement("div");
    this.element.id = "indexPager";
    this._current = makeButton("indexCurrentBtn");
    this._current.hidden = true;
    this._current.setAttribute("aria-live", "polite");
    this._current.addEventListener("click", goToCurrent);
    this._previous = makeButton("indexPrevBtn");
    this._previous.textContent = TEXT.previousMark;
    this._previous.setAttribute("aria-label", TEXT.previousHeading);
    this._previous.addEventListener("click", /** @purity non-pure */ () => {
      if (this._previous.getAttribute("aria-disabled") !== "true") page(-1);
    });
    this._next = makeButton("indexNextBtn");
    this._next.textContent = TEXT.nextMark;
    this._next.setAttribute("aria-label", TEXT.nextHeading);
    this._next.addEventListener("click", /** @purity non-pure */ () => {
      if (this._next.getAttribute("aria-disabled") !== "true") page(1);
    });
    this._marked = null;
    this.setPlatform(false);
    this.element.append(this._current, this._previous, this._next);
    panel.prepend(this.element);
  }

  /** Spec: INV-144. @purity non-pure */
  setPlatform(isApple: boolean) {
    this._previous.title = isApple ? TEXT.previousAppleTitle : TEXT.previousTitle;
    this._next.title = isApple ? TEXT.nextAppleTitle : TEXT.nextTitle;
  }

  /** Spec: INV-144 (6). @purity non-pure */
  showCurrent(show: boolean) {
    this._current.hidden = !show;
  }

  /** Spec: INV-144. @purity non-pure */
  update(label: string | null, canGoBack: boolean, canGoNext: boolean, entry: HTMLButtonElement | null) {
    const currentText = label ?? TEXT.top;
    if (!this._current.hidden && this._current.textContent !== currentText) this._current.textContent = currentText;
    this._setEnabled(this._previous, canGoBack);
    this._setEnabled(this._next, canGoNext);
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
  _setEnabled(button: HTMLButtonElement, enabled: boolean) {
    if (enabled) button.removeAttribute("aria-disabled");
    else button.setAttribute("aria-disabled", "true");
  }
}
