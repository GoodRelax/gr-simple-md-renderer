import { clamp } from "../clamp.ts";
import type { CONFIG } from "../config.ts";
import { isImeKey } from "../keyInput.ts";

// Spec: INV-92.
// Summary: The palette shall be a small box under the [Commands] button, opened by the button or `p` and closed by Esc or a press outside (NE-13, NE-14), with the commands as buttons (fold and unfold one level of a JSON file).
// Why: It stays open after a command, so a fold can be pressed again.

/** Summary: GAP_PX shall be the room between the button and the box, and MARGIN_PX the room between the box and the window's edges. */
const GAP_PX = 4;
const MARGIN_PX = 8;

export default class CodeCommandPalette {
  declare button: HTMLButtonElement;
  declare box: HTMLElement;
  declare host: { runCommand: (command: string) => void };
  declare _returnFocus: HTMLElement | null;
  declare _onOutsidePress: (e: PointerEvent) => void;
  declare _onResize: () => void;

  /**
   * @param elements - box: the
   *   palette, filled here (fixed, under the button)
   * @param host - runCommand(command): "fold" / "unfold"
   * @param labels - CONFIG.messages.codeCommands
   * @param platform - isApple: the keys shown are Option, not Ctrl
   * @purity non-pure
   */
  constructor(
    elements: { button: HTMLButtonElement; box: HTMLElement },
    host: { runCommand: (command: string) => void },
    labels: typeof CONFIG.messages.codeCommands,
    { isApple = false }: { isApple?: boolean } = {},
  ) {
    this.button = elements.button;
    this.box = elements.box;
    this.host = host;
    this._returnFocus = null; // Summary: The field shall hold the element focused before the box opened.
    const key = isApple ? labels.modifier.apple : labels.modifier.other;
    this.box.setAttribute("role", "dialog");
    this.box.setAttribute("aria-label", labels.title);
    this.box.hidden = true;
    this.box.replaceChildren();
    for (const [command, label] of [["fold", labels.fold(key)], ["unfold", labels.unfold(key)]]) {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "code-command";
      item.dataset.command = command;
      item.textContent = label;
      this.box.append(item);
    }
    this.button.setAttribute("aria-expanded", "false");
    this._onOutsidePress = (e: PointerEvent) => this._handleOutsidePress(e);
    this._onResize = () => this._place();
    this.button.addEventListener("click", () => this.toggle());
    this.box.addEventListener("click", (e) => this._handleClick(e));
    this.box.addEventListener("keydown", (e) => this._handleKeyDown(e));
  }

  // Section: semi-pure-immutable

  /** @purity semi-pure-immutable */
  isShown() {
    return !this.box.hidden;
  }

  // Section: non-pure

  /**
   * Summary: Outside the code view of a JSON file, the method shall turn the button off and close the box.
   * @purity non-pure
   */
  setAvailable(isAvailable: boolean) {
    this.button.disabled = !isAvailable;
    if (!isAvailable) this.hide();
  }

  /**
   * @purity non-pure
   */
  toggle() {
    if (this.isShown()) this.hide({ restoreFocus: true });
    else this.show();
  }

  /**
   * @purity non-pure
   */
  show() {
    if (this.button.disabled || this.isShown()) return;
    this._returnFocus = document.activeElement as HTMLElement | null;
    this.box.hidden = false;
    this.button.setAttribute("aria-expanded", "true");
    this._place();
    document.addEventListener("pointerdown", this._onOutsidePress, true);
    window.addEventListener("resize", this._onResize);
    this.box.querySelector("button")?.focus({ preventScroll: true });
  }

  /**
   * Why: After a press outside the focus stays where that press put it, so only restoreFocus (Esc, the toggle) sends it back to where it was when the box opened.
   * @purity non-pure
   */
  hide({ restoreFocus = false }: { restoreFocus?: boolean } = {}) {
    if (!this.isShown()) return;
    this.box.hidden = true;
    this.button.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", this._onOutsidePress, true);
    window.removeEventListener("resize", this._onResize);
    const back = this._returnFocus;
    this._returnFocus = null;
    const canReturnFocus = restoreFocus && back?.isConnected && typeof back.focus === "function";
    if (canReturnFocus) back.focus({ preventScroll: true });
  }

  // Section: non-pure: internals

  /** @purity non-pure */
  _handleClick(e: MouseEvent) {
    const item = (e.target as HTMLElement).closest?.("button.code-command");
    if (item) this.host.runCommand((item as HTMLElement).dataset.command as string);
  }

  /**
   * Why: Esc closes the box and goes no further, so the document's Esc does not run.
   * Why: Esc during IME composition belongs to the IME, so the box ignores it.
   * @purity non-pure
   */
  _handleKeyDown(e: KeyboardEvent) {
    if (e.key !== "Escape" || isImeKey(e)) return;
    e.preventDefault();
    if (!e.repeat) this.hide({ restoreFocus: true });
  }

  /**
   * Why: The button toggles the box by itself, so a press on it is no outside press.
   * @purity non-pure
   */
  _handleOutsidePress(e: PointerEvent) {
    if (this.box.contains(e.target as Node | null) || this.button.contains(e.target as Node | null)) return;
    this.hide();
  }

  /**
   * @purity non-pure
   */
  _place() {
    const anchor = this.button.getBoundingClientRect();
    const width = this.box.offsetWidth;
    this.box.style.left = `${clamp(anchor.right - width, MARGIN_PX, window.innerWidth - width - MARGIN_PX)}px`;
    this.box.style.top = `${anchor.bottom + GAP_PX}px`;
  }
}
