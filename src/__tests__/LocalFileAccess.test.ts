import { describe, it, expect, vi, afterEach, onTestFinished } from "vitest";
import CheckFileChange from "../js/classes/CheckFileChange.ts";
import ConfirmOverwrite from "../js/classes/ConfirmOverwrite.ts";
import LocalFileAccess from "../js/classes/LocalFileAccess.ts";
import EventTurn from "../js/classes/EventTurn.ts";
import LauncherFile from "../js/classes/LauncherFile.ts";
import { CONFIG } from "../js/config.ts";
import { fakeFileHandle, domError } from "./helpers/fakeFs.ts";
import { withBom, toCrlf } from "./helpers/samples.ts";
import type { SaveTraceEnv } from "../js/classes/SaveTrace.ts";
import type { FileOnDisk, PickedFile } from "../js/savingPorts.ts";

/** Summary: The function shall return the file that the user picks in the save dialog. */
const pickedFrom = async (access: LocalFileAccess, name: string) => ((await access.startSavePicker(name)) as PickedFile).fileHandle as FileSystemFileHandle;

const BOM = String.fromCharCode(0xfeff);

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("LocalFileAccess (Adapter: local file read/write, no network)", () => {
  it("AT-FA-01 should answer canWriteInPlace true only when showSaveFilePicker is a function", () => {
    expect(new LocalFileAccess({ showSaveFilePicker: () => Promise.reject(new Error("not called")) }).canWriteInPlace()).toBe(true);
    expect(new LocalFileAccess({ showSaveFilePicker: undefined }).canWriteInPlace()).toBe(false);
  });

  it("AT-FA-02a should call requestPermission({mode: readwrite}) synchronously in startPermissionRequest (INV-33)", async () => {
    const handle = fakeFileHandle();
    const access = new LocalFileAccess(window);
    const p = access.startPermissionRequest(handle);
    expect(handle.calls).toEqual(["requestPermission:readwrite"]);
    await expect(p).resolves.toBe("granted");
  });

  it("AT-FA-02b should turn a synchronous throw into an answer", async () => {
    const access = new LocalFileAccess(window);
    const handle = {
      requestPermission() {
        throw domError("SecurityError");
      },
    };
    await expect(access.startPermissionRequest(handle as unknown as FileSystemFileHandle)).resolves.toBe("activationLost");
  });

  it("AT-FA-03 should call showSaveFilePicker synchronously with the suggested name in startSavePicker (INV-33)", async () => {
    const calls: (string | undefined)[] = [];
    const picker = vi.fn((opts) => {
      calls.push(opts.suggestedName);
      return Promise.resolve(fakeFileHandle({ name: opts.suggestedName }));
    });
    const access = new LocalFileAccess({ showSaveFilePicker: picker });
    const p = access.startSavePicker("notes.md");
    expect(calls).toEqual(["notes.md"]);
    expect(await p).toMatchObject({ fileName: "notes.md", fileHandle: { name: "notes.md" } });
    // Why: The file type name that the save dialog shows comes from CONFIG (R15).
    expect((picker.mock.calls[0][0] as SaveFilePickerOptions).types).toEqual([{ description: CONFIG.messages.edit.saveFileType, accept: { "text/markdown": [".md", ".markdown"] } }]);
    expect(CONFIG.messages.edit.saveFileType).toBe("Markdown");
  });

  it.each<[string, () => Promise<boolean>, boolean]>([
    ["true for two handles of one file", () => Promise.resolve(true), true],
    ["false for two files", () => Promise.resolve(false), false],
    ["false when the browser cannot tell", () => Promise.reject(domError("NotFoundError")), false],
  ])("AT-FA-21 (INV-137 (4)) should answer isSameFile %s", async (_name, isSameEntry, expected) => {
    const other = fakeFileHandle();
    const one = { ...fakeFileHandle(), isSameEntry: vi.fn(isSameEntry) } as unknown as FileSystemFileHandle;
    expect(await new LocalFileAccess(window).isSameFile(one, other)).toBe(expected);
    expect(one.isSameEntry).toHaveBeenCalledWith(other);
  });

  it("AT-FA-22 (INV-137 (4)) should answer isSameFile false after 2 seconds without an answer of the browser, and leave no timer after an answer", async () => {
    vi.useFakeTimers();
    const access = new LocalFileAccess(window);
    const other = fakeFileHandle();
    const handleThat = (isSameEntry: () => Promise<boolean>) => ({ ...fakeFileHandle(), isSameEntry }) as unknown as FileSystemFileHandle;
    const answers: boolean[] = [];
    void access.isSameFile(handleThat(() => new Promise(() => {})), other).then((answer) => answers.push(answer));
    await vi.advanceTimersByTimeAsync(1999);
    expect(answers).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(answers).toEqual([false]);
    expect([await access.isSameFile(handleThat(async () => true), other), vi.getTimerCount()]).toEqual([true, 0]);
  });

  it("AT-FA-09 should start the save dialog in the folder of the last file noted or chosen in this tab, by the browser's id otherwise, and store nothing (INV-79)", async () => {
    let picked = 0;
    const picker = vi.fn((_options?: SaveFilePickerOptions) => Promise.resolve(fakeFileHandle({ name: `picked${++picked}.md` })));
    const access = new LocalFileAccess({ showSaveFilePicker: picker });
    const storedBefore = localStorage.length;

    // Why: With no file yet there is only the id, so the browser starts where it last saved with it.
    const first = await pickedFrom(access, "a.md");
    expect((picker.mock.calls[0][0] as SaveFilePickerOptions).id).toBe(CONFIG.edit.savePickerId);
    expect(CONFIG.edit.savePickerId).toMatch(/^[A-Za-z0-9_-]{1,32}$/);
    expect("startIn" in (picker.mock.calls[0][0] as SaveFilePickerOptions)).toBe(false);

    await access.startSavePicker("b.md");
    expect((picker.mock.calls[1][0] as SaveFilePickerOptions).startIn).toBe(first);

    const dropped = fakeFileHandle({ name: "dropped.md" });
    access.noteFile(dropped);
    access.noteFile(null);
    await access.startSavePicker("c.md");
    expect((picker.mock.calls[2][0] as SaveFilePickerOptions).startIn).toBe(dropped);
    expect((picker.mock.calls[2][0] as SaveFilePickerOptions).id).toBe(CONFIG.edit.savePickerId);

    picker.mockImplementationOnce(() => Promise.reject(domError("AbortError")));
    await expect(access.startSavePicker("d.md")).resolves.toEqual({ failure: "canceled" });
    await access.startSavePicker("e.md");
    expect(((picker.mock.calls[4][0] as SaveFilePickerOptions).startIn as FileSystemHandle).name).toBe("picked3.md");

    // Spec: INV-33.
    const sync = vi.fn(() => Promise.resolve(fakeFileHandle()));
    new LocalFileAccess({ showSaveFilePicker: sync }).startSavePicker("f.md");
    expect(sync).toHaveBeenCalledTimes(1);
    expect(localStorage.length).toBe(storedBefore);
  });

  it("AT-FA-04 should return the bytes (with BOM) and lastModified from readFile", async () => {
    const bytes = withBom(toCrlf("# A\nb\n"));
    const handle = fakeFileHandle({ content: [bytes], lastModified: 4242 });
    const loaded = await new LocalFileAccess(window).readFile(handle);
    expect([...loaded.bytes]).toEqual([...bytes]);
    expect(loaded.lastModified).toBe(4242);
  });

  it("AT-FA-20 (INV-111) should also return all the bytes (BOM kept) from readFile, and answer from openFile the size, the time and the bytes of the handle's file", async () => {
    const bytes = withBom(toCrlf("# A\nb\n"));
    const handle = fakeFileHandle({ content: [bytes], lastModified: 4242 });
    const access = new LocalFileAccess(window);
    const loaded = await access.readFile(handle);
    expect([...loaded.bytes]).toEqual([...bytes]);
    expect([...loaded.bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const file = (await access.openFile(handle)) as FileOnDisk;
    expect([file.lastModified, file.size, await file.readBytes()]).toEqual([4242, loaded.bytes.length, loaded.bytes]);
  });

  it.each([
    ["NotFoundError", "gone", "fileGone"],
    ["SecurityError", "unreadable", "activationLost"],
    ["AbortError", "unreadable", "failed"],
    ["NotReadableError", "unreadable", "failed"],
  ])("AT-FA-23 (INV-25, INV-108) should answer %s as %s when it opens a file and as %s from the permission and the write, and as a cancel only from the save dialog", async (name, opened, failure) => {
    const error = domError(name);
    const throwing = { name: "a.md", getFile: () => Promise.reject(error), requestPermission: () => Promise.reject(error), createWritable: () => Promise.reject(error) } as unknown as FileSystemFileHandle;
    const access = new LocalFileAccess({ showSaveFilePicker: () => Promise.reject(error) });
    expect([await access.openFile(throwing), await access.startPermissionRequest(throwing), await access.writeFile(throwing, "x")]).toEqual([opened, failure, { failure }]);
    expect(await access.startSavePicker("a.md")).toEqual({ failure: name === "AbortError" ? "canceled" : failure });
  });

  it("AT-FA-24 (INV-111) should answer null from readBytes for a content that cannot be read, also when the file went away after it was opened", async () => {
    const file = { size: 1, lastModified: 1, arrayBuffer: () => Promise.reject(domError("NotFoundError")) };
    const opened = (await new LocalFileAccess(window).openFile({ getFile: async () => file } as unknown as FileSystemFileHandle)) as FileOnDisk;
    expect(await opened.readBytes()).toBeNull();
  });

  it("AT-FT-21 INV-18 (1)(4), INV-21 should give the file to check in readFile before its text is read, and stop the read on a refusal (Reload)", async () => {
    const handle = fakeFileHandle({ name: "doc.md", content: ["# A\n"] });
    const seen: number[][] = [];
    const text = vi.spyOn(Blob.prototype, "arrayBuffer");
    await new LocalFileAccess(window).readFile(handle, (file) => seen.push([file.size, text.mock.calls.length]));
    expect(seen).toEqual([[4, 0]]); // Why: the size is checked before any content is read
    text.mockClear();
    const refused = new Error("refused");
    await expect(
      new LocalFileAccess(window).readFile(handle, () => {
        throw refused;
      }),
    ).rejects.toBe(refused);
    expect(text).not.toHaveBeenCalled();
  });

  it("AT-FA-05 should return getFile().lastModified from readLastModified and let NotFoundError through", async () => {
    const access = new LocalFileAccess(window);
    await expect(access.readLastModified(fakeFileHandle({ lastModified: 77 }))).resolves.toBe(77);
    const gone = fakeFileHandle({ getFileError: domError("NotFoundError") });
    await expect(access.readLastModified(gone)).rejects.toMatchObject({ name: "NotFoundError" });
  });

  it("AT-FA-06a should do createWritable, write and close in writeFile and answer the new lastModified", async () => {
    const handle = fakeFileHandle({ lastModified: 1000 });
    const answer = await new LocalFileAccess(window).writeFile(handle, "new text");
    expect(handle.calls).toEqual(["createWritable", "write", "close", "getFile"]);
    expect(handle.state.written).toEqual(["new text"]);
    expect(answer).toEqual({ lastModified: 2000 });
  });

  it("AT-FA-06b should abort the writable and then answer the failure on a failed write", async () => {
    const handle = fakeFileHandle({ writeError: new Error("disk full") });
    await expect(new LocalFileAccess(window).writeFile(handle, "x")).resolves.toEqual({ failure: "failed" });
    expect(handle.calls).toEqual(["createWritable", "write", "abort"]);
  });

  it("AT-FA-07 should click a blob: link synchronously in startDownload, revoke it a minute later and leave no <a> (review T-2)", async () => {
    vi.useFakeTimers();
    const blobs: Blob[] = [];
    const create = vi.spyOn(URL, "createObjectURL").mockImplementation((b) => {
      blobs.push(b as Blob);
      return "blob:fake-1";
    });
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const clicked: { href: string | null; download: string; inDom: boolean }[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push({ href: this.getAttribute("href"), download: this.download, inDom: this.isConnected });
    });

    new LocalFileAccess(window).startDownload("notes.md", "" + BOM + "# A\r\n");

    expect(create).toHaveBeenCalledTimes(1);
    expect(blobs[0].type).toBe("text/markdown;charset=utf-8");
    // Why: Blob.text() would drop the BOM, so the bytes are compared.
    const bytes = new Uint8Array(await blobs[0].arrayBuffer());
    expect([...bytes]).toEqual([...new TextEncoder().encode(BOM + "# A\r\n")]);
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(clicked).toEqual([{ href: "blob:fake-1", download: "notes.md", inDom: true }]);
    expect(document.querySelectorAll("a").length).toBe(0);
    expect(revoke).not.toHaveBeenCalled();
    // Why: A busy browser has not read the blob yet in the next task.
    vi.advanceTimersByTime(59999);
    expect(revoke).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(revoke).toHaveBeenCalledWith("blob:fake-1");
  });

  it("AT-FA-07b (INV-90) should remove the download link and revoke its URL after a minute when the click throws", () => {
    vi.useFakeTimers();
    const url = "blob:failed-download";
    const failure = new Error("download click failed");
    vi.spyOn(URL, "createObjectURL").mockReturnValue(url);
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {
      throw failure;
    });

    expect(() => new LocalFileAccess(window).startDownload("notes.md", "# A")).toThrow(failure);

    expect(click).toHaveBeenCalledOnce();
    expect(document.querySelector(`a[href="${url}"]`)).toBeNull();
    vi.advanceTimersByTime(59999);
    expect(revoke).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(revoke).toHaveBeenCalledWith(url);
  });

  it("AT-FA-08 should not use the network in any operation", async () => {
    const fetchSpy = vi.fn();
    const sendBeacon = vi.fn();
    const xhr = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    vi.stubGlobal("XMLHttpRequest", xhr);
    // Why: jsdom has no navigator.sendBeacon, so a spy is defined for this test only.
    Object.defineProperty(navigator, "sendBeacon", { value: sendBeacon, configurable: true });
    onTestFinished(() => void delete (navigator as Partial<Navigator>).sendBeacon);
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const access = new LocalFileAccess({ showSaveFilePicker: () => Promise.resolve(fakeFileHandle()) });
    const handle = fakeFileHandle();
    await access.startPermissionRequest(handle);
    await access.startSavePicker("a.md");
    await access.readFile(handle);
    await access.readLastModified(handle);
    await access.writeFile(handle, "x");
    access.startDownload("a.md", "x");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(xhr).not.toHaveBeenCalled();
    expect(sendBeacon).not.toHaveBeenCalled();
  });
});

