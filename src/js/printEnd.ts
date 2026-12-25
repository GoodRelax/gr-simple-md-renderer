const END_EVENTS = ["afterprint", "pointerdown", "keydown"];

/**
 * Spec: INV-116 (2)(4).
 * Summary: The function shall run the work each time a print may have ended: at its end event, and at the next press or key in the page, and return the step that ends this.
 * Why: Not every browser tells the end of a print, and a press or a key in the page shows that the print window is gone.
 * @purity non-pure
 */
export function whenPrintEnds(win: Window, work: () => void): () => void {
  for (const type of END_EVENTS) win.addEventListener(type, work, true);
  /** @purity non-pure */
  return () => {
    for (const type of END_EVENTS) win.removeEventListener(type, work, true);
  };
}
