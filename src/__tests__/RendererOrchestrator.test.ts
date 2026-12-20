import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock utils.ts to avoid DOM side-effects during import
vi.mock("../js/utils.ts", () => ({
  applyTheme: vi.fn(),
  waitForDOMStability: vi.fn().mockResolvedValue(true),
}));

import RendererOrchestrator from "../js/classes/RendererOrchestrator.ts";
import ApplicationState from "../js/classes/ApplicationState.ts";
import { applyTheme, waitForDOMStability } from "../js/utils.ts";
import { makeLexer } from "./helpers/samples.ts";
import type MarkdownRenderer from "../js/classes/MarkdownRenderer.ts";
import type MermaidRenderer from "../js/classes/MermaidRenderer.ts";
import type PlantUMLRenderer from "../js/classes/PlantUMLRenderer.ts";
import type ScrollMemento from "../js/classes/ScrollMemento.ts";
import type SourceFileRenderer from "../js/classes/SourceFileRenderer.ts";
import type { Mock } from "vitest";
import type { ReadingPlace } from "../js/classes/ScrollMemento.ts";

const lexer = makeLexer();

function createOrchestrator() {
  const state = new ApplicationState();
  const markdownRenderer = {
    lex: (src: string) => lexer(src),
    render: vi.fn().mockResolvedValue(undefined),
    renderBlocks: vi.fn(),
    replaceBlocks: vi.fn().mockReturnValue([]),
    getBlockElement: vi.fn().mockReturnValue(null),
    resetExternalImageConsent: vi.fn(),
    setImageReloadMark: vi.fn(),
  };
  const mermaidRenderer = { render: vi.fn().mockResolvedValue(undefined) };
  const plantumlRenderer = { render: vi.fn().mockResolvedValue(undefined) };
  const scrollManager: Record<string, Mock> = {
    save: vi.fn().mockReturnValue(0),
    restore: vi.fn(),
    watchUserMoves: vi.fn(() => ({ place: () => null, stop: vi.fn() })),
  };
  const preview = document.createElement("div");
  const mockMetadata = {
    fileName: "test.py",
    fileSize: 1024,
    lineCount: 42,
    language: "python",
    lastModified: Date.now(),
    updatedAtStr: "2024-01-01 12:00:00",
  };
  const sourceFileRenderer: Record<string, Mock> = {
    render: vi.fn().mockResolvedValue(mockMetadata),
    reload: vi.fn().mockResolvedValue(mockMetadata),
    destroy: vi.fn(),
  };

  const orchestrator = new RendererOrchestrator(
    state,
    markdownRenderer as unknown as MarkdownRenderer,
    mermaidRenderer as unknown as MermaidRenderer,
    plantumlRenderer as unknown as PlantUMLRenderer,
    scrollManager as unknown as ScrollMemento,
    preview,
    sourceFileRenderer as unknown as SourceFileRenderer,
  );

  return {
    orchestrator,
    state,
    markdownRenderer,
    mermaidRenderer,
    plantumlRenderer,
    scrollManager,
    preview,
    sourceFileRenderer,
  };
}

