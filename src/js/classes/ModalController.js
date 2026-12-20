// Summary: The selector shall match the elements that take the focus by Tab, and the list leaves out those under [hidden] (the help's other language) when it is made.
// Why: The summary of a <details> (the help's folded Licenses) opens and closes it, so it is listed as a focus target.
const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), details > summary, [tabindex]:not([tabindex="-1"])';

// Spec: 5.11.
// Summary: The map shall hold the element to give the focus back to when a modal closes.
/** @type {WeakMap<HTMLElement, HTMLElement>} */
const returnFocus = new WeakMap();

// Spec: INV-89.
// Summary: When a modal closes, however it closes (a button, Esc, a click outside), it shall call its listener, and the code file dialogs answer "canceled" then.
/** @type {WeakMap<HTMLElement, () => void>} */
const hideListeners = new WeakMap();

// Why: Only the top of the open modals (the last one) takes the keys, so Esc closes More details and leaves the help under it open.
/** @type {HTMLElement[]} */
const openModals = [];

export default class ModalController {
  /**
   * Summary: While the modal is open, the method shall close it on Esc, the close controls and a click outside the content, keep a key without Ctrl / Cmd / Alt from the app's one-key shortcuts, and make Tab / Shift+Tab go round the modal's own controls.
   * Why: The listener runs in the capture phase on document, before the shortcuts, and other keys keep their default so Enter and Space still work on the modal's buttons.
   * @param {HTMLElement} modal
   * @param {HTMLElement[]} closeTriggers
   * @param {(() => void)|null} [onHide] - called each time the open modal is hidden
   * @returns {() => void} removes the key listener
   * @purity non-pure
   */
  static setupModal(modal, closeTriggers, onHide = null) {
    if (onHide) hideListeners.set(modal, onHide);
    /** @purity non-pure */
    closeTriggers.forEach((trigger) => {
      trigger.onclick = () => ModalController.hide(modal);
    });
    /** @purity non-pure */
    modal.addEventListener("click", (event) => {
      if (!/** @type {Element} */ (event.target).closest(".modal-content"))
        ModalController.hide(modal);
    });
    /**
     * @purity non-pure
     * @param {KeyboardEvent} event
     */
    const onKeydown = (event) => {
      if (!ModalController.isOpen(modal) || openModals.at(-1) !== modal) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      event.stopPropagation();
      if (event.key === "Escape") {
        event.preventDefault();
        ModalController.hide(modal);
      } else if (event.key === "Tab") {
        event.preventDefault();
        ModalController.moveFocus(modal, event.shiftKey ? -1 : 1);
      }
    };
    document.addEventListener("keydown", onKeydown, true);
    return () => document.removeEventListener("keydown", onKeydown, true);
  }

  /**
   * @param {HTMLElement} modal
   * @returns {HTMLElement[]}
   * @purity semi-pure-immutable
   */
  static focusables(modal) {
    return /** @type {HTMLElement[]} */ ([...modal.querySelectorAll(FOCUSABLE)].filter((el) => !el.closest("[hidden]")));
  }

  /**
   * @param {HTMLElement} modal
   * @param {1|-1} step
   * @purity non-pure
   */
  static moveFocus(modal, step) {
    const list = ModalController.focusables(modal);
    if (list.length === 0) return;
    const at = list.indexOf(/** @type {HTMLElement} */ (document.activeElement));
    const next = at < 0 ? (step > 0 ? 0 : list.length - 1) : (at + step + list.length) % list.length;
    list[next].focus();
  }

  /**
   * @param {HTMLElement} modal
   * @returns {boolean}
   * @purity semi-pure-immutable
   */
  static isOpen(modal) {
    return modal.style.display === "block";
  }

  /**
   * Summary: The method shall show the modal and move the focus to the pressed button (the help's language), else to the close button, and on hide give the focus back to opener (default: what had the focus).
   * @param {HTMLElement} modal
   * @param {Element|null} [opener]
   * @purity non-pure
   */
  static show(modal, opener = document.activeElement) {
    if (opener && opener !== document.body) returnFocus.set(modal, /** @type {HTMLElement} */ (opener));
    modal.style.display = "block";
    if (!openModals.includes(modal)) openModals.push(modal);
    const target = /** @type {HTMLElement|null} */ (
      modal.querySelector('[aria-pressed="true"]:not([hidden])') ?? modal.querySelector(".close-btn"));
    target?.focus();
  }

  /**
   * Why: If the focus was inside the modal (or nowhere), it goes back to the opener, so it is never left in a hidden modal.
   * Summary: The method shall call the onHide (setupModal) of a modal that was open last.
   * @param {HTMLElement} modal
   * @purity non-pure
   */
  static hide(modal) {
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
      else if (modal.contains(active)) /** @type {HTMLElement} */ (active).blur();
    }
    if (wasOpen) hideListeners.get(modal)?.();
  }
}
