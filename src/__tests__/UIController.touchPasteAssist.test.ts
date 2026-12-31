import { describe, it, expect, vi, beforeEach, afterEach, onTestFinished } from "vitest";
import { fakeEditServices, trackGlobalListeners, withEditMethods } from "./helpers/uiMocks.ts";
import type { UIElements } from "../js/classes/UIController.ts";
import type { Mock } from "vitest";
import { drawingSideOf } from "./helpers/uiMocks.ts";
import type ApplicationState from "../js/classes/ApplicationState.ts";
import type SmoothScrollEngine from "../js/classes/SmoothScrollEngine.ts";

describe("AT-TPA-01 FS-16: Touch paste assist via editor.focus()", () => {
  let UIController: typeof import("../js/classes/UIController.ts").default;
  let mockDrawing: {
    isCodeViewActive: Mock;
    isInitialState: Mock;
    reRender: Mock;
    reloadCodeView: Mock;
    readMarkdownFile: Mock;
    loadMarkdown: Mock;
    renderCodeView: Mock;
    clear: Mock;
  };
  let mockScrollEngine: { startScroll: Mock; stopScroll: Mock; destroy: Mock };
  let mockElements: UIElements;
  let mockState: object;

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

    mockDrawing = {
      isCodeViewActive: vi.fn().mockReturnValue(false),
      isInitialState: vi.fn().mockReturnValue(true),
      reRender: vi.fn().mockResolvedValue(undefined),
      reloadCodeView: vi.fn().mockResolvedValue(undefined),
      readMarkdownFile: vi.fn().mockResolvedValue(null),
      loadMarkdown: vi.fn().mockResolvedValue(undefined),
      renderCodeView: vi.fn().mockResolvedValue(undefined),
      clear: vi.fn(),
    };

    mockScrollEngine = {
      startScroll: vi.fn(),
      stopScroll: vi.fn(),
      destroy: vi.fn(),
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function createMockModal() {
    const modal = document.createElement("div");
    modal.innerHTML =
      '<button class="close-btn"></button><button class="prompt-close"></button>';
    return modal;
  }

  function createController() {
    mockElements = {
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
    } as unknown as UIElements;
    const { preview, editor } = mockElements;
    onTestFinished(() => {
      preview.remove();
      editor.remove();
    });
    document.body.append(preview, editor);
    mockState = {
      setTheme: vi.fn(),
      setMarkdownText: vi.fn(),
    };
    const { result, dispose } = trackGlobalListeners(
      () => new UIController(drawingSideOf(withEditMethods(mockDrawing)), mockState as unknown as ApplicationState, mockElements, mockScrollEngine as unknown as SmoothScrollEngine, fakeEditServices()),
    );
    onTestFinished(dispose);
    return result;
  }

  it("should focus the editor at a click on the preview in the initial state", () => {
    onTestFinished(() => {
      expect(mockElements.preview.isConnected).toBe(false);
      expect(mockElements.editor.isConnected).toBe(false);
    });
    createController();
    expect(mockElements.preview.isConnected).toBe(true);
    expect(mockElements.editor.isConnected).toBe(true);
    mockDrawing.isInitialState.mockReturnValue(true);
    mockElements.editor.value = "";
    const focusSpy = vi.spyOn(mockElements.editor, "focus");

    mockElements.preview.click();

    expect(focusSpy).toHaveBeenCalled();
  });

  it("should not focus the editor at a click on the preview in the rendered state", () => {
    createController();
    mockDrawing.isInitialState.mockReturnValue(false);
    const focusSpy = vi.spyOn(mockElements.editor, "focus");

    mockElements.preview.click();

    expect(focusSpy).not.toHaveBeenCalled();
  });

  it("should not focus the editor at a click on the preview when the editor is not empty", () => {
    createController();
    mockDrawing.isInitialState.mockReturnValue(true);
    mockElements.editor.value = "existing content";
    const focusSpy = vi.spyOn(mockElements.editor, "focus");

    mockElements.preview.click();

    expect(focusSpy).not.toHaveBeenCalled();
  });
});
