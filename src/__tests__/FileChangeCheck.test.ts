import { describe, it, expect, vi } from "vitest";
import FileChangeCheck, { sameBytes, sameStamp } from "../js/classes/FileChangeCheck.ts";
import { LAST_MODIFIED_UNKNOWN } from "../js/classes/DocumentSession.ts";
import { domError } from "./helpers/fakeFs.ts";

const utf8 = (text: string) => new TextEncoder().encode(text);

// Summary: a file-like value with a size, a time and bytes; arrayBuffer is a spy, so a test can tell whether the content was read.
function diskFile(text: string, lastModified = 1000, readError: DOMException | null = null): File {
  const bytes = utf8(text);
  return {
    size: bytes.length,
    lastModified,
    arrayBuffer: vi.fn(async () => {
      if (readError) throw readError;
      return bytes.buffer.slice(0);
    }),
  } as unknown as File;
}

// Summary: a fake file access whose getFile returns the next value of a list (the last one repeats); an error value is thrown.
function access(...files: (File | DOMException)[]) {
  const queue = [...files];
  return {
    getFile: vi.fn(async () => {
      const next = (queue.length > 1 ? queue.shift() : queue[0]) as File;
      // Why: a DOMException of jsdom is no instance of this realm's Error, so a value without arrayBuffer is the error to throw.
      if (typeof next.arrayBuffer !== "function") throw next;
      return next;
    }),
  };
}

const handle = { name: "doc.md" } as FileSystemFileHandle;

