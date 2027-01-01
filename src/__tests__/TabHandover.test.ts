// Spec: INV-149, AT-LKD.
// Summary: The tests shall exercise the one-use channel, the fallback delivery and the deadline without opening a browser tab.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import TabHandover from "../js/classes/TabHandover.ts";
import EventTurn from "../js/classes/EventTurn.ts";
import FolderAccess from "../js/classes/FolderAccess.ts";
import { takeLinkedChannel } from "../js/earlyInput.ts";
import { CONFIG } from "../js/config.ts";
import { deferred } from "./helpers/fakeFs.ts";

class Channel {
  static made: Channel[] = [];
  name: string;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  postMessage = vi.fn((_message: unknown) => {});
  close = vi.fn();

  constructor(name: string) {
    this.name = name;
    Channel.made.push(this);
  }

  message(data: unknown) {
    this.onmessage?.(new MessageEvent("message", { data }));
  }
}

const original = "file:///C:/app/GRSMD.html";
const file = new File(["# Linked"], "b.md");
const handle = { kind: "file", name: file.name, getFile: vi.fn(async () => file) } as unknown as FileSystemFileHandle;
const folder = {
  kind: "directory",
  resolve: vi.fn(async () => ["b.md"]),
  getFileHandle: vi.fn(async () => handle),
} as unknown as FileSystemDirectoryHandle;
const target = { file, handle };

