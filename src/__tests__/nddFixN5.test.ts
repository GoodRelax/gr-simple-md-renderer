// Spec: INV-149, 11-t, 11-u, 11-v, AT-NF5.

import { afterEach, describe, expect, it, vi } from "vitest";
import { linkedOpeningStateMachine, linkedDeliveryStateMachine, linkedReceiptStateMachine, runLinkedTransition } from "../js/runLinkedTransitions.ts";
import type { StateTable } from "../js/stateTable.ts";
import OpenLinkedDocument from "../js/classes/OpenLinkedDocument.ts";
import TabHandover from "../js/classes/TabHandover.ts";
import FolderAccess from "../js/classes/FolderAccess.ts";
import EventTurn from "../js/classes/EventTurn.ts";
import { canCloseTab } from "../js/domLinkedFiles.ts";
import { isLinkedDocumentPath, linkedFilePath } from "../js/linkedFilePath.ts";
import { takeLinkedChannel } from "../js/earlyInput.ts";
import { CONFIG } from "../js/config.ts";
import { deferred } from "./helpers/fakeFs.ts";

type Expected = Record<string, string[]>;

const openingStates = [
  "starting", "checkingKeptFolder", "choosingFolder", "locatingSource", "askingHigherFolder",
  "choosingHigherFolder", "locatingKeptFolder", "readingTarget", "deliveringFile", "askingLauncher", "ended",
];
const deliveryStates = [
  "waitingForReceiver", "receiverReady", "filePrepared", "canceledBeforeReady", "sentWithHandles", "sentFileOnly", "ended",
];
const receiptStates = [
  "waitingForDelivery", "waitingForFileOnly", "checkingPlace", "checkingPlaceAfterRetry", "confirmingReceipt", "ended",
];

const blocked = "ended tellNoNewTab";
const unanswered = "ended tellNoAnswer";
const cancel = "ended cancelTab";
const refused = "ended tellNoFolderSelected";
const wrong = "ended tellWrongFolder cancelTab";
const failed = "ended tellCannotRead cancelTab";
const choose = "choosingFolder chooseFolder";
const byFolder = "hasBaseOfSource&&isInside:readingTarget openTab readTarget|hasBaseOfSource&&isOutside:askingHigherFolder cancelTab askHigher|hasBaseOfSource&&isUnsafe:ended tellPathProblem cancelTab|hasBaseOfOther:checkingKeptFolder matchSource|hasNoBase:choosingFolder chooseFolder";
const withoutLauncher = `hasNoFolderChoice:ended tellNotOpened|${byFolder}`;
const openingRows: Expected = {
  linkFollowed: [
    `isInLauncherFolder:askingLauncher askLauncher|${byFolder.replaceAll("hasBaseOf", "isOutsideLauncherFolder&&hasBaseOf")}`,
    "-", "-", "-", "-", "-", "-", "-", "-", "-", "-",
  ],
  copyMade: ["-", "-", "-", "-", "-", "-", "-", "-", "-", "ended openCopy", "-"],
  copyRefused: ["-", "-", "-", "-", "-", "-", "-", "-", "-", withoutLauncher, "-"],
  sourceLocated: [
    "-",
    "isInside:readingTarget keepCheckedBase openTab readTarget|isOutside:askingHigherFolder keepCheckedBase cancelTab askHigher|isUnsafe:ended keepCheckedBase tellPathProblem cancelTab",
    "-",
    "isInside:readingTarget keepChosenBase openTab readTarget|isOutside:askingHigherFolder keepChosenBase cancelTab askHigher|isUnsafe:ended keepChosenBase tellPathProblem cancelTab",
    "-", "-",
    "isInside:readingTarget readTarget|isOutside:ended tellCannotRead cancelTab|isUnsafe:ended tellPathProblem cancelTab",
    "-", "-", "-", "-",
  ],
  sourceMissing: ["-", choose, "-", wrong, "-", "-", wrong, "-", "-", "-", "-"],
  higherAccepted: ["-", "-", "-", "-", "choosingHigherFolder chooseFolder", "-", "-", "-", "-", "-", "-"],
  higherDeclined: ["-", "-", "-", "-", "ended", "-", "-", "-", "-", "-", "-"],
  folderChosen: ["-", "-", "locatingSource openTab matchSource", "-", "-", "locatingKeptFolder openTab resolveKeptFolder", "-", "-", "-", "-", "-"],
  folderDeclined: ["-", "-", refused, "-", "-", refused, "-", "-", "-", "-", "-"],
  tabBlocked: ["-", "-", "-", blocked, "-", "-", blocked, blocked, "-", "-", "-"],
  targetRead: ["-", "-", "-", "-", "-", "-", "-", "deliveringFile keepHigherBase sendFile", "-", "-", "-"],
  targetMissing: ["-", "-", "-", "-", "-", "-", "-", "ended tellNotFound cancelTab", "-", "ended tellNotFound", "-"],
  accessFailed: ["-", choose, "ended tellCannotRead", failed, "-", "ended tellCannotRead", failed, "ended forgetBase tellCannotRead cancelTab", "-", withoutLauncher, "-"],
  deliveryEnded: ["-", "-", "-", unanswered, "-", "-", unanswered, unanswered, "isDelivered:ended|isUndelivered:ended tellNoAnswer", "-", "-"],
  folderPathCopied: ["-", "-", "choosingFolder pickFolder", "-", "-", "choosingHigherFolder pickFolder", "-", "-", "-", "-", "-"],
  folderPathNotCopied: ["-", "-", "choosingFolder tellCopyFailed pickFolder", "-", "-", "choosingHigherFolder tellCopyFailed pickFolder", "-", "-", "-", "-", "-"],
  stepFailed: [failed, failed, failed, failed, failed, failed, failed, failed, failed, failed, "-"],
  sourceDocumentReplaced: ["ended", "ended", "ended", cancel, "ended", "ended", cancel, cancel, cancel, "ended", "-"],
};

