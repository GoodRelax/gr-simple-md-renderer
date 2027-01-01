// Spec: 11-z, INV-150, FS-47, INV-21, INV-55, INV-89, INV-149.

import { afterEach, describe, expect, it, vi } from "vitest";
import CodeDocument from "../js/classes/CodeDocument.ts";
import DocumentLocation from "../js/classes/DocumentLocation.ts";
import EventTurn from "../js/classes/EventTurn.ts";
import FollowLauncherLink from "../js/classes/FollowLauncherLink.ts";
import OpenLinkedDocument from "../js/classes/OpenLinkedDocument.ts";
import RunOneSave from "../js/classes/RunOneSave.ts";
import { createCodeEdit } from "../js/codeEditWiring.ts";
import { launcherLinkStateMachine } from "../js/launcherLinkTransitions.ts";
import { codeInTurn, takeReloaded } from "./helpers/codeDocuments.ts";
import { deferred, domError, fakeFileAccess, fakeFileHandle, loadedMarkdown } from "./helpers/fakeFs.ts";
import { createSavingDocuments } from "./helpers/uiMocks.ts";
import type CodeFileDialog from "../js/classes/CodeFileDialog.ts";
import type { LauncherLinkFailure, LaunchedFile } from "../js/launcherLink.ts";
import type { FakeFileAccessOptions } from "./helpers/fakeFs.ts";

const OPENED = "opened\n";
const EDITED = "edited\n";
const utf8 = (text: string) => new TextEncoder().encode(text);

function launchedFile(name: string, actions: string[]) {
  let listener: (failure: LauncherLinkFailure) => void = () => {
    throw new Error("No launcher link listener");
  };
  const file = Object.assign(fakeFileHandle({ name, content: [OPENED] }), {
    isLaunched: true as const,
    folderNames: null,
    requestCopy: async () => "refused" as const,
    openLink: () => { actions.push("openLink"); },
    closeLink: () => { actions.push("closeLink"); },
    listen: (next: (failure: LauncherLinkFailure) => void) => { listener = next; },
  }) satisfies LaunchedFile;
  return { file, fail: (failure: LauncherLinkFailure) => listener(failure) };
}

function setupLink(isHeld = true) {
  const actions: string[] = [];
  const { file, fail } = launchedFile("private-document.md", actions);
  const turn = new EventTurn();
  const ports = {
    holdsFile: () => isHeld,
    releaseFile: () => { isHeld = false; actions.push("releaseFile"); },
    tellLost: () => { actions.push("tellLost"); },
  };
  const link = new FollowLauncherLink(turn, file, ports);
  return { actions, file, fail, ports, link, turn };
}

afterEach(() => vi.restoreAllMocks());

