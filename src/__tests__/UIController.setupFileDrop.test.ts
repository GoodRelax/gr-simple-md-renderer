import { describe, it, expect, vi, beforeEach, afterEach, onTestFinished } from "vitest";
import { inTurn } from "./helpers/inTurn.ts";
import { fakeEditServices, withEditMethods } from "./helpers/uiMocks.ts";
import type { UIElements } from "../js/classes/UIController.ts";
import type { Mock, MockInstance } from "vitest";
import { drawingSideOf } from "./helpers/uiMocks.ts";
import type ApplicationState from "../js/classes/ApplicationState.ts";
import type SmoothScrollEngine from "../js/classes/SmoothScrollEngine.ts";
import type { CodeViewShown } from "../js/renderingPorts.ts";

/** Why: jsdom keeps the document-level listeners of every UIController from test to test, so each test makes one controller, and clears the spies right before it dispatches to leave out the calls of earlier listeners. */
describe("UIController.setupFileDrop", () => {
  let UIController: typeof import("../js/classes/UIController.ts").default;
  let createCodeEditAgain: typeof import("../js/codeEditWiring.ts").createCodeEdit;
  let mockDrawing: {
    isCodeViewActive: Mock;
    isInitialState: Mock;
    reRender: Mock;
    reloadCodeView: Mock;
    renderAll: Mock;
    loadMarkdown: Mock;
    renderCodeView: Mock;
    readMarkdownFile: Mock;
    clear: Mock;
  };
  let mockState: { currentThemeState: string; markdownText: string; setTheme: Mock; setMarkdownText: Mock };
  let mockElements: UIElements;
  let mockScrollEngine: { startScroll: Mock; stopScroll: Mock; destroy: Mock };
  let alertSpy: MockInstance<typeof window.alert>;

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
    createCodeEditAgain = (await import("../js/codeEditWiring.ts")).createCodeEdit;

    const mockMetadata = {
      fileName: "test.py",
      fileSize: 1024,
      lineCount: 42,
      language: "python",
      lastModified: Date.now(),
      updatedAtStr: "2024-01-01 12:00:00",
    };

    mockDrawing = {
      isCodeViewActive: vi.fn().mockReturnValue(false),
      isInitialState: vi.fn().mockReturnValue(true),
      reRender: vi.fn().mockResolvedValue(undefined),
      reloadCodeView: vi.fn(async (_handle, _readText, _canReplace, onShown: CodeViewShown) => onShown(mockMetadata)),
      renderAll: vi.fn().mockResolvedValue(undefined),
      loadMarkdown: vi.fn().mockResolvedValue(undefined),
      renderCodeView: vi.fn(async (_file, _text, onShown: CodeViewShown) => onShown(mockMetadata)),
      readMarkdownFile: vi.fn().mockResolvedValue(null),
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

    alertSpy = vi.spyOn(globalThis, "alert").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function createMockModal() {
    const modal = document.createElement("div");
    modal.innerHTML = '<button class="close-btn"></button><button class="prompt-close"></button>';
    return modal;
  }

  function createController() {
    const services = fakeEditServices({ createCodeEditAgain });
    return inTurn(new UIController(drawingSideOf(withEditMethods(mockDrawing)), mockState as unknown as ApplicationState, mockElements, mockScrollEngine as unknown as SmoothScrollEngine, services), services.turn);
  }

  function createDropEvent(fileName: string, fileSize = 100) {
    const file = new File(["x".repeat(fileSize)], fileName, { type: "text/plain" });

    const event = new Event("drop", { bubbles: true, cancelable: true });
    event.preventDefault = vi.fn();

    Object.defineProperty(event, "dataTransfer", {
      value: {
        files: [file],
        items: [
          {
            getAsFileSystemHandle: undefined,
          },
        ],
      },
    });

    return { event, file };
  }

  it("AT-UI-74a (INV-17, INV-18 (3)) should route .md files to loadMarkdown", async () => {
    createController();

    const file = new File(["# Hello"], "test.md", { type: "text/markdown" });
    const event = new Event("drop", { bubbles: true, cancelable: true });
    event.preventDefault = vi.fn();
    Object.defineProperty(event, "dataTransfer", {
      value: {
        files: [file],
        items: [{}],
      },
    });

    document.dispatchEvent(event);

    await vi.waitFor(() => {
      expect(mockDrawing.loadMarkdown).toHaveBeenCalled();
    });
  });

  it("AT-UI-74b (INV-17) should take the markdown wrapper off the content of a dropped .md file", async () => {
    createController();

    const mdContent = "```markdown\n# Hello\n```";
    const file = new File([mdContent], "test.md", { type: "text/markdown" });
    const event = new Event("drop", { bubbles: true, cancelable: true });
    event.preventDefault = vi.fn();
    Object.defineProperty(event, "dataTransfer", {
      value: { files: [file], items: [{}] },
    });

    mockDrawing.loadMarkdown.mockClear();

    document.dispatchEvent(event);

    await vi.waitFor(() => {
      expect(mockDrawing.loadMarkdown).toHaveBeenCalled();
    });
    // Why: splitMarkdownWrapper strips the Markdown fence.
    const calledWith = mockDrawing.loadMarkdown.mock.calls.find(
      (call) => call[0] === "# Hello",
    );
    expect(calledWith).toBeDefined();
  });

  it("AT-UI-74c (INV-18 (3)) should route .py files to renderCodeView", async () => {
    createController();

    const { event } = createDropEvent("script.py");

    alertSpy.mockClear();
    mockDrawing.renderCodeView.mockClear();

    document.dispatchEvent(event);

    await vi.waitFor(() => {
      expect(mockDrawing.renderCodeView).toHaveBeenCalled();
    });
  });

  it("AT-UI-74d (INV-18) should reject a file of no listed type (.png) with the notAllowed alert (D29: no black list)", async () => {
    createController();

    const file = new File(["fakecontent"], "image.png", { type: "image/png" });
    const event = new Event("drop", { bubbles: true, cancelable: true });
    event.preventDefault = vi.fn();
    Object.defineProperty(event, "dataTransfer", {
      value: { files: [file], items: [{}] },
    });

    alertSpy.mockClear();
    mockDrawing.renderCodeView.mockClear();

    document.dispatchEvent(event);

    await vi.waitFor(() => {
      expect(alertSpy).toHaveBeenCalledWith(
        expect.stringContaining("only known text file types"),
      );
    });
    expect(mockDrawing.renderCodeView).not.toHaveBeenCalled();
  });

  it("AT-UI-74e (INV-18) should reject an unknown text extension (.xyz) too, with no look at its bytes (owner ruling AQ1)", async () => {
    createController();

    // Why: The content is ASCII only, so its bytes would pass a look at them.
    const { event, file } = createDropEvent("data.xyz");
    const reads = [vi.spyOn(file, "arrayBuffer"), vi.spyOn(file, "text"), vi.spyOn(file, "slice")];

    alertSpy.mockClear();
    mockDrawing.renderCodeView.mockClear();

    document.dispatchEvent(event);

    await vi.waitFor(() => {
      expect(alertSpy).toHaveBeenCalledWith(
        expect.stringContaining("only known text file types"),
      );
    });
    expect(mockDrawing.renderCodeView).not.toHaveBeenCalled();
    for (const read of reads) expect(read).not.toHaveBeenCalled();
  });

  it("AT-UI-74f (INV-18) should reject a listed type (.txt) whose text holds U+0000 as binary (owner ruling AQ11)", async () => {
    createController();

    // Why: One of these bytes is NUL.
    const content = new Uint8Array([0x48, 0x65, 0x6c, 0x00, 0x6f]);
    const file = new File([content], "data.txt", { type: "application/octet-stream" });
    const event = new Event("drop", { bubbles: true, cancelable: true });
    event.preventDefault = vi.fn();
    Object.defineProperty(event, "dataTransfer", {
      value: { files: [file], items: [{}] },
    });

    alertSpy.mockClear();
    mockDrawing.renderCodeView.mockClear();

    document.dispatchEvent(event);

    await vi.waitFor(() => {
      expect(alertSpy).toHaveBeenCalledWith(
        expect.stringContaining("only open text files"),
      );
    });
    expect(mockDrawing.renderCodeView).not.toHaveBeenCalled();
  });

  it("AT-UI-74g (INV-11) should reject files over 5 MB with an alert", async () => {
    createController();

    const bigSize = 6 * 1024 * 1024;
    const file = new File(["x"], "big.py", { type: "text/plain" });
    Object.defineProperty(file, "size", { value: bigSize });

    const event = new Event("drop", { bubbles: true, cancelable: true });
    event.preventDefault = vi.fn();
    Object.defineProperty(event, "dataTransfer", {
      value: {
        files: [file],
        items: [{}],
      },
    });

    alertSpy.mockClear();
    mockDrawing.renderCodeView.mockClear();

    document.dispatchEvent(event);

    await vi.waitFor(() => {
      expect(alertSpy).toHaveBeenCalledWith(
        expect.stringContaining("too big"),
      );
    });
    expect(mockDrawing.renderCodeView).not.toHaveBeenCalled();
  });

  it("AT-UI-74h (INV-18) should accept Dockerfile (a file without an extension, matched by its name) with no alert", async () => {
    createController();

    const { event } = createDropEvent("Dockerfile");

    alertSpy.mockClear();
    mockDrawing.renderCodeView.mockClear();

    document.dispatchEvent(event);

    await vi.waitFor(() => {
      expect(mockDrawing.renderCodeView).toHaveBeenCalled();
    });

    expect(alertSpy.mock.calls).toEqual([]); // Why: Each refusal has an alert of its own (CONFIG.fileDrop.messages), so an accepted file shows none of them.
  });

  describe("AT-UI-63 a file that cannot be read is told, not left as an unhandled rejection (release test N4)", () => {
    it("should show the read error and go back to the initial state for a code view file whose reading fails", async () => {
      const controller = createController();
      const { event } = createDropEvent("script.py");
      mockDrawing.renderCodeView.mockRejectedValue(new DOMException("could not be read", "NotReadableError"));
      const setView = vi.spyOn(controller.chrome, "setViewMode");
      alertSpy.mockClear();
      document.dispatchEvent(event);
      await vi.waitFor(() => expect(alertSpy).toHaveBeenCalledWith("Reading the file failed."));
      expect(mockDrawing.clear).toHaveBeenCalled();
      expect(setView).toHaveBeenLastCalledWith("unrendered");
      expect(setView).not.toHaveBeenCalledWith("code", expect.anything());
    });

    it("should go on without a handle for a drop whose file handle cannot be had", async () => {
      // Why: jsdom gives no handles at a drop, so the page is told that its browser does.
      vi.resetModules();
      vi.doMock("../js/earlyInput.ts", async () => ({ ...(await vi.importActual("../js/earlyInput.ts")), FILE_SYSTEM_HANDLE_SUPPORTED: true }));
      onTestFinished(() => vi.doUnmock("../js/earlyInput.ts"));
      UIController = (await import("../js/classes/UIController.ts")).default;
      const controller = createController();
      const file = new File(["print(1)"], "script.py", { type: "text/plain" });
      const event = new Event("drop", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "dataTransfer", {
        value: { files: [file], items: [{ getAsFileSystemHandle: () => Promise.reject(new DOMException("no", "NotAllowedError")) }] },
      });
      mockDrawing.renderCodeView.mockClear();
      alertSpy.mockClear();
      document.dispatchEvent(event);
      await vi.waitFor(() => expect(mockDrawing.renderCodeView).toHaveBeenCalled());
      expect(controller.codeEdit.currentCodeDocument.fileHandle).toBe(null);
    });

    it("should leave no unhandled rejection while the file is read, for a .md drop whose handle is refused at once (review L1)", async () => {
      vi.resetModules();
      vi.doMock("../js/earlyInput.ts", async () => ({ ...(await vi.importActual("../js/earlyInput.ts")), FILE_SYSTEM_HANDLE_SUPPORTED: true }));
      onTestFinished(() => vi.doUnmock("../js/earlyInput.ts"));
      UIController = (await import("../js/classes/UIController.ts")).default;
      createController();
      const unhandled: unknown[] = [];
      const onUnhandled = (reason: unknown) => unhandled.push(reason);
      process.on("unhandledRejection", onUnhandled);
      onTestFinished(() => void process.off("unhandledRejection", onUnhandled));
      // Why: A browser's reads end in later tasks, while jsdom's end in microtasks.
      const later = (value: ArrayBuffer) => new Promise((resolve) => setTimeout(() => resolve(value), 5));
      const file = { name: "doc.md", size: 7, lastModified: 1000, arrayBuffer: () => later(new TextEncoder().encode("# Hello").buffer) };
      const event = new Event("drop", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "dataTransfer", {
        value: { files: [file], items: [{ getAsFileSystemHandle: () => Promise.reject(new DOMException("no", "NotAllowedError")) }] },
      });
      mockDrawing.loadMarkdown.mockClear();
      document.dispatchEvent(event);
      await vi.waitFor(() => expect(mockDrawing.loadMarkdown).toHaveBeenCalled());
      await new Promise((r) => setTimeout(r, 20));
      expect(unhandled).toEqual([]);
    });

    it("should show the reload toast for a reload of the code view whose reading fails", async () => {
      const { showToast } = await import("../js/utils.ts");
      const controller = createController();
      mockDrawing.isInitialState.mockReturnValue(false);
      mockDrawing.isCodeViewActive.mockReturnValue(true);
      mockDrawing.reloadCodeView.mockRejectedValue(new DOMException("gone", "NotFoundError"));
      vi.mocked(showToast).mockClear();
      await expect(controller.reloadDocument()).resolves.toBeUndefined();
      expect(showToast).toHaveBeenCalledWith("Reload failed.", expect.any(Number));
    });
  });
});
