import { describe, it, expect, vi, afterEach } from "vitest";
import { JSDOM } from "jsdom";
import { installBoot } from "../js/boot.ts";
import LibraryLoader, { libraryStateMachine } from "../js/classes/LibraryLoader.ts";
import { PAGE_STARTUP_STATES, pageStartupStateMachine } from "../js/pageStartupTransitions.ts";
import { LIBRARY_NAMES } from "../js/libraryNames.ts";
import { fakeBoot } from "./helpers/fakeBoot.ts";
import { diagramTransitions, tableTransitions } from "./helpers/specDiagram.ts";
import type { Library } from "../js/libraryNames.ts";
import type { DiagramSendingPort, LibraryHost } from "../js/renderingPorts.ts";
import type { EarlyInput } from "../js/classes/LibraryLoader.ts";
import type { MockInstance } from "vitest";
import { LIBRARY_STATES } from "../js/libraryStates.ts";

// Spec: 11-g.
// Why: Every cell of the library table (6 events x 4 states, with the guard's two branches) and of the page table (6 events x 4 states, with the two guards' branches) is reached (owner rulings AQ2, AQ7).

type LoaderInput = NonNullable<Parameters<LibraryLoader["dispatch"]>[2]> & NonNullable<Parameters<LibraryLoader["dispatchPage"]>[1]>;

const LIB = "katex";
const STEP: LoaderInput = { step: "partial" };

/** Summary: The type shall be a cell of the spec table: the next state and the actions, or null for "-". */
type ExpectedCell = [to: string, actions: string[]] | null;
/** Summary: The type shall hold what loaderIn sets up, and the mode of a PlantUML step. */
type LoaderOptions = { shown?: boolean; othersFinal?: boolean; page?: string; libsFinal?: boolean; mode?: string };
/** Summary: The type shall be one step that the loader took. */
type TraceStep = { machine: "library" | "page"; name?: string; event: string; from: string; to?: string; actions: string[] };
type LoaderContext = ReturnType<typeof loaderIn>;

/** Why: This is the spec table 11-g (1), written out again: [to, actions] or null ("-"). */
const LIBRARY_TABLE: Record<string, Record<string, ExpectedCell | { shown: ExpectedCell; notShown: ExpectedCell }>> = {
  dataArrived: {
    notArrived: { shown: ["arrived", ["runLibrary"]], notShown: ["arrived", ["requestIdleTurn"]] },
    arrived: null,
    ready: null,
    failed: null,
  },
  libraryRequested: {
    notArrived: null,
    arrived: ["arrived", ["runLibrary"]],
    ready: ["ready", ["handToRenderers", "redrawShownWithout"]],
    failed: ["failed", ["showFailure"]],
  },
  idleTurnGranted: { notArrived: null, arrived: ["arrived", ["runLibrary"]], ready: null, failed: null },
  libraryRan: {
    notArrived: null,
    arrived: ["ready", ["handToRenderers", "redrawShownWithout", "settleWaiters", "requestIdleTurn", "checkSettled"]],
    ready: null,
    failed: null,
  },
  libraryRunFailed: {
    notArrived: null,
    arrived: ["failed", ["logRunError", "showFailure", "settleWaiters", "requestIdleTurn", "checkSettled"]],
    ready: null,
    failed: null,
  },
  parsingEnded: {
    notArrived: ["failed", ["logNotArrived", "showFailure", "settleWaiters", "checkSettled"]],
    arrived: null,
    ready: null,
    failed: null,
  },
};

