// Spec: 11-y, INV-02, INV-23, INV-121, INV-144, AT-NF8.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { documentDrawingStateMachine } from "../js/documentDrawingTransitions.ts";
import type { DocumentDrawingState } from "../js/documentDrawingTransitions.ts";
import type PlantUMLRenderer from "../js/classes/PlantUMLRenderer.ts";
import { applyMediaHeights } from "../js/domMediaHeights.ts";
import { diagramTransitions, tableTransitions } from "./helpers/specDiagram.ts";
import { setupEdit } from "./helpers/editStack.ts";
import type { EditStack } from "./helpers/editStack.ts";
import { sentBy } from "./helpers/consentParts.ts";
import { tap } from "./helpers/editDom.ts";

vi.mock("../js/utils.ts", async () => ({
  ...await vi.importActual<typeof import("../js/utils.ts")>("../js/utils.ts"),
  applyTheme: vi.fn(),
  showToast: vi.fn(),
  waitForDOMStability: vi.fn().mockResolvedValue(true),
}));

const STATES: DocumentDrawingState[] = ["nothingShown", "shown", "shownWithPagingBlocks", "redrawDue", "fullDrawFailed"];
type Trigger = keyof typeof documentDrawingStateMachine;
type Expected = readonly [DocumentDrawingState, ...string[]] | "-" | "error";
type Crossings = [Trigger, Expected, Expected, Expected, Expected, Expected];

const ROWS: Crossings[] = [
  ["documentDrawn", ["shown"], ["shown"], ["shown", "dropPagingBlocks"], ["shown"], ["shown"]],
  ["documentDrawFailed", ["fullDrawFailed"], ["fullDrawFailed"], ["fullDrawFailed", "dropPagingBlocks"], ["fullDrawFailed"], ["fullDrawFailed"]],
  ["documentRedrawFailed", "-", "-", "-", "-", ["fullDrawFailed", "tellDrawFailed"]],
  ["pagingBlocksDrawn", "error", ["shownWithPagingBlocks", "keepPagingBlocks"], ["shownWithPagingBlocks", "addPagingBlocks"], ["shownWithPagingBlocks", "keepPagingBlocks"], "error"],
  ["pagingDrawFailed", "error", ["redrawDue"], ["redrawDue", "dropPagingBlocks"], ["redrawDue"], "error"],
  ["changeDrawStarted", "-", "-", ["shown", "takePagingBlocks"], "-", "-"],
  ["changedBlocksDrawn", "-", "-", "-", ["shown"], "-"],
  ["changeDrawFailed", "-", ["redrawDue"], ["redrawDue", "dropPagingBlocks"], ["redrawDue"], "-"],
  ["changeRedrawFailed", ["nothingShown", "tellDrawFailed"], ["redrawDue", "tellDrawFailed"], ["redrawDue", "dropPagingBlocks", "tellDrawFailed"], ["redrawDue", "tellDrawFailed"], ["fullDrawFailed", "tellDrawFailed"]],
  ["documentLeft", "-", ["nothingShown"], ["nothingShown", "dropPagingBlocks"], ["nothingShown"], ["nothingShown"]],
];

const CELLS = ROWS.flatMap(([event, ...cells]) =>
  STATES.map((state, index): [Trigger, DocumentDrawingState, Expected] => [event, state, cells[index]]));

const BODY = "First.\n\nLast.\n";
const DIAGRAM = "```plantuml\n@startuml\nSecret -> Reader\n@enduml\n```";
const ORIGINAL = "```plantuml\n@startuml\nOriginal -> Reader\n@enduml\n```";

let s: EditStack;

beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  s = await setupEdit(BODY);
});

