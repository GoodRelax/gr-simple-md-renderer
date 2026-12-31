import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return {
    ...actual,
    applyTheme: vi.fn(),
    showToast: vi.fn(),
    showActionToast: vi.fn(),
    waitForDOMStability: vi.fn().mockResolvedValue(true),
  };
});
vi.mock("../js/earlyInput.ts", async () => ({
  ...(await vi.importActual("../js/earlyInput.ts")),
  FILE_SYSTEM_HANDLE_SUPPORTED: true,
}));
vi.mock("../js/classes/ModalController.ts", () => ({
  default: { setupModal: vi.fn(), show: vi.fn(), hide: vi.fn() },
}));

import { showActionToast, showToast } from "../js/utils.ts";
import { CONFIG } from "../js/config.ts";
import { setupApp, dropEvent, settle } from "./helpers/appStack.ts";
import { tap, keydown } from "./helpers/editDom.ts";
import { deferred, domError, fakeFileAccess, fakeFileHandle } from "./helpers/fakeFs.ts";
import { withBom } from "./helpers/samples.ts";
import type CodeFileDialog from "../js/classes/CodeFileDialog.ts";
import type { TestApp } from "./helpers/appStack.ts";
import type { FakeFileAccess, FakeFileHandle } from "./helpers/fakeFs.ts";
import { reloadsBy } from "./helpers/codeViewShown.ts";
import { encodeText } from "../js/textWriting.ts";

// Spec: INV-89 (10), INV-44, INV-18, INV-21.
// Why: A Markdown file that is not UTF-8 opened without a word, and the next Save wrote its broken text over the file (RVF-115).

type Bytes = Uint8Array<ArrayBuffer>;
type Answer = Awaited<ReturnType<CodeFileDialog["askOpen"]>>;

const A = "\u3042"; // Why: This is the hiragana a.
const KAN = "\u6F22";
const TEXT = `# Title ${A}\r\n\r\nLine ${KAN}\r\n`;
const BODY = TEXT.replace(/\r\n/g, "\n");
const UTF8_NOTICE = CONFIG.messages.codeEdit.savedMarkdownUtf8;

const encode = (text: string, encoding: string, hasBom = false) => encodeText(text, encoding, hasBom).bytes as Bytes;
const utf8 = (text: string) => new TextEncoder().encode(text) as Bytes;
const answer = (encoding: string): Answer => ({ encoding, lineEndingMode: "\n" });

/** Summary: The bytes shall be UTF-8 text with one byte that no UTF-8 text holds in the place of the mark "@". */
const oneBrokenByte = (text: string) => oneByte(text, 0xff);

/** Summary: The bytes shall be UTF-8 text with the byte in the place of the mark "@". */
function oneByte(text: string, byte: number): Bytes {
  const bytes = utf8(text);
  bytes[bytes.indexOf("@".charCodeAt(0))] = byte;
  return bytes;
}

let app: TestApp;
let access: FakeFileAccess;
let askOpen: ReturnType<typeof vi.fn<CodeFileDialog["askOpen"]>>;
let closeOpen: ReturnType<typeof vi.fn<CodeFileDialog["closeOpen"]>>;

beforeEach(async () => {
  vi.mocked(showToast).mockClear();
  vi.mocked(showActionToast).mockClear();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.spyOn(window, "alert").mockImplementation(() => {});
  askOpen = vi.fn<CodeFileDialog["askOpen"]>(async () => null);
  closeOpen = vi.fn<CodeFileDialog["closeOpen"]>();
  await start(fakeFileAccess());
});

afterEach(() => {
  app.teardown();
  vi.restoreAllMocks();
});

async function start(fileAccess: FakeFileAccess) {
  access = fileAccess;
  app = await setupApp({ fileAccess, codeDialog: { askOpen, closeOpen }, codeEditor: true });
}

function drop(name: string, bytes: Bytes): FakeFileHandle {
  const handle = fakeFileHandle({ name, content: [bytes], calls: access.calls });
  document.dispatchEvent(dropEvent(new File([bytes], name, { lastModified: 1000 }), handle));
  return handle;
}

async function open(name: string, bytes: Bytes): Promise<FakeFileHandle> {
  const handle = drop(name, bytes);
  await settle();
  return handle;
}