describe("Launcher link crossings (spec 11-z)", () => {
  const states = ["waiting", "lostBeforeTaken", "linked", "saving", "lostInSave", "ended"] as const;
  const outcomes = [
    ["documentSettled", true, ["linked", "ended releaseFile tellLost", "linked", "linked", "ended releaseFile tellLost", "-"]],
    ["documentSettled", false, ["-", "-", "ended closeLink", "ended closeLink", "ended", "-"]],
    ["openingEnded", true, ["linked", "ended releaseFile tellLost", "-", "-", "-", "-"]],
    ["openingEnded", false, ["ended closeLink", "ended", "-", "-", "-", "-"]],
    ["saveStarted", true, ["-", "-", "saving", "log", "log", "-"]],
    ["linkLost", true, ["lostBeforeTaken", "-", "ended releaseFile tellLost", "lostInSave", "-", "-"]],
    ["requestUnanswered", true, ["log", "-", "ended closeLink releaseFile tellLost", "lostInSave closeLink", "-", "-"]],
    ["requestDenied", true, ["log", "-", "ended closeLink releaseFile tellLost", "lostInSave closeLink", "-", "-"]],
    ["writeRejected", true, ["log", "-", "log", "lostInSave closeLink", "-", "-"]],
    ["fileChanged", true, ["log", "-", "log", "-", "-", "-"]],
    ["fileGone", true, ["log", "-", "-", "-", "-", "-"]],
  ] as const;

  for (const [trigger, isHeld, cells] of outcomes) {
    for (const [index, state] of states.entries()) {
      it(`AT-LLK-01 should apply the state and ordered actions for ${trigger} in ${state} when holdsFile is ${isHeld}`, async () => {
        const { actions, fail, link } = setupLink(isHeld);
        const log = vi.spyOn(console, "error").mockImplementation(() => { actions.push("logUnexpected"); });
        link._currentLauncherLinkState = state;

        if (trigger === "documentSettled") link.noteDocumentTaken();
        else if (trigger === "openingEnded") link.noteOpeningEnded();
        else if (trigger === "saveStarted") link.noteSaveState("preparing");
        else fail(trigger);
        await Promise.resolve();

        const expected = cells[index];
        const [target, ...effects] = expected.split(" ");
        const nextState = target === "-" || target === "log" ? state : target;
        const expectedEffects = target === "log" ? ["logUnexpected"] : effects;
        expect([link.currentLauncherLinkState, actions]).toEqual([nextState, ["openLink", ...expectedEffects]]);
        expect(log).toHaveBeenCalledTimes(target === "log" ? 1 : 0);
      });
    }
  }

  it("AT-LLK-02 should contain exactly the nine triggers and six states", () => {
    expect(Object.keys(launcherLinkStateMachine)).toEqual([...new Set(outcomes.map(([trigger]) => trigger))]);
    for (const row of Object.values(launcherLinkStateMachine)) expect(Object.keys(row)).toEqual(states);
  });

  it("AT-LLK-03 should log only the unexpected trigger and source state", () => {
    const { file, fail } = setupLink();
    Object.assign(file, { port: 31987, key: "ab".repeat(32) });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    fail("requestDenied");
    expect(log.mock.calls).toEqual([["Unexpected launcher link event requestDenied in waiting"]]);
  });

  it.each([
    ["linkLost", "requestUnanswered", ["openLink"]],
    ["requestUnanswered", "linkLost", ["openLink", "closeLink"]],
  ] as const)("AT-LLK-04 should keep the file until the save settles when %s arrives before %s", async (first, second, duringSave) => {
    const { actions, fail, link, ports, turn } = setupLink();
    turn.run(() => {
      link.noteDocumentTaken();
      link.noteSaveState("preparing");
      link.noteSaveState("writingFile");
      expect(link.currentLauncherLinkState).toBe("waiting");
    });
    await Promise.resolve();
    expect(link.currentLauncherLinkState).toBe("saving");

    fail(first);
    fail(second);
    expect([link.currentLauncherLinkState, ports.holdsFile(), actions]).toEqual(["lostInSave", true, duringSave]);

    link.noteSaveState("idle");
    expect(ports.holdsFile()).toBe(true);
    await Promise.resolve();
    fail(first);
    expect([link.currentLauncherLinkState, ports.holdsFile(), actions]).toEqual([
      "ended", false, [...duringSave, "releaseFile", "tellLost"],
    ]);
  });
});

function markdownDocument(file: LaunchedFile, fullPath: string, access: ReturnType<typeof fakeFileAccess>, oneSave: RunOneSave, isLossy: boolean) {
  const { documents, saveMarkdownDocument } = createSavingDocuments(access, oneSave, {
    getBody: () => EDITED,
    getDocumentId: (): number | null => documents.session?.documentId ?? null,
  });
  documents.takeDocument(documents.documentOfFile(loadedMarkdown(OPENED, { bytes: utf8(OPENED), isLossy }), file.name, file, fullPath));
  const confirmLossyWrite = vi.fn(() => true);
  const save = (isSaveAs: boolean) => saveMarkdownDocument.save(isSaveAs ? "saveAsRequested" : "saveRequested", {
    edits: { confirmStart: () => true, openTexts: () => [], commitEdits: (then) => then() },
    confirm: { confirmLossyWrite, confirmOverwrite: async () => true },
    outcomes: { saveFinished: vi.fn(), tellUnencodable: vi.fn(), offerDownload: vi.fn() },
  });

  return {
    save, confirmLossyWrite, documents,
    currentFile: () => documents.location?.fileHandle ?? null,
    baseline: () => documents.session?.baselineFileBytes ?? null,
    pathToOffer: () => documents.pathToOffer,
    name: () => documents.fileName(),
    isUnsaved: () => documents.isBodyChanged(EDITED),
    release: (reference: LaunchedFile) => documents.releaseFile(reference),
  };
}