const undo = "ended sendCanceled finishUndelivered";
const sent = "ended finishDelivered";
const expired = "ended finishUndelivered";
const deliveryRows: Expected = {
  receiverReadied: ["receiverReady", "-", `isSourceCurrent:sentWithHandles sendWithHandles|isSourceReplaced:${undo}`, undo, "-", "-", "-"],
  deliveryRequested: ["filePrepared keepDelivery", `isSourceCurrent:sentWithHandles keepDelivery sendWithHandles|isSourceReplaced:${undo}`, "-", "-", "-", "-", "-"],
  openingCanceled: ["canceledBeforeReady", undo, "canceledBeforeReady", "-", "-", "-", "-"],
  handlesRefused: ["error", "error", "error", "error", "sentFileOnly sendFileOnly", "-", "-"],
  fileOnlyRequested: ["-", "-", "-", "-", `isSourceCurrent:sentFileOnly sendFileOnly|isSourceReplaced:${undo}`, "-", "-"],
  receiptConfirmed: ["-", "-", "-", "-", sent, sent, "-"],
  handoverTimerElapsed: [expired, expired, expired, expired, expired, expired, "-"],
  channelFailed: [expired, expired, expired, expired, expired, expired, "-"],
};

const held = "checkingPlace holdMessage";
const retried = "checkingPlaceAfterRetry holdMessage";
const closed = "ended finishUnreceived";
const receiptRows: Expected = {
  deliveryArrived: [
    "hasPlace:checkingPlace checkPlace|hasFileOnly:confirmingReceipt confirmReceipt|isMalformed:-",
    "hasPlace:checkingPlaceAfterRetry checkPlace|hasFileOnly:confirmingReceipt confirmReceipt|isMalformed:-",
    held, retried, "-", "-",
  ],
  placeChecked: [
    "-", "-",
    "isPlaceUsable:confirmingReceipt confirmReceipt|isPlaceUnreadable:confirmingReceipt forgetPlace confirmReceipt|isPlaceInconsistent:waitingForDelivery takeHeldMessage",
    "isPlaceUsable:confirmingReceipt confirmReceipt|isPlaceUnreadable:confirmingReceipt forgetPlace confirmReceipt|isPlaceInconsistent:waitingForFileOnly takeHeldMessage",
    "-", "-",
  ],
  messageUnreadable: ["waitingForFileOnly requestFileOnly", "-", "checkingPlaceAfterRetry requestFileOnly", "-", "-", "-"],
  openingCanceled: [closed, closed, held, retried, "-", "-"],
  receiptSent: ["error", "error", "error", "error", "ended finishReceived", "-"],
  handoverTimerElapsed: [closed, closed, closed, closed, closed, "-"],
  channelFailed: [closed, closed, closed, closed, closed, "-"],
};

