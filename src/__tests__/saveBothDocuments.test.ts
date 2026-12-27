import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createCodeEdit } from "../js/codeEditWiring.ts";
import EventTurn from "../js/classes/EventTurn.ts";
import RunOneSave from "../js/classes/RunOneSave.ts";
import { CONFIG } from "../js/config.ts";
import { textOfEnd } from "../js/documentNotices.ts";
import type { SavePorts } from "../js/classes/SaveMarkdownDocument.ts";
import { codeInTurn, openCode, readCode } from "./helpers/codeDocuments.ts";
import { deferred, domError, fakeFileAccess, fakeFileHandle, loadedMarkdown } from "./helpers/fakeFs.ts";
import { createSavingDocuments } from "./helpers/uiMocks.ts";
import type CodeDocument from "../js/classes/CodeDocument.ts";
import type CodeFileDialog from "../js/classes/CodeFileDialog.ts";
import type { FakeFileAccess, FakeFileAccessOptions, FakeFileHandle } from "./helpers/fakeFs.ts";

// Spec: INV-24, INV-25, INV-33, INV-54, INV-55, INV-90, INV-108, INV-111, 11-e.
// Why: The Markdown and the code document write their files by one rule, so each row runs with both, and a change to only one of them fails here.

const M = CONFIG.messages.edit;
const OPENED = "opened\n";
const TYPED = "typed\n";
const LATER = "typed later\n";
const utf8 = (text: string) => new TextEncoder().encode(text);

/** Summary: The type shall be a document of either kind with its save, as a test sees it. */
type SavedDocument = {
  save: () => Promise<void>;
  saveAs: () => Promise<void>;
  type: (text: string) => void;
  isUnsaved: () => boolean;
  isSaving: () => boolean;
  /** Summary: The method shall put another document in the place of this one, as a file that opens does. */
  openOther: () => Promise<void>;
  /** Summary: The method shall tell the name, the unsaved mark and the bytes to check of the document that is open now. */
  openNow: () => { name: string; isUnsaved: boolean; base: string | null };
  file: FakeFileHandle;
};
type Told = { toasts: string[]; offers: { fileName: string; start: () => void }[]; overwrite: () => Promise<boolean> };
type Kind = "markdown" | "code";

const NAMES = { markdown: "a.md", code: "a.txt" };
const OTHER_NAMES = { markdown: "other.md", code: "other.txt" };
const PICKED_NAMES = { markdown: "picked.md", code: "picked.txt" };

let opts: FakeFileAccessOptions;
let access: FakeFileAccess;
let told: Told;

beforeEach(() => {
  opts = {}; // Why: The fake reads its options at each call, so a test mends what it broke by changing them.
  access = fakeFileAccess(opts);
  told = { toasts: [], offers: [], overwrite: async () => true };
});

afterEach(() => {
  vi.restoreAllMocks();
});

const baseText = (baselineBytes: Uint8Array | null | undefined) => (baselineBytes ? new TextDecoder().decode(baselineBytes) : null);

async function openMarkdown(): Promise<SavedDocument> {
  let body = OPENED;
  const { documents, saveMarkdownDocument } = createSavingDocuments(access, undefined, { getBody: () => body, getDocumentId: () => documents.session?.documentId ?? null });
  const file = fakeFileHandle({ name: NAMES.markdown, content: [OPENED] });
  const open = (text: string, name: string, handle: FakeFileHandle) => {
    body = text;
    documents.takeDocument(documents.documentOfFile(loadedMarkdown(text, { bytes: utf8(text) }), name, handle));
  };
  open(OPENED, NAMES.markdown, file);
  const steps: SavePorts = {
    edits: { confirmStart: () => true, openTexts: () => [], commitEdits: (then) => then() },
    confirm: { confirmLossyWrite: () => true, confirmOverwrite: () => told.overwrite() },
    outcomes: {
      tellUnencodable: () => {},
      offerDownload: () => {},
      saveFinished: (result) => {
        if (result.told) told.toasts.push(textOfEnd(result.told));
        if (result.downloadOffer) told.offers.push(result.downloadOffer);
      },
    },
  };
  return {
    save: () => saveMarkdownDocument.save("saveRequested", steps),
    saveAs: () => saveMarkdownDocument.save("saveAsRequested", steps),
    type: (text) => {
      body = text;
    },
    isUnsaved: () => documents.isBodyChanged(body),
    isSaving: () => documents.isSaving(),
    openOther: async () => open("other\n", OTHER_NAMES.markdown, fakeFileHandle({ name: OTHER_NAMES.markdown, content: ["other\n"] })),
    openNow: () => ({ name: documents.fileName(), isUnsaved: documents.isBodyChanged(body), base: baseText(documents.session?.baselineFileBytes) }),
    file,
  };
}