describe("writeFile clean-up and the lastModified read (spec 5.14.7)", () => {
  function handle({ writeError, closeError, abortError, getFileError }: Partial<Record<"writeError" | "closeError" | "abortError" | "getFileError", Error>> = {}) {
    const calls: string[] = [];
    return {
      calls,
      name: "doc.md",
      async createWritable() {
        calls.push("createWritable");
        return {
          async write() {
            calls.push("write");
            if (writeError) throw writeError;
          },
          async close() {
            calls.push("close");
            if (closeError) throw closeError;
          },
          async abort() {
            calls.push("abort");
            if (abortError) throw abortError;
          },
        };
      },
      async getFile() {
        calls.push("getFile");
        if (getFileError) throw getFileError;
        return new File(["x"], "doc.md", { lastModified: 42 });
      },
    };
  }

  it("should abort the writable and answer the failure on a failed close", async () => {
    const h = handle({ closeError: new Error("close failed") });
    await expect(new LocalFileAccess(window).writeFile(h as unknown as FileSystemFileHandle, "x")).resolves.toEqual({ failure: "failed" });
    expect(h.calls).toEqual(["createWritable", "write", "close", "abort"]);
  });

  it("should not hide the write failure when abort throws", async () => {
    const h = handle({ writeError: domError("NotFoundError"), abortError: new Error("abort failed") });
    await expect(new LocalFileAccess(window).writeFile(h as unknown as FileSystemFileHandle, "x")).resolves.toEqual({ failure: "fileGone" });
  });

  it("should not hide the close failure when abort throws", async () => {
    const h = handle({ closeError: domError("NotFoundError"), abortError: new Error("abort failed") });
    await expect(new LocalFileAccess(window).writeFile(h as unknown as FileSystemFileHandle, "x")).resolves.toEqual({ failure: "fileGone" });
  });

  it("should give null when the lastModified read fails after a successful write (the file is written)", async () => {
    const h = handle({ getFileError: new Error("gone") });
    await expect(new LocalFileAccess(window).writeFile(h as unknown as FileSystemFileHandle, "x")).resolves.toEqual({ lastModified: null });
    expect(h.calls).toEqual(["createWritable", "write", "close", "getFile"]);
  });
});

