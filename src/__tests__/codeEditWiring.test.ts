import { describe, it, expect, vi, beforeEach, afterEach, onTestFinished } from "vitest";
import HljsColorizer from "../js/classes/HljsColorizer.ts";
import type { CodeEditSide } from "../js/classes/UIController.ts";
import { createCodeEdit } from "../js/codeEditWiring.ts";
import EventTurn from "../js/classes/EventTurn.ts";
import { codeInTurn, leaveCode, openCode, readAgain, readCode, takeReloaded } from "./helpers/codeDocuments.ts";
import { readCodeAsBefore } from "../js/fileRereading.ts";
import RunOneSave from "../js/classes/RunOneSave.ts";
import SourceFileRenderer from "../js/classes/SourceFileRenderer.ts";
import CodeEditor from "../js/classes/CodeEditor.ts";
import CaretGapMeter from "../js/classes/CaretGapMeter.ts";
import { CONFIG } from "../js/config.ts";
import { setToastContainer, showToast } from "../js/utils.ts";
import FileRefusal from "../js/classes/FileRefusal.ts";
import { createDiskCheck } from "./helpers/uiMocks.ts";
import { refusedBackground } from "./helpers/fakeWorker.ts";
import { fakeFileAccess, fakeFileHandle, domError, deferred, pickedFile } from "./helpers/fakeFs.ts";
import LocalFileAccess, { pickerTypesOf } from "../js/classes/LocalFileAccess.ts";
import { languageOrPlaintext } from "../js/fileNames.ts";
import type { FakeFileAccess, FakeFileAccessOptions, FakeFileHandle } from "./helpers/fakeFs.ts";
import type { Mock, Mocked } from "vitest";
import type CodeFileDialog from "../js/classes/CodeFileDialog.ts";
import type CodeDocument from "../js/classes/CodeDocument.ts";
import { encodeText } from "../js/textWriting.ts";

// Spec: SC-27, INV-89, INV-90.

const A = "\u3042";
const KAN = "\u6F22";
const EMOJI = "\u{1F600}";
const m = CONFIG.messages;
const colorsOff = m.codeEdit.colorsOff(CONFIG.codeEdit.highlightMaxChars / 1024); // Spec: INV-86 (2).

const sjis = (text: string) => encodeText(text, "shift_jis", false).bytes;
const utf8 = (text: string) => new TextEncoder().encode(text);
const bytesOf = (data: Uint8Array | string | null) => [...(data as Uint8Array)];

let access: FakeFileAccess;
let dialog: Mocked<Pick<CodeFileDialog, "askOpen" | "askSaveEncoding" | "askSaveUtf8">>;
let host: Record<
  "toast" | "offerDownload" | "codeFileSaved" | "codeLanguageChanged" | "codeEditModeChanged" | "showCodeText" | "codeTextChanged" | "codeTextSettled" | "codeLayoutChanged",
  Mock
> & { turn: EventTurn; openFind: Mock<() => void>; confirmOverwrite: Mock<() => Promise<boolean>>; confirmLossyWrite: Mock<() => boolean>; reopenAsMarkdown: Mock<(file: File, fileHandle: FileSystemFileHandle) => Promise<void>> };
let oneSave: RunOneSave;
let codeEdit: CodeEditSide;
const turn = new EventTurn();