function codeDocument(file: LaunchedFile, fullPath: string, access: ReturnType<typeof fakeFileAccess>, oneSave: RunOneSave, isLossy: boolean) {
  const turn = new EventTurn();
  const confirmLossyWrite = vi.fn(() => true);
  const host = {
    turn, confirmLossyWrite, confirmOverwrite: async () => true, toast: vi.fn(), offerDownload: vi.fn(),
    codeFileSaved: vi.fn(), codeTextChanged: vi.fn(), codeLanguageChanged: vi.fn(),
  } as unknown as Parameters<typeof createCodeEdit>[2];
  const code = codeInTurn(createCodeEdit(access, {} as CodeFileDialog, host, oneSave), turn);
  const { currentCodeDocument: current, saveCodeDocument } = code;
  const opened = CodeDocument.fromDecoded({
    fileName: file.name, lastModified: 1000, encoding: "utf-8", hasBom: false, isLossy,
    lineEndingMode: "\n", text: OPENED, diskBytes: utf8(OPENED),
  });
  current.takeDocument(current.prepareDocument(opened, { fileHandle: file, fullPath }));
  current.updateText(EDITED);

  return {
    code, confirmLossyWrite,
    save: (isSaveAs: boolean) => isSaveAs ? saveCodeDocument.saveAs() : saveCodeDocument.save(),
    currentFile: () => current.fileHandle,
    baseline: () => current.diskBase().baselineBytes,
    pathToOffer: () => current.pathToOffer,
    name: () => current.fileName(),
    isUnsaved: () => current.isUnsaved(() => null),
    release: (reference: LaunchedFile) => current.releaseFile(reference),
  };
}

function setupDocument(kind: "Markdown" | "code", options: FakeFileAccessOptions = {}, isLossy = false) {
  const actions: string[] = [];
  const name = kind === "Markdown" ? "launch.md" : "launch.txt";
  const { file, fail } = launchedFile(name, actions);
  const fullPath = `C:\\docs\\${name}`;
  const access = fakeFileAccess(options);
  const oneSave = new RunOneSave();
  const makeDocument = kind === "Markdown" ? markdownDocument : codeDocument;
  const document = makeDocument(file, fullPath, access, oneSave, isLossy);
  const settledFiles: (ReturnType<typeof document.currentFile>)[] = [];
  const settledBytes: (Uint8Array | null)[] = [];
  const link = new FollowLauncherLink(new EventTurn(), file, {
    holdsFile: () => {
      const current = document.currentFile();
      settledFiles.push(current);
      settledBytes.push(document.baseline());
      return current === file;
    },
    releaseFile: () => document.release(file),
    tellLost: () => { actions.push("tellLost"); },
  });
  oneSave.listenToSaveState((state) => link.noteSaveState(state));
  link.noteDocumentTaken();
  return { actions, document, link, access, file, fail, fullPath, settledFiles, settledBytes };
}

