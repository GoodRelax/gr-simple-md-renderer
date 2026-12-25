import { describe, it, expect, vi, beforeEach } from "vitest";
import { inTurn } from "./helpers/inTurn.ts";
import { fakeEditServices, withEditMethods } from "./helpers/uiMocks.ts";
import type { UIElements } from "../js/classes/UIController.ts";
import type { Mock } from "vitest";
import type RendererOrchestrator from "../js/classes/RendererOrchestrator.ts";
import type ApplicationState from "../js/classes/ApplicationState.ts";
import type SmoothScrollEngine from "../js/classes/SmoothScrollEngine.ts";

describe("UIController.renderWithTheme (FS-06, spec 5.8)", () => {
  let UIController: typeof import("../js/classes/UIController.ts").default;
  let mockOrchestrator: {
    isCodeViewActive: Mock;
    isPreRenderState: Mock;
    reRender: Mock;
    reloadCodeView: Mock;
    readMarkdownFile: Mock;
    renderAll: Mock;
    loadMarkdown: Mock;
    clear: Mock;
  };
  let mockState: { currentThemeState: string; markdownText: string; setTheme: Mock; setMarkdownText: Mock };
  let mockElements: UIElements;
  let mockScrollEngine: { startScroll: Mock; stopScroll: Mock; destroy: Mock };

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

    const mockMetadata = {
      fileName: "test.py",
      fileSize: 1024,
      lineCount: 42,
      language: "python",
      lastModified: Date.now(),
      updatedAtStr: "2024-01-01 12:00:00",
    };

    mockOrchestrator = {
      isCodeViewActive: vi.fn().mockReturnValue(false),
      isPreRenderState: vi.fn().mockReturnValue(false),
      reRender: vi.fn().mockResolvedValue(undefined),
      reloadCodeView: vi.fn().mockResolvedValue(mockMetadata),
      readMarkdownFile: vi.fn().mockResolvedValue(null),
      renderAll: vi.fn().mockResolvedValue(undefined),
      loadMarkdown: vi.fn().mockResolvedValue(undefined),
      clear: vi.fn(),
    };

    mockState = {
      currentThemeState: "light",
      markdownText: "",
      setTheme: vi.fn(),
      setMarkdownText: vi.fn(),
    };

    mockElements = {
      editor: document.createElement("textarea"),
      editorTextOwner: document.createElement("input"),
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

    mockScrollEngine = {
      startScroll: vi.fn(),
      stopScroll: vi.fn(),
      destroy: vi.fn(),
    };
  });

  function createMockModal() {
    const modal = document.createElement("div");
    modal.innerHTML = '<button class="close-btn"></button><button class="prompt-close"></button>';
    return modal;
  }

  function createController() {
    const services = fakeEditServices();
    return inTurn(new UIController(withEditMethods(mockOrchestrator) as unknown as RendererOrchestrator, mockState as unknown as ApplicationState, mockElements, mockScrollEngine as unknown as SmoothScrollEngine, services), services.turn);
  }

  it("should switch only the CSS of the theme when the code view is active (no DOM rebuild)", async () => {
    mockOrchestrator.isCodeViewActive.mockReturnValue(true);
    const ctrl = createController();
    const { orchestrator } = ctrl;
    vi.mocked(orchestrator.requestTheme).mockClear();

    await ctrl.renderWithTheme("dark");

    expect(orchestrator.requestTheme).toHaveBeenCalledWith("dark");
    expect(mockOrchestrator.reloadCodeView).not.toHaveBeenCalled();
    expect(mockOrchestrator.reRender).not.toHaveBeenCalled();
  });

  it("should call reRender when the Markdown view is active (not pre-render, not code)", async () => {
    mockOrchestrator.isCodeViewActive.mockReturnValue(false);
    mockOrchestrator.isPreRenderState.mockReturnValue(false);
    mockElements.editor.value = "# Hello World";

    const ctrl = createController();
    mockElements.editor.dispatchEvent(new Event("input")); // Why: Only text that the user typed is taken from #editor.
    await ctrl.renderWithTheme("light");

    expect(mockState.setMarkdownText).toHaveBeenCalledWith("# Hello World");
    expect(mockOrchestrator.reRender).toHaveBeenCalledWith("light");
  });

  it("should do nothing in the pre-render state with an empty editor", async () => {
    mockOrchestrator.isCodeViewActive.mockReturnValue(false);
    mockOrchestrator.isPreRenderState.mockReturnValue(true);
    mockElements.editor.value = "";

    const ctrl = createController();
    await ctrl.renderWithTheme("dark");

    expect(mockOrchestrator.reRender).not.toHaveBeenCalled();
    expect(mockOrchestrator.reloadCodeView).not.toHaveBeenCalled();
    expect(mockOrchestrator.loadMarkdown).not.toHaveBeenCalled();
  });

  it("should call loadMarkdown in the pre-render state with content in the editor", async () => {
    mockOrchestrator.isCodeViewActive.mockReturnValue(false);
    mockOrchestrator.isPreRenderState.mockReturnValue(true);
    mockElements.editor.value = "# Hello";

    const ctrl = createController();
    await ctrl.renderWithTheme("light");

    expect(mockOrchestrator.loadMarkdown).toHaveBeenCalledWith("# Hello", "light", { isReload: false });
    expect(mockOrchestrator.reRender).not.toHaveBeenCalled();
  });

  it("should not call applyTheme directly (LOD compliance)", async () => {
    const { applyTheme } = await import("../js/utils.ts");
    mockOrchestrator.isCodeViewActive.mockReturnValue(false);
    mockOrchestrator.isPreRenderState.mockReturnValue(false);
    mockElements.editor.value = "test";

    const ctrl = createController();
    // Why: The constructor has called it already.
    vi.mocked(applyTheme).mockClear();

    await ctrl.renderWithTheme("dark");

    // Why: The theme goes through orchestrator.reRender.
    expect(applyTheme).not.toHaveBeenCalled();
  });

  it("INV-44 should not strip the wrapper in the Markdown view, and only normalize line endings (ruling T33)", async () => {
    mockOrchestrator.isCodeViewActive.mockReturnValue(false);
    mockOrchestrator.isPreRenderState.mockReturnValue(false);
    mockElements.editor.value = "```markdown\r\n# Hello\r\n```";

    const ctrl = createController();
    mockElements.editor.dispatchEvent(new Event("input")); // Why: Only text that the user typed is taken from #editor.
    await ctrl.renderWithTheme("light");

    expect(mockState.setMarkdownText).toHaveBeenCalledWith("```markdown\n# Hello\n```");
  });

  it("AT-UI-46, INV-08 should normalize line endings and then strip the wrapper in the initial state (comparison)", async () => {
    mockOrchestrator.isCodeViewActive.mockReturnValue(false);
    mockOrchestrator.isPreRenderState.mockReturnValue(true);
    mockElements.editor.value = "```markdown\r\n# Hello\r\n```";

    const ctrl = createController();
    await ctrl.renderWithTheme("light");

    expect(mockOrchestrator.loadMarkdown).toHaveBeenCalledWith("# Hello", "light", { isReload: false });
    expect(mockElements.editor.value).toBe("# Hello");
  });
});
