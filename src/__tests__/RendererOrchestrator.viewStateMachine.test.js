import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

// Why: The real applyTheme touches the document; the table judges the view kind, not the theme.
vi.mock("../js/utils.js", () => ({
  applyTheme: vi.fn(),
  waitForDOMStability: vi.fn().mockResolvedValue(true),
}));

import RendererOrchestrator from "../js/classes/RendererOrchestrator.js";
import ApplicationState from "../js/classes/ApplicationState.js";
import { cell } from "../js/stateTable.js";
import { CONFIG } from "../js/config.js";
import { makeLexer } from "./helpers/samples.js";
import { diagramTransitions, tableTransitions } from "./helpers/specDiagram.js";

// Spec: 11-i, AT-VSM.
// Summary: Every cell of the 4 x 3 table is reached through the four methods of RendererOrchestrator, and the state is judged from outside.

const UNRENDERED = "unrendered";
const MARKDOWN = "markdown";
const CODE = "code";
const STATES = [UNRENDERED, MARKDOWN, CODE];

// Why: The code keeps no table as data (the known limit of 11-i), so the spec table is written here and is the one to match.
const LOAD = ["setReloadMark", "keepTextAndTheme", "renderAll"];
const EMPTY = ["clearReloadMark", "keepEmptyText", "renderAll"];
const CODE_VIEW = ["clearDocument", "applyCodeTheme", "renderCodeFile", "settleCodeView"];
const CLEAR = ["clearDocument", "resetImageConsent", "clearReloadMark", "destroyCodeView"];
const TABLE = {
  markdownLoadRequested: {
    [UNRENDERED]: cell(MARKDOWN, LOAD),
    [MARKDOWN]: cell(MARKDOWN, LOAD),
    [CODE]: cell(MARKDOWN, LOAD),
  },
  emptyDocumentRequested: {
    [UNRENDERED]: cell(MARKDOWN, EMPTY),
    [MARKDOWN]: cell(MARKDOWN, EMPTY),
    [CODE]: cell(MARKDOWN, EMPTY),
  },
  codeViewRequested: {
    [UNRENDERED]: cell(CODE, CODE_VIEW),
    [MARKDOWN]: cell(CODE, CODE_VIEW),
    [CODE]: cell(CODE, CODE_VIEW),
  },
  viewClearRequested: {
    [UNRENDERED]: cell(UNRENDERED, CLEAR),
    [MARKDOWN]: cell(UNRENDERED, CLEAR),
    [CODE]: cell(UNRENDERED, CLEAR),
  },
};

const lexer = makeLexer();

/**
 * Summary: The function shall return an orchestrator with fake renderers that record the calls the table names.
 * @returns {{orchestrator: RendererOrchestrator, state: ApplicationState, markdownRenderer: object, sourceFileRenderer: object}}
 */
function createOrchestrator() {
  const state = new ApplicationState();
  const markdownRenderer = {
    lex: (src) => lexer(src),
    render: vi.fn().mockResolvedValue(undefined),
    renderBlocks: vi.fn(),
    replaceBlocks: vi.fn().mockReturnValue([]),
    getBlockElement: vi.fn().mockReturnValue(null),
    resetExternalImageConsent: vi.fn(),
    setImageReloadMark: vi.fn(),
  };
  const scrollManager = {
    save: vi.fn().mockReturnValue(0),
    restore: vi.fn(),
    watchUserMoves: vi.fn(() => ({ place: () => null, stop: vi.fn() })),
  };
  const sourceFileRenderer = {
    render: vi.fn().mockResolvedValue({ fileName: "a.py" }),
    reload: vi.fn(),
    destroy: vi.fn(),
  };
  const orchestrator = new RendererOrchestrator(
    state,
    markdownRenderer,
    { render: vi.fn().mockResolvedValue(undefined) },
    { render: vi.fn().mockResolvedValue(undefined) },
    scrollManager,
    document.createElement("div"),
    sourceFileRenderer,
  );
  return { orchestrator, state, markdownRenderer, sourceFileRenderer };
}

/**
 * Summary: The function shall return the state as seen through the two queries that UIController reads.
 * @param {RendererOrchestrator} orchestrator
 * @returns {string}
 */
function observedState(orchestrator) {
  if (orchestrator.isPreRenderState()) return UNRENDERED;
  return orchestrator.isCodeViewActive() ? CODE : MARKDOWN;
}

/**
 * Summary: The function shall fire one event of the table through its method.
 * @param {RendererOrchestrator} orchestrator
 * @param {string} event
 * @returns {Promise<void>}
 */
async function fire(orchestrator, event) {
  if (event === "markdownLoadRequested") await orchestrator.loadMarkdown("# a", "light");
  else if (event === "emptyDocumentRequested") await orchestrator.startEmptyDocument();
  else if (event === "codeViewRequested") await orchestrator.renderCodeView(new File(["x = 1\n"], "a.py"), null, "x = 1\n");
  else if (event === "viewClearRequested") orchestrator.clear();
  else throw new Error(`Unknown event: ${event}`);
}

/**
 * Summary: The function shall bring a new orchestrator into a state through the methods of the table.
 * @param {string} state
 * @returns {Promise<ReturnType<typeof createOrchestrator>>}
 */
async function inState(state) {
  const made = createOrchestrator();
  if (state === MARKDOWN) await fire(made.orchestrator, "markdownLoadRequested");
  if (state === CODE) await fire(made.orchestrator, "codeViewRequested");
  expect(observedState(made.orchestrator)).toBe(state);
  vi.clearAllMocks();
  made.renderAll = vi.spyOn(made.orchestrator, "renderAll");
  return made;
}

