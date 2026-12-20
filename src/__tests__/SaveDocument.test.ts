import { describe, it, expect, vi, afterEach } from "vitest";
import SaveDocument from "../js/classes/SaveDocument.ts";
import SaveDocumentAs from "../js/classes/SaveDocumentAs.ts";
import DocumentSession, { LAST_MODIFIED_UNKNOWN } from "../js/classes/DocumentSession.ts";
import DocumentLocation from "../js/classes/DocumentLocation.ts";
import { CONFIG } from "../js/config.ts";
import { fakeFileAccess, fakeFileHandle, deferred, domError } from "./helpers/fakeFs.ts";
import type { SaveOutcome, SaveRequest } from "../js/classes/SaveDocumentAs.ts";
import type { FakeFileHandle } from "./helpers/fakeFs.ts";

const M = CONFIG.messages.edit;
const BOM = String.fromCharCode(0xfeff);

afterEach(() => {
  vi.restoreAllMocks();
});

function setup(opts = {}) {
  const access = fakeFileAccess(opts);
  const save = new SaveDocument(access, M, CONFIG.edit.defaultFileName);
  const saveAs = new SaveDocumentAs(access, M, CONFIG.edit.defaultFileName);
  return { access, save, saveAs };
}

const utf8 = (text: string) => new TextEncoder().encode(text);

// Summary: a session read from a file whose bytes are the baseline (INV-111); the default matches the default fake handle ("# Doc\n", time 1000).
function fileSession(text = "# Doc\n", lastModified = 1000, id = 9) {
  return DocumentSession.fromFileText(text, false, lastModified, id, utf8(text));
}

// Summary: a fake handle whose file another app changed: other content, a later time.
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