describe.each(["Markdown", "code"] as const)("Launcher link for the %s document (INV-55)", (kind) => {
  it("AT-LLK-05 should observe the written baseline and file after Save and Save as", async () => {
    const picked = fakeFileHandle({ name: kind === "Markdown" ? "picked.md" : "picked.txt" });
    const options: FakeFileAccessOptions = { picker: Promise.resolve(picked) };
    const { actions, document, file, link, settledFiles, settledBytes } = setupDocument(kind, options);
    await Promise.resolve();

    await document.save(false);
    expect([settledFiles, settledBytes, link.currentLauncherLinkState]).toEqual([
      [file, file], [utf8(OPENED), utf8(EDITED)], "linked",
    ]);

    await document.save(true);
    expect(settledFiles).toEqual([file, file, picked]);
    expect(link.currentLauncherLinkState).toBe("ended");
    expect(actions).toEqual(["openLink", "closeLink"]);
    document.release(file);
    expect(document.currentFile()).toBe(picked);
  });

  it.each(["writeUnanswered", "failed"] as const)("AT-LFL-17 should protect the original text after Undo only for an uncertain disk result when the write returns %s", async (failure) => {
    const picked = fakeFileHandle({ name: kind === "Markdown" ? "another.md" : "another.txt" });
    const options: FakeFileAccessOptions = { picker: Promise.resolve(picked) };
    const { document, access, fail } = setupDocument(kind, options);
    await Promise.resolve();
    const baseline = document.baseline();
    const write = vi.spyOn(access, "writeFile").mockImplementationOnce(async () => {
      fail(failure === "writeUnanswered" ? "requestUnanswered" : "requestDenied");
      return { failure };
    });
    await document.save(false);
    expect(write).toHaveBeenCalledOnce();
    expect(document.currentFile()).toBeNull();
    expect(document.baseline()).toBe(baseline);
    const isOriginalUnsaved = () => {
      if ("documents" in document) return document.documents.isBodyChanged(OPENED);
      document.code.currentCodeDocument.updateText(OPENED);
      return document.isUnsaved();
    };
    expect(isOriginalUnsaved()).toBe(failure === "writeUnanswered");
    options.canWrite = false;
    await document.save(true);
    expect(access.downloads).toHaveLength(1);
    expect(isOriginalUnsaved()).toBe(failure === "writeUnanswered");
    options.canWrite = true;
    await document.save(true);
    expect(document.currentFile()).toBe(picked);
    expect(document.isUnsaved()).toBe(false);
  });

  it("AT-LLK-06 should keep the link after a canceled picker and after a download", async () => {
    const options: FakeFileAccessOptions = {};
    const { actions, document, file, link, access } = setupDocument(kind, options);
    options.picker = Promise.reject(domError("AbortError"));
    await Promise.resolve();
    await document.save(true);
    expect([document.currentFile(), link.currentLauncherLinkState]).toEqual([file, "linked"]);
    options.canWrite = false;
    await document.save(true);
    expect([document.currentFile(), link.currentLauncherLinkState, actions]).toEqual([file, "linked", ["openLink"]]);
    expect(access.downloads).toHaveLength(1);
  });

  it("INV-150 should ask about lossy text on Save through the helper in a download browser", async () => {
    const { document, access } = setupDocument(kind, { canWrite: false }, true);
    await Promise.resolve();
    await document.save(true);
    expect(document.confirmLossyWrite).not.toHaveBeenCalled();
    expect(access.downloads).toHaveLength(1);
    await document.save(false);
    expect(document.confirmLossyWrite).toHaveBeenCalledOnce();
    expect(access.writes).toHaveLength(1);
  });

  it("INV-150 should release only the matching file and keep the document's path, name, baseline and changes", () => {
    const { document, file, fullPath } = setupDocument(kind);
    const baseline = document.baseline();
    const other = launchedFile(file.name, []).file;
    expect(document.pathToOffer()).toBeNull();
    document.release(other);
    expect(document.currentFile()).toBe(file);
    expect(document.pathToOffer()).toBeNull();

    document.release(file);
    expect(document.currentFile()).toBeNull();
    expect(document.pathToOffer()).toBe(fullPath);
    expect(document.name()).toBe(file.name);
    expect(document.baseline()).toBe(baseline);
    expect(document.isUnsaved()).toBe(true);
    if ("code" in document) expect(document.code.currentCodeDocument.currentText()).toBe(EDITED);
    else expect(document.documents.session?.getBaselineBodyText()).toBe(OPENED);
  });

  it("INV-150 should offer the original path after an in-place save and release", async () => {
    const { document, file, fullPath } = setupDocument(kind);
    await Promise.resolve();
    await document.save(false);
    expect(document.pathToOffer()).toBeNull();
    document.release(file);
    expect(document.pathToOffer()).toBe(fullPath);
    expect(document.baseline()).toEqual(utf8(EDITED));
    expect(document.isUnsaved()).toBe(false);
  });
});

