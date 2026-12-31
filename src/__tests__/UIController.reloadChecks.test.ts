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
import { fakeFileAccess, fakeFileHandle } from "./helpers/fakeFs.ts";
import { keydown } from "./helpers/editDom.ts";
import type { TestApp } from "./helpers/appStack.ts";
import type { FakeFileAccess, FakeFileHandle } from "./helpers/fakeFs.ts";
import { reloadsBy } from "./helpers/codeViewShown.ts";
import type { Mocked } from "vitest";
import type CodeFileDialog from "../js/classes/CodeFileDialog.ts";
import type DocumentLocation from "../js/classes/DocumentLocation.ts";
import type SourceFileRenderer from "../js/classes/SourceFileRenderer.ts";

// Spec: INV-18 (1)-(5).
// Why: Reload reads the file from disk again, so it runs the checks of a drop but the one of the file's name: 5 MB and U+0000 in the decoded text, and a refusal shows the same alert as at open while the view, the document, the save target and the unsaved state stay as they were (coordinator ruling 2026-10-30).

const NUL = "\u0000";
const ZWSP = "\u200b";
const messages = CONFIG.fileDrop.messages;
const tooBig = () => "x".repeat(CONFIG.fileDrop.maxBytes + 1);
const toasts = () => vi.mocked(showToast).mock.calls.map((c: unknown[]) => c[0]);
const bodyView = () => [...document.body.classList].find((c) => c.startsWith("view-"));

let app: TestApp;
let access: FakeFileAccess;
let dialog: Mocked<Pick<CodeFileDialog, "askOpen" | "askSaveEncoding">>;

beforeEach(() => {
  vi.mocked(showToast).mockClear();
  dialog = { askOpen: vi.fn(async () => null), askSaveEncoding: vi.fn(async () => null) };
  vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.spyOn(window, "alert").mockImplementation(() => {});
});

