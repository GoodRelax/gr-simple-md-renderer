// Spec: INV-81 (2), INV-81 (5), 5.17, 3.3, 11-g.
// Summary: The loader shall run each on-demand library (mermaid, highlight.js, KaTeX, the PlantUML encoder) once, through a per-library state machine (libraryStateMachine) and a page state machine (pageStartupStateMachine) that the action checkSettled joins by sending librariesSettled.
// Why: The data block of a library arrives by reference (boot.ts keeps it) and is never looked up by its id, because a document's element with the same id would stand in for it (INV-81 (5)).
// Why: The block's text goes into a new <script> element, because the build's CSP allows its sha256 hash and has no unsafe-eval or unsafe-inline.
// Why: A library the page already provides (the dev server imports them) is used as it is, so it is not run again.
// Summary: The loader shall keep its state only in _currentLibraryStateByName (one value per library) and _currentPageStartupState, and the drawing side is the LibraryHost port (RendererOrchestrator).

import EventDispatcher from "./EventDispatcher.ts";
import EventTurn from "./EventTurn.ts";
import { DICTIONARY_NAMES, LIBRARY_NAMES, WORKER_LIBRARY_NAME } from "../libraryNames.ts";
import { cell, row, choice, selectCell } from "../stateTable.ts";
import { errorNameForLog } from "../textTransforms.ts";
import type { TableEntry, Transition } from "../stateTable.ts";
import type { Library } from "../libraryNames.ts";
import type { LibraryHost, LibraryPort, PlantUmlStepInput } from "../renderingPorts.ts";

type TransitionRow = Readonly<Record<string, TableEntry | null>>;
type TransitionTable = Readonly<Record<string, TransitionRow>>;
type LoaderInput = Partial<PlantUmlStepInput> & {
  step?: "full" | "partial" | null;
  library?: Library;
  error?: unknown;
  receiveEarlyInput?: (early: EarlyInput) => void;
};
/** Summary: The type shall hold with an event what the host drew for it (results), which its follow-up events share. */
type PageInput = { input: LoaderInput; results: Promise<unknown>[] };
type LibraryInput = PageInput & { name: string };
type Waiter = { promise: Promise<Library>; resolve: (library: Library) => void; reject: (error: Error) => void };

/**
 * Spec: INV-81 (4).
 * Summary: The value shall hold the last drop or paste made before the core ran, with lastModified null for a file whose time the launcher did not give.
 */
export type EarlyInput = {
  kind: "drop";
  file: File;
  handlePromise: Promise<FileSystemHandle | null> | null;
  launchPath?: string | null;
  lastModified?: number | null;
} | { kind: "paste"; text: string };

/**
 * Spec: INV-81 (4).
 * Summary: The port shall be what the loader reads of the receiver (boot.ts implements it).
 */
export interface LibrarySourcePort {
  /** Summary: The field shall hold the libraries whose data block is all in. */
  arrived: Set<string>;
  /** Summary: The field shall map a name to its data block. */
  data: Map<string, Element>;
  /** Summary: The field shall map a name to the library its script handed over. */
  provided: Map<string, Library>;
  onArrive: ((name: string) => void) | null;
  provide: (name: string, library: Library) => void;
  takeEarlyInput: () => EarlyInput | null;
}

const NOT_ARRIVED = "notArrived";
const ARRIVED = "arrived";
const READY = "ready";
const FAILED = "failed";

/** Spec: 11-g (1). */
export const LIBRARY_STATES = Object.freeze([NOT_ARRIVED, ARRIVED, READY, FAILED]) as string[];
/** @purity pure */
const libraryTransitions = (...cells: (TableEntry | null)[]): TransitionRow => row(LIBRARY_STATES, cells) as TransitionRow;