describe("AT-LFL-17 consecutive code saves", () => {
  it("AT-LFL-24 should retain the confirmed bytes and time after a failed base update and an uncertain write", async () => {
    const { document, access, file } = setupDocument("code", { writtenLastModified: 2345 });
    if (!("code" in document)) throw new Error("Expected code");
    const current = document.code.currentCodeDocument;
    await Promise.resolve();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(CodeDocument.prototype, "withSaved").mockImplementationOnce(() => {
      throw new RangeError("Cannot take the written base");
    });

    await document.save(false);
    const confirmed = current.diskBase();
    expect(confirmed).toEqual({ baselineBytes: utf8(EDITED), baselineTime: 2345 });
    expect(current.document?.savedText).toBe(OPENED);
    const mark = current.writeMark;

    current.updateText("third\n");
    const write = vi.spyOn(access, "writeFile").mockResolvedValueOnce({ failure: "writeUnanswered" });
    await document.save(false);
    expect(write).toHaveBeenCalledExactlyOnceWith(file, utf8("third\n"), confirmed.baselineBytes);
    expect(current.writeMark).not.toBe(mark);
    expect(current.diskBase()).toEqual(confirmed);
    document.release(file);
    expect(current.diskBase()).toEqual(confirmed);
    current.updateText(OPENED);
    expect(document.isUnsaved()).toBe(true);
  });
});

describe("Launcher document replacement and reload (INV-21)", () => {
  it.each(["Clear", "another document"])("AT-LLK-06a should close the link when %s removes the launched file", async (replacement) => {
    const { actions, document, link } = setupDocument("Markdown");
    if (!("documents" in document)) throw new Error("Expected Markdown");
    await Promise.resolve();
    const { documents } = document;
    documents.takeDocument(replacement === "Clear" ? null : documents.documentOfPaste("other"));
    link.noteDocumentTaken();
    expect(link.currentLauncherLinkState).toBe("linked");
    await Promise.resolve();
    expect([link.currentLauncherLinkState, actions]).toEqual(["ended", ["openLink", "closeLink"]]);
  });

  it("INV-150 should invalidate a Markdown reload waiting for the released file", async () => {
    const { document, access, file } = setupDocument("Markdown");
    if (!("documents" in document)) throw new Error("Expected Markdown");
    const { documents } = document;
    const target = documents.reloadTarget()!;
    const read = deferred<{ bytes: Uint8Array; lastModified: number }>();
    vi.spyOn(access, "readFile").mockReturnValue(read.promise);
    const pending = documents.readFile(target);
    const session = documents.session;
    document.release(file);
    read.resolve({ bytes: utf8("stale\n"), lastModified: 2000 });
    await pending;
    expect(documents.isStale(target)).toBe(true);
    expect(documents.reloadTarget()).toBeNull();
    expect(documents.session).toBe(session);
  });

  it("INV-150 should finish a code reload that was read before the release, and keep the file released", async () => {
    const { document, file, fullPath } = setupDocument("code");
    if (!("code" in document)) throw new Error("Expected code");
    const { currentCodeDocument: current, readCodeFile } = document.code;
    const reader = readCodeFile.startReload();
    await reader.readText({ name: file.name, lastModified: 2000 }, utf8("on disk\n"));
    document.release(file);
    expect(reader.canReplace()).toBe(true);
    takeReloaded(document.code, reader);
    expect([current.currentText(), current.fileHandle, current.pathToOffer]).toEqual(["on disk\n", null, fullPath]);
    expect(document.baseline()).toEqual(utf8("on disk\n"));
  });

  it("INV-150 should drop the code launch path when Save as selects a different file", async () => {
    const picked = fakeFileHandle({ name: "picked.txt" });
    const { document } = setupDocument("code", { picker: Promise.resolve(picked) });
    await Promise.resolve();
    await document.save(true);
    document.release(Object.assign(picked, { isLaunched: true as const, folderNames: null, requestCopy: vi.fn(), openLink: vi.fn(), closeLink: vi.fn(), listen: vi.fn() }));
    expect(document.pathToOffer()).toBeNull();
    expect(document.name()).toBe("picked.txt");
  });
});