async function save() {
  access.writes.length = 0;
  vi.mocked(showToast).mockClear();
  await app.ui.requestSave();
  await settle();
  return { written: access.writes.map(({ text }) => text), toasts: vi.mocked(showToast).mock.calls.map(([message]) => message) };
}

/** Why: Without a handler the rejection would count as unhandled before the save waits for it. */
function canceledPicker() {
  const picker = Promise.reject<FileSystemFileHandle>(domError("AbortError"));
  picker.catch(() => {});
  return picker;
}

/** Summary: The function shall type into the first paragraph, so that the user is asked before the document goes. */
function typeInBlock() {
  keydown(document.body, "e");
  tap(app.block((block) => block.raw.startsWith("Line")).el.firstElementChild as HTMLElement);
  app.blockEditor().value = "Line typed";
  app.blockEditor().dispatchEvent(new Event("input", { bubbles: true }));
}

const shownState = () => ({ body: app.drawing.body.getBody(), name: app.documents.fileName(), html: app.preview.innerHTML });

describe("AT-UI-144 a Markdown file that is not UTF-8 asks for its encoding, and a save never destroys its text (INV-89 (10), INV-44)", () => {
  it("AT-UI-144a should ask in the dialog of code files, without the line endings, and open the file in the encoding that is chosen", async () => {
    askOpen.mockResolvedValue(answer("shift_jis"));
    await open("old.md", encode(TEXT, "shift_jis"));
    expect(askOpen).toHaveBeenCalledTimes(1);
    expect(askOpen.mock.calls[0][0]).toMatchObject({ fileName: "old.md", asksLineEnding: false, decoded: { encoding: "shift_jis", valid: false } });
    expect(app.drawing.body.getBody()).toBe(BODY);
    expect(app.documents.isBodyChanged(app.drawing.body.getBody())).toBe(false);
  });

  it("AT-UI-144b (INV-111) should write the text in UTF-8 with its line endings at the first Save, ask nothing, and say so once", async () => {
    askOpen.mockResolvedValue(answer("shift_jis"));
    const handle = await open("old.md", encode(TEXT, "shift_jis"));
    expect(await save()).toEqual({ written: [TEXT], toasts: [CONFIG.messages.edit.saved("old.md"), UTF8_NOTICE] });
    expect(window.confirm).not.toHaveBeenCalled();
    expect(handle.state.content).toEqual([TEXT]);
    expect(await save()).toEqual({ written: [TEXT], toasts: [CONFIG.messages.edit.saved("old.md")] });
  });

  it("AT-UI-144c should open the file in the encoding that the user chose, also when it is not the guessed one", async () => {
    askOpen.mockResolvedValue(answer("euc-jp"));
    await open("old.md", encode(`${A}\n`, "shift_jis"));
    expect(app.drawing.body.getBody()).toBe(new TextDecoder("euc-jp").decode(encode(`${A}\n`, "shift_jis")));
  });

  it("AT-UI-144d should ask for a file with one broken byte, and change only that byte when the user chooses UTF-8", async () => {
    askOpen.mockResolvedValue(answer("utf-8"));
    await open("old.md", oneBrokenByte(`# ${A}\n\nx@y ${KAN}\n`));
    expect(askOpen).toHaveBeenCalledTimes(1);
    expect(app.drawing.body.getBody()).toBe(`# ${A}\n\nx\uFFFDy ${KAN}\n`);
  });

  it.each(["utf-16le", "utf-16be"])("AT-UI-144e should ask for a file in %s with a BOM, and save it in UTF-8 with no BOM", async (encoding) => {
    askOpen.mockResolvedValue(answer(encoding));
    await open("old.md", encode(TEXT, encoding, true));
    expect(askOpen.mock.calls[0][0].decoded).toMatchObject({ encoding, hasBom: true, valid: false });
    expect(await save()).toEqual({ written: [TEXT], toasts: [CONFIG.messages.edit.saved("old.md"), UTF8_NOTICE] });
  });

  it.each([
    ["UTF-8", utf8(TEXT), TEXT],
    ["UTF-8 with a BOM", withBom(TEXT), `\uFEFF${TEXT}`],
    ["UTF-8 with mixed line endings", utf8("a\r\nb\r\nc\n"), "a\r\nb\r\nc\r\n"],
    ["no bytes", utf8(""), ""],
  ])("AT-UI-144f should ask nothing for a file with %s, and write it back at Save", async (_name, bytes, written) => {
    await open("old.md", bytes);
    expect(await save()).toEqual({ written: [written], toasts: [CONFIG.messages.edit.saved("old.md")] });
    expect(askOpen).not.toHaveBeenCalled();
  });

  it("AT-UI-144g (INV-21) should change nothing and ask nothing more when the user closes the dialog of a drop", async () => {
    await open("first.md", utf8(BODY));
    typeInBlock();
    const before = shownState();
    await open("other.md", encode(TEXT, "shift_jis"));
    expect(askOpen).toHaveBeenCalledTimes(1);
    expect(shownState()).toEqual(before);
    expect(window.confirm).not.toHaveBeenCalled();
    expect(window.alert).not.toHaveBeenCalled();
    expect(showToast).not.toHaveBeenCalled();
  });

  it("AT-UI-144h (INV-21) should ask for the encoding at a Reload too, change nothing when the dialog is closed, and take the file in the encoding that is chosen", async () => {
    const handle = await open("old.md", utf8(BODY));
    const before = shownState();
    handle.state.content = [encode(`# New ${KAN}\n`, "shift_jis")];
    app.elements.reloadBtn.click();
    await settle();
    expect(askOpen.mock.calls[0][0]).toMatchObject({ fileName: "old.md", asksLineEnding: false });
    expect(shownState()).toEqual(before);
    expect(showToast).not.toHaveBeenCalled();
    askOpen.mockResolvedValue(answer("shift_jis"));
    app.elements.reloadBtn.click();
    await settle();
    expect(app.drawing.body.getBody()).toBe(`# New ${KAN}\n`);
    expect((await save()).toasts).toEqual([CONFIG.messages.edit.saved("old.md"), UTF8_NOTICE]);
  });

  it("AT-UI-144m (INV-89 (10-j)) should read the file at a Reload in the encoding that was chosen before, ask only when it cannot, and take a file that became UTF-8 as UTF-8", async () => {
    askOpen.mockResolvedValueOnce(answer("shift_jis"));
    const handle = await open("old.md", encode(TEXT, "shift_jis"));
    const reload = async (bytes: Bytes) => {
      askOpen.mockClear();
      handle.state.content = [bytes];
      app.elements.reloadBtn.click();
      await settle();
      return [app.drawing.body.getBody(), askOpen.mock.calls.length];
    };
    expect(await reload(encode(`# New ${KAN}\n`, "shift_jis"))).toEqual([`# New ${KAN}\n`, 0]);
    expect(await reload(encode(`# New ${KAN}\n`, "utf-16le", true))).toEqual([`# New ${KAN}\n`, 1]);
    const both = `# Now ${A}\u3044\n`; // Why: Its UTF-8 bytes can be read as Shift_JIS too, as other characters.
    expect(await reload(utf8(both))).toEqual([both, 0]);
    expect((await save()).toasts).toEqual([CONFIG.messages.edit.saved("old.md")]);
  });

  it.each([
    ["utf-16le", true, "utf-16be", true],
    ["utf-16le", true, "euc-jp", false],
    ["utf-16le", true, "shift_jis", false],
    ["shift_jis", false, "euc-jp", false],
    ["euc-jp", false, "shift_jis", false],
    ["shift_jis", false, "utf-16le", true],
    ["shift_jis", false, "utf-16be", true],
  ])("AT-UI-144q (INV-89 (10-j)) should ask at a Reload of a document that was read in %s (BOM %s) when the file is %s (BOM %s) now", async (before, hadBom, now, hasBom) => {
    const text = `# ${KAN}\n${"x".repeat(8)}\n`; // Why: Its length is even in Shift_JIS, so UTF-16 can read it, and Shift_JIS can read it in EUC-JP, both as other characters.
    askOpen.mockResolvedValueOnce(answer(before));
    const handle = await open("old.md", encode(text, before, hadBom));
    askOpen.mockClear();
    askOpen.mockResolvedValueOnce(answer(now));
    handle.state.content = [encode(`${text}y\n`, now, hasBom)];
    app.elements.reloadBtn.click();
    await settle();
    expect(askOpen).toHaveBeenCalledTimes(1);
    expect(app.drawing.body.getBody()).toBe(`${text}y\n`);
  });

  it("AT-UI-144r (INV-89 (10-j)) should ask nothing at a Reload of a UTF-16 file whose BOM names the encoding it was read in", async () => {
    askOpen.mockResolvedValueOnce(answer("utf-16be"));
    const handle = await open("old.md", encode(TEXT, "utf-16be", true));
    handle.state.content = [encode(`# New ${KAN}\n`, "utf-16be", true)];
    app.elements.reloadBtn.click();
    await settle();
    expect(askOpen).toHaveBeenCalledTimes(1);
    expect(app.drawing.body.getBody()).toBe(`# New ${KAN}\n`);
  });

  it.each([
    ["half-width katakana in EUC-JP, which Shift_JIS reads as kanji", encode(`# ${KAN}\n`, "shift_jis"), Uint8Array.from([0x8e, 0xb1, 0x8e, 0xb2, 0x0a]) as Bytes, "\uff71\uff72\n", 1],
    ["the bytes of before, which Shift_JIS cannot read whole", oneBrokenByte("x@y\n"), oneBrokenByte("x@y\n"), "x\uFFFDy\n", 0],
  ])("AT-UI-144s (INV-89 (10-j)) should decide as for a code file whether to ask at a Reload of a document read in Shift_JIS when the file holds %s", async (_name, before, now, body, asked) => {
    askOpen.mockResolvedValueOnce(answer("shift_jis"));
    const handle = await open("old.md", before);
    askOpen.mockClear();
    askOpen.mockResolvedValueOnce(answer("euc-jp"));
    handle.state.content = [now];
    app.elements.reloadBtn.click();
    await settle();
    expect([askOpen.mock.calls.length, app.drawing.body.getBody()]).toEqual([asked, body]);
  });

  it("AT-UI-144i (INV-21) should keep the other document when it came while the dialog of a Reload was open", async () => {
    const handle = await open("old.md", utf8(BODY));
    const asked = deferred<Answer>();
    askOpen.mockReturnValueOnce(asked.promise);
    handle.state.content = [encode(`# New ${KAN}\n`, "shift_jis")];
    app.elements.reloadBtn.click();
    await settle();
    await open("other.md", utf8("# Other\n"));
    asked.resolve(answer("shift_jis"));
    await settle();
    expect([app.documents.fileName(), app.drawing.body.getBody()]).toEqual(["other.md", "# Other\n"]);
  });

  it("AT-UI-144t (INV-21, INV-89 (10-j)) should ask nothing at a Reload, and tell that it stopped, when another document came while the file was read", async () => {
    const handle = await open("old.md", utf8(BODY));
    handle.state.content = [encode(`# New ${KAN}\n`, "shift_jis")];
    const readFile = app.documents.readFile.bind(app.documents);
    vi.spyOn(app.documents, "readFile").mockImplementationOnce(async (...args) => {
      const read = await readFile(...args);
      await open("other.md", utf8("# Other\n"));
      return read;
    });
    app.elements.reloadBtn.click();
    await settle();
    await settle();
    expect(askOpen).not.toHaveBeenCalled();
    expect(vi.mocked(showToast).mock.calls.map(([message]) => message)).toEqual([CONFIG.messages.edit.reloadCanceled]);
    expect([app.documents.fileName(), app.drawing.body.getBody()]).toEqual(["other.md", "# Other\n"]);
  });

  it("AT-UI-144j (INV-81, INV-105) should ask the same for a file that came before the core ran or from the launcher", async () => {
    askOpen.mockResolvedValue(answer("shift_jis"));
    const file = new File([encode(TEXT, "shift_jis")], "old.md", { lastModified: 1000 });
    await app.ui.receiveEarlyInput({ kind: "drop", file, handlePromise: null, launchPath: "C:\\docs\\old.md" });
    await settle();
    expect(askOpen).toHaveBeenCalledTimes(1);
    expect(app.drawing.body.getBody()).toBe(BODY);
  });

  it("AT-UI-144k (INV-18 (5)) should refuse a text that holds U+0000 in the encoding that is chosen, and change nothing", async () => {
    await open("first.md", utf8(BODY));
    const before = shownState();
    askOpen.mockResolvedValue(answer("utf-8"));
    await open("other.md", encode(TEXT, "utf-16le", true));
    expect(askOpen).toHaveBeenCalledTimes(1);
    expect(vi.mocked(window.alert).mock.calls).toEqual([[CONFIG.fileDrop.messages.binaryFile]]);
    expect(shownState()).toEqual(before);
  });

  it("AT-UI-144n (INV-89 (3-c)) should close the dialog of an old file when another file that needs no question opens", async () => {
    askOpen.mockReturnValueOnce(new Promise(() => {}));
    await open("old.md", encode(TEXT, "shift_jis"));
    expect(closeOpen).not.toHaveBeenCalled();
    await open("other.md", utf8("# Other\n"));
    expect(closeOpen).toHaveBeenCalledTimes(1);
    expect(app.drawing.body.getBody()).toBe("# Other\n");
  });

  it.each([
    ["the write failed", () => fakeFileAccess({ writeError: new Error("NoModificationAllowedError") }), () => app.ui.requestSave()],
    ["the user canceled the save dialog", () => fakeFileAccess({ picker: canceledPicker() }), () => app.ui.requestSaveAs()],
  ])("AT-UI-144o (INV-89 (10-f)) should not say that the file is UTF-8 when %s, and say it at the next Save", async (_name, makeAccess, act) => {
    app.teardown();
    askOpen.mockResolvedValue(answer("shift_jis"));
    await start(makeAccess());
    await open("old.md", encode(TEXT, "shift_jis"));
    await act();
    await settle();
    expect(vi.mocked(showToast).mock.calls.map(([message]) => message)).not.toContain(UTF8_NOTICE);
    access.writeFile = fakeFileAccess().writeFile;
    expect((await save()).toasts).toContain(UTF8_NOTICE);
  });

  it("AT-UI-144p (INV-108, INV-89 (10-h)) should say it at the [Download] of the toast too", async () => {
    app.teardown();
    askOpen.mockResolvedValue(answer("shift_jis"));
    await start(fakeFileAccess({ picker: canceledPicker() }));
    await open("old.md", encode(TEXT, "shift_jis"));
    await app.ui.requestSaveAs();
    await settle();
    const [, , download] = vi.mocked(showActionToast).mock.calls[0];
    download();
    expect(vi.mocked(showToast).mock.calls.map(([message]) => message)).toEqual([CONFIG.messages.edit.downloadStarted("old.md"), UTF8_NOTICE]);
  });

  it("AT-UI-144l (INV-79) should say that the file was made UTF-8 at a download too", async () => {
    app.teardown();
    askOpen.mockResolvedValue(answer("shift_jis"));
    await start(fakeFileAccess({ canWrite: false }));
    await open("old.md", encode(TEXT, "shift_jis"));
    expect((await save()).toasts).toContain(UTF8_NOTICE);
    expect(access.downloads).toEqual([{ name: "old.md", text: TEXT }]);
  });
});

