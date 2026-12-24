import { describe, it, expect, vi, beforeEach, afterEach, onTestFinished } from "vitest";

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return {
    ...actual,
    applyTheme: vi.fn(),
    showToast: vi.fn(),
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

import { showToast } from "../js/utils.ts";
import { CONFIG } from "../js/config.ts";
import { formatDateTime } from "../js/textTransforms.ts";
import MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";
import { setupApp, dropEvent, settle } from "./helpers/appStack.ts";
import { keydown, tap } from "./helpers/editDom.ts";
import { deferred, fakeFileAccess } from "./helpers/fakeFs.ts";
import type CodeFileDialog from "../js/classes/CodeFileDialog.ts";
import type { TestApp } from "./helpers/appStack.ts";
import type { CodeViewMeta } from "../js/renderingPorts.ts";

let app: TestApp;
let askOpen: ReturnType<typeof vi.fn<CodeFileDialog["askOpen"]>>;
let closeOpen: ReturnType<typeof vi.fn<CodeFileDialog["closeOpen"]>>;

beforeEach(async () => {
  vi.mocked(showToast).mockClear();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.spyOn(window, "alert").mockImplementation(() => {});
  askOpen = vi.fn<CodeFileDialog["askOpen"]>(async () => null);
  closeOpen = vi.fn<CodeFileDialog["closeOpen"]>();
  app = await setupApp({ fileAccess: fakeFileAccess(), codeDialog: { askOpen, closeOpen }, codeEditor: true, withSearch: true });
});

afterEach(() => {
  app.teardown();
  vi.restoreAllMocks();
});

const utf8 = (text: string) => new TextEncoder().encode(text) as Uint8Array<ArrayBuffer>;

async function drop(name: string, bytes: Uint8Array<ArrayBuffer>) {
  document.dispatchEvent(dropEvent(new File([bytes], name, { lastModified: 1000 })));
  await settle();
}

/** Summary: The function shall drop a file that is not read before finish() (a file that lies in the cloud only), or whose reading fails. */
function dropSlow(name: string, bytes: Uint8Array<ArrayBuffer>) {
  const file = new File([bytes], name, { lastModified: 1000 });
  let end: { finish: () => void; fail: () => void };
  const read = new Promise<ArrayBuffer>((resolve, reject) => (end = { finish: () => resolve(bytes.buffer), fail: () => reject(new Error("NotReadableError")) }));
  file.arrayBuffer = () => read;
  document.dispatchEvent(dropEvent(file));
  return { finish: async () => { end.finish(); await settle(); }, fail: async () => { end.fail(); await settle(); } };
}

/** Summary: The function shall put a dialog in the place of the fake one that shows one question at a time, as CodeFileDialog does, and return what the user sees and does there. */
function showQuestions() {
  let open: { fileName: string; answer: (encoding: string | null) => void } | null = null;
  askOpen.mockImplementation(({ fileName }) => {
    open?.answer(null);
    return new Promise((resolve) => {
      open = { fileName, answer: (encoding) => { open = null; resolve(encoding === null ? null : { encoding, lineEndingMode: "\n" }); } };
    });
  });
  closeOpen.mockImplementation(() => open?.answer(null));
  return {
    asked: () => open?.fileName ?? null,
    answer: async (encoding: string | null) => { open?.answer(encoding); await settle(); },
  };
}

async function paste(text: string) {
  const event = Object.assign(new Event("paste", { bubbles: true, cancelable: true }), { clipboardData: { getData: () => text } });
  document.dispatchEvent(event);
  await settle();
}

const shown = () => ({ view: document.body.className, name: app.documents.fileName(), body: app.orchestrator.getBody(), code: app.codeEdit.hasDocument() ? app.codeEdit.currentText() : null });

describe("AT-UI-146 what the user asked for last stays, also when a file dropped before it arrives later (INV-21 (16))", () => {
  const LATER: [name: string, act: () => Promise<void>][] = [
    ["a .md that was dropped", () => drop("later.md", utf8("# Later\n"))],
    ["a code file that was dropped", () => drop("later.js", utf8("let later = 1;\n"))],
    ["a pasted text", () => paste("# Pasted\n")],
    ["an empty document", async () => { app.elements.editBtn.click(); await settle(); }],
    ["the start screen after [Clear]", async () => { app.elements.clearBtn.click(); await settle(); }],
  ];
  const SLOW: [name: string, bytes: Uint8Array<ArrayBuffer>][] = [["slow.md", utf8("# Slow\n")], ["slow.js", utf8("let slow = 1;\n")], ["sjis.md", Uint8Array.from([0x82, 0xa0])]];

  it.each(LATER.flatMap(([name, act]) => SLOW.map(([file, bytes]) => [name, file, bytes, act] as const)))("AT-UI-146a should keep %s, with no question and no word, when %s arrives after it", async (_name, file, bytes, act) => {
    const slow = dropSlow(file, bytes);
    await act();
    const before = shown();
    await slow.finish();
    expect(shown()).toEqual(before);
    expect(askOpen).not.toHaveBeenCalled();
    expect([vi.mocked(window.alert).mock.calls, vi.mocked(window.confirm).mock.calls, vi.mocked(showToast).mock.calls]).toEqual([[], [], []]);
  });

  it("AT-UI-146b should say nothing when a file that came too late could not be read", async () => {
    const slow = dropSlow("slow.md", utf8("# Slow\n"));
    await drop("later.md", utf8("# Later\n"));
    await slow.fail();
    expect(window.alert).not.toHaveBeenCalled();
  });

  it("AT-UI-146c should open the slow file when the drop after it was refused", async () => {
    const slow = dropSlow("slow.md", utf8("# Slow\n"));
    await drop("tool.exe", utf8("MZ"));
    await slow.finish();
    expect(app.orchestrator.getBody()).toBe("# Slow\n");
  });

  it("AT-UI-146d should let a file go whose handle comes only after a later file opened", async () => {
    const handle = deferred<FileSystemHandle | null>();
    const event = dropEvent(new File(["# Slow\n"], "slow.md", { lastModified: 1000 }));
    Object.assign((event as unknown as DragEvent).dataTransfer?.items[0] as DataTransferItem, { getAsFileSystemHandle: () => handle.promise });
    document.dispatchEvent(event);
    await settle();
    await drop("later.md", utf8("# Later\n"));
    handle.resolve(null);
    await settle();
    expect(app.orchestrator.getBody()).toBe("# Later\n");
  });

  it("AT-UI-146e should open the slow file when the document of the drop after it could not be made", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const slow = dropSlow("slow.md", utf8("# Slow\n"));
    vi.spyOn(MarkdownBlockModel, "fromBody").mockImplementationOnce(() => {
      throw new Error("mistake in the program");
    });
    await drop("later.md", utf8("# Later\n"));
    expect(app.documents.hasSession()).toBe(false);
    await slow.finish();
    expect(app.orchestrator.getBody()).toBe("# Slow\n");
  });

  it("AT-UI-146g (11-m) should open the slow file in the theme pressed for it when a [Clear] after that failed and kept the document", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const slow = dropSlow("slow.md", utf8("# Slow\n"));
    keydown(document.body, "l");
    onTestFinished(() => void vi.unstubAllGlobals());
    vi.stubGlobal("matchMedia", () => { throw new Error("mistake in the program"); });
    app.elements.clearBtn.click();
    await settle();
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    await slow.finish();
    expect([app.orchestrator.getBody(), app.state.currentThemeState]).toEqual(["# Slow\n", "light"]);
  });

  it("AT-UI-146f should open two files in the order of the drops when the first arrives first", async () => {
    const first = dropSlow("first.md", utf8("# First\n"));
    const second = dropSlow("second.md", utf8("# Second\n"));
    await first.finish();
    expect(app.orchestrator.getBody()).toBe("# First\n");
    await second.finish();
    expect(app.orchestrator.getBody()).toBe("# Second\n");
  });
});

