import { describe, it, expect, vi, afterEach } from "vitest";
import DocumentSession from "../js/classes/DocumentSession.ts";
import DocumentSaving from "../js/classes/DocumentSaving.ts";
import EventTurn from "../js/classes/EventTurn.ts";
import { setToastContainer, showToast } from "../js/utils.ts";
import type { SaveResult } from "../js/savingPorts.ts";
import { CONFIG } from "../js/config.ts";
import { fakeFileAccess, fakeFileHandle, loadedMarkdown, deferred, domError } from "./helpers/fakeFs.ts";
import { createSavingDocuments, outcomeOf } from "./helpers/uiMocks.ts";
import type HoldMarkdownDocument from "../js/classes/HoldMarkdownDocument.ts";
import type { ReloadTarget } from "../js/classes/HoldMarkdownDocument.ts";
import type DocumentLocation from "../js/classes/DocumentLocation.ts";

// Spec: 5.14.7, 11-e, INV-33, INV-54, INV-55.
// Why: The UI steps of a save are fake ports that record their calls, so the save runs without the UI.

const FAILED = { event: "writeFailed", reason: "failed" };
const savedAs = (fileName: string) => ({ event: "fileWritten", fileName });
const NAME = CONFIG.edit.defaultFileName;
const utf8 = (text: string) => new TextEncoder().encode(text);

afterEach(() => {
  vi.restoreAllMocks();
});

function setup(opts = {}) {
  const access = fakeFileAccess(opts);
  const shown = {
    text: "# Saved\n",
    getBody: vi.fn(() => (access.calls.push("getBody"), shown.text)),
    getDocumentId: vi.fn((): number | null => made.documents.session?.documentId ?? null),
  };
  const made = createSavingDocuments(access, undefined, shown);
  return { access, shown, ...made };
}

/** Summary: The constant shall be what a save that wrote or started a download adds for the notice of full-path links (INV-147). */
const COUNTED = { makeFullPathNotice: expect.any(Function) };

/**
 * Summary: The function shall return fake ports of a save whose calls go into `calls`, and put the text to save into the body.
 * Why: The file access and the body share `calls`, so one list holds the order of all.
 */
function fakePorts(shown: { text: string }, calls: string[], { confirm = true, body = "# Saved\n" } = {}) {
  shown.text = body;
  return {
    edits: {
      confirmStart: vi.fn(() => (calls.push("confirmStart"), confirm)),
      openTexts: vi.fn((): string[] => []),
      commitEdits: vi.fn((then: () => void) => {
        calls.push("commitEdits");
        then();
      }),
    },
    confirm: { confirmLossyWrite: vi.fn(() => true), confirmOverwrite: vi.fn().mockResolvedValue(true) },
    outcomes: { tellUnencodable: vi.fn(), offerDownload: vi.fn(), saveFinished: vi.fn() },
  };
}