describe("the linked tab handover", () => {
  let close: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    Channel.made = [];
    vi.stubGlobal("BroadcastChannel", Channel);
    close = vi.fn();
    vi.spyOn(window, "open").mockReturnValue({ close } as unknown as Window);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("AT-LKD-122 should use a fresh random fragment and send once after readiness", async () => {
    const handover = new TabHandover(original, new EventTurn());
    const first = handover.openLinkedTab()?.handOver(folder, ["b.md"], target);
    const channel = Channel.made[0];
    expect(channel.name).toMatch(/^grsmd-link-[0-9a-f]{32}$/);
    expect(window.open).toHaveBeenCalledWith(`${original}#${channel.name}`, "_blank");
    channel.message({ ready: true });
    channel.message("received");
    expect(channel.postMessage).not.toHaveBeenCalled();
    channel.message("ready");
    channel.message("ready");
    await Promise.resolve();
    expect(channel.postMessage.mock.calls).toEqual([[{ ...target, folder, names: ["b.md"] }]]);
    channel.message("received");
    expect(await first).toBe(true);
    expect(channel.close).toHaveBeenCalledTimes(1);
    channel.message("ready");
    expect(channel.postMessage).toHaveBeenCalledTimes(1);
    const second = handover.openLinkedTab()?.handOver(folder, ["b.md"], target);
    const another = Channel.made[1];
    expect(another.name).not.toBe(channel.name);
    another.message("ready");
    await Promise.resolve();
    another.message("received");
    expect(await second).toBe(true);
    expect(close).not.toHaveBeenCalled();
  });

  it.each(["throw", "messageerror"])("AT-LKD-123 should send the file alone once after %s", async (failure) => {
    const handover = new TabHandover(original);
    const result = handover.openLinkedTab()?.handOver(folder, ["b.md"], target);
    const channel = Channel.made[0];
    if (failure === "throw") channel.postMessage.mockImplementationOnce(() => { throw new DOMException("", "DataCloneError"); });
    channel.message("ready");
    await Promise.resolve();
    channel.message("fileOnly");
    channel.message("fileOnly");
    channel.message("ready");
    expect(channel.postMessage).toHaveBeenCalledTimes(2);
    expect(channel.postMessage).toHaveBeenLastCalledWith({ file, names: ["b.md"] });
    channel.message("received");
    expect(await result).toBe(true);
    expect(channel.close).toHaveBeenCalledTimes(1);
  });

  it("AT-LKD-124 should end the unanswered handover and ignore a late request", async () => {
    const result = new TabHandover(original).openLinkedTab()?.handOver(folder, ["b.md"], target);
    const channel = Channel.made[0];
    const late = channel.onmessage;
    await vi.advanceTimersByTimeAsync(CONFIG.linkedDocuments.handoverTimeoutMs);
    expect(await result).toBe(false);
    expect(close).not.toHaveBeenCalled();
    expect(channel.close).toHaveBeenCalledTimes(1);
    late?.(new MessageEvent("message", { data: "ready" }));
    expect(channel.postMessage).not.toHaveBeenCalled();
  });

  it("INV-149 should leave a ready tab in charge of closing after the sender times out", async () => {
    const result = new TabHandover(original).openLinkedTab()?.handOver(folder, ["b.md"], target);
    const channel = Channel.made[0];
    channel.message("ready");
    await vi.advanceTimersByTimeAsync(CONFIG.linkedDocuments.handoverTimeoutMs);
    expect(await result).toBe(false);
    expect(channel.postMessage).toHaveBeenCalledOnce();
    expect(channel.close).toHaveBeenCalledOnce();
    expect(close).not.toHaveBeenCalled();
  });

  it("INV-149 should notify the waiting tab when the opening ends before delivery", async () => {
    const tab = new TabHandover(original).openLinkedTab();
    const channel = Channel.made[0];
    tab?.cancel();
    channel.message("ready");
    await Promise.resolve();
    expect(channel.postMessage.mock.calls).toEqual([["cancelled"]]);
    expect(channel.close).toHaveBeenCalledOnce();
    expect(close).not.toHaveBeenCalled();
  });

  it.each(["ready", "fileOnly"])("AT-LKD-141 should cancel delivery after a document change before %s", async (message) => {
    const isCurrent = vi.fn(() => true);
    const result = new TabHandover(original).openLinkedTab()?.handOver(folder, ["b.md"], target, isCurrent);
    const channel = Channel.made[0];
    if (message === "fileOnly") {
      channel.message("ready");
      await Promise.resolve();
      expect(channel.postMessage.mock.calls).toEqual([[{ ...target, folder, names: ["b.md"] }]]);
      channel.postMessage.mockClear();
    }
    isCurrent.mockReturnValue(false);
    channel.message(message);
    await Promise.resolve();
    expect(channel.postMessage.mock.calls).toEqual([["cancelled"]]);
    expect(await result).toBe(false);
    expect(channel.close).toHaveBeenCalledOnce();
  });

  it("AT-LKD-125 should close the channel when a pop-up is blocked", async () => {
    vi.mocked(window.open).mockReturnValue(null);
    expect(new TabHandover(original).openLinkedTab()).toBeNull();
    expect(Channel.made[0].close).toHaveBeenCalledTimes(1);
    expect(Channel.made[0].postMessage).not.toHaveBeenCalled();
  });

  it("AT-LKD-126 should remove the handover fragment and cut the opener immediately", () => {
    const name = `grsmd-link-${"a".repeat(32)}`;
    const replaceState = vi.fn();
    const page = {
      location: { href: `${original}#${name}`, hash: `#${name}` },
      opener: {},
      history: { state: null, replaceState },
    };
    const channel = takeLinkedChannel(page as unknown as Window);
    expect(channel?.name).toBe(name);
    expect(replaceState).toHaveBeenCalledWith(null, "", original);
    expect(page.opener).toBeNull();
    page.location.hash = "#heading";
    expect(takeLinkedChannel(page as unknown as Window)).toBeNull();
    expect(replaceState).toHaveBeenCalledTimes(1);
  });

  it("AT-LKD-127 should ignore malformed deliveries and accept the first valid file only", async () => {
    const channel = new Channel("private");
    const open = vi.fn(async () => {});
    const toasts = document.createElement("div");
    const handover = new TabHandover(original);
    const receiving = handover.receive(channel as unknown as BroadcastChannel, new FolderAccess(null, null), toasts, open, () => true);
    expect(toasts.textContent).toBe(CONFIG.messages.linkedDocuments.opening);
    expect(channel.postMessage.mock.calls).toEqual([["ready"]]);
    channel.message(null);
    channel.message({ file, names: ["..", "b.md"] });
    channel.message({ file, names: ["other.md"] });
    channel.message({ file, names: ["b.md"], handle });
    channel.message({ file: { name: "b.md" }, names: ["b.md"] });
    expect(open).not.toHaveBeenCalled();
    channel.message({ ...target, folder, names: ["b.md"] });
    channel.message({ file, names: ["b.md"] });
    await receiving;
    expect(channel.postMessage.mock.calls).toEqual([["ready"], ["received"]]);
    expect(channel.close).toHaveBeenCalledTimes(1);
    expect(open.mock.calls).toEqual([[file, { folder, handle, names: ["b.md"] }, expect.any(Function)]]);
    expect(toasts.childElementCount).toBe(0);
  });

  it("AT-LKD-128 should request a file without handles once on a receiving error", async () => {
    const channel = new Channel("private");
    const open = vi.fn(async () => {});
    const receiving = new TabHandover(original).receive(channel as unknown as BroadcastChannel, new FolderAccess(null, null), null, open, () => true);
    channel.onmessageerror?.();
    channel.onmessageerror?.();
    expect(channel.postMessage.mock.calls).toEqual([["ready"], ["fileOnly"]]);
    channel.message({ file, names: ["b.md"] });
    await receiving;
    expect(open.mock.calls).toEqual([[file, null, expect.any(Function)]]);
    expect(channel.postMessage).toHaveBeenLastCalledWith("received");
    expect(channel.close).toHaveBeenCalledTimes(1);
  });

  it("INV-149 should acknowledge the first delivery with a matching location", async () => {
    const channel = new Channel("private");
    const open = vi.fn(async () => {});
    const checked = deferred<string[]>();
    vi.spyOn(folder, "resolve").mockReturnValueOnce(checked.promise);
    const receiving = new TabHandover(original).receive(
      channel as unknown as BroadcastChannel, new FolderAccess(null, null), null, open, () => true,
    );
    channel.message({ ...target, folder, names: ["different", "b.md"] });
    expect(channel.postMessage.mock.calls).toEqual([["ready"]]);
    checked.resolve(["b.md"]);
    channel.message({ ...target, folder, names: ["b.md"] });
    await receiving;
    expect(channel.postMessage.mock.calls).toEqual([["ready"], ["received"]]);
    expect(open.mock.calls).toEqual([[file, { folder, handle, names: ["b.md"] }, expect.any(Function)]]);
  });

  it("INV-149 should open the delivered file when the shared permission cannot be used", async () => {
    const channel = new Channel("private");
    const open = vi.fn(async () => {});
    vi.spyOn(folder, "resolve").mockRejectedValueOnce(new DOMException("", "NotAllowedError"));
    const receiving = new TabHandover(original).receive(
      channel as unknown as BroadcastChannel, new FolderAccess(null, null), null, open, () => true,
    );
    channel.message({ ...target, folder, names: ["b.md"] });
    await receiving;
    expect(channel.postMessage.mock.calls).toEqual([["ready"], ["received"]]);
    expect(open.mock.calls).toEqual([[file, null, expect.any(Function)]]);
  });

  it.each(["deadline", "cancelled"])("INV-149 should close the empty receiving tab when the handover ends at %s", async (end) => {
    const channel = new Channel("private");
    const open = vi.fn(async () => {});
    const closeSelf = vi.spyOn(window, "close").mockImplementation(() => {});
    const toasts = document.createElement("div");
    const receiving = new TabHandover(original).receive(
      channel as unknown as BroadcastChannel, new FolderAccess(null, null), toasts, open, () => true,
    );
    if (end === "cancelled") channel.message("cancelled");
    else await vi.advanceTimersByTimeAsync(CONFIG.linkedDocuments.handoverTimeoutMs);
    await receiving;
    expect(closeSelf).toHaveBeenCalledOnce();
    expect(channel.close).toHaveBeenCalledOnce();
    expect(open).not.toHaveBeenCalled();
    expect(toasts.childElementCount).toBe(0);
  });

  it("INV-149 should keep a receiving tab with reader input after the deadline", async () => {
    const channel = new Channel("private");
    const open = vi.fn(async () => {});
    const closeSelf = vi.spyOn(window, "close").mockImplementation(() => {});
    const canClose = vi.fn(() => true);
    const receiving = new TabHandover(original).receive(
      channel as unknown as BroadcastChannel, new FolderAccess(null, null), null, open, canClose,
    );
    canClose.mockReturnValue(false);
    await vi.advanceTimersByTimeAsync(CONFIG.linkedDocuments.handoverTimeoutMs);
    await receiving;
    expect(canClose).toHaveBeenCalledOnce();
    expect(closeSelf).not.toHaveBeenCalled();
    expect(channel.close).toHaveBeenCalledOnce();
  });

  it("INV-149 should keep the opening notice during the document read", async () => {
    const channel = new Channel("private");
    const toasts = document.createElement("div");
    const reading = deferred();
    const started = deferred();
    const open = vi.fn(async (_file: File, _place: unknown, stopWaiting: () => void) => {
      started.resolve();
      await reading.promise;
      stopWaiting();
    });
    const receiving = new TabHandover(original).receive(
      channel as unknown as BroadcastChannel, new FolderAccess(null, null), toasts, open, () => true,
    );
    channel.message({ file, names: ["b.md"] });
    await started.promise;
    expect(toasts.textContent).toBe(CONFIG.messages.linkedDocuments.opening);
    reading.resolve();
    await receiving;
    expect(toasts.childElementCount).toBe(0);
  });

  it.each([
    [{} as Window, true, 0],
    [null, false, 0],
    [new TypeError("file:///C:/private/copy.html"), false, 1],
  ])("AT-LKD-156 should open the page of a linked file and tell a blocked tab (%#)", (answer, expected, logged) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const open = vi.spyOn(window, "open").mockImplementation(() => {
      if (answer instanceof Error) throw answer;
      return answer;
    });
    expect(new TabHandover(original).openCopy("file:///C:/private/copy.html")).toBe(expected);
    expect(open.mock.calls).toEqual([["file:///C:/private/copy.html", "_blank"]]);
    expect(log).toHaveBeenCalledTimes(logged);
    expect(JSON.stringify(log.mock.calls)).not.toContain("private");
  });

  it("AT-LKD-145 should only log an error of the opening after the receipt, as a drop does", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const channel = new Channel("private");
    const receiving = new TabHandover(original).receive(
      channel as unknown as BroadcastChannel, new FolderAccess(null, null), null, async () => { throw new TypeError("# Linked"); }, () => true,
    );
    channel.message({ file, names: ["b.md"] });
    await receiving;
    expect(logged.mock.calls).toEqual([["Opening the linked document failed:", "TypeError"]]);
    expect(close).not.toHaveBeenCalled();
  });
});