describe("FileChangeCheck (INV-111)", () => {
  it("AT-FCC-01 the same content and time: same; confirmBeforeWrite writes without asking", async () => {
    const file = diskFile("# Doc\n");
    const check = new FileChangeCheck(access(file));
    const seen = await check.inspect(handle, utf8("# Doc\n"));
    expect(seen).toMatchObject({ state: "same", diskTime: 1000, stamp: { size: 6, lastModified: 1000 } });
    expect([...(seen.bytes as Uint8Array)]).toEqual([...utf8("# Doc\n")]); // Why: the content read is kept as the version a modal would show (INV-111 (5))
    const confirmer = { confirmOverwrite: vi.fn() };
    expect(await check.confirmBeforeWrite({ fileHandle: handle, baselineBytes: utf8("# Doc\n"), baselineTime: 1000, confirmer })).toBe(true);
    expect(confirmer.confirmOverwrite).not.toHaveBeenCalled();
  });

  it("AT-FCC-02 a size that differs is a change, and the content is not read", async () => {
    const file = diskFile("# Doc, longer now\n", 2000);
    const seen = await new FileChangeCheck(access(file)).inspect(handle, utf8("# Doc\n"));
    expect(seen.state).toBe("changed");
    expect(seen.diskTime).toBe(2000);
    expect(file.arrayBuffer).not.toHaveBeenCalled();
  });

  it("AT-FCC-03 the same size with other bytes is a change (also with the same time)", async () => {
    const file = diskFile("# Dog\n", 1000);
    const seen = await new FileChangeCheck(access(file)).inspect(handle, utf8("# Doc\n"));
    expect(seen.state).toBe("changed");
    expect(file.arrayBuffer).toHaveBeenCalledTimes(1);
  });

  it("AT-FCC-04 (INV-111 (2)) only the time changed: same", async () => {
    const seen = await new FileChangeCheck(access(diskFile("# Doc\n", 99999))).inspect(handle, utf8("# Doc\n"));
    expect(seen).toMatchObject({ state: "same", diskTime: 99999 });
  });

  it("AT-FCC-05 NotFoundError passes through inspect and confirmBeforeWrite", async () => {
    const check = new FileChangeCheck(access(domError("NotFoundError")));
    await expect(check.inspect(handle, utf8("x"))).rejects.toMatchObject({ name: "NotFoundError" });
    const confirmer = { confirmOverwrite: vi.fn() };
    await expect(check.confirmBeforeWrite({ fileHandle: handle, baselineBytes: utf8("x"), baselineTime: 1, confirmer })).rejects.toMatchObject({ name: "NotFoundError" });
    expect(confirmer.confirmOverwrite).not.toHaveBeenCalled();
  });

  it.each([
    ["getFile fails (NotAllowedError)", () => access(domError("NotAllowedError")), utf8("# Doc\n"), null],
    ["the content read fails (NotReadableError)", () => access(diskFile("# Doc\n", 3000, domError("NotReadableError"))), utf8("# Doc\n"), 3000],
    ["the document has no baseline bytes", () => access(diskFile("# Doc\n", 3000)), null, 3000],
  ])("AT-FCC-06 unreadable when %s", async (_name, makeAccess, baselineBytes, diskTime) => {
    const seen = await new FileChangeCheck(makeAccess()).inspect(handle, baselineBytes);
    expect(seen.state).toBe("unreadable");
    expect(seen.diskTime).toBe(diskTime);
  });

  it("AT-FCC-07 Cancel: false, and the file is not read again", async () => {
    const fa = access(diskFile("# Other\n", 2000));
    const confirmer = { confirmOverwrite: vi.fn().mockResolvedValue(false) };
    const ok = await new FileChangeCheck(fa).confirmBeforeWrite({ fileHandle: handle, baselineBytes: utf8("# Doc\n"), baselineTime: 1000, confirmer });
    expect(ok).toBe(false);
    expect(fa.getFile).toHaveBeenCalledTimes(1);
  });

  it("AT-FCC-08 (INV-111 (5)) Overwrite, and the file did not move while asked: true after one more read of size and time", async () => {
    const changed = diskFile("# Other\n", 2000);
    const fa = access(changed as unknown as File);
    const confirmer = { confirmOverwrite: vi.fn().mockResolvedValue(true) };
    const ok = await new FileChangeCheck(fa).confirmBeforeWrite({ fileHandle: handle, baselineBytes: utf8("# Doc\n"), baselineTime: 1000, confirmer });
    expect(ok).toBe(true);
    expect(confirmer.confirmOverwrite).toHaveBeenCalledTimes(1);
    expect(fa.getFile).toHaveBeenCalledTimes(2);
  });

  it("AT-FCC-09 (INV-111 (5)) the file moved while the modal was open: the check starts again and asks again", async () => {
    const first = diskFile("# Other\n", 2000);
    const moved = diskFile("# Other, again\n", 2500);
    const fa = access(first as unknown as File, moved as unknown as File);
    const confirmer = { confirmOverwrite: vi.fn().mockResolvedValue(true) };
    const ok = await new FileChangeCheck(fa).confirmBeforeWrite({ fileHandle: handle, baselineBytes: utf8("# Doc\n"), baselineTime: 1000, confirmer });
    expect(ok).toBe(true);
    expect(confirmer.confirmOverwrite.mock.calls.map(([facts]) => facts.diskTime)).toEqual([2000, 2500]);
  });

  it("AT-FCC-10 the modal gets the reason and both times; a baseline time that is unknown (symbol or null) is null", async () => {
    for (const baselineTime of [LAST_MODIFIED_UNKNOWN, null]) {
      const confirmer = { confirmOverwrite: vi.fn().mockResolvedValue(false) };
      await new FileChangeCheck(access(diskFile("# Other\n", 2000))).confirmBeforeWrite({ fileHandle: handle, baselineBytes: utf8("# Doc\n"), baselineTime, confirmer });
      expect(confirmer.confirmOverwrite).toHaveBeenCalledWith({ reason: "changed", baselineTime: null, diskTime: 2000 });
    }
    const confirmer = { confirmOverwrite: vi.fn().mockResolvedValue(false) };
    await new FileChangeCheck(access(domError("NotReadableError"))).confirmBeforeWrite({ fileHandle: handle, baselineBytes: utf8("# Doc\n"), baselineTime: 1000, confirmer });
    expect(confirmer.confirmOverwrite).toHaveBeenCalledWith({ reason: "unreadable", baselineTime: 1000, diskTime: null });
  });

  it("AT-FCC-11 sameBytes and sameStamp", () => {
    expect(sameBytes(utf8("ab"), utf8("ab"))).toBe(true);
    expect(sameBytes(utf8("ab"), utf8("ac"))).toBe(false);
    expect(sameBytes(utf8("ab"), utf8("abc"))).toBe(false);
    expect(sameStamp(null, null)).toBe(true);
    expect(sameStamp(null, { size: 1, lastModified: 1 })).toBe(false);
    expect(sameStamp({ size: 1, lastModified: 1 }, { size: 1, lastModified: 1 })).toBe(true);
    expect(sameStamp({ size: 1, lastModified: 1 }, { size: 1, lastModified: 2 })).toBe(false);
  });

  it.each([
    ["the same size as the baseline", "# Oth\n"],
    ["another size than the baseline (the modal's version is read too)", "# Other app\n"],
  ])("AT-FCC-12 (INV-111 (5), JGQA F4 = a) after Overwrite only the time moved (%s): written without asking again", async (_name, text) => {
    const fa = access(diskFile(text, 2000) as unknown as File, diskFile(text, 2600));
    const confirmer = { confirmOverwrite: vi.fn().mockResolvedValue(true) };
    const ok = await new FileChangeCheck(fa).confirmBeforeWrite({ fileHandle: handle, baselineBytes: utf8("# Doc\n"), baselineTime: 1000, confirmer });
    expect(ok).toBe(true);
    expect(confirmer.confirmOverwrite).toHaveBeenCalledTimes(1);
  });

  it("AT-FCC-13 (INV-111 (5)) after Overwrite the content moved with the same size: asked again", async () => {
    const fa = access(diskFile("# Oth\n", 2000) as unknown as File, diskFile("# Otx\n", 2600));
    const confirmer = { confirmOverwrite: vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false) };
    const ok = await new FileChangeCheck(fa).confirmBeforeWrite({ fileHandle: handle, baselineBytes: utf8("# Doc\n"), baselineTime: 1000, confirmer });
    expect(ok).toBe(false);
    expect(confirmer.confirmOverwrite.mock.calls.map(([facts]) => facts.diskTime)).toEqual([2000, 2600]);
  });
});