const CORE: string[] = ["takeEarlyInput", "receiveEarlyInput", "requestIdleTurn"];
/** Why: This is the spec table 11-g (2), written out again: [to, actions], null ("-"), or the branches of a guard: {label: [[to, actions], test options]}. */
const PAGE_TABLE: Record<string, Record<string, ExpectedCell | Record<string, [expected: ExpectedCell, options: LoaderOptions]>>> = {
  earlyInputArrived: { receiving: ["receiving", ["keepLastInput"]], loading: null, answering: null, settled: null },
  coreStarted: {
    receiving: {
      areLibrariesSettled: [["settled", CORE], { libsFinal: true }],
      else: [["loading", CORE], { libsFinal: false }],
    },
    loading: null,
    answering: null,
    settled: null,
  },
  librariesSettled: { receiving: null, loading: ["answering", ["runWaitingPlantUml"]], answering: null, settled: null },
  plantUmlStepReached: {
    receiving: null,
    loading: ["loading", ["holdPlantUml"]],
    answering: {
      isConsentStep: [["answering", ["holdPlantUml"]], { mode: "consent" }],
      else: [["answering", ["runPlantUmlStep"]], { mode: "placeholder" }],
    },
    settled: ["settled", ["runPlantUmlStep"]],
  },
  waitingPlantUmlAnswered: { receiving: null, loading: null, answering: ["settled", []], settled: null },
  blockReleased: { receiving: null, loading: null, answering: null, settled: ["settled", ["turnHeldPlantUmlToRender"]] },
};

const LIB_OBJECT = { name: LIB };

/** Summary: The function shall return a loader with katex in `state`, the other libraries ready (othersFinal) or notArrived, the page in `page`, a host made of spies and the idle turns kept. */
function loaderIn(state: string, { shown = false, othersFinal = true, page = "loading", libsFinal }: LoaderOptions = {}) {
  const doc = document.implementation.createHTMLDocument("");
  const boot = fakeBoot();
  const idle: (() => void)[] = [];
  const loader = new LibraryLoader(boot, doc, { idle: (task) => idle.push(task) });
  const host = {
    isShownWithout: vi.fn(() => shown),
    handToRenderers: vi.fn(),
    redrawShownWithout: vi.fn(),
    showFailure: vi.fn(),
    holdPlantUml: vi.fn(),
    runPlantUmlStep: vi.fn(),
    runWaitingPlantUml: vi.fn(),
    turnHeldPlantUmlToRender: vi.fn(),
  };
  loader.connect(host, host);
  for (const name of LIBRARY_NAMES) {
    if (name !== LIB) loader._currentLibraryStateByName.set(name, (libsFinal ?? othersFinal) ? "ready" : "notArrived");
  }
  loader._currentLibraryStateByName.set(LIB, libsFinal === undefined ? state : libsFinal ? "ready" : "notArrived");
  if (state === "arrived" || state === "ready") boot.provided.set(LIB, LIB_OBJECT as unknown as Library);
  if (state === "arrived") {
    const data = doc.createElement("script");
    data.type = "text/plain";
    doc.body.append(data);
    boot.data.set(LIB, data);
  }
  loader._currentPageStartupState = page;
  const trace: TraceStep[] = [];
  const libraryStep = loader._libraryStep.bind(loader);
  const pageStep = loader._pageStep.bind(loader);
  const libraryAction = loader._runLibraryAction.bind(loader);
  const pageAction = loader._runPageAction.bind(loader);
  vi.spyOn(loader, "_libraryStep").mockImplementation((name, event, ...rest) => {
    const record: TraceStep = { machine: "library", name, event, from: loader.libraryState(name), actions: [] };
    trace.push(record);
    libraryStep(name, event, ...rest);
    record.to = loader.libraryState(name);
  });
  vi.spyOn(loader, "_pageStep").mockImplementation((event, ...rest) => {
    const record: TraceStep = { machine: "page", event, from: loader.currentPageStartupState, actions: [] };
    trace.push(record);
    pageStep(event, ...rest);
    record.to = loader.currentPageStartupState;
  });
  vi.spyOn(loader, "_runLibraryAction").mockImplementation((action, ...rest) => {
    (trace.at(-1) as TraceStep).actions.push(action);
    return libraryAction(action, ...rest);
  });
  vi.spyOn(loader, "_runPageAction").mockImplementation((action, ...rest) => {
    (trace.at(-1) as TraceStep).actions.push(action);
    return pageAction(action, ...rest);
  });
  return { loader, boot, host, idle, trace };
}

