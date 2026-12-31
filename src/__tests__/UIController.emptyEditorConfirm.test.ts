import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return {
    ...actual,
    applyTheme: vi.fn(),
    showToast: vi.fn(),
    waitForDOMStability: vi.fn().mockResolvedValue(true),
  };
});
vi.mock("../js/earlyInput.ts", async () => ({
  ...(await vi.importActual("../js/earlyInput.ts")),
  FILE_SYSTEM_HANDLE_SUPPORTED: true,
}));
vi.mock("../js/classes/ModalController.ts", () => ({
  default: { setupModal: vi.fn(), show: vi.fn(), hide: vi.fn() },
}));

import { showToast } from "../js/utils.ts";
import { CONFIG } from "../js/config.ts";
import { setupApp, dropEvent, settle, BASE_TITLE } from "./helpers/appStack.ts";
import { tap, keydown } from "./helpers/editDom.ts";
import { fakeFileAccess, fakeFileHandle, deferred } from "./helpers/fakeFs.ts";
import type { TestApp } from "./helpers/appStack.ts";
import type { FakeFileAccess } from "./helpers/fakeFs.ts";
import type { MockInstance } from "vitest";
import type { MarkdownBlock } from "../js/classes/MarkdownBlockModel.ts";

// Spec: INV-56.

const M = CONFIG.messages.edit;
const DOC = "# Title\n\nHello world.\n\nSecond para.\n";
const isPara = (start: string) => (b: MarkdownBlock) => b.type === "paragraph" && b.raw.startsWith(start);

let app: TestApp;
let access: FakeFileAccess;
let confirmSpy: MockInstance<typeof window.confirm>;

beforeEach(() => {
  confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.mocked(showToast).mockClear();
});

afterEach(() => {
  app?.teardown();
  app = null as unknown as TestApp;
  vi.restoreAllMocks();
});

async function withDocument(md = DOC) {
  access = fakeFileAccess();
  app = await setupApp({ fileAccess: access });
  const handle = fakeFileHandle({ name: "doc.md", content: [md], calls: access.calls });
  document.dispatchEvent(dropEvent(new File([md], "doc.md", { lastModified: 1000 }), handle));
  await settle();
  access.calls.length = 0;
}

function typeInEditor(text: string) {
  app.elements.editor.value = text;
  app.elements.editor.dispatchEvent(new Event("input", { bubbles: true }));
}

function showPalette() {
  if (!app.ui.palette.isShown()) keydown(document.body, "e");
}

/**
 * Summary: The function shall return what Cancel must leave as it was.
 * Why: Cancel puts #editor and its mark back, so they are left out here.
 */
function snapshot() {
  return {
    body: app.drawing.body.getBody(),
    canUndo: app.drawing.body.canUndo(),
    saveState: app.ui.documents.currentSaveOperationState,
    session: app.ui.documents.session,
  };
}

const confirmCalls = () => confirmSpy.mock.calls.filter(([message]) => message === M.emptyEditorConfirm);

// Why: Each path takes the (empty) #editor into the document.
const PATHS: [name: string, run: () => unknown][] = [
  ["l (Light) in the markdown view", async () => {
    keydown(document.body, "l");
  }],
  ["[Dark] in the markdown view", async () => {
    await app.ui.renderWithTheme("dark");
  }],
  ["a block tap with unrendered #editor changes (INV-45)", async () => {
    showPalette();
    tap(app.block(isPara("Hello")).el.firstElementChild as HTMLElement);
  }],
  ["palette Undo with unrendered #editor changes (T31)", async () => {
    showPalette();
    app.ui.paletteCommands.runCommand("undo");
  }],
  ["palette Insert table with unrendered #editor changes (T31)", async () => {
    showPalette();
    app.ui.paletteCommands.runCommand("insertTable");
  }],
  ["Save (applyEditorText)", async () => {
    await app.ui.requestSave();
  }],
  ["Save as (applyEditorText)", async () => {
    await app.ui.requestSaveAs();
  }],
];

