import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return {
    ...actual,
    applyTheme: vi.fn(),
    showToast: vi.fn(),
    waitForDOMStability: vi.fn().mockResolvedValue(true),
  };
});

import EventTurn from "../js/classes/EventTurn.ts";
import { listenToDrawingSide } from "../js/drawingSide.ts";
import { connectedDrawing } from "./helpers/connectedDrawing.ts";
import type { DrawingSide, DrawingSideListener } from "../js/drawingSide.ts";
import BlockCaretMap from "../js/classes/BlockCaretMap.ts";
import ApplicationState from "../js/classes/ApplicationState.ts";
import MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";
import { CONFIG } from "../js/config.ts";
import { waitForDOMStability } from "../js/utils.ts";
import { makeLexer } from "./helpers/samples.ts";
import { deferred } from "./helpers/fakeFs.ts";
import { fakePlantUmlPage } from "./helpers/fakePlantUmlPage.ts";
import { viewPortOf } from "./helpers/viewPort.ts";
import type { Mock } from "vitest";
import type { BlockChange, MarkdownBlock } from "../js/classes/MarkdownBlockModel.ts";
import type MarkdownRenderer from "../js/classes/MarkdownRenderer.ts";
import type MermaidRenderer from "../js/classes/MermaidRenderer.ts";
import type ScrollMemento from "../js/classes/ScrollMemento.ts";
import type SourceFileRenderer from "../js/classes/SourceFileRenderer.ts";

const lexer = makeLexer();
const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

// Why: A real MarkdownBlockModel is inside the drawing, and the drawing side is fake.
function setup() {
  const calls: string[] = [];
  const elements = new Map();
  const elementFor = (id: number) => {
    if (!elements.has(id)) elements.set(id, { id, name: `el${id}` });
    return elements.get(id);
  };
  const markdownRenderer = {
    lex: (src: string) => lexer(src),
    render: vi.fn().mockResolvedValue(undefined),
    renderBlocks: vi.fn((model) => {
      calls.push("renderBlocks");
      for (const b of model.getBlocks()) elementFor(b.id);
    }),
    replaceBlocks: vi.fn((rendered: MarkdownBlockModel, current: MarkdownBlockModel) => {
      calls.push("replaceBlocks");
      return current.getBlocks().filter((b) => rendered.findIndexById(b.id) < 0).map((b) => elementFor(b.id));
    }),
    redrawBlocks: vi.fn((current: MarkdownBlockModel) => {
      calls.push("redrawBlocks");
      return current.getBlocks().map((b) => elementFor(b.id));
    }),
    getBlockElement: vi.fn((id) => elements.get(id) ?? null),
    keepShownBlocks: vi.fn(() => []),
    stillShown: vi.fn((blocks: object[]) => blocks),
  };
  const mermaidRenderer = {
    render: vi.fn(async () => {
      calls.push("mermaid");
    }),
  };
  const { page: plantUmlPage, drawing: plantumlRenderer } = fakePlantUmlPage([]);
  let anchorSeq = 0;
  const scrollManager: Record<string, Mock> = {
    readScrollTop: vi.fn().mockReturnValue(0),
    restore: vi.fn(),
    watchUserMoves: vi.fn(() => ({ place: () => null, stop: vi.fn() })),
    captureBlockPlace: vi.fn().mockReturnValue(null),
    captureShownBlocks: vi.fn(() => []),
    shownTopEdge: vi.fn(() => 0),
    isPulledBackFrom: vi.fn(() => false),
    letGoOfPlace: vi.fn(),
    holdPlace: vi.fn(() => ({ follow: vi.fn(), stop: vi.fn() })),
    captureAnchor: vi.fn((el) => {
      calls.push(`capture:${el?.name ?? "null"}`);
      return el ? { offsetTop: 100 + anchorSeq++ } : null;
    }),
    restoreAnchor: vi.fn((_anchor, el) => {
      calls.push(`restore:${el?.name ?? "null"}`);
    }),
  };
  const sourceFileRenderer = {
    render: vi.fn().mockResolvedValue(undefined),
    reload: vi.fn(),
    destroy: vi.fn(),
  };
  const state = new ApplicationState();
  const drawing = connectedDrawing(
    state,
    markdownRenderer as unknown as MarkdownRenderer,
    mermaidRenderer as unknown as MermaidRenderer,
    { ...plantumlRenderer, useLibrary: vi.fn() },
    scrollManager as unknown as ScrollMemento,
    viewPortOf(document.createElement("div")),
    sourceFileRenderer as unknown as SourceFileRenderer,
    new EventTurn(),
  );
  const plantUmlStep = vi.spyOn(drawing.sending, "runPlantUmlStep").mockImplementation(async ({ mode }) => void calls.push(`plantuml:${mode}`));
  const listener = { onModelChanged: vi.fn() };
  listenToDrawingSide(drawing, listener as unknown as DrawingSideListener);
  const ids = () => (drawing.body.getModel() as MarkdownBlockModel).getBlocks().map((b) => b.id);
  const idOf = (text: string) => ((drawing.body.getModel() as MarkdownBlockModel).getBlocks().find((b) => b.raw.trim() === text) as Readonly<MarkdownBlock>).id;
  return {
    drawing,
    state,
    markdownRenderer,
    mermaidRenderer,
    plantUmlPage,
    plantUmlStep,
    scrollManager,
    sourceFileRenderer,
    listener,
    calls,
    elements,
    elementFor,
    ids,
    idOf,
  };
}

async function loaded(body = "A\n\nB\n\nC\n") {
  const t = setup();
  await t.drawing.viewKind.loadMarkdown(body, "light");
  t.calls.length = 0;
  vi.clearAllMocks();
  return t;
}

