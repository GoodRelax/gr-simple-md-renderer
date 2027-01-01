import { describe, it, expect, vi } from "vitest";
import CheckFileChange from "../js/classes/CheckFileChange.ts";
import ConfirmOverwrite from "../js/classes/ConfirmOverwrite.ts";
import WriteDocumentFile from "../js/classes/WriteDocumentFile.ts";
import { CONFIG } from "../js/config.ts";
import { areSameBytes } from "../js/ranges.ts";
import { fakeFileAccess, fakeFileHandle } from "./helpers/fakeFs.ts";
import { isSameStamp } from "../js/fileStamps.ts";
import type { FileOnDisk } from "../js/savingPorts.ts";

const utf8 = (text: string) => new TextEncoder().encode(text);

// Summary: The function shall return a file as the port answers it, with a size, a time and bytes.
// Why: readBytes is a spy, so a test can tell whether the content was read.
function diskFile(text: string, lastModified = 1000, canRead = true): FileOnDisk {
  const bytes = utf8(text);
  return {
    size: bytes.length,
    lastModified,
    readBytes: vi.fn(async () => (canRead ? bytes.slice() : null)),
  };
}

// Summary: The function shall return a fake file access whose openFile answers the next value of a list.
// Why: The last value repeats.
function access(...files: (FileOnDisk | "gone" | "unreadable")[]) {
  const queue = [...files];
  return {
    openFile: vi.fn(async () => (queue.length > 1 ? queue.shift() : queue[0]) as FileOnDisk | "gone" | "unreadable"),
  };
}

const confirming = (fileAccess: ReturnType<typeof access>) => new ConfirmOverwrite(new CheckFileChange(fileAccess));

const handle = fakeFileHandle({ name: "doc.md" });
const oversizedBytes = new Uint8Array(CONFIG.fileDrop.maxBytes + 1);
const oversizedFile = () => ({
  size: oversizedBytes.length,
  lastModified: 2000,
  readBytes: vi.fn(async () => oversizedBytes),
});

