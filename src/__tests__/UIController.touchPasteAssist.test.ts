import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fakeEditServices, withEditMethods } from "./helpers/uiMocks.ts";
import type { UIElements } from "../js/classes/UIController.ts";
import type { Mock } from "vitest";
import type RendererOrchestrator from "../js/classes/RendererOrchestrator.ts";
import type ApplicationState from "../js/classes/ApplicationState.ts";
import type SmoothScrollEngine from "../js/classes/SmoothScrollEngine.ts";

describe("AT-TPA-01 FS-16: Touch paste assist via editor.focus()", () => {
  let UIController: typeof import("../js/classes/UIController.ts").default;
  let mockOrchestrator: {
    isCodeViewActive: Mock;
    isPreRenderState: Mock;
    reRender: Mock;
    reloadCodeView: Mock;
    readMarkdownFile: Mock;
    loadMarkdown: Mock;
    renderCodeView: Mock;
    clear: Mock;
  };
  let mockScrollEngine: { startScroll: Mock; stopScroll: Mock; destroy: Mock };
  let mockElements: UIElements;
  let mockState;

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

    mockOrchestrator = {
      isCodeViewActive: vi.fn().mockReturnValue(false),
      isPreRenderState: vi.fn().mockReturnValue(true),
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
    document.body.appendChild(mockElements.preview);
    document.body.appendChild(mockElements.editor);
    mockState = {
      setTheme: vi.fn(),
      setMarkdownText: vi.fn(),
    };
    return new UIController(withEditMethods(mockOrchestrator) as unknown as RendererOrchestrator, mockState as unknown as ApplicationState, mockElements, mockScrollEngine as unknown as SmoothScrollEngine, fakeEditServices());
  }

  it("should focus the editor at a click on the preview in the pre-render state", () => {
    createController();
    mockOrchestrator.isPreRenderState.mockReturnValue(true);
    mockElements.editor.value = "";
    const focusSpy = vi.spyOn(mockElements.editor, "focus");

    mockElements.preview.click();

    expect(focusSpy).toHaveBeenCalled();
  });

  it("should not focus the editor at a click on the preview in the rendered state", () => {
    createController();
    mockOrchestrator.isPreRenderState.mockReturnValue(false);
    const focusSpy = vi.spyOn(mockElements.editor, "focus");

    mockElements.preview.click();

    expect(focusSpy).not.toHaveBeenCalled();
  });

  it("should not focus the editor at a click on the preview when the editor is not empty", () => {
    createController();
    mockOrchestrator.isPreRenderState.mockReturnValue(true);
    mockElements.editor.value = "existing content";
    const focusSpy = vi.spyOn(mockElements.editor, "focus");

    mockElements.preview.click();

    expect(focusSpy).not.toHaveBeenCalled();
  });
});