describe("SaveDocument / SaveDocumentAs (UseCase)", () => {
  it("AT-SAVE-01 Save: permission granted and no external change -> writes, saved, new session, same location", async () => {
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

  it("AT-SAVE-02 external change + Cancel -> not written, canceled, same session", async () => {
    const { access, save } = setup();
    const req = request({ handle: changedHandle(), confirmer: { confirmOverwrite: vi.fn().mockResolvedValue(false) } });
    const out = await save.execute(req);
    expect(req.confirmer.confirmOverwrite).toHaveBeenCalledTimes(1);
    expect(req.confirmer.confirmOverwrite).toHaveBeenCalledWith({ reason: "changed", baselineTime: 1000, diskTime: 1500 });
    expect(access.writes).toEqual([]);
    expect(out.status).toBe("canceled");
    expect(out.session).toBe(req.session);
  });

  it("AT-SAVE-03 external change + Overwrite -> written, saved", async () => {
    const { access, save } = setup();
    const out = await save.execute(request({ handle: changedHandle() }));
    expect(access.writes).toHaveLength(1);
    expect(out.status).toBe("saved");
  });

  it("AT-SAVE-04 permission denied -> failed with saveDenied, nothing written", async () => {
    const { access, save } = setup();
    const req = request({ permissionOrPicker: Promise.resolve("denied") });
    const out = await save.execute(req);
    expect(out).toMatchObject({ status: "failed", message: M.saveDenied });
    expect(out.session).toBe(req.session);
    expect(access.writes).toEqual([]);
  });

  it("AT-SAVE-05 the file is gone (NotFoundError) -> failed with saveNotFound", async () => {
    const { save } = setup({ getFileError: domError("NotFoundError") });
    const out = await save.execute(request());
    expect(out).toMatchObject({ status: "failed", message: M.saveNotFound });
  });

  it("AT-SAVE-06 write error -> failed with saveFailed, same session", async () => {
    const { save } = setup({ writeError: new Error("disk") });
    const req = request();
    const out = await save.execute(req);
    expect(out).toMatchObject({ status: "failed", message: M.saveFailed });
    expect(out.session).toBe(req.session);
  });

  it("AT-SAVE-07 permission rejected with SecurityError (activation lost) -> failed with saveActivationLost", async () => {
    const { save } = setup();
    const out = await save.execute(request({ permissionOrPicker: Promise.reject(domError("SecurityError")) }));
    expect(out).toMatchObject({ status: "failed", message: M.saveActivationLost });
  });

  it("AT-SAVE-08 Save without a file handle behaves like Save as (uses the picker promise)", async () => {
    const { access, save } = setup();
    const picked = fakeFileHandle({ name: "chosen.md" });
    const req = request({
      handle: null,
      location: new DocumentLocation(null, null),
      permissionOrPicker: Promise.resolve(picked),
    });
    const out = await save.execute(req);
    expect(access.calls).not.toContain("readLastModified");
    expect(access.writes[0].handle).toBe(picked);
    expect(out.status).toBe("saved");
    expect(out.location.fileHandle).toBe(picked);
    expect(out.location.fileName).toBe("chosen.md");
  });

  it("AT-SAVE-09a no write API -> download started synchronously; baseline and location do not change (INV-26)", () => {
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

  it("AT-SAVE-09b Save (not Save as) also downloads when there is no write API", async () => {
    const { access, save } = setup({ canWrite: false });
    const req = request();
    const out = await save.execute(req);
    expect(access.downloads).toHaveLength(1);
    expect(out.status).toBe("downloadStarted");
    expect(out.session.baselineBodyText).toBe(req.session.baselineBodyText);
  });

  it("AT-SAVE-10 Save as writes to the picked file and returns it as the new location (INV-55)", async () => {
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

  it("AT-SAVE-11 a canceled picker (AbortError) -> canceled, no message", async () => {
    const { saveAs } = setup();
    const out = await saveAs.execute(request({ permissionOrPicker: Promise.reject(domError("AbortError")) }));
    expect(out.status).toBe("canceled");
    expect(out.message).toBe(null);
  });

  it("AT-SAVE-12 without a location or a name, the download name is untitled.md", async () => {
    const { access, saveAs } = setup({ canWrite: false });
    await saveAs.execute(request({ handle: null, location: new DocumentLocation(null, null) }));
    expect(access.downloads[0].name).toBe("untitled.md");
  });

  it("AT-SAVE-13 the outcome carries the document id of the request's session (INV-54)", async () => {
    const { save, saveAs } = setup();
    const req = request({ session: fileSession("x", 1000, 41) });
    expect((await save.execute(req)).documentId).toBe(41);
    expect((await saveAs.execute(request({ session: fileSession("x", 1, 42), permissionOrPicker: Promise.resolve(fakeFileHandle()) }))).documentId).toBe(42);
  });

  it("AT-SAVE-14 the use cases never touch the UI directly (confirm only through the port)", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const alert = vi.spyOn(window, "alert").mockImplementation(() => {});
    const create = vi.spyOn(document, "createElement");
    const { save, saveAs } = setup({ lastModified: 5555 });
    await save.execute(request());
    await saveAs.execute(request({ permissionOrPicker: Promise.resolve(fakeFileHandle()) }));
    expect(confirm).not.toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it("AT-SAVE-15 restores CRLF, BOM and the wrapper for a file; writes only the body for a pasted document", async () => {
    const { access, save, saveAs } = setup({ lastModified: 1000 });
    const original = "```markdown\r\n# T\r\n```\r\n";
    const session = DocumentSession.fromFileText(original, true, 1000, 1);
    await save.execute(request({ session, bodyText: session.getBodyText() }));
    expect(access.writes[0].text).toBe(BOM + original);
    const pasted = DocumentSession.fromPastedText("# T", 2);
    await saveAs.execute(request({ session: pasted, bodyText: "# T", permissionOrPicker: Promise.resolve(fakeFileHandle()) }));
    expect(access.writes[1].text).toBe("# T");
  });

  it("AT-SAVE-16 nothing is read or written before the permission promise resolves (INV-33)", async () => {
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

  it("AT-SAVE-17 a 6 MB body can be saved (no size limit on save)", async () => {
    const { access, save } = setup();
    const big = "0123456789\n".repeat(600000);
    const out = await save.execute(request({ bodyText: big }));
    expect(out.status).toBe("saved");
    expect(access.writes[0].text.length).toBe(big.length);
  });

  it("AT-SAVE-18 Save as: picker rejected with SecurityError -> failed, saveActivationLost, nothing changes", async () => {
    const { saveAs } = setup();
    const req = request({ permissionOrPicker: Promise.reject(domError("SecurityError")) });
    const out = await saveAs.execute(req);
    expect(out).toMatchObject({ status: "failed", message: M.saveActivationLost });
    expect(out.session).toBe(req.session);
    expect(out.location).toBe(req.location);
  });

  it("AT-SAVE-19 Save as: write fails after picking -> failed, session and location unchanged", async () => {
    const { saveAs } = setup({ writeError: new Error("disk") });
    const req = request({ permissionOrPicker: Promise.resolve(fakeFileHandle({ name: "new.md" })) });
    const out = await saveAs.execute(req);
    expect(out).toMatchObject({ status: "failed", message: M.saveFailed });
    expect(out.session).toBe(req.session);
    expect(out.location).toBe(req.location);
  });

  it("AT-SAVE-21 (INV-108) Save as: the save dialog's AbortError -> canceled with a download offer of this save's file text (BOM and CRLF kept)", async () => {
    const { access, saveAs } = setup();
    const session = DocumentSession.fromFileText("# Doc\r\n", true, 1000, 9);
    const req = request({ session, bodyText: "# New\n", permissionOrPicker: Promise.reject(domError("AbortError")) });
    const out = await saveAs.execute(req);
    expect(out).toMatchObject({ status: "canceled", message: null, session, location: req.location });
    expect((out.downloadOffer as NonNullable<SaveOutcome["downloadOffer"]>).fileName).toBe("doc.md");
    expect(access.downloads).toEqual([]); // only when the offer is taken
    (out.downloadOffer as NonNullable<SaveOutcome["downloadOffer"]>).start();
    expect(access.downloads).toEqual([{ name: "doc.md", text: `${BOM}# New\r\n` }]);
  });

  it("AT-SAVE-22 (INV-108) Save without a file: the offer has the default name; the overwrite No and the permission's AbortError offer nothing", async () => {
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

  it("AT-SAVE-20 after a successful save, the next save sees no external change", async () => {
    const { save } = setup({ writtenLastModified: 2000 });
    const confirmer = { confirmOverwrite: vi.fn().mockResolvedValue(true) };
    const first = await save.execute(request({ confirmer }));
    // Why: the fake disk now holds what the first save wrote, with the time 2000.
    await save.execute(request({ session: first.session, location: first.location, bodyText: "# Doc changed again\n", confirmer }));
    expect(confirmer.confirmOverwrite).not.toHaveBeenCalled();
  });

  it("AT-SAVE-23 (INV-111 (1)) the content changed on disk: the conflict modal with both times; Cancel writes nothing and keeps the baseline", async () => {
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

  it("AT-SAVE-24 (INV-111 (6)) Overwrite writes; the UTF-8 bytes written (BOM, CRLF, wrapper) are the new baseline", async () => {
    const { access, save } = setup({ writtenLastModified: 8000 });
    const original = "```markdown\r\n# T\r\n```\r\n";
    const session = DocumentSession.fromFileText(original, true, 1000, 3, utf8(BOM + original));
    const out = await save.execute(request({ handle: changedHandle(), session, bodyText: "# U" }));
    const written = session.toFileText("# U");
    expect(written.startsWith(`${BOM}\`\`\`markdown\r\n# U`)).toBe(true);
    expect(access.writes.map((w) => w.text)).toEqual([written]);
    expect(out.status).toBe("saved");
    expect([...(out.session.baselineFileBytes as Uint8Array)]).toEqual([...utf8(written)]);
    expect([...(out.session.baselineFileBytes as Uint8Array).slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(out.session.baselineLastModified).toBe(8000);
  });

  it("AT-SAVE-25 (INV-111 (2)) only the file time changed (OneDrive): written without asking", async () => {
    const { access, save } = setup();
    const confirmer = { confirmOverwrite: vi.fn() };
    const out = await save.execute(request({ handle: fakeFileHandle({ name: "doc.md", content: ["# Doc\n"], lastModified: 99999 }), confirmer }));
    expect(confirmer.confirmOverwrite).not.toHaveBeenCalled();
    expect(out.status).toBe("saved");
    expect(access.writes).toHaveLength(1);
  });

  it("AT-SAVE-26 (INV-111 (6)) saves in a row do not ask, also when the time after a write could not be read", async () => {
    const { access, save } = setup();
    const confirmer = { confirmOverwrite: vi.fn() };
    const handle = fakeFileHandle({ name: "doc.md" });
    const write = access.writeFile.bind(access);
    access.writeFile = async (h, text) => {
      await write(h, text);
      return null; // Why: the time after the write could not be read
    };
    const first = await save.execute(request({ handle, confirmer, bodyText: "# One\n" }));
    expect(first.session.baselineLastModified).toBe(LAST_MODIFIED_UNKNOWN);
    const second = await save.execute(request({ handle, session: first.session, location: first.location, confirmer, bodyText: "# Two\n" }));
    expect(second.status).toBe("saved");
    expect(confirmer.confirmOverwrite).not.toHaveBeenCalled();
    expect(handle.state.content).toEqual(["# Two\n"]);
  });

  it("AT-SAVE-27 (INV-111 (3)) a file that is gone -> saveNotFound; a file that can't be read -> the unreadable modal without a time now", async () => {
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

  it("AT-SAVE-28 (INV-111 (7)) Save as and Save without a file compare nothing: the picked file is written and its UTF-8 bytes become the baseline", async () => {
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
  it("Save: saved; the baseline is recorded as unknown (not null)", async () => {
    const { access, save } = setup({ lastModified: 1000 });
    access.writeFile = vi.fn(async () => null);
    const outcome = await save.execute(request());
    expect(outcome.status).toBe("saved");
    expect(outcome.message).toBe(M.saved("doc.md"));
    expect(outcome.session.baselineLastModified).toBe(LAST_MODIFIED_UNKNOWN);
    expect(outcome.session.baselineLastModified).not.toBeNull();
    expect(outcome.session.isBodyChanged("# Doc changed\n")).toBe(false);
  });

  it.each([
    ["a file document (baseline 1000)", () => fileSession()],
    ["a pasted document (no baseline, null)", () => DocumentSession.fromPastedText("# Doc\n", 9)],
  ])("Save as of %s: saved; the baseline is recorded as unknown", async (_name, makeSession) => {
    const { access, saveAs } = setup();
    access.writeFile = vi.fn(async () => null);
    const req = request({ session: makeSession(), permissionOrPicker: Promise.resolve(fakeFileHandle({ name: "p.md" })) });
    const outcome = await saveAs.execute(req);
    expect(outcome.status).toBe("saved");
    expect(outcome.session.baselineLastModified).toBe(LAST_MODIFIED_UNKNOWN);
  });

  it.each([
    [true, "saved", 1],
    [false, "canceled", 0],
  ])("the next Save with an unknown baseline time asks only when the content changed, showing the time as unknown (answer %s -> %s)", async (answer, status, writes) => {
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

  it("a baseline that matches the file does not ask (unchanged rule)", async () => {
    const { save } = setup({ lastModified: 1000 });
    const confirmer = { confirmOverwrite: vi.fn().mockResolvedValue(true) };
    const outcome = await save.execute(request({ confirmer }));
    expect(confirmer.confirmOverwrite).not.toHaveBeenCalled();
    expect(outcome.status).toBe("saved");
  });
});