describe("EditMarkdownBody (INV-47, INV-48, spec 5.14.3)", () => {
  beforeEach(() => {
    vi.mocked(waitForDOMStability).mockResolvedValue(true);
  });

  it("AT-ORC-01 should update the model and notify synchronously, before any await, on commitBlock", async () => {
    const t = await loaded();
    t.drawing.editing.commitBlock(t.idOf("B"), "B2");
    expect(t.drawing.body.getBody()).toBe("A\n\nB2\n\nC\n");
    expect(t.state.markdownText).toBe("A\n\nB2\n\nC\n");
    expect(t.listener.onModelChanged).toHaveBeenCalledTimes(1);
    expect(t.listener.onModelChanged.mock.calls[0][0].isChanged).toBe(true);
  });

  it("AT-ORC-02 should queue the render, so that it has not run when commitBlock returns and the promise settles after it", async () => {
    const t = await loaded();
    const p = t.drawing.editing.commitBlock(t.idOf("B"), "B2");
    expect(t.markdownRenderer.replaceBlocks).not.toHaveBeenCalled();
    await p;
    expect(t.markdownRenderer.replaceBlocks).toHaveBeenCalledTimes(1);
  });

  it("AT-ORC-03 should notify nothing, queue nothing and keep the undo state for an unchanged commit", async () => {
    const t = await loaded();
    await t.drawing.editing.commitBlock(t.idOf("B"), "B");
    expect(t.listener.onModelChanged).not.toHaveBeenCalled();
    expect(t.markdownRenderer.replaceBlocks).not.toHaveBeenCalled();
    expect(t.drawing.body.canUndo()).toBe(false);
  });

  it("AT-ORC-04 should run renders one after another, the second going from the first's model to the latest", async () => {
    const t = await loaded();
    const gate = deferred();
    t.mermaidRenderer.render.mockImplementationOnce(() => gate.promise);
    const p1 = t.drawing.editing.commitBlock(t.idOf("A"), "A2");
    await flush();
    const p2 = t.drawing.editing.commitBlock(t.idOf("C"), "C2");
    await flush();
    expect(t.markdownRenderer.replaceBlocks).toHaveBeenCalledTimes(1);
    gate.resolve();
    await Promise.all([p1, p2]);
    expect(t.markdownRenderer.replaceBlocks).toHaveBeenCalledTimes(2);
    const [first, second] = t.markdownRenderer.replaceBlocks.mock.calls;
    expect(second[0]).toBe(first[1]);
    expect(second[1]).toBe(t.drawing.body.getModel());
  });

  it("AT-ORC-05 should collapse queued commits, so that the last render shows the latest model with the last anchor", async () => {
    const t = await loaded("A\n\nB\n\nC\n\nD\n");
    const gate = deferred();
    t.mermaidRenderer.render.mockImplementationOnce(() => gate.promise);
    const p1 = t.drawing.editing.commitBlock(t.idOf("A"), "A2");
    await flush();
    t.drawing.editing.commitBlock(t.idOf("B"), "B2");
    const p3 = t.drawing.editing.commitBlock(t.idOf("C"), "C2");
    const lastAnchorId = t.listener.onModelChanged.mock.lastCall?.[0].anchorBlockId;
    gate.resolve();
    await Promise.all([p1, p3]);
    const renders = t.markdownRenderer.replaceBlocks.mock.calls;
    expect(renders).toHaveLength(2); // Why: The first render was at work already, and the two commits after it share one.
    expect(renders.at(-1)?.[1]).toBe(t.drawing.body.getModel());
    const lastRestores = t.scrollManager.restoreAnchor.mock.calls.slice(-2);
    for (const [, el] of lastRestores) expect(el).toBe(t.elements.get(lastAnchorId));
    expect(lastRestores[0][0]).toBe(t.scrollManager.captureAnchor.mock.results.at(-1)?.value);
  });

  it("AT-ORC-06 should capture the anchor synchronously on the old element and restore it after DOM stability (only the anchor block changed: nothing above it moved, so no correction right after the swap)", async () => {
    const t = await loaded();
    const bId = t.idOf("B");
    const p = t.drawing.editing.commitBlock(bId, "B2");
    expect(t.calls).toEqual([`capture:el${bId}`]);
    await p;
    const newId = t.idOf("B2");
    expect(t.calls).toEqual([`capture:el${bId}`, "replaceBlocks", "mermaid", "plantuml:placeholder", `restore:el${newId}`]);
    expect(waitForDOMStability).toHaveBeenCalled();
  });

  it("AT-ORC-06b should also restore the anchor right after the swap when the block count changes (a split)", async () => {
    const t = await loaded();
    const bId = t.idOf("B");
    await t.drawing.editing.commitBlock(bId, "B2\n\nB3");
    const newId = t.idOf("B2");
    expect(t.calls).toEqual([
      `capture:el${bId}`,
      "replaceBlocks",
      `restore:el${newId}`,
      "mermaid",
      "plantuml:placeholder",
      `restore:el${newId}`,
    ]);
  });

  it("should use an anchor taken before the editor closed in a commit given it, and capture nothing itself", async () => {
    const t = await loaded();
    const anchor = { offsetTop: 42 };
    await t.drawing.editing.commitBlock(t.idOf("B"), "B2", anchor);
    expect(t.scrollManager.captureAnchor).not.toHaveBeenCalled();
    expect(t.scrollManager.restoreAnchor.mock.lastCall?.[0]).toBe(anchor);
  });

  it("AT-ORC-07 should restore the body synchronously, notify, disable undo and queue a render on undo", async () => {
    const t = await loaded();
    await t.drawing.editing.commitBlock(t.idOf("B"), "B2");
    vi.clearAllMocks();
    const p = t.drawing.editing.undoLastCommit();
    expect(t.drawing.body.getBody()).toBe("A\n\nB\n\nC\n");
    expect(t.listener.onModelChanged).toHaveBeenCalledTimes(1);
    expect(t.drawing.body.canUndo()).toBe(false);
    expect(t.markdownRenderer.replaceBlocks).not.toHaveBeenCalled();
    await p;
    expect(t.markdownRenderer.replaceBlocks).toHaveBeenCalledTimes(1);
  });

  it("AT-ORC-08 should not overwrite the undo record by an unchanged commit", async () => {
    const t = await loaded();
    await t.drawing.editing.commitBlock(t.idOf("A"), "A2");
    await t.drawing.editing.commitBlock(t.idOf("B"), "B");
    await t.drawing.editing.undoLastCommit();
    expect(t.drawing.body.getBody()).toBe("A\n\nB\n\nC\n");
  });

  it("AT-ORC-09 should undo every unit in turn, and redo in turn (INV-48, owner ruling D4)", async () => {
    const t = await loaded();
    await t.drawing.editing.commitBlock(t.idOf("A"), "A2");
    await t.drawing.editing.commitBlock(t.idOf("C"), "C2");
    expect(t.drawing.body.canRedo()).toBe(false);
    await t.drawing.editing.undoLastCommit();
    expect(t.drawing.body.getBody()).toBe("A2\n\nB\n\nC\n");
    expect(t.drawing.body.canUndo()).toBe(true);
    expect(t.drawing.body.canRedo()).toBe(true);
    await t.drawing.editing.undoLastCommit();
    expect(t.drawing.body.getBody()).toBe("A\n\nB\n\nC\n");
    expect(t.drawing.body.canUndo()).toBe(false);
    await t.drawing.editing.undoLastCommit();
    expect(t.drawing.body.getBody()).toBe("A\n\nB\n\nC\n");
    await t.drawing.editing.redoLastCommit();
    expect(t.drawing.body.getBody()).toBe("A2\n\nB\n\nC\n");
    await t.drawing.editing.redoLastCommit();
    expect(t.drawing.body.getBody()).toBe("A2\n\nB\n\nC2\n");
    expect(t.drawing.body.canRedo()).toBe(false);
    await t.drawing.editing.redoLastCommit();
    expect(t.drawing.body.getBody()).toBe("A2\n\nB\n\nC2\n");
    expect(t.drawing.body.canUndo()).toBe(true);
  });

  // Why: Undo took the version out of its record first, so an error on the way took the text of a Redo away for good (RVF-99).
  it.each([
    ["the ids of the blocks", (_t: ReturnType<typeof setup>) => vi.spyOn(MarkdownBlockModel.prototype, "withNextBlockId")],
    ["the place on screen", (t: ReturnType<typeof setup>) => vi.spyOn(t.scrollManager, "captureAnchor")],
    ["the body", (_t: ReturnType<typeof setup>) => vi.spyOn(MarkdownBlockModel.prototype, "toBody")],
  ] as [string, (t: ReturnType<typeof setup>) => Mock][])("AT-ORC-44 (INV-48) should lose no version of undo and redo when %s cannot be worked out", async (_what, spyOn) => {
    const t = await loaded();
    await t.drawing.editing.commitBlock(t.idOf("A"), "A2");
    await t.drawing.editing.commitBlock(t.idOf("C"), "C2");
    const bodies = ["A2\n\nB\n\nC2\n", "A2\n\nB\n\nC\n", "A\n\nB\n\nC\n"];
    const failing = () => {
      throw new Error("mistake in the program");
    };
    spyOn(t).mockImplementationOnce(failing);
    expect(() => t.drawing.editing.undoLastCommit()).toThrow();
    const seen = [t.drawing.body.getBody()];
    await t.drawing.editing.undoLastCommit();
    seen.push(t.drawing.body.getBody());
    await t.drawing.editing.undoLastCommit();
    seen.push(t.drawing.body.getBody());
    expect(seen).toEqual(bodies);
    spyOn(t).mockImplementationOnce(failing);
    expect(() => t.drawing.editing.redoLastCommit()).toThrow();
    await t.drawing.editing.redoLastCommit();
    await t.drawing.editing.redoLastCommit();
    expect([t.drawing.body.getBody(), t.drawing.body.canRedo()]).toEqual([bodies[0], false]);
  });

  it("AT-ORC-09b should keep at most CONFIG.edit.undoMaxSteps units, the oldest going first", async () => {
    expect(CONFIG.edit.undoMaxSteps).toBe(30);
    const t = await loaded("A0\n");
    const max = CONFIG.edit.undoMaxSteps;
    for (let i = 1; i <= max + 5; i++) await t.drawing.editing.commitBlock((t.drawing.body.getModel() as MarkdownBlockModel).getBlocks()[0].id, `A${i}`);
    let undone = 0;
    while (t.drawing.body.canUndo()) {
      await t.drawing.editing.undoLastCommit();
      undone++;
    }
    expect(undone).toBe(max);
    expect(t.drawing.body.getBody()).toBe("A5\n");
    let redone = 0;
    while (t.drawing.body.canRedo()) {
      await t.drawing.editing.redoLastCommit();
      redone++;
    }
    expect(redone).toBe(max);
    expect(t.drawing.body.getBody()).toBe(`A${max + 5}\n`);
  });

  it("AT-ORC-09c should empty the redo record on a new unit after an undo, and both records on a full render and a cleared document (D6)", async () => {
    const t = await loaded();
    await t.drawing.editing.commitBlock(t.idOf("A"), "A2");
    await t.drawing.editing.undoLastCommit();
    expect(t.drawing.body.canRedo()).toBe(true);
    await t.drawing.editing.commitBlock(t.idOf("B"), "B2");
    expect(t.drawing.body.canRedo()).toBe(false);
    const records = () => [t.drawing.body.canUndo(), t.drawing.body.canRedo()];
    const fillBothRecords = async (texts: string[]) => {
      for (const text of texts) await t.drawing.editing.commitBlock(t.ids()[0], text);
      await t.drawing.editing.undoLastCommit();
      expect(records()).toEqual([true, true]);
    };
    await fillBothRecords(["One", "Two"]);
    await t.drawing.rendering.renderAll();
    expect(records()).toEqual([false, false]);
    await fillBothRecords(["Three", "Four"]);
    t.drawing.viewKind._clearDocument();
    expect(records()).toEqual([false, false]);
  });

  it("AT-ORC-09d should keep the id counter in a redone model: ids given after it are larger than every id before (R4)", async () => {
    const t = await loaded();
    const seen = new Set(t.ids());
    await t.drawing.editing.commitBlock(t.idOf("B"), "B2");
    t.ids().forEach((id) => seen.add(id));
    await t.drawing.editing.undoLastCommit();
    await t.drawing.editing.redoLastCommit();
    expect(t.drawing.body.getBody()).toBe("A\n\nB2\n\nC\n");
    await t.drawing.editing.commitBlock(t.idOf("C"), "C9");
    expect(t.idOf("C9")).toBeGreaterThan(Math.max(...seen));
  });

  it("AT-ORC-10 should give after an undo ids larger than every id given before", async () => {
    const t = await loaded();
    const seen = new Set(t.ids());
    await t.drawing.editing.commitBlock(t.idOf("B"), "B2");
    t.ids().forEach((id) => seen.add(id));
    await t.drawing.editing.undoLastCommit();
    await t.drawing.editing.commitBlock(t.idOf("C"), "C9");
    const fresh = t.idOf("C9");
    expect(fresh).toBeGreaterThan(Math.max(...seen));
  });

  describe("AT-ORC-11 undo anchor (spec 5.14.9)", () => {
    it("should use the element of the first restored block when it is still known", async () => {
      const t = await loaded();
      const bId = t.idOf("B");
      await t.drawing.editing.commitBlock(bId, "B2");
      t.calls.length = 0;
      const p = t.drawing.editing.undoLastCommit();
      expect(t.calls[0]).toBe(`capture:el${bId}`);
      await p;
      // Why: Only the restored block changed (same count), so there is one correction, after DOM stability.
      expect(t.calls.filter((c) => c.startsWith("restore:"))).toEqual([`restore:el${bId}`]);
    });

    it("should fall back to the element now at the same position", async () => {
      const t = await loaded();
      const bId = t.idOf("B");
      await t.drawing.editing.commitBlock(bId, "B2");
      t.elements.delete(bId);
      const b2 = t.idOf("B2");
      t.calls.length = 0;
      t.drawing.editing.undoLastCommit();
      expect(t.calls[0]).toBe(`capture:el${b2}`);
    });

    it("should take no anchor when no element is known, or when the restored document is empty", async () => {
      const t = await loaded("Only\n");
      await t.drawing.editing.commitBlock(t.idOf("Only"), "Other");
      t.elements.clear();
      t.calls.length = 0;
      vi.clearAllMocks();
      await t.drawing.editing.undoLastCommit();
      expect(t.scrollManager.captureAnchor).not.toHaveBeenCalled();
      expect(t.scrollManager.restoreAnchor).not.toHaveBeenCalled();

      const e = await loaded("");
      await e.drawing.editing.insertBlock("New", { afterBlockId: null }).rendering;
      e.calls.length = 0;
      vi.clearAllMocks();
      await e.drawing.editing.undoLastCommit();
      expect(e.drawing.body.getBody()).toBe("");
      expect(e.scrollManager.restoreAnchor).not.toHaveBeenCalled();
    });
  });

  it.each([
    ["full render (reRender)", (o: DrawingSide) => o.rendering.reRender("dark")],
    ["loadMarkdown", (o: DrawingSide) => o.viewKind.loadMarkdown("X\n", "light")],
    ["startEmptyDocument", (o: DrawingSide) => o.viewKind.startEmptyDocument()],
    ["clearDocument", (o: DrawingSide) => o.viewKind._clearDocument()],
    ["clear", (o: DrawingSide) => o.viewKind.clear()],
  ])("AT-ORC-12 should empty the undo record on %s", async (_n, act) => {
    const t = await loaded();
    await t.drawing.editing.commitBlock(t.idOf("B"), "B2");
    expect(t.drawing.body.canUndo()).toBe(true);
    await act(t.drawing);
    expect(t.drawing.body.canUndo()).toBe(false);
  });

  it("AT-ORC-13 should make insertBlock one undoable change, appending at the end without a block", async () => {
    const t = await loaded();
    await t.drawing.editing.insertBlock("T", { afterBlockId: t.idOf("A") }).rendering;
    expect(t.drawing.body.getBody()).toBe("A\n\nT\n\nB\n\nC\n");
    expect(t.listener.onModelChanged).toHaveBeenCalledTimes(1);
    expect(t.drawing.body.canUndo()).toBe(true);
    await t.drawing.editing.undoLastCommit();
    expect(t.drawing.body.getBody()).toBe("A\n\nB\n\nC\n");
    await t.drawing.editing.insertBlock("E", { afterBlockId: null }).rendering;
    expect(t.drawing.body.getBody()).toBe("A\n\nB\n\nC\n\nE\n"); // Why: The last newline stays (L1).
  });

  it("AT-ORC-56 (INV-48) should undo and redo an insertion at the end with a lookup count independent of document size", async () => {
    async function lookupsFor(blockCount: number) {
      const body = Array.from({ length: blockCount }, (_, index) => `Block ${index}`).join("\n\n") + "\n";
      const t = await loaded(body);
      await t.drawing.editing.insertBlock("New tail", { afterBlockId: null }).rendering;
      const edited = `${body}\nNew tail\n`;
      expect(t.drawing.body.getBody()).toBe(edited);

      const findIndexById = vi.spyOn(MarkdownBlockModel.prototype, "findIndexById");
      try {
        // Why: The rendering mock adds a lookup per block after the synchronous anchor selection.
        const undone = t.drawing.editing.undoLastCommit();
        const undoLookups = findIndexById.mock.calls.length;
        await undone;
        expect(t.drawing.body.getBody()).toBe(body);

        findIndexById.mockClear();
        const redone = t.drawing.editing.redoLastCommit();
        const redoLookups = findIndexById.mock.calls.length;
        await redone;
        expect(t.drawing.body.getBody()).toBe(edited);
        return [undoLookups, redoLookups];
      } finally {
        findIndexById.mockRestore();
      }
    }

    const shortDocumentLookups = await lookupsFor(8);
    expect(await lookupsFor(256)).toEqual(shortDocumentLookups);
  });

  it("AT-ORC-14 should let pending and running partial renders drop their anchors after a new document, and run one full render", async () => {
    const t = await loaded("A\n\nB\n\nC\n");
    const gate = deferred();
    t.mermaidRenderer.render.mockImplementationOnce(() => gate.promise);
    const p1 = t.drawing.editing.commitBlock(t.idOf("A"), "A2");
    await flush();
    const restoresBefore = t.scrollManager.restoreAnchor.mock.calls.length;
    t.drawing.editing.commitBlock(t.idOf("B"), "B2");
    const pLoad = t.drawing.viewKind.loadMarkdown("New doc\n", "light");
    gate.resolve();
    await Promise.all([p1, pLoad]);
    expect(t.markdownRenderer.replaceBlocks).toHaveBeenCalledTimes(1);
    expect(t.scrollManager.restoreAnchor.mock.calls.length).toBe(restoresBefore);
    expect(t.markdownRenderer.renderBlocks).toHaveBeenCalledTimes(1);
    expect(t.markdownRenderer.renderBlocks.mock.calls[0][0].toBody()).toBe("New doc\n");
  });

  it("AT-ORC-15 should drop the queued partial render and queue no full render on clearDocument", async () => {
    const t = await loaded();
    t.drawing.editing.commitBlock(t.idOf("B"), "B2");
    t.drawing.viewKind._clearDocument();
    await flush();
    expect(t.markdownRenderer.replaceBlocks).not.toHaveBeenCalled();
    expect(t.markdownRenderer.renderBlocks).not.toHaveBeenCalled();
    expect(t.drawing.body.getBody()).toBe("");
    expect(t.drawing.body.getModel()).toBe(null);
  });

  it("AT-ORC-16 should drop the queued partial render on switching to the code view, with no Markdown full render", async () => {
    const t = await loaded();
    t.drawing.editing.commitBlock(t.idOf("B"), "B2");
    const p = t.drawing.viewKind.renderCodeView(new File(["x"], "a.py"), "x", () => {});
    await p;
    await flush();
    expect(t.markdownRenderer.replaceBlocks).not.toHaveBeenCalled();
    expect(t.markdownRenderer.renderBlocks).not.toHaveBeenCalled();
    expect(t.drawing.body.getModel()).toBe(null);
    expect(t.drawing.viewKind.isCodeViewActive()).toBe(true);
  });

  it("AT-ORC-17 should let block ids grow across documents, through Clear and the code view", async () => {
    const t = setup();
    await t.drawing.viewKind.loadMarkdown("A\n\nB\n", "light");
    const first = Math.max(...t.ids());
    t.drawing.viewKind.clear();
    await t.drawing.viewKind.loadMarkdown("C\n\nD\n", "light");
    const second = t.ids();
    expect(Math.min(...second)).toBeGreaterThan(first);
    await t.drawing.viewKind.renderCodeView(new File(["x"], "a.py"), "x", () => {});
    await t.drawing.viewKind.loadMarkdown("E\n", "light");
    expect(Math.min(...t.ids())).toBeGreaterThan(Math.max(...second));
  });

  it("AT-ORC-18 should change nothing on a commit for an id that is not in the model", async () => {
    const t = await loaded();
    const before = t.drawing.body.getModel();
    await t.drawing.editing.commitBlock(9999, "X");
    expect(t.drawing.body.getModel()).toBe(before);
    expect(t.listener.onModelChanged).not.toHaveBeenCalled();
    expect(t.markdownRenderer.replaceBlocks).not.toHaveBeenCalled();
    expect(t.scrollManager.captureAnchor).not.toHaveBeenCalled();
  });

  it("AT-ORC-19 should draw by block, ask PlantUML consent, and save and restore the scroll on a full render", async () => {
    const t = setup();
    t.state.setMarkdownText("# H\n\nP\n");
    t.drawing.viewKind._currentViewState = "markdown";
    await t.drawing.rendering.reRender("dark");
    expect(t.markdownRenderer.renderBlocks).toHaveBeenCalledTimes(1);
    expect(t.markdownRenderer.renderBlocks.mock.calls[0][0].toBody()).toBe("# H\n\nP\n");
    expect(t.mermaidRenderer.render).toHaveBeenCalledWith("dark", undefined, [], expect.any(Function));
    expect(t.plantUmlStep).toHaveBeenCalledWith({ theme: "dark", root: undefined, mode: "consent", keepRender: null }); // Why: With no loader the page counts as settled (11-g).
    expect(t.scrollManager.readScrollTop).toHaveBeenCalled();
    expect(t.scrollManager.restore).toHaveBeenCalled();
    expect(t.drawing.body.canUndo()).toBe(false);
  });

  it("AT-ORC-20 should draw diagrams only in the replaced blocks on a partial render, PlantUML as placeholder", async () => {
    const t = await loaded();
    await t.drawing.editing.commitBlock(t.idOf("B"), "B2");
    const replaced = t.markdownRenderer.replaceBlocks.mock.results[0].value;
    expect(t.mermaidRenderer.render).toHaveBeenCalledWith("light", replaced, [], expect.any(Function));
    expect(t.plantUmlStep).toHaveBeenCalledWith({ theme: "light", root: replaced, mode: "placeholder", keepRender: null });
    expect(t.plantUmlStep).toHaveBeenCalledTimes(1);
  });

  it("AT-ORC-21 should go to the markdown view with an empty body on startEmptyDocument", async () => {
    const t = setup();
    await t.drawing.viewKind.startEmptyDocument();
    expect(t.drawing.viewKind.isInitialState()).toBe(false);
    expect(t.drawing.viewKind.isCodeViewActive()).toBe(false);
    expect(t.drawing.body.getBody()).toBe("");
    expect(t.markdownRenderer.renderBlocks).toHaveBeenCalledTimes(1);
  });

  it("AT-ORC-22 should keep the markdown view when the only block is emptied (INV-49)", async () => {
    const t = await loaded("Only\n");
    await t.drawing.editing.commitBlock(t.idOf("Only"), "");
    expect(t.drawing.body.getBody()).toBe("");
    expect(t.drawing.viewKind.isInitialState()).toBe(false);
    expect(t.drawing.viewKind.isCodeViewActive()).toBe(false);
  });

  it("AT-ORC-23 should not let a failed render stop the queue (Q11)", async () => {
    const t = await loaded();
    vi.spyOn(console, "error").mockImplementation(() => {});
    t.markdownRenderer.replaceBlocks.mockImplementationOnce(() => {
      throw new Error("boom");
    });
    await t.drawing.editing.commitBlock(t.idOf("A"), "A2");
    await t.drawing.editing.commitBlock(t.idOf("C"), "C2");
    expect(t.markdownRenderer.replaceBlocks).toHaveBeenCalledTimes(2);
    expect(console.error).toHaveBeenCalled();
  });
});