describe("AT-FPL Markdown save notices (INV-147, FS-42)", () => {
  const path = String.raw`C:\Users\name\a.png`;
  const first = `![first](${path})`;
  const second = String.raw`![second](C:\other\b.png)`;
  const body = `${first}\n${second}\n`;

  it("AT-FPL-111 should show the notice after writing the same text and keep the save toast visible", async () => {
    const { access, shown, documents, saveMarkdownDocument } = setup();
    documents.takeDocument(documents.documentOfPaste(body));
    const started = deferred();
    const finishWrite = deferred();
    const write = access.writeFile.bind(access);
    vi.spyOn(access, "writeFile").mockImplementationOnce(async (handle, data) => {
      started.resolve();
      await finishWrite.promise;
      return write(handle, data);
    });
    const alert = vi.spyOn(window, "alert").mockImplementation(() => {});
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const steps = fakePorts(shown, access.calls, { body });
    const toasts = document.createElement("div");
    const saving = new DocumentSaving({
      turn: new EventTurn(),
      saveMarkdownDocument,
      refreshDirtyMark: vi.fn(),
      toast: (message: string) => showToast(message, CONFIG.codeView.toastDurationMs),
    } as unknown as ConstructorParameters<typeof DocumentSaving>[0]);
    steps.outcomes.saveFinished.mockImplementation((result: SaveResult) => saving.saveFinished(result));

    setToastContainer(toasts);
    vi.useFakeTimers();
    try {
      const pending = saveMarkdownDocument.save("saveAsRequested", steps);
      await started.promise;
      expect(toasts.children).toHaveLength(0);
      finishWrite.resolve();
      await pending;
      expect(Array.from(toasts.children, (toast) => toast.textContent)).toEqual(["Saved: picked.md"]);
      vi.advanceTimersByTime(20);

      expect(access.writes.map(({ text }) => text)).toEqual([body]);
      expect(Array.from(toasts.children, (toast) => toast.textContent)).toEqual([
        "Saved: picked.md",
        `This file has 2 links with a full path (for example ${path}). A full path can contain your user name or user ID.`,
      ]);
      expect(alert).not.toHaveBeenCalled();
      expect(confirm).not.toHaveBeenCalled();

      vi.advanceTimersByTime(CONFIG.codeView.toastDurationMs);
      expect(toasts.children).toHaveLength(0);
    } finally {
      finishWrite.resolve();
      setToastContainer(null);
      vi.useRealTimers();
    }
  });

  it("AT-FPL-112 should tell only above the previous reported count and start again for a new document", async () => {
    const { access, shown, documents, saveMarkdownDocument } = setup();
    documents.takeDocument(documents.documentOfPaste(first));

    const save = async (text: string) => {
      const steps = fakePorts(shown, access.calls, { body: text });
      await saveMarkdownDocument.save("saveAsRequested", steps);
      const notice = (steps.outcomes.saveFinished.mock.calls[0][0] as SaveResult).makeFullPathNotice?.();
      if (!notice) return undefined;
      saveMarkdownDocument.noteFullPathLinksTold(notice.documentId, notice.count);
      return { count: notice.count, path: notice.path };
    };

    const empty = await save("[relative](img/a.png)");
    const initial = await save(first);
    const repeated = await save(first);
    const grown = await save(body);
    const reduced = await save(first);
    const restored = await save(body);
    documents.takeDocument(documents.documentOfPaste(body));
    const opened = await save(body);

    expect([empty, initial, repeated, grown, reduced, restored, opened]).toEqual([
      undefined,
      { count: 1, path },
      undefined,
      { count: 2, path },
      undefined,
      undefined,
      { count: 2, path },
    ]);
  });

  it("AT-FPL-113 should leave a canceled or failed save eligible for the next successful notice", async () => {
    const { access, shown, documents, saveMarkdownDocument } = setup();
    documents.takeDocument(documents.documentOfPaste(body));
    vi.spyOn(access, "startSavePicker").mockResolvedValueOnce({ failure: "canceled" });
    vi.spyOn(access, "writeFile").mockResolvedValueOnce({ failure: "denied" });
    const canceled = fakePorts(shown, access.calls, { body });
    const failed = fakePorts(shown, access.calls, { body });
    const written = fakePorts(shown, access.calls, { body });

    await saveMarkdownDocument.save("saveAsRequested", canceled);
    await saveMarkdownDocument.save("saveAsRequested", failed);
    await saveMarkdownDocument.save("saveAsRequested", written);

    expect(canceled.outcomes.saveFinished).toHaveBeenCalledWith({
      isApplied: false,
      told: null,
      downloadOffer: { fileName: NAME, start: expect.any(Function), ...COUNTED },
    });
    expect(failed.outcomes.saveFinished).toHaveBeenCalledWith({ isApplied: false, told: { event: "writeFailed", reason: "denied" } });
    expect(written.outcomes.saveFinished).toHaveBeenCalledWith({
      isApplied: true,
      told: savedAs("picked.md"),
      ...COUNTED,
    });
    const notice = (written.outcomes.saveFinished.mock.calls[0][0] as SaveResult).makeFullPathNotice?.();
    expect(notice).toEqual({ documentId: documents.session?.documentId, count: 2, path });
  });

  it("AT-FPL-114 should tell after a direct Markdown download starts", async () => {
    const { access, shown, documents, saveMarkdownDocument } = setup({ canWrite: false });
    documents.takeDocument(documents.documentOfPaste(body));
    const steps = fakePorts(shown, access.calls, { body });
    steps.outcomes.saveFinished.mockImplementation(() => {
      expect(access.downloads).toEqual([{ name: NAME, text: body }]);
    });

    await saveMarkdownDocument.save("saveRequested", steps);
    expect(steps.outcomes.saveFinished).toHaveBeenCalledWith({
      isApplied: false,
      told: { event: "downloadStarted", fileName: NAME },
      ...COUNTED,
    });
    const notice = (steps.outcomes.saveFinished.mock.calls[0][0] as SaveResult).makeFullPathNotice?.();
    expect(notice).toEqual({ documentId: documents.session?.documentId, count: 2, path });
  });

  it("AT-FPL-115 should report an offered download only when it starts and use the offered text", async () => {
    const { access, shown, documents, saveMarkdownDocument } = setup();
    documents.takeDocument(documents.documentOfPaste(body));
    vi.spyOn(access, "startSavePicker").mockResolvedValueOnce({ failure: "canceled" });
    const steps = fakePorts(shown, access.calls, { body });
    await saveMarkdownDocument.save("saveAsRequested", steps);

    const result = steps.outcomes.saveFinished.mock.calls[0][0] as SaveResult;
    expect(result.makeFullPathNotice).toBeUndefined();
    expect(access.downloads).toEqual([]);
    shown.text = "# Later edit";
    result.downloadOffer?.start();
    const notice = result.downloadOffer?.makeFullPathNotice?.();

    expect(access.downloads).toEqual([{ name: NAME, text: body }]);
    expect(notice).toEqual({ documentId: documents.session?.documentId, count: 2, path });
    saveMarkdownDocument.noteFullPathLinksTold(notice!.documentId, notice!.count);

    const written = fakePorts(shown, access.calls, { body });
    await saveMarkdownDocument.save("saveAsRequested", written);
    expect((written.outcomes.saveFinished.mock.calls[0][0] as SaveResult).makeFullPathNotice?.()).toBeNull();
  });

  it("AT-FPL-119 should keep consecutive spaces visible only in the full-path toast", () => {
    const spacedPath = String.raw`C:\my   folder\notes.md`;
    const toasts = document.createElement("div");
    const { saveMarkdownDocument } = setup();
    const saving = new DocumentSaving({
      turn: new EventTurn(),
      saveMarkdownDocument,
      refreshDirtyMark: vi.fn(),
      toast: (message: string) => showToast(message, CONFIG.codeView.toastDurationMs),
    } as unknown as ConstructorParameters<typeof DocumentSaving>[0]);

    setToastContainer(toasts);
    vi.useFakeTimers();
    try {
      saving.saveFinished({
        isApplied: true,
        told: { event: "fileWritten", fileName: "picked.md" },
        makeFullPathNotice: () => ({ documentId: 1, count: 1, path: spacedPath }),
      });
      vi.advanceTimersByTime(20);

      const [saved, example] = toasts.querySelectorAll<HTMLElement>(".toast");
      expect(saved.style.whiteSpace).toBe("");
      expect(example.style.whiteSpace).toBe("break-spaces");
      expect(example.textContent).toContain(spacedPath);
    } finally {
      setToastContainer(null);
      vi.useRealTimers();
    }
  });
});

