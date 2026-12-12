import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fakeEditServices, withEditMethods, trackGlobalListeners } from "./helpers/uiMocks.js";

describe("AT-KEY-09 UIController.setupKeyboard (modifier guard, INV-14)", () => {
  let UIController;
  let mockOrchestrator;
  let mockScrollEngine;
  let disposeListeners = () => {};

  beforeEach(async () => {
    vi.resetModules();

    vi.doMock("../js/utils.js", async () => ({
      ...(await vi.importActual("../js/utils.js")),
      showToast: vi.fn(),
      applyTheme: vi.fn(),
      applySystemTheme: vi.fn(),
      systemTheme: vi.fn().mockReturnValue("light"),
    }));

    vi.doMock("../js/classes/ModalController.js", () => ({
      default: {
        setupModal: vi.fn(),
        show: vi.fn(),
        hide: vi.fn(),
      },
    }));

    const mod = await import("../js/classes/UIController.js");
    UIController = mod.default;

    mockOrchestrator = {
      isCodeViewActive: vi.fn().mockReturnValue(false),
      isPreRenderState: vi.fn().mockReturnValue(false),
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
    // One controller per test: a document keydown listener left from an
    // earlier test would take the key first (INV-14 (1): defaultPrevented).
    disposeListeners();
    disposeListeners = () => {};
    vi.restoreAllMocks();
  });

  function createMockModal() {
    const modal = document.createElement("div");
    modal.innerHTML =
      '<button class="close-btn"></button><button class="prompt-close"></button>';
    return modal;
  }

  function createController() {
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
    const mockState = {
      setTheme: vi.fn(),
      setMarkdownText: vi.fn(),
    };
    const { result, dispose } = trackGlobalListeners(
      () => new UIController(withEditMethods(mockOrchestrator), mockState, mockElements, mockScrollEngine, fakeEditServices()),
    );
    disposeListeners = dispose;
    return result;
  }

  function dispatchKey(key, modifiers = {}) {
    const event = new KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
      ...modifiers,
    });
    document.dispatchEvent(event);
  }

  it("bare 'c' key triggers doClear (INV-13)", () => {
    const ctrl = createController();
    const clearSpy = vi.spyOn(ctrl, "doClear");
    clearSpy.mockClear();

    dispatchKey("c");

    expect(clearSpy).toHaveBeenCalled();
  });

  it("Ctrl+C does NOT trigger doClear (INV-14)", () => {
    const ctrl = createController();
    const clearSpy = vi.spyOn(ctrl, "doClear");
    clearSpy.mockClear();

    dispatchKey("c", { ctrlKey: true });

    expect(clearSpy).not.toHaveBeenCalled();
  });

  it("Meta+C does NOT trigger doClear (INV-14)", () => {
    const ctrl = createController();
    const clearSpy = vi.spyOn(ctrl, "doClear");
    clearSpy.mockClear();

    dispatchKey("c", { metaKey: true });

    expect(clearSpy).not.toHaveBeenCalled();
  });

  it("Alt+C does NOT trigger doClear (INV-14)", () => {
    const ctrl = createController();
    const clearSpy = vi.spyOn(ctrl, "doClear");
    clearSpy.mockClear();

    dispatchKey("c", { altKey: true });

    expect(clearSpy).not.toHaveBeenCalled();
  });

  it("Ctrl+L does NOT trigger handleRender (INV-14)", () => {
    const ctrl = createController();
    const renderSpy = vi.spyOn(ctrl, "handleRender");
    renderSpy.mockClear();

    dispatchKey("l", { ctrlKey: true });

    expect(renderSpy).not.toHaveBeenCalled();
  });

  it("Ctrl+D does NOT trigger handleRender (INV-14)", () => {
    const ctrl = createController();
    const renderSpy = vi.spyOn(ctrl, "handleRender");
    renderSpy.mockClear();

    dispatchKey("d", { ctrlKey: true });

    expect(renderSpy).not.toHaveBeenCalled();
  });

  it("bare 'r' key triggers handleReload", () => {
    const ctrl = createController();
    const reloadSpy = vi.spyOn(ctrl, "handleReload");
    reloadSpy.mockClear();

    dispatchKey("r");

    expect(reloadSpy).toHaveBeenCalled();
  });

  it("Ctrl+R does NOT trigger handleReload (INV-14)", () => {
    const ctrl = createController();
    const reloadSpy = vi.spyOn(ctrl, "handleReload");
    reloadSpy.mockClear();

    dispatchKey("r", { ctrlKey: true });

    expect(reloadSpy).not.toHaveBeenCalled();
  });

  // Spec: INV-14, 5.11.
  it("bare 'o' does nothing: no dialog or modal opens, no request is sent, the key is not taken", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const ctrl = createController();
    const ModalController = (await import("../js/classes/ModalController.js")).default;
    ModalController.show.mockClear();
    const calls = ["doClear", "handleRender", "handleReload", "toggleEditMode"].filter((name) => typeof ctrl[name] === "function").map((name) => vi.spyOn(ctrl, name));
    const event = new KeyboardEvent("keydown", { key: "o", bubbles: true, cancelable: true });

    document.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
    expect(document.querySelector("dialog[open]")).toBeNull();
    expect(ModalController.show).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    for (const spy of calls) expect(spy).not.toHaveBeenCalled();
    expect(mockOrchestrator.loadMarkdown).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("bare ArrowDown triggers startScroll when not in pre-render state", () => {
    mockOrchestrator.isPreRenderState.mockReturnValue(false);
    createController();
    mockScrollEngine.startScroll.mockClear();

    dispatchKey("ArrowDown");

    expect(mockScrollEngine.startScroll).toHaveBeenCalledWith(+1);
  });

  it("Ctrl+ArrowDown does NOT trigger startScroll (INV-14)", () => {
    mockOrchestrator.isPreRenderState.mockReturnValue(false);
    createController();
    mockScrollEngine.startScroll.mockClear();

    dispatchKey("ArrowDown", { ctrlKey: true });

    expect(mockScrollEngine.startScroll).not.toHaveBeenCalled();
  });
});
