import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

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
import { shortcutLetter, isSecondSaveAsKey } from "../js/utils.ts";
import { setupApp, dropEvent, settle } from "./helpers/appStack.ts";
import { tap, pointer, keydown } from "./helpers/editDom.ts";
import { fakeFileAccess, fakeFileHandle, deferred } from "./helpers/fakeFs.ts";
import type { TestApp } from "./helpers/appStack.ts";
import type { FakeFileAccess } from "./helpers/fakeFs.ts";
import type { MarkdownBlock } from "../js/classes/MarkdownBlockModel.ts";

// INV-14 (revised), INV-58 to INV-60: the primary-modifier shortcuts.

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
  ])("%s", (_name, e, isApple, expected) => {
    expect(shortcutLetter(e, isApple)).toBe(expected);
  });
});

describe("AT-KEY-02 primary + S / Shift+S: Save / Save as in the Markdown view (INV-58)", () => {
  it("taken with the palette closed, too; Shift is Save as", async () => {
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

  it("taken in the block editor and in #editor too (before the INV-14 guard); the editor is committed first", async () => {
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

  it("the permission request starts inside the keydown (synchronous start, INV-33)", async () => {
    await withDocument();
    access.calls.length = 0;
    ctrl(document.body, "s");
    expect(access.calls[0]).toBe("startPermissionRequest"); // before the first await
  });

  it("ignored while a save is running (11-e): one write only", async () => {
    const permission = deferred<PermissionState>();
    await withDocument({ permission: permission.promise });
    showPalette();
    commitChange(isPara("Hello"), "Hello changed.");
    ctrl(document.body, "s");
    const second = ctrl(document.body, "s");
    expect(second.defaultPrevented).toBe(true); // no browser "Save page" either
    permission.resolve("granted");
    await settle();
    expect(access.calls.filter((c: string) => c.startsWith("writeFile:"))).toHaveLength(1);
  });

  it("taken in the initial state too, but nothing is saved (owner ruling: GRSMD owns Ctrl+S); in the code view it saves the code file (INV-90)", async () => {
    // the save dialog stays open: the test ends before it answers
    access = fakeFileAccess({ picker: new Promise(() => {}) });
    app = await setupApp({ fileAccess: access, codeDialog: { askOpen: vi.fn(), askSaveEncoding: vi.fn() } });
    const save = vi.spyOn(app.ui, "requestSave");
    const saveAs = vi.spyOn(app.ui, "requestSaveAs");
    expect(ctrl(document.body, "s").defaultPrevented).toBe(true);
    app.elements.editor.focus();
    expect(ctrl(app.elements.editor, "S", { shiftKey: true }).defaultPrevented).toBe(true);
    expect(save).not.toHaveBeenCalled();
    expect(saveAs).not.toHaveBeenCalled();
    document.dispatchEvent(dropEvent(new File(["x = 1\n"], "a.py"), null));
    await settle();
    expect(ctrl(document.body, "s").defaultPrevented).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
    // no file handle: the save dialog, started inside the keydown (INV-33)
    expect(access.calls).toEqual(["startSavePicker:a.py"]);
  });

  it("a held key: the first keydown saves, the repeats are taken and do nothing (owner ruling)", async () => {
    await withDocument();
    const save = vi.spyOn(app.ui, "requestSave");
    expect(ctrl(document.body, "s").defaultPrevented).toBe(true);
    for (let i = 0; i < 3; i++) expect(ctrl(document.body, "s", { repeat: true }).defaultPrevented).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("Mac: Cmd+S saves, Ctrl+S is the browser's", async () => {
    await withDocument({ isApple: true });
    const save = vi.spyOn(app.ui, "requestSave");
    expect(ctrl(document.body, "s").defaultPrevented).toBe(false);
    expect(keydown(document.body, "s", { metaKey: true, code: "KeyS" }).defaultPrevented).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("not taken with AltGr or during IME; a repeat is taken but saves nothing; a non-Latin layout uses the code", async () => {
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
  ])("%s", (_name, e, isApple, expected) => {
    expect(isSecondSaveAsKey(e, isApple)).toBe(expected);
  });
});

describe("AT-KEY-11 Ctrl+Alt+S does what Ctrl+Shift+S does, in every view (INV-58, INV-90)", () => {
  const KEYS: [name: string, init: KeyboardEventInit][] = [["Ctrl+Shift+S", { key: "S", shiftKey: true }], ["Ctrl+Alt+S", { altKey: true }]];

  it.each(KEYS)("%s: nothing in the initial state; Save as in the Markdown view, the top box, an open block and cell; the repeats do nothing", async (_name, init) => {
    access = fakeFileAccess();
    app = await setupApp({ fileAccess: access });
    const saveAs = vi.spyOn(app.ui, "requestSaveAs").mockResolvedValue(undefined);
    const save = vi.spyOn(app.ui, "requestSave").mockResolvedValue(undefined);
    expect(ctrl(document.body, "s", init).defaultPrevented).toBe(true);
    expect(saveAs).not.toHaveBeenCalled();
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

  it.each(KEYS)("%s: Save as of the code file, in the view and in the code editor", async (_name, init) => {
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

  it("a Mac: Ctrl+Option+S and Cmd+Option+S are left to the typing", async () => {
    await withDocument({ isApple: true });
    const saveAs = vi.spyOn(app.ui, "requestSaveAs");
    expect(ctrl(document.body, "s", { altKey: true }).defaultPrevented).toBe(false);
    expect(keydown(document.body, "s", { metaKey: true, altKey: true, code: "KeyS" }).defaultPrevented).toBe(false);
    expect(saveAs).not.toHaveBeenCalled();
  });
});

describe("AT-KEY-12 the help and README name the second key of Save as that the app listens for (INV-58)", () => {
  it.each([["../help/help-en.html", 2], ["../help/help-ja.html", 2], ["../../README.md", 2]])("%s, beside each Ctrl+Shift+S", (file, count) => {
    const text = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), file), "utf8").replace(/<\/?code>|`/g, "");
    const lines = text.split("\n").filter((line) => line.includes("Ctrl+Shift+S"));
    expect(lines).toHaveLength(count);
    for (const line of lines) expect(line).toContain(CONFIG.secondSaveAsKey.label);
  });
});

describe("AT-KEY-03 primary + Z: the unit Undo in edit mode (INV-59, ruling Q2 / Q3)", () => {
  it("(Q3) edit mode off: not taken, nothing undone", async () => {
    await withDocument();
    showPalette();
    commitChange(isPara("Hello"), "Hello changed.");
    showPalette(); // hide
    expect(app.ui.palette.isShown()).toBe(false);
    expect(ctrl(document.body, "z").defaultPrevented).toBe(false);
    expect(app.orchestrator.getBody()).toContain("Hello changed.");
  });

  it("(c) edit mode, no editor: taken, undoes the last unit", async () => {
    await withDocument();
    showPalette();
    commitChange(isPara("Hello"), "Hello changed.");
    const e = ctrl(document.body, "z");
    expect(e.defaultPrevented).toBe(true);
    expect(app.orchestrator.getBody()).toBe(DOC);
  });

  it("(a) focus in #editor or in another input: the browser's", async () => {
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

  it("(b) block editor with a change: the browser's character Undo; the editor stays open", async () => {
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

  it("(c) block editor without a change: taken; the editor closes and the last unit is undone", async () => {
    await withDocument();
    showPalette();
    commitChange(isPara("Hello"), "Hello changed.");
    const ta = open(isPara("Second"));
    const e = ctrl(ta, "z");
    expect(e.defaultPrevented).toBe(true);
    expect(app.blockEditor()).toBeNull();
    expect(app.orchestrator.getBody()).toBe(DOC);
  });

  it("(c) with unrendered #editor changes: no undo; #editor is rendered and the toast is shown (INV-45)", async () => {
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

  it("while minimized (still edit mode, Q3): taken and undone", async () => {
    await withDocument();
    showPalette();
    commitChange(isPara("Hello"), "Hello changed.");
    app.ui.palette.dispatchDisplay("minimizeToggled");
    expect(app.ui.palette.isMinimized()).toBe(true);
    expect(ctrl(document.body, "z").defaultPrevented).toBe(true);
    expect(app.orchestrator.getBody()).toBe(DOC);
  });

  it("(c) focus outside a changed editor: the change is applied and undone (11-c [hasUncommittedChange], D3); the record before stays", async () => {
    await withDocument();
    showPalette();
    commitChange(isPara("Hello"), "Hello changed.");
    const ta = open(isPara("Second"));
    ta.value = "Second typed.";
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    ta.blur(); // e.g. Tab out of the editor
    expect(ctrl(document.body, "z").defaultPrevented).toBe(true);
    expect(app.blockEditor()).toBeNull();
    expect(app.orchestrator.getBody()).toContain("Hello changed.");
    expect(app.orchestrator.getBody()).not.toContain("Second typed.");
    expect(app.orchestrator.canUndo()).toBe(true);
    expect(app.orchestrator.canRedo()).toBe(true);
  });

  it("a held key: undone once, the repeats are taken and do nothing", async () => {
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
  ])("AT-KEY-08a %s in edit mode, focus outside: taken; the last undone unit comes back (D5, D7)", async (_name, redo) => {
    await withDocument();
    showPalette();
    commitChange(isPara("Hello"), "Hello changed.");
    expect(redo(document.body).defaultPrevented).toBe(true); // nothing to redo yet
    expect(app.orchestrator.getBody()).toContain("Hello changed.");
    ctrl(document.body, "z");
    expect(app.orchestrator.getBody()).toBe(DOC);
    expect(redo(document.body).defaultPrevented).toBe(true);
    expect(app.orchestrator.getBody()).toContain("Hello changed.");
    expect(app.orchestrator.canRedo()).toBe(false);
  });

  it("AT-KEY-08b Redo: in a block editor always the browser's, changed or not (ruling M5); with the focus outside, a changed editor does nothing (R2) and an unchanged one closes and redoes", async () => {
    await withDocument();
    showPalette();
    commitChange(isPara("Hello"), "Hello changed.");
    ctrl(document.body, "z");
    const ta = open(isPara("Second"));
    ta.value = "Second typed.";
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    expect(ctrl(ta, "y").defaultPrevented).toBe(false); // (b) the browser's
    // the typing undone by the browser: the editor is as opened, Redo is still the browser's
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
    expect(ctrl(document.body, "y").defaultPrevented).toBe(true); // taken, nothing done (R2)
    expect(app.blockEditor()).toBe(ta);
    expect(app.orchestrator.canRedo()).toBe(true);
    ta.value = "Second para.";
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    expect(ctrl(document.body, "y").defaultPrevented).toBe(true); // unchanged, focus outside: the unit Redo
    expect(app.blockEditor()).toBeNull();
    expect(app.orchestrator.getBody()).toContain("Hello changed.");
  });

  it("AT-KEY-08c Redo is not taken outside edit mode, in #editor, or on Apple with Ctrl+Y; Cmd+Shift+Z is Redo on Apple", async () => {
    await withDocument();
    expect(ctrl(document.body, "y").defaultPrevented).toBe(false); // the palette is hidden (Q3)
    showPalette();
    app.elements.editor.focus();
    expect(ctrl(app.elements.editor, "y").defaultPrevented).toBe(false); // (a)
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

  it("AT-KEY-08d a held Redo key redoes once", async () => {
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
  it("with a selection: taken and applied (the editor stays open, nothing committed)", async () => {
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

  it("without a selection: taken (the browser does nothing either), the text is unchanged", async () => {
    await withDocument();
    showPalette();
    const ta = open(isPara("Hello"));
    ta.setSelectionRange(3, 3);
    expect(ctrl(ta, "b").defaultPrevented).toBe(true);
    expect(ta.value).toBe("Hello word here.");
  });

  it("a held key: applied once, the repeats are taken and do nothing", async () => {
    await withDocument();
    showPalette();
    const ta = open(isPara("Hello"));
    ta.setSelectionRange(6, 10);
    ctrl(ta, "b");
    expect(ta.value).toBe("Hello **word** here.");
    ta.setSelectionRange(8, 12); // "word" inside the stars: a second Bold would remove them
    expect(ctrl(ta, "b", { repeat: true }).defaultPrevented).toBe(true);
    expect(ta.value).toBe("Hello **word** here.");
  });

  it("not editing, or in #editor, or with Shift: the browser's", async () => {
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

  it("AT-KEY-04 (G49) the search box or another input while an editor is open: the browser's; the open editor is not formatted (INV-60, INV-59 (a), INV-80 (7))", async () => {
    await withDocument({ withSearch: true });
    showPalette();
    const ta = open(isPara("Hello"));
    ta.setSelectionRange(6, 10);
    ctrl(ta, "f"); // INV-80 (7): Search opens; the block editor stays open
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
    expect(ctrl(ta, "b").defaultPrevented).toBe(true); // the block editor itself still takes it
    expect(ta.value).toBe("Hello **word** here.");
  });
});

describe("AT-KEY-05 INV-14 (1): a key another handler already took is not a shortcut", () => {
  it("defaultPrevented 'l' and Ctrl+S do nothing on the document", async () => {
    await withDocument();
    const save = vi.spyOn(app.ui, "requestSave");
    const render = vi.spyOn(app.ui, "handleRender");
    const take = (e: Event) => e.preventDefault();
    document.body.addEventListener("keydown", take);
    keydown(document.body, "l");
    ctrl(document.body, "s");
    document.body.removeEventListener("keydown", take);
    expect(render).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it("other Ctrl keys stay with the browser (PRT-J01)", async () => {
    await withDocument();
    for (const key of ["c", "v", "x", "a", "f", "p", "l", "d"]) {
      expect(ctrl(document.body, key).defaultPrevented, key).toBe(false);
    }
  });
});

describe("AT-KEY-06 Apple platforms: Cmd is the primary modifier", () => {
  it("Cmd+Z and Cmd+B are taken; Ctrl+Z and Ctrl+B are the browser's", async () => {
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

  it("a changed cell: Ctrl+Z is taken, applies the cell and undoes it (INV-48 (1), D3); the table session ends", async () => {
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

  it("a cell without a change: Ctrl+Z undoes the last unit (the cell committed before)", async () => {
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

  it("Ctrl+B with a selection in the cell makes it bold; Ctrl+Shift+Z is stopped (no Redo)", async () => {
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
    expect(app.ui.blockEdit.isEditingCell()).toBe(true);
  });
});