describe("AT-UI-145 a file dropped before never takes the place of the question or the reading of a later one (INV-21 (16), INV-89 (3))", () => {
  const SJIS = Uint8Array.from([0x82, 0xa0]);
  const OLDER: [name: string, bytes: Uint8Array<ArrayBuffer>][] = [["older.md", utf8("# Older\n")], ["older.js", utf8("let older = 1;\n")], ["asks.md", SJIS], ["asks.js", SJIS]];
  const pairs = OLDER.flatMap(([name, bytes]) => ["later.md", "later.js"].map((later) => [name, later, bytes] as const));
  const nameShown = () => (app.codeEdit.hasDocument() ? app.codeEdit.fileName() : app.documents.hasSession() ? app.documents.fileName() : null);

  it.each(pairs)("AT-UI-145a should keep the question when %s arrives while %s asks, and let the older file go once the later one is open", async (name, later, bytes) => {
    const dialog = showQuestions();
    const older = dropSlow(name, bytes);
    await drop(later, SJIS);
    await older.finish();
    expect([dialog.asked(), nameShown()]).toEqual([later, null]);
    await dialog.answer("shift_jis");
    expect([dialog.asked(), nameShown(), askOpen.mock.calls.length]).toEqual([null, later, 1]);
    expect([vi.mocked(window.alert).mock.calls, vi.mocked(window.confirm).mock.calls]).toEqual([[], []]);
  });

  it.each(pairs)("AT-UI-145b should go on with %s when the user closes the question of %s", async (name, later, bytes) => {
    const dialog = showQuestions();
    const older = dropSlow(name, bytes);
    await drop(later, SJIS);
    await older.finish();
    await dialog.answer(null);
    if (bytes === SJIS) {
      expect([dialog.asked(), nameShown()]).toEqual([name, null]);
      await dialog.answer("shift_jis");
    }
    expect([dialog.asked(), nameShown()]).toEqual([null, name]);
  });

  it("AT-UI-145c should close the question of a file when a text is pasted after it", async () => {
    const dialog = showQuestions();
    await drop("later.md", SJIS);
    await paste("# Pasted\n");
    expect([dialog.asked(), app.orchestrator.getBody()]).toEqual([null, "# Pasted\n"]);
  });

  it("AT-UI-145g should keep the question of a file while a file dropped after it is refused and the one before it arrives", async () => {
    const dialog = showQuestions();
    const older = dropSlow("older.md", utf8("# Older\n"));
    await drop("later.md", SJIS);
    await drop("binary.js", utf8("a\u0000b"));
    expect(vi.mocked(window.alert)).toHaveBeenCalledTimes(1);
    await older.finish();
    expect([dialog.asked(), nameShown()]).toEqual(["later.md", null]);
    await dialog.answer("shift_jis");
    expect(nameShown()).toBe("later.md");
  });

  it("AT-UI-145h should let a file wait on when a file dropped later still asks after the question it waited for", async () => {
    const dialog = showQuestions();
    const older = dropSlow("older.md", utf8("# Older\n"));
    await drop("middle.md", SJIS);
    await older.finish();
    await drop("later.md", SJIS);
    expect([dialog.asked(), nameShown()]).toEqual(["later.md", null]);
    await dialog.answer("shift_jis");
    expect(nameShown()).toBe("later.md");
  });

  /** Summary: The function shall drop a code file and return what makes its drawing fail. */
  async function dropUndrawn() {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const drawing = deferred<CodeViewMeta | null>();
    app.sourceFileRenderer.render.mockImplementationOnce(() => drawing.promise);
    await drop("first.js", utf8("let first = 1;\n"));
    return async () => { drawing.reject(new Error("NotReadableError")); await settle(); };
  }

  it("AT-UI-145d should open a later file that is still read when the file before it cannot be drawn, in the theme that the user pressed for it", async () => {
    const fail = await dropUndrawn();
    const later = dropSlow("later.md", utf8("# Later\n"));
    keydown(document.body, "d");
    await fail();
    expect([nameShown(), vi.mocked(window.alert).mock.calls]).toEqual([null, [[CONFIG.fileDrop.messages.readError]]]);
    await later.finish();
    expect([nameShown(), app.state.currentThemeState]).toEqual(["later.md", "dark"]);
  });

  it("AT-UI-145e should keep the question of a later file when the file before it cannot be drawn", async () => {
    const dialog = showQuestions();
    const fail = await dropUndrawn();
    await drop("later.md", SJIS);
    await fail();
    expect(dialog.asked()).toBe("later.md");
    await dialog.answer("shift_jis");
    expect(nameShown()).toBe("later.md");
  });

  it.each(["later.md", "later.js"])("AT-UI-145f should keep %s, with no word, when the file before it cannot be drawn after all", async (name) => {
    const fail = await dropUndrawn();
    await drop(name, utf8("let later = 1;\n"));
    const before = shown();
    await fail();
    expect(shown()).toEqual(before);
    expect(nameShown()).toBe(name);
    expect(window.alert).not.toHaveBeenCalled();
  });
});

