import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../js/utils.ts", async () => ({
  ...(await vi.importActual("../js/utils.ts")),
  applyTheme: vi.fn(),
  showToast: vi.fn(),
  waitForDOMStability: vi.fn().mockResolvedValue(true),
}));
vi.mock("../js/earlyInput.ts", async () => ({
  ...(await vi.importActual("../js/earlyInput.ts")),
  FILE_SYSTEM_HANDLE_SUPPORTED: true,
}));
vi.mock("../js/classes/ModalController.ts", () => ({
  default: { setupModal: vi.fn(), show: vi.fn(), hide: vi.fn() },
}));

import { showToast } from "../js/utils.ts";
import { CONFIG } from "../js/config.ts";
import CodeEditor from "../js/classes/CodeEditor.ts";
import CodeEditHistory from "../js/classes/CodeEditHistory.ts";
import CodeDocument from "../js/classes/CodeDocument.ts";
import { setupApp, dropEvent, settle, BASE_TITLE } from "./helpers/appStack.ts";
import { fakeFileAccess, fakeFileHandle } from "./helpers/fakeFs.ts";
import { keydown } from "./helpers/editDom.ts";
import { watchWholeTextWork } from "./helpers/wholeText.ts";
import type { TestApp } from "./helpers/appStack.ts";
import type { FakeFileAccess } from "./helpers/fakeFs.ts";
import type CodeFileDialog from "../js/classes/CodeFileDialog.ts";
import type { MockInstance } from "vitest";

// Spec: INV-137, 5.19.5, 11-h.
// Why: A mistake in the program in the middle of an edit must not make a save write an older text and call it saved.

const M = CONFIG.messages.edit;
const JSON_TEXT = '{\n  "a": {\n    "b": 1\n  },\n  "c": 2\n}\n';
const EDITED = JSON_TEXT.replace("1", "111");
const DIRTY_TITLE = CONFIG.edit.titleUnsavedPrefix + BASE_TITLE;
const LOG_LINE = /^(?:Step "[a-z ]+" of an edit in the code editor|A step after the save of code document \d+|Saving code document \d+) failed:$/;

let app: TestApp;
let access: FakeFileAccess;
let logged: MockInstance<typeof console.error>;
let uncaught: string[];

/** Summary: The function shall note an error that no code took, and keep it from the runner. */
const onUncaught = (event: ErrorEvent) => {
  event.preventDefault();
  uncaught.push(String(event.error));
};

beforeEach(() => {
  uncaught = [];
  window.addEventListener("error", onUncaught);
  vi.mocked(showToast).mockClear();
});

afterEach(() => {
  window.removeEventListener("error", onUncaught);
  vi.restoreAllMocks(); // Why: It comes first, because the page cannot be taken down with a broken step.
  app?.teardown();
  app = null as unknown as TestApp;
});

/** Summary: The function shall open a code file and start its edit mode. */
async function openForEditing(text = JSON_TEXT, name = "a.json") {
  access = fakeFileAccess();
  const dialog = { askOpen: vi.fn(async () => null), askSaveEncoding: vi.fn(async () => null) } as unknown as CodeFileDialog;
  app = await setupApp({ fileAccess: access, codeDialog: dialog, codeEditor: true, withIndex: true, withSearch: true });
  document.dispatchEvent(dropEvent(new File([text], name, { lastModified: 1000 }), fakeFileHandle({ name, content: [text] })));
  await settle();
  keydown(document.body, "e");
  await settle();
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
}

const textarea = () => app.preview.querySelector("#codeEditBody textarea.code-edit-input") as HTMLTextAreaElement;
const toasts = () => vi.mocked(showToast).mock.calls.map(([message]) => message);
const written = () => access.writes.map(({ text }) => (typeof text === "string" ? text : new TextDecoder().decode(text as unknown as Uint8Array)));

