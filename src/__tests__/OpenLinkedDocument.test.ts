// Spec: INV-149, AT-LKD.
// Summary: The tests shall check the order of access, questions and opening with ports in memory.

import { describe, expect, it, vi } from "vitest";
import EventTurn from "../js/classes/EventTurn.ts";
import OpenLinkedDocument from "../js/classes/OpenLinkedDocument.ts";
import * as transitions from "../js/runLinkedTransitions.ts";
import type { FileReference } from "../js/fileReference.ts";
import type { LinkedCopy } from "../js/launcherLink.ts";
import { deferred } from "./helpers/fakeFs.ts";

const current = { kind: "file" as const };
const docs = { name: "docs" };
const work = { name: "work" };
const bytes = new Uint8Array([65, 13, 10]);
const target = { name: "b.md" };

function setup() {
  const source: {
    location: { fileHandle: FileReference | null; fileName: string; fullPath: string | null } | null;
    session: { documentId: number; baselineFileBytes: Uint8Array | null };
  } = {
    location: { fileHandle: current, fileName: "a.md", fullPath: null },
    session: { documentId: 1, baselineFileBytes: bytes },
  };
  const folders = {
    pickFolder: vi.fn(async (_start: FileReference | typeof docs | null): Promise<typeof docs | null> => docs),
    resolveInside: vi.fn(async (_folder: typeof docs, child: FileReference | typeof docs): Promise<string[] | null> =>
      child === docs ? ["docs"] : ["a.md"]),
    matchesLaunch: vi.fn(async (_folder: typeof docs, _name: string, _bytes: Uint8Array) => true),
    readTarget: vi.fn(async (_folder: typeof docs, _names: string[]): Promise<typeof target | "notFound"> => target),
    copyFolder: vi.fn(async (_path: string) => true),
  };
  const tab = {
    handOver: vi.fn(async (_folder: typeof docs, _names: string[], _file: typeof target) => true),
    cancel: vi.fn(),
  };
  const tabs = { hasOriginal: true, openLinkedTab: vi.fn((): typeof tab | null => tab) };
  const questions = { tell: vi.fn(), askHigher: vi.fn(() => true) };
  const links = new OpenLinkedDocument(source, folders, tabs, questions);
  return { source, folders, tab, tabs, questions, links };
}

const COPY = { url: "file:///C:/temp/grsmd-launch-1.html" };

/** Summary: The function shall make the use case with a launcher that opens links from the folder "sub" of its folder. */
function setupLauncher(folderNames: string[] | null = ["sub"], hasFolderChoice = true) {
  const parts = setup();
  const launcher = {
    hasFolderChoice,
    folderNames: vi.fn(() => folderNames),
    requestCopy: vi.fn(async (_names: readonly string[]): Promise<LinkedCopy> => COPY),
    openCopy: vi.fn((_url: string) => true),
  };
  const links = new OpenLinkedDocument(parts.source, parts.folders, parts.tabs, parts.questions, new EventTurn(), launcher);
  return { ...parts, launcher, links };
}

