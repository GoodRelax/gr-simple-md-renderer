import { attemptEach, throwFirst } from "../attemptEach.ts";

/** Summary: The type shall be a piece of work in the queue, with what follows when it and all that came from it are done, or when any of them, or what follows, threw. */
type QueuedWork = { work: () => void; then?: () => void; failed?: WorkFailed };

/** Summary: The function shall get the first error, and answer true when the user hears of it from there, so that run() does not throw it too. */
export type WorkFailed = (error: unknown) => unknown;

/**
 * Summary: The type shall hold what goes with an input that is offered to the parts: accept runs before the part that takes it handles it (the place for preventDefault), handled runs after that, also when it threw, and does not wait for the work that it queued, left runs when no part takes it, and a held key (isHeld) is taken without being handled.
 */
export type Press = { accept?: () => void; handled?: () => void; left?: () => void; isHeld?: boolean };

/**
 * Spec: 3.3, 5.11.
 * Summary: The function shall do the work of the part that took an input, with what goes around it.
 * @purity non-pure
 */
export function handlePress(work: () => void, { accept, handled, isHeld = false }: Press) {
  accept?.();
  if (isHeld) return;
  try {
    work();
  } finally {
    handled?.();
  }
}

/** Summary: The type shall hold how many more pieces may run. */
type Allowance = { left: number };

// Why: One operation of the user makes at most 17 pieces in the unit tests of the page (measured), so only a loop in the program comes to this number.
const MAX_WORKS_PER_TURN = 100;
// Why: What cleans up after a failure and what ends the turn must work after a loop used up the rest too, and may not loop either.
const MAX_WORKS_AFTER_FAILURE = 20;
const MAX_WORKS_AT_END = 20;

/**
 * Spec: 3.3, AT-EVQ.
 * Summary: The class shall put all that one operation of the user sets off in one queue, and run it one piece after another before the browser goes on.
 */
export default class EventTurn {
  /** Summary: The field shall hold the work added by the piece that runs now, or null while nothing runs. */
  declare _added: QueuedWork[] | null;
  /** Summary: The field shall hold what is left for the work that failed callbacks add in this turn. */
  declare _failureAllowance: Allowance;
  declare _errors: unknown[];
  declare _isInTransition: boolean;
  declare _endListener: (() => void) | null;

  /** @purity non-pure */
  constructor() {
    this._added = null;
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
    const handle = () => {
      result = handler();
    };
    this._perform({ work: handle }, { left: MAX_WORKS_PER_TURN });
    if (this._endListener) this._perform({ work: this._endListener }, { left: MAX_WORKS_AT_END });
    const errors = this._errors;
    this._errors = []; // Why: An error can hold objects of the page, which the field would keep in memory.
    throwFirst(errors, "one turn of the event queue");
    return result as Result;
  }

  /**
   * Summary: The method shall return the handler as an entry: a function that runs it in run().
   * @param failed - runs in a turn of its own, with the same arguments, after the handler or what came from it threw; the first error goes on to the caller
   * @purity non-pure
   */
  entry<Args extends unknown[], Result>(handler: (...args: Args) => Result, failed?: (...args: Args) => void): (...args: Args) => Result {
    /** @purity non-pure */
    return (...args) => {
      try {
        return this.run(() => handler(...args));
      } catch (error) {
        if (failed) throwFirst([error, ...attemptEach([() => this.run(() => failed(...args))])], "what follows a failed entry of the event queue");
        throw error;
      }
    };
  }

  /**
   * Summary: The method shall queue the work right behind the piece that adds it, in the order of adding, before all that waited already, and return at once.
   * Why: Work added outside a turn would never run, so a forgotten run() shows at once.
   * @param then - runs when the work and all that came from it are done
   * @param failed - runs once when any of them, or then, threw, or when the work was dropped (the limit of a turn)
   * @purity non-pure
   */
  add(work: () => void, then?: () => void, failed?: WorkFailed) {
    if (!this._added) throw new Error("Work was added outside a turn (EventTurn.run)");
    this._added.push({ work, then, failed });
  }

  /**
   * Summary: The method shall queue the work, and give the answer of what follows it when all that came from the work is done.
   * Why: After an error it never answers, because run() throws that error to the entry that waits.
   * @purity non-pure
   */
  answerAfter<Answer>(work: () => void, follow: () => Answer | Promise<Answer>): Promise<Answer> {
    /** @purity non-pure */
    return new Promise((resolve) => this.add(work, () => resolve(follow())));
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
   * Spec: 3.3, 5.11.
   * Summary: The method shall look an offered input up in the table of one part as a transition of its own, and run what find returns.
   * @purity non-pure
   * @param find - returns the work of the cell, or null when the state has none
   * @returns true when the part took the input
   */
  take(find: () => (() => void) | null, press: Press): boolean {
    let isTaken = false;
    /** @purity non-pure */
    this.transit(() => {
      const work = find();
      if (!work) return;
      isTaken = true;
      handlePress(work, press);
    });
    return isTaken;
  }

  /**
   * Spec: 3.3, 5.11.
   * Summary: The method shall queue an input that is offered to the parts one after another until one takes it.
   * @purity non-pure
   * @param takers - each returns true when its part took the input
   */
  offer(takers: ReadonlyArray<(press: Press) => boolean>, press: Press = {}) {
    /** @purity non-pure */
    this.add(() => {
      if (!takers.some((take) => take(press))) press.left?.();
    });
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
    const before = this._errors.length;
    let isDone = this._performWithAdded(work, allowance);
    if (isDone && then) isDone = this._performWithAdded(then, allowance);
    if (!isDone) this._performFailed(failed, before);
    return isDone;
  }

  /**
   * @param first - the index of the first error of the failed work
   * @purity non-pure
   */
  _performFailed(failed: WorkFailed | undefined, first: number) {
    if (!failed) return;
    const count = this._errors.length - first;
    let isTold = false;
    /** @purity non-pure */
    const tell = () => {
      isTold = failed(this._errors[first]) === true;
    };
    this._performWithAdded(tell, this._failureAllowance);
    if (isTold) this._errors.splice(first, count);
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
      if (allowance !== this._failureAllowance) this._performFailed(next.failed, this._errors.length - 1);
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
