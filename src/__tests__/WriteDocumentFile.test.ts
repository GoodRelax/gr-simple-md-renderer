import { describe, it, expect, vi } from "vitest";
import CheckFileChange from "../js/classes/CheckFileChange.ts";
import ConfirmOverwrite from "../js/classes/ConfirmOverwrite.ts";
import WriteDocumentFile from "../js/classes/WriteDocumentFile.ts";
import { textOfEnd } from "../js/documentNotices.ts";
import { CONFIG } from "../js/config.ts";
import { deferred, domError, fakeFileAccess, fakeFileHandle } from "./helpers/fakeFs.ts";
import type { FileAccessPort, FileContent, ToldEnd, WriteRequest } from "../js/savingPorts.ts";
import type { FakeFileAccessOptions } from "./helpers/fakeFs.ts";

// Spec: 5.14.7, INV-24, INV-33, INV-90, INV-108, INV-111, INV-137 (4).
// Why: What both documents do with the outcomes is in SaveMarkdownDocument.file.test.ts, codeEditWiring.test.ts and saveBothDocuments.test.ts; this file holds what only the class itself shows.

const M = CONFIG.messages.edit;
const utf8 = (text: string) => new TextEncoder().encode(text);
const OFFERED = { fileName: "a.txt", kind: "code" as const, otherNames: ["b.txt"] };

function setup(opts: FakeFileAccessOptions = {}) {
  const access = fakeFileAccess(opts);
  const own = fakeFileHandle({ name: "a.txt", content: ["old\n"] });
  const writeDocumentFile = new WriteDocumentFile(access, new ConfirmOverwrite(new CheckFileChange(access)));
  const request = (isSaveAs: boolean, given: Partial<WriteRequest<FileContent>> = {}): WriteRequest<FileContent> => ({
    access: writeDocumentFile.startAccess(own, isSaveAs, OFFERED),
    fileName: "a.txt",
    fileToRecognize: null,
    diskBase: { baselineBytes: utf8("old\n"), baselineTime: 1000 },
    contentFor: () => ({ data: "new\n" }),
    confirmer: { confirmOverwrite: async () => true },
    ...given,
  });
  return { access, own, writeDocumentFile, request };
}

describe("WriteDocumentFile: the way to the file (INV-33)", () => {
  it("AT-WDF-01 should ask for the permission of the own file at Save, open the save dialog at Save as and without a file, and open nothing for a download", () => {
    const { access, own, writeDocumentFile } = setup();
    const startSavePicker = vi.spyOn(access, "startSavePicker");
    expect(writeDocumentFile.startAccess(own, false, OFFERED)).toMatchObject({ way: "ownFile", fileHandle: own });
    expect(writeDocumentFile.startAccess(own, true, OFFERED).way).toBe("pickedFile");
    expect(writeDocumentFile.startAccess(null, false, OFFERED).way).toBe("pickedFile");
    expect(access.calls).toEqual(["startPermissionRequest", "startSavePicker:a.txt", "startSavePicker:a.txt"]);
    expect(startSavePicker.mock.calls).toEqual([["a.txt", "code", ["b.txt"]], ["a.txt", "code", ["b.txt"]]]); // Why: Without the other names the save log would show the document's name (INV-109 (4)).
    const download = setup({ canWrite: false });
    expect(download.writeDocumentFile.startAccess(own, false, OFFERED)).toEqual({ way: "download" });
    expect(download.access.calls).toEqual([]);
  });

  it("AT-WDF-02 should tell that only Save with a write API can replace the file (INV-89 (11))", () => {
    const { own, writeDocumentFile } = setup();
    expect([
      writeDocumentFile.canReplaceFile(own, false),
      writeDocumentFile.canReplaceFile(own, true),
      setup({ canWrite: false }).writeDocumentFile.canReplaceFile(own, false),
    ]).toEqual([true, false, false]);
  });

  it("AT-WDF-10 (INV-90 (4-d)) should tell that the user picks the file at Save as and without a file, and never for a download", () => {
    const { own, writeDocumentFile } = setup();
    expect([writeDocumentFile.asksForFile(own, false), writeDocumentFile.asksForFile(own, true), writeDocumentFile.asksForFile(null, false)]).toEqual([false, true, true]);
    expect(setup({ canWrite: false }).writeDocumentFile.asksForFile(null, true)).toBe(false);
  });

  it("AT-WDF-11 (INV-26, INV-108) should ask for the content under the document's own name, given as null, for a download and for the offer after a canceled dialog", async () => {
    const contentFor = vi.fn(() => ({ data: "new\n" }));
    const download = setup({ canWrite: false });
    await download.writeDocumentFile.execute(download.request(true, { contentFor }));
    const canceled = setup({ picker: Promise.reject(domError("AbortError")) });
    await canceled.writeDocumentFile.execute(canceled.request(true, { contentFor }));
    expect(contentFor.mock.calls).toEqual([[null], [null]]);
  });

  it("AT-WDF-03 should start the download before execute() returns, with the given type", () => {
    const { access, writeDocumentFile, request } = setup({ canWrite: false });
    void writeDocumentFile.execute(request(false, { mimeType: "application/octet-stream" }));
    expect([access.downloads, access.downloadTypes]).toEqual([[{ name: "a.txt", text: "new\n" }], ["application/octet-stream"]]);
  });
});