describe("AT-DLC SaveMarkdownDocument (11-e, INV-33, INV-54)", () => {
  it("AT-DLC-11 should run confirmStart -> getBody -> permission -> commitEdits -> getBody -> execute synchronously at Save with a target", () => {
    const { access, shown, documents, saveMarkdownDocument, writeDocumentFile } = setup({ permission: new Promise(() => {}) });
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n"), "a.md", fakeFileHandle({ name: "a.md" })));
    const execute = vi.spyOn(writeDocumentFile, "execute").mockImplementation(() => (access.calls.push("execute"), new Promise(() => {})));
    const steps = fakePorts(shown, access.calls);
    void saveMarkdownDocument.save("saveRequested", steps);
    expect(access.calls).toEqual(["confirmStart", "getBody", "startPermissionRequest", "commitEdits", "getBody", "execute"]);
    expect(documents.currentSaveOperationState).toBe("writingFile");
    expect(documents.isSaving()).toBe(true);
    const request = execute.mock.calls[0][0];
    const session = documents.session as DocumentSession;
    expect(request.access).toMatchObject({ way: "ownFile", fileHandle: documents.location?.fileHandle });
    expect(request.diskBase).toEqual({ baselineBytes: session.baselineFileBytes, baselineTime: session.baselineLastModified });
    expect([request.fileName, request.contentFor(null)]).toEqual(["a.md", { data: "# Saved\n" }]);
    expect(request.confirmer).toBe(steps.confirm);
  });

  it.each(["saveRequested", "saveAsRequested"] as const)("AT-DLC-37 (INV-44 (8)) should start no access and write nothing at %s when UTF-8 cannot hold the body, and tell its lines", async (event) => {
    const body = "# A\n\nx\ud83d\n";
    const { access, shown, documents, saveMarkdownDocument } = setup();
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n"), "a.md", fakeFileHandle({ name: "a.md" })));
    const steps = fakePorts(shown, access.calls, { body });
    await saveMarkdownDocument.save(event, steps);
    expect(access.calls).toEqual(["confirmStart", "getBody", "commitEdits", "getBody"]);
    expect(steps.outcomes.tellUnencodable.mock.calls).toEqual([["utf-8", [3]]]);
    expect([steps.outcomes.saveFinished.mock.calls.length, documents.currentSaveOperationState]).toEqual([0, "idle"]);
  });

  it("AT-DLC-38 (INV-44 (8)) should start the access after the commit, still in the press, when the open edit takes the lone surrogate away", () => {
    const { access, shown, documents, saveMarkdownDocument } = setup({ permission: new Promise(() => {}) });
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n"), "a.md", fakeFileHandle({ name: "a.md" })));
    const steps = fakePorts(shown, access.calls);
    steps.edits.openTexts.mockReturnValue(["x\ud83d"]);
    void saveMarkdownDocument.save("saveRequested", steps);
    expect(access.calls).toEqual(["confirmStart", "getBody", "commitEdits", "getBody", "startPermissionRequest"]);
    expect([steps.outcomes.tellUnencodable.mock.calls.length, documents.currentSaveOperationState]).toEqual([0, "writingFile"]);
  });

  it("AT-DLC-39 (INV-44 (8-c)) should write nothing and tell the lines when the commit itself makes a character that UTF-8 cannot hold", async () => {
    const { access, shown, documents, saveMarkdownDocument } = setup({ picker: Promise.reject(domError("AbortError")) });
    documents.takeDocument(documents.documentOfPaste("# A\n"));
    const steps = fakePorts(shown, access.calls, { body: "x" });
    steps.edits.commitEdits.mockImplementation((then) => {
      access.calls.push("commitEdits");
      shown.text = "x\ud83d";
      then();
    });
    await saveMarkdownDocument.save("saveRequested", steps);
    expect(access.calls).toEqual(["confirmStart", "getBody", `startSavePicker:${NAME}`, "commitEdits", "getBody"]);
    expect([steps.outcomes.tellUnencodable.mock.calls, steps.outcomes.saveFinished.mock.calls.length, documents.currentSaveOperationState]).toEqual([[["utf-8", [1]]], 0, "idle"]);
  });

  it("AT-DLC-12 should open the save dialog with the name, and take a default target, at Save without a target and at Save as", () => {
    const { access, shown, documents, saveMarkdownDocument, writeDocumentFile } = setup({ picker: new Promise(() => {}) });
    documents.takeDocument(documents.documentOfPaste("# P\n"));
    const execute = vi.spyOn(writeDocumentFile, "execute").mockReturnValue(new Promise(() => {}));
    void saveMarkdownDocument.save("saveRequested", fakePorts(shown, access.calls));
    expect(access.calls[2]).toBe(`startSavePicker:${NAME}`);
    expect(execute.mock.calls[0][0]).toMatchObject({ access: { way: "pickedFile" }, fileName: NAME });

    const other = setup({ picker: new Promise(() => {}) });
    other.documents.takeDocument(other.documents.documentOfFile(loadedMarkdown("# A\n", { lastModified: 1 }), "a.md", fakeFileHandle({ name: "a.md" })));
    const executeAs = vi.spyOn(other.writeDocumentFile, "execute").mockReturnValue(new Promise(() => {}));
    void other.saveMarkdownDocument.save("saveAsRequested", fakePorts(other.shown, other.access.calls));
    expect(other.access.calls).toEqual(["confirmStart", "getBody", "startSavePicker:a.md", "commitEdits", "getBody"]);
    expect(executeAs.mock.calls[0][0]).toMatchObject({ access: { way: "pickedFile" }, fileName: "a.md" });
  });

  it("AT-DLC-13 should start no access without a write API (download inside the use case)", async () => {
    const { access, shown, documents, saveMarkdownDocument } = setup({ canWrite: false });
    documents.takeDocument(documents.documentOfPaste("# P\n"));
    const steps = fakePorts(shown, access.calls);
    await saveMarkdownDocument.save("saveRequested", steps);
    expect(access.calls).toEqual(["confirmStart", "getBody", "commitEdits", "getBody", `startDownload:${NAME}`]);
    expect(steps.outcomes.saveFinished).toHaveBeenCalledWith({ isApplied: false, told: { event: "downloadStarted", fileName: NAME }, ...COUNTED });
    expect(documents.currentSaveOperationState).toBe("idle");
  });

  it("AT-DLC-14 should ignore a save without a session and a press while writing, and call no step", () => {
    const { access, shown, documents, saveMarkdownDocument, writeDocumentFile } = setup({ permission: new Promise(() => {}) });
    const steps = fakePorts(shown, access.calls);
    void saveMarkdownDocument.save("saveRequested", steps);
    expect(access.calls).toEqual([]);
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n", { lastModified: 1 }), "a.md", fakeFileHandle()));
    vi.spyOn(writeDocumentFile, "execute").mockReturnValue(new Promise(() => {}));
    void saveMarkdownDocument.save("saveRequested", fakePorts(shown, access.calls));
    access.calls.length = 0;
    void saveMarkdownDocument.save("saveRequested", steps);
    void saveMarkdownDocument.save("saveAsRequested", steps);
    expect(access.calls).toEqual([]);
    expect(steps.edits.confirmStart).not.toHaveBeenCalled();
  });

  it("AT-DLC-15 should start nothing and stay idle when confirmStart is false (INV-56 Cancel)", async () => {
    const { access, shown, documents, saveMarkdownDocument } = setup();
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n", { lastModified: 1 }), "a.md", fakeFileHandle()));
    const steps = fakePorts(shown, access.calls, { confirm: false });
    await saveMarkdownDocument.save("saveRequested", steps);
    expect(access.calls).toEqual(["confirmStart"]);
    expect(steps.outcomes.saveFinished).not.toHaveBeenCalled();
    expect(documents.currentSaveOperationState).toBe("idle");
  });

  it("AT-DLC-16 should take the new session and target for the same document when saved, and call saveFinished(isApplied, Saved)", async () => {
    const { access, shown, documents, saveMarkdownDocument } = setup({ lastModified: 1000, writtenLastModified: 2000 });
    const handle = fakeFileHandle({ name: "a.md", calls: access.calls });
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n"), "a.md", handle));
    const id = (documents.session as DocumentSession).documentId;
    const location = documents.location;
    const steps = fakePorts(shown, access.calls, { body: "# A2\n" });
    await saveMarkdownDocument.save("saveRequested", steps);
    expect(steps.outcomes.saveFinished).toHaveBeenCalledTimes(1);
    expect(steps.outcomes.saveFinished).toHaveBeenCalledWith({ isApplied: true, told: savedAs("a.md"), ...COUNTED });
    expect((documents.session as DocumentSession).documentId).toBe(id);
    expect((documents.session as DocumentSession).baselineLastModified).toBe(2000);
    expect(documents.isBodyChanged("# A2\n")).toBe(false);
    expect(documents.location).toBe(location);
    expect(documents.currentSaveOperationState).toBe("idle");
  });

  it("AT-DLC-17 should make the picked file the target at Save as", async () => {
    const { access, shown, documents, saveMarkdownDocument } = setup();
    documents.takeDocument(documents.documentOfPaste("# P\n"));
    await saveMarkdownDocument.save("saveAsRequested", fakePorts(shown, access.calls));
    expect((documents.location as DocumentLocation).fileName).toBe("picked.md");
    expect(documents.fileName()).toBe("picked.md");
  });

  // Why: A Reload reads the file while the user can save, and a stale answer would put the text of before the save back into the document.
  it.each(["saveRequested", "saveAsRequested"] as const)("AT-DLC-40 (INV-21) should make a Reload stale that still reads when %s ends", async (event) => {
    const { access, shown, documents, saveMarkdownDocument } = setup();
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n"), "a.md", fakeFileHandle({ name: "a.md" })));
    const target = documents.reloadTarget() as ReloadTarget;
    expect(documents.isStale(target)).toBe(false);
    await saveMarkdownDocument.save(event, fakePorts(shown, access.calls));
    expect(access.writes).toHaveLength(1);
    expect(documents.isStale(target)).toBe(true);
  });

  it("AT-DLC-18 (INV-54) should change nothing at the outcome of another document, but still tell it", async () => {
    const permission = deferred<string>();
    const { access, shown, documents, saveMarkdownDocument } = setup({ permission: permission.promise });
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n"), "a.md", fakeFileHandle({ name: "a.md" })));
    const steps = fakePorts(shown, access.calls);
    const saving = saveMarkdownDocument.save("saveRequested", steps);
    // Why: The document is rebuilt meanwhile, which the UI refuses while writing (white box here).
    documents.takeDocument(documents.documentOfPaste("# Other\n"));
    const other = documents.session;
    permission.resolve("granted");
    await saving;
    expect(documents.session).toBe(other);
    expect(documents.location).toBeNull();
    expect(steps.outcomes.saveFinished).toHaveBeenCalledWith({ isApplied: false, told: savedAs("a.md"), ...COUNTED });
  });

  it("AT-DLC-19 should end as failed with saveFailed and go back to idle when a use case throws", async () => {
    const { access, shown, documents, saveMarkdownDocument, writeDocumentFile } = setup();
    vi.spyOn(console, "error").mockImplementation(() => {});
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n"), "a.md", fakeFileHandle()));
    const session = documents.session;
    vi.spyOn(writeDocumentFile, "execute").mockRejectedValue(new Error("boom"));
    const steps = fakePorts(shown, access.calls);
    await saveMarkdownDocument.save("saveRequested", steps);
    expect(steps.outcomes.saveFinished).toHaveBeenCalledWith({ isApplied: false, told: FAILED });
    expect(documents.session).toBe(session);
    expect(documents.currentSaveOperationState).toBe("idle");
  });

  it("AT-DLC-20 (INV-108) should give no message and apply nothing when canceled, and pass on the download offer of the save dialog's AbortError", async () => {
    const picker = Promise.reject(domError("AbortError"));
    picker.catch(() => {});
    const { access, shown, documents, saveMarkdownDocument } = setup({ picker });
    documents.takeDocument(documents.documentOfPaste("# P\n"));
    const steps = fakePorts(shown, access.calls);
    await saveMarkdownDocument.save("saveAsRequested", steps);
    expect(steps.outcomes.saveFinished).toHaveBeenCalledWith({ isApplied: false, told: null, downloadOffer: { fileName: NAME, start: expect.any(Function), ...COUNTED } });
    expect(documents.currentSaveOperationState).toBe("idle");
    expect(access.downloads).toEqual([]);
    steps.outcomes.saveFinished.mock.calls[0][0].downloadOffer.start();
    expect(access.downloads).toEqual([{ name: NAME, text: "# Saved\n" }]);
  });

  it("AT-DLC-24 (INV-108) should end as canceled without a download offer when the overwrite question is answered Cancel", async () => {
    const { access, shown, documents, saveMarkdownDocument } = setup();
    const changed = fakeFileHandle({ name: "doc.md", content: ["# Changed in another app\n"], lastModified: 5000 });
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n", { bytes: utf8("# A\n") }), "doc.md", changed));
    const steps = fakePorts(shown, access.calls);
    steps.confirm.confirmOverwrite.mockResolvedValue(false);
    await saveMarkdownDocument.save("saveRequested", steps);
    expect(steps.confirm.confirmOverwrite).toHaveBeenCalledTimes(1);
    expect(steps.outcomes.saveFinished).toHaveBeenCalledWith({ isApplied: false, told: null });
  });

  it.each(["fileWritten", "downloadStarted", "writeFailed", "saveCanceled"] as const)("AT-DLC-21 should tell nothing and change nothing when %s comes after the save ended", async (event) => {
    const { access, shown, documents, saveMarkdownDocument, writeDocumentFile, oneSave } = setup();
    documents.takeDocument(documents.documentOfPaste("# P\n"));
    const session = documents.session as DocumentSession;
    vi.spyOn(writeDocumentFile, "execute").mockResolvedValue(outcomeOf(event));
    const steps = fakePorts(shown, access.calls);
    const saving = saveMarkdownDocument.save("saveRequested", steps);
    oneSave.dispatch("writeFailed"); // Why: The page never ends a save from outside (white box here).
    await saving;
    expect(steps.outcomes.saveFinished).not.toHaveBeenCalled();
    expect(documents.session).toBe(session);
    expect(documents.currentSaveOperationState).toBe("idle");
  });

  it("AT-DLC-28 (11-e) should stay in preparing up to the text that is written, so that a press in a step before starts nothing", () => {
    const { access, shown, documents, saveMarkdownDocument, writeDocumentFile } = setup({ permission: new Promise(() => {}) });
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n"), "a.md", fakeFileHandle({ name: "a.md" })));
    const execute = vi.spyOn(writeDocumentFile, "execute").mockReturnValue(new Promise(() => {}));
    const seen: string[] = [];
    const steps = fakePorts(shown, access.calls);
    const note = () => {
      seen.push(documents.currentSaveOperationState);
      void saveMarkdownDocument.save("saveAsRequested", fakePorts(shown, access.calls));
    };
    steps.edits.confirmStart.mockImplementation(() => (note(), true));
    steps.edits.commitEdits.mockImplementation((then) => {
      note();
      then();
    });
    shown.getBody.mockImplementation(() => (note(), "# Saved\n"));
    void saveMarkdownDocument.save("saveRequested", steps);
    expect(seen).toEqual(["preparing", "preparing", "preparing", "preparing"]);
    expect(documents.currentSaveOperationState).toBe("writingFile");
    expect(access.calls).toEqual(["startPermissionRequest"]);
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it.each<[string, (steps: ReturnType<typeof fakePorts>, shown: ReturnType<typeof setup>["shown"], fail: () => never) => void]>([
    ["confirmStart", (steps, _shown, fail) => steps.edits.confirmStart.mockImplementation(fail)],
    ["openTexts", (steps, _shown, fail) => steps.edits.openTexts.mockImplementation(fail)],
    ["commitEdits", (steps, _shown, fail) => steps.edits.commitEdits.mockImplementation(fail)],
    ["getBody before the commit", (_steps, shown, fail) => shown.getBody.mockImplementationOnce(fail)],
    ["getBody after the commit", (_steps, shown, fail) => shown.getBody.mockReturnValueOnce("# Saved\n").mockImplementationOnce(fail)],
  ])("AT-DLC-29 (11-e) should write nothing, tell and log saveFailed, and let the next save work when %s throws while the save is prepared", async (_step, breakIt) => {
    const { access, shown, documents, saveMarkdownDocument } = setup();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n"), "a.md", fakeFileHandle({ name: "a.md" })));
    const session = documents.session as DocumentSession;
    const steps = fakePorts(shown, access.calls);
    breakIt(steps, shown, () => {
      throw new RangeError("the text of the document");
    });
    await saveMarkdownDocument.save("saveRequested", steps);
    expect(error.mock.calls).toEqual([[`Saving document ${session.documentId} failed:`, "RangeError"]]);
    expect(steps.outcomes.saveFinished.mock.calls).toEqual([[{ isApplied: false, told: FAILED }]]);
    expect(access.writes).toEqual([]);
    expect([documents.session, documents.currentSaveOperationState]).toEqual([session, "idle"]);
    const again = fakePorts(shown, access.calls);
    await saveMarkdownDocument.save("saveRequested", again);
    expect(again.outcomes.saveFinished).toHaveBeenCalledWith({ isApplied: true, told: savedAs("a.md"), ...COUNTED });
  });

  it.each<[string, (picker: { resolve: (handle: FileSystemFileHandle) => void; reject: (error: Error) => void }) => void]>([
    ["cancels it: no unhandled rejection", ({ reject }) => reject(domError("AbortError"))],
    ["picks a file: nothing is written", ({ resolve }) => resolve(fakeFileHandle({ name: "picked.md" }))],
  ])("AT-DLC-30 (11-e) should write nothing and leave no unhandled rejection when a step throws while the save dialog is open, and the user then %s", async (_name, answer) => {
    const picker = deferred<FileSystemFileHandle>();
    const { access, shown, documents, saveMarkdownDocument } = setup({ picker: picker.promise });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    documents.takeDocument(documents.documentOfPaste("# P\n"));
    const steps = fakePorts(shown, access.calls);
    steps.edits.commitEdits.mockImplementation(() => {
      throw new Error("commit failed");
    });
    await saveMarkdownDocument.save("saveAsRequested", steps).catch(() => {});
    answer(picker);
    await new Promise((resolve) => setTimeout(resolve));
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
    expect([access.writes, documents.location, documents.currentSaveOperationState]).toEqual([[], null, "idle"]);
  });

  it.each(["saveRequested", "saveAsRequested"] as const)("AT-DLC-31 (INV-24) should tell Saved, leave the document unsaved and log the error when a step after the written file throws, for %s", async (event) => {
    const { access, shown, documents, saveMarkdownDocument } = setup();
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n"), "a.md", fakeFileHandle({ name: "a.md" })));
    const session = documents.session as DocumentSession;
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(Object.getPrototypeOf(session) as DocumentSession, "withSaved").mockImplementation(() => {
      throw new RangeError("the text of the document");
    });
    const steps = fakePorts(shown, access.calls, { body: "# B\n" });
    await saveMarkdownDocument.save(event, steps);
    expect(access.writes).toHaveLength(1);
    expect(steps.outcomes.saveFinished.mock.calls).toEqual([[{ isApplied: true, told: savedAs(event === "saveRequested" ? "a.md" : "picked.md"), ...COUNTED }]]);
    expect(error.mock.calls).toEqual([[`Taking the written text of document ${session.documentId} as the base failed:`, "RangeError"]]);
    expect([documents.isBodyChanged("# B\n"), documents.isBodyChanged("# A\n"), documents.currentSaveOperationState]).toEqual([true, true, "idle"]);
  });

  it.each(["saveRequested", "saveAsRequested"] as const)("AT-DLC-35 (INV-24 (2)) should take the written file as the base of the next checks when the written text could not be the base, so that the next save asks nothing, after %s", async (event) => {
    const { access, shown, documents, saveMarkdownDocument } = setup({ picker: Promise.resolve(fakeFileHandle({ name: "picked.md" })) });
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n", { bytes: utf8("# A\n") }), "a.md", fakeFileHandle({ name: "a.md", content: ["# A\n"] })));
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(Object.getPrototypeOf(documents.session) as DocumentSession, "withSaved").mockImplementationOnce(() => {
      throw new RangeError("the text of the document");
    });
    await saveMarkdownDocument.save(event, fakePorts(shown, access.calls, { body: "# B\n" }));
    expect(documents.session?.baselineFileBytes).toEqual(utf8("# B\n"));
    const again = fakePorts(shown, access.calls, { body: "# C\n" });
    await saveMarkdownDocument.save("saveRequested", again);
    expect(again.confirm.confirmOverwrite).not.toHaveBeenCalled();
    expect(access.writes.map(({ text }) => text)).toEqual(["# B\n", "# C\n"]);
    expect([documents.isBodyChanged("# C\n"), documents.isBodyChanged("# B\n")]).toEqual([false, true]);
  });

  it.each([
    ["the bytes written could not be made", (fail: () => never) => {
      const encode = vi.fn(fail);
      vi.stubGlobal("TextEncoder", class { encode = encode; });
      return encode;
    }],
    ["the written file could not be the base", (fail: () => never) => vi.spyOn(DocumentSession.prototype, "withWrittenFile").mockImplementationOnce(fail)],
  ])("AT-DLC-36 (INV-24 (2-b), INV-111 (3-b)) should tell at the next save that the file cannot be checked, not that another app wrote it, when %s", async (_name, breakIt) => {
    const { access, shown, documents, saveMarkdownDocument } = setup();
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n", { bytes: utf8("# A\n") }), "a.md", fakeFileHandle({ name: "a.md", content: ["# A\n"] })));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const breaking = breakIt(() => {
      throw new RangeError("the text of the document");
    });
    const first = fakePorts(shown, access.calls, { body: "# B\n" });
    await saveMarkdownDocument.save("saveRequested", first);
    vi.unstubAllGlobals();
    expect(breaking).toHaveBeenCalled();
    expect(first.outcomes.saveFinished).toHaveBeenCalledWith({ isApplied: true, told: savedAs("a.md"), ...COUNTED });
    expect(["# A\n", "# B\n"].map((body) => documents.isBodyChanged(body))).toEqual([true, true]);
    expect(documents.session?.baselineFileBytes).toBeNull();
    const again = fakePorts(shown, access.calls, { body: "# C\n" });
    await saveMarkdownDocument.save("saveRequested", again);
    expect(again.confirm.confirmOverwrite.mock.calls.map(([facts]) => (facts as { reason: string }).reason)).toEqual(["unreadable"]);
  });
});

