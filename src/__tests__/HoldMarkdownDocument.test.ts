import { describe, it, expect, vi, afterEach } from "vitest";
import { CONFIG } from "../js/config.ts";
import { fakeFileAccess, fakeFileHandle, loadedMarkdown, deferred, domError } from "./helpers/fakeFs.ts";
import { createSavingDocuments } from "./helpers/uiMocks.ts";
import type HoldMarkdownDocument from "../js/classes/HoldMarkdownDocument.ts";
import type DocumentSession from "../js/classes/DocumentSession.ts";
import type RunOneSave from "../js/classes/RunOneSave.ts";
import type DocumentLocation from "../js/classes/DocumentLocation.ts";
import type LocalFileAccess from "../js/classes/LocalFileAccess.ts";
import type { ReloadTarget } from "../js/classes/HoldMarkdownDocument.ts";
import type { DiskTarget } from "../js/savingPorts.ts";

// Spec: 5.14.11, 11-e, INV-54, INV-55.

const NAME = CONFIG.edit.defaultFileName;
const utf8 = (text: string) => new TextEncoder().encode(text);

afterEach(() => {
  vi.restoreAllMocks();
});

function setup(opts = {}) {
  const access = fakeFileAccess(opts);
  return { access, ...createSavingDocuments(access) };
}

/** Summary: The function shall bring the save to writing, as a save that waits for the disk. */
function startWriting(oneSave: RunOneSave) {
  oneSave.dispatch("saveRequested");
  oneSave.dispatch("editsCommitted");
}

const loaded = (text: string, { bom = false, lastModified = 7000 } = {}) => loadedMarkdown(text, { hasBom: bom, lastModified });

describe("AT-DLC HoldMarkdownDocument: the rows of 5.14.11", () => {
  it("AT-DLC-01 should have no session and no target, be idle, and give the default name when new", () => {
    const { documents } = setup();
    expect(documents.session).toBeNull();
    expect(documents.location).toBeNull();
    expect(documents.hasSession()).toBe(false);
    expect(documents.currentSaveOperationState).toBe("idle");
    expect(documents.isSaving()).toBe(false);
    expect(documents.fileName()).toBe(NAME);
    expect(documents.isBodyChanged("anything")).toBe(false);
  });

  it("AT-DLC-02 should take the text of a dropped .md from fromFile (wrapper, line ending, BOM), and the file's name and handle", () => {
    const { documents } = setup();
    const handle = fakeFileHandle({ name: "a.md" });
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("```markdown\r\n# A\r\n```", { hasBom: true, lastModified: 5000 }), "a.md", handle));
    const s = documents.session as DocumentSession;
    expect(s.getBaselineBodyText()).toBe("# A");
    expect(s.wrapperPrefix).toBe("```markdown\n");
    expect(s.lineEnding).toBe("\r\n");
    expect(s.hasBom).toBe(true);
    expect(s.baselineLastModified).toBe(5000);
    expect((documents.location as DocumentLocation).fileName).toBe("a.md");
    expect((documents.location as DocumentLocation).fileHandle).toBe(handle);
    expect(documents.fileName()).toBe("a.md");
    expect(documents.isBodyChanged("# A")).toBe(false);
    expect(documents.isBodyChanged("# B")).toBe(true);
  });

  it("AT-DLC-03 should make a new session at Reload (BOM and line ending read again), with the same target value", () => {
    const { documents } = setup();
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n"), "a.md", fakeFileHandle({ name: "a.md" })));
    const location = documents.location;
    const oldId = (documents.session as DocumentSession).documentId;
    documents.takeDocument(documents.documentOfReload(loaded("# B\r\n", { bom: true, lastModified: 7000 })));
    expect((documents.session as DocumentSession).documentId).toBeGreaterThan(oldId);
    expect((documents.session as DocumentSession).getBaselineBodyText()).toBe("# B\n");
    expect((documents.session as DocumentSession).hasBom).toBe(true);
    expect((documents.session as DocumentSession).lineEnding).toBe("\r\n");
    expect((documents.session as DocumentSession).baselineLastModified).toBe(7000);
    expect(documents.location).toBe(location);
  });

  it("AT-DLC-04 should take a paste, an initial render and an empty document from fromPastedText, with no target", () => {
    const { documents } = setup();
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n"), "a.md", null));
    documents.takeDocument(documents.documentOfPaste("# P\n"));
    expect((documents.session as DocumentSession).getBaselineBodyText()).toBe("# P\n");
    expect((documents.session as DocumentSession).lineEnding).toBe("\n");
    expect((documents.session as DocumentSession).hasBom).toBe(false);
    expect((documents.session as DocumentSession).baselineLastModified).toBeNull();
    expect(documents.location).toBeNull();
    expect(documents.fileName()).toBe(NAME);
    documents.takeDocument(documents.documentOfPaste(""));
    expect((documents.session as DocumentSession).getBaselineBodyText()).toBe("");
  });

  it("AT-DLC-05 should have no session and no target, and no change, after Clear or a drop that is no .md", () => {
    const { documents } = setup();
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n"), "a.md", null));
    documents.takeDocument(null);
    expect(documents.session).toBeNull();
    expect(documents.location).toBeNull();
    expect(documents.isBodyChanged("# other")).toBe(false);
  });

  it("AT-DLC-06 should use one document id counter for every rebuild, always increasing", () => {
    const { documents } = setup();
    const ids = [];
    documents.takeDocument(documents.documentOfPaste("a"));
    ids.push((documents.session as DocumentSession).documentId);
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("b", { lastModified: 1 }), "b.md", null));
    ids.push((documents.session as DocumentSession).documentId);
    documents.takeDocument(documents.documentOfReload(loaded("c")));
    ids.push((documents.session as DocumentSession).documentId);
    documents.takeDocument(null);
    documents.takeDocument(documents.documentOfPaste(""));
    ids.push((documents.session as DocumentSession).documentId);
    expect(ids).toEqual([1, 2, 3, 4]);
  });
});