describe("WriteDocumentFile with a launched file (INV-111)", () => {
  it("INV-150 should use the helper for Save in a download browser and offer a download on Save as or after release", async () => {
    const { access, own, writeDocumentFile, request } = setup({ canWrite: false });
    const launched = Object.assign(own, { isLaunched: true as const });
    const canWrite = vi.spyOn(access, "canWriteInPlace");
    expect(writeDocumentFile.canReplaceFile(launched, false)).toBe(true);
    expect(writeDocumentFile.asksForFile(launched, false)).toBe(false);
    const write = request(false);
    expect(write.access).toMatchObject({ way: "ownFile", fileHandle: launched });
    expect(canWrite).not.toHaveBeenCalled();
    await expect(writeDocumentFile.execute(write)).resolves.toMatchObject({ event: "fileWritten" });
    expect(writeDocumentFile.canReplaceFile(launched, true)).toBe(false);
    expect(writeDocumentFile.startAccess(launched, true, OFFERED)).toEqual({ way: "download" });
    expect(writeDocumentFile.startAccess(null, false, OFFERED)).toEqual({ way: "download" });
    const picker = setup().writeDocumentFile;
    expect(picker.startAccess(launched, true, OFFERED).way).toBe("pickedFile");
    expect(picker.startAccess(null, false, OFFERED).way).toBe("pickedFile");
  });

  it("INV-150 should stop after the first rejected write when the user cancels the overwrite", async () => {
    const { access, own, writeDocumentFile, request } = setup();
    Object.assign(own, { isLaunched: true });
    const port: FileAccessPort = access;
    const writeFile = vi.spyOn(port, "writeFile").mockImplementationOnce(async () => {
      own.state.content = ["another edit\n"];
      own.state.lastModified = 2300;
      return "changed";
    });
    const confirmOverwrite = vi.fn(async () => false);
    const save = request(false, { confirmer: { confirmOverwrite } });
    await expect(writeDocumentFile.execute(save)).resolves.toEqual({ event: "saveCanceled" });
    expect(confirmOverwrite).toHaveBeenCalledExactlyOnceWith({ reason: "changed", baselineTime: 1000, diskTime: 2300 });
    expect(writeFile).toHaveBeenCalledExactlyOnceWith(own, "new\n", save.diskBase.baselineBytes);
    expect(writeFile.mock.calls[0][2]).toBe(save.diskBase.baselineBytes);
    expect(access.writes).toEqual([]);
  });

  it("INV-150 should retry with each confirmed version when the helper rejects two writes", async () => {
    const { access, own, writeDocumentFile, request } = setup();
    Object.assign(own, { isLaunched: true });
    const port: FileAccessPort = access;
    const writeFile = vi.spyOn(port, "writeFile");
    for (const [text, time] of [["second version\n", 2300], ["third version\n", 2400]] as const) {
      writeFile.mockImplementationOnce(async () => {
        own.state.content = [text];
        own.state.lastModified = time;
        return "changed";
      });
    }
    const confirmOverwrite = vi.fn(async () => true);
    await expect(writeDocumentFile.execute(request(false, { confirmer: { confirmOverwrite } }))).resolves.toMatchObject({ event: "fileWritten" });
    expect(confirmOverwrite.mock.calls).toEqual([
      [{ reason: "changed", baselineTime: 1000, diskTime: 2300 }],
      [{ reason: "changed", baselineTime: 1000, diskTime: 2400 }],
    ]);
    expect(writeFile.mock.calls.map(([, , seenBytes]) => new TextDecoder().decode(seenBytes as Uint8Array))).toEqual(["old\n", "second version\n", "third version\n"]);
    for (const [file, data] of writeFile.mock.calls) expect([file, data]).toEqual([own, "new\n"]);
    expect(access.writes).toEqual([{ handle: own, text: "new\n" }]);
  });

  it("INV-150 should pass null for the disk bytes, and end as a failure, when the user confirms an unreadable file", async () => {
    const options: FakeFileAccessOptions = { getFileError: domError("NotReadableError") };
    const { access, own, writeDocumentFile, request } = setup(options);
    Object.assign(own, { isLaunched: true });
    const port: FileAccessPort = access;
    // Why: The launcher refuses a write without seen bytes, and the file can be read again while the question is open.
    const writeFile = vi.spyOn(port, "writeFile").mockResolvedValue({ failure: "failed" });
    const confirmOverwrite = vi.fn(async () => {
      delete options.getFileError;
      return true;
    });
    await expect(writeDocumentFile.execute(request(false, { confirmer: { confirmOverwrite } }))).resolves.toEqual({ event: "writeFailed", reason: "failed" });
    expect(confirmOverwrite).toHaveBeenCalledExactlyOnceWith({ reason: "unreadable", baselineTime: 1000, diskTime: null });
    expect(writeFile).toHaveBeenCalledExactlyOnceWith(own, "new\n", null);
  });
});