describe("AT-UI-147 the document changes once for each opening (INV-55 (3), 5.14.11)", () => {
  it.each([
    ["a .md", () => drop("new.md", utf8("# New\n"))],
    ["[Clear]", async () => { app.elements.clearBtn.click(); await settle(); }],
  ])("AT-UI-147a should end the code document in one step at %s", async (_name, act) => {
    await drop("a.js", utf8("let a = 1;\n"));
    const take = vi.spyOn(app.codeEdit, "takeDocument");
    await act();
    expect(take).toHaveBeenCalledTimes(1);
    expect([app.codeEdit.hasDocument(), app.codeEdit.isEditing()]).toEqual([false, false]);
  });
});

describe("AT-UI-148 the time of the file in the file information (INV-89 (5), INV-104 (1-d))", () => {
  const openLaunched = async (lastModified: number | null) => {
    const file = new File(["let a = 1;\n"], "a.js");
    await app.ui.receiveEarlyInput({ kind: "drop", file, handlePromise: null, launchPath: "D:\\a.js", lastModified });
    await settle();
  };

  it("AT-UI-148a should show the time that the launcher gave", async () => {
    await openLaunched(1000);
    expect(app.elements.fileInfo.textContent).toContain(`Updated: ${formatDateTime(1000)}`);
  });

  it("AT-UI-148b should show unknown when the launcher gave none, also after the colors came later", async () => {
    await openLaunched(null);
    const unknown = `Updated: ${CONFIG.messages.edit.saveConflict.unknownTime}`;
    expect(app.elements.fileInfo.textContent).toContain(unknown);
    const metadata: CodeViewMeta = { fileName: "a.js", fileSize: 11, lineCount: 1, language: "javascript", updatedAtStr: "2025-01-01 00:00:00" };
    app.ui.onCodeViewRecolored(metadata);
    expect(app.elements.fileInfo.textContent).toContain(unknown);
  });
});