describe("AT-ORC-T table commits (INV-42 / 46 / 47 / 48, INV-62)", () => {
  const TBL = "Intro\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\nEnd\n";
  const tableId = (t: ReturnType<typeof setup>) => ((t.drawing.body.getModel() as MarkdownBlockModel).getBlocks().find((b) => b.type === "table") as MarkdownBlock).id;

  it("AT-ORC-T1 should apply a kept plan in replaceTableBlock as one undoable unit, reading no layout (INV-46, INV-51)", async () => {
    const t = await loaded(TBL);
    const id = tableId(t);
    const before = t.drawing.body.getModel();
    const plan = t.drawing.editing.planTableReplace(id, "| a | b |\n| --- | --- |\n| 1x | 2 |") as BlockChange & { isIdKept: boolean } & { base: MarkdownBlockModel };
    expect(plan.isIdKept).toBe(true);
    expect(t.drawing.body.getModel()).toBe(before);
    t.drawing.editing.replaceTableBlock(id, plan);
    expect(t.drawing.body.getModel()).toBe(plan.model);
    expect(tableId(t)).toBe(id);
    expect(t.listener.onModelChanged).toHaveBeenCalledTimes(1);
    expect(t.calls.filter((c) => c.startsWith("capture:"))).toEqual([]); // Why: The held table's top does not move.
    expect(t.drawing.body.canUndo()).toBe(true);
    t.drawing.editing.undoLastCommit();
    expect(t.drawing.body.getBody()).toBe(TBL);
  });

  it("AT-ORC-T2 should change nothing for a plan made on another model than the current one", async () => {
    const t = await loaded(TBL);
    const id = tableId(t);
    const stale = t.drawing.editing.planTableReplace(id, "| a |\n| --- |");
    t.drawing.editing.commitBlock(t.idOf("End"), "End changed");
    const body = t.drawing.body.getBody();
    t.drawing.editing.replaceTableBlock(id, stale);
    expect(t.drawing.body.getBody()).toBe(body);
  });

  it("AT-ORC-T3 should plan a table operation on the model of the cell commit before it (two units)", async () => {
    const t = await loaded(TBL);
    const id = tableId(t);
    const commit = t.drawing.editing.planTableReplace(id, "| a | b |\n| --- | --- |\n| 9 | 2 |") as BlockChange & { isIdKept: boolean } & { base: MarkdownBlockModel };
    const op = t.drawing.editing.planTableReplace(id, "| a | b |\n| --- | --- |\n| 9 | 2 |\n|   |   |", commit.model);
    t.drawing.editing.replaceTableBlock(id, commit);
    t.drawing.editing.replaceTableBlock(id, op);
    expect(t.drawing.body.getBody()).toContain("|   |   |");
    t.drawing.editing.undoLastCommit();
    expect(t.drawing.body.getBody()).toContain("| 9 | 2 |\n\nEnd");
  });

  it("AT-ORC-T4 should write in writeHeldInterior only inside the held block, and then count it current", async () => {
    const t = await loaded(TBL);
    const id = tableId(t);
    const markWrittenInPlace = vi.fn();
    Object.assign(t.markdownRenderer, { markWrittenInPlace });
    const write = vi.fn();
    expect(t.drawing.rendering.writeHeldInterior(id, write)).toBe(false); // Why: The block is not held.
    expect(write).not.toHaveBeenCalled();
    t.drawing.rendering.holdBlock(id);
    expect(t.drawing.rendering.writeHeldInterior(t.idOf("End"), write)).toBe(false);
    expect(t.drawing.rendering.writeHeldInterior(id, write)).toBe(true);
    expect(write).toHaveBeenCalledTimes(1);
    expect(markWrittenInPlace).toHaveBeenCalledWith(expect.objectContaining({ id }), (t.drawing.body.getModel() as MarkdownBlockModel).links);
  });

  it("AT-ORC-T5 should keep the table's DOM in the queued partial render while the table is held (keepBlockId)", async () => {
    const t = await loaded(TBL);
    const id = tableId(t);
    t.drawing.rendering.holdBlock(id);
    t.drawing.editing.replaceTableBlock(id, t.drawing.editing.planTableReplace(id, "| a |\n| --- |\n| z |"));
    await flush();
    expect(t.markdownRenderer.replaceBlocks).toHaveBeenCalledWith(expect.anything(), expect.anything(), id);
  });
});

