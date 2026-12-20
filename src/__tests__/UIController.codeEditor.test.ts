import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return {
    ...actual,
    applyTheme: vi.fn(),
    applySystemTheme: vi.fn(),
    showToast: vi.fn(),
    waitForDOMStability: vi.fn().mockResolvedValue(true),
  };
});
vi.mock("../js/config.ts", async () => ({
  ...(await vi.importActual("../js/config.ts")),
  FILE_SYSTEM_HANDLE_SUPPORTED: true,
}));
vi.mock("../js/classes/ModalController.ts", () => ({
  default: { setupModal: vi.fn(), show: vi.fn(), hide: vi.fn() },
}));

import { showToast } from "../js/utils.ts";
import { CONFIG } from "../js/config.ts";
import { setupApp, dropEvent, settle, BASE_TITLE } from "./helpers/appStack.ts";
import { fakeFileAccess, fakeFileHandle } from "./helpers/fakeFs.ts";
import { keydown } from "./helpers/editDom.ts";
import type { TestApp } from "./helpers/appStack.ts";
import type { FakeFileAccess, FakeFileHandle } from "./helpers/fakeFs.ts";
import type { Mocked } from "vitest";
import type CodeFileDialog from "../js/classes/CodeFileDialog.ts";
import type CodeCommandPalette from "../js/classes/CodeCommandPalette.ts";

// AT-UI-85..: UIController routes the code view's edit mode (SC-27, INV-85
// to INV-88), the JSON fold keys and the command palette (INV-92), the Index
// of a code file (INV-91) and Search in the code editor (INV-80).

const JSON_TEXT = '{\n  "a": {\n    "b": 1\n  },\n  "c": 2\n}\n';
const JSON_FOLDED = '{\n  "a": { "b": 1 },\n  "c": 2\n}\n';

let app: TestApp;
let access: FakeFileAccess;
let dialog: Mocked<Pick<CodeFileDialog, "askOpen" | "askSaveEncoding">>;

beforeEach(() => {
  vi.mocked(showToast).mockClear();
  dialog = { askOpen: vi.fn(async () => null), askSaveEncoding: vi.fn(async () => null) };
  vi.spyOn(window, "confirm").mockReturnValue(true);
});

