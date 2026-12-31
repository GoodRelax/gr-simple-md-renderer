import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect, vi } from "vitest";
import TabReturnListener from "../js/classes/TabReturnListener.ts";
import TellFileChangedOnDisk from "../js/classes/TellFileChangedOnDisk.ts";
import { deferred } from "./helpers/fakeFs.ts";
import type { InspectResult } from "../js/classes/CheckFileChange.ts";

// Spec: INV-112, AT-DCN-01, AT-DCN-06, AT-DCN-11, AT-DCN-12, AT-DCN-13.
// Why: The check runs with a fake content check, and the return to the tab with fake events.

const stamp = (size: number, lastModified: number) => ({ size, lastModified });

/** Summary: The type shall hold what the fake check answers and a document whose file it looks at (a fake handle). */
type Seen = Pick<InspectResult, "state" | "diskTime" | "stamp">;
type Opened = { fileHandle: { name: string } | null; baselineBytes: Uint8Array | null };

const NONE: Opened = { fileHandle: null, baselineBytes: null };
const CHANGED: Seen = { state: "changed", diskTime: 2000, stamp: stamp(9, 2000) };

function setup(opened: Opened = { fileHandle: { name: "doc.md" }, baselineBytes: new Uint8Array([1, 2, 3]) }) {
  // Summary: The two holders shall tell of these documents; a test puts others in.
  const now = { markdown: opened, code: NONE };
  const inspect = vi.fn(async (): Promise<Seen> => CHANGED);
  const notifyDiskChanged = vi.fn<(isStillTarget: () => boolean) => void>();
  const diskCheck = new TellFileChangedOnDisk({
    currentCodeDocument: {
      get fileHandle() {
        return now.code.fileHandle;
      },
      diskBase: () => ({ baselineBytes: now.code.baselineBytes, baselineTime: null }),
    },
    documents: {
      get location() {
        return { fileHandle: now.markdown.fileHandle };
      },
      get session() {
        return { baselineFileBytes: now.markdown.baselineBytes };
      },
    },
    checkFileChange: { inspect },
    notice: { notifyDiskChanged },
  } as unknown as ConstructorParameters<typeof TellFileChangedOnDisk>[0]);
  return { now, inspect, notifyDiskChanged, diskCheck };
}

