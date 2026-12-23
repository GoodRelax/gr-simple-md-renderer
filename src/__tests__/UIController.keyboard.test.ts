import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fakeEditServices, withEditMethods, trackGlobalListeners } from "./helpers/uiMocks.ts";
import type { Mock } from "vitest";
import type RendererOrchestrator from "../js/classes/RendererOrchestrator.ts";
import type ApplicationState from "../js/classes/ApplicationState.ts";
import type { UIElements } from "../js/classes/UIController.ts";
import type SmoothScrollEngine from "../js/classes/SmoothScrollEngine.ts";

describe("AT-KEY-09 UIController.setupKeyboard (modifier guard, INV-14)", () => {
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
  let disposeListeners = () => {};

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
    // Why: A document keydown listener left from an earlier test would take the key first (INV-14 (1): defaultPrevented), so each test has one controller.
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
      () => new UIController(withEditMethods(mockOrchestrator) as unknown as RendererOrchestrator, mockState as unknown as ApplicationState, mockElements as unknown as UIElements, mockScrollEngine as unknown as SmoothScrollEngine, fakeEditServices()),
    );
    disposeListeners = dispose;
    return result;
  }

  function dispatchKey(key: string, modifiers = {}) {
    const event = new KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
      ...modifiers,
    });
    document.dispatchEvent(event);
  }

  it("INV-13 should run doClear at a bare 'c' key", () => {
    const ctrl = createController();
    const clearSpy = vi.spyOn(ctrl, "doClear");
    clearSpy.mockClear();

    dispatchKey("c");

    expect(clearSpy).toHaveBeenCalled();
  });

  it("INV-14 should not run doClear at Ctrl+C", () => {
    const ctrl = createController();
    const clearSpy = vi.spyOn(ctrl, "doClear");
    clearSpy.mockClear();

    dispatchKey("c", { ctrlKey: true });

    expect(clearSpy).not.toHaveBeenCalled();
  });

  it("INV-14 should not run doClear at Meta+C", () => {
    const ctrl = createController();
    const clearSpy = vi.spyOn(ctrl, "doClear");
    clearSpy.mockClear();

    dispatchKey("c", { metaKey: true });

    expect(clearSpy).not.toHaveBeenCalled();
  });

  it("INV-14 should not run doClear at Alt+C", () => {
    const ctrl = createController();
    const clearSpy = vi.spyOn(ctrl, "doClear");
    clearSpy.mockClear();

    dispatchKey("c", { altKey: true });

    expect(clearSpy).not.toHaveBeenCalled();
  });

  it("INV-14 should not run handleRender at Ctrl+L", () => {
    const ctrl = createController();
    const renderSpy = vi.spyOn(ctrl, "handleRender");
    renderSpy.mockClear();

    dispatchKey("l", { ctrlKey: true });

    expect(renderSpy).not.toHaveBeenCalled();
  });

  it("INV-14 should not run handleRender at Ctrl+D", () => {
    const ctrl = createController();
    const renderSpy = vi.spyOn(ctrl, "handleRender");
    renderSpy.mockClear();

    dispatchKey("d", { ctrlKey: true });

    expect(renderSpy).not.toHaveBeenCalled();
  });

  it("should run handleReload at a bare 'r' key", () => {
    const ctrl = createController();
    const reloadSpy = vi.spyOn(ctrl, "handleReload");
    reloadSpy.mockClear();

    dispatchKey("r");

    expect(reloadSpy).toHaveBeenCalled();
  });

  it("INV-14 should not run handleReload at Ctrl+R", () => {
    const ctrl = createController();
    const reloadSpy = vi.spyOn(ctrl, "handleReload");
    reloadSpy.mockClear();

    dispatchKey("r", { ctrlKey: true });

    expect(reloadSpy).not.toHaveBeenCalled();
  });

  // Spec: INV-14, 5.11.
  it("should do nothing at a bare 'o': no dialog or modal opens, no request is sent, the key is not taken", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const ctrl = createController();
    const ModalController = (await import("../js/classes/ModalController.ts")).default;
    vi.mocked(ModalController.show).mockClear();
    const calls = (["doClear", "handleRender", "handleReload", "toggleEditMode"] as const).filter((name) => typeof ctrl[name as "doClear"] === "function").map((name) => vi.spyOn(ctrl, name as "doClear"));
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

  it("should call startScroll at a bare ArrowDown when not in the pre-render state", () => {
    mockOrchestrator.isPreRenderState.mockReturnValue(false);
    createController();
    mockScrollEngine.startScroll.mockClear();

    dispatchKey("ArrowDown");

    expect(mockScrollEngine.startScroll).toHaveBeenCalledWith(+1);
  });

  it("INV-14 should not call startScroll at Ctrl+ArrowDown", () => {
    mockOrchestrator.isPreRenderState.mockReturnValue(false);
    createController();
    mockScrollEngine.startScroll.mockClear();

    dispatchKey("ArrowDown", { ctrlKey: true });

    expect(mockScrollEngine.startScroll).not.toHaveBeenCalled();
  });
});