/** Spec: 11-g (1). */
export const libraryStateMachine = Object.freeze({
  dataArrived: libraryTransitions(choice(cell(ARRIVED, ["runLibrary"], "isShownWithout"), cell(ARRIVED, ["requestIdleTurn"]))),
  libraryRequested: libraryTransitions(
    null,
    cell(ARRIVED, ["runLibrary"]),
    cell(READY, ["handToRenderers", "redrawShownWithout"]),
    cell(FAILED, ["showFailure"]),
  ),
  idleTurnGranted: libraryTransitions(null, cell(ARRIVED, ["runLibrary"])),
  libraryRan: libraryTransitions(null, cell(READY, ["handToRenderers", "redrawShownWithout", "settleWaiters", "requestIdleTurn", "checkSettled"])),
  libraryRunFailed: libraryTransitions(null, cell(FAILED, ["logRunError", "showFailure", "settleWaiters", "requestIdleTurn", "checkSettled"])),
  parsingEnded: libraryTransitions(cell(FAILED, ["logNotArrived", "showFailure", "settleWaiters", "checkSettled"])),
}) as TransitionTable;

const RECEIVING = "receiving";
const LOADING = "loading";
const ANSWERING = "answering";
const SETTLED = "settled";

/** Spec: 11-g (2). */
export const PAGE_STARTUP_STATES = Object.freeze([RECEIVING, LOADING, ANSWERING, SETTLED]) as string[];
/** @purity pure */
const pageStartupTransitions = (...cells: (TableEntry | null)[]): TransitionRow => row(PAGE_STARTUP_STATES, cells) as TransitionRow;
const CORE_STARTED_ACTIONS = ["takeEarlyInput", "receiveEarlyInput", "requestIdleTurn"];

/**
 * Spec: 11-g (2).
 * Why: The receiver (boot.ts) handles these before the core runs; they are in
 * the table to match the spec, and the core never gets them.
 */
const RECEIVER_EVENTS = Object.freeze(new Set(["earlyInputArrived"]));

/** Spec: 11-g (2). */
export const pageStartupStateMachine = Object.freeze({
  earlyInputArrived: pageStartupTransitions(cell(RECEIVING, ["keepLastInput"])), // Summary: The receiver shall do it (RECEIVER_EVENTS), before the core runs.
  coreStarted: pageStartupTransitions(choice(cell(SETTLED, CORE_STARTED_ACTIONS, "areLibrariesSettled"), cell(LOADING, CORE_STARTED_ACTIONS))),
  librariesSettled: pageStartupTransitions(null, cell(ANSWERING, ["runWaitingPlantUml"])),
  plantUmlStepReached: pageStartupTransitions(
    null,
    cell(LOADING, ["holdPlantUml"]),
    choice(cell(ANSWERING, ["holdPlantUml"], "isConsentStep"), cell(ANSWERING, ["runPlantUmlStep"])),
    cell(SETTLED, ["runPlantUmlStep"]),
  ),
  waitingPlantUmlAnswered: pageStartupTransitions(null, null, cell(SETTLED, [])),
  blockReleased: pageStartupTransitions(null, null, null, cell(SETTLED, ["turnHeldPlantUmlToRender"])),
}) as TransitionTable;

/**
 * Spec: 11-g (1).
 * Summary: The function shall try the guards isProvided, then hasArrivedBefore (the arrival note came before the loader was made).
 * @purity semi-pure-immutable
 */
function initialLibraryState(boot: { provided: Map<string, Library>; arrived: Set<string> }, name: string): string {
  if (boot.provided.has(name)) return READY;
  if (boot.arrived.has(name)) return ARRIVED;
  return NOT_ARRIVED;
}

/** @purity non-pure */
function whenIdle(task: () => void) {
  if (typeof requestIdleCallback === "function") requestIdleCallback(() => task());
  else setTimeout(task, 0);
}

/**
 * @purity pure
 * @returns ready or failed: the library will not change any more
 */
function isFinal(state: string): boolean {
  return state === READY || state === FAILED;
}

/**
 * Spec: 11-g.
 * Summary: The host's redrawShownWithout(name, step) shall run inside the render step "full" / "partial" and return Promise<boolean> (blocks drawn again), and with null it is queued and returns null.
 * Summary: keepRender shall be a Map<theme, Set<source>> of the diagrams that wait for [Render], or null.
 * Why: A host action that throws is logged, so the loader's own actions still run.
 */