/**
 * Summary: The function shall check the outside results of the actions of one cell.
 * @param {ReturnType<typeof createOrchestrator> & {renderAll: Function}} made
 * @param {string} event
 * @param {number} generationBefore
 */
function expectActionsRan(made, event, generationBefore) {
  const { orchestrator, state, markdownRenderer, sourceFileRenderer, renderAll } = made;
  if (event === "markdownLoadRequested") {
    expect(markdownRenderer.setImageReloadMark).toHaveBeenCalledWith(null);
    expect(state.markdownText).toBe("# a");
    expect(state.currentTheme).toBe("light");
    expect(renderAll).toHaveBeenCalledOnce();
  } else if (event === "emptyDocumentRequested") {
    expect(markdownRenderer.setImageReloadMark).toHaveBeenCalledWith(null);
    expect(state.markdownText).toBe("");
    expect(renderAll).toHaveBeenCalledOnce();
  } else if (event === "codeViewRequested") {
    expect(orchestrator._generation).toBe(generationBefore + 1);
    expect(state.currentTheme).toBe(CONFIG.codeView.defaultTheme);
    expect(sourceFileRenderer.render).toHaveBeenCalledOnce();
    expect(renderAll).not.toHaveBeenCalled();
    expect(sourceFileRenderer.destroy).not.toHaveBeenCalled();
  } else {
    expect(orchestrator._generation).toBe(generationBefore + 1);
    expect(markdownRenderer.resetExternalImageConsent).toHaveBeenCalledOnce();
    expect(markdownRenderer.setImageReloadMark).toHaveBeenCalledWith(null);
    expect(sourceFileRenderer.destroy).toHaveBeenCalledOnce();
    expect(renderAll).not.toHaveBeenCalled();
  }
}

describe("AT-VSM 11-i view kind: 4 events x 3 states", () => {
  it("starts in unrendered (appStarted)", () => {
    const { orchestrator } = createOrchestrator();
    expect(observedState(orchestrator)).toBe(UNRENDERED);
    expect(orchestrator._currentViewState).toBe(UNRENDERED);
  });

  it("covers 12 cells, and the table has no '-'", () => {
    let cells = 0;
    for (const byState of Object.values(TABLE)) {
      expect(Object.keys(byState)).toEqual(STATES);
      for (const entry of Object.values(byState)) {
        expect(entry).not.toBeNull();
        cells++;
      }
    }
    expect(cells).toBe(12);
  });

  for (const [event, byState] of Object.entries(TABLE)) {
    for (const from of STATES) {
      it(`${from} x ${event} -> ${byState[from].to}`, async () => {
        const made = await inState(from);
        const generationBefore = made.orchestrator._generation;
        await fire(made.orchestrator, event);
        expect(observedState(made.orchestrator)).toBe(byState[from].to);
        expect(made.orchestrator._currentViewState).toBe(byState[from].to);
        expectActionsRan(made, event, generationBefore);
      });
    }
  }
});

describe("AT-VSM the code writes only the states of the table (11-i)", () => {
  it("every write of _currentViewState in RendererOrchestrator.js is one of the 3 states, from the constructor and the 4 methods", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const source = readFileSync(resolve(here, "../js/classes/RendererOrchestrator.js"), "utf8");
    const writes = [...source.matchAll(/this\._currentViewState\s*=(?!=)\s*([^;]+);/g)].map((m) => m[1].trim());
    expect(writes).toEqual(['"unrendered"', '"markdown"', '"markdown"', '"code"', '"unrendered"']);
  });
});

/**
 * Summary: The function shall return the cells of the first Markdown table after the bold title of a spec section, as event -> state -> {to, actions}.
 * @param {string} title - e.g. "11-i"
 * @returns {Object<string, Object<string, {to: string, actions: string[]}|null>>}
 */
function specTableCells(title) {
  const here = dirname(fileURLToPath(import.meta.url));
  const text = readFileSync(resolve(here, "../../spec/grsmd_gen2_spec_ja.md"), "utf8").replace(/\r\n/g, "\n");
  const start = text.indexOf(`\n**${title} `);
  if (start < 0) throw new Error(`No section ${title} in the spec`);
  const lines = text.slice(start).split("\n");
  const head = lines.findIndex((line, i) => line.startsWith("| ") && lines[i + 1]?.startsWith("| --- "));
  const split = (line) => line.slice(2, -2).split(" | ").map((c) => c.trim());
  const states = split(lines[head]).slice(1);
  const out = {};
  for (const line of lines.slice(head + 2)) {
    if (!line.startsWith("| ")) break;
    const [eventCell, ...cells] = split(line);
    const event = /^(\w+)/.exec(eventCell)[1];
    out[event] = {};
    cells.forEach((c, i) => {
      // Why: The arrow (RIGHTWARDS ARROW) is written as an escape so that this test file stays ASCII (AT-STA-20).
      const m = /^\u2192 (\w+)(?: \/ (.+))?$/.exec(c);
      out[event][states[i]] = m ? { to: m[1], actions: m[2] ? m[2].split(", ") : [] } : null;
    });
  }
  return out;
}

describe("AT-VSM the table here matches the spec (11-i)", () => {
  it("11-b: the spec diagram shows exactly the transitions of the table", () => {
    expect(diagramTransitions("11-i")).toEqual(tableTransitions(TABLE));
  });

  it("the spec table has the same events, next states and actions as the table here", () => {
    const expected = {};
    for (const [event, byState] of Object.entries(TABLE)) {
      expected[event] = {};
      for (const [state, c] of Object.entries(byState)) expected[event][state] = { to: c.to, actions: [...c.actions] };
    }
    expect(specTableCells("11-i")).toEqual(expected);
  });
});
