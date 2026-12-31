import { describe, it, expect, vi, beforeEach, onTestFinished } from "vitest";
import { fakeEditServices, trackGlobalListeners, withEditMethods } from "./helpers/uiMocks.ts";
import { drawingSideOf } from "./helpers/uiMocks.ts";
import type ApplicationState from "../js/classes/ApplicationState.ts";
import type { UIElements } from "../js/classes/UIController.ts";
import type SmoothScrollEngine from "../js/classes/SmoothScrollEngine.ts";
import type { CodeViewMeta } from "../js/renderingPorts.ts";

describe("AT-UI-72 ViewModeChrome._formatFileInfo (FS-03)", () => {
  let UIController: typeof import("../js/classes/UIController.ts").default;

  beforeEach(async () => {
    vi.resetModules();

    vi.doMock("../js/utils.ts", async () => ({
      ...(await vi.importActual("../js/utils.ts")),
      showToast: vi.fn(),
      applyTheme: vi.fn(),
      systemTheme: vi.fn().mockReturnValue("light"),
    }));

    vi.doMock("../js/classes/ModalController.ts", () => ({
      default: {
        setupModal: vi.fn(),
        show: vi.fn(),
        hide: vi.fn(),
      },
    }));

    const mod = await import("../js/classes/UIController.ts");
    UIController = mod.default;
  });

  function createMockModal() {
    const modal = document.createElement("div");
    modal.innerHTML =
      '<button class="close-btn"></button><button class="prompt-close"></button>';
    return modal;
  }

  function createController() {
    const mockDrawing = {
      isCodeViewActive: vi.fn().mockReturnValue(false),
      isInitialState: vi.fn().mockReturnValue(true),
      reRender: vi.fn(),
      reloadCodeView: vi.fn(),
      readMarkdownFile: vi.fn(),
      loadMarkdown: vi.fn(),
      renderCodeView: vi.fn(),
      clear: vi.fn(),
    };
    const mockState = {
      setTheme: vi.fn(),
      setMarkdownText: vi.fn(),
    };
    const mockElements = {
      editor: document.createElement("textarea"),
      fileInfo: document.createElement("div"),
      keyHint: document.createElement("div"),
      preview: document.createElement("div"),
      renderLightBtn: document.createElement("button"),
      renderDarkBtn: document.createElement("button"),
      reloadBtn: document.createElement("button"),
      newTabBtn: document.createElement("button"),
      editBtn: document.createElement("button"),
      clearBtn: document.createElement("button"),
      helpBtn: document.createElement("button"),
      helpModal: createMockModal(),
      guideModal: createMockModal(),
      promptModal: createMockModal(),
      promptText: document.createElement("textarea"),
      copyPromptBtn: document.createElement("button"),
    };
    const mockScrollEngine = {
      startScroll: vi.fn(),
      stopScroll: vi.fn(),
      destroy: vi.fn(),
    };
    const { result, dispose } = trackGlobalListeners(
      () => new UIController(drawingSideOf(withEditMethods(mockDrawing)), mockState as unknown as ApplicationState, mockElements as unknown as UIElements, mockScrollEngine as unknown as SmoothScrollEngine, fakeEditServices()),
    );
    onTestFinished(dispose);
    return result;
  }

  it("should return an empty string when metadata is null", () => {
    const ctrl = createController();
    expect(ctrl.chrome._formatFileInfo(null as unknown as undefined)).toBe("");
  });

  it("should return an empty string when metadata is undefined", () => {
    const ctrl = createController();
    expect(ctrl.chrome._formatFileInfo(undefined)).toBe("");
  });

  it("should format two lines with a comma-separated line count", () => {
    const ctrl = createController();
    const result = ctrl.chrome._formatFileInfo({
      fileName: "dummy_small.c",
      fileSize: 551813,
      lineCount: 27243,
      updatedAtStr: "2026-03-04 15:54:20",
    } as CodeViewMeta);
    expect(result).toBe(
      "dummy_small.c  |  27,243 lines  |  538.88 KB\nUpdated: 2026-03-04 15:54:20",
    );
  });

  it("should not put the language field in the output", () => {
    const ctrl = createController();
    const result = ctrl.chrome._formatFileInfo({
      fileName: "test.py",
      fileSize: 1024,
      lineCount: 10,
      language: "python",
      updatedAtStr: "2026-01-01 00:00:00",
    } as CodeViewMeta);
    expect(result).not.toContain("python");
    expect(result).not.toContain("Loaded");
  });

  it("should use the 'Updated:' label instead of 'Loaded:'", () => {
    const ctrl = createController();
    const result = ctrl.chrome._formatFileInfo({
      fileName: "a.js",
      fileSize: 512,
      lineCount: 5,
      updatedAtStr: "2026-03-05 10:00:00",
    } as CodeViewMeta);
    expect(result).toContain("Updated: 2026-03-05 10:00:00");
    expect(result).not.toContain("Loaded");
  });

  it("should format a small line count without a comma", () => {
    const ctrl = createController();
    const result = ctrl.chrome._formatFileInfo({
      fileName: "small.txt",
      fileSize: 100,
      lineCount: 42,
      updatedAtStr: "2026-01-01 00:00:00",
    } as CodeViewMeta);
    expect(result).toContain("42 lines");
  });

  it.each([
    [{ encoding: "utf-8", hasBom: false, lineEndingMode: "\n" }, "UTF-8  |  LF"],
    [{ encoding: "utf-8", hasBom: true, lineEndingMode: "\r\n" }, "UTF-8 BOM  |  CRLF"],
    [{ encoding: "shift_jis", hasBom: false, lineEndingMode: "\r" }, "Shift_JIS  |  CR"],
    [{ encoding: "utf-16le", hasBom: true, lineEndingMode: "keep" }, "UTF-16LE BOM  |  Mixed (kept)"],
    [{ encoding: "euc-jp", hasBom: false, lineEndingMode: "\n" }, "EUC-JP  |  LF"],
  ])("AT-UI-84 should add the encoding and the line endings on the second line of a code document (INV-89) %#", (codeInfo, tail) => {
    const ctrl = createController();
    const result = ctrl.chrome._formatFileInfo({ fileName: "a.txt", fileSize: 1024, lineCount: 3, updatedAtStr: "2026-01-01 00:00:00", ...codeInfo } as unknown as CodeViewMeta);
    expect(result).toBe(`a.txt  |  3 lines  |  1.00 KB\nUpdated: 2026-01-01 00:00:00  |  ${tail}`);
  });

  it("should format the file size in KB with two decimal places", () => {
    const ctrl = createController();
    const result = ctrl.chrome._formatFileInfo({
      fileName: "test.c",
      fileSize: 1536,
      lineCount: 10,
      updatedAtStr: "2026-01-01 00:00:00",
    } as CodeViewMeta);
    expect(result).toContain("1.50 KB");
  });
});
