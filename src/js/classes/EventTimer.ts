// Spec: 11-p.

import EventDispatcher from "./EventDispatcher.ts";
import { cell, row, selectCell } from "../stateTable.ts";
import type EventTurn from "./EventTurn.ts";
import type { TableEntry, Transition } from "../stateTable.ts";

const STOPPED = "stopped";
const RUNNING = "running";

/** Spec: 11-p. */
export const EVENT_TIMER_STATES = Object.freeze([STOPPED, RUNNING]) as string[];
/** @purity pure */
const timer = (...cells: (TableEntry | null)[]) => row(EVENT_TIMER_STATES, cells);

/** Spec: 11-p. */
export const eventTimerStateMachine = Object.freeze({
  timerStarted: timer(cell(RUNNING, ["startCounting"]), cell(RUNNING, ["stopCounting", "startCounting"])),
  timerStopped: timer(null, cell(STOPPED, ["stopCounting"])),
  timerElapsed: timer(null, cell(STOPPED, ["tellOwner"])),
});
type TimerEventName = keyof typeof eventTimerStateMachine;

/**
 * Spec: 11-p, 3.3.
 * Summary: The class shall count a time for a state machine, and tell its owner once in the queue when the time is over.
 * Why: A transition only sends events to the timer, so no transition waits, and the end of the time is an entry like a key or a message (R4).
 */
export default class EventTimer {
  declare _turn: EventTurn;
  declare _onElapsed: () => void;
  declare _yieldsToMessages: boolean;
  declare _currentEventTimerState: string;
  declare _handle: ReturnType<typeof setTimeout> | undefined;
  declare _events: EventDispatcher<TimerEventName, number>;

  /**
   * @purity non-pure
   * @param turn - the queue of the owner
   * @param onElapsed - runs inside a transition of the timer, so it may only post an event of the owner or add work
   * @param options - yieldsToMessages: what waits already when the time is over comes first
   */
  constructor(turn: EventTurn, onElapsed: () => void, { yieldsToMessages = false }: { yieldsToMessages?: boolean } = {}) {
    this._turn = turn;
    this._onElapsed = onElapsed;
    this._yieldsToMessages = yieldsToMessages;
    this._currentEventTimerState = STOPPED;
    this._handle = undefined;
    /** @purity non-pure */
    this._events = new EventDispatcher(turn, (event, limitMs) => this._step(event, limitMs as number));
  }

  /**
   * Summary: The method shall count from now on, and forget a time that runs already.
   * @purity non-pure
   */
  start(limitMs: number) {
    this._events.post("timerStarted", limitMs);
  }

  /** @purity non-pure */
  stop() {
    this._events.post("timerStopped");
  }

  // Section: internals

  /** @purity non-pure */
  _step(event: TimerEventName, limitMs: number) {
    const next = selectCell(eventTimerStateMachine[event][this._currentEventTimerState], () => false) as Transition | null;
    if (!next) return;
    this._currentEventTimerState = next.to;
    for (const action of next.actions) this._runTransitionAction(action, limitMs);
  }

  /** @purity non-pure */
  _runTransitionAction(action: string, limitMs: number) {
    switch (action) {
      case "startCounting":
        this._startCounting(limitMs);
        return;
      case "stopCounting":
        clearTimeout(this._handle);
        return;
      case "tellOwner":
        this._onElapsed();
        return;
      default:
        throw new Error(`Unknown timer action: ${action}`);
    }
  }

  /**
   * Why: When the page itself was busy past the time, a message can wait in the browser already, so a second timer of 0 ms lets it come first (yieldsToMessages).
   * @purity non-pure
   */
  _startCounting(limitMs: number) {
    /** @purity non-pure */
    const elapsed = this._turn.entry(() => this._events.post("timerElapsed"));
    /** @purity non-pure */
    const yielding = () => {
      this._handle = setTimeout(elapsed, 0);
    };
    this._handle = setTimeout(this._yieldsToMessages ? yielding : elapsed, limitMs);
  }
}