describe("AT-DLC Reload: reloadTarget / readFile / isStale (INV-21 Reload order: read first)", () => {
  it("AT-DLC-07 should give null in reloadTarget without a target or its handle, and else the target and the session", () => {
    const { documents } = setup();
    expect(documents.reloadTarget()).toBeNull();
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n", { lastModified: 1 }), "a.md", null));
    expect(documents.reloadTarget()).toBeNull();
    const handle = fakeFileHandle({ name: "b.md" });
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# B\n", { lastModified: 1 }), "b.md", handle));
    expect(documents.reloadTarget()).toEqual({ location: documents.location, session: documents.session });
    expect((documents.reloadTarget() as ReloadTarget).location.fileHandle).toBe(handle);
  });

  it("AT-DLC-08 (INV-18) should return the file access's promise from readFile as it is, with the open check passed on, and reject it at a read error while the session stays", async () => {
    const { access, documents } = setup();
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n", { lastModified: 1 }), "a.md", fakeFileHandle({ getFileError: domError("NotReadableError") })));
    const session = documents.session;
    const gate = deferred<Awaited<ReturnType<LocalFileAccess["readFile"]>>>();
    const spy = vi.spyOn(access, "readFile").mockReturnValue(gate.promise);
    const target = documents.reloadTarget() as ReloadTarget;
    const check = () => undefined;
    expect(documents.readFile(target, check)).toBe(gate.promise); // Why: No await may lie in between, so that the caller waits one step only.
    expect(spy).toHaveBeenCalledWith(target.location.fileHandle, check);
    spy.mockRestore();
    await expect(documents.readFile(target)).rejects.toThrow();
    expect(documents.session).toBe(session);
  });

  it("AT-DLC-09 should read the file's bytes and time, be not stale when nothing changed, and replace nothing yet", async () => {
    const { documents } = setup();
    const handle = fakeFileHandle({ content: ["# New\n"], lastModified: 9000 });
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n", { lastModified: 1 }), "a.md", handle));
    const session = documents.session;
    const target = documents.reloadTarget() as ReloadTarget;
    const read = await documents.readFile(target);
    expect(new TextDecoder().decode(read.bytes)).toBe("# New\n");
    expect(read.lastModified).toBe(9000);
    expect(documents.isStale(target)).toBe(false);
    expect(documents.session).toBe(session);
  });

  it.each([
    ["the document was rebuilt", (d: HoldMarkdownDocument) => d.takeDocument(d.documentOfPaste("# P\n"))],
    ["the document was cleared", (d: HoldMarkdownDocument) => d.takeDocument(null)],
    ["another file was dropped", (d: HoldMarkdownDocument) => d.takeDocument(d.documentOfFile(loadedMarkdown("# B\n", { lastModified: 1 }), "b.md", fakeFileHandle()))],
    ["another Reload finished (same target, new id)", (d: HoldMarkdownDocument) => d.takeDocument(d.documentOfReload(loaded("# R\n")))],
    [
      "a Save finished in the same file",
      (d: HoldMarkdownDocument) => {
        const session = d.session as DocumentSession;
        d.takeDocument({ session: session.withSaved("# Y\n", 2, new Uint8Array()), location: d.location });
      },
    ],
    [
      "the save target changed (a Save as finished; white box: its state)",
      (d: HoldMarkdownDocument) => {
        d.takeDocument({ session: d.session as DocumentSession, location: { fileName: "x.md" } as DocumentLocation });
      },
    ],
  ] as [name: string, change: (d: HoldMarkdownDocument) => void][])("AT-DLC-10 should be stale when %s while the file was read", async (_name, change) => {
    const { access, documents } = setup();
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n", { lastModified: 1 }), "a.md", fakeFileHandle()));
    const gate = deferred<Awaited<ReturnType<LocalFileAccess["readFile"]>>>();
    vi.spyOn(access, "readFile").mockReturnValue(gate.promise);
    const target = documents.reloadTarget() as ReloadTarget;
    const reading = documents.readFile(target);
    change(documents);
    gate.resolve(loaded("# X\n") as Awaited<ReturnType<LocalFileAccess["readFile"]>>);
    await reading;
    expect(documents.isStale(target)).toBe(true);
  });
});