describe("LocalFileAccess for code files (INV-90)", () => {
  it("AT-FA-10 should offer in startSavePicker the extension of a code file, and no type without an extension, with the same dialog id", async () => {
    const picker = vi.fn((opts) => Promise.resolve(fakeFileHandle({ name: opts.suggestedName })));
    const access = new LocalFileAccess({ showSaveFilePicker: picker });
    await access.startSavePicker("a.py", "code");
    await access.startSavePicker("Makefile", "code");
    expect(picker.mock.calls[0][0]).toEqual({ id: CONFIG.edit.savePickerId, suggestedName: "a.py", types: [{ description: "PY file", accept: { "text/plain": [".py"] } }] });
    // Spec: INV-79.
    // Why: A picked file is noted, so the second dialog starts in its folder.
    expect(Object.keys(picker.mock.calls[1][0]).sort()).toEqual(["id", "startIn", "suggestedName"]);
    expect((picker.mock.calls[1][0] as SaveFilePickerOptions).suggestedName).toBe("Makefile");
  });

  it("AT-FA-11 should put the given bytes and type into the blob when startDownload gets bytes with a type", async () => {
    const blobs: Blob[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation((b) => {
      blobs.push(b as Blob);
      return "blob:fake-2";
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    new LocalFileAccess(window).startDownload("a.txt", Uint8Array.from([0x93, 0xfa, 0x0a]), "application/octet-stream");
    expect(blobs[0].type).toBe("application/octet-stream");
    expect([...new Uint8Array(await blobs[0].arrayBuffer())]).toEqual([0x93, 0xfa, 0x0a]);
  });
});

function traceEnv(
  userAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36 Edg/156.0.4314.58",
) {
  const env = { t: 1000, lines: [] as string[] } as { t: number; lines: string[]; make: () => SaveTraceEnv };
  env.make = () => ({ now: () => env.t, log: (line: string) => env.lines.push(line), userAgent, buildDate: "2026-11-01" });
  return env;
}

describe("LocalFileAccess for launched files (INV-150, INV-109)", () => {
  const LINK = { port: 45812, key: "ab".repeat(32), proof: "cd".repeat(32) };

  it("AT-LFL-12 should grant permission and trace only the launched write when it succeeds or conflicts", async () => {
    const env = traceEnv();
    const fetcher = vi.fn<typeof fetch>();
    const file = new LauncherFile(new EventTurn(), LINK, "private-notes.md", fetcher);
    const write = vi.spyOn(file, "write").mockResolvedValueOnce({ lastModified: 42 }).mockResolvedValueOnce("changed");
    const access = new LocalFileAccess({}, env.make);
    const seenBytes = Uint8Array.of(0, 255);
    const bytes = Uint8Array.of(1, 254);
    const events: string[] = [];
    const permission = access.startPermissionRequest(file).then((result) => events.push(result));
    await Promise.resolve();
    expect(events).toEqual(["granted"]);
    await permission;
    expect(fetcher).not.toHaveBeenCalled();
    expect(env.lines).toEqual([]);

    await expect(access.writeFile(file, "new", seenBytes)).resolves.toEqual({ lastModified: 42 });
    await expect(access.writeFile(file, bytes, seenBytes)).resolves.toBe("changed");
    expect(write).toHaveBeenNthCalledWith(1, new TextEncoder().encode("new"), seenBytes);
    expect(write).toHaveBeenNthCalledWith(2, bytes, seenBytes);
    expect(env.lines.map((line) => line.split(" 0 ms")[0])).toEqual([
      "GRSMD save: write ok",
      'GRSMD save: write fail LauncherFileChanged ""',
    ]);
    for (const line of env.lines) expect(line).toContain(" type=.md ");
    expect(env.lines.join("\n")).not.toContain(file.name);
  });

  it("AT-LFL-12a should keep the native write calls and trace when the caller supplies observed bytes", async () => {
    const env = traceEnv();
    const handle = fakeFileHandle({ name: "native.md" });
    const access = new LocalFileAccess({}, env.make);
    await expect(access.writeFile(handle, "new", Uint8Array.of(1))).resolves.toEqual({ lastModified: 2000 });
    expect(handle.calls).toEqual(["createWritable", "write", "close", "getFile"]);
    expect(handle.state.written).toEqual(["new"]);
    expect(env.lines.map((line) => line.split(" 0 ms")[0])).toEqual([
      "GRSMD save: createWritable ok",
      "GRSMD save: write ok",
      "GRSMD save: close ok",
    ]);
  });

  it("AT-LFL-12b should keep the native startIn after a launched file is noted", async () => {
    const fetcher = vi.fn<typeof fetch>();
    const file = new LauncherFile(new EventTurn(), LINK, "private-notes.md", fetcher);
    const native = fakeFileHandle({ name: "native.md" });
    const picker = vi.fn((_options?: SaveFilePickerOptions) => Promise.resolve(native));
    const access = new LocalFileAccess({ showSaveFilePicker: picker }, traceEnv().make);

    access.noteFile(native);
    access.noteFile(file);
    await access.startSavePicker("next.md");
    expect(picker.mock.calls[0][0]?.startIn).toBe(native);
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("LocalFileAccess: the save log (INV-109)", () => {
  const TAIL = "Edg/156.0.4314.58 build=2026-11-01";

  it("AT-FA-12 should log on Save as one line each for the save dialog, createWritable, write and close, timed from the press, with ids and types without names", async () => {
    const env = traceEnv();
    const handle = fakeFileHandle({ name: "secret-notes.md" });
    const picker = vi.fn(() => {
      env.t += 400;
      return Promise.resolve(handle);
    });
    const access = new LocalFileAccess({ showSaveFilePicker: picker }, env.make);
    const chosen = await pickedFrom(access, "secret-notes.md");
    env.t += 12.4;
    await access.writeFile(chosen, "# A\n");
    expect(env.lines).toEqual([
      `GRSMD save: picker ok 400 ms id=yes startIn=no type=.md ${TAIL}`,
      `GRSMD save: createWritable ok 412 ms id=yes startIn=no type=.md ${TAIL}`,
      `GRSMD save: write ok 412 ms id=yes startIn=no type=.md ${TAIL}`,
      `GRSMD save: close ok 412 ms id=yes startIn=no type=.md ${TAIL}`,
    ]);
    // Spec: INV-79.
    await access.startSavePicker("x.md");
    expect(env.lines.at(-1)).toBe(`GRSMD save: picker ok 400 ms id=yes startIn=yes type=.md ${TAIL}`);
  });

  it("AT-FA-13 should log one fail line with the name and the message on the save dialog's AbortError (the R5 example)", async () => {
    const env = traceEnv();
    const picker = () => {
      env.t += 412;
      return Promise.reject(domError("AbortError", "The user aborted a request."));
    };
    const access = new LocalFileAccess({ showSaveFilePicker: picker }, env.make);
    await expect(access.startSavePicker("notes.md")).resolves.toEqual({ failure: "canceled" });
    expect(env.lines).toEqual([`GRSMD save: picker fail AbortError "The user aborted a request." 412 ms id=yes startIn=no type=.md ${TAIL}`]);
    const throwing = new LocalFileAccess({ showSaveFilePicker: () => { throw domError("SecurityError", "Must be handling a user gesture"); } }, env.make);
    await expect(throwing.startSavePicker("notes", "code")).resolves.toEqual({ failure: "activationLost" });
    expect(env.lines.at(-1)).toBe(`GRSMD save: picker fail SecurityError "Must be handling a user gesture" 0 ms id=yes startIn=no type=none ${TAIL}`);
  });

  it("AT-FA-14 should log on Save in place the permission line (granted, another state, an error), with id and startIn as - when no save dialog opens", async () => {
    const env = traceEnv();
    const access = new LocalFileAccess(window, env.make);
    const granted = fakeFileHandle({ name: "a.py" });
    await access.startPermissionRequest(granted);
    await access.writeFile(granted, "x");
    expect(env.lines).toEqual([
      `GRSMD save: permission ok 0 ms id=- startIn=- type=.py ${TAIL}`,
      `GRSMD save: createWritable ok 0 ms id=- startIn=- type=.py ${TAIL}`,
      `GRSMD save: write ok 0 ms id=- startIn=- type=.py ${TAIL}`,
      `GRSMD save: close ok 0 ms id=- startIn=- type=.py ${TAIL}`,
    ]);
    env.lines.length = 0;
    expect(await access.startPermissionRequest(fakeFileHandle({ name: "Makefile", permission: "denied" }))).toBe("denied");
    const refused = Object.assign(new Error("denied"), { name: "NotAllowedError" }); // Why: fakeFileHandle rejects an Error.
    await expect(access.startPermissionRequest(fakeFileHandle({ permission: refused }))).resolves.toBe("failed");
    expect(env.lines).toEqual([
      `GRSMD save: permission fail state=denied 0 ms id=- startIn=- type=none ${TAIL}`,
      `GRSMD save: permission fail NotAllowedError "denied" 0 ms id=- startIn=- type=.md ${TAIL}`,
    ]);
    // Why: An older handle has no requestPermission.
    env.lines.length = 0;
    expect(await access.startPermissionRequest({ name: "a.md" } as unknown as FileSystemFileHandle)).toBe("granted");
    expect(env.lines).toEqual([]);
  });

  it("AT-FA-15 should log the step that failed on a failed write, and replace the file names and paths in a message", async () => {
    const env = traceEnv();
    const handle = fakeFileHandle({ name: "diary.md", writeError: domError("InvalidStateError", "diary.md at C:\\Users\\me\\diary.md changed") });
    const access = new LocalFileAccess({ showSaveFilePicker: () => Promise.resolve(handle) }, env.make);
    await access.startSavePicker("untitled.md");
    await expect(access.writeFile(handle, "x")).resolves.toEqual({ failure: "failed" });
    expect(env.lines.map((l) => l.split(" ms ")[0])).toEqual([
      "GRSMD save: picker ok 0",
      "GRSMD save: createWritable ok 0",
      `GRSMD save: write fail InvalidStateError "<hidden>" 0`, // Spec: INV-109.
    ]);
    const closing = {
      name: "c.md",
      createWritable: async () => ({ write: async () => {}, close: async () => { throw domError("InvalidStateError", "c.md was closed"); }, abort: async () => {} }),
    };
    await access.startPermissionRequest(closing as unknown as FileSystemFileHandle);
    await expect(access.writeFile(closing as unknown as FileSystemFileHandle, "x")).resolves.toEqual({ failure: "failed" });
    expect(env.lines.slice(-3).map((l) => l.split(" ms ")[0])).toEqual([
      "GRSMD save: createWritable ok 0",
      "GRSMD save: write ok 0",
      `GRSMD save: close fail InvalidStateError "<name> was closed" 0`,
    ]);
    const broken = { name: "b.md", createWritable: () => Promise.reject(domError("NoModificationAllowedError", "locked")) };
    await expect(access.writeFile(broken as unknown as FileSystemFileHandle, "x")).resolves.toEqual({ failure: "failed" });
    expect(env.lines.at(-1)).toBe(`GRSMD save: createWritable fail NoModificationAllowedError "locked" 0 ms id=- startIn=- type=.md ${TAIL}`);
    for (const line of env.lines) {
      expect(line).not.toMatch(/diary|untitled|Users|me\\/);
      expect(line).toMatch(/^[\x20-\x7e]+$/);
    }
  });

  it("AT-FA-16 should log to the console only, by console.info by default, with nothing stored and nothing in the page", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const storedBefore = localStorage.length + sessionStorage.length;
    const bodyBefore = document.body.innerHTML;
    const handle = fakeFileHandle({ name: "a.md" });
    const access = new LocalFileAccess({ showSaveFilePicker: () => Promise.resolve(handle) });
    await access.writeFile(await pickedFrom(access, "a.md"), "# A\n");
    expect(info).toHaveBeenCalledTimes(4);
    expect(info.mock.calls.every(([line]) => line.startsWith("GRSMD save: "))).toBe(true);
    expect(info.mock.calls[0][0]).toMatch(/ build=unknown$/); // Why: The tests have no stamped help.
    expect(localStorage.length + sessionStorage.length).toBe(storedBefore);
    expect(document.body.innerHTML).toBe(bodyBefore);
  });
});

describe("LocalFileAccess: the save log never changes the save (INV-109 (5)(6), review 1)", () => {
  it("AT-FA-17a (INV-109 (6)) should still succeed with the save dialog, the permission and the write when the console throws or a trace cannot be made", async () => {
    for (const make of [
      () => ({ now: () => 0, log: () => { throw new Error("console replaced"); }, userAgent: "", buildDate: "x" }),
      () => { throw new Error("no environment"); },
    ]) {
      const handle = fakeFileHandle({ name: "a.md", lastModified: 1000 });
      const access = new LocalFileAccess({ showSaveFilePicker: () => Promise.resolve(handle) }, make);
      const chosen = await pickedFrom(access, "a.md");
      expect(chosen).toBe(handle);
      await expect(access.writeFile(chosen, "# A\n")).resolves.toEqual({ lastModified: 2000 });
      expect(handle.state.written).toEqual(["# A\n"]);
      await expect(access.startPermissionRequest(handle)).resolves.toBe("granted");
      await expect(access.writeFile(handle, "# B\n")).resolves.toEqual({ lastModified: 3000 });
    }
  });

  it("AT-FA-17b (INV-109 (6)) should save by Save as through the real file access while the console throws", async () => {
    const { default: WriteDocumentFile } = await import("../js/classes/WriteDocumentFile.ts");
    const handle = fakeFileHandle({ name: "chosen.md" });
    const make = () => ({ now: () => 0, log: () => { throw new Error("console replaced"); }, userAgent: "", buildDate: "x" });
    const access = new LocalFileAccess({ showSaveFilePicker: () => Promise.resolve(handle) }, make);
    const writeDocumentFile = new WriteDocumentFile(access, new ConfirmOverwrite(new CheckFileChange(access)));
    const fileName = CONFIG.edit.defaultFileName;
    const outcome = await writeDocumentFile.execute({
      access: writeDocumentFile.startAccess(null, true, { fileName, kind: "markdown" }),
      fileName,
      fileToRecognize: null,
      diskBase: { baselineBytes: null, baselineTime: null },
      contentFor: () => ({ data: "# P\n" }),
      confirmer: { confirmOverwrite: async () => true },
    });
    expect(outcome.event).toBe("fileWritten");
    expect(handle.state.written).toEqual(["# P\n"]);
  });

  it("AT-FA-18 (INV-109 (5)) should replace on a new start the trace a save left on the handle (no write: the overwrite No, a denied permission)", async () => {
    const env = traceEnv();
    const access = new LocalFileAccess(window, env.make);
    const handle = fakeFileHandle({ name: "a.md" });
    await access.startPermissionRequest(handle); // Why: At t = 1000 the save ends without a write.
    env.t = 1500;
    await access.startPermissionRequest(handle);
    env.t = 1600;
    await access.writeFile(handle, "x");
    expect(env.lines.slice(-3).map((l) => l.split(" id=")[0])).toEqual([
      "GRSMD save: createWritable ok 100 ms",
      "GRSMD save: write ok 100 ms",
      "GRSMD save: close ok 100 ms",
    ]);
  });

  it("AT-FA-19 (INV-109 (4)) should keep the save dialog's other names out of the log, and still answer, not throw, for bad arguments (review 1, finding 4)", async () => {
    const env = traceEnv();
    const picker = () => Promise.reject(domError("AbortError", "a.py and a.txt are open"));
    const access = new LocalFileAccess({ showSaveFilePicker: picker }, env.make);
    await expect(access.startSavePicker("a.txt", "code", ["a.py"])).resolves.toEqual({ failure: "canceled" });
    expect(env.lines.at(-1)).toContain('picker fail AbortError "<name> and <name> are open"');
    let started;
    expect(() => {
      started = access.startSavePicker("a.md", "markdown", null as unknown as string[]);
    }).not.toThrow();
    await expect(started).resolves.toEqual({ failure: "failed" });
    expect(() => {
      started = access.startPermissionRequest(null as unknown as FileSystemFileHandle);
    }).not.toThrow();
    await expect(started).resolves.toBe("failed");
  });
});
