import type ScrollMemento from "./ScrollMemento.ts";

// Spec: INV-132 (1).
// Summary: The constant shall reach one view above and one view below what is shown.
const NEAR_MARGIN = "100% 0px";

/**
 * Spec: INV-132.
 * Summary: The class shall know which of the watched elements are near what is shown, and tell its listener when one comes near.
 */
export default class NearView {
  declare scroll: ScrollMemento;
  declare _watched: WeakSet<Element>;
  declare _near: Set<Element>;
  declare _observer: IntersectionObserver;
  declare _onNear: (() => void) | null;

  /** @purity non-pure */
  constructor(scroll: ScrollMemento) {
    this.scroll = scroll;
    this._watched = new WeakSet();
    this._near = new Set();
    this._onNear = null;
    this._observer = new IntersectionObserver((entries) => this._note(entries), {
      root: scroll.isDocumentScrollUsed ? null : scroll.container,
      rootMargin: NEAR_MARGIN,
    });
  }

  // Section: semi-pure-mutable

  /**
   * Summary: The method shall return the near elements on screen, or, without one, the near element with the smallest distance to it.
   * Why: After a fast scroll the reader waits for what is on screen now, not for what went by.
   * @purity semi-pure-mutable
   */
  nearest(): Element[] {
    let nearest: Element[] = [];
    let least = Infinity;
    for (const element of this._near) {
      if (!element.isConnected) continue;
      const distance = this._distance(element);
      const isNoNearer = distance > least || (distance === least && distance > 0);
      if (isNoNearer) continue;
      if (distance < least) nearest = [];
      nearest.push(element);
      least = distance;
    }
    return nearest;
  }

  /** @purity semi-pure-mutable */
  isShown(element: Element): boolean {
    return NearView.isRendered(element) && this._distance(element) === 0;
  }

  /**
   * Why: An element in a closed details can have a size in the browsers that only skip its painting, so the size does not tell.
   * @purity semi-pure-mutable
   */
  static isRendered(element: Element): boolean {
    return typeof element.checkVisibility === "function" ? element.checkVisibility() : element.getClientRects().length > 0;
  }

  /** @purity semi-pure-mutable */
  _distance(element: Element): number {
    const { top, bottom } = element.getBoundingClientRect();
    return Math.max(0, this.scroll.shownTopEdge() - bottom, top - this.scroll.shownBottomEdge());
  }

  // Section: non-pure

  /**
   * @returns null in a browser without IntersectionObserver, where nothing is ever far
   * @purity non-pure
   */
  static create(scroll: ScrollMemento): NearView | null {
    return typeof IntersectionObserver === "function" ? new NearView(scroll) : null;
  }

  /** @purity non-pure */
  setListener(listener: () => void) {
    this._onNear = listener;
  }

  /** @purity non-pure */
  watch(element: Element) {
    this._watched.add(element);
    this._observer.observe(element);
  }

  /** @purity non-pure */
  unwatch(element: Element) {
    this._watched.delete(element);
    this._observer.unobserve(element);
    this._near.delete(element);
  }

  /**
   * Why: An element that left the page, or whose details closed, is reported as not intersecting, so it leaves the set.
   * Why: A report made before unwatch() can come after it, and the element is then no longer one that waits.
   * @purity non-pure
   */
  _note(entries: IntersectionObserverEntry[]) {
    for (const { isIntersecting, target } of entries) {
      if (isIntersecting && this._watched.has(target)) this._near.add(target);
      else this._near.delete(target);
    }
    if (this._near.size > 0) this._onNear?.();
  }
}