function checkCrossings(table: StateTable, states: string[], rows: Expected) {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(Object.keys(table).sort()).toEqual(Object.keys(rows).sort());
  for (const [event, cells] of Object.entries(rows)) {
    expect(Object.keys(table[event])).toEqual(states);
    expect(cells).toHaveLength(states.length);
    for (const [column, alternatives] of cells.entries()) {
      const state = states[column];
      for (const alternative of alternatives.split("|")) {
        const [guard, result] = alternative.includes(":") ? alternative.split(":") : ["", alternative];
        const [next, ...actions] = result.split(" ");
        const owner = { currentLinkedState: state };
        const actual: string[] = [];
        log.mockClear();
        runLinkedTransition(table, owner, event, (name) => name === guard, (action) => {
          actual.push(action);
          expect(owner.currentLinkedState).toBe(next);
        });
        const unchanged = next === "-" || next === "error";
        expect([owner.currentLinkedState, ...actual], `${event} ${state} ${guard}`).toEqual([unchanged ? state : next, ...actions]);
        expect(log.mock.calls).toEqual(next === "error" ? [[`Unexpected linked event ${event} in ${state}`]] : []);
      }
    }
  }
}

const name = "private-file.md";
const original = "file:///private-folder/GRSMD.html";
const folder = { kind: "directory", resolve: async () => [name], getFileHandle: async () => handle } as unknown as FileSystemDirectoryHandle;
const file = new File(["private text"], name);
const handle = { kind: "file", name, getFile: async () => file } as unknown as FileSystemFileHandle;
const target = { file, handle };
const delivery = { ...target, folder, names: [name] };

