/** Summary: The type shall be a piece of work in the queue, with what follows when it and all that came from it are done, or when any of them threw. */
type QueuedWork = { work: () => void; then?: () => void; failed?: () => void };

/** Why: One operation of the user makes fewer than 20 pieces, so only a loop in the program comes to this number. */
const MAX_WORKS_PER_TURN = 100;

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
  declare _workCount: number;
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
    this._workCount = 0;
    this._errors = [];
    this._isInTransition = false;
    this._endListener = null;
  }

  /**
   * Summary: The method shall run the handler of an entry (an event of the page, a timer, a promise, a message of a worker), then empty the queue, call the end listener once, and throw the first error.
   * Summary: While a turn runs already, the method shall run the handler only, and the outer turn empties the queue.
   * Why: The queue is empty before the browser gets the control back, so what needs the user's press starts within it (INV-33, INV-69), and preventDefault() still works.
   * @purity non-pure
   */
  run(handler: () => void) {
    if (this._added) {
      handler();
      return;
    }
    this._workCount = 0;
    this._errors = [];
    this._perform({ work: handler });
    if (this._endListener) this._perform({ work: this._endListener });
    const errors = this._errors;
    this._errors = []; // Why: An error can hold objects of the page, which the field would keep in memory.
    if (errors.length > 0) throw errors[0];
  }

  /**
   * Summary: The method shall queue the work right behind the piece that adds it, in the order of adding, before all that waited already, and return at once.
   * Why: Work added outside a turn would never run, so a forgotten run() shows at once.
   * @param then - runs when the work and all that came from it are done
   * @param failed - runs in place of then when any of them threw
   * @purity non-pure
   */
  add(work: () => void, then?: () => void, failed?: () => void) {
    if (this._added) {
      this._added.push({ work, then, failed });
      return;
    }
    if (!this._startsItself) throw new Error("Work was added outside a turn (EventTurn.run)");
    this._waiting.push({ work, then, failed });
    /** @purity non-pure */
    if (this._waiting.length === 1) queueMicrotask(() => this.run(() => this._added?.push(...this._waiting.splice(0))));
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
  _perform({ work, then, failed }: QueuedWork): boolean {
    const added: QueuedWork[] = [];
    this._added = added;
    let isDone = this._attempt(work);
    this._added = null;
    for (const next of added) isDone = this._performAdded(next) && isDone;
    const follower = isDone ? then : failed;
    if (!follower) return isDone;
    return this._perform({ work: follower }) && isDone;
  }

  /**
   * Summary: The method shall drop the work past the limit of a turn, with one error for all of it.
   * @purity non-pure
   */
  _performAdded(added: QueuedWork): boolean {
    this._workCount++;
    if (this._workCount <= MAX_WORKS_PER_TURN) return this._perform(added);
    if (this._workCount === MAX_WORKS_PER_TURN + 1) this._errors.push(new Error(`More than ${MAX_WORKS_PER_TURN} pieces of work in one turn`));
    return false;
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