/** Summary: The function shall change the text of the editor as typing does. */
function typeIn(value: string) {
  const input = textarea();
  input.value = value;
  input.setSelectionRange(value.length, value.length);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

/** Summary: The function shall tell whether the page asks before it closes. */
function warnsBeforeClosing(): boolean {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

const undoOnce = () => void keydown(textarea(), "z", { ctrlKey: true });
const EDITS: Record<string, () => void> = {
  typing: () => typeIn(EDITED.replace("2", '2, "typed": 3')),
  "Tab over all lines": () => {
    textarea().setSelectionRange(0, textarea().value.length);
    keydown(textarea(), "Tab");
  },
  Fold: () => void keydown(textarea(), "{", { code: "BracketLeft", ctrlKey: true, shiftKey: true }),
  Undo: undoOnce,
  Redo: () => void keydown(textarea(), "z", { ctrlKey: true, shiftKey: true }),
};

/** Summary: The function shall make methods of a class throw, with a text of the document in the message. */
function breakMethods(owner: { prototype: object }, ...names: string[]) {
  for (const name of names) {
    vi.spyOn(owner.prototype as Record<string, () => void>, name).mockImplementation(() => {
      throw new Error(`the text ${EDITED}`);
    });
  }
}

const BREAKS: Record<string, () => void> = {
  "the history": () => breakMethods(CodeEditHistory, "recordTyping", "recordOperation", "_replaceTextPart"),
  "the selection": () => breakMethods(CodeEditor, "_putSelection"),
  "the colored layer": () => breakMethods(CodeEditor, "_followEdit", "_leaveLayer"),
  "the pause's timer": () => breakMethods(CodeEditor, "_scheduleSettle"),
  "the text of the document": () => breakMethods(CodeDocument, "withText"),
  "the unsaved mark": () => {
    vi.spyOn(app.ui.unsavedMark, "askMark").mockImplementation(() => {
      throw new Error("the mark");
    });
  },
  "the coloring at the pause": () => breakMethods(CodeEditor, "_writeLayer"),
};

const CASES = Object.keys(EDITS).flatMap((edit) => Object.keys(BREAKS).map((step) => [edit, step] as [string, string]));

describe("a mistake in the program in the middle of an edit of a code file", () => {
  it.each(CASES)("AT-UI-123 (INV-137 (1)-(4), (7)) should save what is on the screen, and warn until then, when %s meets a failure of %s", async (edit, step) => {
    await openForEditing();
    typeIn(EDITED);
    if (edit === "Redo") undoOnce();
    const states = [JSON_TEXT, textarea().value, EDITED];

    BREAKS[step]();
    EDITS[edit]();
    if (step === "the coloring at the pause") {
      await vi.waitFor(() => expect(logged).toHaveBeenCalled(), { timeout: 2000 });
    }

    const screen = textarea().value;
    states.push(screen);
    expect(uncaught).toEqual([]);
    expect(app.codeEdit.currentCodeDocument.currentText() === screen || step === "the text of the document", "the document has the text").toBe(true);
    expect(warnsBeforeClosing()).toBe(screen !== JSON_TEXT);
    for (const [line, name] of logged.mock.calls) expect([line, name]).toEqual([expect.stringMatching(LOG_LINE), "Error"]);

    vi.restoreAllMocks();
    await app.ui.requestSave();
    expect(written()).toEqual([screen]);
    expect(toasts()).toContain(M.saved("a.json"));
    expect([textarea().value, document.title, warnsBeforeClosing()]).toEqual([screen, BASE_TITLE, false]);

    for (const _press of [1, 2, 3]) {
      undoOnce();
      expect(states).toContain(textarea().value);
      expect(app.codeEdit.currentCodeDocument.currentText()).toBe(textarea().value);
    }
  });

  const CARET_MOVES: [string, () => void][] = [
    ["an arrow key", () => void keydown(textarea(), "ArrowLeft")],
    ["a press in the field", () => void textarea().dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }))],
    ["the selection of a match", () => app.codeEdit.openCodeEditor()?.select(2, 5)],
  ];

  it.each(CARET_MOVES)("AT-UI-129 (INV-137 (2), (7)) should go back only to texts that were on the screen after %s could not close the typing step", async (_move, moveCaret) => {
    await openForEditing();
    const states = [textarea().value];
    EDITS["Tab over all lines"]();
    states.push(textarea().value);
    typeIn(textarea().value.replace("1", "111"));
    states.push(textarea().value);

    const broken = vi.spyOn(CodeEditHistory.prototype, "_selection").mockImplementation(() => {
      throw new Error(`the text ${EDITED}`);
    });
    moveCaret();
    broken.mockRestore();
    expect(uncaught).toEqual([]);
    expect(logged.mock.calls).toEqual([['Step "history" of an edit in the code editor failed:', "Error"]]);
    if (_move === "the selection of a match") expect([textarea().selectionStart, textarea().selectionEnd]).toEqual([2, 5]);

    typeIn(textarea().value.replace("2", "22"));
    states.push(textarea().value);
    for (const _press of [1, 2, 3]) {
      undoOnce();
      expect(states).toContain(textarea().value);
      expect(app.codeEdit.currentCodeDocument.currentText()).toBe(textarea().value);
    }
  });

  it("AT-UI-124 (INV-137 (3)) should tell that the save failed and write nothing while the document cannot take the text, and should save it once it can", async () => {
    await openForEditing();
    BREAKS["the text of the document"]();
    typeIn(EDITED);
    expect([document.title, warnsBeforeClosing()]).toEqual([DIRTY_TITLE, true]);
    await app.ui.requestSave();
    expect([access.writes, toasts()]).toEqual([[], [M.saveFailed]]);
    expect([textarea().value, warnsBeforeClosing()]).toEqual([EDITED, true]);
    vi.restoreAllMocks();
    await app.ui.requestSave();
    expect(written()).toEqual([EDITED]);
  });

  it("AT-UI-125 (INV-137 (5), 11-h) should keep the editor open with its text when edit mode is left while the document cannot take the text", async () => {
    await openForEditing();
    BREAKS["the text of the document"]();
    typeIn(EDITED);
    app.elements.editBtn.click();
    expect([textarea().value, app.codeEdit.editCodeText.isEditing(), app.ui.palette.isShown()]).toEqual([EDITED, true, true]);
    expect(logged.mock.lastCall).toEqual(['Step "edit mode" of an edit in the code editor failed:', "Error"]);
    vi.restoreAllMocks();
    app.elements.editBtn.click();
    await settle();
    expect([app.codeEdit.editCodeText.isEditing(), app.codeEdit.currentCodeDocument.currentText(), app.preview.textContent?.includes("111")]).toEqual([false, EDITED, true]);
  });

  it("AT-UI-132 (INV-137 (5), 11-h) should keep the editor open with its text when the palette could not show while the document cannot take the text", async () => {
    await openForEditing();
    BREAKS["the text of the document"]();
    typeIn(EDITED);
    app.ui.turn.run(() => app.codeEdit.switchCodeEditMode.leaveWithoutPalette());
    expect([textarea()?.value, app.codeEdit.editCodeText.isEditing(), uncaught]).toEqual([EDITED, true, []]);
    expect(logged.mock.lastCall).toEqual(['Step "edit mode" of an edit in the code editor failed:', "Error"]);
    vi.restoreAllMocks();
    app.ui.turn.run(() => app.codeEdit.switchCodeEditMode.leaveWithoutPalette());
    expect([app.codeEdit.editCodeText.isEditing(), app.codeEdit.currentCodeDocument.currentText()]).toEqual([false, EDITED]);
  });

  it("AT-UI-130 (INV-137 (5), 11-h) should stop a Reload and keep the editor with its text while the document cannot take the text", async () => {
    await openForEditing();
    BREAKS["the text of the document"]();
    typeIn(EDITED);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await app.ui.reloadDocument();
    expect(toasts()).toContain(M.reloadFailed);
    expect([textarea()?.value, app.codeEdit.editCodeText.isEditing(), app.ui.palette.isShown(), document.title]).toEqual([EDITED, true, true, DIRTY_TITLE]);
    vi.restoreAllMocks();
    await app.ui.requestSave();
    expect(written()).toEqual([EDITED]);
  });

  it("AT-UI-131 (INV-137, 11-h) should keep the document with its own file when another file cannot take its place", async () => {
    await openForEditing();
    typeIn(EDITED);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    breakMethods(CodeEditHistory, "reset");
    const told = vi.spyOn(window, "alert").mockImplementation(() => {});
    await app.ui.opening.openDroppedFile(new File(["[1]\n"], "b.json"), Promise.resolve(fakeFileHandle({ name: "b.json", content: ["[1]\n"] })), null, null);
    expect(told.mock.calls).toEqual([[CONFIG.fileDrop.messages.readError]]);
    vi.restoreAllMocks();
    await app.ui.requestSave();
    expect(access.writes.map(({ handle, text }) => [handle.name, typeof text === "string" ? text : new TextDecoder().decode(text as unknown as Uint8Array)])).toEqual([["a.json", EDITED]]);
  });

  it.each<[string, () => void, boolean]>([
    ["the new base", () => breakMethods(CodeDocument, "withSaved"), true],
    ["the file information", () => vi.spyOn(app.drawing.codeView, "takeSavedFile").mockImplementation(() => { throw new Error("the file"); }), false],
  ])("AT-CEC-77 (INV-137 (4)) should show in the title whether the text is saved when %s throws after a write", async (_name, breakStep, isUnsaved) => {
    await openForEditing();
    typeIn(EDITED);
    if (isUnsaved) {
      undoOnce(); // Why: The text is the one of the opening again, so only the lost base makes it unsaved.
      await vi.waitFor(() => expect(document.title).toBe(BASE_TITLE), { timeout: 2000 });
    }
    breakStep();
    await app.ui.requestSave();
    expect(toasts()).toContain(M.saved("a.json"));
    expect([document.title, warnsBeforeClosing()]).toEqual([isUnsaved ? DIRTY_TITLE : BASE_TITLE, isUnsaved]);
  });

  it("AT-UI-126 (INV-137 (6), 11-h) should bring the editor back with its text when the view cannot be drawn", async () => {
    await openForEditing();
    typeIn(EDITED);
    const draw = vi.spyOn(app.drawing.codeView, "showText").mockImplementation(() => {
      throw new Error("the view");
    });
    app.elements.editBtn.click();
    await settle();
    expect(uncaught).toEqual([]);
    expect([textarea()?.value, app.codeEdit.editCodeText.isEditing(), app.ui.palette.isShown(), document.title]).toEqual([EDITED, true, true, DIRTY_TITLE]);
    draw.mockRestore();
    app.elements.editBtn.click();
    await settle();
    expect([app.codeEdit.editCodeText.isEditing(), app.preview.textContent?.includes("111"), app.ui.palette.isShown()]).toEqual([false, true, false]);
  });

  it("AT-UI-127 (INV-137 (5)) should leave edit mode with the text when the history cannot close its step", async () => {
    await openForEditing();
    typeIn(EDITED);
    breakMethods(CodeEditHistory, "shrinkClosedSteps");
    app.elements.editBtn.click();
    await settle();
    expect(uncaught).toEqual([]);
    expect([app.codeEdit.editCodeText.isEditing(), app.codeEdit.currentCodeDocument.currentText(), app.preview.textContent?.includes("111")]).toEqual([false, EDITED, true]);
  });

  it("AT-UI-128 (INV-86, INV-137 (1)) should read the text of a file of 500,000 characters once and make one document for a key, with no other work on the whole text", async () => {
    const text = `${"word ".repeat(199)}word\n`.repeat(500); // Why: The length is what counts, and jsdom needs seconds for as many lines.
    await openForEditing(text, "a.txt");
    typeIn(`${text}a`);
    const input = textarea();
    input.setRangeText("b", input.value.length, input.value.length, "end");
    const work = watchWholeTextWork();
    const reads = vi.spyOn(HTMLTextAreaElement.prototype, "value", "get");
    const documents = vi.spyOn(CodeDocument.prototype, "withText");
    work.start();
    input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: "b" }));
    work.stop();
    expect([reads.mock.calls.length, documents.mock.calls.length, work.calls, work.valueWrites]).toEqual([1, 1, [], 0]);
    expect(app.codeEdit.currentCodeDocument.currentText().length).toBe(text.length + 2);
  });
});
