import { webcrypto } from "node:crypto";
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
import { CONFIG } from "../js/config.ts";
import DocumentSession from "../js/classes/DocumentSession.ts";
import LauncherFile from "../js/classes/LauncherFile.ts";
import { saveOperationStateMachine } from "../js/classes/RunOneSave.ts";
import WriteDocumentFile from "../js/classes/WriteDocumentFile.ts";
import { setupApp, dropEvent, settle, BASE_TITLE } from "./helpers/appStack.ts";
import { tap, pointer, keydown } from "./helpers/editDom.ts";
import { fakeFileAccess, fakeFileHandle, deferred, domError } from "./helpers/fakeFs.ts";
import { loadFixtureLf } from "./helpers/samples.ts";
import { outcomeOf } from "./helpers/uiMocks.ts";
import type { TestApp } from "./helpers/appStack.ts";
import type { FakeFileAccess, FakeFileAccessOptions } from "./helpers/fakeFs.ts";
import type { MockInstance } from "vitest";
import type DocumentLocation from "../js/classes/DocumentLocation.ts";
import type { MarkdownBlock } from "../js/classes/MarkdownBlockModel.ts";
import type { Transition } from "../js/stateTable.ts";

const M = CONFIG.messages.edit;
const TOAST_MS = CONFIG.codeView.toastDurationMs;
const DOC = "# Title\n\nHello world.\n\nSecond para.\n";
const isPara = (start: string) => (b: MarkdownBlock) => b.type === "paragraph" && b.raw.startsWith(start);

let app: TestApp;
let access: FakeFileAccess;
let confirmSpy: MockInstance<typeof window.confirm>;

beforeEach(() => {
  confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.spyOn(window, "alert").mockImplementation(() => {});
  vi.mocked(showToast).mockClear();
  vi.mocked(showActionToast).mockClear();
});