describe("RendererOrchestrator", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("state queries", () => {
    it("isPreRenderState() returns true initially", () => {
      const { orchestrator } = createOrchestrator();
      expect(orchestrator.isPreRenderState()).toBe(true);
    });

    it("isCodeViewActive() returns false initially", () => {
      const { orchestrator } = createOrchestrator();
      expect(orchestrator.isCodeViewActive()).toBe(false);
    });
  });

  describe("clear()", () => {
    it("resets _currentViewState to unrendered", async () => {
      const { orchestrator, state } = createOrchestrator();
      // Move to markdown state first
      state.markdownText = "# test";
      await orchestrator.loadMarkdown("# test", "light");
      expect(orchestrator.isPreRenderState()).toBe(false);

      orchestrator.clear();
      expect(orchestrator.isPreRenderState()).toBe(true);
      expect(orchestrator.isCodeViewActive()).toBe(false);
    });

    it("revokes external image consent", () => {
      const { orchestrator, markdownRenderer } = createOrchestrator();
      orchestrator.clear();
      expect(markdownRenderer.resetExternalImageConsent).toHaveBeenCalledOnce();
    });
  });

  describe("AT-ORC-31 the image reload mark (INV-110)", () => {
    const lastMark = (renderer: { setImageReloadMark: Mock }) => renderer.setImageReloadMark.mock.lastCall?.[0];

    // Spec: INV-110 (1)(2).
    it("(a) loadMarkdown with isReload sets a new mark of digits before the render", async () => {
      const { orchestrator, markdownRenderer } = createOrchestrator();
      markdownRenderer.renderBlocks.mockImplementation(() => {
        expect(markdownRenderer.setImageReloadMark).toHaveBeenCalledOnce();
      });
      await orchestrator.loadMarkdown("# a", "light", { isReload: true });
      expect(lastMark(markdownRenderer)).toMatch(/^\d+$/);
      expect(markdownRenderer.renderBlocks).toHaveBeenCalledOnce();
    });

    // Spec: INV-110 (2).
    it("(b) each reload gets a later mark, even in the same millisecond", async () => {
      const { orchestrator, markdownRenderer } = createOrchestrator();
      vi.spyOn(Date, "now").mockReturnValue(1763000000000);
      await orchestrator.loadMarkdown("# a", "light", { isReload: true });
      const first = lastMark(markdownRenderer);
      await orchestrator.loadMarkdown("# a", "light", { isReload: true });
      const second = lastMark(markdownRenderer);
      vi.restoreAllMocks();
      expect(first).toBe("1763000000000");
      expect(Number(second)).toBeGreaterThan(Number(first));
    });

    // Spec: INV-110 (5).
    it("(c) loadMarkdown without isReload, startEmptyDocument and clear drop the mark (null)", async () => {
      const { orchestrator, markdownRenderer } = createOrchestrator();
      await orchestrator.loadMarkdown("# a", "light", { isReload: true });
      await orchestrator.loadMarkdown("# b", "light");
      expect(lastMark(markdownRenderer)).toBeNull();
      await orchestrator.loadMarkdown("# a", "light", { isReload: true });
      await orchestrator.startEmptyDocument();
      expect(lastMark(markdownRenderer)).toBeNull();
      await orchestrator.loadMarkdown("# a", "light", { isReload: true });
      orchestrator.clear();
      expect(lastMark(markdownRenderer)).toBeNull();
    });

    // Spec: INV-110 (1)(5).
    it("(d) a theme switch keeps the mark of the document", async () => {
      const { orchestrator, markdownRenderer } = createOrchestrator();
      await orchestrator.loadMarkdown("# a", "light", { isReload: true });
      const calls = markdownRenderer.setImageReloadMark.mock.calls.length;
      await orchestrator.reRender("dark");
      expect(markdownRenderer.setImageReloadMark.mock.calls.length).toBe(calls);
    });
  });

  describe("external image consent scope", () => {
    it("resetExternalImageConsent() revokes it (UIController calls it for a dropped .md, INV-43)", () => {
      const { orchestrator, markdownRenderer } = createOrchestrator();
      orchestrator.resetExternalImageConsent();
      expect(markdownRenderer.resetExternalImageConsent).toHaveBeenCalledOnce();
    });

    it("is kept by loadMarkdown and reRender", async () => {
      const { orchestrator, markdownRenderer } = createOrchestrator();
      await orchestrator.loadMarkdown("# a", "light");
      await orchestrator.reRender("dark");
      expect(markdownRenderer.resetExternalImageConsent).not.toHaveBeenCalled();
    });
  });

  describe("reRender(theme)", () => {
    it("calls setTheme, applyTheme, and renderAll", async () => {
      const { orchestrator, state, markdownRenderer } = createOrchestrator();

      // Set up state as if markdown was loaded
      state.markdownText = "# Hello";
      orchestrator._currentViewState = "markdown";

      await orchestrator.reRender("dark");

      expect(state.currentTheme).toBe("dark");
      expect(applyTheme).toHaveBeenCalledWith("dark");
      // Full renders draw by block (spec 5.14.4).
      expect(markdownRenderer.renderBlocks.mock.calls[0][0].toBody()).toBe("# Hello");
    });

    it("calls renderAll which invokes all three renderers", async () => {
      const { orchestrator, state, markdownRenderer, mermaidRenderer, plantumlRenderer } =
        createOrchestrator();

      state.markdownText = "test";
      orchestrator._currentViewState = "markdown";

      await orchestrator.reRender("light");

      expect(markdownRenderer.renderBlocks).toHaveBeenCalledOnce();
      expect(mermaidRenderer.render).toHaveBeenCalledOnce();
      expect(plantumlRenderer.render).toHaveBeenCalledOnce();
    });
  });

  describe("renderCodeView()", () => {
    it("returns CodeViewMeta from sourceFileRenderer.render()", async () => {
      const { orchestrator } = createOrchestrator();
      const file = new File(["test"], "test.py");
      const result = await orchestrator.renderCodeView(file, null);
      expect(result).toEqual(expect.objectContaining({ fileName: "test.py" }));
    });
  });

  describe("reloadCodeView(theme)", () => {
    it("calls sourceFileRenderer.reload(theme)", async () => {
      const { orchestrator, sourceFileRenderer } = createOrchestrator();

      orchestrator._currentViewState = "code";

      await orchestrator.reloadCodeView("light");

      // the second argument tells whether this code view is still the one to show (INV-81 (3))
      expect(sourceFileRenderer.reload).toHaveBeenCalledWith("light", expect.any(Function));
      expect(sourceFileRenderer.reload).toHaveBeenCalledOnce();
    });

    it("returns metadata from sourceFileRenderer.reload()", async () => {
      const { orchestrator } = createOrchestrator();
      orchestrator._currentViewState = "code";
      const result = await orchestrator.reloadCodeView("dark");
      expect(result).toEqual(expect.objectContaining({ fileName: "test.py" }));
    });
  });

  describe("code document pass-through (INV-89, INV-90)", () => {
    it("AT-ORC-29 renderCodeView passes the decoded text; reloadCodeView passes the reader", async () => {
      const { orchestrator, sourceFileRenderer } = createOrchestrator();
      const file = new File(["x"], "a.txt");
      await orchestrator.renderCodeView(file, null, "decoded");
      expect(sourceFileRenderer.render).toHaveBeenCalledWith(file, null, "dark", expect.any(Function), "decoded");
      const readText = async () => "t";
      await orchestrator.reloadCodeView("light", readText);
      expect(sourceFileRenderer.reload).toHaveBeenCalledWith("light", expect.any(Function), readText);
    });

    it("AT-ORC-30 showCodeText and retargetCodeView give the renderer's metadata", () => {
      const { orchestrator, sourceFileRenderer } = createOrchestrator();
      sourceFileRenderer.showText = vi.fn(() => ({ lineCount: 3 }));
      sourceFileRenderer.retarget = vi.fn(() => ({ fileName: "b.py" }));
      expect(orchestrator.showCodeText("a\nb\nc")).toEqual({ lineCount: 3 });
      expect(sourceFileRenderer.showText).toHaveBeenCalledWith("a\nb\nc");
      const file = new File(["x"], "b.py");
      const handle = {};
      expect(orchestrator.retargetCodeView(file, handle as unknown as FileSystemFileHandle)).toEqual({ fileName: "b.py" });
      expect(sourceFileRenderer.retarget).toHaveBeenCalledWith(file, handle);
    });
  });

  describe("loadMarkdown()", () => {
    it("sets _currentViewState to markdown", async () => {
      const { orchestrator } = createOrchestrator();
      await orchestrator.loadMarkdown("# Test", "light");
      expect(orchestrator.isPreRenderState()).toBe(false);
      expect(orchestrator.isCodeViewActive()).toBe(false);
    });

    it("calls applyTheme with the given theme", async () => {
      const { orchestrator } = createOrchestrator();
      await orchestrator.loadMarkdown("# Test", "dark");
      expect(applyTheme).toHaveBeenCalledWith("dark");
    });
  });

  describe("full renders of an older generation are skipped (5.14.4)", () => {
    it("two full renders queued back to back draw once, and PlantUML asks once", async () => {
      const { orchestrator, state, markdownRenderer, plantumlRenderer } = createOrchestrator();
      orchestrator._currentViewState = "markdown";
      state.markdownText = "# a";
      const first = orchestrator.renderAll();
      const second = orchestrator.renderAll();
      await Promise.all([first, second]);
      expect(markdownRenderer.renderBlocks).toHaveBeenCalledTimes(1);
      expect(plantumlRenderer.render).toHaveBeenCalledTimes(1);
    });
  });

  describe("AT-ORC-24 the file handle moved to DocumentLocation (INV-55)", () => {
    it("has no _mdFileHandle and no readMarkdownFile; loadMarkdown takes (text, theme) only", () => {
      const { orchestrator } = createOrchestrator();
      expect("_mdFileHandle" in orchestrator).toBe(false);
      expect((orchestrator as unknown as Record<string, unknown>).readMarkdownFile).toBeUndefined();
      expect(RendererOrchestrator.prototype.loadMarkdown.length).toBe(2);
    });
  });

  describe("full render and the user's scrolling (INV-78)", () => {
    it("AT-ORC-28 the view goes back to where the user last moved it while the render ran, else to where it was; the watch ends (INV-09, INV-78)", async () => {
      const { orchestrator, scrollManager, mermaidRenderer } = createOrchestrator();
      scrollManager.save.mockReturnValue(120);
      scrollManager.restoreReadingAnchor = vi.fn();
      let place: ReadingPlace | null = null;
      const stop = vi.fn();
      scrollManager.watchUserMoves.mockImplementation(() => ({ place: () => place, stop }));

      await orchestrator.loadMarkdown("# a", "light");
      expect(scrollManager.restore).toHaveBeenCalledWith(120);
      expect(scrollManager.restoreReadingAnchor).not.toHaveBeenCalled();
      expect(stop).toHaveBeenCalledTimes(1);

      scrollManager.restore.mockClear();
      const moved = { element: document.createElement("p"), anchor: { offsetTop: 30 } };
      mermaidRenderer.render.mockImplementation(async () => {
        place = moved; // e.g. a wheel turn or an Index entry while the diagrams are drawn
      });
      await orchestrator.reRender("light");
      expect(scrollManager.restore).not.toHaveBeenCalled();
      expect(scrollManager.restoreReadingAnchor).toHaveBeenCalledWith(moved);
      expect(stop).toHaveBeenCalledTimes(2);

      // a render that fails still ends the watch
      mermaidRenderer.render.mockRejectedValue(new Error("boom"));
      const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
      await orchestrator.reRender("light");
      expect(stop).toHaveBeenCalledTimes(3);
      consoleError.mockRestore();
    });
  });
});