async function openCodeFile(): Promise<SavedDocument> {
  const turn = new EventTurn();
  const host = {
    turn,
    toast: (message: string) => told.toasts.push(message),
    offerDownload: (offer: Told["offers"][number]) => told.offers.push(offer),
    confirmOverwrite: () => told.overwrite(),
    codeFileSaved: () => {},
    codeTextChanged: () => {},
  } as unknown as Parameters<typeof createCodeEdit>[2];
  const oneSave = new RunOneSave();
  const codeEdit = codeInTurn(createCodeEdit(access, {} as CodeFileDialog, host, oneSave), turn);
  const open = async (text: string, handle: FakeFileHandle) => openCode(codeEdit, await readCode(codeEdit, new File([text], handle.name, { lastModified: 1000 })) as CodeDocument, handle);
  const file = fakeFileHandle({ name: NAMES.code, content: [OPENED] });
  await open(OPENED, file);
  return {
    save: () => codeEdit.saveCodeDocument.save(),
    saveAs: () => codeEdit.saveCodeDocument.saveAs(),
    type: (text) => codeEdit.currentCodeDocument.updateText(text),
    isUnsaved: () => codeEdit.editCodeText.isUnsaved(),
    isSaving: () => oneSave.isSaving(),
    openOther: () => open("other\n", fakeFileHandle({ name: OTHER_NAMES.code, content: ["other\n"] })),
    openNow: () => ({ name: codeEdit.currentCodeDocument.fileName(), isUnsaved: codeEdit.editCodeText.isUnsaved(), base: baseText(codeEdit.currentCodeDocument.diskBase().baselineBytes) }),
    file,
  };
}

const openedOf = (kind: Kind) => (kind === "markdown" ? openMarkdown() : openCodeFile());
const writtenTexts = () => access.writes.map(({ handle, text }) => [handle.name, typeof text === "string" ? text : new TextDecoder().decode(text)]);