export default class LibraryLoader implements LibraryPort {
  declare boot: LibrarySourcePort;
  declare doc: Document;
  declare idle: (task: () => void) => void;
  declare adapters: Record<string, (library: Library) => Library>;
  declare _host: LibraryHost | null;
  declare _currentLibraryStateByName: Map<string, string>;
  declare _currentPageStartupState: string;
  declare _waiters: Map<string, Waiter>;
  declare _isIdleTurnRequested: boolean;
  declare _dictionaryRuns: Map<string, Promise<Library>>;
  declare _dictionaryWaits: Map<string, { run: () => void; reject: (error: Error) => void }>;
  declare _workerLibraryText: string | null;
  declare _turn: EventTurn;
  declare _libraryEvents: EventDispatcher<string, LibraryInput>;
  declare _pageEvents: EventDispatcher<string, PageInput>;

  /**
   * @param boot - window.__grsmdBoot
   * @param options - idle: runs a task when the page is idle; adapters: what makes of a library, when it has run, the one that the page uses (5.28)
   * @purity non-pure
   */
  constructor(boot: LibrarySourcePort, doc: Document = document, { idle = whenIdle, adapters = {} }: { idle?: (task: () => void) => void; adapters?: Record<string, (library: Library) => Library> } = {}) {
    this.boot = boot;
    this.doc = doc;
    this.idle = idle;
    this.adapters = adapters;
    this._host = null;
    this._currentLibraryStateByName = new Map(LIBRARY_NAMES.map((name) => [name, initialLibraryState(boot, name)]));
    this._currentPageStartupState = RECEIVING;
    // Why: get() keeps one promise per library for those who wait; it is not a state.
    this._waiters = new Map();
    // Why: requestIdleTurn keeps one reservation at a time; it is a scheduling handle, not a state.
    this._isIdleTurnRequested = false;
    // Spec: INV-115 (2).
    // Summary: The field shall hold per dictionary name the promise of its one run and the run that waits for its data to arrive ({run, reject}).
    // Why: These are promises, not states, because 11-g leaves the dictionary out.
    this._dictionaryRuns = new Map();
    this._dictionaryWaits = new Map();
    this._workerLibraryText = null; // Spec: INV-129.
    // Why: The two tables share one queue of their own, because checkSettled of one sends an event to the other and no press of the user waits for them.
    this._turn = new EventTurn();
    /** @purity non-pure */
    this._libraryEvents = new EventDispatcher(this._turn, (event, of) => {
      const { name, input, results } = of as LibraryInput;
      this._libraryStep(name, event, input, results);
    });
    /** @purity non-pure */
    this._pageEvents = new EventDispatcher(this._turn, (event, of) => {
      const { input, results } = of as PageInput;
      this._pageStep(event, input, results);
    });
    /** @purity non-pure */
    boot.onArrive = (name) => {
      if (DICTIONARY_NAMES.includes(name)) this._dictionaryArrived(name);
      else this.dispatch(name, "dataArrived");
    };
    /** @purity non-pure */
    const parsingEnded = () => {
      for (const name of LIBRARY_NAMES) this.dispatch(name, "parsingEnded");
      for (const [name, wait] of this._dictionaryWaits) {
        this._dictionaryWaits.delete(name);
        wait.reject(new Error(`${name} did not arrive`));
      }
    };
    // Why: When the loader is made after the file was parsed, DOMContentLoaded has gone already, so parsingEnded runs at once.
    if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", parsingEnded);
    else parsingEnded();
  }

  /**
   * Summary: main.ts shall connect the host before coreStarted.
   * @param host - LibraryHost
   * @purity non-pure
   */
  connect(host: LibraryHost) {
    this._host = host;
  }

  /**
   * @returns receiving | loading | answering | settled (spec 11-g (2))
   * @purity semi-pure-mutable
   */
  get currentPageStartupState(): string {
    return this._currentPageStartupState;
  }

  /**
   * @returns the page is settled: the four libraries are ready or
   *   failed, and the held PlantUML boxes have been dealt with
   * @purity semi-pure-mutable
   */
  isSettled(): boolean {
    return this._currentPageStartupState === SETTLED;
  }

  /**
   * @returns notArrived | arrived | ready | failed (spec 11-g (1))
   * @purity semi-pure-mutable
   */
  libraryState(name: string): string {
    return this._currentLibraryStateByName.get(name) as string;
  }