/** Why: Each library action is checked as it shows outside the table. */
async function checkLibraryAction(action: string, { loader, boot, host, idle, trace, errors, waiter }: LoaderContext & { errors: MockInstance; waiter: Promise<unknown> }) {
  switch (action) {
    case "runLibrary":
      expect(boot.data.has(LIB)).toBe(false); // Why: The block ran and left.
      expect(trace[1]).toMatchObject({ machine: "library", event: "libraryRan" }); // Why: This comes after the step, not nested in it.
      break;
    case "requestIdleTurn":
      expect(idle.length).toBe(1);
      break;
    case "handToRenderers":
      expect(host.handToRenderers).toHaveBeenCalledWith(LIB, LIB_OBJECT);
      break;
    case "redrawShownWithout":
      expect(host.redrawShownWithout).toHaveBeenCalledWith(LIB, "partial");
      break;
    case "showFailure":
      expect(host.showFailure).toHaveBeenCalledWith(LIB);
      break;
    case "settleWaiters":
      if (loader.libraryState(LIB) === "ready") await expect(waiter).resolves.toBe(LIB_OBJECT);
      else await expect(waiter).rejects.toThrow(/katex could not run/);
      break;
    case "checkSettled":
      // Why: The other three are ready, so the page goes on to answering (the held PlantUML boxes).
      expect(trace.some((t) => t.machine === "page" && t.event === "librariesSettled")).toBe(true);
      expect(loader.currentPageStartupState).toBe("answering");
      expect(host.runWaitingPlantUml).toHaveBeenCalledTimes(1);
      break;
    case "logRunError":
    case "logNotArrived":
      expect(errors).toHaveBeenCalledTimes(1);
      break;
    default:
      throw new Error(`no check for ${action}`);
  }
}

const libraryCells: [event: string, state: string, guard: string, expected: ExpectedCell, options: LoaderOptions][] = [];
for (const [event, byState] of Object.entries(LIBRARY_TABLE)) {
  for (const state of LIBRARY_STATES) {
    const entry = byState[state];
    if (entry && !Array.isArray(entry)) {
      libraryCells.push([event, state, "isShownWithout", entry.shown, { shown: true }]);
      libraryCells.push([event, state, "else", entry.notShown, { shown: false }]);
    } else {
      libraryCells.push([event, state, "", entry, {}]);
    }
  }
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AT-LSM library state machine (spec 11-g (1), INV-81 (2), owner ruling AQ2)", () => {
  it("AT-LSM-01 (INV-81) should give the table 6 events x 4 states: 24 cells, 25 with the guard's two branches", () => {
    expect(Object.keys(libraryStateMachine)).toEqual(Object.keys(LIBRARY_TABLE));
    for (const byState of Object.values(libraryStateMachine)) expect(Object.keys(byState)).toEqual(LIBRARY_STATES);
    expect(libraryCells).toHaveLength(25);
  });

  it.each(libraryCells)("AT-LSM-02 (INV-81) should do what the cell of the spec table says for %s in %s %s", async (event, state, _guard, expected, options) => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    // Why: The input of libraryRunFailed carries the error, and that of libraryRan the library.
    const input: LoaderInput = event === "libraryRunFailed" ? { ...STEP, error: new Error("blocked") } : event === "libraryRan" ? { ...STEP, library: LIB_OBJECT as unknown as Library } : STEP;
    // Why: For libraryRunFailed and parsingEnded the library does not hand itself over.
    const ctx = loaderIn(state, options);
    if (event === "libraryRunFailed") ctx.boot.provided.delete(LIB);
    if (event === "libraryRan" && state === "arrived") ctx.boot.data.delete(LIB);
    if (event === "dataArrived" && state === "notArrived") {
      ctx.boot.data.set(LIB, document.createElement("script")); // Why: The block is in when its note runs.
      ctx.boot.provided.set(LIB, LIB_OBJECT as unknown as Library);
    }
    const waiter = ctx.loader._waiter(LIB).promise;
    waiter.catch(() => {});
    ctx.loader.dispatch(LIB, event, input);
    const first = ctx.trace[0];
    if (!expected) {
      expect(first).toMatchObject({ event, from: state, to: state, actions: [] });
      expect(ctx.trace).toHaveLength(1);
      expect(ctx.idle).toHaveLength(0);
      for (const spy of Object.values(ctx.host)) if (spy !== ctx.host.isShownWithout) expect(spy).not.toHaveBeenCalled();
      expect(errors).not.toHaveBeenCalled();
      return;
    }
    const [to, actions] = expected;
    expect(first).toEqual({ machine: "library", name: LIB, event, from: state, to, actions });
    for (const action of actions) await checkLibraryAction(action, { ...ctx, errors, waiter });
  });

  it("AT-LSM-03 (INV-81) should not settle the page in checkSettled while another library is still on its way, and enter the page's answering once", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const { loader, host, trace } = loaderIn("notArrived", { othersFinal: false });
    loader.dispatch(LIB, "parsingEnded");
    expect(trace.map((t) => t.event)).toEqual(["parsingEnded"]);
    expect(loader.currentPageStartupState).toBe("loading");
    for (const name of LIBRARY_NAMES.filter((n) => n !== LIB)) loader.dispatch(name, "parsingEnded");
    expect(loader.currentPageStartupState).toBe("answering");
    expect(host.runWaitingPlantUml).toHaveBeenCalledTimes(1);
    expect(errors).toHaveBeenCalledTimes(4);
  });

  it("AT-LSM-04 (INV-81) should give the first state, tried in order: provided -> ready, arrived before the loader -> arrived, else notArrived", () => {
    const doc = document.implementation.createHTMLDocument("");
    const boot = fakeBoot({ provided: { mermaid: { dev: true } } });
    boot.arrived.add("mermaid"); // Why: provided wins.
    boot.arrived.add("hljs");
    const loader = new LibraryLoader(boot, doc, { idle: () => {} });
    expect(loader.libraryState("mermaid")).toBe("ready");
    expect(loader.libraryState("hljs")).toBe("arrived");
    expect(loader.libraryState("katex")).toBe("notArrived");
    expect(loader.libraryState("plantuml")).toBe("notArrived");
    expect(loader.currentPageStartupState).toBe("receiving");
    expect(loader.peek("mermaid")).toEqual({ dev: true });
    expect(loader.isArrived("hljs")).toBe(true);
    expect(loader.peek("hljs")).toBeNull();
  });

  it("AT-LSM-05 (INV-81) should show in the spec's library diagram every transition of the code's table (11-b)", () => {
    expect(diagramTransitions("11-g", 0)).toEqual(tableTransitions(libraryStateMachine));
  });
});

