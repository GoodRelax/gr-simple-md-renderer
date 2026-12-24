import { describe, it, expect, vi, afterEach } from "vitest";
import DocumentLifecycle from "../js/classes/DocumentLifecycle.ts";
import RunOneSave from "../js/classes/RunOneSave.ts";
import SaveDocument from "../js/classes/SaveDocument.ts";
import SaveDocumentAs from "../js/classes/SaveDocumentAs.ts";
import { CONFIG } from "../js/config.ts";
import { fakeFileAccess, fakeFileHandle, loadedMarkdown, deferred, domError } from "./helpers/fakeFs.ts";
import DocumentSession from "../js/classes/DocumentSession.ts";
import type DocumentLocation from "../js/classes/DocumentLocation.ts";
import type MarkdownFileAccess from "../js/classes/MarkdownFileAccess.ts";
import type { ReloadTarget } from "../js/classes/DocumentLifecycle.ts";
import type { DiskTarget } from "../js/savingPorts.ts";

// Spec: 5.14.11, 11-e, INV-54, INV-55.
// Why: The UI steps of a save are a fake SaveSteps that records its calls, so the lifecycle runs without the UI.

const M = CONFIG.messages.edit;
const NAME = CONFIG.edit.defaultFileName;
const utf8 = (text: string) => new TextEncoder().encode(text);

afterEach(() => {
  vi.restoreAllMocks();
});

function setup(opts = {}) {
  const access = fakeFileAccess(opts);
  const oneSave = new RunOneSave();
  const saveDocumentAs = new SaveDocumentAs(access, M, NAME);
  const documents = new DocumentLifecycle(access, {
    saveDocument: new SaveDocument(access, saveDocumentAs, M),
    saveDocumentAs,
    oneSave,
    messages: M,
    defaultFileName: NAME,
  });
  return { access, documents, oneSave };
}

/** Summary: The function shall bring the save to writing, as a save that waits for the disk. */
function startWriting(oneSave: RunOneSave) {
  oneSave.dispatch("saveRequested");
  oneSave.dispatch("editsCommitted");
}

/**
 * Summary: The function shall return a fake SaveSteps whose every call goes into `calls`.
 * Why: The file access shares `calls`, so one list holds the order of all.
 */
function fakeSteps(documents: DocumentLifecycle, calls: string[], { confirm = true, body = "# Saved\n" } = {}) {
  return {
    getDocumentId: () => documents.session?.documentId ?? null,
    confirmStart: vi.fn(() => (calls.push("confirmStart"), confirm)),
    confirmLossyWrite: vi.fn(() => true),
    commitEdits: vi.fn((then: () => void) => {
      calls.push("commitEdits");
      then();
    }),
    getBody: vi.fn(() => (calls.push("getBody"), body)),
    textsToSave: () => [body],
    tellUnwritable: vi.fn(),
    confirmer: { confirmOverwrite: vi.fn().mockResolvedValue(true) },
    onFinished: vi.fn(),
  };
}

const loaded = (text: string, { bom = false, lastModified = 7000 } = {}) => loadedMarkdown(text, { hasBom: bom, lastModified });