describe("opening a linked document through the launcher (INV-149 (7))", () => {
  it("AT-LKD-150 should open the copies of files in the launcher's folder without asking for a folder", async () => {
    const { links, launcher, folders, tabs, questions } = setupLauncher();
    await links.openLink("b.md#far");
    await links.openLink("../c%20d.markdown?raw=1");
    await links.openLink("deep/e.md");
    expect(launcher.requestCopy.mock.calls).toEqual([[["sub", "b.md"]], [["c d.markdown"]], [["sub", "deep", "e.md"]]]);
    expect(launcher.openCopy.mock.calls).toEqual([[COPY.url], [COPY.url], [COPY.url]]);
    expect(folders.pickFolder).not.toHaveBeenCalled();
    expect(tabs.openLinkedTab).not.toHaveBeenCalled();
    expect(questions.tell).not.toHaveBeenCalled();
  });

  it.each([
    ["outside the folder", ["sub"], "../../c.md"],
    ["of a document that the launcher did not open", null, "b.md"],
  ])("AT-LKD-151 should ask for a folder as before for a link %s", async (_case, folderNames, href) => {
    const { links, launcher, folders, questions } = setupLauncher(folderNames);
    questions.askHigher.mockReturnValue(false);
    await links.openLink(href);
    expect(launcher.requestCopy).not.toHaveBeenCalled();
    expect(folders.pickFolder).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["refuses", (): Promise<LinkedCopy> => Promise.resolve("refused")],
    ["fails", (): Promise<LinkedCopy> => Promise.reject(new Error("private-name.md"))],
  ])("AT-LKD-152 should go on with the folder choice when the launcher %s", async (_case, answer) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { links, launcher, folders, tab } = setupLauncher();
    launcher.requestCopy.mockImplementation(answer);
    await links.openLink("b.md");
    expect(launcher.openCopy).not.toHaveBeenCalled();
    expect(folders.pickFolder).toHaveBeenCalledTimes(1);
    expect(tab.handOver).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(log.mock.calls)).not.toContain("private-name");
    log.mockRestore();
  });

  it.each(["same source", "other source"])("AT-LFL-21 (INV-149 (7), 11-t) should match only the launcher guard before refusal with a remembered folder for the %s", async (sourceKind) => {
    const { links, launcher, folders, source, tab } = setupLauncher();
    launcher.requestCopy.mockResolvedValue("refused");
    await links.openLink("b.md");
    expect(folders.pickFolder).toHaveBeenCalledOnce();
    if (sourceKind === "other source") {
      source.location = { fileHandle: { kind: "file" }, fileName: "other.md", fullPath: null };
      source.session = { documentId: 2, baselineFileBytes: bytes };
      links.documentChanged();
    }
    const run = vi.spyOn(transitions, "runLinkedTransition");
    try {
      await links.openLink("next.md");
      const matching = (event: "linkFollowed" | "copyRefused", state: string) => {
        const call = run.mock.calls.find((args) => args[2] === event);
        if (!call) throw new Error(`Missing ${event}`);
        const [table, , , isGuardTrue] = call;
        const alternatives = table[event][state];
        if (!Array.isArray(alternatives)) throw new Error(`Missing alternatives for ${event}`);
        return alternatives.filter((cell) => cell.guard && isGuardTrue(cell.guard)).map((cell) => cell.guard);
      };
      expect(matching("linkFollowed", "starting")).toEqual(["isInLauncherFolder"]);
      expect(matching("copyRefused", "askingLauncher")).toEqual([sourceKind === "same source" ? "hasBaseOfSource&&isInside" : "hasBaseOfOther"]);
      expect(launcher.requestCopy).toHaveBeenCalledTimes(2);
      expect(folders.pickFolder).toHaveBeenCalledOnce();
      expect(tab.handOver).toHaveBeenCalledTimes(2);
    } finally {
      run.mockRestore();
    }
  });

  it("AT-LKD-153 should tell a missing file and a blocked tab, and choose no folder then", async () => {
    const { links, launcher, folders, questions } = setupLauncher();
    launcher.requestCopy.mockResolvedValueOnce("notFound");
    await links.openLink("b.md");
    launcher.openCopy.mockReturnValue(false);
    await links.openLink("b.md");
    expect(questions.tell.mock.calls).toEqual([["notFound", "b.md"], ["noNewTab", "b.md"]]);
    expect(folders.pickFolder).not.toHaveBeenCalled();
  });

  it("AT-LKD-154 should open no tab when the document is replaced before the answer", async () => {
    const { links, launcher, folders } = setupLauncher();
    const answer = deferred<LinkedCopy>();
    launcher.requestCopy.mockReturnValue(answer.promise);
    const opened = links.openLink("b.md");
    links.documentChanged();
    answer.resolve(COPY);
    await opened;
    await Promise.resolve();
    expect(launcher.openCopy).not.toHaveBeenCalled();
    expect(folders.pickFolder).not.toHaveBeenCalled();
  });

  it("AT-LKD-155 should say that a link cannot be opened where the browser has no folder choice and the launcher opens no copy", async () => {
    const { links, launcher, folders, questions } = setupLauncher(["sub"], false);
    await links.openLink("b.md");
    expect(launcher.openCopy).toHaveBeenCalledTimes(1);
    launcher.requestCopy.mockResolvedValue("refused");
    await links.openLink("b.md");
    await links.openLink("../../outside.md");
    await links.openLink("picture.png");
    expect(questions.tell.mock.calls).toEqual([["notOpened", "b.md"], ["notOpened", "outside.md"], ["notOpened", "picture.png"]]);
    expect(folders.pickFolder).not.toHaveBeenCalled();
  });
});

