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

import { CONFIG } from "../js/config.ts";
import { setupApp, dropEvent, settle } from "./helpers/appStack.ts";
import { tap, pointer, keydown } from "./helpers/editDom.ts";
import { fakeFileAccess, fakeFileHandle } from "./helpers/fakeFs.ts";
import type { TestApp } from "./helpers/appStack.ts";
import type { FakeFileAccess } from "./helpers/fakeFs.ts";
import type { MarkdownBlock } from "../js/classes/MarkdownBlockModel.ts";

// Spec: INV-47.
// Why: Writing a 1 MB body into the visible top editor costs about half a second of layout in Chrome on every commit, so above CONFIG.edit.editorSyncMaxChars the commit does not write #editor.
// Why: The body is written before the user can use #editor (focus, a drag over it), and the system reads the model instead of the stale #editor text.

const DOC = "# Title\n\nHello world.\n\nSecond para.\n";
const isPara = (start: string) => (b: MarkdownBlock) => b.type === "paragraph" && b.raw.startsWith(start);

let app: TestApp;
let access: FakeFileAccess;
let limit: number;

beforeEach(() => {
  limit = CONFIG.edit.editorSyncMaxChars;
  CONFIG.edit.editorSyncMaxChars = 20; // Why: DOC (36 chars) counts as large here.
  vi.spyOn(window, "confirm").mockReturnValue(true);
});

afterEach(() => {
  CONFIG.edit.editorSyncMaxChars = limit;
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

/** Summary: The function shall open the paragraph, change it and commit by pressing outside. */
function commit(start: string, text: string) {
  if (!app.ui.palette.isShown()) keydown(document.body, "e");
  tap(app.block(isPara(start)).el.firstElementChild as HTMLElement);
  const ta = app.blockEditor();
  ta.value = text;
  ta.dispatchEvent(new Event("input", { bubbles: true }));
  pointer(document.body, "pointerdown", { x: 0, y: 0 });
}

const COMMITTED = "# Title\n\nHello changed.\n\nSecond para.\n";

describe("AT-UI-70 INV-47 a large body is not written into #editor on every commit", () => {
  it("should be a CONFIG value of 100,000 characters by default for the limit", () => {
    expect(limit).toBe(100000);
  });

  it("should change the model on commit, keep #editor's text and mark nothing unrendered", async () => {
    await withDocument();
    const before = app.elements.editor.value;
    const write = vi.spyOn(app.elements.editor, "value", "set");
    commit("Hello", "Hello changed.");
    expect(app.orchestrator.getBody()).toBe(COMMITTED);
    expect(write).not.toHaveBeenCalled();
    expect(app.elements.editor.value).toBe(before);
    expect(app.ui.topEditor.isChangedSinceRender()).toBe(false);
    expect(document.title.startsWith(CONFIG.edit.titleUnsavedPrefix)).toBe(true);
  });

  it("should still write a body under the limit at once (as before)", async () => {
    CONFIG.edit.editorSyncMaxChars = 1000;
    await withDocument();
    commit("Hello", "Hello changed.");
    expect(app.elements.editor.value).toBe(COMMITTED);
  });

  it("should write the body first on focus into #editor, before the user can type", async () => {
    await withDocument();
    commit("Hello", "Hello changed.");
    app.elements.editor.focus();
    expect(app.elements.editor.value).toBe(COMMITTED);
    expect(app.ui.topEditor.isChangedSinceRender()).toBe(false);
  });

  it("should commit the open block and then write the body on focus while a block editor is open", async () => {
    await withDocument();
    keydown(document.body, "e");
    tap(app.block(isPara("Second")).el.firstElementChild as HTMLElement);
    const ta = app.blockEditor();
    ta.value = "Second changed.";
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    app.elements.editor.focus();
    expect(app.elements.editor.value).toBe("# Title\n\nHello world.\n\nSecond changed.\n");
  });

  it("should write the body first on a drag entering #editor", async () => {
    await withDocument();
    commit("Hello", "Hello changed.");
    app.elements.editor.dispatchEvent(new Event("dragenter", { bubbles: true }));
    expect(app.elements.editor.value).toBe(COMMITTED);
  });

  it("should refuse an input arriving while #editor is stale (no focus, no drag) and write the body", async () => {
    await withDocument();
    commit("Hello", "Hello changed.");
    const e = new InputEvent("beforeinput", { inputType: "insertFromDrop", data: "x", bubbles: true, cancelable: true });
    app.elements.editor.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    expect(app.elements.editor.value).toBe(COMMITTED);
  });

  it("should keep the committed body on [Light] (l) with a stale #editor (the model is read, not the old #editor text)", async () => {
    await withDocument();
    commit("Hello", "Hello changed.");
    keydown(document.body, "Escape");
    await app.ui.renderWithTheme("light");
    await settle();
    expect(app.orchestrator.getBody()).toBe(COMMITTED);
    expect(window.confirm).not.toHaveBeenCalled();
  });

  it("should write the committed body on Save with a stale #editor", async () => {
    await withDocument();
    commit("Hello", "Hello changed.");
    const write = vi.spyOn(access, "writeFile");
    await app.ui.requestSave();
    await settle();
    expect(write).toHaveBeenCalledTimes(1);
    expect(write.mock.calls[0][1]).toBe(COMMITTED);
  });

  it("should defer Undo and insert the same way, and write the current body on a later focus", async () => {
    await withDocument();
    // Why: After two commits and one undo the body is neither the old text of #editor nor the one before the undo.
    commit("Hello", "Hello changed.");
    commit("Second", "Second changed.");
    app.ui.paletteCommands.runCommand("undo");
    expect(app.orchestrator.getBody()).toBe(COMMITTED);
    expect(app.elements.editor.value).toBe(DOC);
    app.elements.editor.focus();
    expect(app.elements.editor.value).toBe(COMMITTED);
    app.elements.editor.blur();
    app.ui.paletteCommands.runCommand("insertMathBox");
    const inserted = app.orchestrator.getBody();
    expect(inserted.length).toBeGreaterThan(COMMITTED.length);
    expect(app.elements.editor.value).toBe(COMMITTED);
    app.elements.editor.focus();
    expect(app.elements.editor.value).toBe(inserted);
  });

  it("should read the model in the INV-56 check while #editor is stale, so that an old empty-looking #editor does not ask", async () => {
    await withDocument();
    commit("Hello", "Hello changed.");
    app.elements.editor.value = ""; // Why: A document that was empty before a large change leaves #editor empty, and no input event comes.
    await app.ui.renderWithTheme("light");
    expect(window.confirm).not.toHaveBeenCalled();
    expect(app.orchestrator.getBody()).toBe(COMMITTED);
  });

  const NEXT = "# Next\n\nA document over the limit.\n";
  it.each([
    ["a new document (drop)", () => void document.dispatchEvent(dropEvent(new File([NEXT], "next.md", { lastModified: 1000 }))), NEXT],
    ["Clear", () => app.ui.opening.clearDocument(), ""],
  ])("should write #editor on %s and end the stale state", async (_name, replace, text) => {
    await withDocument();
    commit("Hello", "Hello changed.");
    replace();
    await settle();
    expect(app.elements.editor.value).toBe(text);
    // Why: Only a stale #editor refuses an input that comes with no focus.
    const e = new InputEvent("beforeinput", { inputType: "insertText", data: "x", bubbles: true, cancelable: true });
    app.elements.editor.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(false);
  });
});