beforeEach(() => {
  access = fakeFileAccess();
  oneSave = new RunOneSave();
  dialog = { askOpen: vi.fn(async () => null), askSaveEncoding: vi.fn(async () => null), askSaveUtf8: vi.fn(async () => false) };
  host = {
    turn,
    openFind: vi.fn(),
    toast: vi.fn(),
    offerDownload: vi.fn(),
    confirmOverwrite: vi.fn(async () => true),
    codeFileSaved: vi.fn(),
    codeLanguageChanged: vi.fn(),
    codeTextChanged: vi.fn(),
    codeLayoutChanged: vi.fn(),
    reopenAsMarkdown: vi.fn(async () => {}),
  } as unknown as typeof host;
  codeEdit = codeInTurn(createCodeEdit(access, dialog as unknown as CodeFileDialog, host, oneSave), turn);
  vi.spyOn(window, "alert").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function file(bytes: Uint8Array<ArrayBuffer>, name = "a.py", lastModified = 1000) {
  return new File([bytes], name, { lastModified });
}

/**
 * Summary: The function shall read and open a file.
 * Why: The handle is a fake with the shared calls whose disk holds the same bytes (INV-111).
 */
async function open(bytes: Uint8Array<ArrayBuffer>, { name = "a.py", handle = fakeFileHandle({ name, calls: access.calls, content: [bytes] }) }: { name?: string; handle?: FakeFileHandle | null } = {}) {
  const doc = await readCode(codeEdit, file(bytes, name)) as CodeDocument;
  openCode(codeEdit, doc, handle);
  return { doc: doc as CodeDocument, handle: handle as FakeFileHandle };
}

describe("The parts of the code document: opening (INV-89)", () => {
  it("AT-CEC-01 should show no dialog for valid UTF-8 with one kind of line ending, and hold it in the document", async () => {
    const doc = await readCode(codeEdit, file(utf8(`x = "${A}"\r\ny = 2\r\n`), "a.py", 1234)) as CodeDocument;
    expect(dialog.askOpen).not.toHaveBeenCalled();
    expect([doc.fileName, doc.lastModified, doc.encoding, doc.hasBom, doc.lineEndingMode]).toEqual(["a.py", 1234, "utf-8", false, "\r\n"]);
    expect(doc.text).toBe(`x = "${A}"\ny = 2\n`);
  });

  it("AT-CEC-02 should show no dialog for UTF-8 with a BOM, note the BOM and keep it out of the text, and take LF with no line ending", async () => {
    const doc = await readCode(codeEdit, file(Uint8Array.from([0xef, 0xbb, 0xbf, 0x61]))) as CodeDocument;
    expect(dialog.askOpen).not.toHaveBeenCalled();
    expect([doc.encoding, doc.hasBom, doc.lineEndingMode, doc.text]).toEqual(["utf-8", true, "\n", "a"]);
  });

  it("AT-CEC-03 should give the dialog the bytes and the guess for text that is not valid UTF-8, and decode the text by its answer", async () => {
    const bytes = sjis(`${A}\r\n${KAN}\r\n`);
    dialog.askOpen.mockResolvedValue({ encoding: "shift_jis", lineEndingMode: "\r\n" });
    const doc = await readCode(codeEdit, file(bytes as Uint8Array<ArrayBuffer>, "old.txt")) as CodeDocument;
    const arg = dialog.askOpen.mock.calls[0][0];
    expect(arg.fileName).toBe("old.txt");
    expect(bytesOf(arg.bytes)).toEqual(bytesOf(bytes));
    expect([arg.decoded.encoding, arg.decoded.valid]).toEqual(["shift_jis", false]);
    expect([doc.encoding, doc.hasBom, doc.lineEndingMode, doc.text]).toEqual(["shift_jis", false, "\r\n", `${A}\n${KAN}\n`]);
  });

  it("AT-CEC-04 should decode the text in another encoding chosen in the dialog", async () => {
    dialog.askOpen.mockResolvedValue({ encoding: "euc-jp", lineEndingMode: "\n" });
    const doc = await readCode(codeEdit, file(Uint8Array.from([0xa4, 0xa2, 0x0a]))) as CodeDocument;
    expect([doc.encoding, doc.text]).toEqual(["euc-jp", `${A}\n`]);
  });

  it("AT-CEC-05 should ask in the dialog for mixed line endings in UTF-8, and record the original endings on 'keep'", async () => {
    dialog.askOpen.mockResolvedValue({ encoding: "utf-8", lineEndingMode: "keep" });
    const doc = await readCode(codeEdit, file(utf8("a\r\nb\nc"))) as CodeDocument;
    expect(dialog.askOpen.mock.calls.map(([{ decoded }]) => decoded.valid)).toEqual([true]);
    expect(doc.lineEndingMode).toBe("keep");
    expect(doc.original).toEqual({ lines: ["a", "b", "c"], endings: ["\r\n", "\n"] });
  });

  it("AT-FT-13 INV-18 should throw FileRefusal binaryFile before the dialog for a decoded text with U+0000, also in the dialog's encoding, and open nothing (AQ11)", async () => {
    await expect(readCode(codeEdit, file(Uint8Array.from([0x61, 0x00, 0x62])))).rejects.toBeInstanceOf(FileRefusal);
    await expect(readCode(codeEdit, file(Uint8Array.from([0xfe, 0xff, 0x00, 0x00])))).rejects.toMatchObject({ reason: "binaryFile" }); // Why: These bytes are UTF-16BE with a U+0000.
    expect(dialog.askOpen).not.toHaveBeenCalled();
    dialog.askOpen.mockResolvedValue({ encoding: "utf-8", lineEndingMode: "\n" });
    await expect(readCode(codeEdit, file(Uint8Array.from([0xff, 0xfe, 0x61, 0x00])))).rejects.toMatchObject({ reason: "binaryFile" });
    expect(dialog.askOpen).toHaveBeenCalledTimes(1);
    expect(codeEdit.currentCodeDocument.document !== null).toBe(false);
    dialog.askOpen.mockResolvedValue({ encoding: "utf-16le", lineEndingMode: "\n" });
    expect(((await readCode(codeEdit, file(Uint8Array.from([0xff, 0xfe, 0x61, 0x00])))) as CodeDocument).text).toBe("a");
  });

  it("AT-CEC-06 should give null and open nothing when the dialog is canceled", async () => {
    dialog.askOpen.mockResolvedValue(null);
    expect(await readCode(codeEdit, file(sjis(`${A}\n`) as Uint8Array<ArrayBuffer>))).toBeNull();
    expect(codeEdit.currentCodeDocument.document !== null).toBe(false);
  });

  it("AT-CEC-07 should keep the document and note the file on opened (INV-79), make it dirty on updateText and drop it on close", async () => {
    const { handle } = await open(utf8("a\n"));
    expect(access.noted).toEqual([handle]);
    expect([codeEdit.currentCodeDocument.document !== null, codeEdit.editCodeText.isUnsaved(), codeEdit.currentCodeDocument.currentText(), codeEdit.currentCodeDocument.fileName()]).toEqual([true, false, "a\n", "a.py"]);
    expect(codeEdit.currentCodeDocument.document).toMatchObject({ encoding: "utf-8", hasBom: false, lastModified: 1000, lineEndingMode: "\n" });
    codeEdit.currentCodeDocument.updateText("b\n");
    expect([codeEdit.editCodeText.isUnsaved(), codeEdit.currentCodeDocument.currentText()]).toEqual([true, "b\n"]);
    leaveCode(codeEdit);
    expect([codeEdit.currentCodeDocument.document, codeEdit.editCodeText.isUnsaved(), codeEdit.currentCodeDocument.currentText()]).toEqual([null, false, ""]);
  });

  it("AT-CEC-08 should decode on Reload in the document's encoding and take the line endings of the file, and apply it on commit once the view shows it", async () => {
    dialog.askOpen.mockResolvedValue({ encoding: "shift_jis", lineEndingMode: "\r\n" });
    await open(sjis(`${A}\r\n`) as Uint8Array<ArrayBuffer>);
    codeEdit.currentCodeDocument.updateText("typed\n");
    const reader = codeEdit.readCodeFile.startReload();
    const text = await readAgain(reader, file(sjis(`${KAN}\n`) as Uint8Array<ArrayBuffer>, "a.py", 9000));
    expect(text).toBe(`${KAN}\n`);
    expect(codeEdit.currentCodeDocument.currentText()).toBe("typed\n"); // Why: The commit has not come yet.
    takeReloaded(codeEdit, reader);
    expect([codeEdit.currentCodeDocument.currentText(), codeEdit.editCodeText.isUnsaved(), (codeEdit.currentCodeDocument.document as CodeDocument).lastModified, (codeEdit.currentCodeDocument.document as CodeDocument).encoding, (codeEdit.currentCodeDocument.document as CodeDocument).lineEndingMode]).toEqual([`${KAN}\n`, false, 9000, "shift_jis", "\n"]);
    expect(dialog.askOpen).toHaveBeenCalledTimes(1);
  });

  const read = { sjis: sjis(`${A}${KAN}\n`), utf8: utf8(`${A}${KAN}\n`), euc: Uint8Array.from([0xa4, 0xa2, 0xa4, 0xa4, 0x0a]), mixed: utf8("a\r\nb\n"), broken: Uint8Array.from([0x61, 0xff, 0x0a]), bare16: Uint8Array.from([0x9e, 0x8a]) } as Record<string, Uint8Array<ArrayBuffer>>;
  it.each([
    ["Shift_JIS in place of UTF-8", utf8("a\n"), null, read.sjis, { encoding: "shift_jis", lineEndingMode: "\n" }],
    ["UTF-8 in place of Shift_JIS", read.sjis, { encoding: "shift_jis", lineEndingMode: "\n" }, read.utf8, null],
    ["UTF-16 with a BOM in place of UTF-8", utf8("a\n"), null, Uint8Array.from([0xff, 0xfe, 0x61, 0x00]), { encoding: "utf-16le", lineEndingMode: "\n" }],
    ["EUC-JP in place of Shift_JIS", read.sjis, { encoding: "shift_jis", lineEndingMode: "\n" }, read.euc, { encoding: "euc-jp", lineEndingMode: "\n" }],
    ["mixed line endings in place of LF", utf8("a\n"), null, read.mixed, { encoding: "utf-8", lineEndingMode: "keep" }],
    ["half-width katakana in EUC-JP in place of Shift_JIS", read.sjis, { encoding: "shift_jis", lineEndingMode: "\n" }, Uint8Array.from([0x8e, 0xb1, 0x8e, 0xb2, 0x0a]), { encoding: "euc-jp", lineEndingMode: "\n" }],
    ["another text in the encoding that the user chose against the guess", read.euc, { encoding: "shift_jis", lineEndingMode: "\n" }, Uint8Array.from([0xa4, 0xa2, 0x0a]), { encoding: "shift_jis", lineEndingMode: "\n" }],
    ["no text in place of UTF-16", Uint8Array.from([0xff, 0xfe, 0x61, 0x00]), { encoding: "utf-16le", lineEndingMode: "\n" }, new Uint8Array(), null],
    ["half-width katakana in Shift_JIS in place of EUC-JP", Uint8Array.from([0xb0, 0xe0, 0x0a]), { encoding: "euc-jp", lineEndingMode: "\n" }, Uint8Array.from([0xb1, 0xb2, 0x0a]), { encoding: "shift_jis", lineEndingMode: "\n" }],
    ["Japanese in UTF-16 without a BOM and without a line break in place of Shift_JIS", read.sjis, { encoding: "shift_jis", lineEndingMode: "\n" }, Uint8Array.from([0xe5, 0x65, 0xd8, 0x4e]), { encoding: "utf-16le", lineEndingMode: "\n" }],
    ["another text in UTF-16 without a BOM", read.bare16, { encoding: "utf-16le", lineEndingMode: "\n" }, Uint8Array.from([0x9e, 0x8a, 0x22, 0x6f]), { encoding: "utf-16le", lineEndingMode: "\n" }],
  ] as const)("AT-CEC-81 (INV-89 (6)) should read a file as a drop does on Reload when it holds %s, and write back its own bytes", async (_name, before, opened, after, answer) => {
    if (opened) dialog.askOpen.mockResolvedValueOnce({ ...opened });
    await open(before as Uint8Array<ArrayBuffer>, { name: "a.txt" });
    dialog.askOpen.mockClear();
    if (answer) dialog.askOpen.mockResolvedValueOnce({ ...answer });
    const reader = codeEdit.readCodeFile.startReload();
    await readAgain(reader, file(after as Uint8Array<ArrayBuffer>, "a.txt"));
    takeReloaded(codeEdit, reader);
    const { encoding, lineEndingMode, text } = codeEdit.currentCodeDocument.document as CodeDocument;
    expect([dialog.askOpen.mock.calls.length, encoding, lineEndingMode]).toEqual([answer ? 1 : 0, answer?.encoding ?? "utf-8", answer?.lineEndingMode ?? "\n"]);
    expect(bytesOf((codeEdit.currentCodeDocument.document as CodeDocument).toBytes(text, encoding).bytes)).toEqual(bytesOf(after));
  });

  it.each([
    ["CRLF in place of LF", utf8("a\n"), null, utf8("a\r\n"), "\r\n"],
    ["one ending in place of kept mixed ones", read.mixed, { encoding: "utf-8", lineEndingMode: "keep" }, utf8("a\nb\n"), "\n"],
    ["no line break any more", utf8("a\r\n"), null, utf8("a"), "\r\n"],
    ["mixed endings still, for which the user chose CRLF", read.mixed, { encoding: "utf-8", lineEndingMode: "\r\n" }, utf8("c\r\nd\n"), "\r\n"],
    ["bytes that the encoding cannot read, which did not change", read.broken, { encoding: "shift_jis", lineEndingMode: "\n" }, read.broken, "\n"],
    ["more kanji that EUC-JP can read as katakana, as it could before", Uint8Array.from([0x8e, 0xb1, 0x0a]), { encoding: "shift_jis", lineEndingMode: "\n" }, Uint8Array.from([0x8e, 0xb1, 0x8e, 0xb2, 0x0a]), "\n"],
    ["ASCII only in place of Shift_JIS", read.sjis, { encoding: "shift_jis", lineEndingMode: "\n" }, utf8("abc\n"), "\n"],
    ["UTF-16 without a BOM, which did not change", read.bare16, { encoding: "utf-16le", lineEndingMode: "\n" }, read.bare16, "\n"],
    ["an encoding that the user chose against the guess", read.euc, { encoding: "shift_jis", lineEndingMode: "\n" }, read.euc, "\n"],
  ] as const)("AT-CEC-82 (INV-89 (6)) should not ask on Reload, and name the line endings that a save writes, for %s", async (_name, before, opened, after, mode) => {
    if (opened) dialog.askOpen.mockResolvedValueOnce({ ...opened });
    await open(before as Uint8Array<ArrayBuffer>, { name: "a.txt" });
    dialog.askOpen.mockClear();
    const reader = codeEdit.readCodeFile.startReload();
    await readAgain(reader, file(after as Uint8Array<ArrayBuffer>, "a.txt"));
    takeReloaded(codeEdit, reader);
    const { encoding, lineEndingMode } = codeEdit.currentCodeDocument.document as CodeDocument;
    expect([dialog.askOpen.mock.calls.length, encoding, lineEndingMode]).toEqual([0, opened?.encoding ?? "utf-8", mode]);
  });

  it("AT-CEC-86 (INV-89 (6)) should ask on Reload about half-width katakana in EUC-JP also when the Shift_JIS file held only ASCII before", async () => {
    dialog.askOpen.mockResolvedValue({ encoding: "shift_jis", lineEndingMode: "\n" });
    await open(read.sjis, { name: "a.txt" });
    for (const bytes of [utf8("abc\n"), Uint8Array.from([0x8e, 0xb1, 0x8e, 0xb2, 0x0a])] as Uint8Array<ArrayBuffer>[]) {
      const reader = codeEdit.readCodeFile.startReload();
      await readAgain(reader, file(bytes, "a.txt"));
      takeReloaded(codeEdit, reader);
    }
    expect(dialog.askOpen).toHaveBeenCalledTimes(2);
  });

  it("AT-CEC-87 (INV-89 (6)) should have the user choose the line endings of a mixed file again when the file held one kind before, also when mixed ones were kept earlier", () => {
    const before = { encoding: "utf-8", lineEndingMode: "keep", diskBytes: utf8("a\nb\n") } as const;
    expect(readCodeAsBefore(read.mixed, before)).toBeNull();
    expect(readCodeAsBefore(read.mixed, { ...before, diskBytes: utf8("a\nb\r\n") })).toMatchObject({ lineEndingMode: "keep" });
  });

  it("AT-CEC-85 (INV-89 (6), INV-89 (11)) should ask on Reload when the file holds a byte that the encoding only passes on as a control character, and mark the document as one that a save can harm", async () => {
    dialog.askOpen.mockResolvedValue({ encoding: "euc-jp", lineEndingMode: "\n" });
    await open(read.euc, { name: "a.txt" });
    const reader = codeEdit.readCodeFile.startReload();
    await readAgain(reader, file(Uint8Array.from([0xa4, 0xa2, 0x80, 0x0a]), "a.txt")); // Why: Node passes 0x80 on in EUC-JP.
    takeReloaded(codeEdit, reader);
    expect([dialog.askOpen.mock.calls.length, codeEdit.currentCodeDocument.currentText(), (codeEdit.currentCodeDocument.document as CodeDocument).isLossy]).toEqual([2, `${A}\u0080\n`, true]);
  });

  it("AT-CEC-84 (INV-89 (6), INV-21 (14-i)) should ask nothing on Reload about a file in another encoding when another document came while it was read", async () => {
    await open(utf8("a\n") as Uint8Array<ArrayBuffer>, { name: "a.txt" });
    const reader = codeEdit.readCodeFile.startReload();
    const reading = readAgain(reader, file(read.sjis, "a.txt"));
    leaveCode(codeEdit);
    expect([await reading, reader.isCurrent(), reader.next(), dialog.askOpen.mock.calls.length]).toEqual(["", false, null, 0]);
  });

  it("AT-CEC-09 should change nothing for a Reload that went stale (another document opened meanwhile)", async () => {
    await open(utf8("first\n"));
    const reader = codeEdit.readCodeFile.startReload();
    await readAgain(reader, file(utf8("reloaded\n")));
    await open(utf8("second\n"), { name: "b.py" });
    takeReloaded(codeEdit, reader);
    expect([codeEdit.currentCodeDocument.currentText(), codeEdit.currentCodeDocument.fileName()]).toEqual(["second\n", "b.py"]);
  });
});

describe("The parts of the code document: Save (INV-90)", () => {
  it("AT-CEC-10 should start the permission request synchronously on Save in place (INV-33), then check the time and write the bytes", async () => {
    const { handle } = await open(utf8("a\r\nb\r\n"));
    codeEdit.currentCodeDocument.updateText("a\nc\n");
    const saving = codeEdit.saveCodeDocument.save();
    expect(access.calls).toEqual(["startPermissionRequest"]);
    expect(oneSave.isSaving()).toBe(true);
    await saving;
    expect(access.calls).toEqual(["startPermissionRequest", "getFile", "writeFile:a.py"]);
    expect(access.writes[0].handle).toBe(handle);
    expect(bytesOf(access.writes[0].text)).toEqual(bytesOf(utf8("a\r\nc\r\n")));
    expect(host.toast).toHaveBeenCalledWith(m.edit.saved("a.py"));
    expect([codeEdit.editCodeText.isUnsaved(), oneSave.isSaving(), (codeEdit.currentCodeDocument.document as CodeDocument).lastModified]).toEqual([false, false, 2000]);
    const [saved] = host.codeFileSaved.mock.calls[0];
    expect([saved.name, saved.size, saved.lastModified, codeEdit.currentCodeDocument.fileHandle]).toEqual(["a.py", 6, 2000, handle]);
    expect(host.reopenAsMarkdown).not.toHaveBeenCalled();
  });

  it("AT-CEC-11 should ask first when the file's content changed on disk (INV-39, INV-111), and write nothing on Cancel", async () => {
    const { handle } = await open(utf8("a\n"));
    handle.state.content = [utf8("other\n")];
    handle.state.lastModified = 5555;
    host.confirmOverwrite.mockResolvedValue(false);
    await codeEdit.saveCodeDocument.save();
    expect(host.confirmOverwrite).toHaveBeenCalledWith({ reason: "changed", baselineTime: 1000, diskTime: 5555 });
    expect(access.writes).toEqual([]);
    expect(host.toast).not.toHaveBeenCalled();
  });

  it("AT-CEC-12 should ask on the next Save only when the content changed, with the time unknown, after a write whose time could not be read", async () => {
    const write = vi.spyOn(access, "writeFile").mockResolvedValue({ lastModified: null });
    const { handle } = await open(utf8("a\n"));
    await codeEdit.saveCodeDocument.save();
    expect((codeEdit.currentCodeDocument.document as CodeDocument).lastModified).toBeNull();
    await codeEdit.saveCodeDocument.save();
    expect(host.confirmOverwrite).not.toHaveBeenCalled();
    handle.state.content = [utf8("other\n")];
    handle.state.lastModified = 6000;
    await codeEdit.saveCodeDocument.save();
    expect(host.confirmOverwrite.mock.calls).toEqual([[{ reason: "changed", baselineTime: null, diskTime: 6000 }]]);
    expect(write).toHaveBeenCalledTimes(3);
  });

  it.each([
    ["the permission denied", () => ({ permission: Promise.resolve("denied") }), m.edit.saveDenied],
    ["the file gone", () => ({ writeError: domError("NotFoundError") }), m.edit.saveNotFound],
    ["the press too old", () => ({ get permission() { return Promise.reject(domError("SecurityError")); } }), m.edit.saveActivationLost],
    ["another error", () => ({ writeError: new Error("disk full") }), m.edit.saveFailed],
  ])("AT-CEC-13 should show its toast and stay unsaved when Save fails with %s", async (_name, opts, message) => {
    access = fakeFileAccess(opts());
    codeEdit = codeInTurn(createCodeEdit(access, dialog as unknown as CodeFileDialog, host as unknown as Parameters<typeof createCodeEdit>[2], oneSave), turn);
    await open(utf8("a\n"));
    codeEdit.currentCodeDocument.updateText("b\n");
    await codeEdit.saveCodeDocument.save();
    expect(host.toast.mock.calls).toEqual([[message]]);
    expect([codeEdit.editCodeText.isUnsaved(), oneSave.isSaving()]).toEqual([true, false]);
    expect(host.codeFileSaved).not.toHaveBeenCalled();
  });

  it("AT-CEC-14 should start the save dialog synchronously on Save as with the file's name and its extension as the type (NE-8)", async () => {
    const picked = fakeFileHandle({ name: "renamed.py", calls: access.calls });
    access = fakeFileAccess({ picker: Promise.resolve(picked), calls: access.calls });
    codeEdit = codeInTurn(createCodeEdit(access, dialog as unknown as CodeFileDialog, host as unknown as Parameters<typeof createCodeEdit>[2], oneSave), turn);
    const startSavePicker = vi.spyOn(access, "startSavePicker");
    await open(utf8("a\n"));
    const saving = codeEdit.saveCodeDocument.saveAs();
    expect(access.calls).toEqual(["startSavePicker:a.py"]);
    expect(startSavePicker.mock.calls[0][2]).toEqual(["a.py"]); // Spec: INV-109 (4).
    expect(access.pickerTypes).toEqual([[{ description: "PY file", accept: { "text/plain": [".py"] } }]]);
    await saving;
    expect(access.calls).toEqual(["startSavePicker:a.py", "writeFile:renamed.py"]);
    expect(host.toast).toHaveBeenCalledWith(m.edit.saved("renamed.py"));
    expect(codeEdit.currentCodeDocument.fileName()).toBe("renamed.py");
    expect(codeEdit.currentCodeDocument.fileHandle).toBe(picked);
    expect(host.codeLanguageChanged).not.toHaveBeenCalled(); // Why: From .py to .py the language stays the same.
    // Why: The chosen handle must take the place of the old one, or the next Save would write the old file.
    await codeEdit.saveCodeDocument.save();
    expect(access.writes.map((w) => w.handle)).toEqual([picked, picked]);
  });

  it("AT-CEC-15 should offer all files only on Save as of a name without an extension, and write nothing and offer the download on a canceled dialog (INV-108)", async () => {
    access = fakeFileAccess({ get picker() { return Promise.reject(domError("AbortError")); } });
    codeEdit = codeInTurn(createCodeEdit(access, dialog as unknown as CodeFileDialog, host as unknown as Parameters<typeof createCodeEdit>[2], oneSave), turn);
    await open(utf8("all:\n"), { name: "Makefile" });
    await codeEdit.saveCodeDocument.saveAs();
    expect(access.pickerTypes).toEqual([[]]);
    expect(access.writes).toEqual([]);
    expect(host.toast).not.toHaveBeenCalled();
    expect(host.offerDownload).toHaveBeenCalledTimes(1);
    expect(host.offerDownload.mock.calls[0][0].fileName).toBe("Makefile");
  });

  it("AT-CEC-16 should open the save dialog on Save without a file handle", async () => {
    await open(utf8("a\n"), { handle: null });
    await codeEdit.saveCodeDocument.save();
    expect(access.calls[0]).toBe("startSavePicker:a.py");
    expect(access.writes).toHaveLength(1);
  });

  it("AT-CEC-17 should download the bytes at once as application/octet-stream with no write API, and stay unsaved", async () => {
    access = fakeFileAccess({ canWrite: false });
    codeEdit = codeInTurn(createCodeEdit(access, dialog as unknown as CodeFileDialog, host as unknown as Parameters<typeof createCodeEdit>[2], oneSave), turn);
    await open(utf8("a\r\n"));
    codeEdit.currentCodeDocument.updateText("b\n");
    const saving = codeEdit.saveCodeDocument.saveAs();
    expect(access.calls).toEqual(["startDownload:a.py"]);
    await saving;
    expect(bytesOf(access.downloads[0].text)).toEqual(bytesOf(utf8("b\r\n")));
    expect(access.downloadTypes).toEqual(["application/octet-stream"]);
    expect(host.toast).toHaveBeenCalledWith(m.edit.downloadStarted("a.py"));
    expect(codeEdit.editCodeText.isUnsaved()).toBe(true);
  });

  it("AT-CEC-18 should ask once (original) on Save of a non-UTF-8 file, write in it and then remember, and ask each time on Save as", async () => {
    dialog.askOpen.mockResolvedValue({ encoding: "shift_jis", lineEndingMode: "\r\n" });
    await open(sjis(`${A}\r\n`) as Uint8Array<ArrayBuffer>, { name: "a.txt" });
    dialog.askSaveEncoding.mockResolvedValue("original");
    await codeEdit.saveCodeDocument.save();
    expect(dialog.askSaveEncoding.mock.calls).toEqual([["shift_jis"]]);
    expect(bytesOf(access.writes[0].text)).toEqual([0x82, 0xa0, 0x0d, 0x0a]);
    expect((codeEdit.currentCodeDocument.document as CodeDocument).saveEncoding).toBe("original");
    await codeEdit.saveCodeDocument.save();
    expect(dialog.askSaveEncoding).toHaveBeenCalledTimes(1);
    expect(access.writes).toHaveLength(2);
    dialog.askSaveEncoding.mockResolvedValue(null);
    await codeEdit.saveCodeDocument.saveAs();
    await codeEdit.saveCodeDocument.saveAs();
    expect(dialog.askSaveEncoding).toHaveBeenCalledTimes(3);
    expect((codeEdit.currentCodeDocument.document as CodeDocument).saveEncoding).toBe("original");
  });

  it.each<[string, FakeFileAccessOptions, Uint8Array]>([
    ["the permission is denied", { permission: Promise.resolve("denied") }, sjis(`${A}\n`)],
    ["the write fails", { writeError: domError("NoModificationAllowedError") }, sjis(`${A}\n`)],
    ["the user cancels the write over a changed file", {}, utf8("from another app\n")],
  ])("AT-CEC-91 (INV-90 (2)) should not remember the answer to the encoding question when %s, and ask again at the next Save", async (_name, opts, onDisk) => {
    access = fakeFileAccess(opts); // Why: The fake reads its options at each call, so the test mends it by taking them away.
    codeEdit = codeInTurn(createCodeEdit(access, dialog as unknown as CodeFileDialog, host, oneSave), turn);
    dialog.askOpen.mockResolvedValue({ encoding: "shift_jis", lineEndingMode: "\n" });
    const { handle } = await open(sjis(`${A}\n`) as Uint8Array<ArrayBuffer>, { name: "a.txt" });
    Object.assign(handle.state, { content: [onDisk], lastModified: 3000 });
    host.confirmOverwrite.mockResolvedValueOnce(false);
    dialog.askSaveEncoding.mockResolvedValue("original");
    await codeEdit.saveCodeDocument.save();
    expect([access.writes.length, (codeEdit.currentCodeDocument.document as CodeDocument).saveEncoding]).toEqual([0, null]);
    delete opts.permission;
    delete opts.writeError;
    await codeEdit.saveCodeDocument.save();
    expect([dialog.askSaveEncoding.mock.calls.length, access.writes.length, (codeEdit.currentCodeDocument.document as CodeDocument).saveEncoding]).toEqual([2, 1, "original"]);
  });

  it.each<[string, string, () => Promise<FileSystemFileHandle>, "sjis" | "utf8"]>([
    ["a picked name of another kind", "b.txt", async () => fakeFileHandle({ name: "b.txt" }), "sjis"],
    ["the offer after a canceled dialog", "a.md", () => Promise.reject(domError("AbortError")), "sjis"],
    ["a picked .md name", "b.md", async () => fakeFileHandle({ name: "b.md" }), "utf8"],
  ])("AT-CEC-92 (INV-90 (6), INV-108) should encode the Save as of a document whose own name ends in .md by the picked name only: %s", async (_name, written, pick, expected) => {
    access = fakeFileAccess({ picker: pick() }); // Why: A document stays in the code view with a .md name when its opening as Markdown was refused (INV-90 (8-c)).
    codeEdit = codeInTurn(createCodeEdit(access, dialog as unknown as CodeFileDialog, host, oneSave), turn);
    dialog.askOpen.mockResolvedValue({ encoding: "shift_jis", lineEndingMode: "\n" });
    await open(sjis(`${A}\n`) as Uint8Array<ArrayBuffer>, { name: "a.md" });
    dialog.askSaveEncoding.mockResolvedValue("original");
    await codeEdit.saveCodeDocument.saveAs();
    host.offerDownload.mock.calls[0]?.[0].start();
    const outputs = [...access.writes.map(({ handle, text }) => [handle.name, bytesOf(text)]), ...access.downloads.map(({ name, text }) => [name, bytesOf(text)])];
    expect(outputs).toEqual([[written, bytesOf({ sjis: sjis(`${A}\n`), utf8: utf8(`${A}\n`) }[expected])]]);
    expect(host.toast.mock.calls.flat().includes(m.codeEdit.savedMarkdownUtf8)).toBe(expected === "utf8");
  });

  it("AT-CEC-19 should write UTF-8 bytes (no BOM) when UTF-8 is chosen, and keep the document UTF-8 from then on (no more questions)", async () => {
    dialog.askOpen.mockResolvedValue({ encoding: "shift_jis", lineEndingMode: "\r\n" });
    await open(sjis(`${A}\r\n`) as Uint8Array<ArrayBuffer>, { name: "a.txt" });
    dialog.askSaveEncoding.mockResolvedValue("utf-8");
    await codeEdit.saveCodeDocument.save();
    expect(bytesOf(access.writes[0].text)).toEqual([0xe3, 0x81, 0x82, 0x0d, 0x0a]);
    expect(codeEdit.currentCodeDocument.document).toMatchObject({ encoding: "utf-8", hasBom: false, lastModified: 2000, lineEndingMode: "\r\n" });
    await codeEdit.saveCodeDocument.saveAs();
    expect(dialog.askSaveEncoding).toHaveBeenCalledTimes(1);
  });

  it("AT-CEC-20 should start and remember nothing when the encoding question is canceled", async () => {
    dialog.askOpen.mockResolvedValue({ encoding: "euc-jp", lineEndingMode: "\n" });
    await open(Uint8Array.from([0xa4, 0xa2, 0x0a]), { name: "a.txt" });
    dialog.askSaveEncoding.mockResolvedValue(null);
    await codeEdit.saveCodeDocument.save();
    expect(access.calls).toEqual([]);
    expect([oneSave.isSaving(), (codeEdit.currentCodeDocument.document as CodeDocument).saveEncoding]).toEqual([false, null]);
  });

  it("AT-CEC-83 (INV-90 (6)(8), INV-18) should write a name that ends in .markdown in UTF-8 too, tell it, and open the file as Markdown", async () => {
    dialog.askOpen.mockResolvedValue({ encoding: "shift_jis", lineEndingMode: "\n" });
    access = fakeFileAccess({ picker: Promise.resolve(fakeFileHandle({ name: "x.MARKDOWN" })) });
    codeEdit = codeInTurn(createCodeEdit(access, dialog as unknown as CodeFileDialog, host, oneSave), turn);
    await open(sjis(`${A}\n`) as Uint8Array<ArrayBuffer>, { name: "a.txt" });
    dialog.askSaveEncoding.mockResolvedValue("original");
    await codeEdit.saveCodeDocument.saveAs();
    expect(bytesOf(access.writes[0].text)).toEqual(bytesOf(utf8(`${A}\n`)));
    expect(host.toast).toHaveBeenCalledWith(m.codeEdit.savedMarkdownUtf8);
    expect(host.reopenAsMarkdown).toHaveBeenCalledTimes(1);
  });

  it("AT-CEC-21 (INV-90 (3)) should ask, before the permission, whether to save in UTF-8 characters the encoding cannot write (the encoding and the lines), and on Cancel write nothing and ask again next time (NE-31)", async () => {
    dialog.askOpen.mockResolvedValue({ encoding: "shift_jis", lineEndingMode: "\n" });
    await open(sjis(`${A}\n`) as Uint8Array<ArrayBuffer>, { name: "a.txt" });
    codeEdit.currentCodeDocument.updateText(`a\n${EMOJI}\nb\nc${EMOJI}\n`);
    dialog.askSaveEncoding.mockResolvedValue("original");
    await codeEdit.saveCodeDocument.save();
    expect(dialog.askSaveUtf8.mock.calls).toEqual([["shift_jis", "2, 4"]]);
    expect(window.alert).not.toHaveBeenCalled();
    expect(access.calls).toEqual([]);
    expect([(codeEdit.currentCodeDocument.document as CodeDocument).saveEncoding, (codeEdit.currentCodeDocument.document as CodeDocument).encoding]).toEqual([null, "shift_jis"]);
    codeEdit.currentCodeDocument.updateText(Array.from({ length: 12 }, () => EMOJI).join("\n"));
    await codeEdit.saveCodeDocument.save();
    expect(dialog.askSaveUtf8).toHaveBeenLastCalledWith("shift_jis", "1, 2, 3, 4, 5, 6, 7, 8, 9, 10, ...");
    expect(dialog.askSaveEncoding).toHaveBeenCalledTimes(2);
    expect(access.writes).toHaveLength(0);
  });

  it("AT-CEC-47 (INV-90 (3)) should go on with the same Save in UTF-8 on [Save in UTF-8] (the permission starts after the answer), with no .md toast, and keep the document UTF-8 after (NE-31)", async () => {
    dialog.askOpen.mockResolvedValue({ encoding: "shift_jis", lineEndingMode: "\n" });
    await open(sjis(`${A}\n`) as Uint8Array<ArrayBuffer>, { name: "a.txt" });
    codeEdit.currentCodeDocument.updateText(`${A}${EMOJI}\n`);
    dialog.askSaveEncoding.mockResolvedValue("original");
    dialog.askSaveUtf8.mockImplementation(async () => {
      access.calls.push("askSaveUtf8");
      return true;
    });
    await codeEdit.saveCodeDocument.save();
    expect(access.calls).toEqual(["askSaveUtf8", "startPermissionRequest", "getFile", "writeFile:a.txt"]);
    expect(bytesOf(access.writes[0].text)).toEqual(bytesOf(utf8(`${A}${EMOJI}\n`)));
    expect(host.toast.mock.calls).toEqual([[m.edit.saved("a.txt")]]);
    expect([(codeEdit.currentCodeDocument.document as CodeDocument).encoding, codeEdit.editCodeText.isUnsaved()]).toEqual(["utf-8", false]);
    await codeEdit.saveCodeDocument.save();
    expect([dialog.askSaveEncoding.mock.calls.length, dialog.askSaveUtf8.mock.calls.length, access.writes.length]).toEqual([1, 1, 2]);
  });

  it("AT-CEC-48 (INV-90 (3)) should download in UTF-8 and remember UTF-8 on [Save in UTF-8] with no write API, and not ask about a lone surrogate in a UTF encoding, which UTF-8 cannot write either, but alert (NE-31)", async () => {
    access = fakeFileAccess({ canWrite: false });
    codeEdit = codeInTurn(createCodeEdit(access, dialog as unknown as CodeFileDialog, host as unknown as Parameters<typeof createCodeEdit>[2], oneSave), turn);
    dialog.askOpen.mockResolvedValue({ encoding: "shift_jis", lineEndingMode: "\n" });
    await open(sjis(`${A}\n`) as Uint8Array<ArrayBuffer>, { name: "a.txt" });
    codeEdit.currentCodeDocument.updateText(`${EMOJI}\n`);
    dialog.askSaveEncoding.mockResolvedValue("original");
    dialog.askSaveUtf8.mockResolvedValue(true);
    await codeEdit.saveCodeDocument.save();
    expect(bytesOf(access.downloads[0].text)).toEqual(bytesOf(utf8(`${EMOJI}\n`)));
    expect([(codeEdit.currentCodeDocument.document as CodeDocument).saveEncoding, (codeEdit.currentCodeDocument.document as CodeDocument).encoding]).toEqual(["utf-8", "shift_jis"]);
    await codeEdit.saveCodeDocument.save();
    expect([dialog.askSaveEncoding.mock.calls.length, dialog.askSaveUtf8.mock.calls.length, access.downloads.length]).toEqual([1, 1, 2]);
    await open(utf8("a\n"), { name: "b.txt" });
    codeEdit.currentCodeDocument.updateText("a\n\ud800\n");
    await codeEdit.saveCodeDocument.save();
    expect(dialog.askSaveUtf8).toHaveBeenCalledTimes(1);
    expect(window.alert).toHaveBeenCalledWith(
      "Not saved: UTF-8 can't write lines 2. Change them.",
    );
    expect(access.downloads).toHaveLength(2);
  });

  it("AT-CEC-22 should ignore a second press while saving, as in the Markdown view (INV-54, INV-58 / 11-e) (L16)", async () => {
    const permission = deferred<string>();
    access = fakeFileAccess({ permission: permission.promise });
    codeEdit = codeInTurn(createCodeEdit(access, dialog as unknown as CodeFileDialog, host as unknown as Parameters<typeof createCodeEdit>[2], oneSave), turn);
    await open(utf8("a\n"));
    const first = codeEdit.saveCodeDocument.save();
    await codeEdit.saveCodeDocument.saveAs();
    expect(host.toast).not.toHaveBeenCalled();
    permission.resolve("granted");
    await first;
    expect(access.calls.filter((c) => c.startsWith("startPermission") || c.startsWith("startSavePicker"))).toEqual(["startPermissionRequest"]);
    expect(access.writes).toHaveLength(1);
  });

  it.each<[string, { options?: Parameters<typeof fakeFileAccess>[0]; isEncodingAsked?: boolean; text?: string; agrees?: boolean; saves?: "save" | "saveAs" }, string[]]>([
    ["written", {}, ["saveRequested", "editsCommitted", "fileWritten"]],
    ["written by Save as", { saves: "saveAs" }, ["saveAsRequested", "editsCommitted", "fileWritten"]],
    ["downloaded", { options: { canWrite: false } }, ["saveRequested", "editsCommitted", "downloadStarted"]],
    ["denied", { options: { permission: Promise.resolve("denied") } }, ["saveRequested", "editsCommitted", "writeFailed"]],
    ["a failed write", { options: { writeError: domError("NotFoundError") } }, ["saveRequested", "editsCommitted", "writeFailed"]],
    ["the question about a changed file answered Cancel", { agrees: false }, ["saveRequested", "editsCommitted", "saveCanceled"]],
    ["the encoding question answered Cancel", { isEncodingAsked: true }, ["saveRequested", "saveCanceled"]],
    ["a character that UTF-8 cannot write", { text: "\ud800\n" }, ["saveRequested", "saveCanceled"]],
  ])("AT-CEC-70 (11-e) should take the save of the code document through the states of the one save: %s", async (_name, { options, isEncodingAsked = false, text = "b\n", agrees = true, saves = "save" }, events) => {
    access = fakeFileAccess(options);
    codeEdit = codeInTurn(createCodeEdit(access, dialog as unknown as CodeFileDialog, host as unknown as Parameters<typeof createCodeEdit>[2], oneSave), turn);
    const name = "a.txt";
    const onDisk = agrees ? utf8("a\n") : utf8("changed\n");
    dialog.askOpen.mockResolvedValue({ encoding: "shift_jis", lineEndingMode: "\n" });
    await open(isEncodingAsked ? sjis(`${A}\n`) as Uint8Array<ArrayBuffer> : utf8("a\n"), { name, handle: fakeFileHandle({ name, calls: access.calls, content: [onDisk] }) });
    host.confirmOverwrite.mockResolvedValue(agrees);
    codeEdit.currentCodeDocument.updateText(text);
    const dispatch = vi.spyOn(oneSave, "dispatch");
    await codeEdit.saveCodeDocument[saves]();
    expect(dispatch.mock.calls.map(([event]) => event)).toEqual(events);
    expect(dispatch.mock.results.map((r) => r.value)).toEqual(events.map(() => true));
    expect([oneSave.currentSaveOperationState, oneSave.isSaving()]).toEqual(["idle", false]);
  });

  it("AT-CEC-72 (11-e) should write nothing, tell and log saveFailed as for the Markdown document (AT-DLC-29), and let the next save work when a step throws while the save of the code document is prepared", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { doc } = await open(utf8("a\n"));
    codeEdit.currentCodeDocument.updateText("b\n");
    vi.spyOn(Object.getPrototypeOf(doc) as CodeDocument, "toBytes").mockImplementationOnce(() => {
      throw new RangeError("the text of the document");
    });
    await codeEdit.saveCodeDocument.save();
    expect(error.mock.calls).toEqual([[expect.stringMatching(/^Saving code document \d+ failed:$/), "RangeError"]]);
    expect(host.toast.mock.calls).toEqual([[CONFIG.messages.edit.saveFailed]]);
    expect([access.calls, access.writes, oneSave.isSaving()]).toEqual([[], [], false]);
    await codeEdit.saveCodeDocument.save();
    expect([access.writes.length, codeEdit.editCodeText.isUnsaved()]).toEqual([1, false]);
  });

  it.each<[string, (doc: CodeDocument) => void, boolean, number]>([
    ["the new base", (doc) => vi.spyOn(Object.getPrototypeOf(doc) as CodeDocument, "withSaved").mockImplementation(() => { throw new RangeError("the text of the document"); }), true, 0],
    ["the host's file info", () => host.codeFileSaved.mockImplementation(() => { throw new RangeError("the text of the document"); }), false, 1],
    ["the file for the host", () => vi.stubGlobal("File", class { constructor() { throw new RangeError("the text of the document"); } }), false, 0],
  ])("AT-CEC-73 (INV-24, 11-e) should tell Saved, not saveFailed, dispatch fileWritten and log the error when a step after the write throws (%s)", async (_name, breakStep, isDirty, told) => {
    codeEdit = codeInTurn(createCodeEdit(access, dialog as unknown as CodeFileDialog, host as unknown as Parameters<typeof createCodeEdit>[2], oneSave), turn);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { doc } = await open(utf8("a\n"));
    codeEdit.currentCodeDocument.updateText("b\n");
    breakStep(doc);
    const dispatch = vi.spyOn(oneSave, "dispatch");
    await codeEdit.saveCodeDocument.save();
    expect(access.writes).toHaveLength(1);
    expect(host.toast.mock.calls).toEqual([[CONFIG.messages.edit.saved("a.py")]]);
    expect(dispatch.mock.calls.map(([event]) => event)).toEqual(["saveRequested", "editsCommitted", "fileWritten"]);
    expect(error.mock.calls).toEqual([[expect.stringMatching(/^A step after the save of code document \d+ failed:$/), "RangeError"]]);
    expect([codeEdit.editCodeText.isUnsaved(), host.codeFileSaved.mock.calls.length, oneSave.isSaving()]).toEqual([isDirty, told, false]);
  });

  it("AT-CEC-76 (INV-111, INV-112) should take what GRSMD wrote as the file's state after a write whose new base throws: no question at the next save nor at the return to the tab, but one when another app wrote", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { doc, handle } = await open(utf8("a\n"));
    vi.spyOn(Object.getPrototypeOf(doc) as CodeDocument, "withSaved").mockImplementation(() => {
      throw new RangeError("the text of the document");
    });
    codeEdit.currentCodeDocument.updateText("b\n");
    await codeEdit.saveCodeDocument.save();
    expect([codeEdit.currentCodeDocument.fileHandle, bytesOf(codeEdit.currentCodeDocument.diskBase().baselineBytes)]).toEqual([handle, bytesOf(utf8("b\n"))]);
    codeEdit.currentCodeDocument.updateText("c\n");
    await codeEdit.saveCodeDocument.save();
    expect([access.writes.length, host.confirmOverwrite.mock.calls.length]).toEqual([2, 0]);
    (handle as FakeFileHandle).state.content = [utf8("other\n")];
    await codeEdit.saveCodeDocument.save();
    expect(host.confirmOverwrite).toHaveBeenCalledTimes(1);
  });

  it.each<[string, (handle: FakeFileHandle) => unknown, string, number]>([
    ["the file is opened again with what another app wrote", (handle) => open(utf8("other\n"), { handle }), "other\n", 1],
    ["the document is closed and the file is as it was", () => leaveCode(codeEdit), "a\n", 0],
    ["another file is opened and the file is as it was", () => open(utf8("c\n"), { name: "c.py" }), "a\n", 0],
  ])("AT-CEC-78 (INV-111, INV-137 (4)) should compare the file with what the saved document knew at the press, also when, while the permission is asked, %s", async (_name, replace, onDisk, questions) => {
    const permission = deferred<string>();
    access = fakeFileAccess({ permission: permission.promise });
    codeEdit = codeInTurn(createCodeEdit(access, dialog as unknown as CodeFileDialog, host as unknown as Parameters<typeof createCodeEdit>[2], oneSave), turn);
    host.confirmOverwrite.mockResolvedValue(false);
    const { handle } = await open(utf8("a\n"));
    codeEdit.currentCodeDocument.updateText("mine\n");
    const saving = codeEdit.saveCodeDocument.save();
    handle.state.content = [utf8(onDisk)];
    await replace(handle);
    permission.resolve("granted");
    await saving;
    expect(host.confirmOverwrite).toHaveBeenCalledTimes(questions);
    expect(access.writes.map((write) => write.handle)).toEqual(questions ? [] : [handle]);
  });

  it("AT-CEC-79 (INV-111, INV-137 (4)) should use what a write left without a base only for its own document and its own file: not for the file opened again, nor for the document's file after Save as to another file", async () => {
    const picked = fakeFileHandle({ name: "b.py" });
    access = fakeFileAccess({ picker: Promise.resolve(picked) });
    codeEdit = codeInTurn(createCodeEdit(access, dialog as unknown as CodeFileDialog, host as unknown as Parameters<typeof createCodeEdit>[2], oneSave), turn);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { doc, handle } = await open(utf8("a\n"));
    const breakBase = () => vi.spyOn(Object.getPrototypeOf(doc) as CodeDocument, "withSaved").mockImplementationOnce(() => {
      throw new RangeError("the text of the document");
    });
    const base = () => [codeEdit.currentCodeDocument.fileHandle, bytesOf(codeEdit.currentCodeDocument.diskBase().baselineBytes)];
    codeEdit.currentCodeDocument.updateText("b\n");
    breakBase();
    await codeEdit.saveCodeDocument.saveAs();
    expect(base()).toEqual([handle, bytesOf(utf8("a\n"))]);
    breakBase();
    await codeEdit.saveCodeDocument.save();
    expect([access.writes.map((write) => write.handle), host.confirmOverwrite.mock.calls.length]).toEqual([[picked, handle], 0]);
    expect(base()).toEqual([handle, bytesOf(utf8("b\n"))]);
    await open(utf8("other\n"), { handle });
    expect(base()).toEqual([handle, bytesOf(utf8("other\n"))]);
  });

  it("AT-CEC-88a (INV-137 (4)) should ask nothing at the next save when Save as wrote the document's own file, for which the dialog gives another handle, and the new base then threw", async () => {
    const { doc, handle } = await open(utf8("a\n"));
    const own = { ...handle } as FakeFileHandle;
    vi.spyOn(access, "startSavePicker").mockResolvedValue(pickedFile(own));
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(Object.getPrototypeOf(doc) as CodeDocument, "withSaved").mockImplementationOnce(() => {
      throw new RangeError("the text of the document");
    });
    codeEdit.currentCodeDocument.updateText("b\n");
    await codeEdit.saveCodeDocument.saveAs();
    expect([codeEdit.currentCodeDocument.fileHandle, bytesOf(codeEdit.currentCodeDocument.diskBase().baselineBytes)]).toEqual([handle, bytesOf(utf8("b\n"))]);
    await codeEdit.saveCodeDocument.save();
    expect([access.writes.map((write) => write.handle), host.confirmOverwrite.mock.calls.length]).toEqual([[own, handle], 0]);
  });

  it("AT-CEC-88b (INV-137 (4)) should leave the base of a document alone that is opened while Save as finds out whether it writes the own file of the one before", async () => {
    const { handle } = await open(utf8("a\n"));
    const answer = deferred<boolean>();
    vi.spyOn(access, "startSavePicker").mockResolvedValue(pickedFile({ ...handle } as FakeFileHandle));
    const isSameFile = vi.spyOn(access, "isSameFile").mockReturnValue(answer.promise);
    codeEdit.currentCodeDocument.updateText("b\n");
    const saving = codeEdit.saveCodeDocument.saveAs();
    await vi.waitFor(() => expect(isSameFile).toHaveBeenCalledTimes(1));
    expect(access.writes).toEqual([]); // Why: The question comes before the write, so nothing waits between the write and what follows it.
    const other = await open(utf8("c\n"), { name: "c.py" });
    answer.resolve(true);
    await saving;
    expect([codeEdit.currentCodeDocument.fileHandle, bytesOf(codeEdit.currentCodeDocument.diskBase().baselineBytes)]).toEqual([other.handle, bytesOf(utf8("c\n"))]);
    expect(codeEdit.editCodeText.isUnsaved()).toBe(false);
  });

  it("AT-CEC-88c (INV-137 (4), INV-58) should write the file and end the save when the browser never tells whether it is the own file", async () => {
    const { handle } = await open(utf8("a\n"));
    const picked = { ...handle, isSameEntry: () => new Promise(() => {}) } as unknown as FakeFileHandle;
    vi.spyOn(access, "startSavePicker").mockResolvedValue(pickedFile(picked));
    vi.spyOn(access, "isSameFile").mockImplementation((one, other) => new LocalFileAccess(window).isSameFile(one, other));
    codeEdit.currentCodeDocument.updateText("b\n");
    onTestFinished(() => void vi.useRealTimers());
    vi.useFakeTimers();
    const saving = codeEdit.saveCodeDocument.saveAs();
    await vi.advanceTimersByTimeAsync(2000);
    await saving;
    expect([access.writes.map((write) => write.handle), oneSave.isSaving(), codeEdit.editCodeText.isUnsaved()]).toEqual([[picked], false, false]);
  });

  it("AT-CEC-80 (11-e) should log an error after the write with the number of the document that was saved, also when another one is open by then", async () => {
    const permission = deferred<string>();
    access = fakeFileAccess({ permission: permission.promise });
    codeEdit = codeInTurn(createCodeEdit(access, dialog as unknown as CodeFileDialog, host as unknown as Parameters<typeof createCodeEdit>[2], oneSave), turn);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await open(utf8("a\n"));
    const saving = codeEdit.saveCodeDocument.save();
    await open(utf8("c\n"), { name: "c.py" });
    host.toast.mockImplementationOnce(() => {
      throw new RangeError("the text of the document");
    });
    permission.resolve("granted");
    await saving;
    expect(error.mock.calls).toEqual([["A step after the save of code document 1 failed:", "RangeError"]]);
  });

  it("AT-CEC-75 (INV-21, INV-137 (4)) should count the text of the opening as unsaved after a write whose new base throws, until the next save, and not in another document", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { doc } = await open(utf8("a\n"));
    const breakBase = () => vi.spyOn(Object.getPrototypeOf(doc) as CodeDocument, "withSaved").mockImplementationOnce(() => {
      throw new RangeError("the text of the document");
    });
    codeEdit.currentCodeDocument.updateText("b\n");
    breakBase();
    await codeEdit.saveCodeDocument.save();
    codeEdit.currentCodeDocument.updateText("a\n");
    expect([access.writes.length, codeEdit.editCodeText.isUnsaved(), codeEdit.editCodeText.isUnsaved(true)]).toEqual([1, true, true]);
    await codeEdit.saveCodeDocument.save();
    expect([access.writes.length, codeEdit.editCodeText.isUnsaved()]).toEqual([2, false]);

    codeEdit.currentCodeDocument.updateText("b\n");
    breakBase();
    await codeEdit.saveCodeDocument.save();
    expect(codeEdit.editCodeText.isUnsaved()).toBe(true);
    await open(utf8("c\n"));
    expect(codeEdit.editCodeText.isUnsaved()).toBe(false);
  });

  it("AT-CEC-74 (INV-24, INV-90) should keep the name and the file of the document, tell the host no other name, and write the next Save into the file whose name is shown, when Save as writes the file and the new base then throws", async () => {
    const picked = fakeFileHandle({ name: "b.py" });
    access = fakeFileAccess({ picker: Promise.resolve(picked) });
    codeEdit = codeInTurn(createCodeEdit(access, dialog as unknown as CodeFileDialog, host as unknown as Parameters<typeof createCodeEdit>[2], oneSave), turn);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { doc, handle } = await open(utf8("a\n"));
    codeEdit.currentCodeDocument.updateText("b\n");
    vi.spyOn(Object.getPrototypeOf(doc) as CodeDocument, "withSaved").mockImplementationOnce(() => {
      throw new RangeError("the text of the document");
    });
    await codeEdit.saveCodeDocument.saveAs();
    expect(host.toast.mock.calls).toEqual([[CONFIG.messages.edit.saved("b.py")]]);
    expect(host.codeFileSaved).not.toHaveBeenCalled();
    expect([codeEdit.currentCodeDocument.fileName(), codeEdit.editCodeText.isUnsaved()]).toEqual(["a.py", true]);
    await codeEdit.saveCodeDocument.save();
    expect(access.writes.map((write) => write.handle)).toEqual([picked, handle]);
    expect(host.codeFileSaved.mock.calls.map(([file]) => file.name)).toEqual(["a.py"]);
  });

  it("AT-CEC-71 (INV-54) should start nothing for a save of the code document while the Markdown document is saved, which shares the one save", async () => {
    codeEdit = codeInTurn(createCodeEdit(access, dialog as unknown as CodeFileDialog, host as unknown as Parameters<typeof createCodeEdit>[2], oneSave), turn);
    await open(utf8("a\n"));
    oneSave.dispatch("saveRequested");
    await codeEdit.saveCodeDocument.save();
    expect([access.calls, access.writes, oneSave.isSaving(), oneSave.currentSaveOperationState]).toEqual([[], [], true, "preparing"]);
  });

  it("AT-CEC-23 should reopen a file saved as .md as a Markdown file with the bytes and the handle, after the save has ended (NE-19)", async () => {
    const picked = fakeFileHandle({ name: "notes.md" });
    access = fakeFileAccess({ picker: Promise.resolve(picked) });
    codeEdit = codeInTurn(createCodeEdit(access, dialog as unknown as CodeFileDialog, host as unknown as Parameters<typeof createCodeEdit>[2], oneSave), turn);
    let savingAtReopen = null;
    host.reopenAsMarkdown.mockImplementation(async () => {
      savingAtReopen = oneSave.isSaving();
    });
    await open(utf8("# T\r\n"), { name: "a.txt" });
    await codeEdit.saveCodeDocument.saveAs();
    const [reopened, handle] = host.reopenAsMarkdown.mock.calls[0];
    expect([reopened.name, reopened.lastModified, handle, savingAtReopen]).toEqual(["notes.md", 2000, picked, false]);
    expect(await reopened.text()).toBe("# T\r\n");
    expect(host.codeFileSaved.mock.calls.map(([file]) => file.name)).toEqual(["notes.md"]); // Why: The code view shows the new name until the file opens again, or for good when it is refused (INV-90 (8-b)).
    expect(host.toast).toHaveBeenCalledWith(m.edit.saved("notes.md"));
  });

  it.each([
    ["stays in the code view", async () => {}, 1],
    ["opened as Markdown", async () => codeEdit.currentCodeDocument.takeDocument(codeEdit.currentCodeDocument.prepareDocument(null, null)), 0],
    ["was saved under another name meanwhile", async () => void (await codeEdit.saveCodeDocument.saveAs()), 1],
    ["was saved under another .md name meanwhile and stays in the code view", async () => void (await codeEdit.saveCodeDocument.saveAs()), 1, ["notes.md", "other.md"]],
  ] as [string, () => Promise<void>, number, string[]?][])("AT-CEC-90 (INV-90 (7), (8)) should let the colors and the tools follow the language of a .md name only after the opening as Markdown ended, and not when the document %s", async (_name, end, told, picked = ["notes.md", "data.json"]) => {
    const names = [...picked];
    access = fakeFileAccess();
    vi.spyOn(access, "startSavePicker").mockImplementation(async () => pickedFile(fakeFileHandle({ name: names.shift() as string })));
    codeEdit = codeInTurn(createCodeEdit(access, dialog as unknown as CodeFileDialog, host as unknown as Parameters<typeof createCodeEdit>[2], oneSave), turn);
    let toldBefore = -1;
    host.reopenAsMarkdown.mockImplementation(async () => {
      toldBefore = host.codeLanguageChanged.mock.calls.length;
      if (names.length === 1) await end();
    });
    await open(utf8("# T\n"), { name: "a.py" });
    await codeEdit.saveCodeDocument.saveAs();
    expect([toldBefore, host.codeLanguageChanged.mock.calls.length]).toEqual([0, told]);
  });

  it("AT-CEC-24 should leave the other document as it is when a save ends after another file was opened", async () => {
    const permission = deferred<string>();
    access = fakeFileAccess({ permission: permission.promise });
    codeEdit = codeInTurn(createCodeEdit(access, dialog as unknown as CodeFileDialog, host as unknown as Parameters<typeof createCodeEdit>[2], oneSave), turn);
    await open(utf8("a\n"));
    codeEdit.currentCodeDocument.updateText("first edit\n");
    const saving = codeEdit.saveCodeDocument.save();
    await open(utf8("other\n"), { name: "b.py" });
    permission.resolve("granted");
    await saving;
    expect([codeEdit.currentCodeDocument.fileName(), codeEdit.currentCodeDocument.currentText(), (codeEdit.currentCodeDocument.document as CodeDocument).lastModified]).toEqual(["b.py", "other\n", 1000]);
    expect(host.codeFileSaved).not.toHaveBeenCalled();
  });

  it("AT-CEC-39 should remember Save's answer to the encoding question when the download starts, with no write API (still unsaved) (L20)", async () => {
    access = fakeFileAccess({ canWrite: false });
    codeEdit = codeInTurn(createCodeEdit(access, dialog as unknown as CodeFileDialog, host as unknown as Parameters<typeof createCodeEdit>[2], oneSave), turn);
    dialog.askOpen.mockResolvedValue({ encoding: "shift_jis", lineEndingMode: "\r\n" });
    await open(sjis(`${A}\r\n`) as Uint8Array<ArrayBuffer>, { name: "a.txt" });
    dialog.askSaveEncoding.mockResolvedValue("original");
    await codeEdit.saveCodeDocument.save();
    await codeEdit.saveCodeDocument.save();
    expect(dialog.askSaveEncoding).toHaveBeenCalledTimes(1);
    expect(access.downloads.map((d) => bytesOf(d.text))).toEqual([[0x82, 0xa0, 0x0d, 0x0a], [0x82, 0xa0, 0x0d, 0x0a]]);
    expect([(codeEdit.currentCodeDocument.document as CodeDocument).saveEncoding, (codeEdit.currentCodeDocument.document as CodeDocument).encoding]).toEqual(["original", "shift_jis"]);
    // Why: UTF-8 chosen is remembered too; the file is not replaced, so the document stays Shift_JIS.
    await open(sjis(`${A}\r\n`) as Uint8Array<ArrayBuffer>, { name: "b.txt" });
    dialog.askSaveEncoding.mockResolvedValue("utf-8");
    await codeEdit.saveCodeDocument.save();
    await codeEdit.saveCodeDocument.save();
    expect(dialog.askSaveEncoding).toHaveBeenCalledTimes(2);
    expect(bytesOf(access.downloads[3].text)).toEqual(bytesOf(utf8(`${A}\r\n`)));
    await codeEdit.saveCodeDocument.saveAs();
    expect(dialog.askSaveEncoding).toHaveBeenCalledTimes(3);
  });

  it("AT-CEC-40 should offer in Save as the name with the extension the file was opened with, after a Save as to another extension (L25, NE-8)", async () => {
    const picked = fakeFileHandle({ name: "notes.py", calls: access.calls });
    access = fakeFileAccess({ picker: Promise.resolve(picked), calls: access.calls });
    codeEdit = codeInTurn(createCodeEdit(access, dialog as unknown as CodeFileDialog, host as unknown as Parameters<typeof createCodeEdit>[2], oneSave), turn);
    const startSavePicker = vi.spyOn(access, "startSavePicker");
    await open(utf8("a\n"), { name: "notes.txt" });
    await codeEdit.saveCodeDocument.saveAs();
    expect(codeEdit.currentCodeDocument.fileName()).toBe("notes.py");
    await codeEdit.saveCodeDocument.saveAs();
    expect(startSavePicker.mock.calls.map(([, , otherNames]) => otherNames)).toEqual([["notes.txt"], ["notes.py"]]); // Why: The save log leaves out the name of the document, which differs from the offered one here (INV-109 (4)).
    expect(access.calls.filter((c) => c.startsWith("startSavePicker"))).toEqual(["startSavePicker:notes.txt", "startSavePicker:notes.txt"]);
    expect(access.pickerTypes[1]).toEqual([{ description: "TXT file", accept: { "text/plain": [".txt"] } }]);
  });

  it("AT-CEC-45 INV-90 (4): should take as the save dialog's file type 1 to 15 letters, digits or +, and none for a name starting with its only dot", async () => {
    const types = (name: string) => pickerTypesOf(name, "code").map((t) => t.accept["text/plain"][0]);
    expect(types("a.c++")).toEqual([".c++"]);
    expect(types("a." + "x".repeat(15))).toEqual(["." + "x".repeat(15)]);
    expect(types("a." + "x".repeat(16))).toEqual([]);
    expect(types(".bashrc")).toEqual([]);
    expect(types("a.tar-gz")).toEqual([]);
  });

  it("AT-CEC-25 should do nothing on Save without a document", async () => {
    await codeEdit.saveCodeDocument.save();
    await codeEdit.saveCodeDocument.saveAs();
    expect(access.calls).toEqual([]);
    expect(host.toast).not.toHaveBeenCalled();
  });
});

