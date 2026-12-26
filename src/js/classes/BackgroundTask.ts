// Spec: INV-127, INV-128, 11-j.

import EventDispatcher from "./EventDispatcher.ts";
import EventTimer from "./EventTimer.ts";
import EventTurn from "./EventTurn.ts";
import { cell, row, selectCell } from "../stateTable.ts";
import { errorNameForLog } from "../textTransforms.ts";
import type { TableEntry, Transition } from "../stateTable.ts";
import type { ResultOf, WorkerMessage, WorkerTask } from "../backgroundTasks.ts";
import type { StartedWorker } from "../scriptWorker.ts";

/**
 * Spec: 11-j.
 * Summary: The outcome shall tell done with the whole result, tooSlow after the time limit, unavailable when no worker ran, failed when the work threw, and canceled when the caller or a later task stopped it.
 */
export type Outcome<R> = { kind: "done"; value: R } | { kind: "tooSlow" | "unavailable" | "failed" | "canceled" };

type Request = { task: WorkerTask; limitMs: number; settle: (outcome: Outcome<unknown>) => void };
type TaskInput = { request?: Request; value?: unknown };

const IDLE = "idle";
const STARTING = "starting";
const RUNNING = "running";

/** Spec: 11-j. */
export const BACKGROUND_TASK_STATES = Object.freeze([IDLE, STARTING, RUNNING]) as string[];
/** @purity pure */
const backgroundTaskTransitions = (...cells: (TableEntry | null)[]) => row(BACKGROUND_TASK_STATES, cells);
const REPLACED = ["stopWorker", "answerCanceled", "startWorker"];

/** Spec: 11-j. */
export const backgroundTaskStateMachine = Object.freeze({
  taskRequested: backgroundTaskTransitions(cell(STARTING, ["startWorker"]), cell(STARTING, REPLACED), cell(STARTING, REPLACED)),
  workerStarted: backgroundTaskTransitions(null, cell(RUNNING, ["sendTask"])),
  taskAnswered: backgroundTaskTransitions(null, null, cell(IDLE, ["stopWorker", "answerDone"])),
  taskFailed: backgroundTaskTransitions(null, null, cell(IDLE, ["stopWorker", "answerFailed"])),
  workerFailed: backgroundTaskTransitions(null, cell(IDLE, ["stopWorker", "answerUnavailable"]), cell(IDLE, ["stopWorker", "answerFailed"])),
  limitPassed: backgroundTaskTransitions(null, cell(IDLE, ["stopWorker", "answerUnavailable"]), cell(IDLE, ["stopWorker", "answerTooSlow"])),
  taskCanceled: backgroundTaskTransitions(null, cell(IDLE, ["stopWorker", "answerCanceled"]), cell(IDLE, ["stopWorker", "answerCanceled"])),
}) as Readonly<Record<string, Readonly<Record<string, TableEntry | null>>>>;

const EVENT_OF_MESSAGE = { started: "workerStarted", answered: "taskAnswered", failed: "taskFailed" } as const;

/**
 * Spec: INV-127, INV-128, 11-j.
 * Summary: The class shall run one task at a time in a Web Worker of its own, and end the worker with the task.
 * Why: JavaScript cannot stop a regular expression halfway, while a worker can be ended from outside at any time.
 */
export default class BackgroundTask {
  declare _startWorker: () => StartedWorker;
  declare _startLimitMs: number;
  declare _currentBackgroundTaskState: string;
  declare _request: Request | null;
  declare _started: StartedWorker | null;
  declare _turn: EventTurn;
  declare _limitTimer: EventTimer;
  declare _events: EventDispatcher<string, TaskInput>;

  /**
   * @purity non-pure
   * @param startWorker - throws when there is no worker
   * @param startLimitMs - a worker silent for longer counts as refused
   */
  constructor(startWorker: () => StartedWorker, startLimitMs: number) {
    this._startWorker = startWorker;
    this._startLimitMs = startLimitMs;
    this._currentBackgroundTaskState = IDLE;
    this._request = null;
    this._started = null;
    // Why: Each task has a queue of its own, because it is one component and no other one waits for its transitions.
    this._turn = new EventTurn();
    /** @purity non-pure */
    this._events = new EventDispatcher(this._turn, (event, input) => this._step(event, input ?? {}));
    // Why: When the page itself was busy past the limit, the answer already waits in the browser, so it comes first (yieldsToMessages).
    /** @purity non-pure */
    this._limitTimer = new EventTimer(this._turn, () => this._events.post("limitPassed"), { yieldsToMessages: true });
  }