describe("AT-ORC-T6 a table commit keeps the anchor an earlier commit left pending (INV-46)", () => {
  it("should restore the paragraph commit's anchor (retargeted to the table) by the render after the table commit", async () => {
    const t = await loaded("Intro\n\n| a |\n| --- |\n| 1 |\n\nEnd\n");
    const id = ((t.drawing.body.getModel() as MarkdownBlockModel).getBlocks().find((b) => b.type === "table") as Readonly<MarkdownBlock>).id;
    t.drawing.editing.commitBlock(t.idOf("Intro"), "Intro changed");
    t.drawing.place.retargetPendingAnchor(id);
    t.drawing.editing.replaceTableBlock(id, t.drawing.editing.planTableReplace(id, "| a |\n| --- |\n| 2 |"));
    await flush();
    expect(t.calls).toContain(`restore:el${id}`);
  });
});

describe("a move of the user before the drawing of a change ends (INV-46 (18))", () => {
  /** Summary: The function shall make the fake view tell a move of the user to each watch that is on. */
  function withMoves(t: ReturnType<typeof setup>) {
    const watches: { tell: ((block: object, blockTop: number) => void) | null; isOn: boolean }[] = [];
    Object.assign(t.markdownRenderer, { findBlockIdAt: (el: { id: number }) => el.id });
    t.scrollManager.watchUserMoves = vi.fn((tell = null) => {
      const watch = { tell, isOn: true };
      watches.push(watch);
      return { place: () => null, stop: () => void (watch.isOn = false) };
    });
    const move = (text: string, blockTop: number) => {
      for (const watch of watches) if (watch.isOn) watch.tell?.(t.elements.get(t.idOf(text)), blockTop);
    };
    return { move, countOn: () => watches.filter((watch) => watch.isOn).length };
  }

  it("AT-ORC-54a should bring the block back that the user moved to while the change was drawn, and end the watch with the drawing", async () => {
    const t = await loaded("A\n\nB\n\nC\n");
    const { move, countOn } = withMoves(t);
    const gate = deferred();
    t.mermaidRenderer.render.mockImplementationOnce(() => gate.promise);
    t.drawing.editing.commitBlock(t.idOf("A"), "A2");
    await flush();
    t.scrollManager.restoreAnchor.mockClear();
    move("C", 12);
    gate.resolve();
    await flush();
    expect(t.scrollManager.restoreAnchor.mock.calls).toEqual([[{ offsetTop: 12 }, t.elements.get(t.idOf("C"))]]);
    expect(countOn()).toBe(0);
  });

  it("AT-ORC-54b should bring it back for a change that waited too, and watch until that one is drawn", async () => {
    const t = await loaded("A\n\nB\n\nC\n");
    const { move, countOn } = withMoves(t);
    const gate = deferred();
    t.mermaidRenderer.render.mockImplementationOnce(() => gate.promise);
    t.drawing.editing.commitBlock(t.idOf("A"), "A2");
    await flush();
    t.drawing.editing.commitBlock(t.idOf("B"), "B2");
    move("C", 12);
    t.scrollManager.restoreAnchor.mockClear();
    gate.resolve();
    await flush();
    await flush();
    expect(t.calls.filter((call) => call === "replaceBlocks")).toHaveLength(2);
    expect(t.scrollManager.restoreAnchor.mock.calls.length).toBeGreaterThan(1);
    for (const call of t.scrollManager.restoreAnchor.mock.calls) expect(call).toEqual([{ offsetTop: 12 }, t.elements.get(t.idOf("C"))]);
    expect(countOn()).toBe(0);
  });

  it("AT-ORC-54c should bring the block back that was opened after the move, and watch no table change", async () => {
    const t = await loaded("A\n\nB\n\nC\n\n| a |\n| --- |\n| 1 |\n");
    const { move, countOn } = withMoves(t);
    const gate = deferred();
    t.mermaidRenderer.render.mockImplementationOnce(() => gate.promise);
    t.drawing.editing.commitBlock(t.idOf("A"), "A2");
    await flush();
    move("C", 12);
    t.drawing.place.retargetPendingAnchor(t.idOf("B"));
    expect(countOn()).toBe(1);
    const opened = t.scrollManager.captureAnchor.mock.results.at(-1)?.value;
    gate.resolve();
    await flush();
    expect(t.scrollManager.restoreAnchor.mock.lastCall).toEqual([opened, t.elements.get(t.idOf("B"))]);
    const id = ((t.drawing.body.getModel() as MarkdownBlockModel).getBlocks().find((b) => b.type === "table") as Readonly<MarkdownBlock>).id;
    t.drawing.editing.replaceTableBlock(id, t.drawing.editing.planTableReplace(id, "| a |\n| --- |\n| 2 |"));
    expect(countOn()).toBe(0);
    await flush();
  });
});

