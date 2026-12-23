import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return { ...actual, applyTheme: vi.fn(), waitForDOMStability: vi.fn().mockResolvedValue(true) };
});

import { renderWaitStateMachine } from "../js/classes/BlockEditController.ts";
import { CONFIG } from "../js/config.ts";
import { deferred } from "./helpers/fakeFs.ts";
import { setupEdit } from "./helpers/editStack.ts";
import { diagramTransitions, tableTransitions } from "./helpers/specDiagram.ts";
import { tap } from "./helpers/editDom.ts";
import type { EditStack } from "./helpers/editStack.ts";
import type MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";
import type { MarkdownBlock } from "../js/classes/MarkdownBlockModel.ts";

// Spec: 11-k, INV-52, INV-31.
// Why: The renders are promises that a test ends, so that each event comes in each state; the state is the field, because the two waiting states look the same outside (isBlockAboutToOpen).

const DOC = "Para one.\n\n| A | B |\n| --- | --- |\n| x | y |\n";
const NOT = "notWaiting";
const INSERTED = "waitingForInsertedBlock";
const EMPTY = "waitingForEmptyBlock";
const TABLE_INSERT = { kind: "insert" as const, raw: CONFIG.edit.tableTemplate, opens: "cell" as const };

let s: EditStack;
let sent: string[];
let renders: ReturnType<typeof deferred<void>>[];