describe("AT-DLC-34 an end of a save that throws (11-e, INV-54)", () => {
  /** Summary: The table shall hold where the end of a save can throw: while the document of the written file is made, when the save still goes on, and while the document takes it, when the save ended already. */
  const PLACES: [string, (documents: HoldMarkdownDocument) => void][] = [
    ["before the save ended", (documents) => {
      vi.spyOn(Object.getPrototypeOf(documents.session) as DocumentSession, "withSaved").mockImplementationOnce(() => {
        throw new RangeError("mistake in the program");
      });
      vi.spyOn(console, "error").mockImplementationOnce(() => {
        throw new RangeError("console replaced");
      });
    }],
    ["after the save ended", (documents) => {
      vi.spyOn(documents, "takeDocument").mockImplementationOnce(() => {
        throw new RangeError("mistake in the program");
      });
    }],
  ];

  it.each(PLACES.flatMap(([place, breakIt]) => (["saveRequested", "saveAsRequested"] as const).map((event) => [place, event, breakIt] as const)))("AT-DLC-34 should end the save when its end throws %s, tell that the file was written, leave the document unsaved, and let the next Save work at %s", async (_place, event, breakIt) => {
    const { access, shown, documents, saveMarkdownDocument } = setup();
    vi.spyOn(console, "error").mockImplementation(() => {});
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n"), "a.md", fakeFileHandle({ name: "a.md" })));
    const steps = fakePorts(shown, access.calls);
    breakIt(documents);
    await saveMarkdownDocument.save(event, steps);
    const name = event === "saveRequested" ? "a.md" : "picked.md";
    expect([documents.currentSaveOperationState, steps.outcomes.saveFinished.mock.calls]).toEqual(["idle", [[{ isApplied: false, told: savedAs(name), ...COUNTED }]]]);
    expect(documents.isBodyChanged("# Saved\n")).toBe(true);
    await saveMarkdownDocument.save(event, steps);
    expect(steps.outcomes.saveFinished.mock.calls[1][0].isApplied).toBe(true);
  });

  it.each(PLACES)("AT-DLC-34b (INV-89 (10-f)) should tell too that a file read in another encoding was written in UTF-8, when the end throws %s", async (_place, breakIt) => {
    const { access, shown, documents, saveMarkdownDocument } = setup();
    vi.spyOn(console, "error").mockImplementation(() => {});
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n", { encoding: "shift_jis" }), "a.md", fakeFileHandle({ name: "a.md" })));
    const steps = fakePorts(shown, access.calls);
    breakIt(documents);
    await saveMarkdownDocument.save("saveRequested", steps);
    expect(steps.outcomes.saveFinished.mock.calls).toEqual([[{ isApplied: false, told: savedAs("a.md"), ...COUNTED, isMadeUtf8: true }]]);
  });
});