describe("AT-ORC-R holdReadingPosition (5.1, PRT-X08, INV-46)", () => {
  const keepReadingPosition = (t: ReturnType<typeof setup>, change: () => void) => {
    const restore = t.drawing.viewKind.holdReadingPosition();
    change();
    restore();
  };

  function withReading(t: ReturnType<typeof setup>) {
    const order: string[] = [];
    t.scrollManager.captureReadingAnchor = vi.fn(() => {
      order.push("capture");
      return { element: "place", anchor: { offsetTop: 5 } };
    });
    t.scrollManager.restoreReadingAnchor = vi.fn(() => order.push("restore"));
    t.scrollManager.capturePlaceAt = vi.fn((top) => ({ element: `place@${top}`, anchor: { offsetTop: top } }));
    t.scrollManager.movedBy = vi.fn(() => -22);
    return order;
  }

  it("AT-ORC-R1 should only run the change outside the markdown view", () => {
    const t = setup();
    const order = withReading(t);
    const change = vi.fn();
    keepReadingPosition(t, change);
    expect(change).toHaveBeenCalledTimes(1);
    expect(order).toEqual([]);
  });

  it("AT-ORC-R2 should take the place before the change and put it back after it in the markdown view", async () => {
    const t = await loaded();
    const order = withReading(t);
    keepReadingPosition(t, () => order.push("change"));
    expect(order).toEqual(["capture", "change", "restore"]);
    expect(t.scrollManager.capturePlaceAt).not.toHaveBeenCalled();
  });

  it("AT-ORC-R3 should let a commit's anchor still to be rendered follow its place, so that the render does not move the text back", async () => {
    const t = await loaded();
    withReading(t);
    t.drawing.editing.commitBlock(t.idOf("B"), "B2");
    const measured = t.scrollManager.captureAnchor.mock.results[0].value.offsetTop;
    keepReadingPosition(t, () => {});
    expect(t.scrollManager.capturePlaceAt).toHaveBeenCalledWith(measured);
    await flush();
    const restored = t.scrollManager.restoreAnchor.mock.lastCall?.[0];
    expect(restored).toEqual({ offsetTop: measured - 22 });
  });

  it("AT-ORC-R4 should take the anchor's place before the change, and leave the anchor alone for a place that did not move", async () => {
    const t = await loaded();
    withReading(t);
    const order: string[] = [];
    t.scrollManager.capturePlaceAt.mockImplementation((top: number) => {
      order.push("place");
      return { element: "p", anchor: { offsetTop: top } };
    });
    t.scrollManager.movedBy.mockImplementation(() => {
      order.push("moved");
      return 0;
    });
    t.scrollManager.restoreReadingAnchor.mockImplementation(() => order.push("restore"));
    t.drawing.editing.commitBlock(t.idOf("B"), "B2");
    const measured = t.scrollManager.captureAnchor.mock.results[0].value;
    keepReadingPosition(t, () => order.push("change"));
    // Why: The anchor's move is read after the reading place is put back, as both are on screen.
    expect(order).toEqual(["place", "change", "restore", "moved"]);
    await flush();
    expect(t.scrollManager.restoreAnchor.mock.lastCall?.[0]).toBe(measured);
  });

  it("AT-ORC-R5 should let the anchor of a render in progress follow too, and move an anchor shared with the pending one once", async () => {
    const t = await loaded("A\n\nB\n\nC\n\nD\n");
    withReading(t);
    const gate = deferred();
    t.mermaidRenderer.render.mockImplementationOnce(() => gate.promise);
    const p1 = t.drawing.editing.commitBlock(t.idOf("A"), "A2");
    await flush();
    // Why: The first render waits, a second commit is pending, and the opened block is the anchor of both.
    t.drawing.editing.commitBlock(t.idOf("C"), "C2");
    const opened = t.idOf("D");
    t.drawing.place.retargetPendingAnchor(opened);
    const measured = t.scrollManager.captureAnchor.mock.results.at(-1)?.value.offsetTop;
    keepReadingPosition(t, () => {});
    expect(t.scrollManager.capturePlaceAt).toHaveBeenCalledTimes(1);
    gate.resolve();
    await p1;
    await flush();
    const restores = t.scrollManager.restoreAnchor.mock.calls.filter((c) => c[1] === t.elements.get(opened));
    expect(restores.length).toBeGreaterThan(0);
    for (const [anchor] of restores) expect(anchor).toEqual({ offsetTop: measured - 22 });
  });

  it("AT-ORC-R6 should keep a commit's caret line (INV-84) when leaving edit mode moves its anchor", async () => {
    const t = await loaded();
    withReading(t);
    const placeOfLine = vi.spyOn(BlockCaretMap, "placeOfLine").mockReturnValue({ count: 1, isAfterSpace: false });
    const lineTopOfPlace = vi.spyOn(BlockCaretMap, "lineTopOfPlace").mockReturnValue(7);
    try {
      t.drawing.editing.commitBlock(t.idOf("B"), "B2", { offsetTop: 100, line: { offset: 30, sourceOffset: 1 } });
      keepReadingPosition(t, () => {});
      await flush();
      // Why: The block's top moved with the place (-22), and the caret line, 30 px below it in the editor, is 7 px below it in the rendered block.
      expect(t.scrollManager.restoreAnchor.mock.lastCall?.[0]).toEqual({ offsetTop: 100 - 22 + 30 - 7 });
      expect(placeOfLine).toHaveBeenCalledTimes(1);
    } finally {
      placeOfLine.mockRestore();
      lineTopOfPlace.mockRestore();
    }
  });
});

