import { describe, it, expect, vi, afterEach } from "vitest";
import DocumentSession from "../js/classes/DocumentSession.ts";
import DocumentLocation from "../js/classes/DocumentLocation.ts";
import { CONFIG } from "../js/config.ts";
import { textOfEnd } from "../js/documentNotices.ts";
import { fakeFileAccess, fakeFileHandle, loadedMarkdown, deferred, domError } from "./helpers/fakeFs.ts";
import { createSavingDocuments } from "./helpers/uiMocks.ts";
import type { SaveStart } from "../js/classes/RunOneSave.ts";
import type { OverwriteConfirmPort, SaveResult } from "../js/savingPorts.ts";
import type { FakeFileAccessOptions, FakeFileHandle } from "./helpers/fakeFs.ts";

const M = CONFIG.messages.edit;
const BOM = String.fromCharCode(0xfeff);

afterEach(() => {
  vi.restoreAllMocks();
});

/** Summary: The type shall be a document to save, and the answer of its permission request or its save dialog. */
type SaveRequest = { session: DocumentSession; location: DocumentLocation; bodyText: string; permissionOrPicker: Promise<unknown>; confirmer: OverwriteConfirmPort };
/** Summary: The type shall be what is told of the save, and the document after it. */
type SaveOutcome = Partial<SaveResult> & { message: string | null; status: "saved" | "downloadStarted" | "canceled" | "failed"; documentId: number; session: DocumentSession; location: DocumentLocation };

/**
 * Summary: The function shall return a save of either press for a document that a test makes up, which puts the document in, saves it and gives the document after the save.
 */
function setup(opts: FakeFileAccessOptions = {}) {
  const given = { ...opts };
  const access = fakeFileAccess(given);
  const { calls } = access;
  const { startPermissionRequest, startSavePicker } = access;
  const quietly = <Answer>(ask: () => Answer) => {
    const before = calls.length;
    const answer = ask();
    calls.length = before; // Why: Which way is opened, and when, is in SaveMarkdownDocument.test.ts; these tests look at the file.
    return answer;
  };
  access.startPermissionRequest = (handle) => quietly(() => startPermissionRequest.call(access, handle));
  access.startSavePicker = (...args) => quietly(() => startSavePicker.apply(access, args));
  const shown = { text: "", documentId: 0 };
  const { documents, saveMarkdownDocument, writeDocumentFile } = createSavingDocuments(access, undefined, { getBody: () => shown.text, getDocumentId: () => shown.documentId });
  const ended = vi.spyOn(writeDocumentFile, "execute");
  const run = (event: SaveStart) => ({
    async execute({ session, location, bodyText, permissionOrPicker, confirmer }: SaveRequest): Promise<SaveOutcome> {
      Object.assign(given, { permission: permissionOrPicker, picker: permissionOrPicker });
      documents.takeDocument({ session, location });
      let told: SaveResult | null = null;
      const finished = (result: SaveResult) => {
        told = result;
      };
      Object.assign(shown, { text: bodyText, documentId: session.documentId });
      await saveMarkdownDocument.save(event, {
        edits: { confirmStart: () => true, openTexts: () => [], commitEdits: (then) => then() },
        confirm: { confirmLossyWrite: () => true, confirmOverwrite: (facts) => confirmer.confirmOverwrite(facts) },
        outcomes: { tellUnencodable: () => {}, offerDownload: () => {}, saveFinished: finished },
      });
      const outcome = await ended.mock.results[ended.mock.results.length - 1].value;
      const status = ({ fileWritten: "saved", downloadStarted: "downloadStarted", writeFailed: "failed", saveCanceled: "canceled" } as const)[outcome.event as "fileWritten"];
      const end = (told as SaveResult | null)?.told ?? null;
      return { ...(told as SaveResult | null), message: end && textOfEnd(end), status, documentId: session.documentId, session: documents.session as DocumentSession, location: documents.location as DocumentLocation };
    },
  });
  return { access, save: run("saveRequested"), saveAs: run("saveAsRequested") };
}

const utf8 = (text: string) => new TextEncoder().encode(text);

// Summary: The function shall return a session read from a file whose bytes are the baseline (INV-111).
// Why: The default matches the default fake handle ("# Doc\n", time 1000).
function fileSession(text = "# Doc\n", lastModified = 1000, id = 9) {
  return DocumentSession.fromFile(loadedMarkdown(text, { lastModified, bytes: utf8(text) }), id);
}