  // Section: semi-pure-mutable

  /** @purity semi-pure-mutable */
  isBusy(): boolean {
    return this._currentBackgroundTaskState !== IDLE;
  }

  // Section: non-pure

  /**
   * Summary: The method shall always resolve, and cancel the task that runs now.
   * @purity non-pure
   * @param limitMs - counted from the start of the work, not of the worker
   */
  run<T extends WorkerTask>(task: T, limitMs: number): Promise<Outcome<ResultOf<T>>> {
    /** @purity non-pure */
    return new Promise((resolve) => {
      const request: Request = { task, limitMs, settle: resolve as (outcome: Outcome<unknown>) => void };
      this._dispatch("taskRequested", { request });
    });
  }

  /** @purity non-pure */
  cancel() {
    this._dispatch("taskCanceled");
  }

  // Section: non-pure: internals

  /**
   * Summary: The method shall be the entry of each event: a call, a message or an error of the worker.
   * Why: The queue is empty when it returns, because isBusy() is asked right after run().
   * @purity non-pure
   */
  _dispatch(event: string, input: TaskInput = {}) {
    /** @purity non-pure */
    this._turn.run(() => this._events.post(event, input));
  }

  /** @purity non-pure */
  _step(event: string, input: TaskInput) {
    const next = selectCell(backgroundTaskStateMachine[event][this._currentBackgroundTaskState], () => false) as Transition | null;
    if (!next) return;
    this._currentBackgroundTaskState = next.to;
    for (const action of next.actions) this._runTransitionAction(action, input);
  }

  /** @purity non-pure */
  _runTransitionAction(action: string, input: TaskInput) {
    switch (action) {
      case "startWorker":
        this._request = input.request as Request;
        this._limitTimer.start(this._startLimitMs);
        this._openWorker();
        return;
      case "sendTask":
        this._limitTimer.start((this._request as Request).limitMs);
        (this._started as StartedWorker).worker.postMessage((this._request as Request).task);
        return;
      case "stopWorker":
        this._limitTimer.stop();
        this._stopWorker();
        return;
      case "answerDone":
        this._settle({ kind: "done", value: input.value });
        return;
      case "answerFailed":
        this._settle({ kind: "failed" });
        return;
      case "answerTooSlow":
        this._settle({ kind: "tooSlow" });
        return;
      case "answerUnavailable":
        this._settle({ kind: "unavailable" });
        return;
      case "answerCanceled":
        this._settle({ kind: "canceled" });
        return;
      default:
        throw new Error(`Unknown background task action: ${action}`);
    }
  }

  /** @purity non-pure */
  _settle(outcome: Outcome<unknown>) {
    const request = this._request as Request;
    this._request = null;
    request.settle(outcome);
  }

  /**
   * Summary: The method shall end the worker and release its URL, each also when the other one throws, and only log the error.
   * Why: The answer of the task, or the start of the next one, comes after it and must not be lost (11-j).
   * @purity non-pure
   */
  _stopWorker() {
    const started = this._started;
    this._started = null;
    if (!started) return;
    const { kind } = (this._request as Request).task;
    for (const step of [() => started.worker.terminate(), started.release]) {
      try {
        step();
      } catch (error) {
        console.error(`The background worker of a "${kind}" task could not be stopped:`, errorNameForLog(error));
      }
    }
  }

  /** @purity non-pure */
  _openWorker() {
    let started: StartedWorker;
    try {
      started = this._startWorker();
    } catch {
      this._events.post("workerFailed");
      return;
    }
    this._started = started;
    // Why: A message of a worker already ended can still be on its way, and it must not answer for the next task.
    /** @purity semi-pure-mutable */
    const isCurrent = () => this._started === started;
    /** @purity non-pure */
    started.worker.onmessage = (e: MessageEvent<WorkerMessage>) => {
      if (isCurrent()) this._dispatch(EVENT_OF_MESSAGE[e.data.kind], "value" in e.data ? { value: e.data.value } : {});
    };
    /** @purity non-pure */
    started.worker.onerror = (e) => {
      e.preventDefault(); // Why: The browser would write the error to the console, and its message can hold text of the document (CON-03).
      if (isCurrent()) this._dispatch("workerFailed");
    };
  }
}
