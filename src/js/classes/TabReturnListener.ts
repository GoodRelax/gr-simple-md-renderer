/**
 * Spec: INV-112.
 * Summary: The class shall hear that the user comes back to the tab, and pass it on.
 * Why: One return can send both visibilitychange and focus, so the part that hears it drops what comes while it is at work (INV-112 (3)).
 */
export default class TabReturnListener {
  /**
   * @purity non-pure
   * @param win - gives the focus event
   * @param doc - gives the visibilitychange event and visibilityState
   * @param tabReturned - runs at each of the two events
   */
  constructor(win: Window, doc: Document, tabReturned: () => void) {
    /** @purity non-pure */
    doc.addEventListener("visibilitychange", () => {
      if (doc.visibilityState === "visible") tabReturned();
    });
    win.addEventListener("focus", () => tabReturned());
  }
}
