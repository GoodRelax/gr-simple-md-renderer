import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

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
import { shortcutLetter, isSecondSaveAsKey } from "../js/utils.ts";
import { setupApp, dropEvent, settle } from "./helpers/appStack.ts";
import { tap, pointer, keydown } from "./helpers/editDom.ts";
import { fakeFileAccess, fakeFileHandle, deferred } from "./helpers/fakeFs.ts";
import type { TestApp } from "./helpers/appStack.ts";
import type { FakeFileAccess } from "./helpers/fakeFs.ts";
import type { MarkdownBlock } from "../js/classes/MarkdownBlockModel.ts";

// Spec: INV-14, INV-58 to INV-60.

const DOC = "# Title\n\nHello word here.\n\nSecond para.\n";
const isPara = (start: string) => (b: MarkdownBlock) => b.type === "paragraph" && b.raw.startsWith(start);

let app: TestApp;
let access: FakeFileAccess;

beforeEach(() => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.mocked(showToast).mockClear();
});

afterEach(() => {
  app?.teardown();
  app = null as unknown as TestApp;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function withDocument({ isApple = false, permission, doc = DOC, withSearch = false }: { isApple?: boolean; permission?: Promise<PermissionState>; doc?: string; withSearch?: boolean } = {}) {
  access = fakeFileAccess();
  app = await setupApp({ fileAccess: access, isApple, withSearch });
  const handle = fakeFileHandle({ name: "doc.md", content: [doc], calls: access.calls, permission });
  document.dispatchEvent(dropEvent(new File([doc], "doc.md", { lastModified: 1000 }), handle));
  await settle();
  return app;
}

const btn = (id: string) => app.paletteRoot().querySelector(`#${id}`);
const showPalette = () => keydown(document.body, "e");
const ctrl = (el: HTMLElement, key: string, init = {}) => keydown(el, key, { ctrlKey: true, code: `Key${key.toUpperCase()}`, ...init });

function open(pred: (block: MarkdownBlock) => boolean) {
  tap(app.block(pred).el.firstElementChild as HTMLElement);
  return app.blockEditor();
}

function commitChange(pred: (block: MarkdownBlock) => boolean, text: string) {
  const ta = open(pred);
  ta.value = text;
  ta.dispatchEvent(new Event("input", { bubbles: true }));
  pointer(document.body, "pointerdown");
}

describe("AT-KEY-01 shortcutLetter: the INV-14 formula (pure)", () => {
  const ev = (init: Partial<KeyboardEvent>) => ({ key: "s", code: "KeyS", ctrlKey: false, metaKey: false, altKey: false, repeat: false, isComposing: false, keyCode: 83, ...init });
  it.each([
    ["Windows Ctrl+S", ev({ ctrlKey: true }), false, "s"],
    ["Windows Ctrl+Shift+S (key is S)", ev({ ctrlKey: true, key: "S", shiftKey: true }), false, "s"],
    ["Windows Meta+S", ev({ metaKey: true }), false, null],
    ["Windows Ctrl+Meta+S", ev({ ctrlKey: true, metaKey: true }), false, null],
    ["Mac Cmd+S", ev({ metaKey: true }), true, "s"],
    ["Mac Ctrl+S (not taken, INV-14 (2): the primary key is Cmd)", ev({ ctrlKey: true }), true, null],
    ["Mac Cmd+Ctrl+S", ev({ ctrlKey: true, metaKey: true }), true, null],
    ["AltGr (Ctrl+Alt)", ev({ ctrlKey: true, altKey: true }), false, null],
    ["Alt", ev({ altKey: true }), false, null],
    ["repeat keeps its letter (the caller takes it and runs nothing)", ev({ ctrlKey: true, repeat: true }), false, "s"],
    ["IME isComposing", ev({ ctrlKey: true, isComposing: true }), false, null],
    ["IME keyCode 229", ev({ ctrlKey: true, keyCode: 229 }), false, null],
    ["Russian layout: key \u044b, code KeyS", ev({ ctrlKey: true, key: "\u044b" }), false, "s"],
    ["Latin key wins over code (AZERTY z on KeyW)", ev({ ctrlKey: true, key: "z", code: "KeyW" }), false, "z"],
    ["non-letter key, non-letter code", ev({ ctrlKey: true, key: "1", code: "Digit1" }), false, null],
    ["no modifier", ev({}), false, null],
  ])("should give the letter of the row, or none, for %s", (_name, e, isApple, expected) => {
    expect(shortcutLetter(e, isApple)).toBe(expected);
  });
});

describe("AT-KEY-02 primary + S / Shift+S: Save / Save as in the Markdown view (INV-58)", () => {
  it("should take it with the palette closed, too, with Shift as Save as", async () => {
    await withDocument();
    const save = vi.spyOn(app.ui, "requestSave");
    const saveAs = vi.spyOn(app.ui, "requestSaveAs");
    expect(app.ui.palette.isShown()).toBe(false);
    const e = ctrl(document.body, "s");
    expect(e.defaultPrevented).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
    const e2 = ctrl(document.body, "S", { shiftKey: true });
    expect(e2.defaultPrevented).toBe(true);
    expect(saveAs).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("should take it in the block editor and in #editor too (before the INV-14 guard), committing the editor first", async () => {
    await withDocument();
    showPalette();
    const ta = open(isPara("Hello"));
    ta.value = "Hello saved.";
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    const e = ctrl(ta, "s");
    expect(e.defaultPrevented).toBe(true);
    expect(app.orchestrator.getBody()).toContain("Hello saved.");
    expect(app.blockEditor()).toBeNull();
    app.elements.editor.focus();
    const save = vi.spyOn(app.ui, "requestSave");
    expect(ctrl(app.elements.editor, "s").defaultPrevented).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("should start the permission request inside the keydown (synchronous start, INV-33)", async () => {
    await withDocument();
    access.calls.length = 0;
    ctrl(document.body, "s");
    expect(access.calls[0]).toBe("startPermissionRequest"); // Why: The request starts before the first await.
  });

  it("should ignore it while a save is running (11-e), with one write only", async () => {
    const permission = deferred<PermissionState>();
    await withDocument({ permission: permission.promise });
    showPalette();
    commitChange(isPara("Hello"), "Hello changed.");
    ctrl(document.body, "s");
    const second = ctrl(document.body, "s");
    expect(second.defaultPrevented).toBe(true); // Why: The browser's "Save page" is stopped too.
    permission.resolve("granted");
    await settle();
    expect(access.calls.filter((c: string) => c.startsWith("writeFile:"))).toHaveLength(1);
  });

  it("should take it in the initial state too but save nothing (owner ruling: GRSMD owns Ctrl+S), and save the code file in the code view (INV-90)", async () => {
    // Why: The save dialog stays open, as the test ends before it answers.
    access = fakeFileAccess({ picker: new Promise(() => {}) });
    app = await setupApp({ fileAccess: access, codeDialog: { askOpen: vi.fn(), askSaveEncoding: vi.fn() } });
    expect(ctrl(document.body, "s").defaultPrevented).toBe(true);
    app.elements.editor.focus();
    expect(ctrl(app.elements.editor, "S", { shiftKey: true }).defaultPrevented).toBe(true);
    expect(access.calls).toEqual([]);
    const save = vi.spyOn(app.ui, "requestSave");
    document.dispatchEvent(dropEvent(new File(["x = 1\n"], "a.py"), null));
    await settle();
    expect(ctrl(document.body, "s").defaultPrevented).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
    // Why: With no file handle the save dialog is started inside the keydown (INV-33).
    expect(access.calls).toEqual(["startSavePicker:a.py"]);
  });

  it("should save on the first keydown of a held key, and take the repeats and do nothing (owner ruling)", async () => {
    await withDocument();
    const save = vi.spyOn(app.ui, "requestSave");
    expect(ctrl(document.body, "s").defaultPrevented).toBe(true);
    for (let i = 0; i < 3; i++) expect(ctrl(document.body, "s", { repeat: true }).defaultPrevented).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("should save on Cmd+S on a Mac and leave Ctrl+S to the browser", async () => {
    await withDocument({ isApple: true });
    const save = vi.spyOn(app.ui, "requestSave");
    expect(ctrl(document.body, "s").defaultPrevented).toBe(false);
    expect(keydown(document.body, "s", { metaKey: true, code: "KeyS" }).defaultPrevented).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("should not take it with AltGr or during IME, take a repeat but save nothing, and use the code for a non-Latin layout", async () => {
    await withDocument();
    const save = vi.spyOn(app.ui, "requestSave");
    expect(ctrl(document.body, "s", { altKey: true, modifierAltGraph: true }).defaultPrevented).toBe(false);
    expect(ctrl(document.body, "s", { repeat: true }).defaultPrevented).toBe(true);
    expect(ctrl(document.body, "s", { isComposing: true }).defaultPrevented).toBe(false);
    expect(save).not.toHaveBeenCalled();
    expect(keydown(document.body, "\u044b", { ctrlKey: true, code: "KeyS" }).defaultPrevented).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
  });
});

describe("AT-KEY-10 isSecondSaveAsKey: Ctrl+Alt+S, not a letter typed with AltGr (INV-58)", () => {
  const press = (key: string, init: KeyboardEventInit = {}) => new KeyboardEvent("keydown", { key, code: "KeyS", ctrlKey: true, altKey: true, ...init });
  it.each([
    ["Ctrl+Alt+S", press("s"), false, true],
    ["with Caps Lock", press("S"), false, true],
    ["a repeat (the caller takes it and runs nothing)", press("s", { repeat: true }), false, true],
    ["AltGr+S that types a letter (Polish)", press("\u015b", { modifierAltGraph: true }), false, false],
    ["AltGr+S on a layout with nothing there", press("s", { modifierAltGraph: true }), false, false],
    ["another letter and no sign of AltGr: the typing goes first", press("\u015b"), false, false],
    ["a dead key", press("Dead"), false, false],
    ["with Shift", press("S", { shiftKey: true }), false, false],
    ["with Meta", press("s", { metaKey: true }), false, false],
    ["without Ctrl", press("s", { ctrlKey: false }), false, false],
    ["without Alt", press("s", { altKey: false }), false, false],
    ["another key", press("a", { code: "KeyA" }), false, false],
    ["IME isComposing", press("s", { isComposing: true }), false, false],
    ["IME keyCode 229", press("s", { keyCode: 229 }), false, false],
    ["a Mac", press("s"), true, false],
  ])("should answer %s as the row says", (_name, e, isApple, expected) => {
    expect(isSecondSaveAsKey(e, isApple)).toBe(expected);
  });
});

describe("AT-KEY-11 Ctrl+Alt+S does what Ctrl+Shift+S does, in every view (INV-58, INV-90)", () => {
  const KEYS: [name: string, init: KeyboardEventInit][] = [["Ctrl+Shift+S", { key: "S", shiftKey: true }], ["Ctrl+Alt+S", { altKey: true }]];

  it.each(KEYS)("should do nothing in the initial state and on repeats, and save as in the Markdown view, the top box, an open block and cell, for %s", async (_name, init) => {
    access = fakeFileAccess();
    app = await setupApp({ fileAccess: access });
    expect(ctrl(document.body, "s", init).defaultPrevented).toBe(true);
    expect(access.calls).toEqual([]);
    const saveAs = vi.spyOn(app.ui, "requestSaveAs").mockResolvedValue(undefined);
    const save = vi.spyOn(app.ui, "requestSave").mockResolvedValue(undefined);
    document.dispatchEvent(dropEvent(new File(["Hello word here.\n\n| a |\n|---|\n| b |\n"], "doc.md"), null));
    await settle();
    ctrl(document.body, "s", init);
    expect(ctrl(document.body, "s", { ...init, repeat: true }).defaultPrevented).toBe(true);
    expect(saveAs).toHaveBeenCalledTimes(1);
    ctrl(app.elements.editor, "s", init);
    showPalette();
    ctrl(open(isPara("Hello")), "s", init);
    tap(app.preview.querySelector("td") as HTMLElement);
    ctrl(app.preview.querySelector(".grsmd-cell-editing") as HTMLElement, "s", init);
    expect(saveAs).toHaveBeenCalledTimes(4);
    expect(save).not.toHaveBeenCalled();
  });

  it.each(KEYS)("should save as the code file in the view and in the code editor for %s", async (_name, init) => {
    access = fakeFileAccess();
    app = await setupApp({ fileAccess: access, codeDialog: { askOpen: vi.fn(), askSaveEncoding: vi.fn() }, codeEditor: true, withIndex: true, withSearch: true });
    document.dispatchEvent(dropEvent(new File(["x = 1\n"], "a.py"), null));
    await settle();
    const saveAs = vi.spyOn(app.ui, "requestSaveAs").mockResolvedValue(undefined);
    ctrl(document.body, "s", init);
    showPalette();
    const textarea = app.preview.querySelector("textarea.code-edit-input") as HTMLTextAreaElement;
    expect(ctrl(textarea, "s", init).defaultPrevented).toBe(true);
    expect(saveAs).toHaveBeenCalledTimes(2);
  });

  it("should leave Ctrl+Option+S and Cmd+Option+S to the typing on a Mac", async () => {
    await withDocument({ isApple: true });
    const saveAs = vi.spyOn(app.ui, "requestSaveAs");
    expect(ctrl(document.body, "s", { altKey: true }).defaultPrevented).toBe(false);
    expect(keydown(document.body, "s", { metaKey: true, altKey: true, code: "KeyS" }).defaultPrevented).toBe(false);
    expect(saveAs).not.toHaveBeenCalled();
  });
});

describe("AT-KEY-12 the help and README name the second key of Save as that the app listens for (INV-58)", () => {
  it.each([["../help/help-en.html", 2], ["../help/help-ja.html", 2], ["../../README.md", 2]])("should name the second key in %s beside each Ctrl+Shift+S", (file, count) => {
    const text = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), file), "utf8").replace(/<\/?code>|`/g, "");
    const lines = text.split("\n").filter((line) => line.includes("Ctrl+Shift+S"));
    expect(lines).toHaveLength(count);
    for (const line of lines) expect(line).toContain(CONFIG.secondSaveAsKey.label);
  });
});

describe("AT-KEY-03 primary + Z: the unit Undo in edit mode (INV-59, ruling Q2 / Q3)", () => {
  it("should not take it and undo nothing with edit mode off (Q3)", async () => {
    await withDocument();
    showPalette();
    commitChange(isPara("Hello"), "Hello changed.");
    showPalette();
    expect(app.ui.palette.isShown()).toBe(false);
    expect(ctrl(document.body, "z").defaultPrevented).toBe(false);
    expect(app.orchestrator.getBody()).toContain("Hello changed.");
  });

  it("(c) should take it in edit mode with no editor and undo the last unit", async () => {
    await withDocument();
    showPalette();
    commitChange(isPara("Hello"), "Hello changed.");
    const e = ctrl(document.body, "z");
    expect(e.defaultPrevented).toBe(true);
    expect(app.orchestrator.getBody()).toBe(DOC);
  });

  it("(a) should leave it to the browser with the focus in #editor or in another input", async () => {
    await withDocument();
    showPalette();
    commitChange(isPara("Hello"), "Hello changed.");
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();
    expect(ctrl(input, "z").defaultPrevented).toBe(false);
    input.remove();
    app.elements.editor.focus();
    expect(ctrl(app.elements.editor, "z").defaultPrevented).toBe(false);
    expect(app.orchestrator.getBody()).toContain("Hello changed.");
  });

  it("(b) should leave a block editor with a change to the browser's character Undo, with the editor staying open", async () => {
    await withDocument();
    showPalette();
    const ta = open(isPara("Hello"));
    ta.value = "Hello typed.";
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    const e = ctrl(ta, "z");
    expect(e.defaultPrevented).toBe(false);
    expect(app.blockEditor()).toBe(ta);
    expect(ta.value).toBe("Hello typed.");
  });

  it("(c) should take it in a block editor without a change, close the editor and undo the last unit", async () => {
    await withDocument();
    showPalette();
    commitChange(isPara("Hello"), "Hello changed.");
    const ta = open(isPara("Second"));
    const e = ctrl(ta, "z");
    expect(e.defaultPrevented).toBe(true);
    expect(app.blockEditor()).toBeNull();
    expect(app.orchestrator.getBody()).toBe(DOC);
  });

  it("(c) should undo nothing, render #editor and show the toast with unrendered #editor changes (INV-45)", async () => {
    await withDocument();
    showPalette();
    commitChange(isPara("Hello"), "Hello changed.");
    app.elements.editor.value = app.elements.editor.value + "Typed\n";
    app.elements.editor.dispatchEvent(new Event("input", { bubbles: true }));
    const undo = vi.spyOn(app.orchestrator, "undoLastCommit");
    document.body.focus();
    expect(ctrl(document.body, "z").defaultPrevented).toBe(true);
    expect(undo).not.toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledWith(CONFIG.messages.edit.editorRenderedFirst, CONFIG.codeView.toastDurationMs);
    expect(app.orchestrator.getBody()).toContain("Typed");
  });

  it("should take it and undo while minimized (still edit mode, Q3)", async () => {
    await withDocument();
    showPalette();
    commitChange(isPara("Hello"), "Hello changed.");
    app.ui.palette.dispatchDisplay("minimizeToggled");
    expect(app.ui.palette.isMinimized()).toBe(true);
    expect(ctrl(document.body, "z").defaultPrevented).toBe(true);
    expect(app.orchestrator.getBody()).toBe(DOC);
  });

  it("(c) should apply and undo the change of a changed editor with the focus outside, and keep the record before (11-c [hasUncommittedChange], D3)", async () => {
    await withDocument();
    showPalette();
    commitChange(isPara("Hello"), "Hello changed.");
    const ta = open(isPara("Second"));
    ta.value = "Second typed.";
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    ta.blur(); // Why: The blur stands for, e.g., Tab out of the editor.
    expect(ctrl(document.body, "z").defaultPrevented).toBe(true);
    expect(app.blockEditor()).toBeNull();
    expect(app.orchestrator.getBody()).toContain("Hello changed.");
    expect(app.orchestrator.getBody()).not.toContain("Second typed.");
    expect(app.orchestrator.canUndo()).toBe(true);
    expect(app.orchestrator.canRedo()).toBe(true);
  });

  it("should undo once for a held key, and take the repeats and do nothing", async () => {
    await withDocument();
    showPalette();
    commitChange(isPara("Hello"), "Hello changed.");
    const undo = vi.spyOn(app.orchestrator, "undoLastCommit");
    ctrl(document.body, "z");
    expect(ctrl(document.body, "z", { repeat: true }).defaultPrevented).toBe(true);
    expect(undo).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["Ctrl+Shift+Z", (el: HTMLElement) => ctrl(el, "Z", { shiftKey: true })],
    ["Ctrl+Y", (el: HTMLElement) => ctrl(el, "y")],
  ])("AT-KEY-08a should take %s in edit mode with the focus outside and bring the last undone unit back (D5, D7)", async (_name, redo) => {
    await withDocument();
    showPalette();
    commitChange(isPara("Hello"), "Hello changed.");
    expect(redo(document.body).defaultPrevented).toBe(true); // Why: There is nothing to redo yet.
    expect(app.orchestrator.getBody()).toContain("Hello changed.");
    ctrl(document.body, "z");
    expect(app.orchestrator.getBody()).toBe(DOC);
    expect(redo(document.body).defaultPrevented).toBe(true);
    expect(app.orchestrator.getBody()).toContain("Hello changed.");
    expect(app.orchestrator.canRedo()).toBe(false);
  });

  it("AT-KEY-08b should leave Redo in a block editor to the browser, changed or not, and with the focus outside do nothing for a changed editor (R2) and close and redo for an unchanged one (ruling M5)", async () => {
    await withDocument();
    showPalette();
    commitChange(isPara("Hello"), "Hello changed.");
    ctrl(document.body, "z");
    const ta = open(isPara("Second"));
    ta.value = "Second typed.";
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    expect(ctrl(ta, "y").defaultPrevented).toBe(false); // Why: The key is the browser's (b).
    // Why: With the typing undone by the browser the editor is as opened, and Redo is still the browser's.
    ta.value = "Second para.";
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    expect(app.ui.blockEdit.hasUncommittedChange()).toBe(false);
    for (const redo of [() => ctrl(ta, "y"), () => ctrl(ta, "Z", { shiftKey: true })]) {
      expect(redo().defaultPrevented).toBe(false);
      expect(app.blockEditor()).toBe(ta);
      expect(app.orchestrator.canRedo()).toBe(true);
    }
    ta.value = "Second typed.";
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    ta.blur();
    expect(ctrl(document.body, "y").defaultPrevented).toBe(true); // Why: The key is taken and nothing is done (R2).
    expect(app.blockEditor()).toBe(ta);
    expect(app.orchestrator.canRedo()).toBe(true);
    ta.value = "Second para.";
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    expect(ctrl(document.body, "y").defaultPrevented).toBe(true); // Why: Unchanged, with the focus outside, it is the unit Redo.
    expect(app.blockEditor()).toBeNull();
    expect(app.orchestrator.getBody()).toContain("Hello changed.");
  });

  it("AT-KEY-08c should not take Redo outside edit mode, in #editor, or on Apple with Ctrl+Y, and take Cmd+Shift+Z as Redo on Apple", async () => {
    await withDocument();
    expect(ctrl(document.body, "y").defaultPrevented).toBe(false); // Why: The palette is hidden (Q3).
    showPalette();
    app.elements.editor.focus();
    expect(ctrl(app.elements.editor, "y").defaultPrevented).toBe(false); // Why: This is case (a).
    app.teardown();
    await withDocument({ isApple: true });
    showPalette();
    commitChange(isPara("Hello"), "Hello changed.");
    keydown(document.body, "z", { metaKey: true, code: "KeyZ" });
    expect(app.orchestrator.getBody()).toBe(DOC);
    expect(keydown(document.body, "y", { ctrlKey: true, code: "KeyY" }).defaultPrevented).toBe(false);
    expect(keydown(document.body, "y", { metaKey: true, code: "KeyY" }).defaultPrevented).toBe(false);
    expect(keydown(document.body, "z", { metaKey: true, shiftKey: true, code: "KeyZ" }).defaultPrevented).toBe(true);
    expect(app.orchestrator.getBody()).toContain("Hello changed.");
  });

  it("AT-KEY-08d should redo once for a held Redo key", async () => {
    await withDocument();
    showPalette();
    commitChange(isPara("Hello"), "Hello changed.");
    commitChange(isPara("Second"), "Second changed.");
    ctrl(document.body, "z");
    ctrl(document.body, "z");
    const redo = vi.spyOn(app.orchestrator, "redoLastCommit");
    ctrl(document.body, "y");
    expect(ctrl(document.body, "y", { repeat: true }).defaultPrevented).toBe(true);
    expect(redo).toHaveBeenCalledTimes(1);
  });
});

describe("AT-KEY-04 primary + B / I in an editor (INV-60)", () => {
  it("should take and apply it with a selection (the editor stays open, nothing committed)", async () => {
    await withDocument();
    showPalette();
    const ta = open(isPara("Hello"));
    ta.setSelectionRange(6, 10);
    const e = ctrl(ta, "b");
    expect(e.defaultPrevented).toBe(true);
    expect(ta.value).toBe("Hello **word** here.");
    ta.setSelectionRange(0, 5);
    expect(ctrl(ta, "i").defaultPrevented).toBe(true);
    expect(ta.value).toBe("*Hello* **word** here.");
    expect(app.blockEditor()).toBe(ta);
    expect(app.orchestrator.getBody()).toBe(DOC);
  });

  it("should take it without a selection (the browser does nothing either) and leave the text unchanged", async () => {
    await withDocument();
    showPalette();
    const ta = open(isPara("Hello"));
    ta.setSelectionRange(3, 3);
    expect(ctrl(ta, "b").defaultPrevented).toBe(true);
    expect(ta.value).toBe("Hello word here.");
  });

  it("should apply it once for a held key, and take the repeats and do nothing", async () => {
    await withDocument();
    showPalette();
    const ta = open(isPara("Hello"));
    ta.setSelectionRange(6, 10);
    ctrl(ta, "b");
    expect(ta.value).toBe("Hello **word** here.");
    ta.setSelectionRange(8, 12); // Why: "word" is inside the stars, so a second Bold would remove them.
    expect(ctrl(ta, "b", { repeat: true }).defaultPrevented).toBe(true);
    expect(ta.value).toBe("Hello **word** here.");
  });

  it("should leave it to the browser when not editing, in #editor or with Shift", async () => {
    await withDocument();
    showPalette();
    expect(ctrl(document.body, "b").defaultPrevented).toBe(false);
    expect(ctrl(document.body, "i").defaultPrevented).toBe(false);
    app.elements.editor.focus();
    expect(ctrl(app.elements.editor, "b").defaultPrevented).toBe(false);
    const ta = open(isPara("Hello"));
    ta.setSelectionRange(6, 10);
    expect(ctrl(ta, "B", { shiftKey: true }).defaultPrevented).toBe(false);
    expect(ta.value).toBe("Hello word here.");
  });

  it("AT-KEY-04 should leave it to the browser in the search box or another input while an editor is open, and not format the open editor (G49, INV-60, INV-59 (a), INV-80 (7))", async () => {
    await withDocument({ withSearch: true });
    showPalette();
    const ta = open(isPara("Hello"));
    ta.setSelectionRange(6, 10);
    ctrl(ta, "f"); // Why: Search opens and the block editor stays open (INV-80 (7)).
    expect(app.search.isShown()).toBe(true);
    expect(app.blockEditor()).toBe(ta);
    const box = app.searchEl.input;
    box.focus();
    expect(document.activeElement).toBe(box);
    expect(ctrl(box, "b").defaultPrevented).toBe(false);
    expect(ctrl(box, "i").defaultPrevented).toBe(false);
    expect(ta.value).toBe("Hello word here.");
    const other = document.createElement("textarea");
    document.body.append(other);
    other.focus();
    expect(ctrl(other, "b").defaultPrevented).toBe(false);
    other.remove();
    expect(ta.value).toBe("Hello word here.");
    ta.focus();
    expect(ctrl(ta, "b").defaultPrevented).toBe(true); // Why: The block editor itself still takes it.
    expect(ta.value).toBe("Hello **word** here.");
  });
});

describe("AT-KEY-05 INV-14 (1): a key another handler already took is not a shortcut", () => {
  it("should do nothing on the document for a defaultPrevented 'l' and Ctrl+S", async () => {
    await withDocument();
    const save = vi.spyOn(app.ui, "requestSave");
    const render = vi.spyOn(app.ui, "renderWithTheme");
    const take = (e: Event) => e.preventDefault();
    document.body.addEventListener("keydown", take);
    keydown(document.body, "l");
    ctrl(document.body, "s");
    document.body.removeEventListener("keydown", take);
    expect(render).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it("should leave other Ctrl keys to the browser (PRT-J01)", async () => {
    await withDocument();
    for (const key of ["c", "v", "x", "a", "f", "p", "l", "d"]) {
      expect(ctrl(document.body, key).defaultPrevented, key).toBe(false);
    }
  });
});

describe("AT-KEY-06 Apple platforms: Cmd is the primary modifier", () => {
  it("should take Cmd+Z and Cmd+B and leave Ctrl+Z and Ctrl+B to the browser", async () => {
    await withDocument({ isApple: true });
    showPalette();
    commitChange(isPara("Hello"), "Hello changed.");
    expect(ctrl(document.body, "z").defaultPrevented).toBe(false);
    expect(keydown(document.body, "z", { metaKey: true, code: "KeyZ" }).defaultPrevented).toBe(true);
    expect(app.orchestrator.getBody()).toBe(DOC);
    const ta = open(isPara("Hello"));
    ta.setSelectionRange(6, 10);
    expect(ctrl(ta, "b").defaultPrevented).toBe(false);
    expect(ta.value).toBe("Hello word here.");
    expect(keydown(ta, "b", { metaKey: true, code: "KeyB" }).defaultPrevented).toBe(true);
    expect(ta.value).toBe("Hello **word** here.");
  });
});

describe("AT-KEY-07 in a table cell: primary + Z is the unit Undo, B / I format the cell (INV-59 (c), INV-60)", () => {
  const TDOC = `${DOC}\n| A | B |\n| --- | --- |\n| x | y |\n`;
  const cellEl = (r: number, c: number) => (app.block((b) => b.type === "table").el.querySelector(":scope > table") as HTMLTableElement).rows[r].cells[c];

  function typeInCell(td: Element, text: string) {
    td.textContent = text;
    td.dispatchEvent(new Event("input", { bubbles: true }));
  }

  it("should take Ctrl+Z in a changed cell, apply the cell and undo it, ending the table session (INV-48 (1), D3)", async () => {
    await withDocument({ doc: TDOC });
    showPalette();
    tap(cellEl(1, 0));
    const td = cellEl(1, 0);
    td.focus();
    typeInCell(td, "changed");
    const e = ctrl(td, "z");
    expect(e.defaultPrevented).toBe(true);
    expect(app.ui.blockEdit.isEditing()).toBe(false);
    expect(app.orchestrator.getBody()).toBe(TDOC);
    await settle();
    expect(cellEl(1, 0).textContent).toBe("x");
    expect(app.orchestrator.canRedo()).toBe(true);
  });

  it("should undo the last unit (the cell committed before) on Ctrl+Z in a cell without a change", async () => {
    await withDocument({ doc: TDOC });
    showPalette();
    tap(cellEl(1, 0));
    typeInCell(cellEl(1, 0), "x2");
    keydown(cellEl(1, 0), "Tab");
    expect(app.orchestrator.getBody()).toContain("x2");
    const e = ctrl(cellEl(1, 1), "z");
    expect(e.defaultPrevented).toBe(true);
    expect(app.orchestrator.getBody()).toBe(TDOC);
  });

  it("should make the selection in the cell bold on Ctrl+B and stop Ctrl+Shift+Z (no Redo)", async () => {
    await withDocument({ doc: TDOC });
    showPalette();
    tap(cellEl(1, 1));
    const td = cellEl(1, 1);
    const range = document.createRange();
    range.selectNodeContents(td);
    (window.getSelection() as Selection).removeAllRanges();
    (window.getSelection() as Selection).addRange(range);
    expect(ctrl(td, "b").defaultPrevented).toBe(true);
    expect(td.querySelector("strong")?.textContent).toBe("y");
    expect(ctrl(td, "z", { shiftKey: true }).defaultPrevented).toBe(true);
    expect(app.ui.blockEdit.cellState() !== null).toBe(true);
  });
});

describe("AT-KEY-14 the primary modifier + Enter goes to the cell below, in the cells and in the source (INV-64, INV-118 (5)(6))", () => {
  const TABLE = "| A | B |\n| --- | --- |\n| x | y |\n| z | w |";
  const table = () => app.block((b) => b.type === "table").el;
  const cellEl = (row: number, col: number) => (table().querySelector(":scope > table") as HTMLTableElement).rows[row].cells[col];
  const isOpen = (el: Element) => el.classList.contains("grsmd-cell-editing");

  async function openTable({ isApple = false } = {}) {
    await withDocument({ doc: `${DOC}\n${TABLE}\n`, isApple });
    showPalette();
  }

  function openSource() {
    tap(table().querySelector(".grsmd-table-tab") as HTMLElement);
    const ta = app.blockEditor();
    ta.focus();
    ta.setSelectionRange(3, 3); // Why: The caret is after the A.
    return ta;
  }

  it.each([
    ["Ctrl", false, { ctrlKey: true }],
    ["Cmd on Apple platforms", true, { metaKey: true }],
  ])("should go down in the cells and end the table on the last row, with %s", async (_name, isApple, init) => {
    await openTable({ isApple });
    tap(cellEl(1, 1));
    expect(keydown(cellEl(1, 1), "Enter", init).defaultPrevented).toBe(true);
    expect(isOpen(cellEl(2, 1))).toBe(true);
    expect(keydown(cellEl(2, 1), "Enter", init).defaultPrevented).toBe(true);
    expect(app.ui.blockEdit.isEditing()).toBe(false);
  });

  it("should go down in the source over the delimiter row, close the editor on the last row, and change nothing", async () => {
    await openTable();
    const ta = openSource();
    const places = [ta.value.indexOf("x") + 1, ta.value.indexOf("z") + 1];
    for (const place of places) {
      expect(ctrl(ta, "Enter").defaultPrevented).toBe(true);
      expect([ta.selectionStart, ta.selectionEnd, ta.value]).toEqual([place, place, TABLE]);
    }
    expect(ctrl(ta, "Enter").defaultPrevented).toBe(true);
    expect([app.blockEditor(), app.orchestrator.getBody()]).toEqual([null, `${DOC}\n${TABLE}\n`]);
  });

  it.each([
    ["Ctrl+Shift", { ctrlKey: true, shiftKey: true }],
    ["Ctrl+Alt", { ctrlKey: true, altKey: true }],
    ["Cmd (not an Apple platform)", { metaKey: true }],
    ["Ctrl in an IME", { ctrlKey: true, isComposing: true }],
  ])("should leave Enter with %s in the source to the browser", async (_name, init) => {
    await openTable();
    const ta = openSource();
    expect(keydown(ta, "Enter", init).defaultPrevented).toBe(false);
    expect(ta.selectionStart).toBe(3);
  });

  it("should leave Ctrl+Enter in a paragraph, and in Find beside an open cell, to the browser", async () => {
    await withDocument({ doc: `${DOC}\n${TABLE}\n`, withSearch: true });
    showPalette();
    const ta = open(isPara("Hello"));
    ta.focus();
    expect(ctrl(ta, "Enter").defaultPrevented).toBe(false);
    tap(cellEl(1, 0));
    app.search.open();
    expect(ctrl(document.activeElement as HTMLElement, "Enter").defaultPrevented).toBe(false);
    expect(isOpen(cellEl(1, 0))).toBe(true);
  });
});
