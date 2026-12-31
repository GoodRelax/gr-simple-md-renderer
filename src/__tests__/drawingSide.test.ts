import { describe, it, expect, vi, beforeEach, onTestFinished } from "vitest";

// Why: utils.ts is mocked to avoid DOM side effects during import.
vi.mock("../js/utils.ts", async () => ({
  ...(await vi.importActual("../js/utils.ts")),
  applyTheme: vi.fn(),
  waitForDOMStability: vi.fn().mockResolvedValue(true),
}));

import { Marked } from "marked";
import { CONFIG } from "../js/config.ts";
import EventTurn from "../js/classes/EventTurn.ts";
import type MarkdownRenderer from "../js/classes/MarkdownRenderer.ts";
import MarkedParser from "../js/classes/MarkedParser.ts";
import { connectedDrawing } from "./helpers/connectedDrawing.ts";
import SourceFileRenderer from "../js/classes/SourceFileRenderer.ts";
import ApplicationState from "../js/classes/ApplicationState.ts";
import { applyTheme } from "../js/utils.ts";
import { makeLexer } from "./helpers/samples.ts";
import { viewPortOf } from "./helpers/viewPort.ts";
import { fakeFileHandle } from "./helpers/fakeFs.ts";
import { markdownRendererOf } from "./helpers/markdownRendererOf.ts";
import { shownBy } from "./helpers/codeViewShown.ts";
import type MermaidRenderer from "../js/classes/MermaidRenderer.ts";
import type PlantUMLRenderer from "../js/classes/PlantUMLRenderer.ts";
import type ScrollMemento from "../js/classes/ScrollMemento.ts";
import type { Mock } from "vitest";
import type { ReadingPlace } from "../js/classes/ScrollMemento.ts";

const lexer = makeLexer();

function createDrawing(real: { markdownRenderer?: MarkdownRenderer; sourceFileRenderer?: SourceFileRenderer } = {}) {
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
  const mermaidRenderer = { render: vi.fn().mockResolvedValue(undefined), diagramHeights: vi.fn((): number[] => []) };
  const plantumlRenderer = { sourcesIn: vi.fn(() => []) };
  const scrollManager: Record<string, Mock> = {
    readScrollTop: vi.fn().mockReturnValue(0),
    restore: vi.fn(),
    watchUserMoves: vi.fn(() => ({ place: () => null, stop: vi.fn() })),
    captureBlockPlace: vi.fn().mockReturnValue(null),
    captureShownBlocks: vi.fn(() => []),
    isPulledBackFrom: vi.fn(() => false),
    letGoOfPlace: vi.fn(),
    holdPlace: vi.fn(() => ({ follow: vi.fn(), stop: vi.fn() })),
  };
  const mockMetadata = {
    fileName: "test.py",
    fileSize: 1024,
    lineCount: 42,
    language: "python",
    lastModified: Date.now(),
    updatedAtStr: "2024-01-01 12:00:00",
  };
  const sourceFileRenderer: Record<string, Mock> = {
    render: vi.fn().mockResolvedValue(undefined),
    reload: vi.fn().mockResolvedValue(undefined),
    destroy: vi.fn(),
  };

  const drawing = connectedDrawing(
    state,
    real.markdownRenderer ?? (markdownRenderer as unknown as MarkdownRenderer),
    mermaidRenderer as unknown as MermaidRenderer,
    plantumlRenderer as unknown as PlantUMLRenderer,
    scrollManager as unknown as ScrollMemento,
    viewPortOf(document.createElement("div")),
    real.sourceFileRenderer ?? (sourceFileRenderer as unknown as SourceFileRenderer),
    new EventTurn(),
  );

  return {
    drawing,
    state,
    markdownRenderer,
    mermaidRenderer,
    plantumlRenderer,
    scrollManager,
    sourceFileRenderer,
  };
}

/** Summary: The function shall return an drawing whose code view is the real one, with what gives the lines shown. */
function withCodeView() {
  const preview = document.createElement("div");
  const { drawing } = createDrawing({ sourceFileRenderer: new SourceFileRenderer(CONFIG, preview, null, true, vi.fn()) });
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  return { drawing, lines: () => [...preview.querySelectorAll(".code-line")].map((line) => line.textContent) };
}