describe("EditMarkdownBody.insertBlock (INV-52, request 1)", () => {
  beforeEach(() => {
    vi.mocked(waitForDOMStability).mockResolvedValue(true);
  });

  it("AT-ORC-25 should make insertBlock at an offset one change of its own, whose Undo takes only the block away", async () => {
    const t = await loaded("Line one\nLine two\n\nZ\n");
    await t.drawing.editing.commitBlock(t.idOf("Line one\nLine two"), "Line ONE\nLine two");
    const committed = t.drawing.body.getBody();
    const { rendering, blockId } = t.drawing.editing.insertBlock("T", { offset: 8 });
    expect(t.drawing.body.getBody()).toBe("Line ONE\n\nT\n\nLine two\n\nZ\n"); // Why: The change is synchronous (INV-47).
    await rendering;
    const inserted = (t.drawing.body.getModel() as MarkdownBlockModel).getBlocks().find((b) => b.raw.startsWith("T")) as Readonly<MarkdownBlock>;
    expect(blockId).toBe(inserted.id);
    await t.drawing.editing.undoLastCommit();
    expect(t.drawing.body.getBody()).toBe(committed);
    expect(t.drawing.body.canUndo()).toBe(true); // Why: The commit before is its own unit.
    await t.drawing.editing.undoLastCommit();
    expect(t.drawing.body.getBody()).toBe("Line one\nLine two\n\nZ\n");
  });

  it("AT-ORC-26 should keep the place of the block at anchorOffset on insertBlock with a scroll anchor (INV-46)", async () => {
    const t = await loaded("Line one\nLine two\n\nZ\n");
    const scroll = { offsetTop: 42 };
    const { rendering } = t.drawing.editing.insertBlock("T", { offset: 8, scroll, anchorOffset: 0, removeBefore: 0 });
    await rendering;
    const upper = (t.drawing.body.getModel() as MarkdownBlockModel).getBlocks()[0];
    expect(upper.raw).toBe("Line one");
    const restores = t.scrollManager.restoreAnchor.mock.calls.filter((c) => c[1] === t.elements.get(upper.id));
    expect(restores.length).toBeGreaterThan(0);
    for (const [anchor] of restores) expect(anchor).toBe(scroll);
  });

  it("AT-ORC-27 should insert after a block on insertBlock, and tell the new block's id", async () => {
    const t = await loaded();
    const { rendering, blockId } = t.drawing.editing.insertBlock("T", { afterBlockId: t.idOf("A") });
    await rendering;
    expect(t.drawing.body.getBody()).toBe("A\n\nT\n\nB\n\nC\n");
    expect((t.drawing.body.getModel() as MarkdownBlockModel).getBlocks()[1].id).toBe(blockId);
    const none = setup().drawing.editing.insertBlock("T", { afterBlockId: null });
    expect(none.blockId).toBeNull();
  });
});