describe("AT-DLC DocumentLifecycle: the rows of 5.14.11", () => {
  it("AT-DLC-01 should have no session and no target, be idle, and give the default name when new", () => {
    const { documents } = setup();
    expect(documents.session).toBeNull();
    expect(documents.location).toBeNull();
    expect(documents.hasSession()).toBe(false);
    expect(documents.currentSaveOperationState).toBe("idle");
    expect(documents.isSaving()).toBe(false);
    expect(documents.fileName()).toBe(NAME);
    expect(documents.isBodyChanged("anything")).toBe(false);
  });

  it("AT-DLC-02 should take the text of a dropped .md from fromFile (wrapper, line ending, BOM), and the file's name and handle", () => {
    const { documents } = setup();
    const handle = fakeFileHandle({ name: "a.md" });
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("```markdown\r\n# A\r\n```", { hasBom: true, lastModified: 5000 }), "a.md", handle));
    const s = documents.session as DocumentSession;
    expect(s.getBaselineBodyText()).toBe("# A");
    expect(s.wrapperPrefix).toBe("```markdown\n");
    expect(s.lineEnding).toBe("\r\n");
    expect(s.hasBom).toBe(true);
    expect(s.baselineLastModified).toBe(5000);
    expect((documents.location as DocumentLocation).fileName).toBe("a.md");
    expect((documents.location as DocumentLocation).fileHandle).toBe(handle);
    expect(documents.fileName()).toBe("a.md");
    expect(documents.isBodyChanged("# A")).toBe(false);
    expect(documents.isBodyChanged("# B")).toBe(true);
  });

  it("AT-DLC-03 should make a new session at Reload (BOM and line ending read again), with the same target value", () => {
    const { documents } = setup();
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n"), "a.md", fakeFileHandle({ name: "a.md" })));
    const location = documents.location;
    const oldId = (documents.session as DocumentSession).documentId;
    documents.takeDocument(documents.documentOfReload(loaded("# B\r\n", { bom: true, lastModified: 7000 })));
    expect((documents.session as DocumentSession).documentId).toBeGreaterThan(oldId);
    expect((documents.session as DocumentSession).getBaselineBodyText()).toBe("# B\n");
    expect((documents.session as DocumentSession).hasBom).toBe(true);
    expect((documents.session as DocumentSession).lineEnding).toBe("\r\n");
    expect((documents.session as DocumentSession).baselineLastModified).toBe(7000);
    expect(documents.location).toBe(location);
  });

  it("AT-DLC-04 should take a paste, an initial render and an empty document from fromPastedText, with no target", () => {
    const { documents } = setup();
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n"), "a.md", null));
    documents.takeDocument(documents.documentOfPaste("# P\n"));
    expect((documents.session as DocumentSession).getBaselineBodyText()).toBe("# P\n");
    expect((documents.session as DocumentSession).lineEnding).toBe("\n");
    expect((documents.session as DocumentSession).hasBom).toBe(false);
    expect((documents.session as DocumentSession).baselineLastModified).toBeNull();
    expect(documents.location).toBeNull();
    expect(documents.fileName()).toBe(NAME);
    documents.takeDocument(documents.documentOfPaste(""));
    expect((documents.session as DocumentSession).getBaselineBodyText()).toBe("");
  });

  it("AT-DLC-05 should have no session and no target, and no change, after Clear or a drop that is no .md", () => {
    const { documents } = setup();
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n"), "a.md", null));
    documents.takeDocument(null);
    expect(documents.session).toBeNull();
    expect(documents.location).toBeNull();
    expect(documents.isBodyChanged("# other")).toBe(false);
  });

  it("AT-DLC-06 should use one document id counter for every rebuild, always increasing", () => {
    const { documents } = setup();
    const ids = [];
    documents.takeDocument(documents.documentOfPaste("a"));
    ids.push((documents.session as DocumentSession).documentId);
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("b", { lastModified: 1 }), "b.md", null));
    ids.push((documents.session as DocumentSession).documentId);
    documents.takeDocument(documents.documentOfReload(loaded("c")));
    ids.push((documents.session as DocumentSession).documentId);
    documents.takeDocument(null);
    documents.takeDocument(documents.documentOfPaste(""));
    ids.push((documents.session as DocumentSession).documentId);
    expect(ids).toEqual([1, 2, 3, 4]);
  });
});

