import { describe, it, expect, vi } from "vitest";
import CheckFileChange from "../js/classes/CheckFileChange.ts";
import ConfirmOverwrite from "../js/classes/ConfirmOverwrite.ts";
import { areSameBytes } from "../js/ranges.ts";
import { domError } from "./helpers/fakeFs.ts";
import { isSameStamp } from "../js/fileStamps.ts";

const utf8 = (text: string) => new TextEncoder().encode(text);

// Summary: The function shall return a file-like value with a size, a time and bytes.
// Why: arrayBuffer is a spy, so a test can tell whether the content was read.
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

// Summary: The function shall return a fake file access whose getFile returns the next value of a list and throws an error value.
// Why: The last value repeats.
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

const confirming = (fileAccess: ReturnType<typeof access>) => new ConfirmOverwrite(new CheckFileChange(fileAccess));

const handle = { name: "doc.md" } as FileSystemFileHandle;

describe("CheckFileChange and ConfirmOverwrite (INV-111)", () => {
  it("AT-FCC-01 should give same for the same content and time, and let ConfirmOverwrite write without asking", async () => {
    const file = diskFile("# Doc\n");
    const check = new CheckFileChange(access(file));
    const seen = await check.inspect(handle, utf8("# Doc\n"));
    expect(seen).toMatchObject({ state: "same", diskTime: 1000, stamp: { size: 6, lastModified: 1000 } });
    expect([...(seen.bytes as Uint8Array)]).toEqual([...utf8("# Doc\n")]); // Why: the content read is kept as the version a modal would show (INV-111 (5))
    const confirmer = { confirmOverwrite: vi.fn() };
    expect(await new ConfirmOverwrite(check).confirm({ fileHandle: handle, baselineBytes: utf8("# Doc\n"), baselineTime: 1000, confirmer })).toBe("mayWrite");
    expect(confirmer.confirmOverwrite).not.toHaveBeenCalled();
  });

  it("AT-FCC-02 should take a size that differs as a change, and not read the content", async () => {
    const file = diskFile("# Doc, longer now\n", 2000);
    const seen = await new CheckFileChange(access(file)).inspect(handle, utf8("# Doc\n"));
    expect(seen.state).toBe("changed");
    expect(seen.diskTime).toBe(2000);
    expect(file.arrayBuffer).not.toHaveBeenCalled();
  });

  it("AT-FCC-03 should take the same size with other bytes as a change (also with the same time)", async () => {
    const file = diskFile("# Dog\n", 1000);
    const seen = await new CheckFileChange(access(file)).inspect(handle, utf8("# Doc\n"));
    expect(seen.state).toBe("changed");
    expect(file.arrayBuffer).toHaveBeenCalledTimes(1);
  });

  it("AT-FCC-04 (INV-111 (2)) should give same when only the time changed", async () => {
    const seen = await new CheckFileChange(access(diskFile("# Doc\n", 99999))).inspect(handle, utf8("# Doc\n"));
    expect(seen).toMatchObject({ state: "same", diskTime: 99999 });
  });

  it("AT-FCC-05 should let NotFoundError pass through inspect and ConfirmOverwrite", async () => {
    const check = new CheckFileChange(access(domError("NotFoundError")));
    await expect(check.inspect(handle, utf8("x"))).rejects.toMatchObject({ name: "NotFoundError" });
    const confirmer = { confirmOverwrite: vi.fn() };
    await expect(new ConfirmOverwrite(check).confirm({ fileHandle: handle, baselineBytes: utf8("x"), baselineTime: 1, confirmer })).rejects.toMatchObject({ name: "NotFoundError" });
    expect(confirmer.confirmOverwrite).not.toHaveBeenCalled();
  });

  it.each([
    ["getFile fails (NotAllowedError)", () => access(domError("NotAllowedError")), utf8("# Doc\n"), null],
    ["the content read fails (NotReadableError)", () => access(diskFile("# Doc\n", 3000, domError("NotReadableError"))), utf8("# Doc\n"), 3000],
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
    expect(answer).toBe("canceled");
    expect(fa.getFile).toHaveBeenCalledTimes(1);
  });

  it("AT-FCC-08 (INV-111 (5)) should give mayWrite after one more read of size and time on Overwrite when the file did not move while asked", async () => {
    const changed = diskFile("# Other\n", 2000);
    const fa = access(changed as unknown as File);
    const confirmer = { confirmOverwrite: vi.fn().mockResolvedValue(true) };
    const answer = await confirming(fa).confirm({ fileHandle: handle, baselineBytes: utf8("# Doc\n"), baselineTime: 1000, confirmer });
    expect(answer).toBe("mayWrite");
    expect(confirmer.confirmOverwrite).toHaveBeenCalledTimes(1);
    expect(fa.getFile).toHaveBeenCalledTimes(2);
  });

  it("AT-FCC-09 (INV-111 (5)) should start the check again and ask again when the file moved while the modal was open", async () => {
    const first = diskFile("# Other\n", 2000);
    const moved = diskFile("# Other, again\n", 2500);
    const fa = access(first as unknown as File, moved as unknown as File);
    const confirmer = { confirmOverwrite: vi.fn().mockResolvedValue(true) };
    const answer = await confirming(fa).confirm({ fileHandle: handle, baselineBytes: utf8("# Doc\n"), baselineTime: 1000, confirmer });
    expect(answer).toBe("mayWrite");
    expect(confirmer.confirmOverwrite.mock.calls.map(([facts]) => facts.diskTime)).toEqual([2000, 2500]);
  });

  it("AT-FCC-10 should give the modal the reason and both times, with null for a baseline time that is not known", async () => {
    const unknown = { confirmOverwrite: vi.fn().mockResolvedValue(false) };
    await confirming(access(diskFile("# Other\n", 2000))).confirm({ fileHandle: handle, baselineBytes: utf8("# Doc\n"), baselineTime: null, confirmer: unknown });
    expect(unknown.confirmOverwrite).toHaveBeenCalledWith({ reason: "changed", baselineTime: null, diskTime: 2000 });
    const confirmer = { confirmOverwrite: vi.fn().mockResolvedValue(false) };
    await confirming(access(domError("NotReadableError"))).confirm({ fileHandle: handle, baselineBytes: utf8("# Doc\n"), baselineTime: 1000, confirmer });
    expect(confirmer.confirmOverwrite).toHaveBeenCalledWith({ reason: "unreadable", baselineTime: 1000, diskTime: null });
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
    const fa = access(diskFile(text, 2000) as unknown as File, diskFile(text, 2600));
    const confirmer = { confirmOverwrite: vi.fn().mockResolvedValue(true) };
    const answer = await confirming(fa).confirm({ fileHandle: handle, baselineBytes: utf8("# Doc\n"), baselineTime: 1000, confirmer });
    expect(answer).toBe("mayWrite");
    expect(confirmer.confirmOverwrite).toHaveBeenCalledTimes(1);
  });

  it("AT-FCC-13 (INV-111 (5)) should ask again when after Overwrite the content moved with the same size", async () => {
    const fa = access(diskFile("# Oth\n", 2000) as unknown as File, diskFile("# Otx\n", 2600));
    const confirmer = { confirmOverwrite: vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false) };
    const answer = await confirming(fa).confirm({ fileHandle: handle, baselineBytes: utf8("# Doc\n"), baselineTime: 1000, confirmer });
    expect(answer).toBe("canceled");
    expect(confirmer.confirmOverwrite.mock.calls.map(([facts]) => facts.diskTime)).toEqual([2000, 2600]);
  });
});