describe("AT-DLC-41 a console that throws at every line (11-e, INV-54)", () => {
  it.each<[string, { event: string; reason?: string; fileName?: string }, (made: ReturnType<typeof setup>) => void]>([
    ["the write throws", FAILED, ({ writeDocumentFile }) => vi.spyOn(writeDocumentFile, "execute").mockRejectedValueOnce(new Error("boom"))],
    ["the commit throws", FAILED, ({ shown }) => shown.getBody.mockReturnValueOnce("# Saved\n").mockImplementationOnce(() => { throw new Error("boom"); })],
    ["the written text cannot be the base", savedAs("a.md"), ({ documents }) => vi.spyOn(Object.getPrototypeOf(documents.session) as DocumentSession, "withSaved").mockImplementationOnce(() => { throw new RangeError("boom"); })],
  ])("AT-DLC-41 should end the save, tell once how it ended, and let the next Save work when %s", async (_name, told, breakIt) => {
    const made = setup();
    const { access, shown, documents, saveMarkdownDocument } = made;
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n"), "a.md", fakeFileHandle({ name: "a.md" })));
    const heard = vi.spyOn(console, "error").mockImplementation(() => { throw new Error("console replaced"); });
    const steps = fakePorts(shown, access.calls);
    breakIt(made);
    await expect(saveMarkdownDocument.save("saveRequested", steps)).rejects.toThrow("console replaced");
    expect(heard).toHaveBeenCalled();
    expect([documents.currentSaveOperationState, steps.outcomes.saveFinished.mock.calls]).toEqual(["idle", [[{ isApplied: false, told, ...(told.event === "fileWritten" ? COUNTED : {}) }]]]);
    await saveMarkdownDocument.save("saveRequested", steps);
    expect(steps.outcomes.saveFinished.mock.calls[1][0]).toEqual({ isApplied: true, told: savedAs("a.md"), ...COUNTED });
  });
});

describe("AT-DLC-32 a body of another document (INV-55)", () => {
  it.each(["saveRequested", "saveAsRequested"] as const)("AT-DLC-32 should write nothing at %s and end as failed, and save again once the body is the session's", async (event) => {
    const { access, shown, documents, saveMarkdownDocument } = setup();
    vi.spyOn(console, "error").mockImplementation(() => {});
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n"), "a.md", fakeFileHandle({ name: "a.md" })));
    const steps = fakePorts(shown, access.calls);
    shown.getDocumentId.mockReturnValueOnce(null);
    await saveMarkdownDocument.save(event, steps);
    expect([access.writes, steps.outcomes.saveFinished.mock.calls, documents.currentSaveOperationState]).toEqual([[], [[{ isApplied: false, told: FAILED }]], "idle"]);
    await saveMarkdownDocument.save(event, steps);
    expect(access.writes).toHaveLength(1);
  });

});