describe("AT-DLC Reload: reloadTarget / readFile / isStale (INV-21 Reload order: read first)", () => {
  it("AT-DLC-07 should give null in reloadTarget without a target or its handle, and else the target and the session", () => {
    const { documents } = setup();
    expect(documents.reloadTarget()).toBeNull();
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n", { lastModified: 1 }), "a.md", null));
    expect(documents.reloadTarget()).toBeNull();
    const handle = fakeFileHandle({ name: "b.md" });
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# B\n", { lastModified: 1 }), "b.md", handle));
    expect(documents.reloadTarget()).toEqual({ location: documents.location, session: documents.session });
    expect((documents.reloadTarget() as ReloadTarget).location.fileHandle).toBe(handle);
  });

  it("AT-DLC-08 (INV-18) should return the file access's promise from readFile as it is, with the open check passed on, and reject it at a read error while the session stays", async () => {
    const { access, documents } = setup();
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n", { lastModified: 1 }), "a.md", fakeFileHandle({ getFileError: domError("NotReadableError") })));
    const session = documents.session;
    const gate = deferred<Awaited<ReturnType<MarkdownFileAccess["readFile"]>>>();
    const spy = vi.spyOn(access, "readFile").mockReturnValue(gate.promise);
    const target = documents.reloadTarget() as ReloadTarget;
    const check = () => undefined;
    expect(documents.readFile(target, check)).toBe(gate.promise); // Why: No await may lie in between, so that the caller waits one step only.
    expect(spy).toHaveBeenCalledWith(target.location.fileHandle, check);
    spy.mockRestore();
    await expect(documents.readFile(target)).rejects.toThrow();
    expect(documents.session).toBe(session);
  });

  it("AT-DLC-09 should read the file's bytes and time, be not stale when nothing changed, and replace nothing yet", async () => {
    const { documents } = setup();
    const handle = fakeFileHandle({ content: ["# New\n"], lastModified: 9000 });
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n", { lastModified: 1 }), "a.md", handle));
    const session = documents.session;
    const target = documents.reloadTarget() as ReloadTarget;
    const read = await documents.readFile(target);
    expect(new TextDecoder().decode(read.bytes)).toBe("# New\n");
    expect(read.lastModified).toBe(9000);
    expect(documents.isStale(target)).toBe(false);
    expect(documents.session).toBe(session);
  });

  it.each([
    ["the document was rebuilt", (d: DocumentLifecycle) => d.takeDocument(d.documentOfPaste("# P\n"))],
    ["the document was cleared", (d: DocumentLifecycle) => d.takeDocument(null)],
    ["another file was dropped", (d: DocumentLifecycle) => d.takeDocument(d.documentOfFile(loadedMarkdown("# B\n", { lastModified: 1 }), "b.md", fakeFileHandle()))],
    ["another Reload finished (same target, new id)", (d: DocumentLifecycle) => d.takeDocument(d.documentOfReload(loaded("# R\n")))],
    [
      "a Save finished in the same file",
      (d: DocumentLifecycle, oneSave: RunOneSave) => {
        startWriting(oneSave);
        const session = d.session as DocumentSession;
        d.finishSave({ status: "saved", documentId: session.documentId, session: session.withSaved("# Y\n", 2, new Uint8Array()), location: d.location as DocumentLocation, message: "m" });
      },
    ],
    [
      "the save target changed (a Save as finished; white box: its state)",
      (d: DocumentLifecycle, oneSave: RunOneSave) => {
        startWriting(oneSave);
        d.finishSave({ status: "saved", documentId: (d.session as DocumentSession).documentId, session: d.session as DocumentSession, location: { fileName: "x.md" } as DocumentLocation, message: "m" });
      },
    ],
  ] as [name: string, change: (d: DocumentLifecycle, oneSave: RunOneSave) => void][])("AT-DLC-10 should be stale when %s while the file was read", async (_name, change) => {
    const { access, documents, oneSave } = setup();
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n", { lastModified: 1 }), "a.md", fakeFileHandle()));
    const gate = deferred<Awaited<ReturnType<MarkdownFileAccess["readFile"]>>>();
    vi.spyOn(access, "readFile").mockReturnValue(gate.promise);
    const target = documents.reloadTarget() as ReloadTarget;
    const reading = documents.readFile(target);
    change(documents, oneSave);
    gate.resolve(loaded("# X\n") as Awaited<ReturnType<MarkdownFileAccess["readFile"]>>);
    await reading;
    expect(documents.isStale(target)).toBe(true);
  });
});