  /**
   * Summary: The method shall wait for nothing and run nothing.
   * @purity semi-pure-mutable
   */
  peek(name: string): Library | null {
    return this._currentLibraryStateByName.get(name) === READY ? (this.boot.provided.get(name) ?? null) : null;
  }

  /**
   * Spec: INV-129.
   * Why: The worker runs the same checked text as the page, so the file holds highlight.js once.
   * @returns null before the data arrived
   * @purity semi-pure-mutable
   */
  workerLibraryText(): string | null {
    return this._workerLibraryText ?? this.boot.data.get(WORKER_LIBRARY_NAME)?.textContent ?? null;
  }

  /**
   * Summary: The method shall return true when all of the library's data is in the page (it has arrived or is ready).
   * @purity semi-pure-mutable
   */
  isArrived(name: string): boolean {
    const state = this._currentLibraryStateByName.get(name);
    return state === ARRIVED || state === READY;
  }

  /**
   * Summary: The method shall return true for a library that never runs in this page.
   * @purity semi-pure-mutable
   */
  isFailed(name: string): boolean {
    return this._currentLibraryStateByName.get(name) === FAILED;
  }

  /**
   * Summary: The method shall send libraryRequested and return the same promise for every call, resolved when the library is ready and rejected when it failed.
   * @purity non-pure
   */
  get(name: string): Promise<Library> {
    const waiter = this._waiter(name);
    this.dispatch(name, "libraryRequested");
    return waiter.promise;
  }

  /**
   * Spec: 11-g (1).
   * Summary: The method shall handle the event, and after it the events that its actions raise (libraryRan / libraryRunFailed, librariesSettled), before it returns.
   * Why: A render step reads what the host drew right after the call; only a call from an action of the host waits in the queue until the transition that runs is over.
   * @returns true when the host drew blocks again inside the caller's render step
   * @purity non-pure
   */
  dispatch(
    name: string,
    event: string,
    input: { step?: "full" | "partial" | null; library?: Library; error?: Error } = {},
  ): Promise<boolean> {
    /** @purity non-pure */
    return this._send((results, then, failed) => this._libraryEvents.post(event, { name, input, results }, then, failed));
  }

  /**
   * Spec: 11-g (2).
   * @throws {Error} for an event the receiver handles (earlyInputArrived)
   * @purity non-pure
   */
  dispatchPage(
    event: string,
    input: Partial<PlantUmlStepInput> & { receiveEarlyInput?: (early: EarlyInput) => void } = {},
  ): Promise<boolean> {
    /** @purity non-pure */
    return this._send((results, then, failed) => this._pageEvents.post(event, { input, results }, then, failed));
  }

  // Section: internals

  /**
   * Summary: The method shall post one event as an entry of the queue, and tell when all that came from it is done whether the host drew blocks again.
   * Why: After an error it tells what was drawn until then, because the entry itself throws the error (EventTurn.run).
   * @purity non-pure
   */
  _send(post: (results: Promise<unknown>[], then: () => void, failed: () => void) => void): Promise<boolean> {
    const results: Promise<unknown>[] = [];
    /** @purity non-pure */
    let tell = () => {};
    /** @purity non-pure */
    const drawn = new Promise<boolean>((resolve) => {
      tell = () => void Promise.all(results).then((values) => resolve(values.includes(true)));
    });
    this._turn.run(() => post(results, tell, tell));
    return drawn;
  }

  /** @purity non-pure */
  _libraryStep(name: string, event: string, input: LoaderInput, results: Promise<unknown>[]) {
    const cells = libraryStateMachine[event];
    if (!cells) throw new Error(`Unknown library event: ${event}`);
    if (!this._currentLibraryStateByName.has(name)) throw new Error(`Unknown library: ${name}`);
    const next = selectCell(cells[this._currentLibraryStateByName.get(name) as string], (guard) => this._isLibraryGuardTrue(guard, name)) as Transition | null;
    if (!next) return;
    this._currentLibraryStateByName.set(name, next.to);
    for (const action of next.actions) this._runLibraryAction(action, name, input, results);
  }