afterEach(() => {
  app?.teardown();
  app = null as unknown as TestApp;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function start() {
  access = fakeFileAccess();
  app = await setupApp({ fileAccess: access, codeDialog: dialog, codeEditor: true });
  return app;
}

async function drop(content: string, name: string, handle: FakeFileHandle | null = null) {
  document.dispatchEvent(dropEvent(new File([content], name, { lastModified: 1000 }), handle));
  await settle();
}

/** Summary: The function shall drop a .md with a save target and then change one block (unsaved). */
async function openUnsavedMarkdown() {
  await start();
  const handle = fakeFileHandle({ name: "doc.md", content: ["# Kept\n\nText.\n"], calls: access.calls });
  await drop("# Kept\n\nText.\n", "doc.md", handle);
  keydown(document.body, "e"); // Why: The e key opens the palette, which is edit mode.
  const id = app.block((b) => b.raw.startsWith("Text")).block.id;
  await app.drawing.editing.commitBlock(id, "Changed.");
  await settle();
  app.ui.unsavedMark.askMark();
  expect(document.title).toBe(CONFIG.edit.titleUnsavedPrefix + BASE_TITLE);
  return handle;
}

function expectMarkdownKept(handle: FakeFileHandle) {
  expect(bodyView()).toBe("view-markdown");
  expect(app.drawing.body.getBody()).toBe("# Kept\n\nChanged.\n");
  expect((app.preview.querySelector("h1") as HTMLHeadingElement).textContent).toBe("Kept");
  expect((app.documents.location as DocumentLocation).fileHandle).toBe(handle);
  expect(document.title).toBe(CONFIG.edit.titleUnsavedPrefix + BASE_TITLE);
  expect(window.confirm).not.toHaveBeenCalled(); // Why: The file is refused before the unsaved question.
  expect(toasts()).not.toContain(CONFIG.messages.edit.reloadFailed);
}

describe("AT-FT-17 INV-18 (1), INV-21 Reload: a Markdown file now over 5 MB is refused on Reload", () => {
  it("should show the tooLarge alert, not read the text, and keep the document, its save target and the unsaved state", async () => {
    const handle = await openUnsavedMarkdown();
    handle.state.content = [tooBig()];
    const read = vi.spyOn(Blob.prototype, "arrayBuffer");
    await app.ui.reloadDocument();
    await settle();
    expect(window.alert).toHaveBeenCalledWith(messages.tooLarge);
    expect(read).not.toHaveBeenCalled(); // Why: The size is checked before the read.
    expectMarkdownKept(handle);
  });
});

describe("AT-FT-18 INV-18 (8), INV-21 Reload: a document whose file has a name that is not in the table is read again", () => {
  it("should read the file of the open Markdown document, whatever name it was saved under", async () => {
    const handle = await openUnsavedMarkdown();
    (handle as { name: string }).name = "memo"; // Why: The save dialog lets the user write any name.
    handle.state.content = ["# New\n"];
    await app.ui.reloadDocument();
    await settle();
    expect(window.alert).not.toHaveBeenCalled();
    expect([bodyView(), app.drawing.body.getBody()]).toEqual(["view-markdown", "# New\n"]);
  });
});

describe("AT-FT-19 INV-18 (5), INV-21 Reload: a Markdown file whose text now holds U+0000 is refused on Reload", () => {
  it("should show the binaryFile alert, change nothing, and reload a clean file afterwards", async () => {
    const handle = await openUnsavedMarkdown();
    handle.state.content = [`# New\n\nA${NUL}B\n`];
    await app.ui.reloadDocument();
    await settle();
    expect(window.alert).toHaveBeenCalledWith(messages.binaryFile);
    expectMarkdownKept(handle);
    handle.state.content = ["# New\n"];
    await app.ui.reloadDocument();
    await settle();
    expect(window.confirm).toHaveBeenCalledTimes(1);
    expect((app.preview.querySelector("h1") as HTMLHeadingElement).textContent).toBe("New");
  });
});

describe("AT-FT-20 INV-18 (1)(4)(5), INV-89 (6), INV-21 Reload: the code view's Reload runs the same checks", () => {
  /** Summary: The function shall drop a .js with a save target and change its text (unsaved), with Reload reading the handle's file. */
  async function openUnsavedCode() {
    await start();
    const handle = fakeFileHandle({ name: "a.js", content: ["let a = 1;\n"], calls: access.calls });
    await drop("let a = 1;\n", "a.js", handle);
    app.codeEdit.currentCodeDocument.updateText("let a = 2;\n");
    app.ui.unsavedMark.askMark();
    app.sourceFileRenderer.reload.mockImplementation(reloadsBy(async (_handle, _isCurrent, readText) => {
      await readText(await handle.getFile());
      return { fileName: handle.name, fileSize: 1, lineCount: 1, language: "javascript", updatedAtStr: "y" };
    }));
    const info = app.elements.fileInfo.textContent;
    return { handle, info };
  }

  it("should read the file of the open code document, whatever name it was saved under (INV-18 (8))", async () => {
    const { handle } = await openUnsavedCode();
    (handle as { name: string }).name = "memo";
    handle.state.content = ["let b = 3;\n"];
    await app.ui.reloadDocument();
    await settle();
    expect(window.alert).not.toHaveBeenCalled();
    expect([bodyView(), app.codeEdit.currentCodeDocument.currentText(), app.codeEdit.editCodeText.isUnsaved()]).toEqual(["view-code", "let b = 3;\n", false]);
  });

  function expectCodeKept(info: string) {
    expect(bodyView()).toBe("view-code");
    expect(app.codeEdit.currentCodeDocument.currentText()).toBe("let a = 2;\n");
    expect(app.codeEdit.editCodeText.isUnsaved()).toBe(true);
    expect(document.title).toBe(CONFIG.edit.titleUnsavedPrefix + BASE_TITLE);
    expect(app.elements.fileInfo.textContent).toBe(info);
    expect(toasts()).not.toContain(CONFIG.messages.edit.reloadFailed);
  }

  it.each([
    ["over 5 MB", (h: FakeFileHandle) => (h.state.content = [tooBig()]), messages.tooLarge],
    ["U+0000 in the decoded text", (h: FakeFileHandle) => (h.state.content = [`let b${NUL} = 1;\n`]), messages.binaryFile],
  ])("should show the same alert as at open and keep the code document, its text and the unsaved state for %s", async (_label, change, message) => {
    const { handle, info } = await openUnsavedCode();
    change(handle);
    await app.ui.reloadDocument();
    await settle();
    expect(window.alert).toHaveBeenCalledWith(message);
    expectCodeKept(info);
  });
});

describe("AT-FT-22 INV-21 (2) before (3)(4), INV-18 (8): the code view's Reload reads and checks before the questions; a refusal keeps edit mode", () => {
  const textarea = () => app.preview.querySelector("#codeEditBody textarea.code-edit-input") as HTMLTextAreaElement;
  function type(value: string) {
    const ta = textarea() as HTMLTextAreaElement;
    ta.value = value;
    ta.setSelectionRange(value.length, value.length);
    ta.dispatchEvent(new Event("input", { bubbles: true }));
  }

  /** Summary: The function shall drop a .js, type text in code edit mode (unsaved) and make Reload read the handle's file. */
  async function openEditingCode() {
    await start();
    const handle = fakeFileHandle({ name: "a.js", content: ["let a = 1;\n"], calls: access.calls });
    await drop("let a = 1;\n", "a.js", handle);
    keydown(document.body, "e");
    type("let a = 2;\n");
    app.ui.unsavedMark.askMark();
    expect(app.codeEdit.editCodeText.isEditing()).toBe(true);
    app.sourceFileRenderer.reload.mockImplementation(reloadsBy(async (_handle, _isCurrent, readText) => {
      const text = await readText(await handle.getFile());
      if (text === null) return null;
      return { fileName: handle.name, fileSize: 1, lineCount: 1, language: "javascript", updatedAtStr: "y" };
    }));
    return handle;
  }

  function expectStillEditing() {
    expect(app.codeEdit.editCodeText.isEditing()).toBe(true);
    expect(textarea().value).toBe("let a = 2;\n");
    expect(app.codeEdit.showCodeText.shownText()).toBe("let a = 2;\n");
    expect(app.sourceFileRenderer.showText).not.toHaveBeenCalled(); // Why: The view was not drawn again.
    expect(document.title).toBe(CONFIG.edit.titleUnsavedPrefix + BASE_TITLE);
  }

  it.each([
    ["over 5 MB", (h: FakeFileHandle) => (h.state.content = [tooBig()]), messages.tooLarge],
    ["U+0000 in the decoded text", (h: FakeFileHandle) => (h.state.content = [`let b${NUL} = 1;\n`]), messages.binaryFile],
  ])("should show the alert, ask no unsaved question and go on in edit mode with the typed text for %s while editing", async (_label, change, message) => {
    const handle = await openEditingCode();
    change(handle);
    await app.ui.reloadDocument();
    await settle();
    expect(window.alert).toHaveBeenCalledWith(message);
    expect(window.confirm).not.toHaveBeenCalled();
    expectStillEditing();
  });

  it("should read the file before the unsaved question, and on Cancel change nothing and go on in edit mode", async () => {
    const handle = await openEditingCode();
    const order: string[] = [];
    handle.calls.length = 0;
    vi.mocked(window.confirm).mockImplementation(() => {
      order.push(`confirm after ${handle.calls.join(",")}`);
      return false;
    });
    await app.ui.reloadDocument();
    await settle();
    expect(order).toEqual(["confirm after getFile"]);
    expectStillEditing();
  });

  it("should show the reloadFailed toast before any question and go on in edit mode for a file that cannot be read", async () => {
    await openEditingCode();
    app.sourceFileRenderer.reload.mockRejectedValue(new Error("NotReadableError"));
    await app.ui.reloadDocument();
    await settle();
    expect(toasts()).toContain(CONFIG.messages.edit.reloadFailed);
    expect(window.confirm).not.toHaveBeenCalled();
    expectStillEditing();
  });

  it("should end edit mode on OK after the checks passed (after the question, not before the read) and make the file read the document", async () => {
    const handle = await openEditingCode();
    handle.state.content = ["let c = 3;\n"];
    handle.calls.length = 0;
    const order: string[] = [];
    vi.mocked(window.confirm).mockImplementation(() => {
      order.push(`confirm after ${handle.calls.join(",")}, editing ${app.codeEdit.editCodeText.isEditing()}`);
      return true;
    });
    await app.ui.reloadDocument();
    await settle();
    expect(order).toEqual(["confirm after getFile, editing true"]);
    expect([app.codeEdit.editCodeText.isEditing(), app.codeEdit.currentCodeDocument.currentText(), app.codeEdit.editCodeText.isUnsaved()]).toEqual([false, "let c = 3;\n", false]);
  });

  it.each([
    ["a .md", "other.md", "# Other\n", "view-markdown"],
    ["another code file (edited)", "b.js", "let b = 1;\n", "view-code"],
  ])("AT-FT-22 INV-21 should stop the Reload, ask no question, keep the new document as it is and tell only that it stopped when %s opens while Reload reads", async (_label, name, content, view) => {
    const handle = await openEditingCode();
    handle.state.content = [`let a${ZWSP} = 3;\n`]; // Why: Without the stop the toast would tell 1 place.
    const reload = app.sourceFileRenderer.reload.getMockImplementation() as SourceFileRenderer["reload"];
    app.sourceFileRenderer.reload.mockImplementation(async (fileHandle, isCurrent, readText, onShown) =>
      reload(fileHandle, isCurrent, async (file: File) => {
        await drop(content, name); // Why: The drop asks about the unsaved code (OK).
        if (name.endsWith(".js")) keydown(document.body, "e");
        vi.mocked(window.confirm).mockClear();
        return readText(file);
      }, onShown),
    );
    await app.ui.reloadDocument();
    await settle();
    expect(window.confirm).not.toHaveBeenCalled();
    expect(bodyView()).toBe(view);
    expect(toasts()).not.toContain(CONFIG.messages.hiddenChars.found(1));
    expect(toasts()).toContain(CONFIG.messages.edit.reloadCanceled); // Spec: INV-21.
    if (name.endsWith(".js")) {
      expect(app.codeEdit.editCodeText.isEditing()).toBe(true);
      expect(app.codeEdit.currentCodeDocument.currentText()).toBe(content);
    } else {
      expect((app.preview.querySelector("h1") as HTMLHeadingElement).textContent).toBe("Other");
    }
  });
});