/** Why: Each page action is checked as it shows outside the table. */
function checkPageAction(action: string, { loader, boot, host, idle, input, early }: LoaderContext & { input: LoaderInput; early: EarlyInput }) {
  switch (action) {
    case "takeEarlyInput":
      expect(boot.takeEarlyInput).toHaveBeenCalledTimes(1);
      expect(boot.early).toBeNull();
      break;
    case "receiveEarlyInput":
      expect(input.receiveEarlyInput).toHaveBeenCalledWith(early);
      break;
    case "requestIdleTurn":
      expect(idle).toHaveLength(1);
      break;
    case "runWaitingPlantUml":
      expect(host.runWaitingPlantUml).toHaveBeenCalledTimes(1);
      break;
    case "holdPlantUml":
      expect(host.holdPlantUml).toHaveBeenCalledWith(input);
      expect(host.runPlantUmlStep).not.toHaveBeenCalled();
      break;
    case "runPlantUmlStep":
      expect(host.runPlantUmlStep).toHaveBeenCalledWith(input);
      expect(host.holdPlantUml).not.toHaveBeenCalled();
      break;
    case "turnHeldPlantUmlToRender":
      expect(host.turnHeldPlantUmlToRender).toHaveBeenCalledTimes(1);
      break;
    default:
      throw new Error(`no check for ${action}`);
  }
  void loader;
}

const pageCells: [event: string, state: string, guard: string, expected: ExpectedCell, options: LoaderOptions][] = [];
for (const [event, byState] of Object.entries(PAGE_TABLE)) {
  if (event === "earlyInputArrived") continue; // Why: The receiver's row is AT-LSM-07 (receiver) below.
  for (const state of PAGE_STARTUP_STATES) {
    const entry = byState[state];
    if (entry && !Array.isArray(entry)) {
      for (const [guard, [expected, options]] of Object.entries(entry)) pageCells.push([event, state, guard, expected, options]);
    } else {
      pageCells.push([event, state, "", entry, {}]);
    }
  }
}