describe("AT-UI-71 INV-56 an empty #editor taken into a non-empty document asks first", () => {
  it("should hold the message as ASCII English in messages.edit", () => {
    expect(M.emptyEditorConfirm).toMatch(/^[\x20-\x7e\n]+$/); // Why: OK and Cancel stand on their own lines (A08).
  });

  describe.each(PATHS)("%s", (_name, run) => {
    it.each([[""], [" \n\t\n"]])("should give #editor the document back, drop the mark and change nothing else at Cancel (#editor %j)", async (blank) => {
      await withDocument();
      typeInEditor(blank);
      expect(document.title).toBe(CONFIG.edit.titleUnsavedPrefix + BASE_TITLE);
      const before = snapshot();
      confirmSpy.mockReturnValue(false);
      await run();
      await settle();
      expect(confirmCalls()).toHaveLength(1);
      expect(app.elements.editor.value).toBe(DOC);
      expect(app.ui.topEditor.isChangedSinceRender()).toBe(false);
      expect(app.ui.checkUnsavedText.isUnsaved()).toBe(false);
      expect(document.title).toBe(BASE_TITLE);
      expect(snapshot()).toEqual(before);
      expect(app.blockEditor()).toBeNull();
      expect(showToast).not.toHaveBeenCalledWith(M.editorRenderedFirst, expect.anything());
      expect(access.calls).toEqual([]);
    });

    it("should go on without asking again at the same operation after Cancel (the way out)", async () => {
      await withDocument();
      typeInEditor("");
      confirmSpy.mockReturnValue(false);
      await run();
      await settle();
      await run();
      await settle();
      expect(confirmCalls()).toHaveLength(1);
      expect(app.drawing.body.getBody()).not.toBe("");
    });

    it("should go on as before at OK, and make the document the empty #editor", async () => {
      await withDocument();
      typeInEditor("");
      confirmSpy.mockReturnValue(true);
      await run();
      await settle();
      expect(confirmCalls()).toHaveLength(1);
      expect(app.drawing.body.getBody()).toBe("");
      expect(app.ui.topEditor.isChangedSinceRender()).toBe(false);
    });
  });

  it("should start the permission request right after the confirm, before the use case, at OK on Save (INV-33)", async () => {
    await withDocument();
    typeInEditor("");
    const order = [];
    confirmSpy.mockImplementation(() => {
      order.push("confirm");
      return true;
    });
    const started = app.ui.requestSave();
    order.push(...access.calls.slice(0, 1));
    await started;
    await settle();
    expect(order).toEqual(["confirm", "startPermissionRequest"]);
  });

  it("should not ask for an empty #editor with an empty document", async () => {
    await withDocument("");
    typeInEditor(" \n");
    keydown(document.body, "l");
    await settle();
    await app.ui.requestSave();
    await settle();
    expect(confirmCalls()).toHaveLength(0);
  });

  it("should not ask for a #editor with text, even when the text is very short", async () => {
    await withDocument();
    typeInEditor("x");
    keydown(document.body, "l");
    await settle();
    expect(confirmCalls()).toHaveLength(0);
    expect(app.drawing.body.getBody()).toBe("x");
  });

  it("should not ask at Save with no unrendered #editor change (#editor is not taken in)", async () => {
    await withDocument();
    await app.ui.requestSave();
    await settle();
    expect(confirmCalls()).toHaveLength(0);
  });

  it("should ignore a second Save press while writing, without asking", async () => {
    await withDocument();
    const permission = deferred<"granted">();
    access.startPermissionRequest = () => permission.promise;
    const saving = app.ui.requestSave(); // Why: No change of #editor is unrendered yet, so no question comes.
    expect(app.ui.documents.currentSaveOperationState).toBe("writingFile");
    typeInEditor("");
    await app.ui.requestSave();
    expect(confirmCalls()).toHaveLength(0);
    expect(app.drawing.body.getBody()).toBe(DOC);
    permission.resolve("granted");
    await saving;
  });

  it("should set the mark again at Cancel, so that a committed but unsaved change keeps the '* '", async () => {
    await withDocument();
    showPalette();
    tap(app.block(isPara("Hello")).el.firstElementChild as HTMLElement);
    const ta = app.blockEditor();
    ta.value = "Changed.";
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    tap(app.block((b) => b.type === "heading").el.firstElementChild as HTMLElement);
    keydown(document.body, "Escape");
    await settle();
    const body = app.drawing.body.getBody();
    expect(body).toContain("Changed.");
    typeInEditor("");
    confirmSpy.mockReturnValue(false);
    await app.ui.renderWithTheme("light");
    await settle();
    expect(confirmCalls()).toHaveLength(1);
    expect(app.elements.editor.value).toBe(body);
    expect(app.ui.topEditor.isChangedSinceRender()).toBe(false);
    expect(document.title).toBe(CONFIG.edit.titleUnsavedPrefix + BASE_TITLE);
  });

  it("should restore by a value assignment, with no input event and with Undo / Redo from elsewhere still blocked (5.7 (6))", async () => {
    await withDocument();
    typeInEditor("");
    const inputs = vi.fn();
    app.elements.editor.addEventListener("input", inputs);
    confirmSpy.mockReturnValue(false);
    keydown(document.body, "l");
    await settle();
    expect(inputs).not.toHaveBeenCalled();
    app.elements.editor.focus();
    const own = new InputEvent("beforeinput", { inputType: "historyUndo", bubbles: true, cancelable: true });
    app.elements.editor.dispatchEvent(own);
    expect(own.defaultPrevented).toBe(true); // Why: The restore was a system write, so an Undo in #editor would double the text.
    app.elements.editor.blur();
    (document.activeElement as HTMLElement)?.blur();
    for (const inputType of ["historyUndo", "historyRedo"]) {
      const fromElsewhere = new InputEvent("beforeinput", { inputType, bubbles: true, cancelable: true });
      app.elements.editor.dispatchEvent(fromElsewhere);
      expect(fromElsewhere.defaultPrevented, inputType).toBe(true);
    }
    expect(app.elements.editor.value).toBe(DOC);
  });
});
