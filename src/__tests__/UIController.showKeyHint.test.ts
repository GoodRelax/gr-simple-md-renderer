import { describe, it, expect, vi, beforeEach, afterEach, onTestFinished } from "vitest";
import { fakeEditServices, trackGlobalListeners, withEditMethods } from "./helpers/uiMocks.ts";
import type { UIElements } from "../js/classes/UIController.ts";
import type { Mock } from "vitest";
import { drawingSideOf } from "./helpers/uiMocks.ts";
import type ApplicationState from "../js/classes/ApplicationState.ts";
import type SmoothScrollEngine from "../js/classes/SmoothScrollEngine.ts";

describe("AT-UI-73 ViewModeChrome.showKeyHint dismiss on scroll (FS-03, spec 5.7)", () => {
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
      isInitialState: vi.fn().mockReturnValue(false),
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
    document.body.appendChild(preview);
    const mockState = {
      setTheme: vi.fn(),
      setMarkdownText: vi.fn(),
    };
    const { result, dispose } = trackGlobalListeners(
      () => new UIController(drawingSideOf(withEditMethods(mockDrawing)), mockState as unknown as ApplicationState, mockElements, mockScrollEngine as unknown as SmoothScrollEngine, fakeEditServices()),
    );
    onTestFinished(() => {
      result.chrome._clearKeyHintDismiss();
      dispose();
    });
    return result;
  }

  it("should dismiss keyHint on preview scroll (PC)", () => {
    onTestFinished(() => {
      expect(mockElements.preview.isConnected).toBe(false);
    });
    const ctrl = createController();
    ctrl.chrome.showKeyHint("markdown");

    expect(mockElements.preview.isConnected).toBe(true);
    expect(mockElements.keyHint.style.opacity).toBe("1");

    mockElements.preview.dispatchEvent(new Event("scroll"));

    expect(mockElements.keyHint.style.opacity).toBe("0");
  });

  it("should dismiss keyHint on touchmove (touch device)", () => {
    const ctrl = createController();
    ctrl.chrome.showKeyHint("markdown");

    expect(mockElements.keyHint.style.opacity).toBe("1");

    document.dispatchEvent(new Event("touchmove", { bubbles: true }));

    expect(mockElements.keyHint.style.opacity).toBe("0");
  });

  it("should dismiss keyHint on document click", () => {
    const ctrl = createController();
    ctrl.chrome.showKeyHint("markdown");

    expect(mockElements.keyHint.style.opacity).toBe("1");

    document.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    expect(mockElements.keyHint.style.opacity).toBe("0");
  });

  it("PRT-D01 should not dismiss the hint on the click that shows it (a button's handler), and dismiss it on the next click", () => {
    const ctrl = createController();
    const button = document.createElement("button");
    onTestFinished(() => button.remove());
    document.body.appendChild(button);
    button.addEventListener("click", () => ctrl.chrome.showKeyHint("markdown"));
    button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(mockElements.keyHint.style.opacity).toBe("1");
    document.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(mockElements.keyHint.style.opacity).toBe("0");
  });

  it("PRT-D01 should not dismiss the hint on a key handled on an element that shows it, and dismiss it on the next key", () => {
    const ctrl = createController();
    document.body.appendChild(mockElements.editor);
    mockElements.editor.addEventListener("keydown", () => ctrl.chrome.showKeyHint("markdown"));
    mockElements.editor.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true }));
    expect(mockElements.keyHint.style.opacity).toBe("1");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
    expect(mockElements.keyHint.style.opacity).toBe("0");
  });

  it("should dismiss keyHint on keydown", () => {
    const ctrl = createController();
    ctrl.chrome.showKeyHint("markdown");

    expect(mockElements.keyHint.style.opacity).toBe("1");

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));

    expect(mockElements.keyHint.style.opacity).toBe("0");
  });

  it("should clean up all listeners after dismiss via touchmove", () => {
    const ctrl = createController();
    const previewRemove = vi.spyOn(mockElements.preview, "removeEventListener");
    const docRemove = vi.spyOn(document, "removeEventListener");

    ctrl.chrome.showKeyHint("code");
    document.dispatchEvent(new Event("touchmove", { bubbles: true }));

    expect(previewRemove).toHaveBeenCalledWith("scroll", expect.any(Function));
    for (const type of ["keydown", "click", "touchmove"]) expect(docRemove).toHaveBeenCalledWith(type, expect.any(Function));
  });

  it("should dismiss only once, so that a touchmove after a preview scroll writes nothing to the hint", () => {
    const ctrl = createController();
    ctrl.chrome.showKeyHint("markdown");

    mockElements.preview.dispatchEvent(new Event("scroll"));
    expect(mockElements.keyHint.style.opacity).toBe("0");

    mockElements.keyHint.style.opacity = "0.5"; // Why: A second dismiss would write 0 over it.
    document.dispatchEvent(new Event("touchmove", { bubbles: true }));
    expect(mockElements.keyHint.style.opacity).toBe("0.5");
  });
});