describe("WriteDocumentFile: the content of the caller", () => {
  it.each([[false, true], [true, true], [false, false]])("AT-WDF-04 should write nothing and end as canceled when the caller gives no content (isSaveAs %s, a write API %s)", async (isSaveAs, canWrite) => {
    const { access, writeDocumentFile, request } = setup({ canWrite });
    expect(await writeDocumentFile.execute(request(isSaveAs, { contentFor: () => null }))).toEqual({ event: "saveCanceled" });
    expect([access.writes, access.downloads]).toEqual([[], []]);
  });

  it.each([[false, true], [true, true], [false, false]])("AT-WDF-05 (11-e) should pass on an error of the caller's content, which is no answer of the file (isSaveAs %s, a write API %s)", async (isSaveAs, canWrite) => {
    const { access, writeDocumentFile, request } = setup({ canWrite });
    const contentFor = () => {
      throw new RangeError("the text of the document");
    };
    await expect(writeDocumentFile.execute(request(isSaveAs, { contentFor }))).rejects.toThrow(RangeError);
    expect(access.writes).toEqual([]);
  });

  it("AT-WDF-06 (INV-90) should ask for the content under the picked name, and give the very same content back", async () => {
    const { writeDocumentFile, request } = setup();
    const content = { data: utf8("new\n"), encoding: "utf-8" };
    const contentFor = vi.fn(() => content);
    const outcome = await writeDocumentFile.execute(request(true, { contentFor }));
    expect(contentFor.mock.calls).toEqual([["picked.md"]]);
    expect(outcome.event === "fileWritten" && outcome.written.content).toBe(content);
  });

  it("AT-WDF-09 (INV-24, INV-90) should tell the document's name after a write to its own file, whatever the handle is called, and the picked name after Save as", async () => {
    const { own, writeDocumentFile, request } = setup();
    expect(own.name).toBe("a.txt");
    const contentFor = vi.fn(() => ({ data: "new\n" }));
    expect(await writeDocumentFile.execute(request(false, { fileName: "document.txt", contentFor }))).toMatchObject({ event: "fileWritten", written: { fileName: "document.txt" } });
    expect(await writeDocumentFile.execute(request(true, { fileName: "document.txt", contentFor }))).toMatchObject({ event: "fileWritten", written: { fileName: "picked.md" } });
    expect(contentFor.mock.calls).toEqual([[null], ["picked.md"]]);
  });
});