describe("EditMarkdownBody.deleteBlocks / MarkdownBlockModel.rangeSource (INV-74, INV-48)", () => {
  beforeEach(() => {
    vi.mocked(waitForDOMStability).mockResolvedValue(true);
  });

  it("AT-RNG-09 should delete a range as one unit, which one undo brings all back and one redo takes again", async () => {
    const t = await loaded("A\n\nB\n\nC\n\nD\n");
    const p = t.drawing.editing.deleteBlocks(t.idOf("B"), t.idOf("C"));
    expect(t.drawing.body.getBody()).toBe("A\n\nD\n"); // Why: The change is synchronous (INV-47).
    expect(t.listener.onModelChanged).toHaveBeenCalledTimes(1);
    await p;
    expect(t.markdownRenderer.replaceBlocks).toHaveBeenCalledTimes(1);
    await t.drawing.editing.undoLastCommit();
    expect(t.drawing.body.getBody()).toBe("A\n\nB\n\nC\n\nD\n");
    expect(t.drawing.body.canUndo()).toBe(false);
    await t.drawing.editing.redoLastCommit();
    expect(t.drawing.body.getBody()).toBe("A\n\nD\n");
  });

  it("AT-RNG-10 should put the block after the range in the place of the first block gone (INV-46)", async () => {
    const t = await loaded("A\n\nB\n\nC\n\nD\n");
    const b = t.idOf("B");
    const d = t.idOf("D");
    await t.drawing.editing.deleteBlocks(b, t.idOf("C"));
    expect(t.calls).toContain(`capture:el${b}`);
    expect(t.calls).toContain(`restore:el${d}`);
  });

  it("AT-RNG-11 should change nothing and record no unit for ids no longer in the model", async () => {
    const t = await loaded("A\n\nB\n");
    await t.drawing.editing.deleteBlocks(999, t.idOf("B"));
    expect(t.drawing.body.getBody()).toBe("A\n\nB\n");
    expect(t.drawing.body.canUndo()).toBe(false);
    expect(t.listener.onModelChanged).not.toHaveBeenCalled();
    expect(t.drawing.body.getModel()?.rangeSource(999, 999) ?? null).toBeNull();
  });

  it("AT-RNG-12 should give in rangeSource the raws in order with the blank lines between, without changing the model", async () => {
    const t = await loaded("A\n\nB\n\n\nC\n");
    expect(t.drawing.body.getModel()?.rangeSource(t.idOf("A"), t.idOf("C")) ?? null).toBe("A\n\nB\n\n\nC");
    expect(t.drawing.body.canUndo()).toBe(false);
    expect(t.listener.onModelChanged).not.toHaveBeenCalled();
  });

  it("AT-RNG-13 should empty the redo record on a new delete (INV-48)", async () => {
    const t = await loaded("A\n\nB\n\nC\n");
    await t.drawing.editing.commitBlock(t.idOf("A"), "A2");
    await t.drawing.editing.undoLastCommit();
    expect(t.drawing.body.canRedo()).toBe(true);
    await t.drawing.editing.deleteBlocks(t.idOf("C"), t.idOf("C"));
    expect(t.drawing.body.canRedo()).toBe(false);
  });
});

describe("AT-ORC-39 the waiting PlantUML boxes drawn late keep the view at the user's last place (INV-78)", () => {
  it.each([
    ["the user moved the view", "moved to", "moved to"],
    ["no one moved it", null, "read before"],
  ])("should keep the view at the last place when %s", async (_name, moved, expected) => {
    const t = setup();
    const stop = vi.fn();
    t.scrollManager.captureReadingAnchor = vi.fn(() => "read before");
    t.scrollManager.restoreReadingAnchor = vi.fn();
    t.scrollManager.watchUserMoves = vi.fn(() => ({ place: () => moved, stop }));
    t.plantUmlPage.places = [{ shows: "code", code: "@startuml" }];
    t.drawing.sending.holdPlantUml({ theme: "light", mode: "placeholder" });
    t.drawing.sending.runWaitingPlantUml();
    await flush();
    expect(t.scrollManager.restoreReadingAnchor.mock.calls).toEqual([[expected]]);
    expect(stop).toHaveBeenCalledTimes(1);
  });
});

