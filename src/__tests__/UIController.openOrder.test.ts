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
import QuestionReplaced from "../js/classes/QuestionReplaced.ts";
import { setupApp, dropEvent, settle } from "./helpers/appStack.ts";
import { keydown, tap } from "./helpers/editDom.ts";
import { deferred, fakeFileAccess, fakeFileHandle } from "./helpers/fakeFs.ts";
import type CodeFileDialog from "../js/classes/CodeFileDialog.ts";
import type { TestApp } from "./helpers/appStack.ts";
import type { FakeFileHandle } from "./helpers/fakeFs.ts";
import { reloadsBy, rendersBy } from "./helpers/codeViewShown.ts";
import type { CodeDrawingPort, CodeViewMeta } from "../js/renderingPorts.ts";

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

async function drop(name: string, bytes: Uint8Array<ArrayBuffer>, handle: FakeFileHandle | null = null) {
  document.dispatchEvent(dropEvent(new File([bytes], name, { lastModified: 1000 }), handle));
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

/** Summary: The function shall drop a file whose handle comes only when the test gives it. */
function dropLateHandle(name: string, text: string) {
  const handle = deferred<FileSystemHandle | null>();
  const event = dropEvent(new File([text], name, { lastModified: 1000 }));
  Object.assign((event as unknown as DragEvent).dataTransfer?.items[0] as DataTransferItem, { getAsFileSystemHandle: () => handle.promise });
  document.dispatchEvent(event);
  return handle;
}

/** Summary: The function shall put a dialog in the place of the fake one that shows one question at a time, as CodeFileDialog does, and return what the user sees and does there. */
function showQuestions() {
  let open: { fileName: string; replace: () => void; answer: (encoding: string | null) => void } | null = null;
  askOpen.mockImplementation(({ fileName }) => {
    open?.replace();
    return new Promise((resolve, reject) => {
      open = { fileName, replace: () => reject(new QuestionReplaced()), answer: (encoding) => { open = null; resolve(encoding === null ? null : { encoding, lineEndingMode: "\n" }); } };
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

const shown = () => ({ view: document.body.className, name: app.documents.fileName(), body: app.drawing.body.getBody(), code: (app.codeEdit.currentCodeDocument.document !== null) ? app.codeEdit.currentCodeDocument.currentText() : null });

describe("AT-UI-146 what the user asked for last stays, also when a file dropped before it arrives later (INV-21 (16))", () => {
  const LATER: [name: string, act: () => Promise<void>][] = [
    ["a .md that was dropped", () => drop("later.md", utf8("# Later\n"))],
    ["a code file that was dropped", () => drop("later.js", utf8("let later = 1;\n"))],
    ["a pasted text", () => paste("# Pasted\n")],
    ["an empty document", async () => { app.elements.editBtn.click(); await settle(); }],
    ["the initial state after [Clear]", async () => { app.elements.clearBtn.click(); await settle(); }],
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
    expect(app.drawing.body.getBody()).toBe("# Slow\n");
  });

  it("AT-UI-146d should let a file go whose handle comes only after a later file opened", async () => {
    const handle = dropLateHandle("slow.md", "# Slow\n");
    await settle();
    await drop("later.md", utf8("# Later\n"));
    handle.resolve(null);
    await settle();
    expect(app.drawing.body.getBody()).toBe("# Later\n");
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
    expect(app.drawing.body.getBody()).toBe("# Slow\n");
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
    expect([app.drawing.body.getBody(), app.state.currentThemeState]).toEqual(["# Slow\n", "light"]);
  });

  it("AT-UI-146f should open two files in the order of the drops when the first arrives first", async () => {
    const first = dropSlow("first.md", utf8("# First\n"));
    const second = dropSlow("second.md", utf8("# Second\n"));
    await first.finish();
    expect(app.drawing.body.getBody()).toBe("# First\n");
    await second.finish();
    expect(app.drawing.body.getBody()).toBe("# Second\n");
  });
});

describe("AT-UI-145 a file dropped before never takes the place of the question or the reading of a later one (INV-21 (16), INV-89 (3))", () => {
  const SJIS = Uint8Array.from([0x82, 0xa0]);
  const OLDER: [name: string, bytes: Uint8Array<ArrayBuffer>][] = [["older.md", utf8("# Older\n")], ["older.js", utf8("let older = 1;\n")], ["asks.md", SJIS], ["asks.js", SJIS]];
  const pairs = OLDER.flatMap(([name, bytes]) => ["later.md", "later.js"].map((later) => [name, later, bytes] as const));
  const nameShown = () => ((app.codeEdit.currentCodeDocument.document !== null) ? app.codeEdit.currentCodeDocument.fileName() : app.documents.hasSession() ? app.documents.fileName() : null);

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
    expect([dialog.asked(), app.drawing.body.getBody()]).toEqual([null, "# Pasted\n"]);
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

  it.each([["first.md", "later.md"], ["first.md", "later.js"], ["first.js", "later.md"], ["first.js", "later.js"]])("AT-UI-145i should ask about %s again when the question of %s took its dialog and the user closes that one", async (first, later) => {
    const dialog = showQuestions();
    await drop(first, SJIS);
    await drop(later, SJIS);
    expect(dialog.asked()).toBe(later);
    await dialog.answer(null);
    expect([dialog.asked(), nameShown()]).toEqual([first, null]);
    await dialog.answer("shift_jis");
    expect([dialog.asked(), nameShown()]).toEqual([null, first]);
  });

  it("AT-UI-145q should keep the question of a file when the document of the file dropped after it could not be made", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const dialog = showQuestions();
    await drop("first.md", SJIS);
    vi.spyOn(MarkdownBlockModel, "fromBody").mockImplementationOnce(() => {
      throw new Error("mistake in the program");
    });
    await drop("later.md", utf8("# Later\n"));
    expect(dialog.asked()).toBe("first.md");
    await dialog.answer("shift_jis");
    expect(nameShown()).toBe("first.md");
  });

  describe("a Reload has its place among the files", () => {
    const RELOADED = "\u3042";

    /** Summary: The function shall open a document whose file is in Shift_JIS by the time [Reload] is pressed, and is not read before finish(). */
    async function openToReload(name: string) {
      const handle = fakeFileHandle({ name, content: ["old\n"] });
      await drop(name, utf8("old\n"), handle);
      const read = deferred<void>();
      vi.spyOn(handle, "getFile").mockImplementation(async () => {
        const file = new File([SJIS], name, { lastModified: 2000 });
        return Object.assign(file, { arrayBuffer: () => read.promise.then(() => SJIS.buffer) });
      });
      app.sourceFileRenderer.reload.mockImplementation(reloadsBy(async (_handle, _isCurrent, readText) => {
        const text = await readText((await handle.getFile()) as File);
        return text === null ? null : { fileName: name, fileSize: 2, lineCount: 1, language: "javascript", updatedAtStr: "" };
      }));
      return {
        fail: async () => { read.reject(new Error("NotReadableError")); await settle(); },
        press: async () => { app.elements.reloadBtn.click(); await settle(); },
        finish: async () => { read.resolve(); await settle(); },
      };
    }
    const textShown = () => ((app.codeEdit.currentCodeDocument.document !== null) ? app.codeEdit.currentCodeDocument.currentText() : app.drawing.body.getBody());
    const toasts = () => vi.mocked(showToast).mock.calls.map(([message]) => message);

    it.each(["old.md", "old.js"])("AT-UI-145j should keep the question of a file dropped after a Reload of %s, and go on with the Reload when the user closes it", async (name) => {
      const dialog = showQuestions();
      const reload = await openToReload(name);
      await reload.press();
      await drop("later.md", SJIS);
      await reload.finish();
      expect(dialog.asked()).toBe("later.md");
      await dialog.answer(null);
      expect([dialog.asked(), textShown()]).toEqual([name, "old\n"]);
      await dialog.answer("shift_jis");
      expect([dialog.asked(), nameShown(), textShown()]).toEqual([null, name, RELOADED]);
    });

    it.each(["old.md", "old.js"])("AT-UI-145k should ask for the Reload of %s again when a file dropped later took its dialog and the user closes that one", async (name) => {
      const dialog = showQuestions();
      const reload = await openToReload(name);
      await reload.press();
      await reload.finish();
      await drop("later.md", SJIS);
      expect(dialog.asked()).toBe("later.md");
      await dialog.answer(null);
      expect(dialog.asked()).toBe(name);
      await dialog.answer("shift_jis");
      expect([nameShown(), textShown()]).toEqual([name, RELOADED]);
    });

    it.each(["old.md", "old.js"])("AT-UI-145l should keep %s, read again, when a file dropped before the Reload arrives while it runs or after it", async (name) => {
      const dialog = showQuestions();
      const reload = await openToReload(name);
      const [during, after] = [dropSlow("during.md", utf8("# During\n")), dropSlow("after.md", utf8("# After\n"))];
      await reload.press();
      await during.finish();
      expect(textShown()).toBe("old\n");
      await reload.finish();
      await dialog.answer("shift_jis");
      await after.finish();
      expect([dialog.asked(), nameShown(), textShown()]).toEqual([null, name, RELOADED]);
    });

    it.each(["old.md", "old.js"])("AT-UI-145m should open the file dropped before a Reload of %s when the user closes the question of the Reload", async (name) => {
      const dialog = showQuestions();
      const reload = await openToReload(name);
      const older = dropSlow("older.md", utf8("# Older\n"));
      await reload.press();
      await older.finish();
      await reload.finish();
      await dialog.answer(null);
      expect([dialog.asked(), nameShown()]).toEqual([null, "older.md"]);
    });

    it("AT-UI-145o should let a file whose question was answered go when a Reload pressed during that question has read the document again", async () => {
      const dialog = showQuestions();
      const reload = await openToReload("old.md");
      await drop("older.md", SJIS);
      await reload.press();
      await dialog.answer("shift_jis");
      expect(textShown()).toBe("old\n");
      await reload.finish();
      await dialog.answer("shift_jis");
      expect([dialog.asked(), nameShown(), textShown()]).toEqual([null, "old.md", RELOADED]);
    });

    it("AT-UI-145p should let an answered file wait on when the Reload that it waits for fails and a file dropped later still asks", async () => {
      const dialog = showQuestions();
      const reload = await openToReload("old.md");
      await drop("older.md", SJIS);
      await reload.press();
      await dialog.answer("shift_jis");
      await drop("later.md", SJIS);
      await reload.fail();
      expect([dialog.asked(), nameShown()]).toEqual(["later.md", "old.md"]);
      await dialog.answer(null);
      expect([dialog.asked(), nameShown()]).toEqual([null, "older.md"]);
    });

    it.each(["old.md", "old.js"])("AT-UI-145r should open a file dropped after a Reload of %s that arrives when the Reload is done", async (name) => {
      const dialog = showQuestions();
      const reload = await openToReload(name);
      await reload.press();
      const later = dropSlow("later.md", utf8("# Later\n"));
      await reload.finish();
      await dialog.answer("shift_jis");
      expect(textShown()).toBe(RELOADED);
      await later.finish();
      expect(nameShown()).toBe("later.md");
    });

    it.each([["old.md", "shift_jis", RELOADED], ["old.js", "shift_jis", RELOADED], ["old.md", null, "old\n"], ["old.js", null, "old\n"]])("AT-UI-145s should ask once, and tell nothing, when [Reload] is pressed three times for %s and the answer is %s", async (name, answer, text) => {
      const dialog = showQuestions();
      const reload = await openToReload(name);
      for (let i = 0; i < 3; i++) await reload.press();
      await reload.finish();
      await dialog.answer(answer);
      expect([dialog.asked(), askOpen.mock.calls.length, textShown(), toasts()]).toEqual([null, 1, text, []]);
    });

    it.each(["old.md", "old.js"])("AT-UI-145x should tell once that %s could not be read when [Reload] is pressed three times", async (name) => {
      const reload = await openToReload(name);
      for (let i = 0; i < 3; i++) await reload.press();
      await reload.fail();
      expect([toasts(), textShown()]).toEqual([[CONFIG.messages.edit.reloadFailed], "old\n"]);
    });

    it.each(["old.md", "old.js"])("AT-LFL-20 (INV-21 (9-h)) should report only cancellation when the read of %s fails after another document opens", async (name) => {
      const reload = await openToReload(name);
      await reload.press();
      await drop("later.md", utf8("# Later\n"));
      await reload.fail();
      expect([nameShown(), textShown(), toasts()]).toEqual(["later.md", "# Later\n", [CONFIG.messages.edit.reloadCanceled]]);
      expect(window.alert).not.toHaveBeenCalled();
      expect(window.confirm).not.toHaveBeenCalled();
    });

    it.each(["old.md", "old.js"])("AT-UI-145y should tell that a Reload of %s stopped when another file opened, also when that one is reloaded too", async (name) => {
      const reload = await openToReload(name);
      await reload.press();
      await drop("later.md", utf8("# Later\n"), fakeFileHandle({ name: "later.md", content: ["# Later\n"] }));
      app.elements.reloadBtn.click();
      await settle();
      await reload.finish();
      expect([nameShown(), toasts()]).toEqual(["later.md", [CONFIG.messages.edit.reloadCanceled]]);
    });

    it("AT-UI-145t should not ask again about a file whose question the user closed when the Reload pressed during that question fails", async () => {
      const dialog = showQuestions();
      const reload = await openToReload("old.md");
      await drop("older.md", SJIS);
      await reload.press();
      await dialog.answer(null);
      await reload.fail();
      expect([dialog.asked(), nameShown(), toasts()]).toEqual([null, "old.md", [CONFIG.messages.edit.reloadFailed]]);
    });

    it("AT-UI-145w should let a file go whose handle comes while a Reload pressed after its drop runs", async () => {
      const dialog = showQuestions();
      const reload = await openToReload("old.md");
      const handle = dropLateHandle("older.md", "# Older\n");
      await settle();
      await reload.press();
      handle.resolve(null);
      await settle();
      expect(textShown()).toBe("old\n");
      await reload.finish();
      await dialog.answer("shift_jis");
      expect([nameShown(), textShown()]).toEqual(["old.md", RELOADED]);
    });

    /** Summary: The function shall open a code file and make each of its Reloads wait after the text was read, as for its colors. */
    async function openToDraw() {
      const drawings: (() => Promise<void>)[] = [];
      const drawn: string[] = [];
      await drop("old.js", utf8("old\n"), fakeFileHandle({ name: "old.js" }));
      app.sourceFileRenderer.reload.mockImplementation(reloadsBy(async (_handle, isCurrent, readText) => {
        const text = `read ${drawings.length + 1}\n`;
        await readText(new File([text], "old.js", { lastModified: 2000 }));
        const colors = deferred<void>();
        drawings.push(async () => { colors.resolve(); await settle(); });
        await colors.promise;
        if (!isCurrent()) return null;
        drawn.push(text);
        return { fileName: "old.js", fileSize: 7, lineCount: 1, language: "javascript", updatedAtStr: "" };
      }));
      return { drawings, drawn, press: async () => { app.elements.reloadBtn.click(); await settle(); } };
    }

    it("AT-UI-145u should keep the document and the file information of a later file when the view of a Reload gives its answer after that file opened", async () => {
      const { press } = await openToDraw();
      const drawn = deferred<CodeViewMeta>();
      app.sourceFileRenderer.reload.mockImplementation(reloadsBy(async (_handle, _isCurrent, readText) => {
        await readText(new File(["new\n"], "old.js", { lastModified: 2000 }));
        return drawn.promise;
      }));
      await press();
      const between = dropSlow("between.md", utf8("# Between\n"));
      await drop("later.js", utf8("let later = 1;\n"));
      const before = [shown(), app.elements.fileInfo.textContent];
      drawn.resolve({ fileName: "old.js", fileSize: 4, lineCount: 1, language: "javascript", updatedAtStr: "" });
      await settle();
      expect([shown(), app.elements.fileInfo.textContent]).toEqual(before);
      expect(toasts()).toEqual([CONFIG.messages.edit.reloadCanceled]);
      await between.finish();
      expect(nameShown()).toBe("later.js");
    });

    it("AT-UI-145v should show what the second Reload read, and tell nothing, when it is pressed while the first one waits for its colors", async () => {
      const { drawings, drawn, press } = await openToDraw();
      await press();
      await press();
      for (const draw of drawings) await draw();
      expect([textShown(), drawn, toasts()]).toEqual(["read 2\n", ["read 2\n"], []]);
    });

    /** Summary: The function shall open a code file whose Reloads all wait for one library after their text was read, and draw as SourceFileRenderer does. */
    async function openToShareWait() {
      const library = deferred<void>();
      let failing = "";
      const handle = fakeFileHandle({ name: "old.js", content: ["old\n"] });
      await drop("old.js", utf8("old\n"), handle);
      app.sourceFileRenderer.reload.mockImplementation(reloadsBy(async (_handle, isCurrent, readText) => {
        const file = (await handle.getFile()) as File;
        const text = await readText(file);
        if (text === null) return null;
        await library.promise;
        // Why: Nothing waits between the library and the drawing, so the last Reload draws before the one before it ends.
        if (text === failing) throw new Error("mistake in the program");
        if (!isCurrent()) return null;
        app.sourceFileRenderer.showText(text);
        return { ...(app.sourceFileRenderer.currentMeta() as CodeViewMeta), fileName: file.name };
      }));
      return {
        handle,
        press: async (text: string) => { handle.state.content = [text]; app.elements.reloadBtn.click(); await settle(); },
        failDrawing: (text: string) => { failing = text; },
        libraryComes: async () => { library.resolve(); await settle(); },
      };
    }
    const viewText = () => app.preview.textContent?.trim();

    it.each([2, 3])("AT-UI-145z should show the text of the document when highlight.js comes for %i Reloads at once", async (count) => {
      const { press, libraryComes } = await openToShareWait();
      for (let i = 1; i <= count; i++) await press(`read ${i}\n`);
      await libraryComes();
      expect([viewText(), textShown(), toasts()]).toEqual([`read ${count}`, `read ${count}\n`, []]);
    });

    it("AT-UI-145bb should show the text of the document when the drawing of the Reload before the last one fails", async () => {
      const { press, failDrawing, libraryComes } = await openToShareWait();
      await press("read 1\n");
      await press("read 2\n");
      failDrawing("read 1\n");
      await libraryComes();
      expect([viewText(), textShown(), toasts()]).toEqual(["read 2", "read 2\n", []]);
    });

    it("AT-UI-145aa should show the typed text again when a Reload ended the editor and the Reload after it could not read the file", async () => {
      const { handle, press, libraryComes } = await openToShareWait();
      keydown(document.body, "e");
      const input = app.preview.querySelector("textarea.code-edit-input") as HTMLTextAreaElement;
      input.value = "typed\n";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await press("read\n");
      vi.spyOn(handle, "getFile").mockRejectedValueOnce(new Error("NotReadableError"));
      await press("read\n");
      await libraryComes();
      expect([viewText(), textShown(), toasts()]).toEqual(["typed", "typed\n", [CONFIG.messages.edit.reloadFailed]]);
    });

    it.each(["old.md", "old.js"])("AT-UI-145n should close the question of a Reload of %s, and tell that the Reload stopped, when a file dropped later opens with no question", async (name) => {
      const dialog = showQuestions();
      const reload = await openToReload(name);
      await reload.press();
      await reload.finish();
      vi.mocked(showToast).mockClear();
      await drop("later.md", utf8("# Later\n"));
      expect([dialog.asked(), nameShown(), toasts()]).toEqual([null, "later.md", [CONFIG.messages.edit.reloadCanceled]]);
    });
  });

  /** Summary: The function shall drop a code file and return what makes its drawing fail. */
  async function dropUndrawn() {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const drawing = deferred<CodeViewMeta | null>();
    app.sourceFileRenderer.render.mockImplementationOnce(rendersBy(() => drawing.promise));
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

describe("AT-UI-159 the page follows the code view when its drawing is over, and only when the view told of one (INV-81 (3))", () => {
  const VIEW: CodeViewMeta = { fileName: "first.js", fileSize: 4, lineCount: 1, language: "javascript", updatedAtStr: "" };

  it("AT-UI-159a should show the buttons of the code view when the drawing is over, and not while it still runs after it told", async () => {
    const end = deferred<void>();
    app.sourceFileRenderer.render.mockImplementationOnce(async (...[, , , onShown]: Parameters<CodeDrawingPort["render"]>) => {
      onShown(VIEW);
      await end.promise;
    });
    const isCodeShown = () => document.body.classList.contains("view-code");
    await drop("first.js", utf8("let first = 1;\n"));
    expect(isCodeShown()).toBe(false);
    end.resolve();
    await settle();
    expect(isCodeShown()).toBe(true);
  });

  it("AT-UI-159b should tell nothing of a code file whose view told nothing, because a later code file came during its wait", async () => {
    const drawing = deferred<CodeViewMeta | null>();
    app.sourceFileRenderer.render.mockImplementationOnce(rendersBy(() => drawing.promise));
    await drop("first.js", utf8("let first\u200b = 1;\n")); // Why: The page tells of hidden characters right when a code file shows (INV-101 (3)).
    await drop("later.js", utf8("let later = 1;\n"));
    const before = [shown(), app.elements.fileInfo.textContent];
    drawing.resolve(null);
    await settle();
    expect([shown(), app.elements.fileInfo.textContent]).toEqual(before);
    expect(showToast).not.toHaveBeenCalled();
  });
});

describe("AT-UI-147 the document changes once for each opening (INV-55 (3), 5.14.11)", () => {
  it.each([
    ["a .md", () => drop("new.md", utf8("# New\n"))],
    ["[Clear]", async () => { app.elements.clearBtn.click(); await settle(); }],
  ])("AT-UI-147a should end the code document in one step at %s", async (_name, act) => {
    await drop("a.js", utf8("let a = 1;\n"));
    const take = vi.spyOn(app.codeEdit.currentCodeDocument, "takeDocument");
    await act();
    expect(take).toHaveBeenCalledTimes(1);
    expect([app.codeEdit.currentCodeDocument.document !== null, app.codeEdit.editCodeText.isEditing()]).toEqual([false, false]);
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

  it.each(["dragover", "drop"])("AT-UI-142d should stop a %s of text over the top box while a cell is edited", async (type) => {
    await drop("a.md", utf8("| a | b |\n| - | - |\n| c | d |\n"));
    keydown(document.body, "e");
    tap(app.preview.querySelector("td") as HTMLElement);
    await settle();
    expect(app.ui.blockEdit.isEditing()).toBe(true);
    expect(app.preview.querySelector("textarea.md-block-editor")).toBeNull();
    expect(isStopped(type, app.elements.editor, ["text/plain"])).toBe(true);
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
