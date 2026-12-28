// Summary: The selector shall match the elements that take the focus by Tab, and the list leaves out those under [hidden] (the help's other language) when it is made.
// Why: The summary of a <details> (the help's folded Licenses) opens and closes it, so it is listed as a focus target.
const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), details > summary, [tabindex]:not([tabindex="-1"])';

// Spec: 5.11.
// Summary: The map shall hold the element to give the focus back to when a modal closes.
const returnFocus: WeakMap<HTMLElement, HTMLElement> = new WeakMap();

// Spec: INV-89.
// Summary: When a modal closes, however it closes (a button, Esc, a click outside), it shall call its listener, and the code file dialogs answer "canceled" then.
const hideListeners: WeakMap<HTMLElement, () => void> = new WeakMap();

// Why: Only the top of the open modals (the last one) takes the keys, so Esc closes More details and leaves the help under it open.
const openModals: HTMLElement[] = [];

export default class ModalController {
  // Section: semi-pure-immutable

  /** @purity semi-pure-immutable */
  static focusables(modal: HTMLElement): HTMLElement[] {
    return [...modal.querySelectorAll(FOCUSABLE)].filter((el) => !el.closest("[hidden]")) as HTMLElement[];
  }

  /** @purity semi-pure-immutable */
  static isOpen(modal: HTMLElement): boolean {
    return modal.style.display === "block";
  }

  /** Spec: INV-144, 5.11. @purity semi-pure-mutable */
  static isAnyOpen(): boolean {
    return openModals.some((modal) => modal.isConnected && ModalController.isOpen(modal));
  }

  // Section: non-pure

  /**
   * Summary: While the modal is open, the method shall close it on Esc, the close controls and a click outside the content, keep a key without Ctrl / Cmd / Alt from the app's one-key shortcuts, and make Tab / Shift+Tab go round the modal's own controls.
   * Why: The listener runs in the capture phase on document, before the shortcuts, and other keys keep their default so Enter and Space still work on the modal's buttons.
   * @param onHide - called each time the open modal is hidden
   * @returns removes the key listener
   * @purity non-pure
   */
  static setupModal(modal: HTMLElement, closeTriggers: HTMLElement[], onHide: (() => void) | null = null): () => void {
    if (onHide) hideListeners.set(modal, onHide);
    /** @purity non-pure */
    closeTriggers.forEach((trigger) => {
      trigger.onclick = () => ModalController.hide(modal);
    });
    /** @purity non-pure */
    modal.addEventListener("click", (event) => {
      if (!(event.target as Element).closest(".modal-content"))
        ModalController.hide(modal);
    });
    /** @purity non-pure */
    const onKeydown = (event: KeyboardEvent) => {
      if (!ModalController.isOpen(modal) || openModals.at(-1) !== modal) return;
      const hasModifier = event.ctrlKey || event.metaKey || event.altKey;
      if (hasModifier) return;
      if (event.key === "Escape") {
        // Why: Hiding the top modal can expose another before its document listener runs.
        event.stopImmediatePropagation();
        event.preventDefault();
        if (!event.repeat) ModalController.hide(modal);
        return;
      }
      event.stopPropagation();
      if (event.key === "Tab") {
        event.preventDefault();
        ModalController.moveFocus(modal, event.shiftKey ? -1 : 1);
      }
    };
    document.addEventListener("keydown", onKeydown, true);
    return () => document.removeEventListener("keydown", onKeydown, true);
  }

  /** @purity non-pure */
  static moveFocus(modal: HTMLElement, step: 1 | -1) {
    const list = ModalController.focusables(modal);
    if (list.length === 0) return;
    const at = list.indexOf(document.activeElement as HTMLElement);
    const next = at < 0 ? (step > 0 ? 0 : list.length - 1) : (at + step + list.length) % list.length;
    list[next].focus();
  }

  /**
   * Summary: The method shall show the modal and move the focus to the pressed button (the help's language), else to the close button, and on hide give the focus back to opener (default: what had the focus).
   * Why: The open dialog shows itself again for the next question (INV-21 (16-g)), and then its own button has the focus, which is no place to go back to.
   * @purity non-pure
   */
  static show(modal: HTMLElement, opener: Element | null = document.activeElement) {
    const isPlaceToReturn = opener !== null && opener !== document.body && !modal.contains(opener);
    if (isPlaceToReturn) returnFocus.set(modal, opener as HTMLElement);
    modal.style.display = "block";
    if (!openModals.includes(modal)) openModals.push(modal);
    const target = (modal.querySelector('[aria-pressed="true"]:not([hidden])') ?? modal.querySelector(".close-btn")) as HTMLElement | null;
    target?.focus();
  }

  /**
   * Why: If the focus was inside the modal (or nowhere), it goes back to the opener, so it is never left in a hidden modal.
   * Summary: The method shall call the onHide (setupModal) of a modal that was open last.
   * @purity non-pure
   */
  static hide(modal: HTMLElement) {
    const wasOpen = ModalController.isOpen(modal);
    modal.style.display = "none";
    const at = openModals.indexOf(modal);
    if (at >= 0) openModals.splice(at, 1);
    const opener = returnFocus.get(modal);
    returnFocus.delete(modal);
    const active = document.activeElement;
    const focusInside = active === null || active === document.body || modal.contains(active);
    if (focusInside) {
      if (opener && opener.isConnected) opener.focus();
      else if (modal.contains(active)) (active as HTMLElement).blur();
    }
    if (wasOpen) hideListeners.get(modal)?.();
  }
}