describe("AT-UI-143 a file that could not be read whole asks once before the first Save over it (INV-89 (11))", () => {
  const LOSSY = CONFIG.messages.edit.lossyWrite;
  const KINDS = [
    ["a Markdown file", "old.md", `# ${A}\n\nx@y\n`, `# ${A}\n\nx\uFFFDy\n`],
    ["a code file", "old.js", `// ${A}\nx@y\n`, `// ${A}\nx\uFFFDy\n`],
  ] as const;
  const writtenText = (part: string | Uint8Array) => (typeof part === "string" ? part : new TextDecoder().decode(part));
  const questions = () => vi.mocked(window.confirm).mock.calls.map(([question]) => question);
  const texts = async () => (await save()).written.map(writtenText);

  beforeEach(() => void askOpen.mockResolvedValue(answer("utf-8")));

  it.each(KINDS)("AT-UI-143a should write nothing to %s when the user cancels, ask again, and ask no more after the user agreed", async (_name, file, text, body) => {
    await open(file, oneBrokenByte(text));
    vi.mocked(window.confirm).mockReturnValue(false);
    expect(await texts()).toEqual([]);
    expect(app.documents.isSaving() || app.documents.isSaving()).toBe(false);
    vi.mocked(window.confirm).mockReturnValue(true);
    expect(await texts()).toEqual([body]);
    expect(await texts()).toEqual([body]);
    expect(questions()).toEqual([LOSSY, LOSSY]);
  });

  it.each(KINDS)("AT-UI-143b should ask nothing at Save as of %s, and nothing for the new file", async (_name, file, text, body) => {
    app.teardown();
    await start(fakeFileAccess({ picker: Promise.resolve(fakeFileHandle({ name: `copy${file.slice(3)}` })) }));
    await open(file, oneBrokenByte(text));
    await app.ui.requestSaveAs();
    await settle();
    expect(access.writes.map(({ text: written }) => writtenText(written))).toEqual([body]);
    expect(await texts()).toEqual([body]);
    expect(questions()).toEqual([]);
  });

  it.each(KINDS)("AT-UI-143c should ask for %s with no handle before the save dialog, which can choose the same file, and not at a download", async (_name, file, text) => {
    const bytes = oneBrokenByte(text);
    const openLaunched = async () => {
      await app.ui.receiveEarlyInput({ kind: "drop", file: new File([bytes], file), handlePromise: null, launchPath: `D:\\${file}` });
      await settle();
    };
    await openLaunched();
    vi.mocked(window.confirm).mockReturnValue(false);
    await save();
    expect(questions()).toEqual([LOSSY]);
    expect(access.calls.filter((call) => call.startsWith("startSavePicker"))).toEqual([]);
    app.teardown();
    vi.mocked(window.confirm).mockClear();
    await start(fakeFileAccess({ canWrite: false }));
    await openLaunched();
    await save();
    expect([questions(), access.downloads.length]).toEqual([[], 1]);
  });

  it.each(KINDS)("AT-UI-143d should take the mark from %s as it is read at a Reload", async (_name, file, text) => {
    const handle = await open(file, utf8(text));
    app.sourceFileRenderer.reload.mockImplementation(reloadsBy(async (_handle, _isCurrent, readText) => {
      const read = await readText(await handle.getFile());
      return read === null ? null : { fileName: file, fileSize: 1, lineCount: 1, language: "javascript", updatedAtStr: "" };
    }));
    const reload = async (bytes: Bytes) => {
      handle.state.content = [bytes];
      app.elements.reloadBtn.click();
      await settle();
      vi.mocked(window.confirm).mockClear();
      await save();
      return questions();
    };
    expect(await reload(oneBrokenByte(text))).toEqual([LOSSY]);
    expect(await reload(utf8(text))).toEqual([]);
  });

  it.each(KINDS)("AT-UI-143f should ask no second time for %s when the write failed after the user agreed", async (_name, file, text, body) => {
    app.teardown();
    await start(fakeFileAccess({ writeError: new Error("NoModificationAllowedError") }));
    await open(file, oneBrokenByte(text));
    expect(await texts()).toEqual([]);
    access.writeFile = fakeFileAccess().writeFile;
    expect(await texts()).toEqual([body]);
    expect(questions()).toEqual([LOSSY]);
  });

  it("AT-UI-143g should ask for a file with a byte that the decoder passes on as a control character", async () => {
    askOpen.mockResolvedValue(answer("euc-jp")); // Why: Node passes 0x80 on in EUC-JP.
    await open("old.md", oneByte("Tea: @ 5\n", 0x80));
    expect(await texts()).toEqual(["Tea: \u0080 5\n"]);
    expect(questions()).toEqual([LOSSY]);
  });

  it("AT-UI-143e should ask nothing for a file that was read whole in another encoding, or that holds U+FFFD itself", async () => {
    askOpen.mockResolvedValue(answer("shift_jis"));
    await open("old.md", encode(TEXT, "shift_jis"));
    await save();
    await open("mark.md", utf8("a\uFFFDb\n"));
    await save();
    expect(questions()).toEqual([]);
  });
});