describe("AT-UI-142 text can be dragged into the text fields of the page (INV-21 (17))", () => {
  function isStopped(type: string, target: EventTarget, types: string[]) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", { value: { types, files: [], items: [] } });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  }

  it.each(["dragover", "drop"])("AT-UI-142a should leave a %s of text over a text field to the browser, and stop one of a file or over the rest of the page", async (type) => {
    const find = document.getElementById("findInput") as HTMLInputElement;
    /** Summary: The test shall see that the browser gets a text over the field, and no file. */
    const expectLeft = (field: HTMLElement) => expect([isStopped(type, field, ["text/plain"]), isStopped(type, field, ["Files"])]).toEqual([false, true]);
    expectLeft(app.elements.editor);
    expectLeft(find);
    await drop("a.js", utf8("let a = 1;\n"));
    keydown(document.body, "e");
    expectLeft(app.preview.querySelector("textarea.code-edit-input") as HTMLElement);
    expect(isStopped(type, app.preview, ["text/uri-list", "text/plain"])).toBe(true);
  });

  it.each(["dragover", "drop"])("AT-UI-142c should stop a %s of text over the top box while a block is edited, and leave one over the block editor to the browser", async (type) => {
    await drop("a.md", utf8("first second\n"));
    const overBox = () => isStopped(type, app.elements.editor, ["text/plain"]);
    expect(overBox()).toBe(false);
    keydown(document.body, "e");
    tap(app.preview.querySelector("p") as HTMLElement);
    await settle();
    expect([overBox(), isStopped(type, app.blockEditor(), ["text/plain"])]).toEqual([true, false]);
  });

  it.each(["dragover", "drop"])("AT-UI-142b should stop a %s of a link over a text field that takes no text now", async (type) => {
    await drop("a.js", utf8("let a = 1;\n"));
    const readOnly = app.elements.editor;
    const disabled = document.getElementById("replaceInput") as HTMLInputElement;
    expect([readOnly.readOnly, disabled.disabled]).toEqual([true, true]);
    expect([readOnly, disabled].map((field) => isStopped(type, field, ["text/uri-list", "text/plain"]))).toEqual([true, true]);
  });
});