describe("the drawing side", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("state queries (spec 11-i)", () => {
    it("should return true from isInitialState() initially", () => {
      const { drawing } = createDrawing();
      expect(drawing.viewKind.isInitialState()).toBe(true);
    });

    it("should return false from isCodeViewActive() initially", () => {
      const { drawing } = createDrawing();
      expect(drawing.viewKind.isCodeViewActive()).toBe(false);
    });
  });

  describe("clear() (INV-13, INV-43)", () => {
    it("should reset _currentViewState to unrendered", async () => {
      const { drawing, state } = createDrawing();
      // Why: The state is moved to markdown first.
      state.markdownText = "# test";
      await drawing.viewKind.loadMarkdown("# test", "light");
      expect(drawing.viewKind.isInitialState()).toBe(false);

      drawing.viewKind.clear();
      expect(drawing.viewKind.isInitialState()).toBe(true);
      expect(drawing.viewKind.isCodeViewActive()).toBe(false);
    });

    it("should revoke external image consent", () => {
      const { drawing, markdownRenderer } = createDrawing();
      drawing.viewKind.clear();
      expect(markdownRenderer.images.endConsent).toHaveBeenCalledOnce();
    });
  });

  describe("AT-ORC-31 the image reload mark (INV-110)", () => {
    const lastMark = (renderer: { placeholders: { setReloadMark: Mock } }) => renderer.placeholders.setReloadMark.mock.lastCall?.[0];

    // Spec: INV-110 (1)(2).
    it("(a) should set a new mark of digits before the render on loadMarkdown with isReload", async () => {
      const { drawing, markdownRenderer } = createDrawing();
      markdownRenderer.renderBlocks.mockImplementation(() => {
        expect(markdownRenderer.placeholders.setReloadMark).toHaveBeenCalledOnce();
      });
      await drawing.viewKind.loadMarkdown("# a", "light", { isReload: true });
      expect(lastMark(markdownRenderer)).toMatch(/^\d+$/);
      expect(markdownRenderer.renderBlocks).toHaveBeenCalledOnce();
    });

    // Spec: INV-110 (2).
    it("(b) should give each reload a later mark, even in the same millisecond", async () => {
      const { drawing, markdownRenderer } = createDrawing();
      vi.spyOn(Date, "now").mockReturnValue(1763000000000);
      await drawing.viewKind.loadMarkdown("# a", "light", { isReload: true });
      const first = lastMark(markdownRenderer);
      await drawing.viewKind.loadMarkdown("# a", "light", { isReload: true });
      const second = lastMark(markdownRenderer);
      vi.restoreAllMocks();
      expect(first).toBe("1763000000000");
      expect(Number(second)).toBeGreaterThan(Number(first));
    });

    // Spec: INV-110 (5).
    it("(c) should drop the mark (null) on loadMarkdown without isReload, startEmptyDocument and clear", async () => {
      const { drawing, markdownRenderer } = createDrawing();
      await drawing.viewKind.loadMarkdown("# a", "light", { isReload: true });
      await drawing.viewKind.loadMarkdown("# b", "light");
      expect(lastMark(markdownRenderer)).toBeNull();
      await drawing.viewKind.loadMarkdown("# a", "light", { isReload: true });
      await drawing.viewKind.startEmptyDocument();
      expect(lastMark(markdownRenderer)).toBeNull();
      await drawing.viewKind.loadMarkdown("# a", "light", { isReload: true });
      drawing.viewKind.clear();
      expect(lastMark(markdownRenderer)).toBeNull();
    });

    // Spec: INV-110 (1)(5).
    it("(d) should keep the mark of the document on a theme switch", async () => {
      const { drawing, markdownRenderer } = createDrawing();
      await drawing.viewKind.loadMarkdown("# a", "light", { isReload: true });
      const calls = markdownRenderer.placeholders.setReloadMark.mock.calls.length;
      await drawing.rendering.reRender("dark");
      expect(markdownRenderer.placeholders.setReloadMark.mock.calls.length).toBe(calls);
    });
  });

  describe("external image consent scope (INV-43)", () => {
    it("should show the placeholder again after endConsent() (UIController calls it for a dropped .md, INV-43)", async () => {
      const preview = document.createElement("div");
      const { drawing } = createDrawing({ markdownRenderer: markdownRendererOf(preview, new MarkedParser(new Marked()), { colorizer: null }) });
      const placeholder = () => preview.querySelector(".external-image-placeholder") as HTMLElement | null;
      const load = () => drawing.viewKind.loadMarkdown("![a](https://example.com/a.png)\n", "light");
      vi.spyOn(window, "confirm").mockReturnValue(true);
      await load();
      placeholder()?.click();
      await load();
      expect([placeholder(), preview.querySelector("img")?.getAttribute("src")]).toEqual([null, "https://example.com/a.png"]);
      drawing.images.endConsent();
      await load();
      expect(placeholder()).not.toBeNull();
      expect(preview.querySelector("img[src]")).toBeNull();
    });

    it("should keep it over loadMarkdown and reRender", async () => {
      const { drawing, markdownRenderer } = createDrawing();
      await drawing.viewKind.loadMarkdown("# a", "light");
      await drawing.rendering.reRender("dark");
      expect(markdownRenderer.images.endConsent).not.toHaveBeenCalled();
    });
  });

  describe("reRender(theme) (spec 5.14.4, 11-m)", () => {
    it("should call setTheme, applyTheme and renderAll", async () => {
      const { drawing, state, markdownRenderer } = createDrawing();

      // Why: The state is set up as if markdown was loaded.
      state.markdownText = "# Hello";
      drawing.viewKind._currentViewState = "markdown";

      await drawing.rendering.reRender("dark");

      expect(state.currentThemeState).toBe("dark");
      expect(applyTheme).toHaveBeenCalledWith("dark");
      // Spec: 5.14.4.
      expect(markdownRenderer.renderBlocks.mock.calls[0][0].toBody()).toBe("# Hello");
    });

    it("should invoke all three renderers by renderAll", async () => {
      const { drawing, state, markdownRenderer, mermaidRenderer, plantumlRenderer } =
        createDrawing();

      state.markdownText = "test";
      drawing.viewKind._currentViewState = "markdown";

      await drawing.rendering.reRender("light");

      expect(markdownRenderer.renderBlocks).toHaveBeenCalledOnce();
      expect(mermaidRenderer.render).toHaveBeenCalledOnce();
      expect(plantumlRenderer.sourcesIn).toHaveBeenCalledOnce();
    });
  });

  describe("renderCodeView() (spec 11-i)", () => {
    it("should show the lines of the file and tell its name, size and line count", async () => {
      const { drawing, lines } = withCodeView();
      const result = await shownBy((onShown) => drawing.viewKind.renderCodeView(new File(["a = 1\nb"], "test.py"), "a = 1\nb", onShown));
      expect(result).toMatchObject([{ fileName: "test.py", fileSize: 7, lineCount: 2 }]);
      expect(lines()).toEqual(["a = 1", "b"]);
      expect(drawing.viewKind.isCodeViewActive()).toBe(true);
    });
  });

  it("AT-ORC-42 should reject the promise of renderCodeView on an error before its first await, so that the drop shows its alert", async () => {
    const { drawing, sourceFileRenderer } = createDrawing();
    sourceFileRenderer.render = vi.fn(() => {
      throw new Error("worker lost");
    });
    let rendering: Promise<unknown> | undefined;
    expect(() => (rendering = drawing.viewKind.renderCodeView(new File(["x"], "a.py"), "x", () => {}))).not.toThrow();
    await expect(rendering).rejects.toThrow("worker lost");
  });

  describe("reloadCodeView() (spec 11-i)", () => {
    const readText = (file: File) => file.text();
    const always = () => true;

    it("should read the file again and show its lines as they are now", async () => {
      const { drawing, lines } = withCodeView();
      const handle = fakeFileHandle({ name: "test.py", content: ["old"] });
      await drawing.viewKind.renderCodeView(await handle.getFile(), "old", () => {});
      expect(lines()).toEqual(["old"]);
      handle.state.content = ["new\nmore"];
      await drawing.viewKind.reloadCodeView(handle as unknown as FileSystemFileHandle, readText, always, () => {});
      expect(lines()).toEqual(["new", "more"]);
    });

    it("should tell the size and the line count that the file has now, and nothing when the file came without a handle", async () => {
      const { drawing } = withCodeView();
      const handle = fakeFileHandle({ name: "test.py", content: ["old"] });
      await drawing.viewKind.renderCodeView(await handle.getFile(), "old", () => {});
      handle.state.content = ["new\nmore"];
      expect(await shownBy((onShown) => drawing.viewKind.reloadCodeView(handle as unknown as FileSystemFileHandle, readText, always, onShown))).toMatchObject([{ fileName: "test.py", fileSize: 8, lineCount: 2 }]);
      await drawing.viewKind.renderCodeView(new File(["x"], "b.py"), "x", () => {});
      expect(await shownBy((onShown) => drawing.viewKind.reloadCodeView(null, readText, always, onShown))).toEqual([]);
    });
  });

  describe("code document pass-through (INV-89, INV-90)", () => {
    it("AT-ORC-29 should pass the decoded text in renderCodeView, the reader in reloadCodeView, and who is told of the drawing in both", async () => {
      const { drawing, sourceFileRenderer } = createDrawing();
      const file = new File(["x"], "a.txt");
      const onShown = () => {};
      await drawing.viewKind.renderCodeView(file, "decoded", onShown);
      expect(sourceFileRenderer.render).toHaveBeenCalledWith(file, expect.any(Function), "decoded", onShown);
      const readText = async () => "t";
      await drawing.viewKind.reloadCodeView(null, readText, () => true, onShown);
      expect(sourceFileRenderer.reload).toHaveBeenCalledWith(null, expect.any(Function), readText, onShown);
    });

    it("AT-ORC-29b (INV-21 (14-d)) should stop the reload of the code view when the text read may not take the place any more", async () => {
      const { drawing, sourceFileRenderer } = createDrawing();
      await drawing.viewKind.renderCodeView(new File(["x"], "a.txt"), "decoded", () => {});
      let canReplace = true;
      await drawing.viewKind.reloadCodeView(null, async () => "t", () => canReplace, () => {});
      const isCurrent = sourceFileRenderer.reload.mock.calls[0][1] as () => boolean;
      const before = isCurrent();
      canReplace = false;
      expect([before, isCurrent()]).toEqual([true, false]);
    });

    it("AT-ORC-30 should show a new text of the same file in showText, take over the name and the size of a written file in takeSavedFile, and give both in currentMeta", async () => {
      const { drawing, lines } = withCodeView();
      await drawing.viewKind.renderCodeView(new File(["x"], "a.py"), "x", () => {});
      drawing.codeView.showText("a\nb\nc");
      expect(drawing.codeView.currentMeta()).toMatchObject({ fileName: "a.py", lineCount: 3 });
      expect(lines()).toEqual(["a", "b", "c"]);
      const handle = fakeFileHandle({ name: "b.py", content: ["from b"] });
      drawing.codeView.takeSavedFile(new File(["xy"], "b.py"));
      expect(drawing.codeView.currentMeta()).toMatchObject({ fileName: "b.py", fileSize: 2, lineCount: 3 });
      await drawing.viewKind.reloadCodeView(handle as unknown as FileSystemFileHandle, (file) => file.text(), () => true, () => {});
      expect(lines()).toEqual(["from b"]);
    });
  });

  describe("loadMarkdown() (spec 11-i, 11-m)", () => {
    it("should set _currentViewState to markdown", async () => {
      const { drawing } = createDrawing();
      await drawing.viewKind.loadMarkdown("# Test", "light");
      expect(drawing.viewKind.isInitialState()).toBe(false);
      expect(drawing.viewKind.isCodeViewActive()).toBe(false);
    });

    it("should call applyTheme with the given theme", async () => {
      const { drawing } = createDrawing();
      await drawing.viewKind.loadMarkdown("# Test", "dark");
      expect(applyTheme).toHaveBeenCalledWith("dark");
    });
  });

  describe("full renders of an older generation are skipped (spec 5.14.4)", () => {
    it("should draw once for two full renders queued back to back, with PlantUML asking once", async () => {
      const { drawing, state, markdownRenderer, plantumlRenderer } = createDrawing();
      drawing.viewKind._currentViewState = "markdown";
      state.markdownText = "# a";
      const first = drawing.rendering.renderAll();
      const second = drawing.rendering.renderAll();
      await Promise.all([first, second]);
      expect(markdownRenderer.renderBlocks).toHaveBeenCalledTimes(1);
      expect(plantumlRenderer.sourcesIn).toHaveBeenCalledTimes(1);
    });
  });

  describe("AT-ORC-24 the file handle moved to DocumentLocation (INV-55)", () => {
    it("AT-ORC-24 should have no _mdFileHandle and no readMarkdownFile, with loadMarkdown needing only (text, theme)", () => {
      const { drawing } = createDrawing();
      expect("_mdFileHandle" in drawing).toBe(false);
      expect((drawing as unknown as Record<string, unknown>).readMarkdownFile).toBeUndefined();
      expect(drawing.viewKind.loadMarkdown.length).toBe(2);
    });
  });

  describe("full render and the user's scrolling (INV-78)", () => {
    it("AT-ORC-28 should go back to where the user last moved the view while the render ran, else to where it was, and end the watch (INV-09, INV-78)", async () => {
      const { drawing, scrollManager, mermaidRenderer } = createDrawing();
      scrollManager.readScrollTop.mockReturnValue(120);
      scrollManager.restoreReadingAnchor = vi.fn();
      let place: ReadingPlace | null = null;
      const stop = vi.fn();
      scrollManager.watchUserMoves.mockImplementation(() => ({ place: () => place, stop }));

      await drawing.viewKind.loadMarkdown("# a", "light");
      expect(scrollManager.restore).toHaveBeenCalledWith(0, true);
      expect(scrollManager.restoreReadingAnchor).not.toHaveBeenCalled();
      expect(stop).toHaveBeenCalledTimes(1);

      scrollManager.restore.mockClear();
      const moved = { element: document.createElement("p"), anchor: { offsetTop: 30 } };
      mermaidRenderer.render.mockImplementation(async () => {
        place = moved; // Why: This is a move such as a wheel turn or an Index entry while the diagrams are drawn.
      });
      await drawing.rendering.reRender("light");
      expect(scrollManager.restore).not.toHaveBeenCalled();
      expect(scrollManager.restoreReadingAnchor).toHaveBeenCalledWith(moved);
      expect(stop).toHaveBeenCalledTimes(2);

      // Why: A render that fails still ends the watch.
      mermaidRenderer.render.mockRejectedValue(new Error("boom"));
      const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
      await drawing.rendering.reRender("light");
      expect(stop).toHaveBeenCalledTimes(3);
      consoleError.mockRestore();
    });

    it("AT-ORC-28b (INV-78, INV-120) should stop each movement watch when reading the block position throws", async () => {
      const { drawing, scrollManager } = createDrawing();
      await drawing.viewKind.loadMarkdown("# a", "light");
      scrollManager.watchUserMoves.mockClear();
      scrollManager.captureBlockPlace.mockClear().mockImplementation(() => {
        throw new Error("could not read the block position");
      });
      const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
      onTestFinished(() => void consoleError.mockRestore());

      await drawing.rendering.reRender("light");

      expect(scrollManager.captureBlockPlace).toHaveBeenCalled();
      expect(scrollManager.watchUserMoves).toHaveBeenCalled();
      for (const { value } of scrollManager.watchUserMoves.mock.results) {
        expect(value.stop).toHaveBeenCalledOnce();
      }
    });
  });

  describe("AT-ORC-32 a full render holds the place of the reader (INV-120)", () => {
    const PLACE = { element: {}, index: 1, count: 3, offsetTop: 40 };

    /** Summary: The function shall load a document and return the fakes with the calls of the next render in order. */
    async function loadedWith(body: string) {
      const t = createDrawing();
      await t.drawing.viewKind.loadMarkdown(body, "light");
      const order: string[] = [];
      const hold = { follow: vi.fn(() => void order.push("follow")), stop: vi.fn(() => void (order.includes("stop") || order.push("stop"))) };
      t.scrollManager.captureBlockPlace.mockImplementation(() => (order.push("capture"), PLACE));
      t.scrollManager.holdPlace.mockImplementation(() => (order.push("hold"), hold));
      t.mermaidRenderer.diagramHeights.mockImplementation(() => (order.push("heights"), [120]));
      t.markdownRenderer.renderBlocks.mockImplementation(() => void order.push("renderBlocks"));
      t.mermaidRenderer.render.mockImplementation(async () => void order.push("mermaid"));
      t.scrollManager.restore.mockClear();
      t.scrollManager.holdPlace.mockClear();
      return { ...t, order, hold };
    }

    it("(a) should read the place before the blocks go, hold it before any diagram is drawn and let go at the end, for the same document (a theme switch)", async () => {
      const t = await loadedWith("# A\n\nB\n\nC\n");
      await t.drawing.rendering.reRender("dark");
      expect(t.order).toEqual(["capture", "heights", "renderBlocks", "hold", "mermaid", "stop"]);
      expect(t.markdownRenderer.renderBlocks).toHaveBeenLastCalledWith(expect.anything(), true);
      expect(t.scrollManager.holdPlace).toHaveBeenCalledWith(PLACE);
      expect(t.mermaidRenderer.render).toHaveBeenCalledWith("dark", undefined, [120], expect.any(Function));
      expect(t.scrollManager.restore).not.toHaveBeenCalled();
    });

    it("(b) should take it as still the same document when one block was committed right before the redraw", async () => {
      const t = await loadedWith("# A\n\nB\n\nC\n");
      t.state.setMarkdownText("# A\n\nB edited\n\nC\n");
      await t.drawing.rendering.reRender("dark");
      expect(t.scrollManager.holdPlace).toHaveBeenCalledWith(PLACE);
    });

    it.each([
      ["two blocks differ", "# X\n\nY\n\nC\n"],
      ["another number of blocks", "# A\n\nB\n"],
    ])("(c) should hold nothing but the user's own place for another document (%s), and bring the scroll position back at the end (INV-09)", async (_n, body) => {
      const t = await loadedWith("# A\n\nB\n\nC\n");
      await t.drawing.viewKind.loadMarkdown(body, "light", { isReload: true });
      expect(t.scrollManager.holdPlace).toHaveBeenCalledWith(null);
      expect(t.mermaidRenderer.render).toHaveBeenCalledWith("light", undefined, [], expect.any(Function));
      expect(t.scrollManager.restore).toHaveBeenCalledTimes(1);
    });

    it("(d) should keep media heights on Reload and start without them when opening the same text", async () => {
      const body = "# A\n\nB\n\nC\n";
      const t = await loadedWith(body);
      expect(t.markdownRenderer.renderBlocks).toHaveBeenLastCalledWith(expect.anything(), false);
      await t.drawing.viewKind.loadMarkdown(body, "light", { isReload: true });
      expect(t.markdownRenderer.renderBlocks).toHaveBeenLastCalledWith(expect.anything(), true);
      await t.drawing.viewKind.loadMarkdown(body, "light");
      expect(t.markdownRenderer.renderBlocks).toHaveBeenLastCalledWith(expect.anything(), false);
    });

    /** Summary: The function shall say which blocks are shown, each 100 px under the one before it, from the top 40. */
    const shows = (t: Awaited<ReturnType<typeof loadedWith>>, indexes: number[]) => {
      t.scrollManager.readScrollTop.mockReturnValue(500);
      Object.assign(t.scrollManager, { captureShownBlocks: vi.fn(() => indexes.map((index, i) => ({ element: {}, index, count: 3, offsetTop: 40 + 100 * i }))) });
    };

    it.each([
      ["the first block shown is there too, further down", [1, 2], "# New\n\n# A\n\nB\n\nC\n", { index: 2, count: 4, offsetTop: 40 }],
      ["the first one shown changed: the next one that is there", [1, 2], "# New\n\n# A\n\nB2\n\nC\n", { index: 3, count: 4, offsetTop: 140 }],
    ])("(e) should hold that block from the first frame to the end and write no old scroll position on a reload of a changed document, %s (INV-120 (2))", async (_n, shown, body, place) => {
      const t = await loadedWith("# A\n\nB\n\nC\n");
      shows(t, shown);
      await t.drawing.viewKind.loadMarkdown(body, "light", { isReload: true });
      expect(t.scrollManager.holdPlace).toHaveBeenCalledTimes(1);
      expect(t.scrollManager.holdPlace).toHaveBeenCalledWith(expect.objectContaining(place));
      expect(t.scrollManager.restore).not.toHaveBeenCalled();
      expect(t.mermaidRenderer.render).toHaveBeenCalledWith("light", undefined, [], expect.any(Function));
    });

    it("(f) should restore the position on Reload with no shared block and start at the head for another document", async () => {
      const t = await loadedWith("# A\n\nB\n\nC\n");
      shows(t, [1]);
      await t.drawing.viewKind.loadMarkdown("# A\n\nX\n\nY\n\nC\n", "light", { isReload: true });
      expect(t.scrollManager.holdPlace).toHaveBeenLastCalledWith(null);
      expect(t.scrollManager.restore).toHaveBeenCalledTimes(1);
      const other = await loadedWith("# A\n\nB\n\nC\n");
      shows(other, [1, 2]);
      await other.drawing.viewKind.loadMarkdown("# New\n\n# A\n\nB\n\nC\n", "light");
      expect(other.scrollManager.holdPlace).toHaveBeenLastCalledWith(null);
      expect(other.scrollManager.restore).toHaveBeenCalledExactlyOnceWith(0, true);
    });

    it.each([
      ["long enough then: it is not written again", false, ["restore", "hold block", "follow", "drawing", "stop"]],
      ["too short then: it is written at the end too", true, ["restore", "follow", "drawing", "stop", "restore"]],
    ])("(g) should bring the old scroll position back before the diagrams on screen are chosen, and hold the block there, for a document %s", async (_n, isShort, expected) => {
      const t = await loadedWith("# A\n\nB\n\nC\n");
      const steps: string[] = [];
      let isPlaced = false;
      const step = (name: string) => vi.fn(() => void (isPlaced && steps.push(name)));
      const hold = { follow: step("follow"), stop: vi.fn(() => void (steps.at(-1) === "drawing" && steps.push("stop"))) };
      t.scrollManager.readScrollTop.mockReturnValue(500);
      t.scrollManager.isPulledBackFrom.mockReturnValue(isShort);
      t.scrollManager.restore.mockImplementation(step("restore"));
      t.scrollManager.holdPlace.mockImplementation((place) => {
        if (place === PLACE) steps.push("hold block");
        return hold;
      });
      t.mermaidRenderer.render.mockImplementation(async (...args: unknown[]) => {
        isPlaced = true;
        (args[3] as () => void)();
        steps.push("drawing");
      });
      await t.drawing.viewKind.loadMarkdown("# X\n\nY\n\nZ\n", "light", { isReload: true });
      expect(steps).toEqual(expected);
      expect(t.scrollManager.restore).toHaveBeenCalledWith(500);
    });

    it("(h) should stay at the head on a reload at the head of the document, though a block shown is further down now", async () => {
      const t = await loadedWith("# A\n\nB\n\nC\n");
      shows(t, [0, 1, 2]);
      t.scrollManager.readScrollTop.mockReturnValue(0);
      await t.drawing.viewKind.loadMarkdown("New\n\n# A\n\nB\n\nC\n", "light", { isReload: true });
      expect(t.scrollManager.holdPlace).toHaveBeenCalledWith(null);
      expect(t.scrollManager.restore).toHaveBeenLastCalledWith(0);
    });

    it("(d) should let go of the place on a render that fails", async () => {
      const t = await loadedWith("# A\n");
      t.mermaidRenderer.render.mockRejectedValue(new Error("boom"));
      const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
      await t.drawing.rendering.reRender("dark");
      expect(t.hold.stop).toHaveBeenCalled();
      consoleError.mockRestore();
    });
  });
});