describe("AT-DLC the current document (5.14.11, INV-54, INV-79)", () => {
  it("AT-DLC-22 should tell in isSaving the state of the one save, which the code document shares (INV-54)", () => {
    const { documents, oneSave } = setup();
    expect(documents.isSaving()).toBe(false);
    oneSave.dispatch("saveRequested");
    expect([documents.isSaving(), documents.currentSaveOperationState]).toEqual([true, "preparing"]);
    oneSave.dispatch("editsCommitted");
    expect([documents.isSaving(), documents.currentSaveOperationState]).toEqual([true, "writingFile"]);
  });

  it("AT-DLC-23 (INV-79) should note a dropped .md file for the folder of the next save dialog", () => {
    const { access, documents } = setup();
    const handle = fakeFileHandle({ name: "dropped.md" });
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n", { lastModified: 1 }), "dropped.md", handle));
    documents.noteFile();
    expect(access.noted).toEqual([handle]);
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# B\n", { lastModified: 1 }), "pasted.md", null)); // Why: noteFile ignores null.
    documents.noteFile();
    expect(access.noted).toEqual([handle, null]);
  });

  it("AT-DLC-33 (5.14.11) should change neither the session nor the target before takeDocument", () => {
    const { documents } = setup();
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n"), "a.md", fakeFileHandle({ name: "a.md" })));
    const { session, location } = documents;
    documents.documentOfFile(loadedMarkdown("# B\n"), "b.md", null);
    documents.documentOfReload(loaded("# C\n"));
    documents.documentOfPaste("# D\n");
    expect([documents.session === session, documents.location === location]).toEqual([true, true]);
  });
});

describe("AT-DLC-25..27 the baseline bytes of the file (INV-111, INV-112)", () => {
  it("AT-DLC-25 should make the baseline bytes of a dropped and of a reloaded file, and give the handle with them as the disk target", () => {
    const { documents } = setup();
    const handle = fakeFileHandle({ name: "a.md" });
    const bytes = utf8("# A\n");
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n", { bytes }), "a.md", handle));
    expect((documents.session as DocumentSession).baselineFileBytes).toBe(bytes);
    expect(documents.diskCheckTarget()).toEqual({ fileHandle: handle, baselineBytes: bytes });
    const reread = utf8("# B\n");
    documents.takeDocument(documents.documentOfReload({ ...loaded("# B\n"), bytes: reread }));
    expect((documents.session as DocumentSession).baselineFileBytes).toBe(reread);
    expect((documents.diskCheckTarget() as DiskTarget).baselineBytes).toBe(reread);
  });

  it("AT-DLC-27 should give no disk target without a handle, without baseline bytes, or while saving", () => {
    const { documents, oneSave } = setup();
    expect(documents.diskCheckTarget()).toBeNull();
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n", { bytes: utf8("# A\n") }), "a.md", null));
    expect(documents.diskCheckTarget()).toBeNull();
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n"), "a.md", fakeFileHandle()));
    expect(documents.diskCheckTarget()).toBeNull();
    documents.takeDocument(documents.documentOfFile(loadedMarkdown("# A\n", { bytes: utf8("# A\n") }), "a.md", fakeFileHandle()));
    startWriting(oneSave);
    expect(documents.diskCheckTarget()).toBeNull();
  });
});