afterEach(() => {
  app?.teardown();
  app = null as unknown as TestApp;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Summary: The function shall make an app with a fake file access and drop a .md document from doc.md (handle). */
async function withDocument(accessOpts = {}, md = DOC) {
  access = fakeFileAccess(accessOpts);
  app = await setupApp({ fileAccess: access });
  const handle = fakeFileHandle({ name: "doc.md", content: [md], calls: access.calls });
  document.dispatchEvent(dropEvent(new File([md], "doc.md", { lastModified: 1000 }), handle));
  await settle();
  access.calls.length = 0;
  return handle;
}

const paletteButton = (id: string) => app.paletteRoot().querySelector(`#${id}`) as HTMLElement;
// Spec: INV-116 (3).
const markdownButton = () => document.querySelector('#paletteSaveAsMenu button[title=".md"]') as HTMLElement;
/** Summary: The function shall press a save button, and for Save as also the kind .md, which starts the save. */
function pressSave(id: string) {
  press(paletteButton(id));
  if (id === "paletteSaveAs") press(markdownButton());
}

/** Summary: The function shall press and release a palette button (jsdom layout: every rect is at 0,0). */
function press(el: Element) {
  pointer(el, "pointerdown", { x: 0, y: 0 });
  pointer(el, "pointerup", { x: 0, y: 0 });
}

function showPalette() {
  if (!app.ui.palette.isShown()) keydown(document.body, "e");
}

function openChanged(start = "Hello", text = "Changed A.") {
  showPalette();
  tap(app.block(isPara(start)).el.firstElementChild as HTMLElement);
  const ta = app.blockEditor();
  ta.value = text;
  ta.dispatchEvent(new Event("input", { bubbles: true }));
  return ta;
}

function typeInEditor(text: string) {
  app.elements.editor.value = text;
  app.elements.editor.dispatchEvent(new Event("input", { bubbles: true }));
}

/** Spec: INV-44 (8). */
const LONE = "\ud83d";

const isDirtyTitle = () => document.title === CONFIG.edit.titleUnsavedPrefix + BASE_TITLE;

function beforeUnloadPrevented() {
  const e = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(e);
  return e.defaultPrevented;
}

/** Summary: The function shall record the synchronous steps of a save press. */
function recordSteps() {
  const steps = access.calls;
  const { execute } = WriteDocumentFile.prototype;
  vi.spyOn(app.drawing.editing, "commitBlock").mockImplementation(function (...args) {
    steps.push("commit");
    return Object.getPrototypeOf(app.drawing.editing).commitBlock.apply(app.drawing.editing, args);
  });
  vi.spyOn(WriteDocumentFile.prototype, "execute").mockImplementation(function (this: WriteDocumentFile, request) {
    steps.push(`execute ${request.access.way}`);
    return execute.call(this, request);
  });
  return steps;
}

describe("AT-UI-26 INV-33: the steps before the first await of the press handler", () => {
  it("should run startPermissionRequest -> commit -> execute, all synchronous, on Save with a target", async () => {
    const permission = deferred<string>();
    await withDocument({ permission: permission.promise });
    openChanged();
    const steps = recordSteps();
    press(paletteButton("paletteSave"));
    expect(steps).toEqual(["startPermissionRequest", "commit", "execute ownFile"]);
    expect(app.drawing.body.getBody()).toContain("Changed A.");
    permission.resolve("granted");
    await settle();
    expect(access.writes).toHaveLength(1);
  });

  it("should start with startSavePicker on Save without a target (pasted document)", async () => {
    access = fakeFileAccess();
    app = await setupApp({ fileAccess: access });
    await app.ui.opening.openPastedDocument("# Pasted\n", "light");
    showPalette();
    recordSteps();
    press(paletteButton("paletteSave"));
    expect(access.calls.slice(0, 2)).toEqual([`startSavePicker:${CONFIG.edit.defaultFileName}`, "execute pickedFile"]);
  });

  it("should start with startSavePicker with the current name on Save as", async () => {
    await withDocument();
    openChanged();
    const steps = recordSteps();
    showPalette();
    pressSave("paletteSaveAs");
    expect(steps).toEqual(["startSavePicker:doc.md", "commit", "execute pickedFile"]);
  });

  it("should run startDownload inside the handler, after the commit, on download (no write API)", async () => {
    await withDocument({ canWrite: false });
    openChanged();
    const steps = recordSteps();
    press(paletteButton("paletteSave"));
    expect(steps).toEqual(["commit", "execute download", "startDownload:doc.md"]);
  });
});

describe("AT-UI-44 unrendered #editor changes are taken in before saving", () => {
  it.each([
    ["Save", {}, "paletteSave", (a: FakeFileAccess) => a.writes[0].text],
    ["Save as", {}, "paletteSaveAs", (a: FakeFileAccess) => a.writes[0].text],
    ["download", { canWrite: false }, "paletteSave", (a: FakeFileAccess) => a.downloads[0].text],
  ])("should have XYZ in the model before the first await and in the written text, and be clean afterwards (except download), for %s", async (name, opts, button, written) => {
    const permission = deferred<string>();
    await withDocument({ ...opts, permission: permission.promise });
    const session = app.ui.documents.session as DocumentSession;
    showPalette();
    typeInEditor(app.elements.editor.value + "XYZ\n");
    pressSave(button);
    expect(app.drawing.body.getBody()).toContain("XYZ");
    expect(app.ui.topEditor.isChangedSinceRender()).toBe(false);
    permission.resolve("granted");
    await settle();
    expect(written(access)).toContain("XYZ");
    if (name === "download") {
      expect(app.ui.documents.session).toBe(session);
      expect(isDirtyTitle()).toBe(true);
    } else {
      expect((app.ui.documents.session as DocumentSession).documentId).toBe(session.documentId);
      expect(isDirtyTitle()).toBe(false);
    }
  });

  it("AT-UI-150 should commit A on #editor focus and then XYZ, so that Save writes both", async () => {
    await withDocument();
    openChanged();
    app.elements.editor.focus();
    typeInEditor(app.elements.editor.value + "XYZ\n");
    await app.ui.requestSave();
    expect(access.writes[0].text).toContain("Changed A.");
    expect(access.writes[0].text).toContain("XYZ");
  });

  it.each([
    ["an open block", () => void openChanged("Hello", `Hello ${LONE}`)],
    ["#editor", () => typeInEditor(app.elements.editor.value + LONE)],
  ])("AT-UI-140 (INV-44 (8)) should tell the lines and write nothing at Save and Save as for a character in %s that UTF-8 cannot hold, and save once it is gone", async (_place, type) => {
    await withDocument();
    type();
    await app.ui.requestSaveAs();
    const line = app.drawing.body.getBody().slice(0, app.drawing.body.getBody().indexOf(LONE)).split("\n").length;
    expect(vi.mocked(window.alert).mock.calls).toEqual([[CONFIG.messages.codeEdit.unencodable("UTF-8", line)]]);
    await app.ui.requestSave();
    expect(window.alert).toHaveBeenCalledTimes(2);
    expect([access.calls, isDirtyTitle()]).toEqual([[], true]);
    typeInEditor(app.elements.editor.value.replace(LONE, ""));
    await app.ui.requestSave();
    expect(access.writes).toHaveLength(1);
  });

  it("AT-UI-46b should keep the leading markdown fence in the saved file in the markdown view (no split, T33)", async () => {
    await withDocument({}, loadFixtureLf("example-then-code.md"));
    typeInEditor(app.elements.editor.value.replace(/^Text\n\n/, ""));
    await app.ui.requestSave();
    expect((access.writes[0].text as string).startsWith("```markdown\n# ex\n```")).toBe(true);
  });
});

// Spec: INV-22, INV-150 (4), INV-150 (5), 5.33.
describe.each(["launch.md", "launch.txt"])("Unloading during a launcher save of %s", (name) => {
  const address = { port: 45812, key: "ab".repeat(32), proof: "cd".repeat(32) };
  const opened = "original\n";
  const edited = "replacement\n";

  async function changeText(text: string) {
    if (name.endsWith(".md")) await app.ui.turn.run(() => app.drawing.editing.replaceBody(text, 0));
    else app.codeEdit.currentCodeDocument.updateText(text);
  }

  async function saveWithAnswer(status: number, keptIn?: string) {
    vi.stubGlobal("crypto", webcrypto);
    app = await setupApp();
    const sent = deferred<string>();
    const reply = deferred<Response>();
    const proof = new ReadableStream<Uint8Array>({ start: (controller) => controller.enqueue(new TextEncoder().encode(address.proof)) });
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(proof))
      .mockResolvedValueOnce(new Response(opened, { headers: { "X-Grsmd-Last-Modified": "1000" } }))
      .mockImplementationOnce((url) => {
        sent.resolve(String(url));
        return reply.promise;
      });
    const file = new LauncherFile(app.ui.turn, address, name, fetcher);
    file.openLink();
    try {
      await app.ui.opening.openDroppedFile(new File([opened], name, { lastModified: 1000 }), Promise.resolve(file));
      expect(beforeUnloadPrevented()).toBe(false);
      await changeText(edited);
      const saving = app.ui.requestSave();
      const url = await Promise.race([sent.promise, saving]);
      expect(url).toBe(`http://127.0.0.1:${address.port}/write`);
      await changeText(opened);
      expect(app.ui.checkUnsavedText.isUnsaved()).toBe(false);
      expect(beforeUnloadPrevented()).toBe(true);
      expect(confirmSpy).not.toHaveBeenCalled();
      const headers = new Headers({ "X-Grsmd-Last-Modified": "2000" });
      if (keptIn) headers.set("X-Grsmd-Kept-In", keptIn);
      reply.resolve(new Response(null, { status, headers }));
      await saving;
      return file;
    } finally {
      reply.resolve(new Response(null, { status: 500 }));
      file.closeLink();
    }
  }

  it.each([null, `.grsmd-${"0a".repeat(16)}.new`])("AT-LFL-22 should keep the original text protected after status 500 with recovery name %j", async (keptIn) => {
    const file = await saveWithAnswer(500, keptIn ?? undefined);
    app.documents.releaseFile(file);
    app.codeEdit.currentCodeDocument.releaseFile(file);
    expect(app.ui.checkUnsavedText.isUnsaved()).toBe(true);
    expect(beforeUnloadPrevented()).toBe(true);
    expect(showToast).toHaveBeenCalledWith(keptIn === null ? M.saveFailed : M.saveKeptIn(keptIn), TOAST_MS);
    expect(showToast).not.toHaveBeenCalledWith(M.saved(name), TOAST_MS);
  });

  it.each([200, 403, 404])("AT-LFL-23 should guard the outstanding write and resume normal comparisons after status %i", async (status) => {
    const file = await saveWithAnswer(status);
    expect(file.hasUnconfirmedWrite).toBe(false);
    expect(beforeUnloadPrevented()).toBe(status === 200);
    if (status === 200) {
      expect(showToast).toHaveBeenCalledWith(M.saved(name), TOAST_MS);
      await changeText(edited);
      expect(beforeUnloadPrevented()).toBe(false);
    }
    expect(confirmSpy).not.toHaveBeenCalled();
  });
});

describe("AT-UI-27 / 28 / 06 / 39 save results", () => {
  it("AT-UI-27 should remove the '* ' and show the toast 'Saved: <name>' when saved, with the new file as the target after Save as", async () => {
    await withDocument();
    openChanged();
    pointer(document.body, "pointerdown");
    expect(isDirtyTitle()).toBe(true);
    await app.ui.requestSave();
    expect(isDirtyTitle()).toBe(false);
    expect(showToast).toHaveBeenCalledWith(M.saved("doc.md"), TOAST_MS);

    await app.ui.requestSaveAs();
    expect((app.ui.documents.location as DocumentLocation).fileName).toBe("picked.md");
    await app.ui.requestSave();
    expect(access.calls).toContain("writeFile:picked.md");
  });

  it("AT-UI-28 should change neither session nor target on an outcome for another document id", async () => {
    const permission = deferred<string>();
    await withDocument({ permission: permission.promise });
    const saving = app.ui.requestSave();
    app.documents.takeDocument(app.documents.documentOfPaste("# X\n")); // Why: The page refuses another document while a save goes on (white box here).
    const { session, location } = { session: app.ui.documents.session, location: app.ui.documents.location };
    permission.resolve("granted");
    await saving;
    expect(access.writes).toHaveLength(1);
    expect(showToast).toHaveBeenCalledWith(M.saved("doc.md"), TOAST_MS); // Why: The toast is still shown (11-e).
    expect(app.ui.documents.session).toBe(session);
    expect(app.ui.documents.location).toBe(location);
  });

  it("INV-39, INV-111 should keep unsaved and write nothing on Cancel for a file whose content changed on disk, and save without asking when only the time changed", async () => {
    const handle = await withDocument();
    handle.state.content = ["Edited in another app.\n"];
    handle.state.lastModified = 5555;
    openChanged();
    pointer(document.body, "pointerdown");
    confirmSpy.mockReturnValueOnce(false);
    await app.ui.requestSave();
    expect(confirmSpy).toHaveBeenCalledWith(`${M.saveConflict.changedTitle}\n${M.saveConflict.changedBody}`);
    expect(access.writes).toHaveLength(0);
    expect(isDirtyTitle()).toBe(true);
    expect(showToast).not.toHaveBeenCalled();
    // Why: Reload takes the other app's version as the baseline; then only the file time changes (OneDrive), and Save asks nothing (INV-111 (2)).
    await app.ui.reloadDocument();
    await settle();
    handle.state.lastModified = 7777;
    confirmSpy.mockClear();
    openChanged("Edited", "Typed after the reload.");
    pointer(document.body, "pointerdown");
    await app.ui.requestSave();
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(access.writes).toHaveLength(1);
  });

  it("AT-UI-06 should keep the '* ' and still ask on beforeunload after a download", async () => {
    await withDocument({ canWrite: false });
    openChanged();
    pointer(document.body, "pointerdown");
    await app.ui.requestSave();
    expect(access.downloads).toHaveLength(1);
    expect(isDirtyTitle()).toBe(true);
    expect(beforeUnloadPrevented()).toBe(true);
    expect(showToast).toHaveBeenCalledWith(M.downloadStarted("doc.md"), TOAST_MS);
  });

  /** Summary: The function shall make a rejected promise that is already handled (no unhandled rejection report). */
  const rejected = (error: DOMException) => {
    const p = Promise.reject(error);
    p.catch(() => {});
    return p;
  };

  it.each([
    ["saved", () => ({}), () => M.saved("doc.md"), false],
    ["download", () => ({ canWrite: false }), () => M.downloadStarted("doc.md"), true],
    ["write failed", () => ({ writeError: domError("NotAllowedError") }), () => M.saveFailed, true],
    ["permission denied", () => ({ permission: Promise.resolve("denied") }), () => M.saveDenied, true],
    ["file not found", () => ({ getFileError: domError("NotFoundError") }), () => M.saveNotFound, true],
    ["activation lost", () => ({ permission: rejected(domError("SecurityError")) }), () => M.saveActivationLost, true],
  ])("AT-UI-39 should show the toast text for %s, with still unsaved: %s", async (_name, makeOpts, message, stillDirty) => {
    await withDocument(makeOpts());
    openChanged();
    pointer(document.body, "pointerdown");
    const baseline = app.ui.documents.session;
    await app.ui.requestSave();
    expect(showToast).toHaveBeenCalledWith(message(), TOAST_MS);
    expect(isDirtyTitle()).toBe(stillDirty);
    if (stillDirty) expect(app.ui.documents.session).toBe(baseline);
  });

  it("AT-UI-65 should show the toast with [Download] and stay unsaved for a save dialog that ends with AbortError (INV-108)", async () => {
    const picker = Promise.reject(domError("AbortError"));
    picker.catch(() => {});
    await withDocument({ picker });
    openChanged();
    pointer(document.body, "pointerdown");
    await app.ui.requestSaveAs();
    expect(showToast).not.toHaveBeenCalled();
    expect(showActionToast).toHaveBeenCalledTimes(1);
    expect(showActionToast).toHaveBeenCalledWith(M.saveAborted, M.saveAbortedDownload, expect.any(Function), CONFIG.edit.saveAbortedToastMs);
    expect(access.downloads).toEqual([]);
    expect(isDirtyTitle()).toBe(true);
  });

  it("AT-UI-107 (INV-108) should download on [Download] the document as the save would have written it, say so and leave it unsaved", async () => {
    const picker = Promise.reject(domError("AbortError"));
    picker.catch(() => {});
    await withDocument({ picker });
    openChanged();
    pointer(document.body, "pointerdown");
    await app.ui.requestSaveAs();
    const download = vi.mocked(showActionToast).mock.calls[0][2];
    download();
    expect(access.downloads).toHaveLength(1);
    expect(access.downloads[0].name).toBe("doc.md");
    expect(access.downloads[0].text).toContain("Changed A.");
    expect(showToast).toHaveBeenCalledWith(M.downloadStarted("doc.md"), TOAST_MS);
    expect(isDirtyTitle()).toBe(true);
    expect(app.ui.documents.currentSaveOperationState).toBe("idle");
  });

  it("AT-UI-110 (INV-108 (4)) should keep the open block editor, its focus and its selection on a mouse press on [Download], and commit on a press elsewhere", async () => {
    await withDocument();
    const ta = openChanged();
    ta.focus();
    ta.setSelectionRange(2, 5);
    const container = document.createElement("div");
    document.body.append(container);
    const { showActionToast: realActionToast, setToastContainer } = await vi.importActual<typeof import("../js/utils.ts")>("../js/utils.ts");
    setToastContainer(container);
    const action = vi.fn();
    realActionToast(M.saveAborted, M.saveAbortedDownload, action, CONFIG.edit.saveAbortedToastMs);
    const button = container.querySelector(".toast-action button") as HTMLElement;
    pointer(button, "pointerdown");
    const press = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    button.dispatchEvent(press);
    pointer(button, "pointerup");
    expect(press.defaultPrevented).toBe(true); // Why: The browser moves neither the focus nor the selection.
    button.click();
    expect(action).toHaveBeenCalledTimes(1);
    expect(app.blockEditor()).toBe(ta);
    expect(app.ui.blockEdit.isEditing()).toBe(true);
    expect(document.activeElement).toBe(ta);
    expect([ta.selectionStart, ta.selectionEnd]).toEqual([2, 5]);
    container.remove();
    pointer(document.body, "pointerdown");
    pointer(document.body, "pointerup");
    expect(app.ui.blockEdit.isEditing()).toBe(false);
  });

  it("AT-UI-108 (INV-108) should show no toast at all when the overwrite question is answered No", async () => {
    confirmSpy.mockReturnValue(false);
    const handle = await withDocument();
    handle.state.content = ["Changed in another app.\n"]; // Why: Only a content change asks (INV-111 (1)).
    openChanged();
    pointer(document.body, "pointerdown");
    await app.ui.requestSave();
    expect(showToast).not.toHaveBeenCalled();
    expect(showActionToast).not.toHaveBeenCalled();
    expect(isDirtyTitle()).toBe(true);
  });
});

describe("AT-UI-149 the save rows of 5.14.11", () => {
  it.each([
    ["Save (success)", {}, "requestSave", "withSaved", "same"],
    ["Save as (success)", {}, "requestSaveAs", "withSaved", "new"],
    ["download", { canWrite: false }, "requestSave", "same", "same"],
  ])("should keep the session and location rows of 5.14.11 for %s", async (_name, opts, method, sessionRow, locationRow) => {
    await withDocument(opts);
    openChanged();
    pointer(document.body, "pointerdown");
    expect(app.drawing.body.canUndo()).toBe(true);
    const before = { session: app.ui.documents.session, location: app.ui.documents.location };
    const reset = vi.spyOn(app.drawing.images, "endConsent");
    await app.ui[method as "requestSave" | "requestSaveAs"]();
    if (sessionRow === "same") expect(app.ui.documents.session).toBe(before.session);
    else {
      expect(app.ui.documents.session).not.toBe(before.session);
      expect((app.ui.documents.session as DocumentSession).documentId).toBe((before.session as DocumentSession).documentId);
      expect((app.ui.documents.session as DocumentSession).isBodyChanged(app.drawing.body.getBody())).toBe(false);
    }
    if (locationRow === "same") expect(app.ui.documents.location).toBe(before.location);
    else expect((app.ui.documents.location as DocumentLocation).fileName).toBe("picked.md");
    expect(reset).not.toHaveBeenCalled();
    expect(app.drawing.body.canUndo()).toBe(true);
  });
});

describe("AT-SSM 11-e save operation (24 cells), with UI stimuli", () => {
  it("AT-SSM-01 / 02 should go idle -> preparing -> writingFile in the press, and ignore Save and Save as while writing (no second execute)", async () => {
    const permission = deferred<string>();
    await withDocument({ permission: permission.promise });
    showPalette();
    const execute = vi.spyOn(WriteDocumentFile.prototype, "execute");
    const states = [app.ui.documents.currentSaveOperationState];
    const ask = access.startPermissionRequest.bind(access);
    access.startPermissionRequest = (handle) => {
      states.push(app.ui.documents.currentSaveOperationState);
      return ask(handle);
    };
    press(paletteButton("paletteSave"));
    states.push(app.ui.documents.currentSaveOperationState);
    expect(states).toEqual(["idle", "preparing", "writingFile"]);
    press(paletteButton("paletteSave"));
    pressSave("paletteSaveAs");
    expect(execute).toHaveBeenCalledTimes(1);
    permission.resolve("granted");
    await settle();
    expect(app.ui.documents.currentSaveOperationState).toBe("idle");
    pressSave("paletteSaveAs");
    expect(execute.mock.calls.map(([request]) => request.access.way)).toEqual(["ownFile", "pickedFile"]);
    await settle();
  });

  it.each<[string, FakeFileAccessOptions, string]>([
    ["AT-SSM-03 fileWritten", {}, "saved"],
    ["AT-SSM-04 downloadStarted", { canWrite: false }, "download"],
    ["AT-SSM-05 writeFailed", { writeError: domError("NotAllowedError") }, "failed"],
  ])("should go writingFile -> idle for %s", async (_name, opts) => {
    await withDocument(opts);
    const saving = app.ui.requestSave();
    expect(app.ui.documents.currentSaveOperationState).toBe("writingFile");
    await saving;
    expect(app.ui.documents.currentSaveOperationState).toBe("idle");
  });

  it("AT-SSM-06 (INV-108) should go writingFile -> idle on saveCanceled by the save dialog's AbortError, with no toast but the one with [Download]", async () => {
    const picker = Promise.reject(domError("AbortError"));
    picker.catch(() => {});
    await withDocument({ picker });
    const saving = app.ui.requestSaveAs();
    expect(app.ui.documents.currentSaveOperationState).toBe("writingFile");
    await saving;
    expect(app.ui.documents.currentSaveOperationState).toBe("idle");
    expect(showToast).not.toHaveBeenCalled();
    expect(showActionToast).toHaveBeenCalledTimes(1);
  });

  it.each(["fileWritten", "downloadStarted", "writeFailed", "saveCanceled"] as const)("AT-SSM-03..06a should show no toast and change nothing when %s comes in idle", async (event) => {
    await withDocument();
    const ended = deferred<ReturnType<typeof outcomeOf>>();
    vi.spyOn(WriteDocumentFile.prototype, "execute").mockReturnValue(ended.promise);
    const session = app.ui.documents.session as DocumentSession;
    const saving = app.ui.requestSave();
    app.saveMarkdownDocument._oneSave.dispatch("writeFailed"); // Why: The page never ends a save from outside (white box here).
    ended.resolve(outcomeOf(event));
    await saving;
    expect(showToast).not.toHaveBeenCalled();
    expect(showActionToast).not.toHaveBeenCalled();
    expect(app.ui.documents.session).toBe(session);
    expect(app.ui.documents.currentSaveOperationState).toBe("idle");
  });

  it("AT-SSM-03..06b should show no toast and change nothing for a save outcome that comes in idle, with the file written", async () => {
    const permission = deferred<string>();
    await withDocument({ permission: permission.promise });
    const saving = app.ui.requestSave();
    app.saveMarkdownDocument._oneSave.dispatch("writeFailed"); // Why: As above.
    const session = app.ui.documents.session;
    permission.resolve("granted");
    await saving;
    expect(access.writes).toHaveLength(1);
    expect(showToast).not.toHaveBeenCalled();
    expect(app.ui.documents.session).toBe(session);
    expect(app.ui.documents.currentSaveOperationState).toBe("idle");
  });

  const REPLACES: [name: string, act: () => unknown][] = [
    [".md drop", async () => { document.dispatchEvent(dropEvent(new File(["# N\n"], "n.md"), null)); await settle(); }],
    ["non-.md drop", async () => { document.dispatchEvent(dropEvent(new File(["x"], "a.py"), null)); await settle(); }],
    ["Reload", async () => app.ui.reloadDocument()],
    ["initial paste (entry point)", async () => app.ui.opening.openPastedDocument("# P\n", "light")],
    ["initial #editor render (entry point)", async () => app.ui.opening.openPastedDocument("# R\n", "dark")],
    ["empty document (entry point)", async () => app.ui.opening.openEmptyDocument()],
    ["Clear", async () => keydown(document.body, "c")],
  ];

  it.each(REPLACES)("AT-SSM-07a should refuse %s with savingInProgress while writingFile (INV-54)", async (_name, act) => {
    const permission = deferred<string>();
    await withDocument({ permission: permission.promise });
    typeInEditor(app.elements.editor.value + "x\n");
    const saving = app.ui.requestSave();
    const { session, location } = { session: app.ui.documents.session, location: app.ui.documents.location };
    const model = app.drawing.body.getModel();
    await act();
    expect(showToast).toHaveBeenCalledWith(M.savingInProgress, TOAST_MS);
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(app.ui.documents.session).toBe(session);
    expect(app.ui.documents.location).toBe(location);
    expect(app.drawing.body.getModel()).toBe(model);
    expect(app.drawing.viewKind.isInitialState()).toBe(false);
    permission.resolve("granted");
    await saving;
  });

  it.each([
    ["l (theme / render from #editor)", () => keydown(document.body, "l")],
    ["d (theme / render from #editor)", () => keydown(document.body, "d")],
  ])("AT-SSM-07b should not refuse %s while writingFile", async (_name, act) => {
    const permission = deferred<string>();
    await withDocument({ permission: permission.promise });
    const saving = app.ui.requestSave();
    const rerender = vi.spyOn(app.drawing.rendering, "reRender");
    act();
    expect(rerender).toHaveBeenCalled();
    expect(showToast).not.toHaveBeenCalledWith(M.savingInProgress, TOAST_MS);
    permission.resolve("granted");
    await saving;
  });

  it("AT-SSM-07c should still refuse the Reload for a Save as that finishes right after Reload read the file while writingFile (INV-54; the read and the checks are one synchronous step)", async () => {
    await withDocument();
    const ended = deferred<ReturnType<typeof outcomeOf>>();
    vi.spyOn(WriteDocumentFile.prototype, "execute").mockReturnValue(ended.promise);
    const saving = app.ui.requestSaveAs();
    expect(app.ui.documents.currentSaveOperationState).toBe("writingFile");
    const read = deferred<Awaited<ReturnType<FakeFileAccess["readFile"]>>>();
    access.readFile = () => read.promise;
    const reloading = app.ui.reloadDocument();
    const body = app.drawing.body.getBody();
    const session = app.ui.documents.session as DocumentSession;
    // Why: The Save as outcome comes in the same turn, in the microtask right after the read settles.
    read.resolve({ bytes: new TextEncoder().encode("# Old file\n"), lastModified: 500 } as Awaited<ReturnType<FakeFileAccess["readFile"]>>);
    ended.resolve(outcomeOf("fileWritten", { fileHandle: fakeFileHandle({ name: "picked.md" }), fileName: "picked.md", content: { data: body }, lastModified: 3000 }));
    await reloading;
    expect(showToast).toHaveBeenCalledWith(M.savingInProgress, TOAST_MS);
    expect(app.drawing.body.getBody()).toBe(body);
    expect(app.elements.editor.value).not.toContain("Old file");
    expect((app.ui.documents.location as DocumentLocation).fileName).toBe("picked.md");
    await saving;
  });

  it("AT-SSM-07d should not refuse a replace in idle (the save machine is not involved)", async () => {
    await withDocument();
    keydown(document.body, "c");
    expect(app.drawing.viewKind.isInitialState()).toBe(true);
    expect(showToast).not.toHaveBeenCalledWith(M.savingInProgress, TOAST_MS);
  });

  it("AT-SSM-08 should match the 24 cells with the saveOperationStateMachine definition", () => {
    const I = "idle";
    const P = "preparing";
    const W = "writingFile";
    const TABLE: Record<string, Record<string, string | null>> = {
      saveRequested: { [I]: P, [P]: null, [W]: null },
      saveAsRequested: { [I]: P, [P]: null, [W]: null },
      editsCommitted: { [I]: null, [P]: W, [W]: null },
      fileWritten: { [I]: null, [P]: null, [W]: I },
      downloadStarted: { [I]: null, [P]: null, [W]: I },
      writeFailed: { [I]: null, [P]: I, [W]: I },
      saveCanceled: { [I]: null, [P]: I, [W]: I },
      replaceRequested: { [I]: null, [P]: P, [W]: W },
    };
    const table = saveOperationStateMachine as unknown as Record<string, Record<string, Transition | null>>;
    expect(Object.keys(table).sort()).toEqual(Object.keys(TABLE).sort());
    for (const [event, row] of Object.entries(TABLE)) {
      expect(Object.keys(table[event]).sort(), event).toEqual([I, P, W].sort());
      for (const state of [I, P, W]) {
        const to = row[state];
        expect(table[event][state], `${event} x ${state}`).toEqual(to && { to, actions: [] });
      }
    }
  });
});

describe("the steps of a save follow the order of the 11-e note (saveRequested or saveAsRequested, then editsCommitted) (INV-33)", () => {
  // Why: commitOpenBlock runs only with an open block editor and applyEditorText only with unrendered #editor text (a commit's onModelChanged already took #editor in).
  const CONDITIONAL = new Set(["commitOpenBlock", "applyEditorText"]);
  // Spec: 11-e, INV-33.
  const STEPS: Record<string, string[]> = {
    saveRequested: ["startPermissionRequest", "commitOpenBlock", "applyEditorText", "run WriteDocumentFile ownFile"],
    saveAsRequested: ["startSavePicker", "commitOpenBlock", "applyEditorText", "run WriteDocumentFile pickedFile"],
  };

  it.each([
    ["saveRequested", "paletteSave", "open block editor"],
    ["saveRequested", "paletteSave", "unrendered #editor"],
    ["saveAsRequested", "paletteSaveAs", "open block editor"],
    ["saveAsRequested", "paletteSaveAs", "unrendered #editor"],
  ])("should observe the steps of the note, in order, for %s (%s, with an %s)", async (event, button, condition) => {
    const permission = deferred<string>();
    await withDocument({ permission: permission.promise });
    if (condition === "open block editor") openChanged();
    else {
      showPalette();
      typeInEditor(app.elements.editor.value + "typed\n");
    }
    const steps: string[] = [];
    const original = { ...access } as FakeFileAccess;
    access.startPermissionRequest = (h) => (steps.push("startPermissionRequest"), original.startPermissionRequest.call(access, h));
    access.startSavePicker = (n) => (steps.push("startSavePicker"), original.startSavePicker.call(access, n));
    vi.spyOn(app.drawing.editing, "commitBlock").mockImplementation(function (...args) {
      steps.push("commitOpenBlock");
      return Object.getPrototypeOf(app.drawing.editing).commitBlock.apply(app.drawing.editing, args);
    });
    vi.spyOn(app.ui.topEditor, "takeIntoModel").mockImplementation(function (...args) {
      steps.push("applyEditorText");
      return Object.getPrototypeOf(app.ui.topEditor).takeIntoModel.apply(app.ui.topEditor, args);
    });
    vi.spyOn(WriteDocumentFile.prototype, "execute").mockImplementation((request) => (steps.push(`run WriteDocumentFile ${request.access.way}`), new Promise(() => {})));
    pressSave(button);
    const expected = STEPS[event].filter((a: string) => !CONDITIONAL.has(a) || steps.includes(a));
    expect(steps).toEqual(expected);
    expect(steps.some((a) => CONDITIONAL.has(a))).toBe(true);
  });
});

describe("AT-BSM-09 / 10 Save and Save as while editing commit the open block", () => {
  it.each(["paletteSave", "paletteSaveAs"])("should go editingBlock -> editModeIdle and save the committed text on %s", async (button) => {
    await withDocument();
    openChanged();
    pressSave(button);
    expect(app.ui.blockEdit.isEditing()).toBe(false);
    expect(app.ui.palette.isShown()).toBe(true);
    await settle();
    expect(access.writes[0].text).toContain("Changed A.");
  });
});
