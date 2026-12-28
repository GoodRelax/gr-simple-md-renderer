// Spec: INV-144 (8).
// Summary: The class shall cache the positions of a parent's direct element children.

export default class ChildElementIndices {
  declare _parent: Element;
  declare _indices: WeakMap<Element, number> | null;
  declare _observer: MutationObserver;

  /** Spec: INV-144 (8). @purity non-pure */
  constructor(parent: Element) {
    this._parent = parent;
    this._indices = null;
    /** Spec: INV-144 (8). @purity non-pure */
    this._observer = new MutationObserver(() => {
      this._indices = null;
    });
    this._observer.observe(parent, { childList: true });
  }

  /**
   * Spec: INV-144 (8).
   * Why: A jump can follow a redraw in the same turn, before the observer callback.
   * @purity non-pure
   */
  indexOf(child: Element): number | null {
    if (this._observer.takeRecords().length) this._indices = null;
    if (!this._indices) {
      this._indices = new WeakMap();
      for (const [index, element] of [...this._parent.children].entries()) this._indices.set(element, index);
    }
    return this._indices.get(child) ?? null;
  }
}