describe("WriteDocumentFile: the picked file", () => {
  it("AT-WDF-07 (INV-137 (4)) should tell whether the picked file is the one to recognize, asked before the write, and ask nothing without one", async () => {
    const { access, own, writeDocumentFile, request } = setup();
    const isSameFile = vi.spyOn(access, "isSameFile").mockImplementation(async () => {
      expect(access.writes).toEqual([]);
      return true;
    });
    const known = await writeDocumentFile.execute(request(true, { fileToRecognize: own }));
    expect([known.event === "fileWritten" && known.written.isRecognized, isSameFile.mock.calls.length]).toEqual([true, 1]);
    access.writes.length = 0;
    const unknown = await writeDocumentFile.execute(request(true));
    expect([unknown.event === "fileWritten" && unknown.written.isRecognized, isSameFile.mock.calls.length]).toEqual([false, 1]);
  });

  it("AT-WDF-08 (INV-108) should read an AbortError as a cancel only from the save dialog, and as a failure from the write", async () => {
    const picker = deferred<FileSystemFileHandle>();
    const canceled = setup({ picker: picker.promise });
    const ending = canceled.writeDocumentFile.execute(canceled.request(true));
    picker.reject(domError("AbortError"));
    const outcome = await ending;
    expect(outcome).toMatchObject({ event: "saveCanceled", downloadOffer: { fileName: "a.txt" } });
    if (outcome.event === "saveCanceled") outcome.downloadOffer?.start();
    expect(canceled.access.downloads).toEqual([{ name: "a.txt", text: "new\n" }]);
    const refused = setup({ writeError: domError("AbortError") });
    expect(await refused.writeDocumentFile.execute(refused.request(true))).toEqual({ event: "writeFailed", reason: "failed" });
  });
});

describe("documentNotices: the text of each end of a save (INV-25, INV-26)", () => {
  it.each<[ToldEnd, string]>([
    [{ event: "fileWritten", fileName: "a.txt" }, M.saved("a.txt")],
    [{ event: "downloadStarted", fileName: "a.txt" }, M.downloadStarted("a.txt")],
    [{ event: "writeFailed", reason: "activationLost" }, M.saveActivationLost],
    [{ event: "writeFailed", reason: "fileGone" }, M.saveNotFound],
    [{ event: "writeFailed", reason: "denied" }, M.saveDenied],
    [{ event: "writeFailed", reason: "failed" }, M.saveFailed],
    [{ event: "writeFailed", reason: "failed", keptIn: ".grsmd-1.new" }, "Save failed. Your document is now in .grsmd-1.new, in the same folder."],
  ])("AT-WDF-12 should tell %j as: %s", (end, text) => {
    expect(textOfEnd(end)).toBe(text);
  });

  it("AT-WDF-13 (INV-25) should end a save as failed, and write nothing, when the question about the overwrite throws", async () => {
    const { access, writeDocumentFile, request } = setup();
    const confirmOverwrite = () => Promise.reject(domError("NotFoundError"));
    expect(await writeDocumentFile.execute(request(false, { diskBase: { baselineBytes: utf8("other\n"), baselineTime: 1000 }, confirmer: { confirmOverwrite } }))).toEqual({ event: "writeFailed", reason: "failed" });
    expect(access.writes).toEqual([]);
  });
});
