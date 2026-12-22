import { CONFIG } from "../config.ts";
import { cell, row, selectCell } from "../stateTable.ts";
import ModalController from "./ModalController.ts";
import type { TableEntry } from "../stateTable.ts";

const RELEASED = "released";
const PRESSING = "pressing";
const PROMPT_OPENED = "promptOpened";
/** @purity pure */
const pressTransitions = (...cells: (TableEntry | null)[]) => row([RELEASED, PRESSING, PROMPT_OPENED], cells);

/**
 * Spec: 11-n, SC-16, SC-17.
 * Why: One state in place of a yes / no field beside a timer. The time runs out in each state, because a press by a second finger does not stop the timer of the first.
 */
export const helpPressStateMachine: Readonly<Record<string, Readonly<Record<string, TableEntry | null>>>> = Object.freeze({
  pressStarted: pressTransitions(
    cell(PRESSING, ["startLongPressTimer"]),
    cell(PRESSING, ["startLongPressTimer"]),
    cell(PRESSING, ["startLongPressTimer"]),
  ),
  longPressElapsed: pressTransitions(
    cell(PROMPT_OPENED, ["openPrompt"]),
    cell(PROMPT_OPENED, ["openPrompt"]),
    cell(PROMPT_OPENED, ["openPrompt"]),
  ),
  pointerReleased: pressTransitions(
    cell(RELEASED, ["stopLongPressTimer"]),
    cell(RELEASED, ["stopLongPressTimer"]),
    // Why: The click of the same press may still come, and it must not open the help over the prompt.
    cell(PROMPT_OPENED, ["stopLongPressTimer"]),
  ),
  touchReleased: pressTransitions(
    cell(RELEASED, ["stopLongPressTimer", "openHelp"]),
    cell(RELEASED, ["stopLongPressTimer", "openHelp"]),
    cell(RELEASED, ["stopLongPressTimer"]),
  ),
  clicked: pressTransitions(
    cell(RELEASED, ["openHelp"]),
    cell(PRESSING, ["openHelp"]),
    cell(RELEASED, ["stopClick"]),
  ),
});

/**
 * Spec: 11-n, SC-16, SC-17.
 * Summary: The class shall open the help on a short press of [?] and the prompt on a long one.
 */
export default class HelpPress {
  declare helpBtn: HTMLButtonElement;
  declare helpModal: HTMLElement;
  declare promptModal: HTMLElement;
  declare _currentHelpPressState: string;
  declare _longPressTimer: number;

  /** @purity non-pure */
  constructor(helpBtn: HTMLButtonElement, helpModal: HTMLElement, promptModal: HTMLElement) {
    this.helpBtn = helpBtn;
    this.helpModal = helpModal;
    this.promptModal = promptModal;
    this._currentHelpPressState = RELEASED;
    this._longPressTimer = 0; // Summary: The field shall hold the timer of the last press; no timer has the number 0.
  }

  /**
   * Spec: 11-n.
   * @purity non-pure
   */
  listen() {
    /** @purity non-pure */
    this.helpBtn.addEventListener("mousedown", (e) => {
      if (e.button === 0) this._dispatch("pressStarted");
    });
    this.helpBtn.addEventListener("mouseup", () => this._dispatch("pointerReleased"));
    this.helpBtn.addEventListener("mouseleave", () => this._dispatch("pointerReleased"));
    this.helpBtn.addEventListener("touchstart", () => this._dispatch("pressStarted"));
    /** @purity non-pure */
    this.helpBtn.addEventListener("touchend", (e) => {
      // Why: Taken either way, because after a long press the browser's click (and the mouse events) would land on the prompt's overlay and close it.
      e.preventDefault();
      this._dispatch("touchReleased");
    });
    this.helpBtn.addEventListener("click", (e) => this._dispatch("clicked", e));
  }

  /**
   * Spec: 11-n.
   * @purity non-pure
   * @param click - what stopClick stops
   */
  _dispatch(event: string, click: MouseEvent | null = null) {
    const next = selectCell(helpPressStateMachine[event][this._currentHelpPressState], () => false); // Why: The table has no guard.
    if (!next) return;
    this._currentHelpPressState = next.to;
    for (const action of next.actions) {
      switch (action) {
        case "startLongPressTimer":
          this._longPressTimer = setTimeout(() => this._dispatch("longPressElapsed"), CONFIG.ui.longPressDuration);
          break;
        case "stopLongPressTimer":
          clearTimeout(this._longPressTimer);
          break;
        // Spec: 5.11.
        // Summary: When the help or the prompt closes, the focus shall go back to [?].
        case "openPrompt":
          ModalController.show(this.promptModal, this.helpBtn);
          break;
        case "openHelp":
          ModalController.show(this.helpModal, this.helpBtn);
          break;
        case "stopClick":
          click?.preventDefault();
          click?.stopPropagation();
          break;
      }
    }
  }
}
