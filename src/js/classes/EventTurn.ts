import { errorNameForLog } from "../textTransforms.ts";

/** Summary: The type shall be a piece of work in the queue, with what follows when it and all that came from it are done, or when any of them, or what follows, threw. */
type QueuedWork = { work: () => void; then?: () => void; failed?: () => void };

/** Summary: The type shall hold how many more pieces may run. */
type Allowance = { left: number };

// Why: By an estimate, one operation of the user makes fewer than 20 pieces, so only a loop in the program should come to this number.
const MAX_WORKS_PER_TURN = 100;
// Why: What cleans up after a failure and what ends the turn must work after a loop used up the rest too, and may not loop either.
const MAX_WORKS_AFTER_FAILURE = 20;
const MAX_WORKS_AT_END = 20;

/** @purity pure */
const noWork = () => {};

/**
 * Spec: 3.3, AT-EVQ.
 * Summary: The class shall put all that one operation of the user sets off in one queue, and run it one piece after another before the browser goes on.
 */
export default class EventTurn {
  declare _startsItself: boolean;
  /** Summary: The field shall hold the work added by the piece that runs now, or null while nothing runs. */
  declare _added: QueuedWork[] | null;
  /** Summary: The field shall hold the work that waits for a turn of its own (startsItself). */
  declare _waiting: QueuedWork[];
  /** Summary: The field shall hold what is left for the work that failed callbacks add in this turn. */
  declare _failureAllowance: Allowance;
  declare _errors: unknown[];
  declare _isInTransition: boolean;
  declare _endListener: (() => void) | null;

  /**
   * @param options - startsItself: work added outside a turn starts one in a microtask (for state machines that no press of the user waits for); otherwise that throws
   * @purity non-pure
   */
  constructor({ startsItself = false }: { startsItself?: boolean } = {}) {
    this._startsItself = startsItself;
    this._added = null;
    this._waiting = [];
    this._failureAllowance = { left: 0 };
    this._errors = [];
    this._isInTransition = false;
    this._endListener = null;
  }

  /**
   * Summary: The method shall run the handler of an entry (an event of the page, a timer, a promise, a message of a worker), then empty the queue, call the end listener once, write the names of all errors but the first to the console, and throw the first.
   * Summary: While a turn runs already, the method shall run the handler only, and the outer turn empties the queue.
   * Why: The queue is empty before the browser gets the control back, so what needs the user's press starts within it (INV-33, INV-69), and preventDefault() still works.
   * @purity non-pure
   * @returns what the handler returns (an async handler: its promise, and what comes after an await is an entry of its own)
   */
  run<Result>(handler: () => Result): Result {
    if (this._added) return handler();
    let result: Result | undefined;
    this._failureAllowance = { left: MAX_WORKS_AFTER_FAILURE };
    this._errors = [];
    /** @purity non-pure */
    const withWaiting = () => {
      this._added?.push(...this._waiting.splice(0)); // Why: It was added first.
      result = handler();
    };
    this._perform({ work: withWaiting }, { left: MAX_WORKS_PER_TURN });
    if (this._endListener) this._perform({ work: this._endListener }, { left: MAX_WORKS_AT_END });
    const errors = this._errors;
    this._errors = []; // Why: An error can hold objects of the page, which the field would keep in memory.
    // Spec: CON-03.
    const count = errors.length;
    for (const [index, error] of errors.slice(1).entries()) {
      const number = index + 2; // Why: The first error is the one that is thrown.
      console.error(`Error ${number} of ${count} in one turn of the event queue:`, errorNameForLog(error));
    }
    if (errors.length > 0) throw errors[0];
    return result as Result;
  }

  /**
   * Summary: The method shall return the handler as an entry: a function that runs it in run().
   * @purity non-pure
   */
  entry<Args extends unknown[], Result>(handler: (...args: Args) => Result): (...args: Args) => Result {
    return (...args) => this.run(() => handler(...args));
  }

  /**
   * Summary: The method shall queue the work right behind the piece that adds it, in the order of adding, before all that waited already, and return at once.
   * Why: Work added outside a turn would never run, so a forgotten run() shows at once.
   * @param then - runs when the work and all that came from it are done
   * @param failed - runs once when any of them, or then, threw, or when the work was dropped (the limit of a turn)
   * @purity non-pure
   */
  add(work: () => void, then?: () => void, failed?: () => void) {
    if (this._added) {
      this._added.push({ work, then, failed });
      return;
    }
    if (!this._startsItself) throw new Error("Work was added outside a turn (EventTurn.run)");
    this._waiting.push({ work, then, failed });
    if (this._waiting.length > 1) return;
    /** @purity non-pure */
    queueMicrotask(() => {
      if (this._waiting.length > 0) this.run(noWork);
    });
  }

  /**
   * Summary: The method shall run one transition of a state machine, and throw when another one is running.
   * Why: It guards run-to-completion (R4): a transition that a transition starts by a direct call would see half-changed states.
   * @purity non-pure
   */
  transit(transition: () => void) {
    this.checkBetweenTransitions("a transition");
    this._isInTransition = true;
    try {
      transition();
    } finally {
      this._isInTransition = false;
    }
  }

  /**
   * Summary: The method shall throw while a transition runs.
   * Why: A value to show is asked for at the end of an operation only, because in the middle of a transition it is of no state.
   * @param what - what was asked for, for the message
   * @purity non-pure
   */
  checkBetweenTransitions(what: string) {
    if (this._isInTransition) throw new Error(`In the middle of a transition: ${what}`);
  }

  /**
   * Summary: The method shall set what runs once at the end of each turn, when the queue is empty; the work it adds runs too.
   * @purity non-pure
   */
  setEndListener(listener: () => void) {
    this._endListener = listener;
  }

  /**
   * Summary: The method shall run a piece of work, all that comes from it, and then what follows it.
   * @returns true when nothing threw
   * @purity non-pure
   */
  _perform({ work, then, failed }: QueuedWork, allowance: Allowance): boolean {
    let isDone = this._performWithAdded(work, allowance);
    if (isDone && then) isDone = this._performWithAdded(then, allowance);
    if (!isDone) this._performFailed(failed);
    return isDone;
  }

  /** @purity non-pure */
  _performFailed(failed: (() => void) | undefined) {
    if (failed) this._performWithAdded(failed, this._failureAllowance);
  }

  /**
   * Summary: The method shall run the work, and then the work it added.
   * Summary: When the allowance is used up, the method shall drop the added work, with one error for all of it, and run its failed.
   * Why: Work dropped after a failure gets no failed any more, because that could go on for ever.
   * @returns true when nothing threw and nothing was dropped
   * @purity non-pure
   */
  _performWithAdded(work: () => void, allowance: Allowance): boolean {
    const added: QueuedWork[] = [];
    this._added = added;
    let isDone = this._attempt(work);
    this._added = null;
    for (const next of added) {
      allowance.left--;
      if (allowance.left >= 0) {
        isDone = this._perform(next, allowance) && isDone;
        continue;
      }
      isDone = false;
      if (allowance.left === -1) this._errors.push(new Error("Too many pieces of work in one turn"));
      if (allowance !== this._failureAllowance) this._performFailed(next.failed);
    }
    return isDone;
  }

  /** @purity non-pure */
  _attempt(work: () => void): boolean {
    try {
      work();
      return true;
    } catch (error) {
      this._errors.push(error);
      return false;
    }
  }
}
