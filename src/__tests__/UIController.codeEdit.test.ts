import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return {
    ...actual,
    applyTheme: vi.fn(),
    showToast: vi.fn(),
    showActionToast: vi.fn(),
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

import { showToast, showActionToast } from "../js/utils.ts";
import { formatDateTime } from "../js/textTransforms.ts";
import { CONFIG } from "../js/config.ts";
import { setupApp, dropEvent, settle, BASE_TITLE } from "./helpers/appStack.ts";
import { fakeFileAccess, fakeFileHandle, deferred, domError } from "./helpers/fakeFs.ts";
import type { TestApp } from "./helpers/appStack.ts";
import type { FakeFileAccess, FakeFileHandle } from "./helpers/fakeFs.ts";
import { reloadsBy } from "./helpers/codeViewShown.ts";
import type { Mocked } from "vitest";
import CodeDocument from "../js/classes/CodeDocument.ts";
import type CodeFileDialog from "../js/classes/CodeFileDialog.ts";
import type DocumentLocation from "../js/classes/DocumentLocation.ts";
import type DocumentSession from "../js/classes/DocumentSession.ts";
import { encodeText } from "../js/textWriting.ts";

// Spec: SC-27, INV-89, INV-90.

const A = "\u3042"; // Why: This is the hiragana a.
const sjis = (text: string) => encodeText(text, "shift_jis", false).bytes as Uint8Array<ArrayBuffer>;

let app: TestApp;
let access: FakeFileAccess;
let dialog: Mocked<Pick<CodeFileDialog, "askOpen" | "askSaveEncoding">>;

beforeEach(() => {
  vi.mocked(showToast).mockClear();
  vi.mocked(showActionToast).mockClear();
  dialog = { askOpen: vi.fn(async () => null), askSaveEncoding: vi.fn(async () => null) };
});

afterEach(() => {
  app?.teardown();
  app = null as unknown as TestApp;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function start(opts = {}) {
  access = fakeFileAccess(opts);
  app = await setupApp({ fileAccess: access, codeDialog: dialog });
  return app;
}

async function drop(content: BlobPart, name: string, handle: FakeFileHandle | null = null) {
  document.dispatchEvent(dropEvent(new File([content], name, { lastModified: 1000 }), handle));
  await settle();
}

const bodyView = () => [...document.body.classList].find((c) => c.startsWith("view-"));

describe("UIController and the code document (SC-27; INV-85 (5), INV-89, INV-90, INV-54)", () => {
  it("AT-UI-75 should show the open dialog for a Shift_JIS file, the decoded text in the view, and the encoding and line endings in the file info", async () => {
    await start();
    dialog.askOpen.mockResolvedValue({ encoding: "shift_jis", lineEndingMode: "\r\n" });
    await drop(sjis(`x = "${A}"\r\n`), "a.py");
    expect(dialog.askOpen).toHaveBeenCalledTimes(1);
    expect(app.sourceFileRenderer.render.mock.calls[0][2]).toBe(`x = "${A}"\n`);
    expect(bodyView()).toBe("view-code");
    expect(app.elements.fileInfo.textContent).toBe(`a.py  |  1 lines  |  0.01 KB\nUpdated: ${formatDateTime(1000)}  |  Shift_JIS  |  CRLF`);
  });

  it("AT-UI-76 should show no dialog for valid UTF-8, and say UTF-8 BOM / LF in the file info", async () => {
    await start();
    await drop(Uint8Array.from([0xef, 0xbb, 0xbf, 0x61, 0x0a]), "a.py");
    expect(dialog.askOpen).not.toHaveBeenCalled();
    expect(app.sourceFileRenderer.render.mock.calls[0][2]).toBe("a\n");
    expect(app.elements.fileInfo.textContent).toBe(`a.py  |  1 lines  |  0.01 KB\nUpdated: ${formatDateTime(1000)}  |  UTF-8 BOM  |  LF`);
  });

  it("AT-UI-77 should keep the Markdown document, and ask and draw nothing, when the open dialog is canceled", async () => {
    await start();
    await drop("# Doc\n", "doc.md");
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    await drop(sjis(`${A}\n`), "a.txt");
    expect(dialog.askOpen).toHaveBeenCalledTimes(1);
    expect(app.sourceFileRenderer.render).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
    expect(bodyView()).toBe("view-markdown");
    expect(app.documents.fileName()).toBe("doc.md");
  });

  it("AT-UI-78 should show the title mark, guard the unload, and ask first at Clear (Cancel keeps it) for an unsaved code document", async () => {
    await start();
    await drop("a\n", "a.py");
    app.codeEdit.currentCodeDocument.updateText("b\n");
    app.ui.unsavedMark.askMark();
    expect(document.title).toBe(CONFIG.edit.titleUnsavedPrefix + BASE_TITLE);
    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    app.elements.clearBtn.click();
    expect(confirm).toHaveBeenCalledWith(CONFIG.messages.edit.unsavedConfirm);
    expect([bodyView(), app.codeEdit.currentCodeDocument.currentText()]).toEqual(["view-code", "b\n"]);
    confirm.mockReturnValue(true);
    app.elements.clearBtn.click();
    expect([bodyView(), app.codeEdit.currentCodeDocument.document !== null, document.title]).toEqual(["view-unrendered", false, BASE_TITLE]);
  });

  it("AT-UI-79 should ask first at a Markdown drop over an unsaved code document, and drop the code document at OK", async () => {
    await start();
    await drop("a\n", "a.py");
    app.codeEdit.currentCodeDocument.updateText("b\n");
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await drop("# Doc\n", "doc.md");
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(bodyView()).toBe("view-code");
    confirm.mockReturnValue(true);
    await drop("# Doc\n", "doc.md");
    expect([bodyView(), app.codeEdit.currentCodeDocument.document !== null, document.title]).toEqual(["view-markdown", false, BASE_TITLE]);
  });

  it("AT-UI-80 should read in the opened encoding at Reload in the code view, read first and then ask when unsaved (INV-21 (2)-(4)), and change nothing at Cancel", async () => {
    await start();
    dialog.askOpen.mockResolvedValue({ encoding: "shift_jis", lineEndingMode: "\n" });
    const handle = fakeFileHandle({ name: "a.txt", content: [sjis(`${A}\n`)] });
    await drop(sjis(`${A}\n`), "a.txt", handle);
    app.sourceFileRenderer.reload.mockImplementation(reloadsBy(async (_handle, _isCurrent, readText) => {
      if ((await readText(new File([sjis(`${A}${A}\n`)], "a.txt", { lastModified: 3000 }))) === null) return null;
      return { fileName: "a.txt", fileSize: 5, lineCount: 2, language: "plaintext", updatedAtStr: "y" };
    }));
    app.codeEdit.currentCodeDocument.updateText("typed\n");
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await app.ui.reloadDocument();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect([app.codeEdit.currentCodeDocument.currentText(), app.codeEdit.editCodeText.isUnsaved()]).toEqual(["typed\n", true]); // Why: The answer was Cancel, so nothing may change.
    confirm.mockReturnValue(true);
    await app.ui.reloadDocument();
    expect([app.codeEdit.currentCodeDocument.currentText(), app.codeEdit.editCodeText.isUnsaved(), dialog.askOpen.mock.calls.length]).toEqual([`${A}${A}\n`, false, 1]);
    expect(app.elements.fileInfo.textContent).toBe(`a.txt  |  2 lines  |  0.00 KB\nUpdated: ${formatDateTime(3000)}  |  Shift_JIS  |  LF`);
  });

  it("AT-UI-139 (INV-89 (6)) should change nothing at Reload when the user closes the open dialog, and say nothing", async () => {
    await start();
    await drop("a\n", "a.txt", fakeFileHandle({ name: "a.txt" }));
    app.sourceFileRenderer.reload.mockImplementation(reloadsBy(async (_handle, _isCurrent, readText) => {
      if ((await readText(new File([sjis(`${A}\n`)], "a.txt", { lastModified: 3000 }))) === null) return null;
      return { fileName: "a.txt", fileSize: 5, lineCount: 2, language: "plaintext", updatedAtStr: "y" };
    }));
    app.codeEdit.currentCodeDocument.updateText("typed\n");
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.mocked(showToast).mockClear();
    await app.ui.reloadDocument();
    expect([dialog.askOpen.mock.calls.length, confirm.mock.calls.length, vi.mocked(showToast).mock.calls.length]).toEqual([1, 0, 0]);
    expect([app.codeEdit.currentCodeDocument.currentText(), app.codeEdit.editCodeText.isUnsaved()]).toEqual(["typed\n", true]);
  });

  it("AT-UI-141 (INV-55 (1)(2), INV-90 (7-b)) should read at Reload the file that the last save of the code document wrote", async () => {
    const written = fakeFileHandle({ name: "b.txt" });
    await start({ picker: Promise.resolve(written) });
    const dropped = fakeFileHandle({ name: "a.txt" });
    await drop("a\n", "a.txt", dropped);
    await app.ui.reloadDocument();
    await app.ui.requestSaveAs();
    await app.ui.reloadDocument();
    expect(app.sourceFileRenderer.reload.mock.calls.map(([handle]) => (handle as FakeFileHandle).name)).toEqual(["a.txt", "b.txt"]);
  });

  it("AT-UI-141b (INV-55 (2), INV-24 (2)) should keep Save and Reload on one file when a step after the write of Save as throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let picked = fakeFileHandle({ name: "b.txt" });
    await start({ get picker() { return Promise.resolve(picked); } });
    await drop("a\n", "a.txt", fakeFileHandle({ name: "a.txt" }));
    const filesAfterSaveAs = async () => {
      await app.ui.requestSaveAs();
      await settle();
      access.writes.length = 0;
      app.sourceFileRenderer.reload.mockClear();
      await app.ui.requestSave();
      await app.ui.reloadDocument();
      const nameOf = (handle: unknown) => (handle as FakeFileHandle).name;
      return [access.writes.map(({ handle }) => nameOf(handle)), app.sourceFileRenderer.reload.mock.calls.map(([handle]) => nameOf(handle))];
    };
    app.sourceFileRenderer.takeSavedFile.mockImplementationOnce(() => {
      throw new Error("no file info");
    });
    expect(await filesAfterSaveAs()).toEqual([["b.txt"], ["b.txt"]]);
    picked = fakeFileHandle({ name: "c.txt" });
    vi.spyOn(CodeDocument.prototype, "withSaved").mockImplementationOnce(() => {
      throw new Error("no memory");
    });
    expect(await filesAfterSaveAs()).toEqual([["b.txt"], ["b.txt"]]);
  });

  it("AT-UI-81 should refuse a drop with the toast while the code document is saved (INV-54)", async () => {
    const permission = deferred<string>();
    await start({ permission: permission.promise });
    await drop("a\n", "a.py", fakeFileHandle({ name: "a.py" }));
    const saving = app.ui.requestSave();
    expect([app.documents.currentSaveOperationState, app.documents.isSaving()]).toEqual(["writingFile", true]); // Why: both documents share one state (11-e).
    await drop("# Doc\n", "doc.md");
    expect(showToast).toHaveBeenCalledWith(CONFIG.messages.edit.savingInProgress, CONFIG.codeView.toastDurationMs);
    expect(bodyView()).toBe("view-code");
    permission.resolve("granted");
    await saving;
  });

  it("AT-UI-109 (INV-108) should show the toast with [Download] at the save dialog's AbortError in Save as of a code file, download the bytes at [Download], and stay unsaved", async () => {
    await start({ get picker() { return Promise.reject(domError("AbortError")); } });
    await drop("a\n", "a.py");
    app.codeEdit.currentCodeDocument.updateText("bb\n");
    app.ui.unsavedMark.askMark();
    await app.ui.requestSaveAs();
    expect(showActionToast).toHaveBeenCalledWith(CONFIG.messages.edit.saveAborted, CONFIG.messages.edit.saveAbortedDownload, expect.any(Function), CONFIG.edit.saveAbortedToastMs);
    expect(access.downloads).toEqual([]);
    vi.mocked(showActionToast).mock.calls[0][2]();
    expect(access.downloads.map((d) => d.name)).toEqual(["a.py"]);
    expect([...access.downloads[0].text]).toEqual([...new TextEncoder().encode("bb\n")]);
    expect(access.downloadTypes).toEqual([CONFIG.codeEdit.downloadMimeType]);
    expect(showToast).toHaveBeenCalledWith(CONFIG.messages.edit.downloadStarted("a.py"), CONFIG.codeView.toastDurationMs);
    expect(document.title).toBe(CONFIG.edit.titleUnsavedPrefix + BASE_TITLE);
  });

  it("AT-UI-82 should show the written file in the file info and a clean title after Save as with another code name", async () => {
    const picked = fakeFileHandle({ name: "b.py" });
    await start({ picker: Promise.resolve(picked) });
    await drop("a\n", "a.py");
    app.codeEdit.currentCodeDocument.updateText("bb\n");
    app.ui.unsavedMark.askMark();
    await app.ui.requestSaveAs();
    expect(app.codeEdit.currentCodeDocument.fileHandle).toBe(picked);
    expect(app.elements.fileInfo.textContent).toBe(`b.py  |  1 lines  |  0.00 KB\nUpdated: ${formatDateTime(2000)}  |  UTF-8  |  LF`);
    expect(document.title).toBe(BASE_TITLE);
    expect(showToast).toHaveBeenCalledWith(CONFIG.messages.edit.saved("b.py"), CONFIG.codeView.toastDurationMs);
  });

  it("AT-UI-83 should reopen the file in the Markdown view at Save as .md (NE-19)", async () => {
    const picked = fakeFileHandle({ name: "notes.md" });
    await start({ picker: Promise.resolve(picked) });
    await drop("# Title\n\nBody.\n", "a.txt");
    await app.ui.requestSaveAs();
    await settle();
    expect([bodyView(), app.documents.fileName(), app.codeEdit.currentCodeDocument.document !== null]).toEqual(["view-markdown", "notes.md", false]);
    expect(app.elements.editor.value).toBe("# Title\n\nBody.\n");
    expect((app.preview.querySelector("h1") as HTMLHeadingElement).textContent).toBe("Title");
    expect((app.documents.location as DocumentLocation).fileHandle).toBe(picked);
  });

  it.each([
    ["could not be read", null],
    ["was read", 2000],
  ])("AT-UI-115 (INV-111 (6)) should give the document reopened by Save as .md, whose time after the write %s, the base time %s, never the time now", async (_name, writtenTime) => {
    await start({ picker: Promise.resolve(fakeFileHandle({ name: "notes.md" })) });
    const write = access.writeFile.bind(access);
    access.writeFile = async (handle, data) => {
      await write(handle, data);
      return { lastModified: writtenTime };
    };
    await drop("# Title\n", "a.txt");
    await app.ui.requestSaveAs();
    await settle();
    const session = app.documents.session as DocumentSession;
    expect([bodyView(), app.documents.fileName(), session.baselineLastModified]).toEqual(["view-markdown", "notes.md", writtenTime]);
    expect([...(session.baselineFileBytes as Uint8Array)]).toEqual([...new TextEncoder().encode("# Title\n")]);
  });
});