describe("TellFileChangedOnDisk (INV-112)", () => {
  it("AT-DCN-01 should give one notice when the content changed", async () => {
    const t = setup();
    await t.diskCheck.checkFile();
    expect(t.inspect.mock.calls).toEqual([[t.now.markdown.fileHandle, t.now.markdown.baselineBytes]]);
    expect(t.notifyDiskChanged).toHaveBeenCalledTimes(1); // Spec: INV-112.
  });

  it("AT-DCN-02 (INV-112 (4)) should tell the same version on disk once, and a new version again", async () => {
    const t = setup();
    await t.diskCheck.checkFile();
    await t.diskCheck.checkFile();
    expect(t.notifyDiskChanged).toHaveBeenCalledTimes(1);
    t.inspect.mockResolvedValue({ state: "changed", diskTime: 3000, stamp: stamp(12, 3000) });
    await t.diskCheck.checkFile();
    expect(t.notifyDiskChanged).toHaveBeenCalledTimes(2);
  });

  it.each<[name: string, inspect: () => Promise<Seen>]>([
    ["only the time changed (same)", async () => ({ state: "same", diskTime: 5000, stamp: stamp(3, 5000) })],
    ["the file can't be read", async () => ({ state: "unreadable", diskTime: null, stamp: null })],
    ["the file is gone", async () => ({ state: "gone", diskTime: null, stamp: null })],
  ])("AT-DCN-03 (INV-112 (2)) should give no notice when %s", async (_name, inspect) => {
    const t = setup();
    t.inspect.mockImplementation(inspect);
    await t.diskCheck.checkFile();
    expect(t.notifyDiskChanged).not.toHaveBeenCalled();
  });

  it("AT-DCN-04 (INV-112 (3)) should drop what is asked during a check, one check at a time, and check again after one that failed", async () => {
    const t = setup();
    const pending = deferred<Seen>();
    t.inspect.mockReturnValue(pending.promise);
    const first = t.diskCheck.checkFile();
    await t.diskCheck.checkFile();
    expect(t.inspect).toHaveBeenCalledTimes(1);
    pending.resolve(CHANGED);
    await first;
    expect(t.notifyDiskChanged).toHaveBeenCalledTimes(1);
    t.inspect.mockRejectedValue(new RangeError("a check that fails"));
    await expect(t.diskCheck.checkFile()).rejects.toThrow(RangeError);
    await expect(t.diskCheck.checkFile()).rejects.toThrow(RangeError);
    expect(t.inspect).toHaveBeenCalledTimes(3);
  });

  // Summary: The list shall hold what can come between a look at the file and its answer, or between the notice and the press.
  const REPLACED: [name: string, change: (t: ReturnType<typeof setup>) => void][] = [
    ["another document opened", (t) => (t.now.markdown = { fileHandle: { name: "other.md" }, baselineBytes: new Uint8Array([9]) })],
    ["a code document opened", (t) => (t.now.code = { fileHandle: { name: "a.py" }, baselineBytes: new Uint8Array([1, 2, 3]) })],
    ["a Reload or a save gave new baseline bytes", (t) => (t.now.markdown = { ...t.now.markdown, baselineBytes: new Uint8Array([1, 2, 3]) })],
    ["the document was cleared", (t) => (t.now.markdown = NONE)],
    ["a save started", (t) => t.diskCheck.noteSaving(true)],
  ];

  it.each(REPLACED)("AT-DCN-05 (INV-112 (5)) should drop the result when %s during the read", async (_name, change) => {
    const t = setup();
    const pending = deferred<Seen>();
    t.inspect.mockReturnValue(pending.promise);
    const running = t.diskCheck.checkFile();
    change(t);
    pending.resolve(CHANGED);
    await running;
    expect(t.notifyDiskChanged).not.toHaveBeenCalled();
  });

  it.each(REPLACED)("AT-DCN-12 (INV-112 (6)) should tell at the press that the document is no longer the one of the notice when %s, and that it is until then", async (_name, change) => {
    const t = setup();
    await t.diskCheck.checkFile();
    const isStillTarget = t.notifyDiskChanged.mock.calls[0][0];
    expect(isStillTarget()).toBe(true);
    change(t);
    expect(isStillTarget()).toBe(false);
  });

  it("AT-DCN-12b (INV-112 (1)(6)) should take the document as the same again after a save that ended without writing", async () => {
    const t = setup();
    await t.diskCheck.checkFile();
    const isStillTarget = t.notifyDiskChanged.mock.calls[0][0];
    t.diskCheck.noteSaving(true);
    t.diskCheck.noteSaving(false);
    expect(isStillTarget()).toBe(true);
  });

  it.each<[name: string, change: (t: ReturnType<typeof setup>) => void]>([
    ["without a document", (t) => (t.now.markdown = NONE)],
    ["for a document without a file handle", (t) => (t.now.markdown = { ...t.now.markdown, fileHandle: null })],
    ["for a document without baseline bytes", (t) => (t.now.markdown = { ...t.now.markdown, baselineBytes: null })],
    ["while a save goes on", (t) => t.diskCheck.noteSaving(true)],
  ])("AT-DCN-11 (INV-112 (1)) should look at no file %s", async (_name, change) => {
    const t = setup();
    change(t);
    await t.diskCheck.checkFile();
    expect(t.inspect).not.toHaveBeenCalled();
  });
});

describe("TabReturnListener (INV-112)", () => {
  it("AT-DCN-06 should tell of a focus and of a tab that shows again, not of a tab that hides", () => {
    const win = new EventTarget();
    const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
    const tabReturned = vi.fn();
    new TabReturnListener(win as unknown as Window, doc as unknown as Document, tabReturned);
    win.dispatchEvent(new Event("focus"));
    expect(tabReturned).toHaveBeenCalledTimes(1);
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(tabReturned).toHaveBeenCalledTimes(2);
    doc.visibilityState = "hidden";
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(tabReturned).toHaveBeenCalledTimes(2);
  });

  // Why: No unit test runs main.ts, and without this line the check would look at the file, and Reload would be offered, in the middle of a save.
  it("AT-DCN-13 (INV-112 (1-a)) should be led in main.ts to the check, which hears there when a save goes on", () => {
    const main = readFileSync(resolve(import.meta.dirname, "../js/main.ts"), "utf8");
    expect(main).toContain('oneSave.listenToSaveState((state) => tellFileChangedOnDisk.noteSaving(state !== "idle"));');
    expect(main).toContain("new TabReturnListener(window, document, () => void tellFileChangedOnDisk.checkFile());");
  });
});
