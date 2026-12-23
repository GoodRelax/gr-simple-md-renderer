import { describe, it, expect, vi } from "vitest";
import DiskChangeNotice from "../js/classes/DiskChangeNotice.ts";
import { deferred } from "./helpers/fakeFs.ts";
import type { InspectResult } from "../js/classes/FileChangeCheck.ts";

// Spec: INV-112, AT-DCN-01, AT-DCN-06.
// Why: The check runs on the return to the tab with fake events and a fake content check.

// Why: The fake window and document only keep their listeners, so a test can send focus and visibilitychange.
function fakeEnv() {
  const listeners: Record<"focus" | "visibilitychange", (() => void)[]> = { focus: [], visibilitychange: [] };
  const win = { addEventListener: (type: keyof typeof listeners, fn: () => void) => listeners[type].push(fn) };
  const doc = { visibilityState: "visible", addEventListener: (type: keyof typeof listeners, fn: () => void) => listeners[type].push(fn) };
  const fire = (type: keyof typeof listeners) => listeners[type].forEach((fn: () => void) => fn());
  return { win, doc, fire };
}

const stamp = (size: number, lastModified: number) => ({ size, lastModified });

/** Summary: The type shall hold what the fake check answers and the document whose file it looks at (a fake handle). */
type Seen = Pick<InspectResult, "state" | "diskTime" | "stamp">;
type Target = { fileHandle: { name: string }; baselineBytes: Uint8Array };

function setup({ seen = { state: "changed", diskTime: 2000, stamp: stamp(9, 2000) } }: { seen?: Seen } = {}) {
  const env = fakeEnv();
  const target: Target = { fileHandle: { name: "doc.md" }, baselineBytes: new Uint8Array([1, 2, 3]) };
  const deps = {
    current: target as Target | null,
    target: vi.fn((): Target | null => deps.current),
    check: { inspect: vi.fn(async (): Promise<Seen> => seen) },
    notify: vi.fn(),
  };
  const notice = new DiskChangeNotice(env.win as unknown as Window, env.doc as unknown as Document, { target: deps.target, check: deps.check, notify: deps.notify } as unknown as ConstructorParameters<typeof DiskChangeNotice>[2]);
  return { env, deps, notice, target };
}

describe("DiskChangeNotice (INV-112)", () => {
  it("AT-DCN-01 should give one notice when the content changed, and start the check on both focus and visibilitychange", async () => {
    const t = setup();
    await t.notice.checkNow();
    expect(t.deps.check.inspect).toHaveBeenCalledWith(t.target.fileHandle, t.target.baselineBytes);
    expect(t.deps.notify.mock.calls).toEqual([[t.target]]); // Spec: INV-112.
    // Why: An event that comes during a check is dropped (INV-112 (3)), so each event comes after the check before it has ended.
    const checkEnded = () => new Promise((resolve) => setTimeout(resolve, 0));
    t.env.fire("focus");
    await checkEnded();
    expect(t.deps.check.inspect).toHaveBeenCalledTimes(2);
    t.env.fire("visibilitychange");
    await checkEnded();
    expect(t.deps.check.inspect).toHaveBeenCalledTimes(3);
  });

  it("AT-DCN-02 (INV-112 (4)) should tell the same version on disk once, and a new version again", async () => {
    const t = setup();
    await t.notice.checkNow();
    await t.notice.checkNow();
    expect(t.deps.notify).toHaveBeenCalledTimes(1);
    t.deps.check.inspect.mockResolvedValue({ state: "changed", diskTime: 3000, stamp: stamp(12, 3000) });
    await t.notice.checkNow();
    expect(t.deps.notify).toHaveBeenCalledTimes(2);
  });

  it.each<[name: string, inspect: () => Promise<Seen>]>([
    ["only the time changed (same)", async () => ({ state: "same", diskTime: 5000, stamp: stamp(3, 5000) })],
    ["the file can't be read", async () => ({ state: "unreadable", diskTime: null, stamp: null })],
    ["the file is gone (NotFoundError)", async () => Promise.reject(new DOMException("gone", "NotFoundError"))],
  ])("AT-DCN-03 (INV-112 (2)) should give no notice when %s", async (_name, inspect) => {
    const t = setup();
    t.deps.check.inspect.mockImplementation(inspect);
    await t.notice.checkNow();
    expect(t.deps.notify).not.toHaveBeenCalled();
  });

  it("AT-DCN-04 (INV-112 (3)) should drop the events that come during a check, one check at a time", async () => {
    const t = setup();
    const pending = deferred<Seen>();
    t.deps.check.inspect.mockReturnValue(pending.promise);
    const first = t.notice.checkNow();
    t.env.fire("focus");
    t.env.fire("visibilitychange");
    expect(t.deps.check.inspect).toHaveBeenCalledTimes(1);
    pending.resolve({ state: "changed", diskTime: 2000, stamp: stamp(9, 2000) });
    await first;
    expect(t.deps.notify).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["another document opened", (t: ReturnType<typeof setup>) => ({ fileHandle: { name: "other.md" }, baselineBytes: new Uint8Array([9]) })],
    ["a Reload or a save gave new baseline bytes", (t: ReturnType<typeof setup>) => ({ fileHandle: t.target.fileHandle, baselineBytes: new Uint8Array([1, 2, 3]) })],
    ["a save started (no target)", () => null],
  ])("AT-DCN-05 (INV-112 (5)) should drop the result when %s during the read", async (_name, next) => {
    const t = setup();
    const pending = deferred<Seen>();
    t.deps.check.inspect.mockReturnValue(pending.promise);
    const running = t.notice.checkNow();
    t.deps.current = next(t);
    pending.resolve({ state: "changed", diskTime: 2000, stamp: stamp(9, 2000) });
    await running;
    expect(t.deps.notify).not.toHaveBeenCalled();
  });

  it("AT-DCN-06 should not check when a tab turns hidden or when there is no target", async () => {
    const t = setup();
    t.env.doc.visibilityState = "hidden";
    t.env.fire("visibilitychange");
    t.deps.current = null;
    await t.notice.checkNow();
    expect(t.deps.check.inspect).not.toHaveBeenCalled();
  });
});
