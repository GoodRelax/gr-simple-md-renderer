import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { listFiles } from "./helpers/listFiles.ts";
import { CallGraph, LATE_OUTSIDE, THROWS_OUTSIDE, callsOutsideTurn } from "./helpers/turnReach.ts";
import type { Source } from "./helpers/turnReach.ts";

// Spec: 3.3, AT-EVQ-27.
// Summary: The tests shall find every call that needs a turn of the page's queue and is made where none runs, across all files of src/js: from the browser, a timer, a promise, an observer, behind an await, and from a class with a queue of its own.
// Why: AT-EVQ-22 looks at the handlers of one file at a time, and sees neither the code behind an await nor a call that leaves the class.

const jsDir = resolve(dirname(fileURLToPath(import.meta.url)), "../js");
const SOURCES: Source[] = listFiles(jsDir, /\.ts$/).map((path) => ({ name: basename(path, ".ts"), text: readFileSync(path, "utf8") }));

/**
 * Summary: The constant shall hold the calls that the search reports though they need no turn, each with its reason.
 * Why: The search goes by names and by the members of a type, and reads no condition. A row may only stand here when the call never gets as far as the method that needs the turn.
 */
const NOT_REACHED: Record<string, string> = {
  "CodeCommandPalette.constructor -> CodeCommandPalette._handleClick":
    "The host of the box is the object that UIController writes in place, whose runCommand only folds code in the editor; the search takes PaletteCommands and UIController for it, which have a runCommand too.",
  "EditPalette.constructor -> EditPalette.setButtonStates":
    "The method tells the queue only when the opener of an open popover is switched off, and no popover is open while the palette is made.",
  "LibraryLoader._runPageAction -> UIController.receiveEarlyInput":
    "The function comes from main.ts, which gives turn.entry(...) under the same name; the search reports that place by itself when the entry is missing (AT-EVQ-27g).",
};

const GRAPH = new CallGraph(SOURCES);

const keysOf = (sources: Source[]) => callsOutsideTurn(new CallGraph(sources), THROWS_OUTSIDE).map(({ key }) => key);

/** Summary: The function shall return the sources with one place of a file changed, and throw when the place is not there once. */
function withChange(name: string, before: string, after: string): Source[] {
  const source = SOURCES.find((of) => of.name === name);
  if (source?.text.split(before).length !== 2) throw new Error(`The text stands not once in ${name}.ts: ${before}`);
  return SOURCES.map((of) => (of === source ? { name, text: of.text.replace(before, () => after) } : of));
}

// Summary: The part shall stand for the classes of the queue and for one part of the page.
const QUEUE = `
  class EventTurn { run(handler) { handler(); } entry(handler) { return handler; } add(work) {} offer(takers) { this.add(() => takers); } }
  class EventDispatcher { declare _turn: EventTurn; post(event: string) { this._turn.add(() => event); } }`;
const PART = `
  class Part { declare turn: EventTurn; declare events: EventDispatcher;
    press() { this.events.post("pressed"); }
    pressInTurn() { this.turn.run(() => this.press()); } }`;

/** Summary: The function shall return what the search reports for the body of a method of a class that holds a Part. */
const reportOf = (body: string, isAsync = false) =>
  keysOf([{ name: "sample", text: `${QUEUE}${PART} class Page { declare part: Part; declare turn: EventTurn; ${isAsync ? "async " : ""}open(items: string[], isReady: boolean) { ${body} } }` }]);