describe("AT-DLC save (11-e, INV-33, INV-54)", () => {
  it("AT-DLC-11 should run confirmStart -> permission -> commitEdits -> getBody -> execute synchronously at Save with a target", () => {
    const { access, documents } = setup({ permission: new Promise(() => {}) });
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n"), "a.md", fakeFileHandle({ name: "a.md" })));
    const execute = vi.spyOn(documents.saveDocument, "execute").mockImplementation(() => (access.calls.push("execute"), new Promise(() => {})));
    const steps = fakeSteps(documents, access.calls);
    void documents.save("saveRequested", steps);
    expect(access.calls).toEqual(["confirmStart", "startPermissionRequest", "commitEdits", "getBody", "execute"]);
    expect(documents.currentSaveOperationState).toBe("writingFile");
    expect(documents.isSaving()).toBe(true);
    const request = execute.mock.calls[0][0];
    expect(request.session).toBe(documents.session);
    expect(request.location).toBe(documents.location);
    expect(request.bodyText).toBe("# Saved\n");
    expect(request.confirmer).toBe(steps.confirmer);
  });

  it.each(["saveRequested", "saveAsRequested"] as const)("AT-DLC-37 (INV-44 (8)) should start no access and write nothing at %s when UTF-8 cannot hold the body, and tell its lines", async (event) => {
    const body = "# A\n\nx\ud83d\n";
    const { access, documents } = setup();
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n"), "a.md", fakeFileHandle({ name: "a.md" })));
    const steps = fakeSteps(documents, access.calls, { body });
    await documents.save(event, steps);
    expect(access.calls).toEqual(["confirmStart", "commitEdits", "getBody"]);
    expect(steps.tellUnwritable.mock.calls).toEqual([[[3]]]);
    expect([steps.onFinished.mock.calls.length, documents.currentSaveOperationState]).toEqual([0, "idle"]);
  });

  it("AT-DLC-38 (INV-44 (8)) should start the access after the commit, still in the press, when the open edit takes the lone surrogate away", () => {
    const { access, documents } = setup({ permission: new Promise(() => {}) });
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n"), "a.md", fakeFileHandle({ name: "a.md" })));
    const steps = { ...fakeSteps(documents, access.calls), textsToSave: () => ["x\ud83d", "x"] };
    void documents.save("saveRequested", steps);
    expect(access.calls).toEqual(["confirmStart", "commitEdits", "getBody", "startPermissionRequest"]);
    expect([steps.tellUnwritable.mock.calls.length, documents.currentSaveOperationState]).toEqual([0, "writingFile"]);
  });

  it("AT-DLC-39 (INV-44 (8-c)) should write nothing and tell the lines when the commit itself makes a character that UTF-8 cannot hold", async () => {
    const { access, documents } = setup({ picker: Promise.reject(domError("AbortError")) });
    documents.takeDocument(documents.documentOfPaste("# A\n"));
    const steps = { ...fakeSteps(documents, access.calls, { body: "x\ud83d" }), textsToSave: () => ["x"] };
    await documents.save("saveRequested", steps);
    expect(access.calls).toEqual(["confirmStart", `startSavePicker:${NAME}`, "commitEdits", "getBody"]);
    expect([steps.tellUnwritable.mock.calls, steps.onFinished.mock.calls.length, documents.currentSaveOperationState]).toEqual([[[[1]]], 0, "idle"]);
  });

  it("AT-DLC-12 should open the save dialog with the name, and take a default target, at Save without a target and at Save as", () => {
    const { access, documents } = setup({ picker: new Promise(() => {}) });
    documents.takeDocument(documents.documentOfPaste("# P\n"));
    const execute = vi.spyOn(documents.saveDocument, "execute").mockReturnValue(new Promise(() => {}));
    void documents.save("saveRequested", fakeSteps(documents, access.calls));
    expect(access.calls[1]).toBe(`startSavePicker:${NAME}`);
    expect(execute.mock.calls[0][0].location.fileName).toBe(NAME);
    expect(execute.mock.calls[0][0].location.fileHandle).toBeNull();

    const other = setup({ picker: new Promise(() => {}) });
    other.documents.takeDocument(other.documents.documentOfFile(loadedMarkdown("# A\n", { lastModified: 1 }), "a.md", fakeFileHandle({ name: "a.md" })));
    const executeAs = vi.spyOn(other.documents.saveDocumentAs, "execute").mockReturnValue(new Promise(() => {}));
    void other.documents.save("saveAsRequested", fakeSteps(other.documents, other.access.calls));
    expect(other.access.calls).toEqual(["confirmStart", "startSavePicker:a.md", "commitEdits", "getBody"]);
    expect(executeAs).toHaveBeenCalledTimes(1);
  });

  it("AT-DLC-13 should start no access without a write API (download inside the use case)", async () => {
    const { access, documents } = setup({ canWrite: false });
    documents.takeDocument(documents.documentOfPaste("# P\n"));
    const steps = fakeSteps(documents, access.calls);
    await documents.save("saveRequested", steps);
    expect(access.calls).toEqual(["confirmStart", "commitEdits", "getBody", `startDownload:${NAME}`]);
    expect(steps.onFinished).toHaveBeenCalledWith({ isApplied: false, message: M.downloadStarted(NAME) });
    expect(documents.currentSaveOperationState).toBe("idle");
  });

  it("AT-DLC-14 should ignore a save without a session and a press while writing, and call no step", () => {
    const { access, documents } = setup({ permission: new Promise(() => {}) });
    const steps = fakeSteps(documents, access.calls);
    void documents.save("saveRequested", steps);
    expect(access.calls).toEqual([]);
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n", { lastModified: 1 }), "a.md", fakeFileHandle()));
    vi.spyOn(documents.saveDocument, "execute").mockReturnValue(new Promise(() => {}));
    void documents.save("saveRequested", fakeSteps(documents, access.calls));
    access.calls.length = 0;
    void documents.save("saveRequested", steps);
    void documents.save("saveAsRequested", steps);
    expect(access.calls).toEqual([]);
    expect(steps.confirmStart).not.toHaveBeenCalled();
  });

  it("AT-DLC-15 should start nothing and stay idle when confirmStart is false (INV-56 Cancel)", async () => {
    const { access, documents } = setup();
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n", { lastModified: 1 }), "a.md", fakeFileHandle()));
    const steps = fakeSteps(documents, access.calls, { confirm: false });
    await documents.save("saveRequested", steps);
    expect(access.calls).toEqual(["confirmStart"]);
    expect(steps.onFinished).not.toHaveBeenCalled();
    expect(documents.currentSaveOperationState).toBe("idle");
  });

  it("AT-DLC-16 should take the new session and target for the same document when saved, and call onFinished(isApplied, Saved)", async () => {
    const { access, documents } = setup({ lastModified: 1000, writtenLastModified: 2000 });
    const handle = fakeFileHandle({ name: "a.md", calls: access.calls });
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n"), "a.md", handle));
    const id = (documents.session as DocumentSession).documentId;
    const location = documents.location;
    const steps = fakeSteps(documents, access.calls, { body: "# A2\n" });
    await documents.save("saveRequested", steps);
    expect(steps.onFinished).toHaveBeenCalledTimes(1);
    expect(steps.onFinished).toHaveBeenCalledWith({ isApplied: true, message: M.saved("a.md") });
    expect((documents.session as DocumentSession).documentId).toBe(id);
    expect((documents.session as DocumentSession).baselineLastModified).toBe(2000);
    expect(documents.isBodyChanged("# A2\n")).toBe(false);
    expect(documents.location).toBe(location);
    expect(documents.currentSaveOperationState).toBe("idle");
  });

  it("AT-DLC-17 should make the picked file the target at Save as", async () => {
    const { access, documents } = setup();
    documents.takeDocument(documents.documentOfPaste("# P\n"));
    await documents.save("saveAsRequested", fakeSteps(documents, access.calls));
    expect((documents.location as DocumentLocation).fileName).toBe("picked.md");
    expect(documents.fileName()).toBe("picked.md");
  });

  it("AT-DLC-18 (INV-54) should change nothing at the outcome of another document, but still tell it", async () => {
    const permission = deferred<string>();
    const { access, documents } = setup({ permission: permission.promise });
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n"), "a.md", fakeFileHandle({ name: "a.md" })));
    const steps = fakeSteps(documents, access.calls);
    const saving = documents.save("saveRequested", steps);
    // Why: The document is rebuilt meanwhile, which the UI refuses while writing (white box here).
    documents.takeDocument(documents.documentOfPaste("# Other\n"));
    const other = documents.session;
    permission.resolve("granted");
    await saving;
    expect(documents.session).toBe(other);
    expect(documents.location).toBeNull();
    expect(steps.onFinished).toHaveBeenCalledWith({ isApplied: false, message: M.saved("a.md") });
  });

  it("AT-DLC-19 should end as failed with saveFailed and go back to idle when a use case throws", async () => {
    const { access, documents } = setup();
    vi.spyOn(console, "error").mockImplementation(() => {});
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n"), "a.md", fakeFileHandle()));
    const session = documents.session;
    vi.spyOn(documents.saveDocument, "execute").mockRejectedValue(new Error("boom"));
    const steps = fakeSteps(documents, access.calls);
    await documents.save("saveRequested", steps);
    expect(steps.onFinished).toHaveBeenCalledWith({ isApplied: false, message: M.saveFailed });
    expect(documents.session).toBe(session);
    expect(documents.currentSaveOperationState).toBe("idle");
  });

  it("AT-DLC-20 (INV-108) should give no message and apply nothing when canceled, and pass on the download offer of the save dialog's AbortError", async () => {
    const picker = Promise.reject(domError("AbortError"));
    picker.catch(() => {});
    const { access, documents } = setup({ picker });
    documents.takeDocument(documents.documentOfPaste("# P\n"));
    const steps = fakeSteps(documents, access.calls);
    await documents.save("saveAsRequested", steps);
    expect(steps.onFinished).toHaveBeenCalledWith({ isApplied: false, message: null, downloadOffer: { fileName: NAME, start: expect.any(Function) } });
    expect(documents.currentSaveOperationState).toBe("idle");
    expect(access.downloads).toEqual([]);
    steps.onFinished.mock.calls[0][0].downloadOffer.start();
    expect(access.downloads).toEqual([{ name: NAME, text: "# Saved\n" }]);
  });

  it("AT-DLC-24 (INV-108) should end as canceled without a download offer when the overwrite question is answered Cancel", async () => {
    const { access, documents } = setup();
    const changed = fakeFileHandle({ name: "doc.md", content: ["# Changed in another app\n"], lastModified: 5000 });
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n", { bytes: utf8("# A\n") }), "doc.md", changed));
    const steps = fakeSteps(documents, access.calls);
    steps.confirmer.confirmOverwrite.mockResolvedValue(false);
    await documents.save("saveRequested", steps);
    expect(steps.confirmer.confirmOverwrite).toHaveBeenCalledTimes(1);
    expect(steps.onFinished).toHaveBeenCalledWith({ isApplied: false, message: null });
  });

  it.each(["saved", "downloadStarted", "failed", "canceled"] as const)("AT-DLC-21 should return null and change nothing for finishSave(%s) in idle", (status) => {
    const { documents } = setup();
    documents.takeDocument(documents.documentOfPaste("# P\n"));
    const session = documents.session as DocumentSession;
    const result = documents.finishSave({ status, documentId: session.documentId, session: { documentId: session.documentId } as DocumentSession, location: null as unknown as DocumentLocation, message: "x" });
    expect(result).toBeNull();
    expect(documents.session).toBe(session);
    expect(documents.currentSaveOperationState).toBe("idle");
  });

  it("AT-DLC-23 (INV-79) should note a dropped .md file for the folder of the next save dialog", () => {
    const { access, documents } = setup();
    const handle = fakeFileHandle({ name: "dropped.md" });
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n", { lastModified: 1 }), "dropped.md", handle));
    documents.noteFile();
    expect(access.noted).toEqual([handle]);
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# B\n", { lastModified: 1 }), "pasted.md", null)); // Why: noteFile ignores null.
    documents.noteFile();
    expect(access.noted).toEqual([handle, null]);
  });

  it("AT-DLC-22 should tell in isSaving the state of the one save, which the code document shares (INV-54)", () => {
    const { documents, oneSave } = setup();
    expect(documents.isSaving()).toBe(false);
    oneSave.dispatch("saveRequested");
    expect([documents.isSaving(), documents.currentSaveOperationState]).toEqual([true, "preparing"]);
    oneSave.dispatch("editsCommitted");
    expect([documents.isSaving(), documents.currentSaveOperationState]).toEqual([true, "writingFile"]);
  });

  it("AT-DLC-28 (11-e) should stay in preparing up to the text that is written, so that a press in a step before starts nothing", () => {
    const { access, documents } = setup({ permission: new Promise(() => {}) });
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n"), "a.md", fakeFileHandle({ name: "a.md" })));
    const execute = vi.spyOn(documents.saveDocument, "execute").mockReturnValue(new Promise(() => {}));
    const seen: string[] = [];
    const steps = fakeSteps(documents, access.calls);
    const note = () => {
      seen.push(documents.currentSaveOperationState);
      void documents.save("saveAsRequested", fakeSteps(documents, access.calls));
    };
    steps.confirmStart.mockImplementation(() => (note(), true));
    steps.commitEdits.mockImplementation((then) => {
      note();
      then();
    });
    steps.getBody.mockImplementation(() => (note(), "# Saved\n"));
    void documents.save("saveRequested", steps);
    expect(seen).toEqual(["preparing", "preparing", "preparing"]);
    expect(documents.currentSaveOperationState).toBe("writingFile");
    expect(access.calls).toEqual(["startPermissionRequest"]);
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it.each(["confirmStart", "commitEdits", "getBody"] as const)("AT-DLC-29 (11-e) should write nothing, tell and log saveFailed, and let the next save work when %s throws while the save is prepared", async (step) => {
    const { access, documents } = setup();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n"), "a.md", fakeFileHandle({ name: "a.md" })));
    const session = documents.session as DocumentSession;
    const steps = fakeSteps(documents, access.calls);
    steps[step].mockImplementation(() => {
      throw new RangeError("the text of the document");
    });
    await documents.save("saveRequested", steps);
    expect(error.mock.calls).toEqual([[`Saving document ${session.documentId} failed:`, "RangeError"]]);
    expect(steps.onFinished.mock.calls).toEqual([[{ isApplied: false, message: M.saveFailed }]]);
    expect(access.writes).toEqual([]);
    expect([documents.session, documents.currentSaveOperationState]).toEqual([session, "idle"]);
    const again = fakeSteps(documents, access.calls);
    await documents.save("saveRequested", again);
    expect(again.onFinished).toHaveBeenCalledWith({ isApplied: true, message: M.saved("a.md") });
  });

  it.each<[string, (picker: { resolve: (handle: FileSystemFileHandle) => void; reject: (error: Error) => void }) => void]>([
    ["cancels it: no unhandled rejection", ({ reject }) => reject(domError("AbortError"))],
    ["picks a file: nothing is written", ({ resolve }) => resolve(fakeFileHandle({ name: "picked.md" }))],
  ])("AT-DLC-30 (11-e) should write nothing and leave no unhandled rejection when a step throws while the save dialog is open, and the user then %s", async (_name, answer) => {
    const picker = deferred<FileSystemFileHandle>();
    const { access, documents } = setup({ picker: picker.promise });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    documents.takeDocument(documents.documentOfPaste("# P\n"));
    const steps = fakeSteps(documents, access.calls);
    steps.commitEdits.mockImplementation(() => {
      throw new Error("commit failed");
    });
    await documents.save("saveAsRequested", steps).catch(() => {});
    answer(picker);
    await new Promise((resolve) => setTimeout(resolve));
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
    expect([access.writes, documents.location, documents.currentSaveOperationState]).toEqual([[], null, "idle"]);
  });

  it.each(["saveRequested", "saveAsRequested"] as const)("AT-DLC-31 (INV-24) should tell Saved, leave the document unsaved and log the error when a step after the written file throws, for %s", async (event) => {
    const { access, documents } = setup();
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n"), "a.md", fakeFileHandle({ name: "a.md" })));
    const session = documents.session as DocumentSession;
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(Object.getPrototypeOf(session) as DocumentSession, "withSaved").mockImplementation(() => {
      throw new RangeError("the text of the document");
    });
    const steps = fakeSteps(documents, access.calls, { body: "# B\n" });
    await documents.save(event, steps);
    expect(access.writes).toHaveLength(1);
    expect(steps.onFinished.mock.calls).toEqual([[{ isApplied: true, message: M.saved(event === "saveRequested" ? "a.md" : "picked.md") }]]);
    expect(error.mock.calls).toEqual([[`Taking the written text of document ${session.documentId} as the base failed:`, "RangeError"]]);
    expect([documents.isBodyChanged("# B\n"), documents.isBodyChanged("# A\n"), documents.currentSaveOperationState]).toEqual([true, true, "idle"]);
  });

  it.each(["saveRequested", "saveAsRequested"] as const)("AT-DLC-35 (INV-24 (2)) should take the written file as the base of the next checks when the written text could not be the base, so that the next save asks nothing, after %s", async (event) => {
    const { access, documents } = setup({ picker: Promise.resolve(fakeFileHandle({ name: "picked.md" })) });
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n", { bytes: utf8("# A\n") }), "a.md", fakeFileHandle({ name: "a.md", content: ["# A\n"] })));
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(Object.getPrototypeOf(documents.session) as DocumentSession, "withSaved").mockImplementationOnce(() => {
      throw new RangeError("the text of the document");
    });
    await documents.save(event, fakeSteps(documents, access.calls, { body: "# B\n" }));
    expect((documents.diskCheckTarget() as DiskTarget).baselineBytes).toEqual(utf8("# B\n"));
    const again = fakeSteps(documents, access.calls, { body: "# C\n" });
    await documents.save("saveRequested", again);
    expect(again.confirmer.confirmOverwrite).not.toHaveBeenCalled();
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
    const { access, documents } = setup();
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n", { bytes: utf8("# A\n") }), "a.md", fakeFileHandle({ name: "a.md", content: ["# A\n"] })));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const breaking = breakIt(() => {
      throw new RangeError("the text of the document");
    });
    const first = fakeSteps(documents, access.calls, { body: "# B\n" });
    await documents.save("saveRequested", first);
    vi.unstubAllGlobals();
    expect(breaking).toHaveBeenCalled();
    expect(first.onFinished).toHaveBeenCalledWith({ isApplied: true, message: M.saved("a.md") });
    expect(["# A\n", "# B\n"].map((body) => documents.isBodyChanged(body))).toEqual([true, true]);
    expect(documents.diskCheckTarget()).toBeNull();
    const again = fakeSteps(documents, access.calls, { body: "# C\n" });
    await documents.save("saveRequested", again);
    expect(again.confirmer.confirmOverwrite.mock.calls.map(([facts]) => (facts as { reason: string }).reason)).toEqual(["unreadable"]);
  });
});