  /** @purity non-pure */
  _pageStep(event: string, input: LoaderInput, results: Promise<unknown>[]) {
    const cells = pageStartupStateMachine[event];
    if (!cells) throw new Error(`Unknown page startup event: ${event}`);
    if (RECEIVER_EVENTS.has(event)) throw new Error(`${event} is handled by the receiver (boot.ts), not by the core`);
    const next = selectCell(cells[this._currentPageStartupState], (guard) => this._isPageGuardTrue(guard, input)) as Transition | null;
    if (!next) return;
    this._currentPageStartupState = next.to;
    const context = { early: null };
    for (const action of next.actions) this._runPageAction(action, input, context, results);
  }

  /** @purity semi-pure-mutable */
  _isLibraryGuardTrue(guard: string, name: string): boolean {
    if (guard === "isShownWithout") return Boolean(this._host?.isShownWithout(name));
    throw new Error(`Unknown library guard: ${guard}`);
  }

  /** @purity semi-pure-mutable */
  _isPageGuardTrue(guard: string, input: LoaderInput): boolean {
    if (guard === "areLibrariesSettled") return this._areLibrariesSettled();
    if (guard === "isConsentStep") return input.mode === "consent";
    throw new Error(`Unknown page startup guard: ${guard}`);
  }

  /** @purity semi-pure-mutable */
  _areLibrariesSettled(): boolean {
    return [...this._currentLibraryStateByName.values()].every(isFinal);
  }

  /** @purity non-pure */
  _runLibraryAction(action: string, name: string, input: LoaderInput, results: Promise<unknown>[]) {
    const host = this._host;
    switch (action) {
      case "runLibrary":
        try {
          const library = this._runScript(name);
          this._libraryEvents.post("libraryRan", { name, input: { ...input, library }, results });
        } catch (error) {
          this._libraryEvents.post("libraryRunFailed", { name, input: { ...input, error }, results });
        }
        return;
      case "requestIdleTurn":
        this._requestIdleTurn();
        return;
      case "handToRenderers":
        this._callHost(action, () => host?.handToRenderers(name, this.peek(name)));
        return;
      case "redrawShownWithout":
        if (host) results.push(this._callHost(action, () => host.redrawShownWithout(name, input.step ?? null)));
        return;
      case "showFailure":
        this._callHost(action, () => host?.showFailure(name));
        return;
      case "settleWaiters":
        this._settleWaiter(name);
        return;
      case "checkSettled":
        if (this._areLibrariesSettled()) this._pageEvents.post("librariesSettled", { input: {}, results });
        return;
      case "logRunError":
        console.error(`Library ${name} could not run:`, errorNameForLog(input.error));
        return;
      case "logNotArrived":
        console.error(`Library ${name} did not arrive before the file was parsed.`);
        return;
      default:
        throw new Error(`Unknown library action: ${action}`);
    }
  }

  /** @purity non-pure */
  _runPageAction(action: string, input: LoaderInput, context: { early: EarlyInput | null }, results: Promise<unknown>[]) {
    const host = this._host;
    switch (action) {
      case "takeEarlyInput":
        context.early = this.boot.takeEarlyInput();
        return;
      case "receiveEarlyInput":
        if (context.early) input.receiveEarlyInput?.(context.early);
        return;
      case "requestIdleTurn":
        this._requestIdleTurn();
        return;
      case "runWaitingPlantUml":
        this._callHost(action, () => host?.runWaitingPlantUml()); // Why: It is queued and never awaited here, because the caller may be a render step.
        return;
      case "holdPlantUml":
        this._callHost(action, () => host?.holdPlantUml(input as PlantUmlStepInput));
        return;
      case "runPlantUmlStep":
        if (host) results.push(this._callHost(action, () => host.runPlantUmlStep(input as PlantUmlStepInput)));
        return;
      case "turnHeldPlantUmlToRender":
        this._callHost(action, () => host?.turnHeldPlantUmlToRender());
        return;
      default:
        throw new Error(`Unknown page startup action: ${action}`);
    }
  }

  /**
   * Why: A throw or a rejection of a host action is logged, so the loader goes on
   * with its own actions and the events after them, and the page still reaches settled.
   * @returns what the host returned (false when it failed)
   * @purity non-pure
   */
  _callHost(action: string, call: () => unknown): Promise<unknown> {
    /** @purity non-pure */
    const failed = (error: unknown) => {
      console.error(`LibraryHost ${action} failed:`, errorNameForLog(error));
      return false;
    };
    try {
      return Promise.resolve(call()).catch(failed);
    } catch (error) {
      return Promise.resolve(failed(error));
    }
  }