describe("AT-LSM page startup state machine (spec 11-g (2), INV-81 (3) (4), INV-02, owner rulings AQ2, AQ7)", () => {
  it("AT-LSM-06 (INV-81) should give the table 6 events x 4 states: 24 cells, 26 with the two guards' branches", () => {
    expect(Object.keys(pageStartupStateMachine)).toEqual(Object.keys(PAGE_TABLE));
    for (const byState of Object.values(pageStartupStateMachine)) expect(Object.keys(byState)).toEqual(PAGE_STARTUP_STATES);
    expect(pageCells.length + PAGE_STARTUP_STATES.length).toBe(26); // Why: The 1 more is the receiver's row.
  });

  it.each(pageCells)("AT-LSM-07a (INV-81) should do what the cell of the spec table says for %s in %s %s (INV-02: no PlantUML step before the libraries are settled; one batch while answering)", (event, state, _guard, expected, options) => {
    const ctx = loaderIn("notArrived", { page: state, libsFinal: options.libsFinal ?? false });
    const early: EarlyInput = { kind: "paste", text: "# Early" };
    ctx.boot.early = early;
    const input: LoaderInput =
      event === "coreStarted"
        ? { receiveEarlyInput: vi.fn() }
        : event === "plantUmlStepReached"
          ? { theme: "light", root: document.createElement("div"), mode: (options.mode ?? "consent") as "consent" | "placeholder", keepRender: null }
          : {};
    ctx.loader.dispatchPage(event, input);
    const first = ctx.trace[0];
    if (!expected) {
      expect(first).toMatchObject({ event, from: state, to: state, actions: [] });
      for (const spy of Object.values(ctx.host)) if (spy !== ctx.host.isShownWithout) expect(spy).not.toHaveBeenCalled();
      expect(ctx.boot.takeEarlyInput).not.toHaveBeenCalled();
      expect(ctx.idle).toHaveLength(0);
      return;
    }
    const [to, actions] = expected;
    expect(first).toEqual({ machine: "page", event, from: state, to, actions });
    for (const action of actions) checkPageAction(action, { ...ctx, input, early });
  });

  // Why: In the receiver's row (11-g (2)) boot.ts keeps the last early input until the core takes it at coreStarted, and after that it keeps nothing.
  it.each(PAGE_STARTUP_STATES)("AT-LSM-07b (INV-81 (4)) should do the cell of the spec table in the receiver (installBoot) for earlyInputArrived in %s", (state) => {
    const { window } = new JSDOM('<!doctype html><html><body><textarea id="editor"></textarea></body></html>');
    installBoot(window);
    const boot = window.__grsmdBoot;
    const paste = (text: string) => {
      const event = new window.Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", { value: { getData: () => text } });
      window.document.body.dispatchEvent(event);
    };
    const loader = new LibraryLoader(boot, document.implementation.createHTMLDocument(""), { idle: () => {} });
    loader.connect({} as LibraryHost, { runWaitingPlantUml: vi.fn() } as unknown as DiagramSendingPort);
    if (state !== "receiving") {
      loader.dispatchPage("coreStarted", {});
      loader._currentPageStartupState = state;
    }
    paste("# First");
    paste("# Last");
    if (state === "receiving") {
      expect(PAGE_TABLE.earlyInputArrived.receiving).toEqual(["receiving", ["keepLastInput"]]);
      expect(boot.early).toEqual({ kind: "paste", text: "# Last" }); // Why: keepLastInput keeps the last one only.
    } else {
      expect(PAGE_TABLE.earlyInputArrived[state]).toBeNull();
      expect(boot.early).toBeNull(); // Why: The receiver's listeners went at coreStarted.
    }
    expect(loader.currentPageStartupState).toBe(state);
  });

  it("AT-LSM-22 (INV-81 (4)) should never handle earlyInputArrived in the core: dispatchPage refuses it and changes nothing (review L5)", () => {
    const { loader, boot, trace } = loaderIn("notArrived", { page: "receiving" });
    expect(() => loader.dispatchPage("earlyInputArrived", { early: { kind: "paste", text: "x" } } as unknown as LoaderInput)).toThrow(/receiver/);
    expect(boot.early).toBeNull();
    expect(trace[0].actions).toEqual([]);
    expect(loader.currentPageStartupState).toBe("receiving");
  });

  it("AT-LSM-08 (INV-81) should show in the spec's page diagram every transition of the code's table (11-b)", () => {
    expect(diagramTransitions("11-g", 1)).toEqual(tableTransitions(pageStartupStateMachine));
  });

  it("AT-LSM-09 (INV-81) should be loading until the last library is ready, then answering (runWaitingPlantUml once) and settled on a whole start, with idle turns one at a time in O2 order (INV-81 (2))", async () => {
    const doc = document.implementation.createHTMLDocument("");
    const boot = fakeBoot();
    const idle: (() => void)[] = [];
    const loader = new LibraryLoader(boot, doc, { idle: (task) => idle.push(task) });
    const host = { isShownWithout: () => false, handToRenderers: vi.fn(), redrawShownWithout: vi.fn(), showFailure: vi.fn(), holdPlantUml: vi.fn(), runPlantUmlStep: vi.fn(), runWaitingPlantUml: vi.fn(), turnHeldPlantUmlToRender: vi.fn() };
    loader.connect(host, host);
    loader.dispatchPage("coreStarted", {});
    expect(loader.currentPageStartupState).toBe("loading");
    const { arriveData } = await import("./helpers/fakeBoot.ts");
    for (const name of LIBRARY_NAMES) arriveData(boot, name, { name });
    // Why: The data that arrives asks for no turn of its own while the turn asked for at coreStarted has not come (INV-81 (2)).
    expect(idle).toHaveLength(1);
    const ran: [ready: number, page: string][] = [];
    while (idle.length > 0) {
      (idle.shift() as () => void)();
      ran.push([LIBRARY_NAMES.filter((n) => loader.libraryState(n) === "ready").length, loader.currentPageStartupState]);
    }
    expect(ran).toEqual([[1, "loading"], [2, "loading"], [3, "loading"], [4, "answering"], [4, "answering"]]); // Why: The last turn finds no arrived library and sends nothing.
    expect(host.handToRenderers.mock.calls.map((c) => c[0])).toEqual(LIBRARY_NAMES);
    expect(loader.currentPageStartupState).toBe("answering");
    expect(host.runWaitingPlantUml).toHaveBeenCalledTimes(1);
    loader.dispatchPage("waitingPlantUmlAnswered"); // Why: The host has dealt with the held boxes.
    expect(loader.isSettled()).toBe(true);
    // Why: A DOMContentLoaded after that changes nothing, as failed and ready are final.
    doc.dispatchEvent(new Event("DOMContentLoaded"));
    expect(LIBRARY_NAMES.map((n) => loader.libraryState(n))).toEqual(["ready", "ready", "ready", "ready"]);
    expect(host.runWaitingPlantUml).toHaveBeenCalledTimes(1);
  });

  it("AT-LSM-10 (INV-81) should go straight to settled on coreStarted with every library provided, as on the dev server (no runWaitingPlantUml)", () => {
    const doc = document.implementation.createHTMLDocument("");
    const provided = Object.fromEntries(LIBRARY_NAMES.map((n) => [n, { n }]));
    const loader = new LibraryLoader(fakeBoot({ provided }), doc, { idle: () => {} });
    const sending = { runWaitingPlantUml: vi.fn() };
    loader.connect({} as LibraryHost, sending as unknown as DiagramSendingPort);
    loader.dispatchPage("coreStarted", {});
    expect(loader.isSettled()).toBe(true);
    expect(sending.runWaitingPlantUml).not.toHaveBeenCalled();
  });

  it("AT-LSM-11 (INV-81) should fail (logged) a library that never arrived on DOMContentLoaded's parsingEnded, reject its get() and settle the page", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const doc = document.implementation.createHTMLDocument("");
    const boot = fakeBoot({ provided: { mermaid: {}, hljs: {}, katex: {} } });
    const loader = new LibraryLoader(boot, doc, { idle: () => {} });
    loader.dispatchPage("coreStarted", {});
    const got = loader.get("plantuml");
    expect(loader.currentPageStartupState).toBe("loading");
    doc.dispatchEvent(new Event("DOMContentLoaded"));
    expect(loader.isFailed("plantuml")).toBe(true);
    await expect(got).rejects.toThrow(/plantuml could not run/);
    expect(loader.currentPageStartupState).toBe("answering"); // Why: No host here answers the held boxes.
    expect(errors).toHaveBeenCalledTimes(1);
  });

  /** Summary: The function shall return a loader with KaTeX and highlight.js in the page, whose host sends an event for highlight.js while it takes KaTeX, and the log of the host. */
  async function loaderWithSendingHost() {
    const { arriveData } = await import("./helpers/fakeBoot.ts");
    const boot = fakeBoot();
    const loader = new LibraryLoader(boot, document.implementation.createHTMLDocument(""), { idle: () => {} });
    const log: string[] = [];
    const answers: Promise<boolean>[] = [];
    loader.connect({
      isShownWithout: () => false,
      handToRenderers: (name: string) => {
        log.push(`${name} handed`);
        if (name === "katex") answers.push(loader.dispatch("hljs", "libraryRequested", STEP));
      },
      redrawShownWithout: async (name: string) => {
        log.push(`${name} redrawn`);
        return name === "hljs";
      },
    } as unknown as LibraryHost, {} as DiagramSendingPort);
    for (const name of ["katex", "hljs"]) arriveData(boot, name, { name });
    return { loader, log, answers };
  }

  it("AT-LSM-26 (11-g) should handle an event that a host action sends after the transition that runs, before dispatch returns, and tell each caller what was drawn for its own event", async () => {
    const { loader, log, answers } = await loaderWithSendingHost();
    const answer = loader.dispatch("katex", "libraryRequested", STEP);
    expect(log).toEqual(["katex handed", "katex redrawn", "hljs handed", "hljs redrawn"]);
    expect([await answer, await answers[0]]).toEqual([false, true]);
  });

  it("AT-LSM-27 (11-g) should answer the caller inside a host action too when its event throws, and throw the error from the entry", async () => {
    const { loader, answers } = await loaderWithSendingHost();
    const step = loader._libraryStep.bind(loader);
    vi.spyOn(loader, "_libraryStep").mockImplementation((name, event, ...rest) => {
      if (name === "hljs") throw new Error("the step broke");
      step(name, event, ...rest);
    });
    expect(() => loader.dispatch("katex", "libraryRequested", STEP)).toThrow("the step broke");
    await expect(answers[0]).resolves.toBe(false);
    expect(loader.libraryState("katex")).toBe("ready");
  });

  it("AT-LSM-20 (INV-81 (3)) should log a host action that throws, still run the loader's own actions and the events after them, and still settle the page (review L3)", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const { loader, host, idle } = loaderIn("arrived");
    host.handToRenderers.mockImplementation(() => {
      throw new Error("host broke");
    });
    host.redrawShownWithout.mockImplementation(() => Promise.reject(new Error("redraw broke")));
    const got = loader.get(LIB); // Why: needed leads to runLibrary and then libraryRan.
    await expect(got).resolves.toBe(LIB_OBJECT); // Why: settleWaiters has run.
    expect(loader.libraryState(LIB)).toBe("ready");
    expect(idle).toHaveLength(1); // Why: requestIdleTurn has run.
    expect(loader.currentPageStartupState).toBe("answering"); // Why: checkSettled ran and moved the page on.
    expect(host.runWaitingPlantUml).toHaveBeenCalledTimes(1);
    await expect(loader.dispatch(LIB, "libraryRequested", STEP)).resolves.toBe(false); // Why: A rejected redraw resolves as false.
    expect(errors.mock.calls.map((c) => c[0])).toEqual(["LibraryHost handToRenderers failed:", "LibraryHost redrawShownWithout failed:", "LibraryHost handToRenderers failed:", "LibraryHost redrawShownWithout failed:"]);
  });

  it("AT-LSM-21 (INV-81 (2)) should send parsingEnded at once in a loader made after the file was parsed: a library that never arrived fails, and the page settles at coreStarted (review L4)", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const doc = document.implementation.createHTMLDocument("");
    Object.defineProperty(doc, "readyState", { value: "complete" });
    const boot = fakeBoot({ provided: { mermaid: {}, hljs: {}, katex: {} } });
    const loader = new LibraryLoader(boot, doc, { idle: () => {} });
    expect(loader.isFailed("plantuml")).toBe(true);
    expect(loader.libraryState("mermaid")).toBe("ready");
    expect(errors).toHaveBeenCalledTimes(1);
    loader.dispatchPage("coreStarted", {});
    expect(loader.isSettled()).toBe(true);
  });
});