afterEach(() => {
  s?.teardown();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const first = () => s.block((block) => block.raw.startsWith("First"));
const last = () => s.block((block) => block.raw.startsWith("Last"));
const commit = (text: string) => s.drawing.editing.commitBlock(first().block.id, text);

function failPlacement() {
  vi.spyOn(s.markdownRenderer, "_placeInOrder").mockImplementationOnce(() => {
    throw new RangeError("placement failed");
  });
}

function waitForLibrary() {
  let resume!: (redrawn: boolean) => void;
  let entered!: () => void;
  const waiting = new Promise<void>((resolve) => { entered = resolve; });
  const library = new Promise<boolean>((resolve) => { resume = resolve; });
  vi.spyOn(s.drawing.diagrams, "requestMissingLibraries").mockImplementationOnce(() => {
    entered();
    return library;
  });
  return { waiting, resume };
}

describe("AT-NF8 11-y document drawing", () => {
  it("AT-NF8-01 should match the transitions of the diagram", () => {
    expect(diagramTransitions("11-y")).toEqual(tableTransitions(documentDrawingStateMachine));
    expect(Object.keys(documentDrawingStateMachine)).toEqual(ROWS.map(([event]) => event));
    expect(CELLS).toHaveLength(50);
  });

  it.each(CELLS)("AT-NF8-02 should handle %s in %s with the specified actions", (event, state, expected) => {
    const rendering = s.drawing.rendering;
    const told = vi.fn();
    rendering.setListener({ onBlockSplitFailed: vi.fn(), onDrawFailed: told });
    rendering._currentDocumentDrawingState = state;
    const pending = state === "shownWithPagingBlocks";
    const firstBlock = first();
    const lastBlock = last();
    rendering._drawing.pagingBlockIds = pending ? new Set([firstBlock.block.id]) : null;
    const actions = vi.spyOn(rendering, "_runDrawingAction");
    const blocks = event === "pagingBlocksDrawn" ? [lastBlock.el] : [];
    const log = vi.mocked(console.error);
    log.mockClear();

    rendering._postDrawing(s.drawing.body.getGeneration(), event, blocks);

    const [next, ...effects] = typeof expected === "string" ? [state] : expected;
    expect(rendering._currentDocumentDrawingState).toBe(next);
    expect(actions.mock.calls.map(([action]) => action)).toEqual(effects);
    expect(told).toHaveBeenCalledTimes(effects.includes("tellDrawFailed") ? 1 : 0);
    expect(log.mock.calls).toEqual(expected === "error" ? [[`Unexpected drawing event ${event} in ${state}`]] : []);
    const ids = rendering._drawing.pagingBlockIds;
    if (effects.includes("takePagingBlocks")) expect(blocks).toEqual([firstBlock.el]);
    if (next !== "shownWithPagingBlocks") expect(ids).toBeNull();
    else if (effects.includes("keepPagingBlocks")) expect(ids).toEqual(new Set([lastBlock.block.id]));
    else if (effects.includes("addPagingBlocks")) expect(ids).toEqual(new Set([firstBlock.block.id, lastBlock.block.id]));
    else expect(ids).toEqual(new Set([firstBlock.block.id]));
  });

  it("AT-NF8-14 should throw for an action that the class does not know", () => {
    const pending = new Set([1]);
    s.drawing.rendering._drawing.pagingBlockIds = pending;
    expect(() => s.drawing.rendering._runDrawingAction("takePagingBlock", [])).toThrow("Unknown drawing action: takePagingBlock");
    expect(s.drawing.rendering._drawing.pagingBlockIds).toBe(pending);
  });

  it("AT-NF8-03 should restore the old picture and redraw every block after paging throws", async () => {
    const old = first().el;
    const redraw = vi.spyOn(s.markdownRenderer, "redrawBlocks");
    const queued = commit("First changed.");
    failPlacement();
    expect(() => s.drawing.rendering.showCommittedBlocksForPaging()).toThrow("placement failed");
    expect(old.isConnected).toBe(true);
    expect(s.preview.textContent).toContain("First.");
    expect(s.drawing.rendering._currentDocumentDrawingState).toBe("redrawDue");
    await queued;
    expect(redraw).toHaveBeenCalledTimes(1);
    expect(s.preview.textContent).toContain("First changed.");
    expect(old.isConnected).toBe(false);
    expect(s.drawing.rendering._currentDocumentDrawingState).toBe("shown");
  });

  it("AT-NF8-04 should keep every block due when paging fails during a library wait", async () => {
    const gate = waitForLibrary();
    const rendering = s.drawing.rendering;
    const redraw = vi.spyOn(s.markdownRenderer, "redrawBlocks");
    const earlier = commit("First change.");
    await gate.waiting;
    const later = commit("First latest.");
    failPlacement();
    expect(() => rendering.showCommittedBlocksForPaging()).toThrow("placement failed");
    gate.resume(false);
    await earlier;
    await later;
    expect(redraw).toHaveBeenCalledTimes(1);
    expect(s.preview.textContent).toContain("First latest.");
    expect(rendering._currentDocumentDrawingState).toBe("shown");
  });

  it.each([false, true])("AT-NF8-05 should exclude paging sources from a late full render with an original diagram present %s", async (hasOriginal) => {
    const gate = waitForLibrary();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const sent = sentBy(s.drawing.sending._drawing as PlantUMLRenderer);
    const full = s.drawing.viewKind.loadMarkdown(hasOriginal ? `${BODY}\n${ORIGINAL}\n` : BODY, "light");
    await gate.waiting;
    const queued = commit(DIAGRAM);
    expect(s.drawing.rendering.showCommittedBlocksForPaging()).toBe(true);
    expect(s.preview.querySelector("code.language-plantuml")?.textContent).toContain("Secret");
    expect(confirm).not.toHaveBeenCalled();
    gate.resume(false);
    await full;
    await queued;
    expect(confirm).toHaveBeenCalledTimes(hasOriginal ? 1 : 0);
    expect(sent).toHaveLength(hasOriginal ? 1 : 0);
    if (hasOriginal) expect(sent[0]).toContain("Original");
    expect(s.preview.querySelectorAll(".plantuml-pending")).toHaveLength(1);
    const button = s.preview.querySelector<HTMLButtonElement>(".plantuml-pending button");
    expect(button).not.toBeNull();
    button?.click();
    expect(sent.at(-1)).toContain("Secret");
    expect(confirm).toHaveBeenCalledTimes(hasOriginal ? 2 : 1);
  });

  it("AT-NF8-06 should keep later paging blocks for the next change while a change waits", async () => {
    const gate = waitForLibrary();
    const earlier = commit("First change.");
    await gate.waiting;
    const later = s.drawing.editing.commitBlock(last().block.id, DIAGRAM);
    const rendering = s.drawing.rendering;
    const taken = vi.spyOn(rendering, "_runDrawingAction");
    expect(rendering.showCommittedBlocksForPaging()).toBe(true);
    expect(rendering._currentDocumentDrawingState).toBe("shownWithPagingBlocks");
    gate.resume(false);
    await earlier;
    await later;
    expect(taken.mock.calls.map(([action]) => action)).toEqual(["keepPagingBlocks", "takePagingBlocks"]);
    expect(s.preview.querySelectorAll(".plantuml-pending")).toHaveLength(1);
    expect(rendering._drawing.pagingBlockIds).toBeNull();
  });

  it("AT-NF8-07 should finish the drawing when the shown listener throws", async () => {
    const rendering = s.drawing.rendering;
    const finished = vi.fn();
    rendering.setListener({ onBlockSplitFailed: vi.fn(), onDrawFailed: vi.fn(), onMarkdownDrawn: finished });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await rendering.renderAll(ORIGINAL, () => { throw new TypeError("private document text"); });
    expect(finished).toHaveBeenCalledOnce();
    expect(confirm).toHaveBeenCalledOnce();
    expect(s.preview.querySelector(".plantuml-error")).not.toBeNull();
    expect(console.error).toHaveBeenCalledWith(`A step beside the drawing of render generation ${s.drawing.body.getGeneration()} failed:`, "TypeError");
  });

  it.each(["replace", "height"])("AT-NF8-08 should settle the image promise and release its listeners after a %s failure", async (failure) => {
    const renderer = s.drawing.sending._drawing as PlantUMLRenderer;
    const root = document.createElement("div");
    root.innerHTML = '<pre><code class="language-plantuml">test</code></pre>';
    s.preview.append(root);
    applyMediaHeights(root, { diagrams: [120], images: [] });
    const sent = renderer.send(root.querySelector("code") as HTMLElement, "test", "light");
    const box = sent.box as HTMLElement;
    const image = box.querySelector("img") as HTMLImageElement;
    expect(box.style.minHeight).toBe("120px");
    const fail = () => { throw new RangeError("private document text"); };
    if (failure === "replace") vi.spyOn(image, "replaceWith").mockImplementationOnce(fail);
    else vi.spyOn(box.style, "setProperty").mockImplementationOnce(fail);
    image.dispatchEvent(new Event("error"));
    await expect(sent.hasImage).resolves.toBe(false);
    expect([image.onload, image.onerror]).toEqual([null, null]);
    if (failure === "replace") expect(box.style.minHeight).toBe("");
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("PlantUML image completion at diagram"), "RangeError");
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("private document text");
  });

  it("AT-NF8-09 should reject old results and refuse paging before the current document is shown", async () => {
    const rendering = s.drawing.rendering;
    const generation = s.drawing.body.getGeneration();
    expect(rendering.isCurrentDocumentShown()).toBe(true);
    const next = rendering.renderAll("Next.\n");
    expect(rendering.isCurrentDocumentShown()).toBe(false);
    expect(rendering.showCommittedBlocksForPaging()).toBe(false);
    const step = vi.spyOn(rendering, "_step");
    expect(rendering._postDrawing(generation, "changeRedrawFailed")).toBe(false);
    expect(step).not.toHaveBeenCalled();
    await next;
    expect(rendering.isCurrentDocumentShown()).toBe(true);
    rendering.forgetRendered();
    expect(rendering._renderedGeneration).toBeNull();
    expect(rendering.isCurrentDocumentShown()).toBe(false);
    expect(rendering.showCommittedBlocksForPaging()).toBe(false);
  });

  it("AT-NF8-10 should keep the shown generation after a full render fails beyond block placement", async () => {
    const gate = waitForLibrary();
    const rendering = s.drawing.rendering;
    const draws = vi.spyOn(s.markdownRenderer, "renderBlocks");
    vi.spyOn(rendering.mermaidRenderer, "render").mockRejectedValueOnce(new Error("diagram failed"));
    const full = rendering.renderAll(BODY);
    await gate.waiting;
    const queued = commit("First latest.");
    gate.resume(false);
    await full;
    await queued;
    expect(draws).toHaveBeenCalledTimes(1);
    expect(rendering.isCurrentDocumentShown()).toBe(true);
    expect(s.preview.textContent).toContain("First latest.");
  });

  it("AT-NF8-11 should force every block on the next paging draw after a paging failure", async () => {
    const rendering = s.drawing.rendering;
    const queued = commit("First latest.");
    failPlacement();
    expect(() => rendering.showCommittedBlocksForPaging()).toThrow("placement failed");
    const redraw = vi.spyOn(s.markdownRenderer, "redrawBlocks");
    expect(rendering.showCommittedBlocksForPaging()).toBe(true);
    expect(redraw).toHaveBeenCalledOnce();
    expect(s.preview.textContent).toContain("First latest.");
    expect(rendering._currentDocumentDrawingState).toBe("shownWithPagingBlocks");
    await queued;
    expect(rendering._currentDocumentDrawingState).toBe("shown");
  });

  it("AT-NF8-13 (INV-02, INV-23) should give a cell diagram a placeholder after paging during a full render", async () => {
    const gate = waitForLibrary();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const full = s.drawing.viewKind.loadMarkdown('| Note |\n| --- |\n| <span>Old</span> |\n', "light");
    await gate.waiting;
    const { el } = s.block((block) => block.type === "table");
    const cell = el.querySelector("td")!;
    try {
      tap(cell);
      expect(cell.classList.contains("grsmd-cell-raw")).toBe(true);
      (cell.firstChild as Text).data = '<code class="language-plantuml">@startuml&#10;Secret -> Reader&#10;@enduml</code>';
      cell.dispatchEvent(new Event("input", { bubbles: true }));
      expect(s.bec.take("commitRequested")).toBe(true);
      expect(s.drawing.rendering.showCommittedBlocksForPaging()).toBe(true);
      expect(el.querySelector("code.language-plantuml")?.textContent).toContain("Secret");
    } finally {
      gate.resume(false);
      await full;
      await s.drawing.queue.rendered();
    }
    expect(confirm).not.toHaveBeenCalled();
    expect(cell.querySelector(".plantuml-pending button")).not.toBeNull();
  });

  it("AT-NF8-12 should queue a document departure until the failure notification ends", () => {
    const rendering = s.drawing.rendering;
    const states: DocumentDrawingState[] = [];
    rendering.setListener({
      onBlockSplitFailed: vi.fn(),
      onDrawFailed: () => {
        rendering.forgetRendered();
        states.push(rendering._currentDocumentDrawingState);
      },
    });
    rendering._postDrawing(s.drawing.body.getGeneration(), "changeRedrawFailed");
    expect(states).toEqual(["redrawDue"]);
    expect(rendering._currentDocumentDrawingState).toBe("nothingShown");
  });
});
