import { CONFIG } from "../config.ts";
import { cell, row, selectCell } from "../stateTable.ts";
import { isInsideBox } from "../utils.ts";
import EventDispatcher from "./EventDispatcher.ts";
import EventTimer from "./EventTimer.ts";
import ModalController from "./ModalController.ts";
import type EventTurn from "./EventTurn.ts";
import type { TableEntry } from "../stateTable.ts";
import { isPointerlessClick } from "../pointerInput.ts";

const RELEASED = "released";
const PRESSING = "pressing";
const PROMPT_OPENED = "promptOpened";
/** @purity pure */
const pressTransitions = (...cells: (TableEntry | null)[]) => row([RELEASED, PRESSING, PROMPT_OPENED], cells);

/**
 * Spec: 11-n, SC-16, SC-17.
 * Why: One state in place of a yes / no field beside a timer. Each way out of pressing stops the timer, so the prompt opens only while [?] is held.
 */
export const helpPressStateMachine: Readonly<Record<string, Readonly<Record<string, TableEntry | null>>>> = Object.freeze({
  pressStarted: pressTransitions(
    cell(PRESSING, ["startLongPressTimer"]),
    cell(PRESSING, ["startLongPressTimer"]),
    cell(PRESSING, ["startLongPressTimer"]),
  ),
  longPressElapsed: pressTransitions(null, cell(PROMPT_OPENED, ["openPrompt"]), null),
  // Why: In promptOpened the click of the same press may still come, and it must not open the help over the prompt.
  pointerReleased: pressTransitions(null, cell(RELEASED, ["stopLongPressTimer"]), null),
  touchReleased: pressTransitions(null, cell(RELEASED, ["stopLongPressTimer", "openHelp"]), cell(RELEASED, [])),
  touchCanceled: pressTransitions(null, cell(RELEASED, ["stopLongPressTimer"]), cell(RELEASED, [])),
  pointerClicked: pressTransitions(
    cell(RELEASED, ["openHelp"]),
    cell(RELEASED, ["stopLongPressTimer", "openHelp"]),
    cell(RELEASED, ["stopClick"]),
  ),
  keyClicked: pressTransitions(
    cell(RELEASED, ["openHelp"]),
    cell(RELEASED, ["stopLongPressTimer", "openHelp"]),
    cell(RELEASED, ["openHelp"]),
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
  declare turn: EventTurn;
  declare _currentHelpPressState: string;
  declare _events: EventDispatcher<string, MouseEvent>;
  declare _longPressTimer: EventTimer;

  /**
   * @purity non-pure
   * @param turn - the queue of the page
   */
  constructor(helpBtn: HTMLButtonElement, helpModal: HTMLElement, promptModal: HTMLElement, turn: EventTurn) {
    this.helpBtn = helpBtn;
    this.helpModal = helpModal;
    this.promptModal = promptModal;
    this.turn = turn;
    this._currentHelpPressState = RELEASED;
    /** @purity non-pure */
    this._events = new EventDispatcher(turn, (event, click) => this._step(event, click));
    /** @purity non-pure */
    this._longPressTimer = new EventTimer(turn, () => this._events.post("longPressElapsed"));
  }

  /**
   * Spec: 11-n.
   * @purity non-pure
   */
  listen() {
    /** @purity non-pure */
    this.helpBtn.addEventListener("mousedown", this.turn.entry((e: MouseEvent) => {
      if (e.button === 0) this._events.post("pressStarted");
    }));
    this.helpBtn.addEventListener("mouseup", this.turn.entry(() => this._events.post("pointerReleased")));
    this.helpBtn.addEventListener("mouseleave", this.turn.entry(() => this._events.post("pointerReleased")));
    this.helpBtn.addEventListener("touchstart", this.turn.entry(() => this._events.post("pressStarted")));
    /** @purity non-pure */
    this.helpBtn.addEventListener("touchend", this.turn.entry((e: TouchEvent) => {
      // Why: Taken either way, because after a long press the browser's click (and the mouse events) would land on the prompt's overlay and close it. While the page scrolls, no click follows, and the browser writes an error for a cancel it cannot do.
      if (e.cancelable) e.preventDefault();
      this._events.post("touchReleased");
    }));
    // Why: A finger has no mouseleave, so the slide off the button is seen in its moves. Nothing is prevented here, so the page scrolls without waiting (passive).
    /** @purity non-pure */
    this.helpBtn.addEventListener("touchmove", this.turn.entry((e: TouchEvent) => {
      // Why: Only the fingers that were put down on the button count; changedTouches can hold one of another place.
      const hasLeft = [...e.targetTouches].some((touch) => !isInsideBox(this.helpBtn, touch));
      if (hasLeft) this._events.post("touchCanceled");
    }), { passive: true });
    this.helpBtn.addEventListener("touchcancel", this.turn.entry(() => this._events.post("touchCanceled")));
    this.helpBtn.addEventListener("click", this.turn.entry((e: MouseEvent) => this._events.post(isPointerlessClick(e) ? "keyClicked" : "pointerClicked", e)));
  }

  /**
   * Spec: 11-n.
   * @purity non-pure
   * @param click - what stopClick stops
   */
  _step(event: string, click: MouseEvent | null) {
    const next = selectCell(helpPressStateMachine[event][this._currentHelpPressState], () => false); // Why: The table has no guard.
    if (!next) return;
    this._currentHelpPressState = next.to;
    for (const action of next.actions) this._runTransitionAction(action, click);
  }

  /** @purity non-pure */
  _runTransitionAction(action: string, click: MouseEvent | null) {
    switch (action) {
      case "startLongPressTimer":
        this._longPressTimer.start(CONFIG.ui.longPressDuration);
        break;
      case "stopLongPressTimer":
        this._longPressTimer.stop();
        break;
      case "openPrompt":
        this._open(this.promptModal);
        break;
      case "openHelp":
        this._open(this.helpModal);
        break;
      case "stopClick":
        click?.preventDefault();
        click?.stopPropagation();
        break;
      default:
        throw new Error(`Unknown help press action: ${action}`);
    }
  }

  /**
   * Spec: 5.11.
   * Summary: The method shall show the window, whose focus goes back to [?] when it closes.
   * Why: It moves the focus, and other state machines take events from that, so it runs after the transition.
   * @purity non-pure
   */
  _open(modal: HTMLElement) {
    /** @purity non-pure */
    this.turn.add(() => ModalController.show(modal, this.helpBtn));
  }
}