class Channel {
  static made: Channel[] = [];
  onmessage: ((message: MessageEvent) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  postMessage = vi.fn((_message: unknown) => {});
  close = vi.fn();

  constructor() {
    Channel.made.push(this);
  }

  message(data: unknown) {
    this.onmessage?.(new MessageEvent("message", { data }));
  }
}

function handover() {
  Channel.made = [];
  vi.stubGlobal("BroadcastChannel", Channel);
  vi.spyOn(window, "open").mockReturnValue({} as Window);
  return new TabHandover(original, new EventTurn());
}

function opening(tabs = handover()) {
  const source = { location: { fileHandle: handle, fileName: name, fullPath: null }, session: { documentId: 1, baselineFileBytes: null } };
  const folders = {
    pickFolder: vi.fn(async () => folder),
    resolveInside: vi.fn(async (_folder: FileSystemDirectoryHandle, _child: object): Promise<string[] | null> => [name]),
    matchesLaunch: vi.fn(async () => true),
    copyFolder: vi.fn(async () => true),
    readTarget: vi.fn(async (_folder: FileSystemDirectoryHandle, _names: string[]) => target),
  };
  const questions = { askHigher: vi.fn(() => true), tell: vi.fn() };
  const links = new OpenLinkedDocument(source, folders, tabs, questions, tabs._turn);
  return { source, links, questions, folders };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("AT-NF5 linked documents", () => {
  it("AT-NF5-01 should run every opening crossing and guard", () => {
    checkCrossings(linkedOpeningStateMachine, openingStates, openingRows);
  });

  it("AT-NF5-02 should run every delivery crossing and guard", () => {
    checkCrossings(linkedDeliveryStateMachine, deliveryStates, deliveryRows);
  });

  it("AT-NF5-03 should run every receipt crossing and guard", () => {
    checkCrossings(linkedReceiptStateMachine, receiptStates, receiptRows);
  });

  it("AT-NF5-04 should reject a prepared file at the deadline before the timer runs", async () => {
    vi.useFakeTimers();
    const now = vi.spyOn(performance, "now").mockReturnValue(0);
    const tab = handover().openLinkedTab()!;
    const channel = Channel.made[0];
    channel.message("ready");
    now.mockReturnValue(CONFIG.linkedDocuments.handoverTimeoutMs);
    expect(await tab.handOver(folder, [name], target)).toBe(false);
    expect(channel.postMessage).not.toHaveBeenCalled();
    expect(channel.close).toHaveBeenCalledOnce();
  });

  it("AT-NF5-05 should refuse to acknowledge a place checked after the deadline", async () => {
    vi.useFakeTimers();
    const now = vi.spyOn(performance, "now").mockReturnValue(0);
    const tabs = handover();
    const channel = new Channel();
    const folders = new FolderAccess(null, null);
    const check = deferred<null>();
    vi.spyOn(folders, "readUsablePlace").mockReturnValue(check.promise);
    const open = vi.fn(async () => {});
    const done = tabs.receive(channel as unknown as BroadcastChannel, folders, null, open, () => false);
    channel.message(delivery);
    now.mockReturnValue(CONFIG.linkedDocuments.handoverTimeoutMs + 1);
    check.resolve(null);
    await done;
    expect(channel.postMessage.mock.calls).toEqual([["ready"]]);
    expect(open).not.toHaveBeenCalled();
    expect(channel.close).toHaveBeenCalledOnce();
  });

  it("AT-NF5-06 should open a fresh tab after a higher choice takes over ten seconds", async () => {
    vi.useFakeTimers();
    const { links, questions, folders } = opening();
    const higher = deferred<FileSystemDirectoryHandle>();
    const parent = { ...folder } as FileSystemDirectoryHandle;
    folders.pickFolder.mockResolvedValueOnce(folder).mockReturnValueOnce(higher.promise);
    folders.resolveInside.mockImplementationOnce(async () => {
      Channel.made[0].message("ready");
      return [name];
    }).mockResolvedValueOnce(["docs"]);
    questions.askHigher.mockImplementation(() => {
      expect(Channel.made[0].postMessage.mock.calls).toEqual([["cancelled"]]);
      return true;
    });
    const done = links.openLink("../next.md");
    await vi.advanceTimersByTimeAsync(0);
    expect(questions.askHigher).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(11000);
    higher.resolve(parent);
    await vi.advanceTimersByTimeAsync(0);
    expect(Channel.made).toHaveLength(2);
    const second = Channel.made[1];
    second.message("ready");
    expect(second.postMessage).toHaveBeenCalledWith({ ...target, folder: parent, names: [name] });
    second.message("received");
    await done;
    expect(questions.tell).not.toHaveBeenCalled();
  });

  it("AT-NF5-07 should consume an old preview press without asking for a folder or opening a tab", async () => {
    const { links, folders, questions } = opening();
    await links.openLink("next.md", false);
    expect(folders.pickFolder).not.toHaveBeenCalled();
    expect(window.open).not.toHaveBeenCalled();
    expect(questions.tell).not.toHaveBeenCalled();
  });

  it("AT-NF5-08 should retain the newer choice when the older proof finishes last", async () => {
    vi.useFakeTimers();
    const { links, folders } = opening();
    const newer = { ...folder } as FileSystemDirectoryHandle;
    const oldProof = deferred<string[]>();
    folders.pickFolder.mockResolvedValueOnce(folder).mockResolvedValueOnce(newer);
    folders.resolveInside.mockReturnValueOnce(oldProof.promise).mockResolvedValueOnce(["new", name]);
    const first = links.openLink("first.md");
    const second = links.openLink("second.md");
    await vi.advanceTimersByTimeAsync(0);
    Channel.made[1].message("ready");
    Channel.made[1].message("received");
    await second;
    oldProof.resolve(["old", name]);
    await vi.advanceTimersByTimeAsync(0);
    Channel.made[0].message("ready");
    Channel.made[0].message("received");
    await first;
    const third = links.openLink("third.md");
    await vi.advanceTimersByTimeAsync(0);
    Channel.made[2].message("ready");
    Channel.made[2].message("received");
    await third;
    expect(folders.readTarget.mock.calls).toEqual([
      [newer, ["new", "second.md"]], [folder, ["old", "first.md"]], [newer, ["new", "third.md"]],
    ]);
    expect(folders.pickFolder).toHaveBeenCalledTimes(2);
  });

  it("AT-NF5-09 should finish before a slow proof when the tab expires", async () => {
    vi.useFakeTimers();
    const { links, folders, questions } = opening();
    const proof = deferred<string[]>();
    folders.resolveInside.mockReturnValueOnce(proof.promise);
    const done = links.openLink("next.md");
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(CONFIG.linkedDocuments.handoverTimeoutMs);
    await done;
    proof.resolve([name]);
    await vi.advanceTimersByTimeAsync(0);
    expect(folders.readTarget).not.toHaveBeenCalled();
    expect(questions.tell.mock.calls).toEqual([["noAnswer", "next.md"]]);
  });

  it("AT-NF5-10 should cancel immediately on replacement during a read", async () => {
    vi.useFakeTimers();
    const { links, folders, questions } = opening();
    const read = deferred<typeof target>();
    folders.readTarget.mockReturnValueOnce(read.promise);
    const done = links.openLink("next.md");
    await vi.advanceTimersByTimeAsync(0);
    const channel = Channel.made[0];
    channel.message("ready");
    links.documentChanged();
    expect(channel.postMessage.mock.calls).toEqual([["cancelled"]]);
    await done;
    read.resolve(target);
    await vi.advanceTimersByTimeAsync(0);
    expect(questions.tell).not.toHaveBeenCalled();
    expect(channel.postMessage).toHaveBeenCalledOnce();
  });

  it("AT-NF5-11 should replay messages in arrival order after an inconsistent place", async () => {
    const tabs = handover();
    const channel = new Channel();
    const folders = new FolderAccess(null, null);
    const check = deferred<"inconsistent">();
    vi.spyOn(folders, "readUsablePlace").mockReturnValue(check.promise);
    const open = vi.fn(async () => {});
    const done = tabs.receive(channel as unknown as BroadcastChannel, folders, null, open, () => false);
    channel.message(delivery);
    channel.onmessageerror?.();
    channel.onmessageerror?.();
    channel.message(null);
    channel.message("cancelled");
    channel.message({ file, names: [name] });
    check.resolve("inconsistent");
    await done;
    expect(open).not.toHaveBeenCalled();
    expect(channel.postMessage.mock.calls).toEqual([["ready"], ["fileOnly"]]);
    expect(channel.close).toHaveBeenCalledOnce();
  });

  it("AT-NF5-12 should omit document names and paths from failure logs", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const error = new Error(`${original}/${name}: private text`);
    const tabs = handover();
    const { links, folders } = opening(tabs);
    folders.pickFolder.mockRejectedValueOnce(error);
    await links.openLink(name);
    const access = new FolderAccess(null, null);
    vi.spyOn(access, "resolveInside").mockRejectedValueOnce(error);
    await access.readUsablePlace({ folder, handle, names: [name] });
    vi.mocked(window.open).mockImplementationOnce(() => { throw error; });
    expect(tabs.openLinkedTab()).toBeNull();
    const tab = tabs.openLinkedTab()!;
    const channel = Channel.made.at(-1)!;
    channel.postMessage.mockImplementation(() => { throw error; });
    channel.message("ready");
    expect(await tab.handOver(folder, [name], target)).toBe(false);
    const receiver = new Channel();
    receiver.postMessage.mockImplementationOnce(() => { throw error; });
    await tabs.receive(receiver as unknown as BroadcastChannel, access, null, async () => {}, () => false);
    const page = {
      location: { hash: `#grsmd-link-${"a".repeat(32)}`, href: original },
      history: { replaceState: () => { throw error; } },
      opener: {},
    };
    expect(takeLinkedChannel(page as unknown as Window)).toBeNull();
    expect(log.mock.calls).toEqual(expect.arrayContaining([
      ["Linked opening 1 failed", "Error"],
      ["Linked tab 1 opening failed", "Error"],
      ["Linked channel send for tab 2 failed", "Error"],
      ["Linked receipt send failed", "Error"],
    ]));
    expect(log.mock.calls.length).toBeGreaterThanOrEqual(7);
    for (const call of log.mock.calls) {
      expect(call).toEqual([expect.any(String), "Error"]);
      expect(call.join(" ")).not.toMatch(/private|GRSMD|file:|\.md/);
    }
  });

  it("AT-NF5-13 should keep the receiving tab after reader input and close only an untouched tab", () => {
    expect(canCloseTab(false, false)).toBe(true);
    expect(canCloseTab(true, false)).toBe(false);
    expect(canCloseTab(false, true)).toBe(false);
    expect(canCloseTab(true, true)).toBe(false);
  });

  it("AT-NF5-14 should preserve the exact extension checks for local and transferred names", () => {
    for (const leaf of [".md", "a.MD", "a.MarkDown"]) {
      expect(isLinkedDocumentPath([leaf])).toBe(true);
      expect(linkedFilePath([], leaf)).toEqual({ names: [leaf] });
    }
    expect(isLinkedDocumentPath(["a.mar\u212Adown"])).toBe(false);
    expect(linkedFilePath([], "a.mar\u212Adown")).toEqual({ reason: "unsupportedType" });
  });

  it("AT-NF5-15 should skip the proof and target after a blocked tab", async () => {
    const { links, folders, questions } = opening();
    vi.mocked(window.open).mockReturnValue(null);
    await links.openLink("next.md");
    expect(folders.resolveInside).not.toHaveBeenCalled();
    expect(folders.readTarget).not.toHaveBeenCalled();
    expect(questions.tell.mock.calls).toEqual([["noNewTab", "next.md"]]);
  });

  it("AT-NF5-17 should cancel the tab when a notice throws in the last step", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { links, questions, folders } = opening();
    folders.resolveInside.mockResolvedValueOnce(null);
    questions.tell.mockImplementationOnce(() => { throw new Error(name); });
    await links.openLink(name);
    expect(questions.tell.mock.calls).toEqual([["wrongFolder", name]]);
    expect(Channel.made[0].postMessage.mock.calls).toEqual([]);
    Channel.made[0].message("ready");
    expect(Channel.made[0].postMessage.mock.calls).toEqual([["cancelled"]]);
    expect(log.mock.calls).toEqual([["Linked opening 1 failed", "Error"]]);
  });

  it("AT-NF5-18 should tell and end once when a step that goes on throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { links, questions, folders } = opening();
    questions.askHigher.mockImplementationOnce(() => { throw new Error(name); });
    await links.openLink(`../${name}`);
    expect(questions.tell.mock.calls).toEqual([["cannotRead", `${name}`]]);
    expect(folders.pickFolder).toHaveBeenCalledOnce();
  });

  it("AT-NF5-19 should identify each failed delivery by its opening number", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const tabs = handover();
    vi.spyOn(tabs, "openLinkedTab").mockImplementation(() => {
      const delivery = deferred<boolean>();
      return {
        delivered: delivery.promise,
        handOver: () => {
          delivery.reject(new RangeError(name));
          return delivery.promise;
        },
        cancel: vi.fn(),
      };
    });
    const { links } = opening(tabs);
    await links.openLink(name);
    await links.openLink(name);
    expect(log.mock.calls).toEqual([
      ["Linked delivery for opening 1 failed", "RangeError"],
      ["Linked delivery for opening 2 failed", "RangeError"],
    ]);
  });

  it("AT-NF5-16 should reject a failed acknowledgement without opening the file", async () => {
    const tabs = handover();
    const channel = new Channel();
    const open = vi.fn(async () => {});
    const done = tabs.receive(channel as unknown as BroadcastChannel, new FolderAccess(null, null), null, open, () => false);
    channel.postMessage.mockImplementationOnce(() => { throw new Error("private text"); });
    channel.message({ file, names: [name] });
    await done;
    expect(open).not.toHaveBeenCalled();
    expect(channel.close).toHaveBeenCalledOnce();
  });
});