describe("AT-DLC-34 an end of a save that throws (11-e, INV-54)", () => {
  it.each(["saveRequested", "saveAsRequested"] as const)("AT-DLC-34 should end the save, tell that the file was written, leave the document unsaved, and let the next Save work at %s", async (event) => {
    const { access, documents } = setup();
    vi.spyOn(console, "error").mockImplementation(() => {});
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n"), "a.md", fakeFileHandle({ name: "a.md" })));
    const steps = fakeSteps(documents, access.calls);
    vi.spyOn(documents, "finishSave").mockImplementationOnce(() => {
      throw new RangeError("mistake in the program");
    });
    await documents.save(event, steps);
    const name = event === "saveRequested" ? "a.md" : "picked.md";
    expect([documents.currentSaveOperationState, steps.onFinished.mock.calls]).toEqual(["idle", [[{ isApplied: false, message: M.saved(name) }]]]);
    expect(documents.isBodyChanged("# Saved\n")).toBe(true);
    await documents.save(event, steps);
    expect(steps.onFinished.mock.calls[1][0].isApplied).toBe(true);
  });

  it("AT-DLC-34b (INV-89 (10-f)) should tell too that a file read in another encoding was written in UTF-8", async () => {
    const { access, documents } = setup();
    vi.spyOn(console, "error").mockImplementation(() => {});
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n", { encoding: "shift_jis" }), "a.md", fakeFileHandle({ name: "a.md" })));
    const steps = fakeSteps(documents, access.calls);
    vi.spyOn(documents, "finishSave").mockImplementationOnce(() => {
      throw new RangeError("mistake in the program");
    });
    await documents.save("saveRequested", steps);
    expect(steps.onFinished.mock.calls).toEqual([[{ isApplied: false, message: M.saved("a.md"), isMadeUtf8: true }]]);
  });
});