// Summary: The function shall return a fake handle whose file another app changed, with other content and a later time.
function changedHandle(content = "# Doc, edited in another app\n", lastModified = 1500) {
  return fakeFileHandle({ name: "doc.md", content: [content], lastModified });
}

function request(over: Partial<SaveRequest> & { handle?: FakeFileHandle | null } = {}) {
  const handle = over.handle === undefined ? fakeFileHandle({ name: "doc.md" }) : over.handle;
  return {
    session: over.session ?? fileSession(),
    location: over.location ?? new DocumentLocation(handle ? handle.name : null, handle),
    bodyText: over.bodyText ?? "# Doc changed\n",
    permissionOrPicker: over.permissionOrPicker ?? Promise.resolve("granted"),
    confirmer: over.confirmer ?? { confirmOverwrite: vi.fn().mockResolvedValue(true) },
  };
}

describe("SaveMarkdownDocument: what Save and Save as write and take as the base", () => {
  it("AT-SAVE-01 should write and give saved, with a new session at the same location, on Save with permission granted and no external change", async () => {
    const { access, save } = setup({ lastModified: 1000, writtenLastModified: 2000 });
    const req = request();
    const out = await save.execute(req);
    expect(req.confirmer.confirmOverwrite).not.toHaveBeenCalled();
    expect(access.writes).toEqual([{ handle: req.location.fileHandle, text: "# Doc changed\n" }]);
    expect(out.status).toBe("saved");
    expect(out.documentId).toBe(9);
    expect(out.session.baselineBodyText).toBe("# Doc changed\n");
    expect(out.session.baselineLastModified).toBe(2000);
    expect(out.location).toBe(req.location);
    expect(out.message).toBe(M.saved("doc.md"));
  });

  it("AT-SAVE-02 should not write on an external change and Cancel, and give canceled with the same session", async () => {
    const { access, save } = setup();
    const req = request({ handle: changedHandle(), confirmer: { confirmOverwrite: vi.fn().mockResolvedValue(false) } });
    const out = await save.execute(req);
    expect(req.confirmer.confirmOverwrite).toHaveBeenCalledTimes(1);
    expect(req.confirmer.confirmOverwrite).toHaveBeenCalledWith({ reason: "changed", baselineTime: 1000, diskTime: 1500 });
    expect(access.writes).toEqual([]);
    expect(out.status).toBe("canceled");
    expect(out.session).toBe(req.session);
  });

  it("AT-SAVE-03 should write and give saved on an external change and Overwrite", async () => {
    const { access, save } = setup();
    const out = await save.execute(request({ handle: changedHandle() }));
    expect(access.writes).toHaveLength(1);
    expect(out.status).toBe("saved");
  });

  it("AT-SAVE-04 should give failed with saveDenied and write nothing when the permission is denied", async () => {
    const { access, save } = setup();
    const req = request({ permissionOrPicker: Promise.resolve("denied") });
    const out = await save.execute(req);
    expect(out).toMatchObject({ status: "failed", message: M.saveDenied });
    expect(out.session).toBe(req.session);
    expect(access.writes).toEqual([]);
  });

  it("AT-SAVE-05 should give failed with saveNotFound when the file is gone (NotFoundError)", async () => {
    const { save } = setup({ getFileError: domError("NotFoundError") });
    const out = await save.execute(request());
    expect(out).toMatchObject({ status: "failed", message: M.saveNotFound });
  });

  it("AT-SAVE-06 should give failed with saveFailed and the same session on a write error", async () => {
    const { save } = setup({ writeError: new Error("disk") });
    const req = request();
    const out = await save.execute(req);
    expect(out).toMatchObject({ status: "failed", message: M.saveFailed });
    expect(out.session).toBe(req.session);
  });

  it("AT-SAVE-07 should give failed with saveActivationLost when the permission is rejected with SecurityError (activation lost)", async () => {
    const { save } = setup();
    const out = await save.execute(request({ permissionOrPicker: Promise.reject(domError("SecurityError")) }));
    expect(out).toMatchObject({ status: "failed", message: M.saveActivationLost });
  });

  it("AT-SAVE-08 should behave like Save as (use the picker promise) on Save without a file handle", async () => {
    const { access, save } = setup();
    const picked = fakeFileHandle({ name: "chosen.md" });
    const req = request({
      handle: null,
      location: new DocumentLocation(null, null),
      permissionOrPicker: Promise.resolve(picked),
    });
    const out = await save.execute(req);
    expect(access.calls).not.toContain("getFile");
    expect(access.writes[0].handle).toBe(picked);
    expect(out.status).toBe("saved");
    expect(out.location.fileHandle).toBe(picked);
    expect(out.location.fileName).toBe("chosen.md");
  });

  it("AT-SAVE-09a should start a download synchronously with no write API, and not change the baseline or location (INV-26)", () => {
    const { access, saveAs } = setup({ canWrite: false });
    const req = request({ location: new DocumentLocation("doc.md", null) });
    const pending = saveAs.execute(req);
    expect(access.downloads).toEqual([{ name: "doc.md", text: "# Doc changed\n" }]);
    return pending.then((out) => {
      expect(out.status).toBe("downloadStarted");
      expect(out.session).toBe(req.session);
      expect(out.location).toBe(req.location);
      expect(out.message).toBe(M.downloadStarted("doc.md"));
    });
  });

  it("AT-SAVE-09b should also download on Save (not Save as) when there is no write API", async () => {
    const { access, save } = setup({ canWrite: false });
    const req = request();
    const out = await save.execute(req);
    expect(access.downloads).toHaveLength(1);
    expect(out.status).toBe("downloadStarted");
    expect(out.session.baselineBodyText).toBe(req.session.baselineBodyText);
  });

  it("AT-SAVE-10 should write to the picked file on Save as and return it as the new location (INV-55)", async () => {
    const { access, saveAs } = setup({ writtenLastModified: 3000 });
    const picked = fakeFileHandle({ name: "copy.md" });
    const req = request({ permissionOrPicker: Promise.resolve(picked) });
    const out = await saveAs.execute(req);
    expect(access.writes[0].handle).toBe(picked);
    expect(out.status).toBe("saved");
    expect(out.location).toBeInstanceOf(DocumentLocation);
    expect(out.location.fileHandle).toBe(picked);
    expect(out.location.fileName).toBe("copy.md");
    expect(out.session.baselineLastModified).toBe(3000);
    expect(out.message).toBe(M.saved("copy.md"));
  });

  it("AT-SAVE-11 should give canceled with no message for a canceled picker (AbortError)", async () => {
    const { saveAs } = setup();
    const out = await saveAs.execute(request({ permissionOrPicker: Promise.reject(domError("AbortError")) }));
    expect(out.status).toBe("canceled");
    expect(out.message).toBe(null);
  });

  it("AT-SAVE-12 should use the download name untitled.md without a location or a name", async () => {
    const { access, saveAs } = setup({ canWrite: false });
    await saveAs.execute(request({ handle: null, location: new DocumentLocation(null, null) }));
    expect(access.downloads[0].name).toBe("untitled.md");
  });

  it("AT-SAVE-13 should put the document id of the request's session in the outcome (INV-54)", async () => {
    const { save, saveAs } = setup();
    const req = request({ session: fileSession("x", 1000, 41) });
    expect((await save.execute(req)).documentId).toBe(41);
    expect((await saveAs.execute(request({ session: fileSession("x", 1, 42), permissionOrPicker: Promise.resolve(fakeFileHandle()) }))).documentId).toBe(42);
  });

  it("AT-SAVE-14 should never touch the UI directly in the use cases (confirm only through the port)", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const alert = vi.spyOn(window, "alert").mockImplementation(() => {});
    const create = vi.spyOn(document, "createElement");
    const { save, saveAs } = setup();
    const req = request({ handle: changedHandle() });
    await save.execute(req);
    expect(req.confirmer.confirmOverwrite).toHaveBeenCalledTimes(1);
    await saveAs.execute(request({ permissionOrPicker: Promise.resolve(fakeFileHandle()) }));
    expect(confirm).not.toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it("AT-SAVE-15 should restore CRLF, BOM and the wrapper for a file, and write only the body for a pasted document", async () => {
    const { access, save, saveAs } = setup({ lastModified: 1000 });
    const original = "```markdown\r\n# T\r\n```\r\n";
    const session = DocumentSession.fromFile(loadedMarkdown(original, { hasBom: true }), 1);
    await save.execute(request({ session, bodyText: session.getBaselineBodyText() }));
    expect(access.writes[0].text).toBe(BOM + original);
    const pasted = DocumentSession.fromPastedText("# T", 2);
    await saveAs.execute(request({ session: pasted, bodyText: "# T", permissionOrPicker: Promise.resolve(fakeFileHandle()) }));
    expect(access.writes[1].text).toBe("# T");
  });

  it("AT-SAVE-16 should read and write nothing before the permission promise resolves (INV-33)", async () => {
    const { access, save } = setup();
    const perm = deferred<string>();
    const pending = save.execute(request({ permissionOrPicker: perm.promise }));
    await Promise.resolve();
    await Promise.resolve();
    expect(access.calls).toEqual([]);
    perm.resolve("granted");
    await pending;
    expect(access.calls).toEqual(["getFile", "writeFile:doc.md"]);
  });

  it("AT-SAVE-17 should save a 6 MB body (no size limit on save)", async () => {
    const { access, save } = setup();
    const big = "0123456789\n".repeat(600000);
    const out = await save.execute(request({ bodyText: big }));
    expect(out.status).toBe("saved");
    expect(access.writes[0].text.length).toBe(big.length);
  });

  it("AT-SAVE-18 should give failed with saveActivationLost and change nothing on Save as with the picker rejected with SecurityError", async () => {
    const { saveAs } = setup();
    const req = request({ permissionOrPicker: Promise.reject(domError("SecurityError")) });
    const out = await saveAs.execute(req);
    expect(out).toMatchObject({ status: "failed", message: M.saveActivationLost });
    expect(out.session).toBe(req.session);
    expect(out.location).toBe(req.location);
  });

  it("AT-SAVE-19 should give failed and keep session and location on Save as when the write fails after picking", async () => {
    const { saveAs } = setup({ writeError: new Error("disk") });
    const req = request({ permissionOrPicker: Promise.resolve(fakeFileHandle({ name: "new.md" })) });
    const out = await saveAs.execute(req);
    expect(out).toMatchObject({ status: "failed", message: M.saveFailed });
    expect(out.session).toBe(req.session);
    expect(out.location).toBe(req.location);
  });

  it("AT-SAVE-21 (INV-108) should give canceled with a download offer of this save's file text (BOM and CRLF kept) on the save dialog's AbortError on Save as", async () => {
    const { access, saveAs } = setup();
    const session = DocumentSession.fromFile(loadedMarkdown("# Doc\r\n", { hasBom: true }), 9);
    const req = request({ session, bodyText: "# New\n", permissionOrPicker: Promise.reject(domError("AbortError")) });
    const out = await saveAs.execute(req);
    expect(out).toMatchObject({ status: "canceled", message: null, session, location: req.location });
    expect((out.downloadOffer as NonNullable<SaveOutcome["downloadOffer"]>).fileName).toBe("doc.md");
    expect(access.downloads).toEqual([]);
    (out.downloadOffer as NonNullable<SaveOutcome["downloadOffer"]>).start();
    expect(access.downloads).toEqual([{ name: "doc.md", text: `${BOM}# New\r\n` }]);
  });

  it("AT-SAVE-22 (INV-108) should offer the default name on Save without a file, and nothing on the overwrite No or the permission's AbortError", async () => {
    const { save } = setup();
    const noFile = await save.execute(request({ handle: null, permissionOrPicker: Promise.reject(domError("AbortError")) }));
    expect(noFile.status).toBe("canceled");
    expect((noFile.downloadOffer as NonNullable<SaveOutcome["downloadOffer"]>).fileName).toBe(CONFIG.edit.defaultFileName);
    const no = await save.execute(request({ handle: changedHandle(), confirmer: { confirmOverwrite: vi.fn().mockResolvedValue(false) } }));
    expect(no.status).toBe("canceled");
    expect(no).not.toHaveProperty("downloadOffer");
    const permission = await save.execute(request({ permissionOrPicker: Promise.reject(domError("AbortError")) }));
    expect(permission).toMatchObject({ status: "failed", message: M.saveFailed });
    expect(permission).not.toHaveProperty("downloadOffer");
  });

  it("AT-SAVE-20 should see no external change on the next save after a successful save", async () => {
    const { save } = setup({ writtenLastModified: 2000 });
    const confirmer = { confirmOverwrite: vi.fn().mockResolvedValue(true) };
    const first = await save.execute(request({ confirmer }));
    // Why: the fake disk now holds what the first save wrote, with the time 2000.
    await save.execute(request({ session: first.session, location: first.location, bodyText: "# Doc changed again\n", confirmer }));
    expect(confirmer.confirmOverwrite).not.toHaveBeenCalled();
  });

  it("AT-SAVE-23 (INV-111 (1)) should show the conflict modal with both times when the content changed on disk, and write nothing and keep the baseline on Cancel", async () => {
    const { access, save } = setup();
    const handle = changedHandle("# Other\n", 7000);
    const confirmer = { confirmOverwrite: vi.fn().mockResolvedValue(false) };
    const req = request({ handle, confirmer });
    const out = await save.execute(req);
    expect(confirmer.confirmOverwrite.mock.calls).toEqual([[{ reason: "changed", baselineTime: 1000, diskTime: 7000 }]]);
    expect(out).toMatchObject({ status: "canceled", message: null });
    expect(out.session).toBe(req.session);
    expect(access.writes).toEqual([]);
    expect(handle.state.content).toEqual(["# Other\n"]);
  });

  it("AT-SAVE-24 (INV-111 (6)) should write on Overwrite and take the UTF-8 bytes written (BOM, CRLF, wrapper) as the new baseline", async () => {
    const { access, save } = setup({ writtenLastModified: 8000 });
    const original = "```markdown\r\n# T\r\n```\r\n";
    const session = DocumentSession.fromFile(loadedMarkdown(original, { hasBom: true, bytes: utf8(BOM + original) }), 3);
    const out = await save.execute(request({ handle: changedHandle(), session, bodyText: "# U" }));
    const written = session.toFileText("# U");
    expect(written.startsWith(`${BOM}\`\`\`markdown\r\n# U`)).toBe(true);
    expect(access.writes.map((w) => w.text)).toEqual([written]);
    expect(out.status).toBe("saved");
    expect([...(out.session.baselineFileBytes as Uint8Array)]).toEqual([...utf8(written)]);
    expect([...(out.session.baselineFileBytes as Uint8Array).slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(out.session.baselineLastModified).toBe(8000);
  });

  it("AT-SAVE-25 (INV-111 (2)) should write without asking when only the file time changed (OneDrive)", async () => {
    const { access, save } = setup();
    const confirmer = { confirmOverwrite: vi.fn() };
    const out = await save.execute(request({ handle: fakeFileHandle({ name: "doc.md", content: ["# Doc\n"], lastModified: 99999 }), confirmer }));
    expect(confirmer.confirmOverwrite).not.toHaveBeenCalled();
    expect(out.status).toBe("saved");
    expect(access.writes).toHaveLength(1);
  });

  it("AT-SAVE-26 (INV-111 (6)) should not ask on saves in a row, also when the time after a write could not be read", async () => {
    const { access, save } = setup();
    const confirmer = { confirmOverwrite: vi.fn() };
    const handle = fakeFileHandle({ name: "doc.md" });
    const write = access.writeFile.bind(access);
    access.writeFile = async (h, text) => {
      await write(h, text);
      return { lastModified: null }; // Why: the time after the write could not be read
    };
    const first = await save.execute(request({ handle, confirmer, bodyText: "# One\n" }));
    expect(first.session.baselineLastModified).toBeNull();
    const second = await save.execute(request({ handle, session: first.session, location: first.location, confirmer, bodyText: "# Two\n" }));
    expect(second.status).toBe("saved");
    expect(confirmer.confirmOverwrite).not.toHaveBeenCalled();
    expect(handle.state.content).toEqual(["# Two\n"]);
  });

  it("AT-SAVE-27 (INV-111 (3)) should give saveNotFound for a file that is gone, and show the unreadable modal without a time now for a file that can't be read", async () => {
    const gone = setup({ getFileError: domError("NotFoundError") });
    const confirmer = { confirmOverwrite: vi.fn().mockResolvedValue(false) };
    expect(await gone.save.execute(request({ confirmer }))).toMatchObject({ status: "failed", message: M.saveNotFound });
    expect(confirmer.confirmOverwrite).not.toHaveBeenCalled();
    const locked = setup({ getFileError: domError("NotReadableError") });
    const out = await locked.save.execute(request({ confirmer }));
    expect(confirmer.confirmOverwrite.mock.calls).toEqual([[{ reason: "unreadable", baselineTime: 1000, diskTime: null }]]);
    expect(out.status).toBe("canceled");
    expect(locked.access.writes).toEqual([]);
  });

  it("AT-SAVE-28 (INV-111 (7)) should compare nothing on Save as and Save without a file, write the picked file and take its UTF-8 bytes as the baseline", async () => {
    const { access, save, saveAs } = setup();
    const confirmer = { confirmOverwrite: vi.fn() };
    const picked = fakeFileHandle({ name: "old.md", content: [""] });
    const out = await saveAs.execute(request({ permissionOrPicker: Promise.resolve(picked), confirmer, bodyText: "# A\n" }));
    expect(out.status).toBe("saved");
    expect(access.calls).not.toContain("getFile");
    expect([...(out.session.baselineFileBytes as Uint8Array)]).toEqual([...utf8("# A\n")]);
    const pasted = DocumentSession.fromPastedText("# P\n", 4);
    const noFile = await save.execute(request({ handle: null, session: pasted, permissionOrPicker: Promise.resolve(fakeFileHandle({ name: "p.md" })), confirmer, bodyText: "# P\n" }));
    expect(noFile.status).toBe("saved");
    expect(access.calls).not.toContain("getFile");
    expect(confirmer.confirmOverwrite).not.toHaveBeenCalled();
    expect([...(noFile.session.baselineFileBytes as Uint8Array)]).toEqual([...utf8("# P\n")]);
  });
});

describe("the file is written but its new lastModified cannot be read (INV-39, INV-111)", () => {
  it("should give saved on Save, and record the baseline time as not known (null), not as the time before the write", async () => {
    const { access, save } = setup({ lastModified: 1000 });
    access.writeFile = vi.fn(async () => ({ lastModified: null }));
    const outcome = await save.execute(request());
    expect(outcome.status).toBe("saved");
    expect(outcome.message).toBe(M.saved("doc.md"));
    expect(outcome.session.baselineLastModified).toBeNull();
    expect(outcome.session.isBodyChanged("# Doc changed\n")).toBe(false);
  });

  it.each([
    ["a file document (baseline 1000)", () => fileSession()],
    ["a pasted document (no file time known)", () => DocumentSession.fromPastedText("# Doc\n", 9)],
  ])("should give saved on Save as of %s, and record the baseline time as not known", async (_name, makeSession) => {
    const { access, saveAs } = setup();
    access.writeFile = vi.fn(async () => ({ lastModified: null }));
    const req = request({ session: makeSession(), permissionOrPicker: Promise.resolve(fakeFileHandle({ name: "p.md" })) });
    const outcome = await saveAs.execute(req);
    expect(outcome.status).toBe("saved");
    expect(outcome.session.baselineLastModified).toBeNull();
  });

  it.each([
    [true, "saved", 1],
    [false, "canceled", 0],
  ])("should ask on the next Save with an unknown baseline time only when the content changed, showing the time as unknown (answer %s -> %s)", async (answer, status, writes) => {
    const { access, save } = setup();
    const session = DocumentSession.fromPastedText("# Doc\n", 9).withSaved("# Doc\n", null, utf8("# Doc\n"));
    const same = await save.execute(request({ session, confirmer: { confirmOverwrite: vi.fn() } }));
    expect(same.status).toBe("saved");
    const confirmer = { confirmOverwrite: vi.fn().mockResolvedValue(answer) };
    const outcome = await save.execute(request({ handle: changedHandle("# Else\n", 4000), session, confirmer }));
    expect(confirmer.confirmOverwrite.mock.calls).toEqual([[{ reason: "changed", baselineTime: null, diskTime: 4000 }]]);
    expect(outcome.status).toBe(status);
    expect(access.calls.filter((c) => c.startsWith("writeFile"))).toHaveLength(1 + writes);
  });

  it("should not ask for a baseline that matches the file (unchanged rule)", async () => {
    const { save } = setup({ lastModified: 1000 });
    const confirmer = { confirmOverwrite: vi.fn().mockResolvedValue(true) };
    const outcome = await save.execute(request({ confirmer }));
    expect(confirmer.confirmOverwrite).not.toHaveBeenCalled();
    expect(outcome.status).toBe("saved");
  });
});
