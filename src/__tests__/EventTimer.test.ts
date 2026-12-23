import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import EventTurn from "../js/classes/EventTurn.ts";
import EventTimer, { EVENT_TIMER_STATES, eventTimerStateMachine } from "../js/classes/EventTimer.ts";
import { diagramTransitions, tableTransitions } from "./helpers/specDiagram.ts";

// Spec: 11-p, 3.3, AT-ETM.

const TIME_MS = 500;

let turn: EventTurn;
let log: string[];

beforeEach(() => {
  vi.useFakeTimers();
  turn = new EventTurn();
  log = [];
});

afterEach(() => {
  vi.useRealTimers();
});

/** Summary: The function shall return a timer that posts to its owner, as a state machine does. */
const timerOf = (options: { yieldsToMessages?: boolean } = {}) =>
  new EventTimer(turn, () => turn.add(() => turn.transit(() => void log.push("elapsed"))), options);

const start = (timer: EventTimer, limitMs = TIME_MS) => turn.run(() => timer.start(limitMs));
const stop = (timer: EventTimer) => turn.run(() => timer.stop());

describe("AT-ETM 11-p the timer of a state machine", () => {
  it("AT-ETM-01 should have the transitions of the spec's diagram", () => {
    expect(EVENT_TIMER_STATES).toEqual(["stopped", "running"]);
    expect(diagramTransitions("11-p").filter((t) => !t.startsWith("[*]")).sort()).toEqual(tableTransitions(eventTimerStateMachine).sort());
  });

  // Summary: Each row shall hold the cell, what happens in it, the state after it, how many timers of the browser run then, and when the owner hears of it (ms after the event, or null).
  const CELLS: [event: string, state: string, act: (timer: EventTimer) => void, next: string, timers: number, toldAfterMs: number | null][] = [
    ["timerStarted", "stopped", (t) => start(t), "running", 1, TIME_MS],
    ["timerStarted", "running", (t) => start(t, 2 * TIME_MS), "running", 1, 2 * TIME_MS],
    ["timerStopped", "stopped", (t) => stop(t), "stopped", 0, null],
    ["timerStopped", "running", (t) => stop(t), "stopped", 0, null],
    ["timerElapsed", "stopped", (t) => turn.run(() => t._events.post("timerElapsed")), "stopped", 0, null],
    ["timerElapsed", "running", () => void vi.advanceTimersByTime(1), "stopped", 0, 0],
  ];

  it.each(CELLS)("AT-ETM-02 should handle %s in %s as the table says", (_event, state, act, next, timers, toldAfterMs) => {
    const timer = timerOf();
    if (state === "running") {
      start(timer);
      vi.advanceTimersByTime(TIME_MS - 1);
    }
    expect(timer._currentEventTimerState).toBe(state);

    act(timer);
    expect([timer._currentEventTimerState, vi.getTimerCount()]).toEqual([next, timers]);
    if (toldAfterMs) {
      vi.advanceTimersByTime(toldAfterMs - 1);
      expect(log).toEqual([]);
      vi.advanceTimersByTime(1);
    }
    vi.advanceTimersByTime(10 * TIME_MS);
    expect(log).toEqual(toldAfterMs === null ? [] : ["elapsed"]);
  });

  it("AT-ETM-03 should take start and stop inside a transition of the owner as events after it", () => {
    const timer = timerOf();
    turn.run(() =>
      turn.add(() =>
        turn.transit(() => {
          timer.start(TIME_MS);
          timer.stop();
          timer.start(TIME_MS);
          log.push(timer._currentEventTimerState);
        }),
      ),
    );
    expect([log, timer._currentEventTimerState, vi.getTimerCount()]).toEqual([["stopped"], "running", 1]);
    vi.advanceTimersByTime(TIME_MS);
    expect(log).toEqual(["stopped", "elapsed"]);
  });

  it.each([
    [true, ["message"]],
    [false, ["elapsed", "message"]],
  ])("AT-ETM-04 should let a message that waits already come first, and be stopped by it, only with yieldsToMessages (%s)", (yieldsToMessages, expected) => {
    const timer = timerOf({ yieldsToMessages });
    start(timer);
    setTimeout(() => {
      log.push("message");
      stop(timer);
    }, TIME_MS);
    vi.advanceTimersByTime(2 * TIME_MS);
    expect([log, vi.getTimerCount()]).toEqual([expected, 0]);
  });
});