describe("AT-DLC-32 a body of another document (INV-55)", () => {
  it.each(["saveRequested", "saveAsRequested"] as const)("AT-DLC-32 should write nothing at %s and end as failed, and save again once the body is the session's", async (event) => {
    const { access, documents } = setup();
    vi.spyOn(console, "error").mockImplementation(() => {});
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n"), "a.md", fakeFileHandle({ name: "a.md" })));
    const steps = fakeSteps(documents, access.calls);
    await documents.save(event, { ...steps, getDocumentId: () => null });
    expect([access.writes, steps.onFinished.mock.calls, documents.currentSaveOperationState]).toEqual([[], [[{ isApplied: false, message: M.saveFailed }]], "idle"]);
    await documents.save(event, steps);
    expect(access.writes).toHaveLength(1);
  });

  it("AT-DLC-33 (5.14.11) should change neither the session nor the target before takeDocument", () => {
    const { documents } = setup();
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n"), "a.md", fakeFileHandle({ name: "a.md" })));
    const { session, location } = documents;
    documents.documentOfFile(loadedMarkdown("# B\n"), "b.md", null);
    documents.documentOfReload(loaded("# C\n"));
    documents.documentOfPaste("# D\n");
    expect([documents.session === session, documents.location === location]).toEqual([true, true]);
  });
});