// Spec: INV-132.
describe("AT-ORC-40 diagrams that wait until they are near (INV-132)", () => {
  const task = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("(a) should draw the near diagrams one a task, with a change asked for meanwhile coming between them", async () => {
    const t = await loaded();
    let left = 3;
    const drawNearest = vi.fn(async () => {
      t.calls.push(left > 0 ? "near" : "none");
      return left-- > 0;
    });
    Object.assign(t.mermaidRenderer, { drawNearest });
    // Summary: Asked for twice before the task came, it shall be one drawing.
    t.drawing.diagrams.drawNearDiagrams();
    t.drawing.diagrams.drawNearDiagrams();
    await task();
    expect(t.calls).toEqual(["near"]);
    void t.drawing.editing.commitBlock(t.idOf("B"), "B2");
    await flush();
    expect(t.calls).toContain("replaceBlocks");
    expect(drawNearest).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(t.calls.at(-1)).toBe("none"));
    expect(drawNearest).toHaveBeenCalledTimes(4);
  });

  it("should draw them while the render queue waits for a PlantUML image (a2)", async () => {
    const t = await loaded();
    const drawNearest = vi.fn(async () => false);
    Object.assign(t.mermaidRenderer, { drawNearest });
    const image = deferred<undefined>();
    t.plantUmlStep.mockReturnValueOnce(image.promise);
    const rendering = t.drawing.rendering.renderAll();
    await flush();
    t.drawing.diagrams.drawNearDiagrams();
    await task();
    expect(drawNearest.mock.calls).toEqual([["light"]]);
    image.resolve(undefined);
    await rendering;
  });

  it("should not let a drawing that throws end the drawing for good (a3)", async () => {
    const t = await loaded();
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const drawNearest = vi.fn().mockRejectedValueOnce(new Error("boom")).mockResolvedValue(false);
    Object.assign(t.mermaidRenderer, { drawNearest });
    t.drawing.diagrams.drawNearDiagrams();
    await task();
    await flush();
    t.drawing.diagrams.drawNearDiagrams();
    await task();
    expect(drawNearest).toHaveBeenCalledTimes(2);
    consoleError.mockRestore();
  });

  it("(b) should draw all at once on a print, also while the render queue waits", async () => {
    const t = await loaded();
    const drawAll = vi.fn(async () => {});
    Object.assign(t.mermaidRenderer, { drawAll });
    const stable = deferred<boolean>();
    vi.mocked(waitForDOMStability).mockReturnValue(stable.promise);
    void t.drawing.editing.commitBlock(t.idOf("B"), "B2");
    await flush();
    void t.drawing.diagrams.drawAllDiagrams();
    expect(drawAll.mock.calls).toEqual([["light"]]);
    stable.resolve(true);
    await flush();
  });

  it("(b-1) should draw every diagram and then have them shown for the paper, in light colors when the screen is dark, and give the step back (INV-139)", async () => {
    const t = await loaded();
    const back = vi.fn();
    const drawAll = vi.fn(async () => {});
    const showOnPaper = vi.fn(() => back);
    Object.assign(t.mermaidRenderer, { drawAll, showOnPaper });
    t.drawing.diagrams.showDiagramsForPaper(718)();
    t.drawing.rendering.state.setTheme("dark");
    t.drawing.diagrams.showDiagramsForPaper(1511)();
    expect(drawAll.mock.calls.at(-1)).toEqual(["dark"]);
    expect(showOnPaper.mock.calls).toEqual([[false, 718], [true, 1511]]);
    expect(back).toHaveBeenCalledTimes(2);
  });

  it("(c) should answer in drawDiagramsIn whether a diagram of the block waited", async () => {
    const t = await loaded();
    const block = document.createElement("div");
    const drawIn = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    Object.assign(t.mermaidRenderer, { drawIn });
    expect(await t.drawing.diagrams.drawDiagramsIn(block)).toBe(true);
    expect(await t.drawing.diagrams.drawDiagramsIn(block)).toBe(false);
    expect(drawIn.mock.calls).toEqual([["light", block], ["light", block]]);
  });
});

// Spec: INV-132 (3).
describe("AT-ORC-41 a change of the document and the kept place (INV-132 (3))", () => {
  it("(a) should let go of the kept place at once on a change, also one that is no act of the user, and in its render of what was kept meanwhile, but not of a jump", async () => {
    const t = await loaded();
    const rendering = t.drawing.editing.replaceBody("A\n\nB2\n\nC\n", 3);
    expect(t.scrollManager.letGoOfPlace.mock.calls).toEqual([[]]);
    await rendering;
    expect(t.scrollManager.letGoOfPlace.mock.calls).toEqual([[], [true]]);
  });

  it("(b) should restore the anchor of a change when its diagrams have their heights, before the ones on screen are chosen", async () => {
    const t = await loaded();
    t.mermaidRenderer.render.mockImplementation((async (...args: unknown[]) => {
      t.calls.push("boxes");
      (args[3] as () => void)();
      t.calls.push("drawing");
    }) as never);
    await t.drawing.editing.commitBlock(t.idOf("B"), "B2");
    const at = t.calls.indexOf("boxes");
    expect(t.calls.slice(at, at + 3)).toEqual(["boxes", expect.stringMatching(/^restore:/), "drawing"]);
  });

  it("(c) should move the view back when the diagrams of the blocks drawn again for the late KaTeX have their heights, and once more at the end", async () => {
    const t = await loaded();
    const place = { element: {}, anchor: { offsetTop: 5 } };
    Object.assign(t.scrollManager, { captureReadingAnchor: vi.fn(() => place), restoreReadingAnchor: vi.fn(() => void t.calls.push("back")) });
    t.markdownRenderer.replaceBlocks.mockReturnValueOnce([t.elementFor(1)]);
    t.mermaidRenderer.render.mockImplementation((async (...args: unknown[]) => {
      (args[3] as () => void)();
      t.calls.push("drawing");
    }) as never);
    t.drawing.redrawing.redrawShownWithout("katex", null);
    await flush();
    expect(t.calls.filter((call) => call === "back" || call === "drawing")).toEqual(["back", "drawing", "back"]);
  });

  it("AT-ORC-43 (5.16.5) should give from getBody() the body of the current model after each change, join nothing by itself, and join at most once on a change", async () => {
    const t = await loaded();
    const o = t.drawing;
    const toBody = vi.spyOn(MarkdownBlockModel.prototype, "toBody");
    const same = () => {
      const model = o.body.getModel();
      toBody.mockClear();
      const body = o.body.getBody();
      expect(toBody).not.toHaveBeenCalled();
      expect(body).toBe(model?.toBody() ?? "");
    };
    try {
      same();
      for (const step of [
        () => o.editing.commitBlock(t.idOf("B"), "B2"),
        () => o.editing.insertBlock("D", { afterBlockId: null }).rendering,
        () => o.editing.replaceBody("X\n\nC\n", 0),
        () => o.editing.undoLastCommit(),
        () => o.editing.undoLastCommit(),
        () => o.editing.redoLastCommit(),
        () => o.viewKind.loadMarkdown("New\n", "light"),
        () => o.viewKind._clearDocument(),
      ]) {
        toBody.mockClear();
        const change = step();
        expect(toBody.mock.calls.length).toBeLessThanOrEqual(1);
        same();
        await change;
      }
    } finally {
      toBody.mockRestore();
    }
  });
});
