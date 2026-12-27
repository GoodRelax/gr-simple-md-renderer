import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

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

import { languageOrPlaintext } from "../js/fileNames.ts";
import { showToast } from "../js/utils.ts";
import EventTurn from "../js/classes/EventTurn.ts";
import UIController from "../js/classes/UIController.ts";
import { CONFIG } from "../js/config.ts";
import { setupApp, dropEvent, settle, BASE_TITLE } from "./helpers/appStack.ts";
import { fakeFileAccess, fakeFileHandle } from "./helpers/fakeFs.ts";
import { keydown } from "./helpers/editDom.ts";
import type { TestApp } from "./helpers/appStack.ts";
import type { FakeFileAccess, FakeFileHandle } from "./helpers/fakeFs.ts";
import type { Mocked } from "vitest";
import type CodeFileDialog from "../js/classes/CodeFileDialog.ts";
import type CodeCommandPalette from "../js/classes/CodeCommandPalette.ts";

// Spec: SC-27, INV-80, INV-85, INV-86, INV-87, INV-88, INV-91, INV-92.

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
  it("AT-UI-85 should show the editor and the palette with Save, Save as, Undo, Redo and Search at e / [Edit] in the code view, leave the editor at Esc and the edit mode at e, and show the edited text in the view", async () => {
    await start();
    await drop("a\nb\n", "a.py");
    expect(app.elements.editBtn.disabled).toBe(false);
    expect(keydown(document.body, "e").defaultPrevented).toBe(true); // Why: The "e" must not be typed into the editor that it focuses.
    expect([app.codeEdit.editCodeText.isEditing(), app.ui.palette.isShown(), document.body.classList.contains("code-edit")]).toEqual([true, true, true]);
    expect(shownButtons()).toEqual(["paletteSave", "paletteSaveAs", "paletteUndo", "paletteRedo", "paletteFind"]);
    expect(document.activeElement).toBe(textarea());
    type("a\nb\nc\n");
    expect(document.title).toBe(CONFIG.edit.titleUnsavedPrefix + BASE_TITLE);
    expect(keydown(textarea(), "Escape").defaultPrevented).toBe(true);
    expect(document.activeElement).not.toBe(textarea());
    expect(app.codeEdit.editCodeText.isEditing()).toBe(true);
    keydown(document.body, "e");
    expect([app.codeEdit.editCodeText.isEditing(), app.ui.palette.isShown(), document.body.classList.contains("code-edit")]).toEqual([false, false, false]);
    expect(lines()).toEqual(["a", "b", "c", ""]);
    expect(app.elements.fileInfo.textContent).toMatch(/^a\.py {2}\| {2}4 lines/);
    app.elements.editBtn.click();
    expect(app.codeEdit.editCodeText.isEditing()).toBe(true);
    expect(textarea().value).toBe("a\nb\nc\n");
  });

  it("AT-UI-86 should run the editor's Undo from the palette's button (on only when there is a step) and from primary+Z / Shift+Z outside the editor, and leave the browser's in a text entry", async () => {
    await start();
    await drop("a\n", "a.py");
    keydown(document.body, "e");
    const undoBtn = app.paletteRoot().querySelector("#paletteUndo") as Element;
    expect(undoBtn.getAttribute("aria-disabled")).toBe("true");
    type("ab\n");
    app.ui.unsavedMark.askButtons();
    expect(undoBtn.getAttribute("aria-disabled")).toBe("false");
    app.ui.paletteCommands.runCommand("undo");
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

  it("AT-UI-98 should redo in the editor from the palette's Redo (on only with a step), and open Search from its Search (NE-2)", async () => {
    await start();
    await drop("a\n", "a.py");
    keydown(document.body, "e");
    const redoBtn = app.paletteRoot().querySelector("#paletteRedo") as Element;
    type("ab\n");
    app.ui.paletteCommands.runCommand("undo");
    expect(textarea().value).toBe("a\n");
    expect(redoBtn.getAttribute("aria-disabled")).toBe("false");
    app.ui.paletteCommands.runCommand("redo");
    expect(textarea().value).toBe("ab\n");
    expect(redoBtn.getAttribute("aria-disabled")).toBe("true");
    app.ui.paletteCommands.runCommand("find");
    expect([app.search.isShown(), document.activeElement]).toEqual([true, app.searchEl.input]);
  });

  it("AT-UI-87 should write the editor's text at Save (primary+S) while editing, and keep edit mode", async () => {
    await start();
    await drop("a\n", "a.py", fakeFileHandle({ name: "a.py", calls: access.calls }));
    keydown(document.body, "e");
    type("typed\n");
    keydown(textarea(), "s", { ctrlKey: true });
    await settle();
    expect(new TextDecoder().decode(access.writes[0].text as unknown as AllowSharedBufferSource)).toBe("typed\n");
    expect([app.codeEdit.editCodeText.isEditing(), app.codeEdit.editCodeText.isUnsaved(), document.title]).toEqual([true, false, BASE_TITLE]);
  });

  it("AT-UI-88 should end edit mode first at Reload and at a dropped Markdown file, show the Markdown palette again, and not draw the edited text before the Reload (L5)", async () => {
    await start();
    await drop("a\n", "a.py", fakeFileHandle({ name: "a.py", content: ["a\n"] }));
    keydown(document.body, "e");
    await app.ui.reloadDocument();
    expect([app.codeEdit.editCodeText.isEditing(), app.ui.palette.isShown(), app.sourceFileRenderer.showText.mock.calls.length]).toEqual([false, false, 0]);
    expect(app.sourceFileRenderer.reload).toHaveBeenCalledTimes(1);
    keydown(document.body, "e");
    await drop("# Doc\n", "doc.md");
    expect([app.codeEdit.editCodeText.isEditing(), app.ui.palette.isShown(), document.body.classList.contains("code-edit")]).toEqual([false, false, false]);
    keydown(document.body, "e");
    expect(shownButtons()).toContain("paletteBold");
  });

  it("AT-UI-99 (INV-85 (3)) should show the document's text in the view again when a Reload fails after edit mode ended (after its questions) (review L5)", async () => {
    await start();
    await drop("a\n", "a.py", fakeFileHandle({ name: "a.py", content: ["a\n"] }));
    keydown(document.body, "e");
    type("typed\n");
    app.sourceFileRenderer.reload.mockImplementation(async (_handle, _isCurrent, readText) => {
      await readText(new File(["a\n"], "a.py")); // Why: The file is read, checked and asked about here, so edit mode ends.
      throw new Error("gone");
    });
    await app.ui.reloadDocument();
    expect(app.codeEdit.editCodeText.isEditing()).toBe(false);
    expect(app.sourceFileRenderer.showText.mock.calls.map((c) => c[0])).toEqual(["typed\n"]);
    expect(toasts()).toContain(CONFIG.messages.edit.reloadFailed);
  });

  it("AT-UI-100 (INV-85 (5), INV-86) should not compare the text for the unsaved mark on a key, and set the mark exactly when typing stops (typed back: no mark) (review M1)", async () => {
    await start();
    await drop("same\n", "a.py");
    keydown(document.body, "e");
    const compare = vi.spyOn(Object.getPrototypeOf(app.codeEdit.currentCodeDocument.document), "isDirty");
    type("samX\n");
    type("same\n");
    expect(document.title).toBe("* " + BASE_TITLE);
    expect(compare).not.toHaveBeenCalled();
    await new Promise((r) => setTimeout(r, CONFIG.codeEdit.highlightPauseMs + 20));
    expect(compare).toHaveBeenCalled();
    expect([document.title, app.ui.paletteCommands.buttonStates().undo]).toEqual([BASE_TITLE, false]);
  });

  it("AT-UI-101 (INV-92 (4)) should name Option for the fold keys in the key hint of the code view on a Mac (NE-23; review L12)", async () => {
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

  it("AT-UI-102 (INV-89, INV-18) should open a UTF-16 .txt with a BOM (its NUL bytes are not U+0000), and refuse the same bytes without a BOM, which decode as UTF-8 with U+0000 (review L19, owner ruling AQ11)", async () => {
    await start();
    const alert = vi.spyOn(window, "alert").mockImplementation(() => {});
    const le = Uint8Array.from([0xff, 0xfe, 0x61, 0x00, 0x0a, 0x00]);
    dialog.askOpen.mockResolvedValue({ encoding: "utf-16le", lineEndingMode: "\n" }); // Why: A file that is not UTF-8 opens the open dialog (NE-15).
    await drop(le, "x.txt");
    expect(alert).not.toHaveBeenCalled();
    expect([app.codeEdit.currentCodeDocument.currentText(), app.codeEdit.currentCodeDocument.document?.encoding]).toEqual(["a\n", "utf-16le"]);
    await drop(le.slice(2), "y.txt");
    expect(alert).toHaveBeenCalledWith(CONFIG.fileDrop.messages.binaryFile);
    expect(app.codeEdit.currentCodeDocument.currentText()).toBe("a\n");
  });

  it("AT-UI-89 should close the command palette, then Search, then the Index at Esc outside the editor in edit mode, and keep edit mode", async () => {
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
    expect([app.search.isShown(), app.index.isShown()]).toEqual([false, true]);
    keydown(document.body, "Escape");
    expect([app.search.isShown(), app.index.isShown(), app.codeEdit.editCodeText.isEditing(), app.ui.palette.isShown()]).toEqual([false, false, true, true]);
  });
});

describe("UIController: JSON fold keys and the command palette (INV-92)", () => {
  it("AT-UI-90 should fold / unfold the text shown at Ctrl+Left / Ctrl+Right in the view without an unsaved mark, and not take the keys in a text entry", async () => {
    await start();
    await drop(JSON_TEXT, "a.json");
    expect(keydown(document.body, "ArrowLeft", { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(lines().join("\n")).toBe(JSON_FOLDED);
    expect([app.codeEdit.editCodeText.isUnsaved(), document.title]).toEqual([false, BASE_TITLE]);
    keydown(document.body, "ArrowRight", { ctrlKey: true });
    expect(lines().join("\n")).toBe(JSON_TEXT);
    expect(keydown(app.elements.editor, "ArrowLeft", { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(keydown(document.body, "ArrowLeft", { ctrlKey: true, shiftKey: true }).defaultPrevented).toBe(false);
    expect(lines().join("\n")).toBe(JSON_TEXT);
  });

  it("AT-UI-91 should fold the editor's text at Ctrl+Left outside the editor in edit mode (unsaved, one undo step)", async () => {
    await start();
    await drop(JSON_TEXT, "a.json");
    keydown(document.body, "e");
    textarea().blur();
    keydown(document.body, "ArrowLeft", { ctrlKey: true });
    expect([textarea().value, app.codeEdit.editCodeText.isUnsaved()]).toEqual([JSON_FOLDED, true]);
    keydown(document.body, "z", { ctrlKey: true });
    expect(textarea().value).toBe(JSON_TEXT);
  });

  it("AT-UI-92 should fold and unfold at Option+Left / Option+Right on a Mac, and not take Ctrl+Left", async () => {
    await start({ isApple: true });
    await drop(JSON_TEXT, "a.json");
    expect(keydown(document.body, "ArrowLeft", { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(lines().join("\n")).toBe(JSON_TEXT);
    expect(keydown(document.body, "ArrowLeft", { altKey: true }).defaultPrevented).toBe(true);
    expect(lines().join("\n")).toBe(JSON_FOLDED);
    keydown(document.body, "ArrowRight", { altKey: true });
    expect(lines().join("\n")).toBe(JSON_TEXT);
  });

  it("AT-UI-93 should not take the fold keys for a file that is not JSON, say at p that folding is for JSON, and keep [Commands] off", async () => {
    await start();
    await drop("a\n", "a.py");
    expect(keydown(document.body, "ArrowLeft", { ctrlKey: true }).defaultPrevented).toBe(false);
    keydown(document.body, "p");
    expect(toasts()).toEqual([CONFIG.messages.codeEdit.foldJsonOnly]);
    expect([app.commandsBtn.disabled, (app.ui.codeCommands as CodeCommandPalette).isShown()]).toEqual([true, false]);
  });

  it("AT-UI-94 should open the command palette at p and at [Commands] for JSON, fold and unfold the view from its buttons, and go off again in the Markdown view", async () => {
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
  it("AT-UI-103 (INV-92 (4)) should take a held Ctrl+Left and Ctrl+Right on the page and fold once, and not take Ctrl+Left during IME composition", async () => {
    await start();
    await drop(JSON_TEXT, "a.json");
    expect(keydown(document.body, "ArrowLeft", { ctrlKey: true, isComposing: true }).defaultPrevented).toBe(false);
    expect(lines().join("\n")).toBe(JSON_TEXT);
    keydown(document.body, "ArrowLeft", { ctrlKey: true });
    for (const key of ["ArrowLeft", "ArrowRight"]) {
      expect(keydown(document.body, key, { ctrlKey: true, repeat: true }).defaultPrevented, key).toBe(true);
      expect(lines().join("\n"), key).toBe(JSON_FOLDED);
    }
  });

  it("AT-UI-104 (5.19.7, INV-14) should leave e and p typed in the editor as characters (edit mode and the command palette stay as they are)", async () => {
    await start();
    await drop(JSON_TEXT, "a.json");
    keydown(document.body, "e");
    expect(keydown(textarea(), "e").defaultPrevented).toBe(false);
    expect(keydown(textarea(), "p").defaultPrevented).toBe(false);
    expect([app.codeEdit.editCodeText.isEditing(), (app.ui.codeCommands as CodeCommandPalette).isShown()]).toEqual([true, false]);
  });

  it("AT-UI-105 (INV-58) should run Save as at primary+Shift+S in the code view (the save dialog with the file's name)", async () => {
    await start();
    await drop("a\n", "a.py");
    expect(keydown(document.body, "s", { ctrlKey: true, shiftKey: true }).defaultPrevented).toBe(true);
    await settle();
    expect(access.calls[0]).toBe("startSavePicker:a.py");
  });

  it("AT-UI-106 (INV-91 (2)) should make the Index follow the editor's text when typing stops", async () => {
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
  it("AT-UI-95 should turn the Index on for JSON (its keys, after a fold too), and off for a language without an outline", async () => {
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

  it("AT-UI-96 should put the caret at the start of its line for a pick in the Index in edit mode", async () => {
    await start();
    await drop(JSON_TEXT, "a.json");
    keydown(document.body, "i");
    keydown(document.body, "e");
    vi.spyOn(app.index.scrollMemento, "scrollTargetTo").mockImplementation(() => {});
    (app.indexPanel.querySelectorAll(".index-entry")[2] as HTMLElement).click();
    expect(textarea().selectionStart).toBe(JSON_TEXT.indexOf('  "c"'));
  });

  it("AT-UI-97 should change the editor's text at Replace in edit mode, and take it back at primary+Z outside the editor", async () => {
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
    expect([textarea().value, app.codeEdit.editCodeText.isUnsaved()]).toEqual(["cow dog cow\n", true]);
    keydown(app.searchEl.panel, "Escape");
    keydown(document.body, "z", { ctrlKey: true });
    expect(textarea().value).toBe("cat dog cat\n");
    keydown(document.body, "e");
    expect([app.searchEl.replaceRow.hidden, app.searchEl.replaceOne.disabled]).toEqual([true, true]);
  });

  it("AT-UI-97b (INV-80 (5)) should make Replace follow the palette's own paths around the code edit mode (the view switch, Esc, Clear; beta7 fix)", async () => {
    await start();
    await drop("# A\n\nsome text\n", "a.md");
    keydown(document.body, "e");
    expect(app.searchEl.replaceOne.disabled).toBe(false);
    await drop("cat dog\n", "a.txt"); // Why: The switch to the code view hides the palette (11-c viewSwitchedToCode).
    expect([app.ui.palette.isShown(), app.searchEl.replaceOne.disabled]).toEqual([false, true]);
    keydown(document.body, "e");
    expect(app.searchEl.replaceOne.disabled).toBe(false);
    keydown(document.body, "Escape"); // Why: The code edit mode stays at Esc (SC-27).
    expect([app.codeEdit.editCodeText.isEditing(), app.searchEl.replaceOne.disabled]).toEqual([true, false]);
    app.ui.opening.clearDocument();
    expect([app.ui.palette.isShown(), app.searchEl.replaceOne.disabled]).toEqual([false, true]);
  });
});

describe("UIController: the open checks of a dropped file (INV-18; owner rulings AQ1, AQ6, AQ9, AQ11)", () => {
  /** Summary: The function shall show a code file a.py and return the spy that records the alerts. */
  async function withCodeFile() {
    await start();
    await drop("a\n", "a.py");
    const alert = vi.spyOn(window, "alert").mockImplementation(() => {});
    return alert;
  }
  const unchanged = () => {
    expect([app.drawing.viewKind.isCodeViewActive(), app.codeEdit.currentCodeDocument.currentText()]).toEqual([true, "a\n"]);
    expect(window.confirm).not.toHaveBeenCalled();
  };

  it("AT-FT-06 (INV-18) should refuse a text that holds U+0000 after decoding before the open dialog asks anything, and change nothing (AQ11)", async () => {
    const alert = await withCodeFile();
    // Why: These bytes are not valid UTF-8, so they are decoded as Shift_JIS, which keeps the NUL byte as U+0000.
    await drop(Uint8Array.from([0x82, 0xa0, 0x00, 0x0a]), "b.py");
    expect(alert).toHaveBeenCalledWith(CONFIG.fileDrop.messages.binaryFile);
    expect(dialog.askOpen).not.toHaveBeenCalled();
    unchanged();
  });

  it("AT-FT-07 (INV-18) should check the whole text, not only the first 8 KB, for a listed extension too (AQ11)", async () => {
    const alert = await withCodeFile();
    await drop("x".repeat(10000) + "\u0000\n", "late.txt");
    expect(alert).toHaveBeenCalledWith(CONFIG.fileDrop.messages.binaryFile);
    unchanged();
  });

  it("AT-FT-08 (INV-18) should refuse a UTF-16 file with a BOM whose text holds U+0000 before the dialog (AQ11)", async () => {
    const alert = await withCodeFile();
    await drop(Uint8Array.from([0xff, 0xfe, 0x61, 0x00, 0x00, 0x00]), "w.txt");
    expect(alert).toHaveBeenCalledWith(CONFIG.fileDrop.messages.binaryFile);
    expect(dialog.askOpen).not.toHaveBeenCalled();
    unchanged();
  });

  it("AT-FT-09 (INV-18) should refuse a text that holds U+0000 in the encoding chosen in the open dialog too, and change nothing (AQ11)", async () => {
    const alert = await withCodeFile();
    dialog.askOpen.mockResolvedValue({ encoding: "utf-8", lineEndingMode: "\n" }); // Why: The UTF-16 bytes are read as UTF-8 here.
    await drop(Uint8Array.from([0xff, 0xfe, 0x61, 0x00]), "w.txt");
    expect(dialog.askOpen).toHaveBeenCalledTimes(1);
    expect(alert).toHaveBeenCalledWith(CONFIG.fileDrop.messages.binaryFile);
    unchanged();
  });

  it("AT-FT-10 (INV-18) should refuse a .md whose text holds U+0000, and change nothing (AQ11)", async () => {
    const alert = await withCodeFile();
    await drop("# Title\n\u0000\n", "n.md");
    expect(alert).toHaveBeenCalledWith(CONFIG.fileDrop.messages.binaryFile);
    unchanged();
  });

  it("AT-FT-11 (INV-18) should refuse a file of no listed type with notAllowed before it is read, and change nothing (AQ1, D29)", async () => {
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

  it("AT-FT-12 (INV-18) should open .markdown in the Markdown preview, and LICENSE and .vue in the code view (.vue colored as XML) (AQ9)", async () => {
    const alert = await withCodeFile();
    await drop("# Notes\n", "notes.markdown");
    expect([app.drawing.viewKind.isCodeViewActive(), app.drawing.body.getBody()]).toEqual([false, "# Notes\n"]);
    await drop("MIT License\n", "LICENSE");
    expect([app.drawing.viewKind.isCodeViewActive(), app.codeEdit.currentCodeDocument.currentText(), languageOrPlaintext(app.codeEdit.currentCodeDocument.fileName())]).toEqual([true, "MIT License\n", "plaintext"]);
    await drop("<template></template>\n", "a.vue");
    expect([app.codeEdit.currentCodeDocument.currentText(), languageOrPlaintext(app.codeEdit.currentCodeDocument.fileName())]).toEqual(["<template></template>\n", "xml"]);
    expect(alert).not.toHaveBeenCalled();
  });
});

/** Summary: The function shall give the page a registry of highlights, whose ranges marked() reads. */
function stubHighlights() {
  vi.stubGlobal("Highlight", class extends Set<Range> {
    constructor(...ranges: Range[]) {
      super(ranges);
    }
  });
  vi.stubGlobal("CSS", { highlights: new Map() });
}

/** Summary: The function shall return the text of each mark of the current match, and whether the mark is on a line of the page. */
const marked = () => [...((CSS.highlights as unknown as Map<string, Set<Range>>).get("grsmd-find-current") ?? [])].map((range) => [range.toString(), range.startContainer.isConnected]);

// Spec: INV-80 (4), INV-127 (1), AT-UI-113.
it("AT-UI-113 should mark the current match of Search again when the code view is drawn again with its late colors", async () => {
  stubHighlights();
  Range.prototype.getBoundingClientRect = () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }) as DOMRect;
  try {
    await start();
    await drop("a = 1\n", "a.py");
    vi.spyOn(app.search.scrollMemento, "scrollTargetTo").mockImplementation(() => {});
    app.search.open();
    app.searchEl.input.value = "a";
    app.search._search();
    app.sourceFileRenderer.showText("a = 1\n"); // Why: The late colors replace the lines, and the mark loses its text with the old ones.
    expect(marked().map(([text]) => text)).toEqual([""]);
    app.ui.onCodeViewRecolored({ fileName: "a.py", fileSize: 6, lineCount: 2, language: "python", updatedAtStr: "" });
    expect(marked()).toEqual([["a", true]]);
  } finally {
    delete (Range.prototype as Partial<Range>).getBoundingClientRect;
  }
});

// Spec: 3.3, AT-UI-137.
// Why: The parts of setupApp open a turn at every call from outside, which would hide a missing one, so the method runs here on a page of its own.
it("AT-UI-137 should show the late colors in a turn of the queue that it opens itself", () => {
  const turn = new EventTurn();
  const order: string[] = [];
  const page = {
    turn,
    chrome: { showCodeFileInfo: () => order.push("file info") },
    documentFind: { refresh: () => turn.add(() => order.push("work of the search")) },
  } as unknown as UIController;
  UIController.prototype.onCodeViewRecolored.call(page, { fileName: "a.py", fileSize: 6, lineCount: 2, language: "python", updatedAtStr: "" });
  expect(order).toEqual(["file info", "work of the search"]);
});

// Spec: INV-80 (3), INV-90 (7), AT-UI-114.
it.each([["edit mode", true], ["the view", false]])("AT-UI-114 should mark the current match again, and keep the view and the selection, when a Save as that changes the language writes the text again in %s", async (_where, isEditing) => {
  stubHighlights();
  Range.prototype.getBoundingClientRect = () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }) as DOMRect;
  try {
    await start();
    await drop("a cat\ncat dog\n", "a.txt");
    if (isEditing) keydown(document.body, "e");
    const scrollTargetTo = vi.spyOn(app.search.scrollMemento, "scrollTargetTo").mockImplementation(() => {});
    app.search.open();
    app.searchEl.input.value = "cat";
    app.search._search();
    expect(marked()).toEqual([["cat", true]]);
    const moves = scrollTargetTo.mock.calls.length;
    access.startSavePicker = async () => fakeFileHandle({ name: "b.py", calls: access.calls }) as unknown as FileSystemFileHandle;
    await app.codeEdit.saveCodeDocument.saveAs();
    expect([languageOrPlaintext(app.codeEdit.currentCodeDocument.fileName()), app.codeEdit.editCodeText.isEditing()]).toEqual(["python", isEditing]);
    expect(marked()).toEqual([["cat", true]]);
    expect(scrollTargetTo).toHaveBeenCalledTimes(moves);
    if (isEditing) expect([textarea().selectionStart, textarea().selectionEnd]).toEqual([2, 5]);
  } finally {
    delete (Range.prototype as Partial<Range>).getBoundingClientRect;
  }
});