afterEach(() => {
  s?.teardown();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function setup() {
  s = await setupEdit(DOC, { editMode: true });
  renders = [];
  const start = () => {
    renders.push(deferred<void>());
    return renders[renders.length - 1].promise;
  };
  const insertBlock = s.orchestrator.insertBlock.bind(s.orchestrator);
  vi.spyOn(s.orchestrator, "insertBlock").mockImplementation((raw, at) => ({ ...insertBlock(raw, at), rendering: start() }));
  vi.spyOn(s.orchestrator, "startEmptyDocument").mockImplementation(start);
  const dispatch = s.bec.dispatch.bind(s.bec);
  sent = [];
  vi.spyOn(s.bec, "dispatch").mockImplementation((event, target) => {
    if (event.endsWith("BlockRendered")) sent.push(event);
    else dispatch(event, target);
  });
}

const state = () => s.bec._currentRenderWaitState;
const insertRenderStarted = () => s.bec.dispatch("blockInsertRequested", TABLE_INSERT);
const emptyRenderStarted = () => s.bec.dispatch("emptyDocumentStarted");
const documentLeft = () => s.bec.dispatch("documentReplaced");

/** Summary: The function shall end the render at index (the latest one: -1) and let its follow-up run. */
async function renderFinished(index = -1) {
  renders.at(index)?.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

async function inState(name: string) {
  await setup();
  if (name === INSERTED) insertRenderStarted();
  if (name === EMPTY) emptyRenderStarted();
  expect(state()).toBe(name);
}

describe("AT-RWM 11-k the render wait state machine", () => {
  it("AT-RWM-01a should show exactly the transitions of the table in the spec diagram", () => {
    expect(diagramTransitions("11-k")).toEqual(tableTransitions(renderWaitStateMachine));
  });

  it.each([
    ["insertRenderStarted", insertRenderStarted, NOT, INSERTED, []],
    ["insertRenderStarted", insertRenderStarted, INSERTED, INSERTED, []],
    ["insertRenderStarted", insertRenderStarted, EMPTY, INSERTED, []],
    ["emptyRenderStarted", emptyRenderStarted, NOT, EMPTY, []],
    ["emptyRenderStarted", emptyRenderStarted, INSERTED, EMPTY, []],
    ["emptyRenderStarted", emptyRenderStarted, EMPTY, EMPTY, []],
    ["renderFinished", renderFinished, INSERTED, NOT, ["insertedBlockRendered"]],
    ["renderFinished", renderFinished, EMPTY, NOT, ["emptyBlockRendered"]],
    ["documentLeft", documentLeft, INSERTED, NOT, []],
    ["documentLeft", documentLeft, EMPTY, NOT, []],
  ] as [string, () => unknown, string, string, string[]][])("AT-RWM-01b should make the table's transition, events and isBlockAboutToOpen on %s in %3$s", async (_event, act, from, to, events) => {
    await inState(from);
    await act();
    expect(state()).toBe(to);
    expect(sent).toEqual(events);
    expect(s.bec.isBlockAboutToOpen()).toBe(to !== NOT);
  });

  it("AT-RWM-01c should change nothing on renderFinished and documentLeft in notWaiting", async () => {
    await inState(INSERTED);
    documentLeft();
    await renderFinished();
    documentLeft();
    expect(state()).toBe(NOT);
    expect(sent).toEqual([]);
  });

  it.each([
    ["an insert, then another insert", insertRenderStarted, insertRenderStarted, "insertedBlockRendered"],
    ["an insert, then an empty document", insertRenderStarted, emptyRenderStarted, "emptyBlockRendered"],
    ["an empty document, then an insert", emptyRenderStarted, insertRenderStarted, "insertedBlockRendered"],
    ["an empty document, then another one", emptyRenderStarted, emptyRenderStarted, "emptyBlockRendered"],
  ])("AT-RWM-02 should change nothing at the end of the first render and open the second (guard isLatestWait) for %s", async (_name, first, second, event) => {
    await setup();
    first();
    second();
    const waiting = state();
    await renderFinished(0);
    expect(state()).toBe(waiting);
    expect(sent).toEqual([]);
    await renderFinished(1);
    expect(state()).toBe(NOT);
    expect(sent).toEqual([event]);
  });

  it("AT-RWM-03a should end the wait and send nothing for another model since the insert (guard isAwaitedBlockGone)", async () => {
    await inState(INSERTED);
    s.bec.dispatch("undoRequested");
    await renderFinished();
    expect(state()).toBe(NOT);
    expect(sent).toEqual([]);
  });

  it("AT-RWM-03c should end the wait and send nothing for another model since the empty document (a full render) (guard isAwaitedBlockGone)", async () => {
    await inState(EMPTY);
    void s.orchestrator.renderAll();
    await renderFinished();
    expect(state()).toBe(NOT);
    expect(sent).toEqual([]);
  });

  it("AT-RWM-03b should end the wait and send nothing for a block of another kind (a document that could not be split)", async () => {
    await setup();
    const para = (s.orchestrator.getModel() as MarkdownBlockModel).getBlocks()[0] as Readonly<MarkdownBlock>;
    vi.spyOn(s.orchestrator, "insertBlock").mockReturnValue({ rendering: Promise.resolve(), blockId: para.id, lastBlockId: para.id });
    insertRenderStarted();
    await renderFinished();
    expect(state()).toBe(NOT);
    expect(sent).toEqual([]);
  });

  it("AT-RWM-04 should send the event, let 11-c ignore it and keep the keys waiting until the render ends when another block opened meanwhile (D5)", async () => {
    await inState(INSERTED);
    vi.mocked(s.bec.dispatch).mockRestore();
    tap(s.block((b) => b.raw.startsWith("Para")).el.firstElementChild as HTMLElement);
    s.bec.dispatch("escapePressed");
    expect(s.bec.isBlockAboutToOpen()).toBe(true);
    tap(s.block((b) => b.raw.startsWith("Para")).el.firstElementChild as HTMLElement);
    const dispatch = vi.spyOn(s.bec, "dispatch");
    await renderFinished();
    expect(dispatch.mock.calls.map(([event]) => event)).toEqual(["insertedBlockRendered"]);
    expect(s.bec.isBlockAboutToOpen()).toBe(false);
    expect(s.editor().value).toBe("Para one.");
  });

  it.each([
    ["inserted", insertRenderStarted],
    ["empty", emptyRenderStarted],
  ])("AT-RWM-05 should end the wait and log the name of the error, not its text, for an error while the %s block opens (CON-03)", async (name, start) => {
    await setup();
    vi.mocked(s.bec.dispatch).mockRestore();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    start();
    vi.spyOn(s.bec, "dispatch").mockImplementation(() => {
      throw new TypeError("text of the document");
    });
    await renderFinished();
    expect(state()).toBe(NOT);
    expect(log.mock.calls).toEqual([[`Opening the ${name} block failed:`, "TypeError"]]);
    vi.mocked(s.bec.dispatch).mockRestore();
  });

  it("AT-RWM-06 should keep nothing of the wait, whose block model would stay in memory, after the render ends", async () => {
    await inState(INSERTED);
    expect(s.bec._latestWait).not.toBeNull();
    await renderFinished();
    expect(s.bec._latestWait).toBeNull();
  });

  const WAITS: [name: string, start: () => void][] = [
    ["an insert", insertRenderStarted],
    ["an empty document", emptyRenderStarted],
  ];
  const LEAVING = ["documentReplaced", "documentCleared", "viewSwitchedToCode"];

  it.each(WAITS.flatMap(([name, start]) => LEAVING.map((event): [string, string, () => void] => [name, event, start])))(
    "AT-RWM-07a should wait for nothing, also after edit mode was left first, for %s and then %s before the render ends",
    async (_name, event, start) => {
      for (const isPaletteHidden of [false, true]) {
        await setup();
        start();
        if (isPaletteHidden) s.bec.dispatch("paletteHidden");
        s.bec.dispatch(event);
        expect(state()).toBe(NOT);
        expect(s.bec.isBlockAboutToOpen()).toBe(false);
        await renderFinished();
        expect(sent).toEqual([]);
        if (!isPaletteHidden) s.teardown();
      }
    },
  );

  it.each(WAITS)("AT-RWM-07b should report no block about to open outside edit mode after %s and then Esc, and one that opens back in edit mode", async (_name, start) => {
    await setup();
    start();
    s.bec.dispatch("escapePressed");
    expect(s.bec.isBlockAboutToOpen()).toBe(false);
    s.bec.dispatch("paletteShown");
    expect(s.bec.isBlockAboutToOpen()).toBe(true);
    await renderFinished();
    expect(sent).toHaveLength(1);
  });
});