describe("AT-DLC-25..27 the baseline bytes of the file (INV-111, INV-112)", () => {
  it("AT-DLC-25 should make the baseline bytes of a dropped and of a reloaded file, and give the handle with them as the disk target", () => {
    const { documents } = setup();
    const handle = fakeFileHandle({ name: "a.md" });
    const bytes = utf8("# A\n");
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n", { bytes }), "a.md", handle));
    expect((documents.session as DocumentSession).baselineFileBytes).toBe(bytes);
    expect(documents.diskCheckTarget()).toEqual({ fileHandle: handle, baselineBytes: bytes });
    const reread = utf8("# B\n");
    documents.takeDocument(documents.documentOfReload({ ...loaded("# B\n"), bytes: reread }));
    expect((documents.session as DocumentSession).baselineFileBytes).toBe(reread);
    expect((documents.diskCheckTarget() as DiskTarget).baselineBytes).toBe(reread);
  });

  it("AT-DLC-27 should give no disk target without a handle, without baseline bytes, or while saving", () => {
    const { documents, oneSave } = setup();
    expect(documents.diskCheckTarget()).toBeNull();
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n", { bytes: utf8("# A\n") }), "a.md", null));
    expect(documents.diskCheckTarget()).toBeNull();
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n"), "a.md", fakeFileHandle()));
    expect(documents.diskCheckTarget()).toBeNull();
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n", { bytes: utf8("# A\n") }), "a.md", fakeFileHandle()));
    startWriting(oneSave);
    expect(documents.diskCheckTarget()).toBeNull();
  });
});