  /**
   * Summary: The method shall run one idle turn at a time, and send idleTurnGranted for the first arrived library in LIBRARY_NAMES order (none: nothing is sent).
   * @purity non-pure
   */
  _requestIdleTurn() {
    if (this._isIdleTurnRequested) return;
    this._isIdleTurnRequested = true;
    /** @purity non-pure */
    this.idle(() => {
      this._isIdleTurnRequested = false;
      const name = LIBRARY_NAMES.find((n) => this._currentLibraryStateByName.get(n) === ARRIVED);
      if (name) this.dispatch(name, "idleTurnGranted");
    });
  }

  /**
   * Summary: The method shall make the waiter once, and settle it at once when the library is already ready or failed.
   * @purity non-pure
   */
  _waiter(name: string): Waiter {
    let waiter = this._waiters.get(name);
    if (waiter) return waiter;
    waiter = {} as Waiter;
    /** @purity non-pure */
    waiter.promise = new Promise((resolve, reject) => {
      waiter.resolve = resolve;
      waiter.reject = reject;
    });
    this._waiters.set(name, waiter);
    this._settleWaiter(name);
    return waiter;
  }

  /** @purity non-pure */
  _settleWaiter(name: string) {
    const waiter = this._waiters.get(name);
    if (!waiter) return;
    const state = this._currentLibraryStateByName.get(name);
    if (state === READY) waiter.resolve(this.peek(name) as Library);
    else if (state === FAILED) waiter.reject(new Error(`Library ${name} could not run`));
  }

  /**
   * Spec: INV-115 (2), 5.22.4.
   * Summary: The method shall run a dictionary once, when it is first needed and its data has arrived, and give this call and every later one the same failure when the data has not arrived by the end of parsing or does not run.
   * @param name - one of DICTIONARY_NAMES
   * @purity non-pure
   */
  runDictionary(name: string = DICTIONARY_NAMES[0]): Promise<Library> {
    const known = this._dictionaryRuns.get(name);
    if (known) return known;
    /** @purity non-pure */
    const promise = new Promise<Library>((resolve, reject) => {
      /** @purity non-pure */
      const run = () => {
        try {
          resolve(this.boot.provided.get(name) ?? this._runScript(name));
        } catch (error) {
          reject(error);
        }
      };
      if (this.boot.provided.has(name) || this.boot.data.has(name)) run();
      else if (this.doc.readyState !== "loading") reject(new Error(`${name} did not arrive`));
      else this._dictionaryWaits.set(name, { run, reject });
    });
    this._dictionaryRuns.set(name, promise);
    return promise;
  }

  /**
   * Summary: When a dictionary's data has arrived, the method shall start the run that waits for it.
   * @purity non-pure
   */
  _dictionaryArrived(name: string) {
    const wait = this._dictionaryWaits.get(name);
    if (!wait) return;
    this._dictionaryWaits.delete(name);
    wait.run();
  }

  /**
   * Spec: INV-81 (5).
   * Summary: The method shall drop the data block after the run.
   * Why: A document's element could have the same id, so the block is the one its arrival note handed over, never one found by id.
   * @returns the library it handed over
   * @throws {Error} no data block, or it did not hand itself over
   * @purity non-pure
   */
  _runScript(name: string): Library {
    const data = this.boot.data.get(name);
    if (!data) throw new Error(`no data block for ${name}`);
    this.boot.data.delete(name);
    data.remove();
    const code = data.textContent as string;
    if (name === WORKER_LIBRARY_NAME) this._workerLibraryText = code;
    const script = this.doc.createElement("script");
    script.textContent = code;
    this.doc.head.append(script);
    script.remove();
    const adapt = this.adapters[name];
    const provided = this.boot.provided.get(name);
    if (adapt && provided) this.boot.provide(name, adapt(provided));
    const library = this.boot.provided.get(name);
    if (!library) throw new Error(`${name} did not run (blocked by the CSP, or an error)`);
    performance.mark(`grsmd-ran-${name}`);
    return library;
  }
}