describe.each<Kind>(["markdown", "code"])("one rule to write a file: the %s document", (kind) => {
  it.each<[string, "save" | "saveAs", (file: FakeFileHandle) => void, string | null]>([
    ["the permission is denied", "save", () => (opts.permission = Promise.resolve("denied")), M.saveDenied],
    ["the press is over (SecurityError)", "save", () => (opts.permission = Promise.reject(domError("SecurityError"))), M.saveActivationLost],
    ["the permission ends with AbortError", "save", () => (opts.permission = Promise.reject(domError("AbortError"))), M.saveFailed],
    ["the file is gone (NotFoundError)", "save", () => (opts.getFileError = domError("NotFoundError")), M.saveNotFound],
    ["the write ends with AbortError", "save", () => (opts.writeError = domError("AbortError")), M.saveFailed],
    ["the write is refused", "save", () => (opts.writeError = domError("NoModificationAllowedError")), M.saveFailed],
    ["another app wrote the file and the user cancels", "save", (file) => {
      file.state.content = ["from another app\n"];
      told.overwrite = async () => false;
    }, null],
    ["the save dialog cannot open (SecurityError)", "saveAs", () => (opts.picker = Promise.reject(domError("SecurityError"))), M.saveActivationLost],
    ["the write to the chosen file is refused", "saveAs", () => (opts.writeError = domError("NoModificationAllowedError")), M.saveFailed],
    ["the write to the chosen file ends with AbortError", "saveAs", () => (opts.writeError = domError("AbortError")), M.saveFailed],
  ])("AT-SAVE-29 should write nothing, tell the same toast, stay unsaved, and let the next Save work when %s", async (_name, how, breakIt, toast) => {
    const doc = await openedOf(kind);
    doc.type(TYPED);
    breakIt(doc.file);
    await doc[how]();
    expect([writtenTexts(), told.toasts, told.offers, doc.isUnsaved(), doc.isSaving()]).toEqual([[], toast === null ? [] : [toast], [], true, false]);
    for (const key of Object.keys(opts)) delete opts[key as keyof FakeFileAccessOptions];
    told.overwrite = async () => true;
    told.toasts.length = 0;
    await doc.save();
    expect([writtenTexts(), told.toasts, doc.isUnsaved()]).toEqual([[[NAMES[kind], TYPED]], [M.saved(NAMES[kind])], false]);
  });

  it("AT-SAVE-30 (INV-108) should tell nothing and offer the text of this save as a download when the save dialog ends with AbortError", async () => {
    const doc = await openedOf(kind);
    doc.type(TYPED);
    const picker = deferred<FileSystemFileHandle>();
    opts.picker = picker.promise;
    const saving = doc.saveAs();
    doc.type(LATER);
    picker.reject(domError("AbortError"));
    await saving;
    expect([writtenTexts(), told.toasts, told.offers.map(({ fileName }) => fileName), doc.isUnsaved(), doc.isSaving()]).toEqual([[], [], [NAMES[kind]], true, false]);
    told.offers[0].start();
    const [{ name, text }] = access.downloads;
    expect([name, typeof text === "string" ? text : new TextDecoder().decode(text)]).toEqual([NAMES[kind], TYPED]);
  });

  // Why: What the user types while the save waits is in no file, so the mark must stay whatever the save wrote.
  it.each<["save" | "saveAs", "permission" | "picker" | "overwrite" | "write"]>([
    ["save", "permission"],
    ["save", "overwrite"],
    ["save", "write"],
    ["saveAs", "picker"],
    ["saveAs", "write"],
  ])("AT-SAVE-31 (INV-24) should write the text of the press at %s and call what is typed during the %s unsaved", async (how, wait) => {
    const doc = await openedOf(kind);
    doc.type(TYPED);
    const { reached, answer } = holdAt(wait, kind, doc.file);
    const saving = doc[how]();
    await reached;
    doc.type(LATER);
    answer();
    await saving;
    const name = how === "save" ? NAMES[kind] : PICKED_NAMES[kind];
    expect([writtenTexts(), told.toasts, doc.isUnsaved(), doc.isSaving()]).toEqual([[[name, TYPED]], [M.saved(name)], true, false]);
    expect(doc.openNow()).toEqual({ name, isUnsaved: true, base: TYPED });
    doc.type(TYPED);
    expect(doc.isUnsaved()).toBe(false);
  });

  it.each<["save" | "saveAs", "permission" | "picker" | "overwrite" | "write"]>([
    ["save", "permission"],
    ["save", "overwrite"],
    ["save", "write"],
    ["saveAs", "picker"],
    ["saveAs", "write"],
  ])("AT-SAVE-32 (INV-54) should write the file of the press at %s and leave another document that came during the %s as it is", async (how, wait) => {
    const doc = await openedOf(kind);
    doc.type(TYPED);
    const { reached, answer } = holdAt(wait, kind, doc.file);
    const saving = doc[how]();
    await reached;
    await doc.openOther();
    answer();
    await saving;
    const name = how === "save" ? NAMES[kind] : PICKED_NAMES[kind];
    expect([writtenTexts(), told.toasts, doc.isSaving()]).toEqual([[[name, TYPED]], [M.saved(name)], false]);
    expect(doc.openNow()).toEqual({ name: OTHER_NAMES[kind], isUnsaved: false, base: "other\n" });
  });

  it("AT-SAVE-33 (INV-33) should open the way to the file inside the press", async () => {
    const doc = await openedOf(kind);
    doc.type(TYPED);
    access.calls.length = 0;
    const first = doc.save();
    expect(access.calls).toEqual(["startPermissionRequest"]);
    await first;
    access.calls.length = 0;
    opts.picker = Promise.resolve(fakeFileHandle({ name: PICKED_NAMES[kind] }));
    const second = doc.saveAs();
    expect(access.calls).toEqual([`startSavePicker:${NAMES[kind]}`]);
    await second;
    opts.canWrite = false;
    access.calls.length = 0;
    const third = doc.save();
    expect(access.calls).toEqual([`startDownload:${PICKED_NAMES[kind]}`]);
    await third;
  });
});

/**
 * Summary: The function shall hold the save at one of its waits until answer(), and settle reached when the save is there.
 */
function holdAt(wait: "permission" | "picker" | "overwrite" | "write", kind: Kind, file: FakeFileHandle) {
  const held = deferred();
  const arrived = deferred();
  const wayHeld = async <T>(value: T) => {
    await held.promise;
    return value;
  };
  opts.picker = Promise.resolve(fakeFileHandle({ name: PICKED_NAMES[kind] }));
  if (wait === "permission") opts.permission = wayHeld("granted");
  if (wait === "picker") opts.picker = wayHeld(fakeFileHandle({ name: PICKED_NAMES[kind] }));
  if (wait === "permission" || wait === "picker") arrived.resolve();
  if (wait === "overwrite") {
    file.state.content = ["from another app\n"];
    told.overwrite = () => {
      arrived.resolve();
      return wayHeld(true);
    };
  }
  if (wait === "write") {
    const write = access.writeFile.bind(access);
    access.writeFile = async (handle, data) => {
      const time = await write(handle, data);
      arrived.resolve();
      return wayHeld(time);
    };
  }
  return { reached: arrived.promise, answer: () => held.resolve() };
}