describe("CheckFileChange and ConfirmOverwrite (INV-111)", () => {
  it("AT-FCC-01 should give same for the same content and time, and let ConfirmOverwrite write without asking", async () => {
    const file = diskFile("# Doc\n");
    const check = new CheckFileChange(access(file));
    const seen = await check.inspect(handle, utf8("# Doc\n"));
    expect(seen).toMatchObject({ state: "same", diskTime: 1000, stamp: { size: 6, lastModified: 1000 } });
    expect([...(seen.bytes as Uint8Array)]).toEqual([...utf8("# Doc\n")]); // Why: the content read is kept as the version a modal would show (INV-111 (5))
    const confirmer = { confirmOverwrite: vi.fn() };
    expect(await new ConfirmOverwrite(check).confirm({ fileHandle: handle, baselineBytes: utf8("# Doc\n"), baselineTime: 1000, confirmer })).toMatchObject({ answer: "mayWrite" });
    expect(confirmer.confirmOverwrite).not.toHaveBeenCalled();
  });

  it("AT-FCC-02 should take a size that differs as a change, and not read the content", async () => {
    const file = diskFile("# Doc, longer now\n", 2000);
    const seen = await new CheckFileChange(access(file)).inspect(handle, utf8("# Doc\n"));
    expect(seen.state).toBe("changed");
    expect(seen.diskTime).toBe(2000);
    expect(file.readBytes).not.toHaveBeenCalled();
  });

  it("AT-FCC-03 should take the same size with other bytes as a change (also with the same time)", async () => {
    const file = diskFile("# Dog\n", 1000);
    const seen = await new CheckFileChange(access(file)).inspect(handle, utf8("# Doc\n"));
    expect(seen.state).toBe("changed");
    expect(file.readBytes).toHaveBeenCalledTimes(1);
  });

  it("AT-FCC-04 (INV-111 (2)) should give same when only the time changed", async () => {
    const seen = await new CheckFileChange(access(diskFile("# Doc\n", 99999))).inspect(handle, utf8("# Doc\n"));
    expect(seen).toMatchObject({ state: "same", diskTime: 99999 });
  });

  it("AT-FCC-05 should answer gone from inspect and ConfirmOverwrite for a file that is not there any more, and not ask", async () => {
    const check = new CheckFileChange(access("gone"));
    expect(await check.inspect(handle, utf8("x"))).toEqual({ state: "gone", diskTime: null, stamp: null, bytes: null });
    const confirmer = { confirmOverwrite: vi.fn() };
    expect(await new ConfirmOverwrite(check).confirm({ fileHandle: handle, baselineBytes: utf8("x"), baselineTime: 1, confirmer })).toMatchObject({ answer: "gone" });
    expect(confirmer.confirmOverwrite).not.toHaveBeenCalled();
  });

  it.each([
    ["the file cannot be opened", () => access("unreadable"), utf8("# Doc\n"), null],
    ["the content cannot be read", () => access(diskFile("# Doc\n", 3000, false)), utf8("# Doc\n"), 3000],
    ["the document has no baseline bytes", () => access(diskFile("# Doc\n", 3000)), null, 3000],
  ])("AT-FCC-06 should give unreadable when %s", async (_name, makeAccess, baselineBytes, diskTime) => {
    const seen = await new CheckFileChange(makeAccess()).inspect(handle, baselineBytes);
    expect(seen.state).toBe("unreadable");
    expect(seen.diskTime).toBe(diskTime);
  });

  it("AT-FCC-07 should give canceled on Cancel, and not read the file again", async () => {
    const fa = access(diskFile("# Other\n", 2000));
    const confirmer = { confirmOverwrite: vi.fn().mockResolvedValue(false) };
    const answer = await confirming(fa).confirm({ fileHandle: handle, baselineBytes: utf8("# Doc\n"), baselineTime: 1000, confirmer });
    expect(answer).toMatchObject({ answer: "canceled" });
    expect(fa.openFile).toHaveBeenCalledTimes(1);
  });

  it("AT-FCC-08 (INV-111 (5)) should give mayWrite after one more read of size and time on Overwrite when the file did not move while asked", async () => {
    const changed = diskFile("# Other\n", 2000);
    const fa = access(changed);
    const confirmer = { confirmOverwrite: vi.fn().mockResolvedValue(true) };
    const answer = await confirming(fa).confirm({ fileHandle: handle, baselineBytes: utf8("# Doc\n"), baselineTime: 1000, confirmer });
    expect(answer).toMatchObject({ answer: "mayWrite" });
    expect(confirmer.confirmOverwrite).toHaveBeenCalledTimes(1);
    expect(fa.openFile).toHaveBeenCalledTimes(2);
  });

  it("AT-FCC-09 (INV-111 (5)) should start the check again and ask again when the file moved while the modal was open", async () => {
    const first = diskFile("# Other\n", 2000);
    const moved = diskFile("# Other, again\n", 2500);
    const fa = access(first, moved);
    const confirmer = { confirmOverwrite: vi.fn().mockResolvedValue(true) };
    const answer = await confirming(fa).confirm({ fileHandle: handle, baselineBytes: utf8("# Doc\n"), baselineTime: 1000, confirmer });
    expect(answer).toMatchObject({ answer: "mayWrite" });
    expect(confirmer.confirmOverwrite.mock.calls.map(([facts]) => facts.diskTime)).toEqual([2000, 2500]);
  });

  it("AT-FCC-10 should give the modal the reason and both times, with null for a baseline time that is not known", async () => {
    const unknown = { confirmOverwrite: vi.fn().mockResolvedValue(false) };
    await confirming(access(diskFile("# Other\n", 2000))).confirm({ fileHandle: handle, baselineBytes: utf8("# Doc\n"), baselineTime: null, confirmer: unknown });
    expect(unknown.confirmOverwrite).toHaveBeenCalledWith({ reason: "changed", baselineTime: null, diskTime: 2000 });
    const confirmer = { confirmOverwrite: vi.fn().mockResolvedValue(false) };
    await confirming(access("unreadable")).confirm({ fileHandle: handle, baselineBytes: utf8("# Doc\n"), baselineTime: 1000, confirmer });
    expect(confirmer.confirmOverwrite).toHaveBeenCalledWith({ reason: "unreadable", baselineTime: 1000, diskTime: null });
  });

  it("AT-FCC-14 (INV-25, INV-111 (5)) should answer gone, and not ask again, when the file went away while the modal was open", async () => {
    const fa = access(diskFile("# Other\n", 2000), "gone");
    const confirmer = { confirmOverwrite: vi.fn().mockResolvedValue(true) };
    expect(await confirming(fa).confirm({ fileHandle: handle, baselineBytes: utf8("# Doc\n"), baselineTime: 1000, confirmer })).toMatchObject({ answer: "gone" });
    expect(confirmer.confirmOverwrite).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["mayWrite after one question when it could not be read before either", ["unreadable", "unreadable"] as const, "mayWrite", 1],
    ["another question when it was read before", [diskFile("# Other\n", 2000), "unreadable"] as const, "canceled", 2],
  ])("AT-FCC-15 (INV-111 (5)) should answer for a file that cannot be opened after Overwrite: %s", async (_name, files, expected, asked) => {
    const confirmer = { confirmOverwrite: vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false) };
    expect(await confirming(access(...files)).confirm({ fileHandle: handle, baselineBytes: utf8("# Doc\n"), baselineTime: 1000, confirmer })).toMatchObject({ answer: expected });
    expect(confirmer.confirmOverwrite).toHaveBeenCalledTimes(asked);
  });

  it("AT-FCC-11 should compare in areSameBytes and isSameStamp", () => {
    expect(areSameBytes(utf8("ab"), utf8("ab"))).toBe(true);
    expect(areSameBytes(utf8("ab"), utf8("ac"))).toBe(false);
    expect(areSameBytes(utf8("ab"), utf8("abc"))).toBe(false);
    expect(isSameStamp(null, null)).toBe(true);
    expect(isSameStamp(null, { size: 1, lastModified: 1 })).toBe(false);
    expect(isSameStamp({ size: 1, lastModified: 1 }, { size: 1, lastModified: 1 })).toBe(true);
    expect(isSameStamp({ size: 1, lastModified: 1 }, { size: 1, lastModified: 2 })).toBe(false);
  });

  it.each([
    ["the same size as the baseline", "# Oth\n"],
    ["another size than the baseline (the modal's version is read too)", "# Other app\n"],
  ])("AT-FCC-12 (INV-111 (5)) should write without asking again when after Overwrite only the time moved (%s) (JGQA F4 = a)", async (_name, text) => {
    const fa = access(diskFile(text, 2000), diskFile(text, 2600));
    const confirmer = { confirmOverwrite: vi.fn().mockResolvedValue(true) };
    const answer = await confirming(fa).confirm({ fileHandle: handle, baselineBytes: utf8("# Doc\n"), baselineTime: 1000, confirmer });
    expect(answer).toMatchObject({ answer: "mayWrite" });
    expect(confirmer.confirmOverwrite).toHaveBeenCalledTimes(1);
  });

  it("AT-FCC-13 (INV-111 (5)) should ask again when after Overwrite the content moved with the same size", async () => {
    const fa = access(diskFile("# Oth\n", 2000), diskFile("# Otx\n", 2600));
    const confirmer = { confirmOverwrite: vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false) };
    const answer = await confirming(fa).confirm({ fileHandle: handle, baselineBytes: utf8("# Doc\n"), baselineTime: 1000, confirmer });
    expect(answer).toMatchObject({ answer: "canceled" });
    expect(confirmer.confirmOverwrite.mock.calls.map(([facts]) => facts.diskTime)).toEqual([2000, 2600]);
  });

  it("AT-FCC-16 should skip a changed file above the read limit and read a changed file exactly at the limit", async () => {
    const oversized = oversizedFile();
    const bytesAtLimit = oversizedBytes.subarray(0, CONFIG.fileDrop.maxBytes);
    const atLimit = {
      size: bytesAtLimit.length,
      lastModified: 2000,
      readBytes: vi.fn(async () => bytesAtLimit),
    };
    const check = new CheckFileChange(access(oversized, atLimit, oversized));
    const baselineBytes = utf8("# Doc\n");

    const skipped = await check.inspect(handle, baselineBytes, { readAll: true });
    expect(skipped.state).toBe("changed");
    expect(skipped.bytes).toBeNull();
    expect(oversized.readBytes).not.toHaveBeenCalled();

    const seen = await check.inspect(handle, baselineBytes, { readAll: true });
    expect(seen.state).toBe("changed");
    expect(seen.bytes).toBe(bytesAtLimit);
    expect(atLimit.readBytes).toHaveBeenCalledTimes(1);

    expect(await check.compareWithSeen(handle, seen)).toBe("moved");
    expect(oversized.readBytes).not.toHaveBeenCalled();
  });

  it("AT-FCC-17 should ask once and write only on Overwrite for a changed file above the read limit", async () => {
    for (const isConfirmed of [true, false]) {
      const file = oversizedFile();
      const fileAccess = fakeFileAccess();
      vi.spyOn(fileAccess, "openFile").mockResolvedValue(file);
      const writer = new WriteDocumentFile(fileAccess, new ConfirmOverwrite(new CheckFileChange(fileAccess)));
      const fileHandle = fakeFileHandle({ name: "doc.md" });
      const confirmer = { confirmOverwrite: vi.fn().mockResolvedValue(isConfirmed) };
      const outcome = await writer.execute({
        access: writer.startAccess(fileHandle, false, { fileName: fileHandle.name, kind: "markdown" }),
        fileName: fileHandle.name,
        fileToRecognize: null,
        diskBase: { baselineBytes: utf8("# Doc\n"), baselineTime: 1000 },
        contentFor: () => ({ data: "# Saved\n" }),
        confirmer,
      });

      expect(confirmer.confirmOverwrite).toHaveBeenCalledExactlyOnceWith({ reason: "changed", baselineTime: 1000, diskTime: 2000 });
      expect(outcome.event).toBe(isConfirmed ? "fileWritten" : "saveCanceled");
      expect(fileAccess.writes.map(({ text }) => text)).toEqual(isConfirmed ? ["# Saved\n"] : []);
      expect(file.readBytes).not.toHaveBeenCalled();
    }
  });

  it("AT-FCC-18 should ask only for changed bytes when the file and baseline have the same size above the read limit", async () => {
    const file = oversizedFile();
    const overwrite = confirming(access(file));
    const confirmer = { confirmOverwrite: vi.fn().mockResolvedValue(false) };
    const request = { fileHandle: handle, baselineBytes: oversizedBytes, baselineTime: 1000, confirmer };

    expect(await overwrite.confirm(request)).toMatchObject({ answer: "mayWrite" });
    expect(confirmer.confirmOverwrite).not.toHaveBeenCalled();
    expect(file.readBytes).toHaveBeenCalledTimes(1);

    const changedBytes = oversizedBytes.slice();
    changedBytes[0] = 1;
    file.readBytes.mockResolvedValueOnce(changedBytes);

    expect(await overwrite.confirm(request)).toMatchObject({ answer: "canceled" });
    expect(confirmer.confirmOverwrite).toHaveBeenCalledExactlyOnceWith({ reason: "changed", baselineTime: 1000, diskTime: 2000 });
    expect(file.readBytes).toHaveBeenCalledTimes(2);
  });

  it("AT-FCC-19 (INV-111 (13-b)) should ask again when only the time changes for an oversized file whose bytes were skipped", async () => {
    const file = oversizedFile();
    const moved = { ...file, lastModified: 2600 };
    const overwrite = confirming(access(file, moved));
    const confirmer = { confirmOverwrite: vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false) };

    const answer = await overwrite.confirm({ fileHandle: handle, baselineBytes: utf8("# Doc\n"), baselineTime: 1000, confirmer });

    expect(answer).toMatchObject({ answer: "canceled" });
    expect(confirmer.confirmOverwrite.mock.calls.map(([facts]) => facts.diskTime)).toEqual([file.lastModified, moved.lastModified]);
    expect(file.readBytes).not.toHaveBeenCalled();
  });
});
