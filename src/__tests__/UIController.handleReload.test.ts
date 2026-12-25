import { describe, it, expect, vi, beforeEach } from "vitest";
import { inTurn } from "./helpers/inTurn.ts";
import { openCode } from "./helpers/codeDocuments.ts";
import CodeDocument from "../js/classes/CodeDocument.ts";
import { fakeEditServices, withEditMethods } from "./helpers/uiMocks.ts";
import { deferred, loadedMarkdown } from "./helpers/fakeFs.ts";
import { CONFIG } from "../js/config.ts";
import type { UIElements } from "../js/classes/UIController.ts";
import type UIController from "../js/classes/UIController.ts";
import type { Mock } from "vitest";
import type RendererOrchestrator from "../js/classes/RendererOrchestrator.ts";
import type ApplicationState from "../js/classes/ApplicationState.ts";
import type SmoothScrollEngine from "../js/classes/SmoothScrollEngine.ts";

describe("AT-RLD-01 UIController.reloadDocument (FS-04, FS-20)", () => {
  let UIController: typeof import("../js/classes/UIController.ts").default;
  let mockOrchestrator: {
    isCodeViewActive: Mock;
    isPreRenderState: Mock;
    reRender: Mock;
    reloadCodeView: Mock;
    renderAll: Mock;
    loadMarkdown: Mock;
    renderCodeView: Mock;
    clear: Mock;
  };
  let mockState: { currentThemeState: string; markdownText: string; setTheme: Mock; setMarkdownText: Mock };
  let mockElements: UIElements;
  let mockScrollEngine: { startScroll: Mock; stopScroll: Mock; destroy: Mock };
  let services: ReturnType<typeof fakeEditServices>;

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
    services = fakeEditServices();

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
      renderAll: vi.fn().mockResolvedValue(undefined),
      loadMarkdown: vi.fn().mockResolvedValue(undefined),
      renderCodeView: vi.fn().mockResolvedValue(mockMetadata),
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
    modal.innerHTML =
      '<button class="close-btn"></button><button class="prompt-close"></button>';
    return modal;
  }

  function createController() {
    return inTurn(new UIController(withEditMethods(mockOrchestrator) as unknown as RendererOrchestrator, mockState as unknown as ApplicationState, mockElements, mockScrollEngine as unknown as SmoothScrollEngine, services), services.turn);
  }

  it("should do nothing when in the pre-render state", async () => {
    mockOrchestrator.isPreRenderState.mockReturnValue(true);
    const ctrl = createController();

    await ctrl.reloadDocument();

    expect(mockOrchestrator.reloadCodeView).not.toHaveBeenCalled();
    expect(services.fileAccess.readFile).not.toHaveBeenCalled();
  });

  it("should reload the code view when it is active, and show the name and the line count that come back", async () => {
    mockOrchestrator.isCodeViewActive.mockReturnValue(true);
    const ctrl = createController();

    await ctrl.reloadDocument();

    // Why: readText decodes with the open checks of a drop (INV-18 on Reload).
    expect(mockOrchestrator.reloadCodeView).toHaveBeenCalledWith(null, expect.any(Function), expect.any(Function));
    expect(mockElements.fileInfo.textContent).toContain("test.py  |  42 lines");
  });

  it("AT-RLD-02 (INV-21 (14-i)) should ask nothing, take no text and tell the user when another code file came while the file was read, although the view is a code view still", async () => {
    mockOrchestrator.isCodeViewActive.mockReturnValue(true);
    const { showToast } = await import("../js/utils.ts");
    let isSameView = true;
    let taken: unknown = "not read";
    Object.assign(mockOrchestrator, { createCodeViewCheck: () => () => isSameView });
    mockOrchestrator.reloadCodeView.mockImplementation(async (_handle: unknown, readText: (file: File) => Promise<string | null>) => {
      const reading = readText(new File(["x = 1\n"], "test.py"));
      isSameView = false;
      taken = await reading;
      return null;
    });
    const ask = vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.mocked(showToast).mockClear();
    const ctrl = createController();
    services.turn.run(() => openCode(ctrl.codeEdit, CodeDocument.fromDecoded({ fileName: "test.py", lastModified: 1, text: "x = 0\n", encoding: "utf-8", hasBom: false, lineEndingMode: "\n" }), null));
    await ctrl.reloadDocument();
    expect([taken, ask.mock.calls, vi.mocked(showToast).mock.calls.map(([message]) => message)]).toEqual([null, [], [CONFIG.messages.edit.reloadCanceled]]);
  });

  /** Why: A markdown document was dropped from doc.md, which gives its session and save target. */
  function withSaveTarget(ctrl: UIController, handle: { name: string }) {
    ctrl.documents.takeDocument(ctrl.documents.documentOfFile(loadedMarkdown("", { lastModified: 0 }), "doc.md", handle as unknown as FileSystemFileHandle));
  }

  it("should read through LocalFileAccess.readFile in the markdown view, and then load the file body (wrapper split)", async () => {
    mockOrchestrator.isCodeViewActive.mockReturnValue(false);
    mockOrchestrator.isPreRenderState.mockReturnValue(false);
    mockState.currentThemeState = "light";
    const handle = { name: "doc.md" };
    services.fileAccess.readFile.mockResolvedValue({
      bytes: new TextEncoder().encode("```markdown\n# Hello\n```"),
      lastModified: 5,
    });
    const ctrl = createController();
    withSaveTarget(ctrl, handle);

    await ctrl.reloadDocument();

    // Why: The open checks by name and size run before the read (INV-18 on Reload).
    expect(services.fileAccess.readFile).toHaveBeenCalledWith(handle, expect.any(Function));
    expect(mockOrchestrator.loadMarkdown).toHaveBeenCalledWith("# Hello", "light", { isReload: true });
    expect(mockElements.editor.value).toBe("# Hello");
  });

  it("should show a toast and read or load nothing in the markdown view without a save target (INV-55, Q7)", async () => {
    const { showToast } = await import("../js/utils.ts");
    mockOrchestrator.isCodeViewActive.mockReturnValue(false);
    mockOrchestrator.isPreRenderState.mockReturnValue(false);
    const ctrl = createController();
    const setViewModeSpy = vi.spyOn(ctrl.chrome, "setViewMode");

    await ctrl.reloadDocument();

    expect(showToast).toHaveBeenCalled();
    expect(services.fileAccess.readFile).not.toHaveBeenCalled();
    expect(mockOrchestrator.loadMarkdown).not.toHaveBeenCalled();
    expect(setViewModeSpy).not.toHaveBeenCalled();
  });

  it("should show the toast synchronously, before any await, in the markdown view without a save target (as before the split)", async () => {
    const { showToast } = await import("../js/utils.ts");
    mockOrchestrator.isCodeViewActive.mockReturnValue(false);
    mockOrchestrator.isPreRenderState.mockReturnValue(false);
    const ctrl = createController();

    const reloading = ctrl.reloadDocument();

    expect(showToast).toHaveBeenCalledTimes(1);
    await reloading;
  });

  it("should tell a read failure in the first microtask after the read rejects, in the markdown view (one step, as before the split)", async () => {
    const { showToast } = await import("../js/utils.ts");
    mockOrchestrator.isCodeViewActive.mockReturnValue(false);
    mockOrchestrator.isPreRenderState.mockReturnValue(false);
    const gate = deferred();
    services.fileAccess.readFile.mockReturnValue(gate.promise);
    const ctrl = createController();
    withSaveTarget(ctrl, { name: "doc.md" });

    const reloading = ctrl.reloadDocument();
    gate.reject(new Error("NotReadableError"));
    await Promise.resolve();

    expect(showToast).toHaveBeenCalledTimes(1);
    await reloading;
  });

  it("should load nothing on a read failure in the markdown view", async () => {
    mockOrchestrator.isCodeViewActive.mockReturnValue(false);
    mockOrchestrator.isPreRenderState.mockReturnValue(false);
    services.fileAccess.readFile.mockRejectedValue(new Error("NotReadableError"));
    const ctrl = createController();
    withSaveTarget(ctrl, { name: "doc.md" });

    await ctrl.reloadDocument();

    expect(mockOrchestrator.loadMarkdown).not.toHaveBeenCalled();
  });
});