describe("Linked Markdown documents from the launcher (INV-149)", () => {
  it.each(["loss first", "refusal first", "no folder picker", "Save as"] as const)("AT-LFL-18 (INV-149 (7-c)) should keep the fallback for the same source and stop it for a new destination after %s", async (order) => {
    const picked = fakeFileHandle({ name: "another.md" });
    const { document, fail, file } = setupDocument("Markdown", { picker: Promise.resolve(picked) });
    if (!("documents" in document)) throw new Error("Expected Markdown");
    await Promise.resolve();
    const answer = deferred<"refused">();
    const copied = deferred<boolean>();
    const folder = { name: "docs" };
    const folders = {
      copyFolder: vi.fn(() => copied.promise),
      pickFolder: vi.fn(async () => folder),
      resolveInside: vi.fn(async () => ["launch.md"]),
      matchesLaunch: vi.fn(async () => true),
      readTarget: vi.fn(async () => ({ name: "b.md" })),
    };
    const handOver = vi.fn(async () => true);
    const tabs = { hasOriginal: true, openLinkedTab: () => ({ handOver, cancel: vi.fn() }) };
    const questions = { tell: vi.fn(), askHigher: () => true };
    const launcher = {
      hasFolderChoice: order !== "no folder picker",
      folderNames: () => document.currentFile() === file ? [] : null,
      requestCopy: vi.fn(() => answer.promise),
      openCopy: vi.fn(() => true),
    };
    const links = new OpenLinkedDocument(document.documents, folders, tabs, questions, new EventTurn(), launcher);
    const opened = links.openLink("b.md");
    expect(launcher.requestCopy).toHaveBeenCalledWith(["b.md"]);
    if (order === "Save as") await document.save(true);
    else if (order !== "refusal first") fail("linkLost");
    answer.resolve("refused");
    if (order === "refusal first") {
      await vi.waitFor(() => expect(folders.copyFolder).toHaveBeenCalledOnce());
      fail("linkLost");
    }
    copied.resolve(true);
    await opened;
    expect(launcher.openCopy).not.toHaveBeenCalled();
    expect(questions.tell.mock.calls).toEqual(order === "no folder picker" ? [["notOpened", "b.md"]] : []);
    if (order === "Save as" || order === "no folder picker") {
      expect(folders.pickFolder).not.toHaveBeenCalled();
      expect(handOver).not.toHaveBeenCalled();
      return;
    }
    expect(folders.pickFolder.mock.calls).toEqual([[null]]);
    expect(folders.matchesLaunch).toHaveBeenCalledWith(folder, file.name, utf8(OPENED));
    expect(handOver).toHaveBeenCalledOnce();
    await links.openLink("next.md");
    expect(folders.pickFolder).toHaveBeenCalledOnce();
    expect(folders.matchesLaunch).toHaveBeenCalledOnce();
    expect(handOver).toHaveBeenCalledTimes(2);
  });

  it("INV-150 should use the disk baseline for folder proof before and after a helper save", async () => {
    const { document, file } = setupDocument("Markdown");
    if (!("documents" in document)) throw new Error("Expected Markdown");
    const { documents } = document;
    expect(documents.location?.fileHandle).toBe(file);
    expect(documents.location?.browserHandle).toBeNull();
    const browserFile = fakeFileHandle();
    expect(new DocumentLocation("browser.md", browserFile).browserHandle).toBe(browserFile);
    const folder = { name: "docs" };
    const target = { name: "target.md" };
    const folders = {
      copyFolder: vi.fn(async () => true),
      pickFolder: vi.fn(async () => folder),
      resolveInside: vi.fn(async () => ["launch.md"]),
      matchesLaunch: vi.fn(async () => true),
      readTarget: vi.fn(async () => target),
    };
    const tabs = { hasOriginal: true, openLinkedTab: () => ({ handOver: async () => true, cancel: vi.fn() }) };
    const questions = { tell: vi.fn(), askHigher: () => true };
    const open = () => new OpenLinkedDocument(documents, folders, tabs, questions).openLink(target.name);

    await open();
    await document.save(false);
    await open();

    expect(folders.copyFolder.mock.calls).toEqual([["C:\\docs"], ["C:\\docs"]]);
    expect(folders.pickFolder.mock.calls).toEqual([[null], [null]]);
    expect(folders.resolveInside).not.toHaveBeenCalled();
    expect(folders.matchesLaunch.mock.calls).toEqual([
      [folder, file.name, utf8(OPENED)],
      [folder, file.name, utf8(EDITED)],
    ]);
    expect(folders.readTarget).toHaveBeenCalledTimes(2);
    expect(questions.tell).not.toHaveBeenCalled();
  });
});