describe("AT-EVQ-27 (3.3) the search for a call outside a turn of the queue", () => {
  it.each([
    ["behind an await", "await fetch('x'); this.part.press();", true],
    ["behind an await in an open turn", "this.turn.run(async () => { await 0; this.part.press(); });", false],
    ["at the start of a loop that ends with an await", "for (const item of items) { this.part.press(); await item; }", true],
    ["behind an await in one branch", "if (isReady) await 0; this.part.press();", true],
    ["behind a switch with an await in one case", "switch (items[0]) { case 'a': await 0; break; default: } this.part.press();", true],
    ["in a timer", "setTimeout(() => this.part.press(), 0);", false],
    ["in a listener of the browser", "document.addEventListener('x', () => this.part.press());", false],
    ["in what follows a promise", "fetch('x').then(() => this.part.press());", false],
    ["in an observer", "new MutationObserver(() => this.part.press()).observe(document);", false],
    ["in a handler that a field of a browser object keeps", "worker.onmessage = () => this.part.press();", false],
    ["in a listener that is added by a computed name", "document[isReady ? 'addEventListener' : 'removeEventListener']('x', () => this.part.press());", false],
    ["in a function that another class keeps", "this.part.setPressListener(() => this.part.press());", false],
  ])("AT-EVQ-27a should report a call %s", (_place, body, isAsync) => {
    expect(reportOf(body, isAsync)).toEqual(["Page.open -> Part.press"]);
  });

  it("AT-EVQ-27b should follow a function with a name, and a list of functions, to the call in it", () => {
    expect(reportOf("const go = () => this.part.press(); setTimeout(() => go(), 0);")).toEqual(["Page.open -> Page.go"]);
    expect(reportOf("const go = () => this.part.press(); setTimeout(go, 0);")).toEqual(["Page.open -> Page.go"]);
    expect(reportOf("const steps = [() => this.part.press()]; await 0; attemptEach(steps);", true)).toEqual(["Page.open -> Page.steps"]);
  });

  it.each([
    ["a field that is a map", "this.runs = new Map(Object.entries(this.makeRuns()));", "this.runs.get(items[0])?.(isReady);"],
    ["a field that is the object", "this.runs = this.makeRuns();", "this.runs[items[0]](isReady);"],
    ["a variable", "", "const runs = this.makeRuns(); setTimeout(() => runs[items[0]](isReady), 0);"],
    ["an object written in place", "", "const runs = { press: () => this.part.press() }; setTimeout(() => runs[items[0]](), 0);"],
  ])("AT-EVQ-27k should follow a call that takes the function by a computed name out of %s", (_place, made, body) => {
    const page = `class Page { declare part: Part; constructor() { ${made} }
      makeRuns() { return { press: () => this.part.press(), rest: () => {} }; }
      async open(items: string[], isReady: boolean) { await 0; ${body} } }`;
    expect(keysOf([{ name: "sample", text: `${QUEUE}${PART}${page}` }])).toEqual(["Page.open -> Page.press"]);
  });

  it.each([
    ["before an await", "this.part.press(); await 0;", true],
    ["behind an await that a branch leaves with", "if (isReady) { await 0; return; } this.part.press();", true],
    ["in a turn opened behind an await", "await 0; this.turn.run(() => this.part.press());", true],
    ["in an entry", "setTimeout(this.turn.entry(() => this.part.press()), 0);", false],
    ["of a method that opens the turn itself", "await 0; this.part.pressInTurn();", true],
    ["of a method of the same name of a browser object", "const button: HTMLElement = document.body; await 0; button.press();", true],
  ])("AT-EVQ-27c should not report a call %s", (_place, body, isAsync) => {
    expect(reportOf(body, isAsync)).toEqual([]);
  });

  it("AT-EVQ-27j should report a call that a constructor makes, because the page makes its parts before any turn", () => {
    const maker = "class Maker { declare part: Part; constructor(part: Part) { this.part = part; this.part.press(); } }";
    expect(keysOf([{ name: "sample", text: `${QUEUE}${PART}${maker}` }])).toEqual(["Maker.constructor -> Part.press"]);
  });

  it("AT-EVQ-27d should report the call of the page from a class that has a queue of its own, and not the calls to that queue", () => {
    const loader = "class Loader { declare part: Part; declare events: EventDispatcher; constructor() { this._turn = new EventTurn(); } step() { this.events.post('x'); this.part.press(); } }";
    expect(keysOf([{ name: "sample", text: `${QUEUE}${PART}${loader}` }])).toEqual(["Loader.step -> Part.press"]);
  });
});

describe("AT-EVQ-27 (3.3) the calls outside a turn of the queue in src/js", () => {
  it.each([
    ["throws", THROWS_OUTSIDE],
    ["leaves the unsaved mark or the buttons late", LATE_OUTSIDE],
  ])("AT-EVQ-27e should find no call that %s, but those with a reason", (_effect, needed) => {
    const found = callsOutsideTurn(GRAPH, needed).filter(({ key }) => !Object.hasOwn(NOT_REACHED, key));
    expect(found.map(({ key, line, chain }) => `${key} (line ${line}): ${chain}`)).toEqual([]);
  });

  it("AT-EVQ-27f should hold no row of a call that the search does not report any more", () => {
    const reported = [...callsOutsideTurn(GRAPH, THROWS_OUTSIDE), ...callsOutsideTurn(GRAPH, LATE_OUTSIDE)].map(({ key }) => key);
    expect(Object.keys(NOT_REACHED).filter((key) => !reported.includes(key))).toEqual([]);
  });

  it("AT-EVQ-27g should report the early drop and paste when main.ts gives them without an entry", () => {
    const sources = withChange("main", "turn.entry((early) => ui.receiveEarlyInput(early))", "(early) => ui.receiveEarlyInput(early)");
    expect(keysOf(sources)).toContain("LibraryLoader._runPageAction -> main.receiveEarlyInput");
  });

  /**
   * Summary: The function shall return what the search reports of a print that takes the open edits in behind an await, with this commit in the method that takes them in.
   * Why: This is the form of a fault that a branch had: the print called a method of DocumentSaving after a wait, and the method opened no turn.
   */
  function reportOfPrint(commit: string): string[] {
    const method = `takeOpenEdits(): Promise<boolean> { const steps = this._saveSteps(); return new Promise((settle, refuse) => { ${commit} }); }\n  _saveSteps(): SaveSteps {`;
    const print = "class Printing { declare saving: DocumentSaving; async print() { await document.fonts.ready; await this.saving.takeOpenEdits(); } }";
    const sources = [...withChange("DocumentSaving", "_saveSteps(): SaveSteps {", method), { name: "Printing", text: print }];
    return keysOf(sources).filter((key) => key.startsWith("Printing."));
  }

  it("AT-EVQ-27h should report a print that commits the open edits behind an await without a turn", () => {
    expect(reportOfPrint("steps.commitEdits(() => settle(true), refuse);")).toEqual(["Printing.print -> DocumentSaving.takeOpenEdits"]);
  });

  it("AT-EVQ-27i should not report the same print when the method opens a turn for the commit", () => {
    expect(reportOfPrint("this.parts.turn.run(() => steps.commitEdits(() => settle(true), refuse));")).toEqual([]);
  });
});
