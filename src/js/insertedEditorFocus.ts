/** Spec: INV-52 (64), 11-k. @purity non-pure */
export function watchInsertedEditorFocus(onFocusMoved: () => void): AbortController {
  const focus = new AbortController();
  document.addEventListener("focusin", onFocusMoved, { capture: true, signal: focus.signal });
  return focus;
}
