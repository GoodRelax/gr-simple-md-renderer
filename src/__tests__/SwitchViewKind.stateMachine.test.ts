import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

// Why: The real applyTheme touches the document; the table judges the view kind, not the theme.
vi.mock("../js/utils.ts", () => ({
  applyTheme: vi.fn(),
  waitForDOMStability: vi.fn().mockResolvedValue(true),
}));

import EventTurn from "../js/classes/EventTurn.ts";
import { connectedDrawing } from "./helpers/connectedDrawing.ts";
import type { DrawingSide } from "../js/drawingSide.ts";
import { viewStateMachine } from "../js/viewKindTransitions.ts";
import ApplicationState from "../js/classes/ApplicationState.ts";
import { CONFIG } from "../js/config.ts";
import { makeLexer } from "./helpers/samples.ts";
import { diagramTransitions, tableTransitions } from "./helpers/specDiagram.ts";
import { readOriginal } from "../../tools/specTables.mjs";
import { viewPortOf } from "./helpers/viewPort.ts";
import type MarkdownRenderer from "../js/classes/MarkdownRenderer.ts";
import type MermaidRenderer from "../js/classes/MermaidRenderer.ts";
import type PlantUMLRenderer from "../js/classes/PlantUMLRenderer.ts";
import type ScrollMemento from "../js/classes/ScrollMemento.ts";
import type SourceFileRenderer from "../js/classes/SourceFileRenderer.ts";
import type { ViewInputName } from "../js/viewKindTransitions.ts";
import type { MockInstance } from "vitest";
import type { MachineTransition, StateMachine } from "../../tools/specTables.mjs";

// Spec: 11-i, AT-VSM.
// Why: Every cell of the 4 x 3 table of the original (spec/data/state-machines.json) is reached through the four methods of SwitchViewKind, and the state is judged from outside.

const UNRENDERED = "unrendered";
const MARKDOWN = "markdown";
const CODE = "code";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const original = (readOriginal(root, "states").doc.stateMachines as StateMachine[]).find((m) => m.name === "viewStateMachine") as StateMachine;
const CELLS = original.transitions.filter((t: MachineTransition) => t.source !== "initial");
const UNHANDLED = original.unhandled ?? [];

const lexer = makeLexer();

/** Summary: The function shall return an drawing with fake renderers that record the calls the table names. */
function createDrawing() {
  const state = new ApplicationState();
  const markdownRenderer = {
    lex: (src: string) => lexer(src),
    render: vi.fn().mockResolvedValue(undefined),
    renderBlocks: vi.fn(),
    replaceBlocks: vi.fn().mockReturnValue([]),
    getBlockElement: vi.fn().mockReturnValue(null),
    keepShownBlocks: vi.fn(() => []),
    images: { endConsent: vi.fn() },
    placeholders: { setReloadMark: vi.fn() },
  };
  const scrollManager = {
    readScrollTop: vi.fn().mockReturnValue(0),
    restore: vi.fn(),
    watchUserMoves: vi.fn(() => ({ place: () => null, stop: vi.fn() })),
    captureBlockPlace: vi.fn().mockReturnValue(null),
    captureShownBlocks: vi.fn(() => []),
    isPulledBackFrom: vi.fn(() => false),
    letGoOfPlace: vi.fn(),
    holdPlace: vi.fn(() => ({ follow: vi.fn(), stop: vi.fn() })),
  };
  const sourceFileRenderer = {
    render: vi.fn().mockResolvedValue(undefined),
    reload: vi.fn(),
    destroy: vi.fn(),
  };
  const turn = new EventTurn();
  const drawing = connectedDrawing(
    state,
    markdownRenderer as unknown as MarkdownRenderer,
    { render: vi.fn().mockResolvedValue(undefined) } as unknown as MermaidRenderer,
    { sourcesIn: () => [] } as unknown as PlantUMLRenderer,
    scrollManager as unknown as ScrollMemento,
    viewPortOf(document.createElement("div")),
    sourceFileRenderer as unknown as SourceFileRenderer,
    turn,
  );
  const done: string[] = []; // Summary: The list shall hold what each input meant in the view that took it (5.11).
  return { done, turn, drawing, state, markdownRenderer, sourceFileRenderer };
}

/** Summary: The function shall return the state as seen through the two queries that UIController reads. */
function observedState(drawing: DrawingSide): string {
  if (drawing.viewKind.isInitialState()) return UNRENDERED;
  return drawing.viewKind.isCodeViewActive() ? CODE : MARKDOWN;
}