describe("opening a linked document", () => {
  it("AT-LKD-106 should start at the current file and reuse the chosen folder", async () => {
    const { links, folders, tabs, questions } = setup();
    folders.resolveInside.mockResolvedValue(["docs", "a.md"]);
    await links.openLink("b.md#far");
    await links.openLink("../notes/c.markdown?raw=1");
    expect(folders.pickFolder.mock.calls).toEqual([[current]]);
    expect(folders.readTarget.mock.calls).toEqual([[docs, ["docs", "b.md"]], [docs, ["notes", "c.markdown"]]]);
    expect(tabs.openLinkedTab).toHaveBeenCalledTimes(2);
    expect(tabs.openLinkedTab.mock.invocationCallOrder[0]).toBeLessThan(folders.resolveInside.mock.invocationCallOrder[0]);
    expect(tabs.openLinkedTab.mock.invocationCallOrder[1]).toBeLessThan(folders.readTarget.mock.invocationCallOrder[1]);
    expect(questions.askHigher).not.toHaveBeenCalled();
    expect(questions.tell).not.toHaveBeenCalled();
  });

  it("AT-LKD-107 should keep the old permission when the reader declines a higher folder", async () => {
    const { links, folders, tab, questions } = setup();
    questions.askHigher.mockReturnValue(false);
    await links.openLink("../notes/c.md");
    expect(questions.askHigher).toHaveBeenCalledWith("c.md");
    expect(folders.readTarget).not.toHaveBeenCalled();
    expect(tab.handOver).not.toHaveBeenCalled();
    expect(questions.tell).not.toHaveBeenCalled();
    await links.openLink("b.md");
    expect(folders.pickFolder).toHaveBeenCalledTimes(1);
    expect(folders.readTarget).toHaveBeenCalledWith(docs, ["b.md"]);
  });

  it("AT-LKD-108 should check and remember a higher folder", async () => {
    const { links, folders, questions } = setup();
    folders.pickFolder.mockResolvedValueOnce(docs).mockResolvedValueOnce(work);
    await links.openLink("../notes/c.md");
    await links.openLink("../other.md");
    expect(folders.pickFolder.mock.calls).toEqual([[current], [current]]);
    expect(folders.resolveInside).toHaveBeenCalledWith(work, docs);
    expect(folders.readTarget.mock.calls).toEqual([[work, ["notes", "c.md"]], [work, ["other.md"]]]);
    expect(questions.askHigher).toHaveBeenCalledTimes(1);
  });

  it("AT-LKD-109 should leave the old folder intact after an unrelated choice", async () => {
    const { links, folders, questions } = setup();
    folders.resolveInside.mockResolvedValueOnce(["a.md"]).mockResolvedValueOnce(null);
    await links.openLink("../x.md");
    expect(questions.tell.mock.calls).toEqual([["wrongFolder", "x.md"]]);
    await links.openLink("b.md");
    expect(folders.readTarget.mock.calls).toEqual([[docs, ["b.md"]]]);
  });

  it("AT-LKD-110 should compare the launch bytes after copying the parent path", async () => {
    const { links, source, folders, tab, questions } = setup();
    source.location = { fileHandle: null, fileName: "a.md", fullPath: "C:\\docs\\a.md" };
    folders.copyFolder.mockResolvedValue(false);
    folders.matchesLaunch.mockResolvedValue(false);
    await links.openLink("b.md");
    expect(folders.copyFolder).toHaveBeenCalledWith("C:\\docs");
    expect(folders.copyFolder.mock.invocationCallOrder[0]).toBeLessThan(folders.pickFolder.mock.invocationCallOrder[0]);
    expect(folders.matchesLaunch).toHaveBeenCalledWith(docs, "a.md", bytes);
    expect(questions.tell.mock.calls).toEqual([["copyFailed", "b.md"], ["wrongFolder", "b.md"]]);
    expect(tab.handOver).not.toHaveBeenCalled();
  });

  it("INV-149 should open the tab before checking the launcher file and close it on a refused read", async () => {
    const { links, source, folders, tab, tabs, questions } = setup();
    source.location = { fileHandle: null, fileName: "a.md", fullPath: "C:\\docs\\a.md" };
    const comparing = deferred<boolean>();
    folders.matchesLaunch.mockReturnValueOnce(comparing.promise);
    const opening = links.openLink("b.md");
    await vi.waitFor(() => expect(folders.matchesLaunch).toHaveBeenCalledOnce());
    expect(tabs.openLinkedTab.mock.invocationCallOrder[0]).toBeLessThan(folders.matchesLaunch.mock.invocationCallOrder[0]);
    comparing.reject(new DOMException("", "NotAllowedError"));
    await opening;
    expect(tab.cancel).toHaveBeenCalledOnce();
    expect(tab.handOver).not.toHaveBeenCalled();
    expect(questions.tell.mock.calls).toEqual([["cannotRead", "b.md"]]);
  });

  it("AT-LKD-111 should use the chosen folder as the starting place after a paste", async () => {
    const { links, source, folders, questions } = setup();
    source.location = null;
    await links.openLink("sub/b.md");
    expect(folders.pickFolder.mock.calls).toEqual([[null]]);
    expect(folders.resolveInside).not.toHaveBeenCalled();
    expect(folders.matchesLaunch).not.toHaveBeenCalled();
    expect(folders.readTarget).toHaveBeenCalledWith(docs, ["sub", "b.md"]);
    expect(questions.tell).not.toHaveBeenCalled();
  });

  it("AT-LKD-112 should keep shared access on Reload and resolve the new target after Save As", async () => {
    const { links, folders, source } = setup();
    links.remember(work, ["docs", "a.md"], current);
    source.session = { documentId: 2, baselineFileBytes: new Uint8Array([66]) };
    await links.openLink("b.md");
    const saved = { kind: "file" as const };
    source.location = { fileHandle: saved, fileName: "saved.md", fullPath: null };
    folders.resolveInside.mockResolvedValue(["new", "saved.md"]);
    await links.openLink("b.md");
    expect(folders.pickFolder).not.toHaveBeenCalled();
    expect(folders.resolveInside.mock.calls).toEqual([[work, saved]]);
    expect(folders.readTarget.mock.calls).toEqual([[work, ["docs", "b.md"]], [work, ["new", "b.md"]]]);
  });

  it("AT-LKD-138 should reuse a folder for a launcher document with a matching name and original bytes", async () => {
    const { links, source, folders } = setup();
    await links.openLink("b.md");
    source.location = { fileHandle: null, fileName: "launch.md", fullPath: "C:\\docs\\launch.md" };
    source.session = { documentId: 2, baselineFileBytes: bytes };
    links.documentChanged();
    await links.openLink("next.md");
    expect(folders.matchesLaunch.mock.calls).toEqual([[docs, "launch.md", bytes]]);
    expect(folders.pickFolder.mock.calls).toEqual([[current]]);
    expect(folders.copyFolder).not.toHaveBeenCalled();
    expect(folders.readTarget).toHaveBeenLastCalledWith(docs, ["next.md"]);
  });

  it.each(["different bytes", "unavailable read access"])("AT-LKD-139 should ask for a launcher document after proof fails with %s", async (failure) => {
    const { links, source, folders } = setup();
    folders.pickFolder.mockResolvedValueOnce(docs).mockResolvedValueOnce(work);
    await links.openLink("b.md");
    source.location = { fileHandle: null, fileName: "launch.md", fullPath: "C:\\work\\launch.md" };
    source.session = { documentId: 2, baselineFileBytes: bytes };
    links.documentChanged();
    if (failure === "different bytes") folders.matchesLaunch.mockResolvedValueOnce(false);
    else folders.matchesLaunch.mockRejectedValueOnce(new DOMException("", "NotAllowedError"));
    await links.openLink("next.md");
    expect(folders.matchesLaunch.mock.calls).toEqual([[docs, "launch.md", bytes], [work, "launch.md", bytes]]);
    expect(folders.pickFolder.mock.calls).toEqual([[current], [null]]);
    expect(folders.copyFolder).toHaveBeenCalledWith("C:\\work");
    expect(folders.readTarget.mock.calls).toEqual([[docs, ["b.md"]], [work, ["next.md"]]]);
  });

  it("AT-LKD-140 should abandon a pending folder check when another document replaces its source", async () => {
    const { links, source, folders, tab } = setup();
    await links.openLink("b.md");
    const second = { kind: "file" as const };
    source.location = { fileHandle: second, fileName: "second.md", fullPath: null };
    source.session = { documentId: 2, baselineFileBytes: bytes };
    const resolving = deferred<string[] | null>();
    folders.resolveInside.mockReturnValueOnce(resolving.promise);
    const opening = links.openLink("next.md");
    expect(folders.resolveInside).toHaveBeenLastCalledWith(docs, second);
    source.location = null;
    source.session = { documentId: 3, baselineFileBytes: null };
    links.documentChanged();
    resolving.resolve(null);
    await opening;
    expect(folders.pickFolder).toHaveBeenCalledOnce();
    expect(folders.readTarget.mock.calls).toEqual([[docs, ["b.md"]]]);
    expect(tab.handOver).toHaveBeenCalledOnce();
  });

  it.each([
    ["x.py", "unsupportedType"],
    ["/x.md", "rootPath"],
    ["foo%2fx.md", "unsafeName"],
  ])("AT-LKD-113 should refuse %s before asking for a folder", async (href, reason) => {
    const { links, folders, questions, tabs } = setup();
    await links.openLink(href);
    expect(questions.tell).toHaveBeenCalledTimes(1);
    expect(questions.tell.mock.calls[0][0]).toBe(reason);
    expect(folders.pickFolder).not.toHaveBeenCalled();
    expect(tabs.openLinkedTab).not.toHaveBeenCalled();
  });

  it("AT-LKD-114 should report a missing original before choosing a folder", async () => {
    const { links, folders, tabs, questions } = setup();
    tabs.hasOriginal = false;
    await links.openLink("b.md");
    expect(questions.tell.mock.calls).toEqual([["noOriginal", "b.md"]]);
    expect(folders.pickFolder).not.toHaveBeenCalled();
  });

  it("AT-LKD-115 should report cancellation, a missing file, a refused read and a blocked tab once each", async () => {
    const { links, folders, questions, tabs } = setup();
    folders.pickFolder.mockResolvedValueOnce(null);
    await links.openLink("b.md");
    folders.readTarget.mockResolvedValueOnce("notFound").mockRejectedValueOnce(new Error());
    await links.openLink("b.md");
    await links.openLink("b.md");
    tabs.openLinkedTab.mockReturnValue(null);
    await links.openLink("b.md");
    expect(questions.tell.mock.calls).toEqual([
      ["noFolderSelected", "b.md"],
      ["notFound", "b.md"],
      ["cannotRead", "b.md"],
      ["noNewTab", "b.md"],
    ]);
    expect(tabs.openLinkedTab).toHaveBeenCalledTimes(3);
  });

  it("AT-LKD-147 should tell a missing answer of the new tab apart from a blocked tab", async () => {
    const { links, tab, questions } = setup();
    tab.handOver.mockResolvedValueOnce(false);
    await links.openLink("b.md");
    expect(questions.tell.mock.calls).toEqual([["noAnswer", "b.md"]]);
  });

  it("INV-149 should permit another folder choice after read access is lost", async () => {
    const { links, folders, questions } = setup();
    folders.pickFolder.mockResolvedValueOnce(docs).mockResolvedValueOnce(work);
    await links.openLink("b.md");
    folders.readTarget.mockRejectedValueOnce(new DOMException("", "NotAllowedError"));
    await links.openLink("b.md");
    await links.openLink("b.md");
    expect(folders.pickFolder.mock.calls).toEqual([[current], [current]]);
    expect(folders.readTarget).toHaveBeenLastCalledWith(work, ["b.md"]);
    expect(questions.tell.mock.calls).toEqual([["cannotRead", "b.md"]]);
  });

  it("INV-149 should keep the previous folder when the target is still outside the higher choice", async () => {
    const { links, folders, questions } = setup();
    folders.pickFolder.mockResolvedValueOnce(docs).mockResolvedValueOnce(work);
    questions.askHigher.mockReturnValueOnce(true).mockReturnValue(false);
    await links.openLink("../../x.md");
    expect(questions.askHigher.mock.calls).toEqual([["x.md"]]);
    expect(questions.tell.mock.calls).toEqual([["cannotRead", "x.md"]]);
    await links.openLink("b.md");
    expect(folders.readTarget.mock.calls).toEqual([[docs, ["b.md"]]]);
  });

  it("AT-LKD-116 should abandon a link when the document changes during the picker", async () => {
    const { links, source, folders, tabs } = setup();
    folders.pickFolder.mockImplementationOnce(async () => {
      source.location = null;
      return docs;
    });
    await links.openLink("b.md");
    expect(folders.readTarget).not.toHaveBeenCalled();
    expect(tabs.openLinkedTab).not.toHaveBeenCalled();
  });
});