afterEach(() => {
  app?.teardown();
  app = null as unknown as TestApp;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function start(opts = {}) {
  access = fakeFileAccess();
  app = await setupApp({ fileAccess: access, codeDialog: dialog, codeEditor: true, withIndex: true, withSearch: true, ...opts });
  return app;
}

async function drop(content: string | Uint8Array<ArrayBuffer>, name: string, handle: FakeFileHandle | null = null) {
  document.dispatchEvent(dropEvent(new File([content], name, { lastModified: 1000 }), handle));
  await settle();
}

const textarea = () => app.preview.querySelector("#codeEditBody textarea.code-edit-input") as HTMLTextAreaElement;
const lines = () => [...app.preview.querySelectorAll("#codeViewBody .code-line")].map((l) => l.textContent);
const toasts = () => vi.mocked(showToast).mock.calls.map((c: unknown[]) => c[0]);
const shownButtons = () => [...app.paletteRoot().querySelectorAll("button")].filter((b) => !b.hidden).map((b) => b.id);

function type(value: string) {
  const ta = textarea() as HTMLTextAreaElement;
  ta.value = value;
  ta.setSelectionRange(value.length, value.length);
  ta.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("UIController: the code view's edit mode (SC-27; INV-85, INV-88, INV-90)", () => {
  it("AT-UI-85 e / [Edit] in the code view: the editor, the palette with Save, Save as, Undo, Redo and Search; Esc leaves the editor, e the edit mode, the view shows the edited text", async () => {
    await start();
    await drop("a\nb\n", "a.py");
    expect(app.elements.editBtn.disabled).toBe(false);
    expect(keydown(document.body, "e").defaultPrevented).toBe(true); // not typed into the editor it focuses
    expect([app.codeEdit.isEditing(), app.ui.palette.isShown(), document.body.classList.contains("code-edit")]).toEqual([true, true, true]);
    expect(shownButtons()).toEqual(["paletteSave", "paletteSaveAs", "paletteUndo", "paletteRedo", "paletteSearch"]);
    expect(document.activeElement).toBe(textarea());
    type("a\nb\nc\n");
    expect(document.title).toBe(CONFIG.edit.titleUnsavedPrefix + BASE_TITLE);
    expect(keydown(textarea(), "Escape").defaultPrevented).toBe(true);
    expect(app.codeEdit.isEditing()).toBe(true);
    keydown(document.body, "e");
    expect([app.codeEdit.isEditing(), app.ui.palette.isShown(), document.body.classList.contains("code-edit")]).toEqual([false, false, false]);
    expect(lines()).toEqual(["a", "b", "c", ""]);
    expect(app.elements.fileInfo.textContent).toMatch(/^a\.py {2}\| {2}4 lines/);
    app.elements.editBtn.click();
    expect(app.codeEdit.isEditing()).toBe(true);
    expect(textarea().value).toBe("a\nb\nc\n");
  });

  it("AT-UI-86 Undo: the palette's button (on only when there is a step) and primary+Z / Shift+Z outside the editor are the editor's; in a text entry the browser's", async () => {
    await start();
    await drop("a\n", "a.py");
    keydown(document.body, "e");
    const undoBtn = app.paletteRoot().querySelector("#paletteUndo") as Element;
    expect(undoBtn.getAttribute("aria-disabled")).toBe("true");
    type("ab\n");
    app.ui._updatePaletteStates();
    expect(undoBtn.getAttribute("aria-disabled")).toBe("false");
    app.ui._runPaletteCommand("undo");
    expect(textarea().value).toBe("a\n");
    textarea().blur();
    expect(keydown(document.body, "z", { ctrlKey: true, shiftKey: true }).defaultPrevented).toBe(true);
    expect(textarea().value).toBe("ab\n");
    expect(keydown(document.body, "z", { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(textarea().value).toBe("a\n");
    app.searchEl.input.focus();
    expect(keydown(app.searchEl.input, "y", { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(textarea().value).toBe("a\n");
  });

  it("AT-UI-98 the palette's Redo (on only with a step) redoes in the editor; its Search opens Search (NE-2)", async () => {
    await start();
    await drop("a\n", "a.py");
    keydown(document.body, "e");
    const redoBtn = app.paletteRoot().querySelector("#paletteRedo") as Element;
    type("ab\n");
    app.ui._runPaletteCommand("undo");
    expect(textarea().value).toBe("a\n");
    expect(redoBtn.getAttribute("aria-disabled")).toBe("false");
    app.ui._runPaletteCommand("redo");
    expect(textarea().value).toBe("ab\n");
    expect(redoBtn.getAttribute("aria-disabled")).toBe("true");
    app.ui._runPaletteCommand("search");
    expect([app.search.isShown(), document.activeElement]).toEqual([true, app.searchEl.input]);
  });

  it("AT-UI-87 Save (primary+S) while editing writes the editor's text and edit mode stays", async () => {
    await start();
    await drop("a\n", "a.py", fakeFileHandle({ name: "a.py", calls: access.calls }));
    keydown(document.body, "e");
    type("typed\n");
    keydown(textarea(), "s", { ctrlKey: true });
    await settle();
    expect(new TextDecoder().decode(access.writes[0].text as unknown as AllowSharedBufferSource)).toBe("typed\n");
    expect([app.codeEdit.isEditing(), app.codeEdit.isDirty(), document.title]).toEqual([true, false, BASE_TITLE]);
  });

  it("AT-UI-88 Reload and a dropped Markdown file end edit mode first; the palette is the Markdown one again; Reload does not draw the edited text first (L5)", async () => {
    await start();
    await drop("a\n", "a.py", fakeFileHandle({ name: "a.py", content: ["a\n"] }));
    keydown(document.body, "e");
    await app.ui.handleReload();
    expect([app.codeEdit.isEditing(), app.ui.palette.isShown(), app.sourceFileRenderer.showText.mock.calls.length]).toEqual([false, false, 0]);
    expect(app.sourceFileRenderer.reload).toHaveBeenCalledTimes(1);
    keydown(document.body, "e");
    await drop("# Doc\n", "doc.md");
    expect([app.codeEdit.isEditing(), app.ui.palette.isShown(), document.body.classList.contains("code-edit")]).toEqual([false, false, false]);
    keydown(document.body, "e");
    expect(shownButtons()).toContain("paletteBold");
  });

  it("AT-UI-99 (INV-85 (3); review L5) a Reload that fails after edit mode ended (after its questions): the view shows the document's text again", async () => {
    await start();
    await drop("a\n", "a.py", fakeFileHandle({ name: "a.py", content: ["a\n"] }));
    keydown(document.body, "e");
    type("typed\n");
    app.sourceFileRenderer.reload.mockImplementation(async (theme, isCurrent, readText) => {
      await readText(new File(["a\n"], "a.py")); // read, checked, asked: edit mode ends
      throw new Error("gone");
    });
    await app.ui.handleReload();
    expect(app.codeEdit.isEditing()).toBe(false);
    expect(app.sourceFileRenderer.showText.mock.calls.map((c) => c[0])).toEqual(["typed\n"]);
    expect(toasts()).toContain(CONFIG.messages.edit.reloadFailed);
  });

  it("AT-UI-100 (INV-85 (5), INV-86; review M1) the unsaved mark while typing is not compared on a key; when typing stops it is exact (typed back: no mark)", async () => {
    await start();
    await drop("same\n", "a.py");
    keydown(document.body, "e");
    const compare = vi.spyOn(Object.getPrototypeOf(app.codeEdit.document), "isDirty");
    type("samX\n");
    type("same\n");
    expect(document.title).toBe("* " + BASE_TITLE);
    expect(compare).not.toHaveBeenCalled();
    await new Promise((r) => setTimeout(r, CONFIG.codeEdit.highlightPauseMs + 20));
    expect(compare).toHaveBeenCalled();
    expect([document.title, app.ui._paletteStates().undo]).toEqual([BASE_TITLE, false]);
  });

  it("AT-UI-101 (INV-92 (4), NE-23; review L12) the key hint of the code view on a Mac names Option for the fold keys", async () => {
    await start({ isApple: true });
    await drop("{}\n", "a.json");
    expect(app.elements.keyHint.textContent).toBe(CONFIG.keyHints.codeApple);
    expect(app.elements.keyHint.textContent).toContain("[Option+Left][Option+Right]");
    expect(app.elements.keyHint.textContent).not.toContain("Ctrl");
    app.teardown();
    await start();
    await drop("{}\n", "a.json");
    expect(app.elements.keyHint.textContent).toBe(CONFIG.keyHints.code);
  });

  it("AT-UI-102 (INV-89, INV-18; review L19, owner ruling AQ11) a UTF-16 .txt with a BOM opens (its NUL bytes are not U+0000); the same bytes without a BOM decode as UTF-8 with U+0000: refused", async () => {
    await start();
    const alert = vi.spyOn(window, "alert").mockImplementation(() => {});
    const le = Uint8Array.from([0xff, 0xfe, 0x61, 0x00, 0x0a, 0x00]);
    dialog.askOpen.mockResolvedValue({ encoding: "utf-16le", lineEndingMode: "\n" }); // not UTF-8: the open dialog (NE-15)
    await drop(le, "x.txt");
    expect(alert).not.toHaveBeenCalled();
    expect([app.codeEdit.currentText(), (app.codeEdit.fileInfo() as { encoding: string; bom: boolean; lineEndingMode: string }).encoding]).toEqual(["a\n", "utf-16le"]);
    await drop(Uint8Array.from([0x61, 0x00, 0x62]), "y.txt");
    expect(alert).toHaveBeenCalledWith(CONFIG.fileDrop.messages.binaryFile);
    expect(app.codeEdit.currentText()).toBe("a\n");
  });

  it("AT-UI-89 Esc outside the editor in edit mode: the command palette, then Search, then the Index close; edit mode stays", async () => {
    await start();
    await drop(JSON_TEXT, "a.json");
    keydown(document.body, "i");
    keydown(document.body, "e");
    textarea().blur();
    keydown(document.body, "f");
    app.searchEl.input.blur();
    keydown(document.body, "p");
    expect([(app.ui.codeCommands as CodeCommandPalette).isShown(), app.search.isShown(), app.index.isShown()]).toEqual([true, true, true]);
    (document.activeElement as HTMLElement).blur();
    keydown(document.body, "Escape");
    expect([(app.ui.codeCommands as CodeCommandPalette).isShown(), app.search.isShown(), app.index.isShown()]).toEqual([false, true, true]);
    keydown(document.body, "Escape");
    keydown(document.body, "Escape");
    expect([app.search.isShown(), app.index.isShown(), app.codeEdit.isEditing(), app.ui.palette.isShown()]).toEqual([false, false, true, true]);
  });
});

describe("UIController: JSON fold keys and the command palette (INV-92)", () => {
  it("AT-UI-90 Ctrl+Left / Ctrl+Right in the view fold / unfold the text shown, not unsaved; in a text entry not taken", async () => {
    await start();
    await drop(JSON_TEXT, "a.json");
    expect(keydown(document.body, "ArrowLeft", { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(lines().join("\n")).toBe(JSON_FOLDED);
    expect([app.codeEdit.isDirty(), document.title]).toEqual([false, BASE_TITLE]);
    keydown(document.body, "ArrowRight", { ctrlKey: true });
    expect(lines().join("\n")).toBe(JSON_TEXT);
    expect(keydown(app.elements.editor, "ArrowLeft", { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(keydown(document.body, "ArrowLeft", { ctrlKey: true, shiftKey: true }).defaultPrevented).toBe(false);
    expect(lines().join("\n")).toBe(JSON_TEXT);
  });

  it("AT-UI-91 in edit mode Ctrl+Left outside the editor folds the editor's text (unsaved, one undo step)", async () => {
    await start();
    await drop(JSON_TEXT, "a.json");
    keydown(document.body, "e");
    textarea().blur();
    keydown(document.body, "ArrowLeft", { ctrlKey: true });
    expect([textarea().value, app.codeEdit.isDirty()]).toEqual([JSON_FOLDED, true]);
    keydown(document.body, "z", { ctrlKey: true });
    expect(textarea().value).toBe(JSON_TEXT);
  });

  it("AT-UI-92 Mac: Option+Left / Option+Right; Ctrl+Left is not taken", async () => {
    await start({ isApple: true });
    await drop(JSON_TEXT, "a.json");
    expect(keydown(document.body, "ArrowLeft", { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(lines().join("\n")).toBe(JSON_TEXT);
    expect(keydown(document.body, "ArrowLeft", { altKey: true }).defaultPrevented).toBe(true);
    expect(lines().join("\n")).toBe(JSON_FOLDED);
    keydown(document.body, "ArrowRight", { altKey: true });
    expect(lines().join("\n")).toBe(JSON_TEXT);
  });

  it("AT-UI-93 not JSON: the fold keys are not taken; p says folding is for JSON; [Commands] is off", async () => {
    await start();
    await drop("a\n", "a.py");
    expect(keydown(document.body, "ArrowLeft", { ctrlKey: true }).defaultPrevented).toBe(false);
    keydown(document.body, "p");
    expect(toasts()).toEqual([CONFIG.messages.codeEdit.foldJsonOnly]);
    expect([app.commandsBtn.disabled, (app.ui.codeCommands as CodeCommandPalette).isShown()]).toEqual([true, false]);
  });

  it("AT-UI-94 JSON: p and [Commands] open the command palette; its buttons fold and unfold the view; off again in the Markdown view", async () => {
    await start();
    await drop(JSON_TEXT, "a.json");
    expect(app.commandsBtn.disabled).toBe(false);
    keydown(document.body, "p");
    expect((app.ui.codeCommands as CodeCommandPalette).isShown()).toBe(true);
    const [fold, unfold] = app.commandsBox.querySelectorAll("button");
    fold.click();
    expect(lines().join("\n")).toBe(JSON_FOLDED);
    fold.click();
    expect(toasts()).toEqual([CONFIG.messages.codeEdit.nothingToFold]);
    unfold.click();
    expect(lines().join("\n")).toBe(JSON_TEXT);
    keydown(document.body, "p");
    expect((app.ui.codeCommands as CodeCommandPalette).isShown()).toBe(false);
    app.commandsBtn.click();
    expect((app.ui.codeCommands as CodeCommandPalette).isShown()).toBe(true);
    await drop("# Doc\n", "doc.md");
    expect([app.commandsBtn.disabled, (app.ui.codeCommands as CodeCommandPalette).isShown()]).toEqual([true, false]);
  });
});

describe("UIController: code edit behaviour of the spec without a test before (INV-14, INV-58, INV-91, INV-92; review L22)", () => {
  it("AT-UI-103 INV-92 (4): a held Ctrl+Left on the page is taken and folds once; during IME composition it is not taken", async () => {
    await start();
    await drop(JSON_TEXT, "a.json");
    expect(keydown(document.body, "ArrowLeft", { ctrlKey: true, isComposing: true }).defaultPrevented).toBe(false);
    expect(lines().join("\n")).toBe(JSON_TEXT);
    keydown(document.body, "ArrowLeft", { ctrlKey: true });
    expect(keydown(document.body, "ArrowRight", { ctrlKey: true, repeat: true }).defaultPrevented).toBe(true);
    expect(lines().join("\n")).toBe(JSON_FOLDED);
  });

  it("AT-UI-104 5.19.7 / INV-14: e and p typed in the editor are characters (edit mode and the command palette stay as they are)", async () => {
    await start();
    await drop(JSON_TEXT, "a.json");
    keydown(document.body, "e");
    expect(keydown(textarea(), "e").defaultPrevented).toBe(false);
    expect(keydown(textarea(), "p").defaultPrevented).toBe(false);
    expect([app.codeEdit.isEditing(), (app.ui.codeCommands as CodeCommandPalette).isShown()]).toEqual([true, false]);
  });

  it("AT-UI-105 INV-58: primary+Shift+S in the code view is Save as (the save dialog with the file's name)", async () => {
    await start();
    await drop("a\n", "a.py");
    expect(keydown(document.body, "s", { ctrlKey: true, shiftKey: true }).defaultPrevented).toBe(true);
    await settle();
    expect(access.calls[0]).toBe("startSavePicker:a.py");
  });

  it("AT-UI-106 INV-91 (2): the Index follows the editor's text when typing stops", async () => {
    await start();
    await drop("def one():\n    pass\n", "a.py");
    keydown(document.body, "i");
    keydown(document.body, "e");
    type("def one():\n    pass\ndef two():\n    pass\n");
    const names = () => [...app.indexPanel.querySelectorAll(".index-entry")].map((e) => e.textContent);
    expect(names().some((n) => n.includes("two"))).toBe(false);
    await new Promise((r) => setTimeout(r, CONFIG.codeEdit.highlightPauseMs + 20));
    expect(names().some((n) => n.includes("two"))).toBe(true);
  });
});

describe("UIController: the Index and Search of a code file (INV-91, INV-80)", () => {
  it("AT-UI-95 the Index: on for JSON (its keys, after a fold too), off for a language without an outline", async () => {
    await start();
    await drop(JSON_TEXT, "a.json");
    expect(app.indexBtn.disabled).toBe(false);
    keydown(document.body, "i");
    const entries = () => [...app.indexPanel.querySelectorAll(".index-entry")].map((e) => [e.className.split(" ")[1], e.textContent]);
    expect(entries()).toEqual([
      ["index-h1", "a"],
      ["index-h2", "b"],
      ["index-h1", "c"],
    ]);
    keydown(document.body, "ArrowLeft", { ctrlKey: true });
    expect(entries()).toEqual([
      ["index-h1", "a"],
      ["index-h1", "c"],
    ]);
    const scrollTargetTo = vi.spyOn(app.index.scrollMemento, "scrollTargetTo").mockImplementation(() => {});
    (app.indexPanel.querySelectorAll(".index-entry")[1] as HTMLElement).click();
    expect(scrollTargetTo).toHaveBeenLastCalledWith(app.preview.querySelectorAll(".code-line")[2], 8);
    await drop("a\n", "a.txt");
    expect([app.indexBtn.disabled, app.index.isShown()]).toEqual([true, false]);
  });

  it("AT-UI-96 the Index in edit mode: a pick puts the caret at the start of its line", async () => {
    await start();
    await drop(JSON_TEXT, "a.json");
    keydown(document.body, "i");
    keydown(document.body, "e");
    vi.spyOn(app.index.scrollMemento, "scrollTargetTo").mockImplementation(() => {});
    (app.indexPanel.querySelectorAll(".index-entry")[2] as HTMLElement).click();
    expect(textarea().selectionStart).toBe(JSON_TEXT.indexOf('  "c"'));
  });

  it("AT-UI-97 Search in edit mode: Replace changes the editor's text, and primary+Z outside the editor takes it back", async () => {
    vi.stubGlobal("Highlight", class {});
    vi.stubGlobal("CSS", { highlights: new Map() });
    await start();
    await drop("cat dog cat\n", "a.txt");
    keydown(document.body, "e");
    keydown(textarea(), "f", { ctrlKey: true });
    expect([app.search.isShown(), app.searchEl.replaceRow.hidden, app.searchEl.replaceOne.disabled]).toEqual([true, false, false]);
    app.searchEl.input.value = "cat";
    app.searchEl.input.dispatchEvent(new Event("input", { bubbles: true }));
    app.searchEl.replaceInput.value = "cow";
    app.searchEl.replaceAll.click();
    expect([textarea().value, app.codeEdit.isDirty()]).toEqual(["cow dog cow\n", true]);
    keydown(app.searchEl.panel, "Escape");
    keydown(document.body, "z", { ctrlKey: true });
    expect(textarea().value).toBe("cat dog cat\n");
    keydown(document.body, "e");
    expect([app.searchEl.replaceRow.hidden, app.searchEl.replaceOne.disabled]).toEqual([true, true]);
  });

  it("AT-UI-97b INV-80 (5): Replace follows the palette's own paths around the code edit mode (the view switch, Esc, Clear; beta7 fix)", async () => {
    await start();
    await drop("# A\n\nsome text\n", "a.md");
    keydown(document.body, "e"); // Summary: the Markdown edit mode
    expect(app.searchEl.replaceOne.disabled).toBe(false);
    await drop("cat dog\n", "a.txt"); // Summary: 11-c viewSwitchedToCode hides the palette
    expect([app.ui.palette.isShown(), app.searchEl.replaceOne.disabled]).toEqual([false, true]);
    keydown(document.body, "e"); // Summary: the code edit mode
    expect(app.searchEl.replaceOne.disabled).toBe(false);
    keydown(document.body, "Escape"); // Summary: the code edit mode stays (SC-27)
    expect([app.codeEdit.isEditing(), app.searchEl.replaceOne.disabled]).toEqual([true, false]);
    app.ui.doClear();
    expect([app.ui.palette.isShown(), app.searchEl.replaceOne.disabled]).toEqual([false, true]);
  });
});

describe("UIController: the open checks of a dropped file (INV-18; owner rulings AQ1, AQ6, AQ9, AQ11)", () => {
  /** A code file a.py is shown; the alerts are recorded. */
  async function withCodeFile() {
    await start();
    await drop("a\n", "a.py");
    const alert = vi.spyOn(window, "alert").mockImplementation(() => {});
    return alert;
  }
  const unchanged = () => {
    expect([app.orchestrator.isCodeViewActive(), app.codeEdit.currentText()]).toEqual([true, "a\n"]);
    expect(window.confirm).not.toHaveBeenCalled();
  };

  it("AT-FT-06 INV-18 (AQ11) a text that holds U+0000 after decoding is refused before the open dialog asks anything; nothing changes", async () => {
    const alert = await withCodeFile();
    // not valid UTF-8: decoded as Shift_JIS, which keeps the NUL byte as U+0000
    await drop(Uint8Array.from([0x82, 0xa0, 0x00, 0x0a]), "b.py");
    expect(alert).toHaveBeenCalledWith(CONFIG.fileDrop.messages.binaryFile);
    expect(dialog.askOpen).not.toHaveBeenCalled();
    unchanged();
  });

  it("AT-FT-07 INV-18 (AQ11) the whole text is checked, not only the first 8 KB; a listed extension does not skip it", async () => {
    const alert = await withCodeFile();
    await drop("x".repeat(10000) + "\u0000\n", "late.txt");
    expect(alert).toHaveBeenCalledWith(CONFIG.fileDrop.messages.binaryFile);
    unchanged();
  });

  it("AT-FT-08 INV-18 (AQ11) a UTF-16 file with a BOM whose text holds U+0000 is refused before the dialog", async () => {
    const alert = await withCodeFile();
    await drop(Uint8Array.from([0xff, 0xfe, 0x61, 0x00, 0x00, 0x00]), "w.txt");
    expect(alert).toHaveBeenCalledWith(CONFIG.fileDrop.messages.binaryFile);
    expect(dialog.askOpen).not.toHaveBeenCalled();
    unchanged();
  });

  it("AT-FT-09 INV-18 (AQ11) an encoding chosen in the open dialog whose text holds U+0000 is refused too; nothing changes", async () => {
    const alert = await withCodeFile();
    dialog.askOpen.mockResolvedValue({ encoding: "utf-8", lineEndingMode: "\n" }); // the UTF-16 bytes read as UTF-8
    await drop(Uint8Array.from([0xff, 0xfe, 0x61, 0x00]), "w.txt");
    expect(dialog.askOpen).toHaveBeenCalledTimes(1);
    expect(alert).toHaveBeenCalledWith(CONFIG.fileDrop.messages.binaryFile);
    unchanged();
  });

  it("AT-FT-10 INV-18 (AQ11) a .md whose text holds U+0000 is refused; nothing changes", async () => {
    const alert = await withCodeFile();
    await drop("# Title\n\u0000\n", "n.md");
    expect(alert).toHaveBeenCalledWith(CONFIG.fileDrop.messages.binaryFile);
    unchanged();
  });

  it("AT-FT-11 INV-18 (AQ1, D29) a file of no listed type is refused with notAllowed before it is read; nothing changes", async () => {
    const alert = await withCodeFile();
    for (const name of ["image.png", "notes.xyz", "README"]) {
      const file = new File(["plain text"], name, { lastModified: 1000 });
      const read = vi.spyOn(file, "arrayBuffer");
      const text = vi.spyOn(file, "text");
      document.dispatchEvent(dropEvent(file, null));
      await settle();
      expect(alert, name).toHaveBeenLastCalledWith(CONFIG.fileDrop.messages.notAllowed);
      expect([read.mock.calls.length, text.mock.calls.length], name).toEqual([0, 0]);
    }
    expect(alert).toHaveBeenCalledTimes(3);
    unchanged();
  });

  it("AT-FT-12 INV-18 (AQ9) .markdown opens in the Markdown preview; LICENSE and .vue open in the code view (.vue colored as XML)", async () => {
    const alert = await withCodeFile();
    await drop("# Notes\n", "notes.markdown");
    expect([app.orchestrator.isCodeViewActive(), app.orchestrator.getBody()]).toEqual([false, "# Notes\n"]);
    await drop("MIT License\n", "LICENSE");
    expect([app.orchestrator.isCodeViewActive(), app.codeEdit.currentText(), app.codeEdit.language()]).toEqual([true, "MIT License\n", "plaintext"]);
    await drop("<template></template>\n", "a.vue");
    expect([app.codeEdit.currentText(), app.codeEdit.language()]).toEqual(["<template></template>\n", "xml"]);
    expect(alert).not.toHaveBeenCalled();
  });
});

// Spec: INV-80 (4), INV-127 (1), AT-UI-113.
it("AT-UI-113 the code view drawn again with its late colors tells Search, which marks the current match again", async () => {
  await start();
  await drop("a = 1\n", "a.py");
  const refresh = vi.spyOn(app.search, "refresh");
  app.ui.onCodeViewRecolored({ fileName: "a.py", fileSize: 6, lineCount: 2, language: "python", updatedAtStr: "" });
  expect(refresh).toHaveBeenCalledTimes(1);
});

// Spec: INV-80 (3), INV-90 (7), AT-UI-114.
it.each([["edit mode", true], ["the view", false]])("AT-UI-114 a Save as that changes the language writes the text again in %s: the current match is marked again, and the view and the selection stay", async (_where, isEditing) => {
  vi.stubGlobal("Highlight", class extends Set<Range> {
    constructor(...ranges: Range[]) {
      super(ranges);
    }
  });
  vi.stubGlobal("CSS", { highlights: new Map() });
  Range.prototype.getBoundingClientRect = () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }) as DOMRect;
  try {
    await start();
    await drop("a cat\ncat dog\n", "a.txt");
    if (isEditing) keydown(document.body, "e");
    const scrollTargetTo = vi.spyOn(app.search.scrollMemento, "scrollTargetTo").mockImplementation(() => {});
    app.search.open();
    app.searchEl.input.value = "cat";
    app.search._search();
    const marked = () => [...((CSS.highlights as unknown as Map<string, Set<Range>>).get("grsmd-search-current") ?? [])].map((range) => [range.toString(), range.startContainer.isConnected]);
    expect(marked()).toEqual([["cat", true]]);
    const moves = scrollTargetTo.mock.calls.length;
    access.startSavePicker = async () => fakeFileHandle({ name: "b.py", calls: access.calls }) as unknown as FileSystemFileHandle;
    await app.codeEdit.saveAs();
    expect([app.codeEdit.language(), app.codeEdit.isEditing()]).toEqual(["python", isEditing]);
    expect(marked()).toEqual([["cat", true]]);
    expect(scrollTargetTo).toHaveBeenCalledTimes(moves);
    if (isEditing) expect([textarea().selectionStart, textarea().selectionEnd]).toEqual([2, 5]);
  } finally {
    delete (Range.prototype as Partial<Range>).getBoundingClientRect;
  }
});