describe("The parts of the code document: edit mode (INV-85, INV-88) and the JSON fold (INV-92)", () => {
  let preview: HTMLDivElement;
  let clock: number;

  function withEditor(highlight: (text: string, language: string | null) => string | null = () => null, coloring: Pick<NonNullable<Parameters<typeof createCodeEdit>[4]>, "isColoringOff" | "isColoringGivenUp"> = {}) {
    preview = document.createElement("div");
    document.body.append(preview);
    clock = 0;
    Object.assign(host, {
      codeEditModeChanged: vi.fn(),
      showCodeText: vi.fn(),
      codeTextChanged: vi.fn(),
      codeTextSettled: vi.fn(),
    });
    const createEditor = vi.fn((editorHost) => new CodeEditor(preview, editorHost));
    codeEdit = codeInTurn(createCodeEdit(access, dialog as unknown as CodeFileDialog, host as unknown as Parameters<typeof createCodeEdit>[2], oneSave, { createEditor, highlight, now: () => clock, ...coloring }), turn);
    return createEditor;
  }

  const textarea = () => preview.querySelector("textarea.code-edit-input") as HTMLTextAreaElement;
  function type(value: string) {
    textarea().value = value;
    textarea().setSelectionRange(value.length, value.length);
    textarea().dispatchEvent(new Event("input", { bubbles: true }));
  }

  afterEach(() => {
    leaveCode(codeEdit);
    preview?.remove();
    preview = null as unknown as HTMLDivElement;
  });

  it("AT-NF6-07 (INV-148) should deliver a layout change without settling the text or spending the notice on a failure", async () => {
    withEditor();
    await open(utf8("true\n".repeat(12000)), { name: "data.json" });
    vi.useFakeTimers();
    try {
      codeEdit.switchCodeEditMode.toggleEdit();
      vi.runAllTimers();
      host.codeTextSettled.mockClear();
      host.toast.mockClear();
      codeEdit.tellColoringDisabled.tellReason("failed");
      expect(host.toast).not.toHaveBeenCalled();
      window.dispatchEvent(new Event("resize"));
      vi.runAllTimers();
      expect(host.codeLayoutChanged.mock.calls).toEqual([[]]);
      expect(host.codeTextSettled).not.toHaveBeenCalled();
      codeEdit.tellColoringDisabled.tellReason("longLine");
      expect(host.toast).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(["data.json", "data.jsonc"])("AT-JWC-41 should keep the large-file warning alone for %s within the JSON limit", async (name) => {
    withEditor();
    const text = '{"value":true}\n'.repeat(24000);
    await open(utf8(text), { name });
    codeEdit.switchCodeEditMode.toggleEdit();
    expect(codeEdit.openCodeEditor()?.plainReason).toBeNull();
    expect(host.toast.mock.calls).toEqual([[m.codeEdit.slowEdit]]);
  });

  it("AT-JWC-42 should tell the JSON length reason once per document and again after Reload", async () => {
    withEditor();
    const text = utf8(" ".repeat(CONFIG.codeEdit.jsonColorMaxChars + 1));
    await open(text, { name: "data.json" });
    const notice = m.codeEdit.jsonColorsOff("1 MB");
    codeEdit.switchCodeEditMode.toggleEdit();
    expect(host.toast.mock.calls).toEqual([[m.codeEdit.slowEdit], [notice]]);
    codeEdit.switchCodeEditMode.toggleEdit();
    codeEdit.switchCodeEditMode.toggleEdit();
    expect(host.toast.mock.calls.filter(([message]) => message === notice)).toHaveLength(1);
    codeEdit.switchCodeEditMode.toggleEdit();
    const reload = codeEdit.readCodeFile.startReload();
    await readAgain(reload, file(text, "data.json"));
    takeReloaded(codeEdit, reload);
    codeEdit.switchCodeEditMode.toggleEdit();
    expect(host.toast.mock.calls.filter(([message]) => message === notice)).toHaveLength(2);
    expect(host.toast.mock.calls.some(([message]) => message === colorsOff)).toBe(false);
  });

  it("AT-JWC-43 should keep JSON colors after the view gave up and count its earlier notice", async () => {
    withEditor(undefined, { isColoringGivenUp: () => true, isColoringOff: () => true });
    await open(utf8("true\n".repeat(12000)), { name: "data.jsonc" });
    codeEdit.switchCodeEditMode.toggleEdit();
    expect(codeEdit.openCodeEditor()?.plainReason).toBeNull();
    vi.useFakeTimers();
    try {
      type(" ".repeat(CONFIG.codeEdit.jsonColorMaxChars + 1));
      vi.advanceTimersByTime(CONFIG.codeEdit.highlightPauseMs);
      expect(codeEdit.openCodeEditor()?.plainReason).toBe("jsonLength");
      expect(host.toast).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("AT-CEC-26 should start the editor (made once) on the document's text on toggleEdit, tell the host of edit mode, and show the edited text in the view on the next toggle", async () => {
    const createEditor = withEditor();
    await open(utf8("a\n"));
    codeEdit.switchCodeEditMode.toggleEdit();
    expect([codeEdit.editCodeText.isEditing(), textarea().value, host.codeEditModeChanged.mock.calls]).toEqual([true, "a\n", [[true]]]);
    type("ab\n");
    expect([codeEdit.currentCodeDocument.currentText(), codeEdit.editCodeText.isUnsaved(), host.codeTextChanged.mock.calls.length]).toEqual(["ab\n", true, 1]);
    codeEdit.switchCodeEditMode.toggleEdit();
    expect([codeEdit.editCodeText.isEditing(), textarea(), codeEdit.currentCodeDocument.currentText(), codeEdit.editCodeText.isUnsaved()]).toEqual([false, null, "ab\n", true]);
    expect(host.showCodeText.mock.calls).toEqual([["ab\n", true]]);
    expect(host.codeEditModeChanged.mock.calls).toEqual([[true], [false]]);
    codeEdit.switchCodeEditMode.toggleEdit();
    expect(createEditor).toHaveBeenCalledTimes(1);
  });

  it("AT-CEC-49 (INV-85 (1)) should show one toast a document on edit mode on a file of 200 KB or more (its bytes), none under it, and tell again for a Reload or another file (NE-32)", async () => {
    withEditor();
    const big = utf8("x".repeat(CONFIG.codeEdit.slowEditBytes - 2) + A); // Why: The hiragana is 3 bytes, so the file is 1 byte over and 1 char under.
    await open(big);
    const slow = () => host.toast.mock.calls.filter(([message]) => message === m.codeEdit.slowEdit).length;
    codeEdit.switchCodeEditMode.toggleEdit();
    expect(host.toast.mock.calls).toEqual([[m.codeEdit.slowEdit], [colorsOff]]); // Why: 200 KB of text is always over the plain limit (AT-CEC-60)
    codeEdit.switchCodeEditMode.toggleEdit();
    codeEdit.switchCodeEditMode.toggleEdit();
    expect(slow()).toBe(1);
    codeEdit.switchCodeEditMode.toggleEdit();
    const reload = codeEdit.readCodeFile.startReload();
    await readAgain(reload, file(big, "a.py"));
    takeReloaded(codeEdit, reload);
    codeEdit.switchCodeEditMode.toggleEdit();
    expect(slow()).toBe(2);
    codeEdit.switchCodeEditMode.toggleEdit();
    await open(utf8("x".repeat(CONFIG.codeEdit.slowEditBytes - 1)));
    codeEdit.switchCodeEditMode.toggleEdit();
    expect(slow()).toBe(2);
    expect(m.codeEdit.slowEdit).toBe("This file is 200 KB or larger. Showing and editing it may take time.");
  });

  it("AT-CEC-50 (INV-85 (9)) should take the file's size now, so that a file saved at 200 KB or more tells on the next edit mode (NE-32, review 3 P4)", async () => {
    withEditor();
    await open(utf8("a\n"));
    codeEdit.switchCodeEditMode.toggleEdit();
    type("x".repeat(CONFIG.codeEdit.slowEditBytes));
    await codeEdit.saveCodeDocument.save();
    expect((codeEdit.currentCodeDocument.document as CodeDocument).fileBytes).toBe(CONFIG.codeEdit.slowEditBytes);
    codeEdit.switchCodeEditMode.toggleEdit();
    const told = host.toast.mock.calls.length;
    codeEdit.switchCodeEditMode.toggleEdit();
    expect(host.toast.mock.calls[told]).toEqual([m.codeEdit.slowEdit]);
    // Why: real timers: the colors toast comes at this start, or at a pause during the save; once either way (AT-CEC-60)
    expect(host.toast.mock.calls.filter(([message]) => message === colorsOff)).toHaveLength(1);
  });

  it("AT-CEC-60 (INV-86 (2)) should show one toast a document that colors are off on edit mode on a text over the plain limit, none at the limit, and tell again for a Reload or another file (JGQA B1 = a)", async () => {
    withEditor();
    const over = utf8("x".repeat(CONFIG.codeEdit.highlightMaxChars) + "\n");
    await open(over);
    codeEdit.switchCodeEditMode.toggleEdit();
    expect(host.toast.mock.calls).toEqual([[colorsOff]]);
    codeEdit.switchCodeEditMode.toggleEdit();
    codeEdit.switchCodeEditMode.toggleEdit();
    expect(host.toast).toHaveBeenCalledTimes(1);
    codeEdit.switchCodeEditMode.toggleEdit();
    const reload = codeEdit.readCodeFile.startReload();
    await readAgain(reload, file(over, "a.py"));
    takeReloaded(codeEdit, reload);
    codeEdit.switchCodeEditMode.toggleEdit();
    expect(host.toast).toHaveBeenCalledTimes(2);
    codeEdit.switchCodeEditMode.toggleEdit();
    await open(utf8("x".repeat(CONFIG.codeEdit.highlightMaxChars)));
    codeEdit.switchCodeEditMode.toggleEdit();
    expect(host.toast).toHaveBeenCalledTimes(2);
    expect(colorsOff).toBe("Colors are off while editing text over 48 KB.");
  });

  it("AT-CEC-65 (INV-127 (4)) should make the editor plain without the toast about 48 KB when colors are off for another reason than the length", async () => {
    const isColoringOff = vi.fn((_text: string, _language: string | null) => true);
    withEditor(undefined, { isColoringOff });
    await open(utf8("a = 1\n"));
    codeEdit.switchCodeEditMode.toggleEdit();
    expect(isColoringOff).toHaveBeenCalledWith("a = 1\n", "python");
    expect((codeEdit.openCodeEditor() as CodeEditor).isPlain).toBe(true);
    expect(host.toast).not.toHaveBeenCalled();
  });

  it("AT-CEC-66 (INV-130 (5)) should show one toast a document that colors are off, whoever tells first: after tellColorsOff (INV-127) a long line tells no more, after a long line tellColorsOff does not, and a Reload tells again", async () => {
    let isSlow = true;
    let isGivenUp = false;
    const slow = CONFIG.codeView.editingColorsOffMsg;
    const longLine = m.codeEdit.colorsOffLongLine;
    const text = utf8("a = 1\n");
    vi.spyOn(CaretGapMeter.prototype, "checkGapOverLimit").mockReturnValue(true);
    withEditor(() => "<span>a</span>", { isColoringOff: () => isSlow, isColoringGivenUp: () => isGivenUp });
    host.codeEditModeChanged.mockImplementationOnce(() => codeEdit.tellColoringDisabled.tellOnce(() => host.toast(slow))); // Why: SourceFileRenderer.editingStarted tells there (main.ts), after the editor has started.
    await open(text);
    codeEdit.switchCodeEditMode.toggleEdit();
    expect((codeEdit.openCodeEditor() as CodeEditor).plainReason).toBe("slow");
    isSlow = false;
    codeEdit.switchCodeEditMode.toggleEdit();
    codeEdit.switchCodeEditMode.toggleEdit();
    expect((codeEdit.openCodeEditor() as CodeEditor).plainReason).toBe("longLine");
    expect(host.toast.mock.calls).toEqual([[slow]]);
    codeEdit.switchCodeEditMode.toggleEdit();
    const reload = codeEdit.readCodeFile.startReload();
    await readAgain(reload, file(text, "a.py"));
    takeReloaded(codeEdit, reload);
    codeEdit.switchCodeEditMode.toggleEdit();
    codeEdit.tellColoringDisabled.tellOnce(() => host.toast(slow));
    expect(host.toast.mock.calls).toEqual([[slow], [longLine]]);
    await open(text);
    isGivenUp = true; // Why: the view told it already (INV-127 (2))
    codeEdit.switchCodeEditMode.toggleEdit();
    expect((codeEdit.openCodeEditor() as CodeEditor).plainReason).toBe("longLine");
    expect(host.toast).toHaveBeenCalledTimes(2);
  });

  it("AT-CEC-69 (INV-130 (5), INV-127 (2)) should show no second toast on editing, after a Reload neither, when over 48 KB the view gave its coloring up with a toast, with the real SourceFileRenderer joined as main.ts joins it", async () => {
    const preview = document.createElement("div");
    const toasts = document.createElement("div");
    document.body.replaceChildren(preview, toasts);
    setToastContainer(toasts);
    vi.stubGlobal("scrollTo", vi.fn());
    const renderer = new SourceFileRenderer(CONFIG, preview, new HljsColorizer(), true, showToast, null, refusedBackground());
    const text = `const a = "${"x".repeat(100)}";\n`.repeat(600); // Why: jsdom takes its time for each line, so the text is over 48 KB with few lines.
    withEditor((shown, language) => renderer.highlightText(shown, language), {
      isColoringOff: (shown, language) => renderer.isColoringOff(shown, language),
      isColoringGivenUp: () => renderer.isColoringGivenUp(),
    });
    renderer.setEditorColorsOffTeller((message) => codeEdit.tellColoringDisabled.tellOnce(() => host.toast(message)));
    host.codeEditModeChanged.mockImplementation((isEditing: boolean) => {
      if (isEditing) renderer.editingStarted();
    });
    const viewToasts = () => [...document.querySelectorAll(".toast")].map((t) => t.textContent);
    try {
      const source = file(utf8(text), "a.js");
      const show = () => renderer.render(source, () => true, text, () => {});
      await show();
      await open(utf8(text), { name: "a.js" });
      expect(viewToasts()).toEqual([CONFIG.codeView.colorUnavailableMsg]);
      codeEdit.switchCodeEditMode.toggleEdit();
      expect([(codeEdit.openCodeEditor() as CodeEditor).plainReason, host.toast.mock.calls]).toEqual(["length", []]);
      codeEdit.switchCodeEditMode.toggleEdit();
      const reload = codeEdit.readCodeFile.startReload();
      await readAgain(reload, source);
      await show();
      takeReloaded(codeEdit, reload); // Why: The commit forgets what was told, and the view gave up before it.
      codeEdit.switchCodeEditMode.toggleEdit();
      expect([viewToasts().length, host.toast.mock.calls]).toEqual([2, []]);
    } finally {
      vi.unstubAllGlobals();
      document.body.replaceChildren();
    }
  });

  it("AT-CEC-67 (INV-130 (7)) should keep a .txt with a long line that stands off plain with no toast, and tell on a Save as to a language with colors, with the real SourceFileRenderer (highlight.js gives plaintext back as it is, not null) (review H4)", async () => {
    const renderer = new SourceFileRenderer(CONFIG, document.createElement("div"), new HljsColorizer(), false, vi.fn());
    const picked = fakeFileHandle({ name: "notes.py", calls: access.calls });
    access = fakeFileAccess({ picker: Promise.resolve(picked), calls: access.calls });
    vi.spyOn(CaretGapMeter.prototype, "checkGapOverLimit").mockReturnValue(true);
    withEditor((text, language) => renderer.highlightText(text, language));
    await open(utf8("a\n"), { name: "notes.txt" });
    expect(renderer.highlightText("", languageOrPlaintext(codeEdit.currentCodeDocument.fileName()))).toBe("");
    codeEdit.switchCodeEditMode.toggleEdit();
    expect([(codeEdit.openCodeEditor() as CodeEditor).plainReason, host.toast.mock.calls.length]).toEqual(["longLine", 0]);
    await codeEdit.saveCodeDocument.saveAs();
    expect(host.toast.mock.calls.filter(([message]) => message === m.codeEdit.colorsOffLongLine)).toHaveLength(1);
  });

  it("AT-CEC-68 (INV-86 (2), INV-130 (7)) should keep a .txt over the plain limit plain with no toast at the start and at a pause, as it has no colors to lose, and tell on a Save as to a language with colors", async () => {
    const picked = fakeFileHandle({ name: "notes.py", calls: access.calls });
    access = fakeFileAccess({ picker: Promise.resolve(picked), calls: access.calls });
    withEditor();
    await open(utf8("x".repeat(CONFIG.codeEdit.highlightMaxChars + 1)), { name: "notes.txt" });
    codeEdit.switchCodeEditMode.toggleEdit();
    expect((codeEdit.openCodeEditor() as CodeEditor).plainReason).toBe("length");
    vi.useFakeTimers();
    try {
      type("x".repeat(CONFIG.codeEdit.highlightMaxChars + 2));
      vi.advanceTimersByTime(CONFIG.codeEdit.highlightPauseMs);
    } finally {
      vi.useRealTimers();
    }
    expect(host.toast).not.toHaveBeenCalled();
    await codeEdit.saveCodeDocument.saveAs();
    expect(host.toast.mock.calls.filter(([message]) => message === colorsOff)).toHaveLength(1);
  });

  it("AT-CEC-61 (INV-86 (2)) should tell at the pause, before Search and the Index follow, when a text goes over the plain limit while editing, and tell no more on going under and over again (JGQA B1 = a)", async () => {
    withEditor();
    await open(utf8("a\n"));
    codeEdit.switchCodeEditMode.toggleEdit();
    vi.useFakeTimers();
    try {
      const order: string[] = [];
      host.toast.mockImplementation(() => order.push("toast"));
      host.codeTextSettled.mockImplementation(() => order.push("settled"));
      type("x".repeat(CONFIG.codeEdit.highlightMaxChars + 1));
      expect(host.toast).not.toHaveBeenCalled();
      vi.advanceTimersByTime(CONFIG.codeEdit.highlightPauseMs);
      expect(host.toast.mock.calls).toEqual([[colorsOff]]);
      expect(order).toEqual(["toast", "settled"]);
      type("short");
      vi.advanceTimersByTime(CONFIG.codeEdit.highlightPauseMs);
      type("x".repeat(CONFIG.codeEdit.highlightMaxChars + 1));
      vi.advanceTimersByTime(CONFIG.codeEdit.highlightPauseMs);
      expect(host.toast).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("AT-CEC-62 (INV-86 (2), INV-90 (7)) should recolor the editor at once on a Save as that changes the language, and tell then when the text went over the limit before the pause", async () => {
    const picked = fakeFileHandle({ name: "notes.py", calls: access.calls });
    access = fakeFileAccess({ picker: Promise.resolve(picked), calls: access.calls });
    withEditor();
    await open(utf8("a\n"), { name: "notes.txt" });
    codeEdit.switchCodeEditMode.toggleEdit();
    vi.useFakeTimers();
    try {
      type("x".repeat(CONFIG.codeEdit.highlightMaxChars + 1));
    } finally {
      vi.useRealTimers(); // Why: the pause's timer is dropped, so only the Save as can do the pause's work
    }
    expect(host.toast).not.toHaveBeenCalled();
    await codeEdit.saveCodeDocument.saveAs();
    expect((codeEdit.openCodeEditor() as CodeEditor).isPlain).toBe(true);
    expect(host.toast.mock.calls.filter(([message]) => message === colorsOff)).toHaveLength(1);
  });

  it("AT-CEC-64 (INV-130 (5)) should show its own toast for a long line whose colors stand off, once a document, whichever reason comes first, and tell again after a Reload (JGQA KD2 = a)", async () => {
    const checkGapOverLimit = vi.spyOn(CaretGapMeter.prototype, "checkGapOverLimit").mockReturnValue(true);
    const text = utf8("a = 1\n");
    withEditor(() => "<span>a</span>");
    await open(text);
    codeEdit.switchCodeEditMode.toggleEdit();
    expect(host.toast.mock.calls).toEqual([["Colors are off while editing text with a very long line."]]);
    codeEdit.switchCodeEditMode.toggleEdit();
    codeEdit.switchCodeEditMode.toggleEdit();
    vi.useFakeTimers();
    try {
      type("x".repeat(CONFIG.codeEdit.highlightMaxChars + 1));
      vi.advanceTimersByTime(CONFIG.codeEdit.highlightPauseMs);
    } finally {
      vi.useRealTimers();
    }
    expect((codeEdit.openCodeEditor() as CodeEditor).plainReason).toBe("length");
    expect(host.toast).toHaveBeenCalledTimes(1);
    codeEdit.switchCodeEditMode.toggleEdit();
    const reload = codeEdit.readCodeFile.startReload();
    await readAgain(reload, file(text, "a.py"));
    takeReloaded(codeEdit, reload);
    codeEdit.switchCodeEditMode.toggleEdit();
    expect(host.toast).toHaveBeenCalledTimes(2);
    checkGapOverLimit.mockReturnValue(false);
    await open(text);
    codeEdit.switchCodeEditMode.toggleEdit();
    expect(host.toast).toHaveBeenCalledTimes(2);

    await open(utf8("x".repeat(CONFIG.codeEdit.highlightMaxChars + 1)));
    codeEdit.switchCodeEditMode.toggleEdit();
    expect(host.toast.mock.calls.slice(2)).toEqual([[colorsOff]]);
    codeEdit.switchCodeEditMode.toggleEdit();
    codeEdit.currentCodeDocument.updateText("a = 1\n");
    checkGapOverLimit.mockReturnValue(true);
    codeEdit.switchCodeEditMode.toggleEdit();
    expect((codeEdit.openCodeEditor() as CodeEditor).plainReason).toBe("longLine");
    expect(host.toast).toHaveBeenCalledTimes(3);
  });

  it("AT-CEC-27 should do nothing on toggleEdit without an editor factory (or a document)", async () => {
    codeEdit.switchCodeEditMode.toggleEdit();
    await open(utf8("a\n"));
    codeEdit.switchCodeEditMode.toggleEdit();
    expect([codeEdit.editCodeText.isEditing(), codeEdit.openCodeEditor()]).toEqual([false, null]);
  });

  it("AT-CEC-28 should keep the Undo history across edit modes, and start a new one for another file, a Reload and a close", async () => {
    withEditor();
    await open(utf8("a\n"));
    codeEdit.switchCodeEditMode.toggleEdit();
    type("ab\n");
    codeEdit.switchCodeEditMode.toggleEdit();
    codeEdit.switchCodeEditMode.toggleEdit();
    expect(codeEdit.editCodeText.undoState()?.canUndo).toBe(true);
    codeEdit.editCodeText.undo();
    expect(textarea().value).toBe("a\n");
    codeEdit.switchCodeEditMode.toggleEdit();
    const reader = codeEdit.readCodeFile.startReload();
    await readAgain(reader, file(utf8("r\n")));
    takeReloaded(codeEdit, reader);
    codeEdit.switchCodeEditMode.toggleEdit();
    expect([textarea().value, codeEdit.editCodeText.undoState()?.canUndo]).toEqual(["r\n", false]);
    type("rs\n");
    await open(utf8("other\n"), { name: "b.py" });
    codeEdit.switchCodeEditMode.toggleEdit();
    expect([textarea().value, codeEdit.editCodeText.undoState()?.canUndo]).toEqual(["other\n", false]);
    type("others\n");
    leaveCode(codeEdit);
    expect([codeEdit.editCodeText.isEditing(), codeEdit.editCodeText.undoState(), host.codeEditModeChanged.mock.calls.at(-1)]).toEqual([false, null, [false]]);
  });

  it("AT-CEC-29 should write the editor's text on Save while editing, and stay in edit mode", async () => {
    withEditor();
    await open(utf8("a\n"));
    codeEdit.switchCodeEditMode.toggleEdit();
    type("typed\n");
    await codeEdit.saveCodeDocument.save();
    expect(bytesOf(access.writes[0].text)).toEqual(bytesOf(utf8("typed\n")));
    expect([codeEdit.editCodeText.isEditing(), codeEdit.editCodeText.isUnsaved(), textarea().value]).toEqual([true, false, "typed\n"]);
  });

  it("AT-CEC-30 should stop the editor without drawing the view when a file is opened, or the code view closed, while editing", async () => {
    withEditor();
    await open(utf8("a\n"));
    codeEdit.switchCodeEditMode.toggleEdit();
    type("b\n");
    await open(utf8("other\n"), { name: "b.py" });
    expect([codeEdit.editCodeText.isEditing(), textarea(), host.showCodeText.mock.calls.length]).toEqual([false, null, 0]);
    codeEdit.switchCodeEditMode.toggleEdit();
    type("c\n");
    leaveCode(codeEdit);
    expect([codeEdit.editCodeText.isEditing(), textarea(), host.showCodeText.mock.calls.length]).toEqual([false, null, 0]);
    expect(host.codeEditModeChanged.mock.calls).toEqual([[true], [false], [true], [false]]);
  });

  it("AT-CEC-31 should change the text shown and not the document on a fold in the view (not unsaved), and start edit mode from the document's text", async () => {
    withEditor();
    await open(utf8('{\n  "a": {\n    "b": 1\n  }\n}\n'), { name: "x.json" });
    codeEdit.foldOrUnfoldJson.fold("fold");
    expect(host.showCodeText.mock.calls).toEqual([['{\n  "a": { "b": 1 }\n}\n', false]]);
    expect([codeEdit.showCodeText.shownText(), codeEdit.editCodeText.isUnsaved()]).toEqual(['{\n  "a": { "b": 1 }\n}\n', false]);
    codeEdit.foldOrUnfoldJson.fold("unfold");
    expect(host.showCodeText.mock.calls[1]).toEqual(['{\n  "a": {\n    "b": 1\n  }\n}\n', false]);
    codeEdit.foldOrUnfoldJson.fold("fold");
    codeEdit.switchCodeEditMode.toggleEdit();
    expect(textarea().value).toBe('{\n  "a": {\n    "b": 1\n  }\n}\n');
  });

  it("AT-CEC-32 (INV-92, INV-86 (4)) should fold the editor's text as one undo step, mark it unsaved, and let Search and the Index follow at the typing pause, not in the operation (N1)", async () => {
    withEditor();
    await open(utf8('{\n  "a": {\n    "b": 1\n  }\n}\n'), { name: "x.json" });
    codeEdit.switchCodeEditMode.toggleEdit();
    vi.useFakeTimers();
    codeEdit.foldOrUnfoldJson.fold("fold");
    expect([textarea().value, codeEdit.currentCodeDocument.currentText(), codeEdit.editCodeText.isUnsaved()]).toEqual(['{\n  "a": { "b": 1 }\n}\n', '{\n  "a": { "b": 1 }\n}\n', true]);
    expect(host.codeTextSettled).not.toHaveBeenCalled();
    vi.advanceTimersByTime(CONFIG.codeEdit.highlightPauseMs);
    expect(host.codeTextSettled).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
    codeEdit.editCodeText.undo();
    expect([textarea().value, codeEdit.editCodeText.isUnsaved()]).toEqual(['{\n  "a": {\n    "b": 1\n  }\n}\n', false]);
  });

  it.each([
    ["not JSON", "a.txt", "{}", "fold", m.codeEdit.foldJsonOnly],
    ["not readable", "x.json", "{ oops", "fold", m.codeEdit.foldInvalid],
    ["nothing more to fold", "x.json", '{ "a": 1 }', "fold", m.codeEdit.nothingToFold],
    ["nothing more to unfold", "x.json", '{\n  "a": 1\n}', "unfold", m.codeEdit.nothingToUnfold],
  ])("AT-CEC-33 should show the toast and change nothing on fold for %s", async (_name, name, text, direction, message) => {
    withEditor();
    await open(utf8(text), { name });
    codeEdit.foldOrUnfoldJson.fold(direction as "fold" | "unfold");
    expect(host.toast.mock.calls).toEqual([[message]]);
    expect(host.showCodeText).not.toHaveBeenCalled();
    expect(codeEdit.showCodeText.shownText()).toBe(text);
  });

  it("AT-CEC-41 should use in unfold the indent unit of the file (inferred once), not one inferred from the folded text shown (L24)", async () => {
    withEditor();
    // Why: With 4-space steps under a 2-space first level, the file's unit is 4.
    const text = '{\n  "a": {\n      "b": {\n          "x": 1\n      },\n      "c": {\n          "y": 2\n      }\n  }\n}\n';
    await open(utf8(text), { name: "x.json" });
    codeEdit.foldOrUnfoldJson.fold("fold");
    codeEdit.foldOrUnfoldJson.fold("fold"); // Why: The text shown has only the 2-space first level now.
    codeEdit.foldOrUnfoldJson.fold("unfold");
    expect(codeEdit.showCodeText.shownText()).toBe('{\n  "a": {\n      "b": { "x": 1 },\n      "c": { "y": 2 }\n  }\n}\n');
    // Why: In the editor the unit is the one the editor inferred when editing started.
    codeEdit.switchCodeEditMode.toggleEdit();
    expect((codeEdit.openCodeEditor() as CodeEditor).indentUnit).toBe("    ");
    codeEdit.foldOrUnfoldJson.fold("fold");
    codeEdit.foldOrUnfoldJson.fold("fold");
    codeEdit.foldOrUnfoldJson.fold("unfold");
    expect(textarea().value).toBe('{\n  "a": {\n      "b": { "x": 1 },\n      "c": { "y": 2 }\n  }\n}\n');
  });

  it("AT-CEC-42 should compare no texts for the unsaved mark on typing (count-based), and be exact when asked otherwise (M1)", async () => {
    withEditor();
    await open(utf8("same\n"));
    codeEdit.switchCodeEditMode.toggleEdit();
    const compare = vi.spyOn(Object.getPrototypeOf(codeEdit.currentCodeDocument.document), "isDirty");
    type("samX\n"); // Why: This text has the same length as the saved text.
    type("same\n");
    expect(codeEdit.editCodeText.isUnsaved(true)).toBe(true); // Why: The mark while typing is not compared yet.
    expect(compare).not.toHaveBeenCalled();
    expect(codeEdit.editCodeText.isUnsaved()).toBe(false); // Why: INV-21 asks, so the texts are compared now.
    expect(compare).toHaveBeenCalledTimes(1);
    type("same!\n"); // Why: A text of another length differs for sure, so no comparison is needed.
    expect([codeEdit.editCodeText.isUnsaved(true), codeEdit.editCodeText.isUnsaved(), compare.mock.calls.length]).toEqual([true, true, 1]);
  });

  it("AT-CEC-43 INV-90 (7): should color the editor at once in the language of a Save as to a name of another language while editing (L6)", async () => {
    const picked = fakeFileHandle({ name: "notes.py", calls: access.calls });
    access = fakeFileAccess({ picker: Promise.resolve(picked), calls: access.calls });
    preview = document.createElement("div");
    document.body.append(preview);
    Object.assign(host, { codeEditModeChanged: vi.fn(), showCodeText: vi.fn(), codeTextChanged: vi.fn(), codeTextSettled: vi.fn() });
    const highlight = vi.fn((text, language) => (language === "python" ? `<span class="py">${text}</span>` : null));
    codeEdit = codeInTurn(createCodeEdit(access, dialog as unknown as CodeFileDialog, host as unknown as Parameters<typeof createCodeEdit>[2], oneSave, { createEditor: (h) => new CodeEditor(preview, h), highlight, now: () => 0 }), turn);
    await open(utf8("x = 1\n"), { name: "notes.txt" });
    codeEdit.switchCodeEditMode.toggleEdit();
    expect((preview.querySelector(".code-edit-layer code") as Element).innerHTML).toBe('<span class="code-edit-block">x = 1\n\n</span>');
    await codeEdit.saveCodeDocument.saveAs();
    expect(highlight).toHaveBeenLastCalledWith("x = 1\n", "python");
    expect((preview.querySelector(".code-edit-layer code") as Element).innerHTML).toBe('<span class="code-edit-block"><span class="py">x = 1</span>\n<span class="py"></span>\n</span>');
  });

  it("AT-CEC-46 INV-88 (5): should keep the Undo history after a Save, and make the document unsaved again by an Undo then", async () => {
    withEditor();
    await open(utf8("a\n"));
    codeEdit.switchCodeEditMode.toggleEdit();
    type("ab\n");
    await codeEdit.saveCodeDocument.save();
    expect(codeEdit.editCodeText.isUnsaved()).toBe(false);
    expect(codeEdit.editCodeText.undoState()?.canUndo).toBe(true);
    codeEdit.editCodeText.undo();
    expect([textarea().value, codeEdit.editCodeText.isUnsaved()]).toEqual(["a\n", true]);
  });

  it("AT-CEC-63 INV-88 should time the Undo steps by performance.now, not by the wall clock, without a clock given (R3 Time, RVF-56)", async () => {
    preview = document.createElement("div");
    document.body.append(preview);
    Object.assign(host, { codeEditModeChanged: vi.fn(), showCodeText: vi.fn(), codeTextChanged: vi.fn(), codeTextSettled: vi.fn() });
    let mono = 0;
    const monoClock = vi.spyOn(performance, "now").mockImplementation(() => mono);
    const wallClock = vi.spyOn(Date, "now").mockReturnValue(0); // Why: A wall clock that stands still would join the two records into one step.
    codeEdit = codeInTurn(createCodeEdit(access, dialog as unknown as CodeFileDialog, host as unknown as Parameters<typeof createCodeEdit>[2], oneSave, { createEditor: (h) => new CodeEditor(preview, h), highlight: () => null }), turn);
    await open(utf8("a\n"));
    codeEdit.switchCodeEditMode.toggleEdit();
    type("ab\n");
    mono += CONFIG.codeEdit.undoPauseMs;
    type("abc\n");
    codeEdit.editCodeText.undo();
    expect(textarea().value).toBe("ab\n");
    monoClock.mockRestore();
    wallClock.mockRestore();
  });

  it.each(["save", "saveAs"] as const)("AT-CEC-93 (INV-137 (3), INV-55 (6)) should take the text of the open editor into the document and write it on %s, when the document did not hear of a change", async (press) => {
    access = fakeFileAccess({ picker: Promise.resolve(fakeFileHandle({ name: "b.py" })) });
    withEditor();
    await open(utf8("a\n"));
    codeEdit.switchCodeEditMode.toggleEdit();
    textarea().value = "newer\n"; // Why: No input event, as after a key whose way into the document failed.
    expect([codeEdit.currentCodeDocument.currentText(), codeEdit.editCodeText.isUnsaved()]).toEqual(["a\n", true]);
    await codeEdit.saveCodeDocument[press]();
    expect(access.writes.map(({ text }) => bytesOf(text))).toEqual([bytesOf(utf8("newer\n"))]);
    expect([codeEdit.currentCodeDocument.currentText(), codeEdit.editCodeText.isUnsaved(), codeEdit.editCodeText.isEditing(), textarea().value, codeEdit.currentCodeDocument.fileName()]).toEqual(["newer\n", false, true, "newer\n", press === "save" ? "a.py" : "b.py"]);
  });

  it("AT-CEC-94 (5.14.11, INV-55 (6)) should make a new editor with the text of the new document at the next edit, when the editor of the document before could not stop", async () => {
    const createEditor = withEditor();
    await open(utf8("a\n"));
    codeEdit.switchCodeEditMode.toggleEdit();
    vi.spyOn(codeEdit.openCodeEditor() as CodeEditor, "stop").mockImplementation(() => {
      throw new RangeError("mistake in the program");
    });
    const next = await readCode(codeEdit, file(utf8("other\n"), "b.py")) as CodeDocument;
    expect(() => openCode(codeEdit, next, null)).toThrow(RangeError);
    expect([codeEdit.editCodeText.isEditing(), codeEdit.editCodeText.isUnsaved()]).toEqual([false, false]);
    codeEdit.switchCodeEditMode.toggleEdit();
    expect([createEditor.mock.calls.length, codeEdit.openCodeEditor()?.text(), codeEdit.currentCodeDocument.currentText()]).toEqual([2, "other\n", "other\n"]);
    codeEdit.switchCodeEditMode.toggleEdit();
    expect(host.showCodeText.mock.lastCall).toEqual(["other\n", true]);
    codeEdit.switchCodeEditMode.toggleEdit();
    expect(createEditor).toHaveBeenCalledTimes(2);
  });

  it("AT-CEC-95 (INV-85 (1), INV-86 (2)) should tell of a large file and of no colors once more for each document that takes the place of the one before, a Reload and another file alike", async () => {
    withEditor();
    const big = utf8("x".repeat(CONFIG.codeEdit.slowEditBytes));
    const told = [[m.codeEdit.slowEdit], [colorsOff]];
    const editTwice = () => [1, 2].forEach(() => (codeEdit.switchCodeEditMode.toggleEdit(), codeEdit.switchCodeEditMode.toggleEdit()));
    await open(big);
    editTwice();
    expect(host.toast.mock.calls).toEqual(told);
    const reload = codeEdit.readCodeFile.startReload();
    await readAgain(reload, file(big, "a.py"));
    takeReloaded(codeEdit, reload);
    editTwice();
    expect(host.toast.mock.calls).toEqual([...told, ...told]);
    await open(big, { name: "b.py" });
    editTwice();
    expect(host.toast.mock.calls).toEqual([...told, ...told, ...told]);
  });

  it("AT-CEC-34 should follow the file name for the language (5.3), and take plaintext for none", async () => {
    withEditor();
    expect(languageOrPlaintext(codeEdit.currentCodeDocument.fileName())).toBe("plaintext");
    await open(utf8("{}"), { name: "x.JSON" });
    expect([languageOrPlaintext(codeEdit.currentCodeDocument.fileName()), codeEdit.foldOrUnfoldJson.canFold()]).toEqual(["json", true]);
    await open(utf8("a"), { name: "Makefile" });
    expect(languageOrPlaintext(codeEdit.currentCodeDocument.fileName())).toBe("makefile");
    await open(utf8("a"), { name: "a.unknown" });
    expect([languageOrPlaintext(codeEdit.currentCodeDocument.fileName()), codeEdit.foldOrUnfoldJson.canFold()]).toEqual(["plaintext", false]);
  });
});

describe("The parts of the code document: a .md name is written in UTF-8 (INV-90 (6); NE-30)", () => {
  it("AT-CEC-44 should show no savedMarkdownUtf8 toast when a UTF-8 file is saved as .md, as it was UTF-8 already (L4)", async () => {
    const picked = fakeFileHandle({ name: "notes.md", calls: access.calls });
    access = fakeFileAccess({ picker: Promise.resolve(picked), calls: access.calls });
    codeEdit = codeInTurn(createCodeEdit(access, dialog as unknown as CodeFileDialog, host as unknown as Parameters<typeof createCodeEdit>[2], oneSave), turn);
    await open(utf8("# a\n"), { name: "notes.txt" });
    await codeEdit.saveCodeDocument.saveAs();
    expect(host.toast.mock.calls).toEqual([[m.edit.saved("notes.md")]]);
    expect(host.reopenAsMarkdown).toHaveBeenCalledTimes(1);
  });

  async function sjisDoc(text: string, name = "old.txt") {
    dialog.askOpen.mockResolvedValue({ encoding: "shift_jis", lineEndingMode: "\r\n" });
    await open(sjis(text.replace(/\n/g, "\r\n")) as Uint8Array<ArrayBuffer>, { name });
  }

  it("AT-CEC-35 should write UTF-8 bytes (no BOM, line endings kept), show the toast and reopen in the Markdown view on Save as of a Shift_JIS file to notes.md with original chosen", async () => {
    const picked = fakeFileHandle({ name: "notes.MD" });
    access = fakeFileAccess({ picker: Promise.resolve(picked) });
    codeEdit = codeInTurn(createCodeEdit(access, dialog as unknown as CodeFileDialog, host as unknown as Parameters<typeof createCodeEdit>[2], oneSave), turn);
    await sjisDoc(`# ${A}\n`);
    dialog.askSaveEncoding.mockResolvedValue("original");
    await codeEdit.saveCodeDocument.saveAs();
    expect(dialog.askSaveEncoding).toHaveBeenCalledTimes(1);
    expect(bytesOf(access.writes[0].text)).toEqual(bytesOf(utf8(`# ${A}\r\n`)));
    expect(host.toast.mock.calls).toEqual([[m.edit.saved("notes.MD")], [m.codeEdit.savedMarkdownUtf8]]);
    const [reopened] = host.reopenAsMarkdown.mock.calls[0];
    expect(await reopened.text()).toBe(`# ${A}\r\n`);
    await sjisDoc(`# ${A}\n`);
    host.toast.mockClear();
    dialog.askSaveEncoding.mockResolvedValue("utf-8");
    await codeEdit.saveCodeDocument.saveAs();
    expect(host.toast.mock.calls).toEqual([[m.edit.saved("notes.MD")]]);
  });

  it("AT-CEC-36 (INV-90 (3)(6)) should ask on Save as about characters the chosen encoding cannot write before the save dialog (it may create the file), whatever name would be picked, and open it and write UTF-8 on [Save in UTF-8] (NE-31)", async () => {
    const picked = fakeFileHandle({ name: "notes.md" });
    access = fakeFileAccess({ picker: Promise.resolve(picked) });
    codeEdit = codeInTurn(createCodeEdit(access, dialog as unknown as CodeFileDialog, host as unknown as Parameters<typeof createCodeEdit>[2], oneSave), turn);
    await sjisDoc(`${A}\n`);
    codeEdit.currentCodeDocument.updateText(`${EMOJI}\n`);
    dialog.askSaveEncoding.mockResolvedValue("original");
    await codeEdit.saveCodeDocument.saveAs();
    expect(dialog.askSaveUtf8.mock.calls).toEqual([["shift_jis", "1"]]);
    expect([access.calls, access.writes.length]).toEqual([[], 0]);
    dialog.askSaveUtf8.mockResolvedValue(true);
    await codeEdit.saveCodeDocument.saveAs();
    expect(access.calls).toEqual(["startSavePicker:old.txt", "writeFile:notes.md"]);
    expect(bytesOf(access.writes[0].text)).toEqual(bytesOf(utf8(`${EMOJI}\r\n`)));
    expect(host.toast.mock.calls).toEqual([[m.edit.saved("notes.md")]]);
    expect(window.alert).not.toHaveBeenCalled();
  });

  it("AT-CEC-89 (INV-90 (3), INV-21) should write nothing and leave the new document alone when another one is opened while the question about UTF-8 is there", async () => {
    await sjisDoc(`${A}\n`);
    codeEdit.currentCodeDocument.updateText(`${EMOJI}\n`);
    dialog.askSaveEncoding.mockResolvedValue("original");
    const answer = deferred<boolean>();
    dialog.askSaveUtf8.mockReturnValue(answer.promise);
    const saving = codeEdit.saveCodeDocument.save();
    await vi.waitFor(() => expect(dialog.askSaveUtf8).toHaveBeenCalledTimes(1));
    await open(utf8("c\n"), { name: "c.py" });
    answer.resolve(true);
    await saving;
    expect([access.calls, access.writes, host.toast.mock.calls]).toEqual([[], [], []]);
    expect([codeEdit.currentCodeDocument.fileName(), codeEdit.currentCodeDocument.currentText(), codeEdit.editCodeText.isUnsaved(), oneSave.isSaving()]).toEqual(["c.py", "c\n", false, false]);
  });

  it.each(["save", "saveAs"] as const)("AT-CEC-98 (INV-90 (2), INV-21) should write nothing and leave the new document alone when another one is opened while the question about the encoding is there (%s)", async (press) => {
    await sjisDoc(`${A}\n`);
    const answer = deferred<"original">();
    dialog.askSaveEncoding.mockReturnValue(answer.promise);
    const saving = codeEdit.saveCodeDocument[press]();
    await open(utf8("c\n"), { name: "c.py" });
    answer.resolve("original");
    await saving;
    expect([dialog.askSaveEncoding.mock.calls.length, access.calls, access.writes, host.toast.mock.calls]).toEqual([1, [], [], []]);
    expect([codeEdit.currentCodeDocument.fileName(), codeEdit.currentCodeDocument.currentText(), codeEdit.editCodeText.isUnsaved(), oneSave.isSaving()]).toEqual(["c.py", "c\n", false, false]);
  });

  it("AT-CEC-37 (INV-90 (3)(6)) should keep the chosen encoding for another name, and ask before the dialog on a later Save as with characters it cannot write (NE-31)", async () => {
    const picked = fakeFileHandle({ name: "copy.txt" });
    access = fakeFileAccess({ picker: Promise.resolve(picked) });
    codeEdit = codeInTurn(createCodeEdit(access, dialog as unknown as CodeFileDialog, host as unknown as Parameters<typeof createCodeEdit>[2], oneSave), turn);
    await sjisDoc(`${A}\n`);
    dialog.askSaveEncoding.mockResolvedValue("original");
    await codeEdit.saveCodeDocument.saveAs();
    expect(bytesOf(access.writes[0].text)).toEqual(bytesOf(sjis(`${A}\r\n`)));
    expect(host.toast.mock.calls).toEqual([[m.edit.saved("copy.txt")]]);
    codeEdit.currentCodeDocument.updateText(`${EMOJI}\n`);
    await codeEdit.saveCodeDocument.saveAs();
    expect(access.calls.filter((c) => c.startsWith("startSavePicker")).length).toBe(1);
    expect(access.writes).toHaveLength(1);
    expect(dialog.askSaveUtf8).toHaveBeenCalledTimes(1);
  });

  it("AT-CEC-38 should tell the host of a Save as to a name of another language (the view is colored again), and not of the same language", async () => {
    const picked = fakeFileHandle({ name: "data.json", calls: access.calls });
    access = fakeFileAccess({ picker: Promise.resolve(picked), calls: access.calls });
    codeEdit = codeInTurn(createCodeEdit(access, dialog as unknown as CodeFileDialog, host as unknown as Parameters<typeof createCodeEdit>[2], oneSave), turn);
    await open(utf8("{}\n"));
    await codeEdit.saveCodeDocument.saveAs();
    expect(host.codeFileSaved.mock.calls[0][0].name).toBe("data.json");
    expect(host.codeLanguageChanged.mock.calls).toEqual([[true]]);
    await codeEdit.saveCodeDocument.save();
    expect([host.codeFileSaved.mock.calls.length, host.codeLanguageChanged.mock.calls.length]).toEqual([2, 1]);
  });
});

describe("The parts of the code document: the save dialog ended with AbortError (INV-108)", () => {
  it("AT-CEC-51 (INV-108) should offer on Save as a download of the encoded bytes under the file's name, only when pressed, remember nothing and stay unsaved", async () => {
    dialog.askOpen.mockResolvedValue({ encoding: "shift_jis", lineEndingMode: "\r\n" });
    access = fakeFileAccess({ get picker() { return Promise.reject(domError("AbortError")); } });
    codeEdit = codeInTurn(createCodeEdit(access, dialog as unknown as CodeFileDialog, host as unknown as Parameters<typeof createCodeEdit>[2], oneSave), turn);
    await open(sjis(`${A}\r\n`) as Uint8Array<ArrayBuffer>, { name: "a.txt" });
    codeEdit.currentCodeDocument.updateText(`${A}${A}\n`);
    dialog.askSaveEncoding.mockResolvedValue("original");
    await codeEdit.saveCodeDocument.saveAs();
    expect(host.toast).not.toHaveBeenCalled();
    expect(access.downloads).toEqual([]); // Why: The toast's button starts the download.
    const offer = host.offerDownload.mock.calls[0][0];
    expect(offer.fileName).toBe("a.txt");
    offer.start();
    expect(access.calls.at(-1)).toBe("startDownload:a.txt");
    expect(bytesOf(access.downloads[0].text)).toEqual(bytesOf(sjis(`${A}${A}\r\n`)));
    expect(access.downloadTypes).toEqual(["application/octet-stream"]);
    expect(codeEdit.editCodeText.isUnsaved()).toBe(true);
    // Why: Nothing is remembered, so Save asks the encoding question again.
    dialog.askSaveEncoding.mockClear();
    await codeEdit.saveCodeDocument.save();
    expect(dialog.askSaveEncoding).toHaveBeenCalledTimes(1);
  });

  it("AT-CEC-52 (INV-108) should treat an AbortError from the write (not the dialog) as a failure: the toast saveFailed, no offer", async () => {
    access = fakeFileAccess({ writeError: domError("AbortError") });
    codeEdit = codeInTurn(createCodeEdit(access, dialog as unknown as CodeFileDialog, host as unknown as Parameters<typeof createCodeEdit>[2], oneSave), turn);
    await open(utf8("a\n"));
    codeEdit.currentCodeDocument.updateText("b\n");
    await codeEdit.saveCodeDocument.saveAs();
    expect(host.toast).toHaveBeenCalledWith(m.edit.saveFailed);
    expect(host.offerDownload).not.toHaveBeenCalled();
    expect(codeEdit.editCodeText.isUnsaved()).toBe(true);
  });

  it("AT-CEC-53 (INV-108) should treat a permission request that ends with AbortError on Save in place as a failure, with no offer", async () => {
    access = fakeFileAccess({ permission: Promise.reject(domError("AbortError")) });
    codeEdit = codeInTurn(createCodeEdit(access, dialog as unknown as CodeFileDialog, host as unknown as Parameters<typeof createCodeEdit>[2], oneSave), turn);
    await open(utf8("a\n"));
    codeEdit.currentCodeDocument.updateText("b\n");
    await codeEdit.saveCodeDocument.save();
    expect(host.toast).toHaveBeenCalledWith(m.edit.saveFailed);
    expect(host.offerDownload).not.toHaveBeenCalled();
  });
});

describe("The parts of the code document: review 1 of the save fixes (INV-108, INV-109)", () => {
  it("AT-CEC-54 (INV-108) should offer the download too on the save dialog's AbortError on Save without a file handle", async () => {
    access = fakeFileAccess({ get picker() { return Promise.reject(domError("AbortError")); } });
    codeEdit = codeInTurn(createCodeEdit(access, dialog as unknown as CodeFileDialog, host as unknown as Parameters<typeof createCodeEdit>[2], oneSave), turn);
    await open(utf8("a\n"), { handle: null });
    codeEdit.currentCodeDocument.updateText("b\n");
    await codeEdit.saveCodeDocument.save();
    expect(access.calls[0]).toBe("startSavePicker:a.py");
    expect(host.toast).not.toHaveBeenCalled();
    expect(host.offerDownload).toHaveBeenCalledTimes(1);
    const offer = host.offerDownload.mock.calls[0][0];
    expect(offer.fileName).toBe("a.py");
    offer.start();
    expect(bytesOf(access.downloads[0].text)).toEqual(bytesOf(utf8("b\n")));
    expect(codeEdit.editCodeText.isUnsaved()).toBe(true);
  });

  it("AT-CEC-55 (INV-109) should log picker, createWritable, write and close with type=.py and no file name on Save as through the real file access", async () => {
    const lines: string[] = [];
    const picked = fakeFileHandle({ name: "picked.py" });
    const real = new LocalFileAccess({ showSaveFilePicker: async () => picked }, () => ({ now: () => 0, log: (line) => lines.push(line), userAgent: "", buildDate: "2026-11-01" }));
    codeEdit = codeInTurn(createCodeEdit(real, dialog as unknown as CodeFileDialog, host as unknown as Parameters<typeof createCodeEdit>[2], oneSave), turn);
    await open(utf8("a\n"), { name: "secret.py", handle: null });
    codeEdit.currentCodeDocument.updateText("b\n");
    await codeEdit.saveCodeDocument.saveAs();
    expect(host.toast).toHaveBeenCalledWith(m.edit.saved("picked.py"));
    expect(lines).toEqual(["picker", "createWritable", "write", "close"].map((step) => `GRSMD save: ${step} ok 0 ms id=yes startIn=no type=.py unknown build=2026-11-01`));
  });
});

describe("The parts of the code document: the content check before a write in place (INV-111 (9))", () => {
  it("AT-CEC-56 should show the conflict modal when the content changed on disk, write nothing and stay unsaved on Cancel, and write on Overwrite", async () => {
    const { handle } = await open(utf8("x = 1\n"));
    codeEdit.currentCodeDocument.updateText("x = 2\n");
    handle.state.content = [utf8("x = 9\n")];
    handle.state.lastModified = 3000;
    host.confirmOverwrite.mockResolvedValue(false);
    await codeEdit.saveCodeDocument.save();
    expect(host.confirmOverwrite.mock.calls).toEqual([[{ reason: "changed", baselineTime: 1000, diskTime: 3000 }]]);
    expect([access.writes.length, codeEdit.editCodeText.isUnsaved()]).toEqual([0, true]);
    host.confirmOverwrite.mockResolvedValue(true);
    await codeEdit.saveCodeDocument.save();
    expect(bytesOf(access.writes[0].text)).toEqual(bytesOf(utf8("x = 2\n")));
    expect(codeEdit.editCodeText.isUnsaved()).toBe(false);
  });

  it("AT-CEC-57 (INV-111 (2)) should write without asking when only the file time changed", async () => {
    const { handle } = await open(utf8("x = 1\n"));
    codeEdit.currentCodeDocument.updateText("x = 2\n");
    handle.state.lastModified = 99999;
    await codeEdit.saveCodeDocument.save();
    expect(host.confirmOverwrite).not.toHaveBeenCalled();
    expect(access.writes).toHaveLength(1);
  });

  it("AT-CEC-58 (INV-111 (6)) should take the Shift_JIS bytes written as the next baseline, so that the next Save does not ask, and keep them as the base of the document", async () => {
    dialog.askOpen.mockResolvedValue({ encoding: "shift_jis", lineEndingMode: "\r\n" });
    const { handle } = await open(sjis(`${A}\r\n`) as Uint8Array<ArrayBuffer>, { name: "a.txt" });
    expect(bytesOf(codeEdit.currentCodeDocument.diskBase().baselineBytes)).toEqual(bytesOf(sjis(`${A}\r\n`)));
    expect(codeEdit.currentCodeDocument.fileHandle).toBe(handle);
    codeEdit.currentCodeDocument.updateText(`${KAN}\n`);
    dialog.askSaveEncoding.mockResolvedValue("original");
    await codeEdit.saveCodeDocument.save();
    expect(bytesOf((codeEdit.currentCodeDocument.document as CodeDocument).diskBytes)).toEqual(bytesOf(sjis(`${KAN}\r\n`)));
    expect(bytesOf(codeEdit.currentCodeDocument.diskBase().baselineBytes)).toEqual(bytesOf(sjis(`${KAN}\r\n`)));
    codeEdit.currentCodeDocument.updateText(`${A}${KAN}\n`);
    await codeEdit.saveCodeDocument.save();
    expect(host.confirmOverwrite).not.toHaveBeenCalled();
    expect(access.writes).toHaveLength(2);
  });

  it("AT-CEC-59 (INV-112 (1)) should not look at the file on the return to the tab while saving, or without a file handle", async () => {
    const openFile = () => vi.spyOn(access, "openFile");
    const check = () => createDiskCheck(access, oneSave, { currentCodeDocument: codeEdit.currentCodeDocument, documents: { location: null, session: null }, notice: { notifyDiskChanged: vi.fn() } });
    await open(utf8("x\n"), { handle: null });
    const withoutHandle = openFile();
    await check().checkFile();
    expect(withoutHandle).not.toHaveBeenCalled();
    const permission = deferred<string>();
    access = fakeFileAccess({ permission: permission.promise });
    codeEdit = codeInTurn(createCodeEdit(access, dialog as unknown as CodeFileDialog, host as unknown as Parameters<typeof createCodeEdit>[2], oneSave), turn);
    const { handle } = await open(utf8("x\n"));
    const diskCheck = check();
    codeEdit.currentCodeDocument.updateText("y\n");
    const saving = codeEdit.saveCodeDocument.save();
    const looked = openFile();
    await diskCheck.checkFile();
    expect(looked).not.toHaveBeenCalled();
    permission.resolve("granted");
    await saving;
    looked.mockClear();
    await diskCheck.checkFile();
    expect(looked.mock.calls).toEqual([[handle]]);
  });
});