/** Summary: The function shall fire one event of the table through its method. */
async function fire(drawing: DrawingSide, event: string, done: string[] = []): Promise<void> {
  if (event === "markdownLoadRequested") await drawing.viewKind.loadMarkdown("# a", "light");
  else if (event === "emptyDocumentRequested") await drawing.viewKind.startEmptyDocument();
  else if (event === "codeViewRequested") await drawing.viewKind.renderCodeView(new File(["x = 1\n"], "a.py"), "x = 1\n", () => {});
  else if (event === "viewClearRequested") drawing.viewKind.clear();
  else drawing.viewKind.takeInput(event as ViewInputName, {}, (action) => done.push(action));
}

type MadeView = ReturnType<typeof createDrawing> & { renderAll: MockInstance };

/** Summary: The function shall bring a new drawing into a state through the methods of the table. */
async function inState(state: string): Promise<MadeView> {
  const made = createDrawing();
  if (state === MARKDOWN) await fire(made.drawing, "markdownLoadRequested");
  if (state === CODE) await fire(made.drawing, "codeViewRequested");
  expect(observedState(made.drawing)).toBe(state);
  vi.clearAllMocks();
  return Object.assign(made, { renderAll: vi.spyOn(made.drawing.rendering, "renderAll") });
}

/** Summary: The function shall check the outside results of the actions of one cell. */
function expectActionsRan(
  made: MadeView,
  event: string,
  generationBefore: number,
) {
  const { drawing, state, markdownRenderer, sourceFileRenderer, renderAll } = made;
  if (event === "markdownLoadRequested") {
    expect(markdownRenderer.placeholders.setReloadMark).toHaveBeenCalledWith(null);
    expect(state.markdownText).toBe("# a");
    expect(state.currentThemeState).toBe("light");
    expect(renderAll).toHaveBeenCalledOnce();
  } else if (event === "emptyDocumentRequested") {
    expect(markdownRenderer.placeholders.setReloadMark).toHaveBeenCalledWith(null);
    expect(state.markdownText).toBe("");
    expect(renderAll).toHaveBeenCalledOnce();
  } else if (event === "codeViewRequested") {
    expect(drawing.body.getGeneration()).toBe(generationBefore + 1);
    expect(state.currentThemeState).toBe(CONFIG.codeView.defaultTheme);
    expect(sourceFileRenderer.render).toHaveBeenCalledOnce();
    expect(renderAll).not.toHaveBeenCalled();
    expect(sourceFileRenderer.destroy).not.toHaveBeenCalled();
  } else {
    expect(drawing.body.getGeneration()).toBe(generationBefore + 1);
    expect(markdownRenderer.images.endConsent).toHaveBeenCalledOnce();
    expect(markdownRenderer.placeholders.setReloadMark).toHaveBeenCalledWith(null);
    expect(sourceFileRenderer.destroy).toHaveBeenCalledOnce();
    expect(renderAll).not.toHaveBeenCalled();
  }
}

describe("AT-VSM 11-i view kind: 13 events x 3 states", () => {
  it("should start in unrendered (appStarted)", () => {
    const { drawing } = createDrawing();
    expect(observedState(drawing)).toBe(UNRENDERED);
    expect(drawing.viewKind._currentViewState).toBe(UNRENDERED);
  });

  it("should cover 39 cells, with '-' for inputs only", () => {
    expect(new Set(CELLS.map((c) => `${c.source} x ${c.trigger}`)).size).toBe(29);
    expect(UNHANDLED).toHaveLength(10);
    expect(new Set(UNHANDLED.map((c) => c.trigger))).toEqual(new Set(["scrollKeyPressed", "fileSaveRequested", "reloadRequested", "textPasted", "picturePastedOutsideBlock", "pagePressed", "pageDoubleClicked"]));
  });

  it.each(UNHANDLED)("AT-VSM (5.11) should leave $trigger in $source and do nothing", async ({ source, trigger }) => {
    const { drawing, done } = await inState(source);
    const accept = vi.fn();
    expect(drawing.viewKind.takeInput(trigger as ViewInputName, { accept }, (action) => done.push(action))).toBe(false);
    expect([accept.mock.calls, done, observedState(drawing)]).toEqual([[], [], source]);
  });

  it.each(CELLS)("should go from $source to $target on $trigger with the actions of the table", async ({ source, trigger, target, effect }) => {
    const made = await inState(source);
    const { drawing } = made;
    const generationBefore = drawing.body.getGeneration();
    const ran = vi.spyOn(drawing.viewKind, "_runViewAction");
    await fire(drawing, trigger, made.done);
    expect(observedState(drawing)).toBe(target);
    expect(drawing.viewKind._currentViewState).toBe(target);
    expect([...ran.mock.calls.map(([action]) => action), ...made.done]).toEqual(effect);
    if (made.done.length === 0) expectActionsRan(made, trigger, generationBefore);
  });
});

describe("AT-VSM the view kind changes between transitions only (3.3, 11-i)", () => {
  it.each([...new Set(CELLS.map((c) => c.trigger))])("AT-VSM (3.3) should refuse %s in the middle of another transition and keep the view", async (trigger) => {
    const { turn, drawing } = createDrawing();
    let refused: Promise<void> = Promise.resolve();
    turn.transit(() => {
      refused = fire(drawing, trigger);
    });
    await expect(refused).rejects.toThrow("In the middle of a transition");
    expect(observedState(drawing)).toBe(UNRENDERED);
  });
});

describe("AT-VSM the document just taken is shown also when its transition was refused (INV-55 (4-b), 11-i)", () => {
  it("should show it once, as the cell of the table says, and only while it is the document just taken and not drawn", async () => {
    const { turn, drawing } = createDrawing();
    const { body, viewKind } = drawing;
    body.takeDocument(body.prepareDocument("# a", 1));
    let refused: Promise<void> = Promise.resolve();
    turn.transit(() => {
      refused = viewKind.loadMarkdown("# a", "light");
    });
    await expect(refused).rejects.toThrow("In the middle of a transition");
    expect(viewKind.showUndrawnMarkdown("# b", "light", false)).toBeNull();
    expect(observedState(drawing)).toBe(UNRENDERED);
    await viewKind.showUndrawnMarkdown("# a", "light", false);
    expect([observedState(drawing), body.takenBody(), drawing.rendering.getRenderedModel() === body.getModel()]).toEqual([MARKDOWN, null, true]);
    expect(viewKind.showUndrawnMarkdown("# a", "light", false)).toBeNull();
    expect(() => turn.transit(() => viewKind.clear())).toThrow("In the middle of a transition");
    expect(observedState(drawing)).toBe(MARKDOWN);
    await viewKind.finishRefusedClear(() => false);
    expect(observedState(drawing)).toBe(MARKDOWN);
    await viewKind.finishRefusedClear(() => true);
    expect([observedState(drawing), body.getModel()]).toEqual([UNRENDERED, null]);
    expect(viewKind.finishRefusedClear(() => true)).toBeNull();
  });
});

describe("AT-VSM the code writes only the states of the table (11-i)", () => {
  it("should write _currentViewState in SwitchViewKind.ts in the constructor and from the table only", () => {
    const source = readFileSync(resolve(root, "src/js/classes/SwitchViewKind.ts"), "utf8");
    const writes = [...source.matchAll(/this\._currentViewState\s*=(?!=)\s*([^;]+);/g)].map((m) => m[1].trim());
    expect(writes).toEqual(["UNRENDERED", "next.to"]);
  });
});

type SpecCells = Record<string, Record<string, { to: string; actions: string[] } | null>>;

/**
 * Summary: The function shall return the cells of the first Markdown table after the bold title of a spec section, as event -> state -> {to, actions}.
 * @param title - e.g. "11-i"
 */
function specTableCells(title: string): SpecCells {
  const text = readFileSync(resolve(root, "spec/grsmd_gen2_spec_ja.md"), "utf8").replace(/\r\n/g, "\n");
  const start = text.indexOf(`\n**${title} `);
  if (start < 0) throw new Error(`No section ${title} in the spec`);
  const lines = text.slice(start).split("\n");
  const head = lines.findIndex((line, i) => line.startsWith("| ") && lines[i + 1]?.startsWith("| --- "));
  const split = (line: string) => line.slice(2, -2).split(" | ").map((c: string) => c.trim());
  const states = split(lines[head]).slice(1);
  const out: SpecCells = {};
  for (const line of lines.slice(head + 2)) {
    if (!line.startsWith("| ")) break;
    const [eventCell, ...cells] = split(line);
    const event = (/^(\w+)/.exec(eventCell) as RegExpExecArray)[1];
    out[event] = {};
    cells.forEach((c, i) => {
      // Why: The arrow (RIGHTWARDS ARROW) is written as an escape so that this test file stays ASCII (AT-STA-20).
      const m = /^\u2192 (\w+)(?: \/ (.+))?$/.exec(c);
      out[event][states[i]] = m ? { to: m[1], actions: m[2] ? m[2].split(", ") : [] } : null;
    });
  }
  return out;
}

describe("AT-VSM the table of the code matches the spec (11-i)", () => {
  it("11-b: should show in the spec diagram exactly the transitions of the table", () => {
    expect(diagramTransitions("11-i")).toEqual(tableTransitions(viewStateMachine));
  });

  it("should have in the spec table the same events, next states and actions as the table of the code", () => {
    expect(specTableCells("11-i")).toEqual(JSON.parse(JSON.stringify(viewStateMachine)));
  });
});
