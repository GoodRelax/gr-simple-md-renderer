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

import { showToast } from "../js/utils.ts";
import { CONFIG } from "../js/config.ts";
import CodeDocument from "../js/classes/CodeDocument.ts";
import CodeEditHistory from "../js/classes/CodeEditHistory.ts";
import CodeEditor from "../js/classes/CodeEditor.ts";
import DocumentSession from "../js/classes/DocumentSession.ts";
import MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";
import { setupApp, dropEvent, settle } from "./helpers/appStack.ts";
import { tap, keydown, pointer } from "./helpers/editDom.ts";
import { deferred, fakeFileAccess, fakeFileHandle, loadedMarkdown } from "./helpers/fakeFs.ts";
import type CodeFileDialog from "../js/classes/CodeFileDialog.ts";
import type { TestApp } from "./helpers/appStack.ts";
import type { FakeFileAccess, FakeFileHandle } from "./helpers/fakeFs.ts";
import { reloadsBy, rendersBy } from "./helpers/codeViewShown.ts";
import type { CodeViewMeta } from "../js/renderingPorts.ts";
import type { BlockEditTarget } from "../js/blockEditTargets.ts";

// Spec: INV-55, INV-21, 5.14.11.
// Why: A drop or a Reload that threw halfway left the old text with the new file, and the next Save wrote the one into the other (RVF-97).

const OLD = "# Oldtitle\n\nHello world.\n";
const NEW = "# Newtitle\n\nAlien text.\n";
const OLD_CODE = "const oldtitle = 1;\n";
const NEW_CODE = "const newtitle = 2;\n";

let app: TestApp;
let access: FakeFileAccess;
let oldFile: FakeFileHandle;

let ignoredErrors = 0;
const ignoreError = (e: ErrorEvent) => {
  ignoredErrors++;
  e.preventDefault();
};
const ignoreRejection = () => {};

beforeEach(() => {
  ignoredErrors = 0;
  vi.mocked(showToast).mockClear();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.spyOn(window, "alert").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  // Why: What does not concern the document is thrown on after the document is whole, so that the console shows it.
  window.addEventListener("error", ignoreError);
  process.on("unhandledRejection", ignoreRejection);
});

afterEach(() => {
  app?.teardown();
  app = null as unknown as TestApp;
  window.removeEventListener("error", ignoreError);
  process.off("unhandledRejection", ignoreRejection);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function drop(name: string, text: string) {
  const handle = fakeFileHandle({ name, content: [text], calls: access.calls });
  document.dispatchEvent(dropEvent(new File([text], name, { lastModified: 1000 }), handle));
  return handle;
}

/** Summary: The function shall open the old code file and type into its editor. */
async function openOldCodeAndType() {
  await openOld("old.js", OLD_CODE);
  keydown(document.body, "e");
  const input = app.preview.querySelector("textarea.code-edit-input") as HTMLTextAreaElement;
  input.value += "// typed\n";
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await settle();
}

async function openOld(name: string, text: string) {
  access = fakeFileAccess();
  const dialog = { askOpen: vi.fn(async () => null), askSaveEncoding: vi.fn(async () => null) } as unknown as Partial<CodeFileDialog>;
  app = await setupApp({ fileAccess: access, codeDialog: dialog, codeEditor: true });
  oldFile = drop(name, text);
  await settle();
}

/** Summary: The function shall open the old document and type into one of its blocks, so that the user is asked before it goes. */
async function openOldAndType() {
  await openOld("old.md", OLD);
  keydown(document.body, "e");
  tap(app.block((block) => block.raw.startsWith("Hello")).el.firstElementChild as HTMLElement);
  app.blockEditor().value = "Hello world, typed.";
  app.blockEditor().dispatchEvent(new Event("input", { bubbles: true }));
}

function reloadNew() {
  oldFile.state.content = [NEW];
  app.elements.reloadBtn.click();
}

const titlesIn = (text: string | null) => (text ?? "").match(/(old|new)title/gi)?.map((word) => word.toLowerCase()) ?? [];
const textOf = (part: string | Uint8Array) => (typeof part === "string" ? part : new TextDecoder().decode(part));

/** Summary: The function shall save, and return which document the app holds, shows and writes, and into which file. */
async function documentNow() {
  const isCode = app.drawing.viewKind.isCodeViewActive();
  const text = isCode ? app.codeEdit.currentCodeDocument.currentText() : app.drawing.body.getBody();
  const shown = isCode ? app.preview.querySelector("textarea")?.value ?? app.preview.textContent : app.preview.textContent; // Why: In the Markdown view a textarea is an open block only.
  access.writes.length = 0;
  await app.ui.requestSave();
  await settle();
  return {
    text: titlesIn(text),
    onScreen: titlesIn(shown),
    written: access.writes.map(({ handle, text: written }) => [handle.name, ...titlesIn(textOf(written))]),
  };
}
const whole = (title: string, file: string) => ({ text: [title], onScreen: [title], written: [[file, title]] });
const told = () => [...vi.mocked(window.alert).mock.calls, ...vi.mocked(showToast).mock.calls].map(([message]) => message);

const fail = () => {
  throw new Error("mistake in the program");
};
type Break = [name: string, breakIt: () => void];
const spy = (owner: object, method: string) => () => void vi.spyOn(owner as Record<string, () => void>, method).mockImplementation(fail);

/** Summary: The function shall do the way with the break, take the break away, and wait. */
async function openWithBreak(go: () => unknown, breakIt: () => void) {
  breakIt();
  go();
  await settle();
  const messages = told();
  vi.restoreAllMocks();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  return messages;
}

type Way = { name: string; before: () => Promise<void>; go: () => unknown; oldName: string; newName: string; message: string };
const SCENES = CONFIG.failureMessages;
const READ_ERROR = CONFIG.fileDrop.messages.readError;
const DROP: Way = { name: "a drop of a Markdown file", before: openOldAndType, go: () => drop("new.md", NEW), oldName: "old.md", newName: "new.md", message: READ_ERROR };
const RELOAD: Way = { name: "[Reload]", before: openOldAndType, go: reloadNew, oldName: "old.md", newName: "old.md", message: CONFIG.messages.edit.reloadFailed };
const FROM_CODE: Way = { ...DROP, name: "a drop of a Markdown file over code", before: () => openOld("old.js", OLD_CODE), oldName: "old.js" };
const TO_CODE: Way = { ...DROP, name: "a drop of a code file", go: () => drop("new.js", NEW_CODE), newName: "new.js" };
const CODE_TO_CODE: Way = { ...TO_CODE, name: "a drop of a code file over code", before: FROM_CODE.before, oldName: "old.js" };
const FROM_EDITED_CODE: Way = { ...FROM_CODE, name: "a drop of a Markdown file over edited code", before: openOldCodeAndType };
const EDITED_CODE_TO_CODE: Way = { ...CODE_TO_CODE, name: "a drop of a code file over edited code", before: openOldCodeAndType };
/** Why: The fake code view reads no file, so the reload of it is one that reads and shows. */
const RELOAD_CODE: Way = {
  name: "[Reload] of edited code",
  before: openOldCodeAndType,
  /** Summary: The step shall read the new text from the file, as the real code view does. */
  go: () => {
    oldFile.state.content = [NEW_CODE];
    app.sourceFileRenderer.reload.mockImplementation(reloadsBy(async (_handle, _isCurrent, readText) => {
      const text = await readText((await oldFile.getFile()) as File);
      if (text === null) return null;
      app.sourceFileRenderer.showText(text);
      return { fileName: "old.js", fileSize: text.length, lineCount: 1, language: "javascript", updatedAtStr: "" } satisfies CodeViewMeta;
    }));
    app.elements.reloadBtn.click();
  },
  oldName: "old.js",
  newName: "old.js",
  message: CONFIG.messages.edit.reloadFailed,
};

const MODEL: Break = ["the new model cannot be made", spy(MarkdownBlockModel, "fromBody")];
const SESSION: Break = ["the new session cannot be made", spy(DocumentSession, "fromFile")];
const LEAVE: Break = ["the old document cannot be left", () => spy(app.ui.blockEdit._waitEvents, "post")()];
const THEME: Break = ["the theme of the system cannot be read", () => void vi.stubGlobal("matchMedia", fail)];
const PALETTE: Break = ["the palette cannot hide", () => spy(app.ui.palette, "_runGestureAction")()];
const STOP: Break = ["the code editor cannot stop", () => spy(CodeEditor.prototype, "stop")()];
const NOTE: Break = ["the file cannot be noted for the save dialog", () => void (access.noteFile = vi.fn(fail))];
const CODE_DOCUMENT: Break = ["the code document cannot be taken", spy(CodeEditHistory.prototype, "reset")];

const BEFORE_THE_STEP: [Way, Break][] = [
  ...[DROP, RELOAD].flatMap((way) => [MODEL, SESSION].map((one) => [way, one] as [Way, Break])),
  [DROP, THEME],
  ...[FROM_CODE, FROM_EDITED_CODE].flatMap((way) => [MODEL, SESSION, THEME, CODE_DOCUMENT].map((one) => [way, one] as [Way, Break])),
  ...[TO_CODE, CODE_TO_CODE, EDITED_CODE_TO_CODE, RELOAD_CODE].map((way) => [way, CODE_DOCUMENT] as [Way, Break]),
  [RELOAD_CODE, PALETTE],
];

const AFTER_THE_STEP: Break[] = [
  LEAVE,
  PALETTE,
  NOTE,
  ["#editor cannot be written", () => spy(app.ui.topEditor, "setText")()],
  ["the state cannot take the text", () => spy(app.state, "setMarkdownText")()],
  ["the theme cannot be shown", () => spy(app.drawing.theme, "requestTheme")()],
  ["the reload mark cannot be set", () => spy(app.markdownRenderer.placeholders, "setReloadMark")()],
  ["the image consent cannot be reset", () => spy(app.drawing.images, "endConsent")()],
  ["the unsaved mark cannot be shown", () => spy(app.ui.palette, "setUnsaved")()],
  ["the coloring of the code cannot stop", () => void Object.assign(app.sourceFileRenderer, { stopColoring: fail })],
];

describe("AT-UI-134 text typed in #editor waits there until the document has it, and Save never says less than it did (INV-45, INV-24, 11-l)", () => {
  const TYPED = [["old.md", `${OLD}\nTopword.\n`]];
  const written = () => access.writes.map(({ handle, text }) => [handle.name, textOf(text)]);
  const isMarked = () => {
    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    return [document.title.startsWith(CONFIG.edit.titleUnsavedPrefix), unload.defaultPrevented];
  };
  async function openOldAndTypeInTop() {
    await openOld("old.md", OLD);
    app.elements.editor.value += "\nTopword.\n";
    app.elements.editor.dispatchEvent(new Event("input", { bubbles: true }));
    access.writes.length = 0;
  }
  const AFTER_THE_TEXT: Break[] = [
    ["the state cannot take the text", () => spy(app.state, "setMarkdownText")()],
    ["the theme cannot be shown", () => spy(app.drawing.theme, "requestTheme")()],
    ["the coloring of the code cannot stop", () => void Object.assign(app.sourceFileRenderer, { stopColoring: fail })],
    ["the blocks cannot be drawn", () => spy(app.markdownRenderer, "renderBlocks")()],
  ];

  it("AT-UI-134a should write nothing, say so and keep the mark at Save when the document cannot take the text, and write it at the next Save", async () => {
    await openOldAndTypeInTop();
    const messages = await openWithBreak(() => app.ui.requestSave(), MODEL[1]);
    expect([written(), messages, isMarked()]).toEqual([[], [CONFIG.messages.edit.saveFailed], [true, true]]);
    await app.ui.requestSave();
    await settle();
    expect([written(), isMarked()]).toEqual([TYPED, [false, false]]);
  });

  it.each(AFTER_THE_TEXT)("AT-UI-134b should write the typed text at the same Save, and say so, when %s", async (_name, breakIt) => {
    await openOldAndTypeInTop();
    const messages = await openWithBreak(() => app.ui.requestSave(), breakIt);
    expect(written()).toEqual(TYPED);
    expect(messages).toContain(CONFIG.messages.edit.saved("old.md"));
    expect(isMarked()).toEqual([false, false]);
  });

  it.each([MODEL, ...AFTER_THE_TEXT])("AT-UI-134c should write the typed text at the next Save after [Dark] when %s", async (_name, breakIt) => {
    await openOldAndTypeInTop();
    await openWithBreak(() => app.elements.renderDarkBtn.click(), breakIt);
    expect(isMarked()).toEqual([true, true]);
    await app.ui.requestSave();
    await settle();
    expect(written()).toEqual(TYPED);
  });

  it("AT-UI-134d (11-c) should put both texts into the document when the user goes on in a block after a Save that failed", async () => {
    await openOldAndTypeInTop();
    await openWithBreak(() => app.ui.requestSave(), MODEL[1]);
    keydown(document.body, "e");
    const paragraph = () => app.block((block) => block.raw.startsWith("Hello")).el.firstElementChild as HTMLElement;
    tap(paragraph()); // Why: The first tap renders the text of #editor (INV-45), and the next one opens the block.
    await settle();
    tap(paragraph());
    app.blockEditor().value = "Hello there.";
    app.blockEditor().dispatchEvent(new Event("input", { bubbles: true }));
    await app.ui.requestSave();
    await settle();
    expect(written()).toEqual([["old.md", "# Oldtitle\n\nHello there.\n\nTopword.\n"]]);
  });
});

/** Summary: The type shall be one of the four editors of the page: how it is opened with a typed text, its element, and what breaks its end. */
type OpenText = { name: string; open: () => Promise<unknown>; element: () => HTMLElement; breakEnd: () => void };
const TABLE = `${OLD}\n| Aa | Bb |\n|---|---|\n| xx | yy |\n`;
const LEFTOVER = "Leftover";
const openedElement = (selector: string) => () => app.preview.querySelector(selector) as HTMLElement;
async function openOldForEditing() {
  await openOld("old.md", TABLE);
  keydown(document.body, "e");
}
const breakBlockEnd = () => {
  spy(app.ui.blockEdit, "_discardEditor")();
  spy(app.ui.blockEdit._cells, "discardCell")();
  spy(app.ui.blockEdit._cells, "endSession")();
};

const OPEN_TEXTS: OpenText[] = [
  { name: "a block", open: async () => (await openOldForEditing(), tap(app.block((block) => block.raw.startsWith("Hello")).el.firstElementChild as HTMLElement)), element: openedElement(".md-block-editor"), breakEnd: breakBlockEnd },
  {
    name: "a gap",
    open: async () => {
      await openOldForEditing();
      const [first, second] = (app.drawing.body.getModel() as MarkdownBlockModel).getBlocks();
      app.ui.blockEdit.dispatch("gapInsertRequested", { kind: "gap", afterBlockId: first.id, beforeBlockId: second.id } as BlockEditTarget);
    },
    element: openedElement(".md-block-editor"),
    breakEnd: breakBlockEnd,
  },
  { name: "a cell", open: async () => (await openOldForEditing(), tap((app.preview.querySelector("table") as HTMLTableElement).rows[1].cells[0])), element: openedElement(".grsmd-cell-editing"), breakEnd: breakBlockEnd },
  { name: "#editor", open: () => openOld("old.md", OLD), element: () => app.elements.editor, breakEnd: () => spy(app.ui.topEditor, "_write")() },
  { name: "#editor that the new text never reaches", open: () => openOld("old.md", OLD), element: () => app.elements.editor, breakEnd: () => spy(app.ui.opening, "_writeTopEditor")() },
  { name: "code", open: async () => (await openOld("old.js", OLD_CODE), keydown(document.body, "e")), element: openedElement("textarea.code-edit-input"), breakEnd: () => spy(CodeEditor.prototype, "stop")() },
];

function typeLeftover(element: HTMLElement) {
  if (element instanceof HTMLTextAreaElement) element.value += `${LEFTOVER}\n`;
  else element.textContent = LEFTOVER;
  element.dispatchEvent(new Event("input", { bubbles: true }));
}

/** Summary: The table shall hold what the user can do after the change with the editor that stayed. */
const NEXT_STEPS: [name: string, step: (old: HTMLElement) => void][] = [
  ["Save alone", () => {}],
  ["a key in the old editor", (old) => typeLeftover(old)],
  ["a press outside", () => pointer(document.body, "pointerdown")],
  ["Esc in the old editor", (old) => keydown(old, "Escape")],
  ["a focus and a key in #editor", () => (app.elements.editor.dispatchEvent(new Event("focusin", { bubbles: true })), typeLeftover(app.elements.editor))],
];

describe("AT-UI-135 the text of an editor never goes into another document (INV-55 (6), 5.14.11)", () => {
  const CASES = OPEN_TEXTS.flatMap((text) => [["new.md", NEW], ["new.js", NEW_CODE]].flatMap(([file, body]) => NEXT_STEPS.map(([step, run]) => [text.name, file, step, text, body, run] as const)));
  it.each(CASES)("AT-UI-135a should not write the old text of %s into %s at Save after %s, when the end of the old editor threw", async (_name, file, _step, text, body, run) => {
    await text.open();
    const old = text.element();
    typeLeftover(old);
    await openWithBreak(() => drop(file, body), text.breakEnd);
    run(old);
    await settle();
    access.writes.length = 0;
    await app.ui.requestSave();
    await settle();
    const written = access.writes.map(({ handle, text: part }) => [handle.name, ...titlesIn(textOf(part))]);
    expect(written).toEqual([[file, "newtitle"]]);
    expect(access.writes.map(({ text: part }) => textOf(part)).join("")).not.toContain(body === NEW && _step.includes("#editor") ? "Hello world." : LEFTOVER);
  });

  it("AT-UI-135b should not take a key typed in the old code editor while the new code still waits to be drawn", async () => {
    await openOldCodeAndType();
    const old = app.preview.querySelector("textarea.code-edit-input") as HTMLTextAreaElement;
    let draw = () => {};
    const drawNow = app.sourceFileRenderer.render.getMockImplementation() as (...args: unknown[]) => Promise<void>;
    app.sourceFileRenderer.render.mockImplementationOnce((...args: unknown[]) => new Promise((settled) => {
      draw = () => settled(drawNow(...args));
    }));
    vi.spyOn(CodeEditor.prototype, "stop").mockImplementationOnce(fail);
    drop("new.js", NEW_CODE);
    await settle();
    typeLeftover(old);
    draw();
    await settle();
    expect(app.codeEdit.currentCodeDocument.currentText()).toBe(NEW_CODE);
  });

  it("AT-UI-135c should use the same code editor again after another file came, when it could stop", async () => {
    await openOldCodeAndType();
    const editor = app.codeEdit.openCodeEditor();
    drop("new.js", NEW_CODE);
    await settle();
    keydown(document.body, "e");
    expect(app.codeEdit.openCodeEditor()).toBe(editor);
    expect((app.preview.querySelector("textarea.code-edit-input") as HTMLTextAreaElement).value).toBe(NEW_CODE);
  });
});

describe("AT-UI-136 a Reload of code never comes into a save (INV-21 (14-d), INV-54)", () => {
  const TYPED_CODE = `${OLD_CODE}// typed\n`;
  /** Summary: The function shall press [Reload] on edited code, and return the step that ends the wait for the colors of the text read. */
  async function reloadUntilColors() {
    await openOldCodeAndType();
    const colors = deferred();
    app.sourceFileRenderer.reload.mockImplementation(reloadsBy(async (_handle, isCurrent, readText) => {
      const text = await readText((await oldFile.getFile()) as File);
      if (text === null) return null;
      await colors.promise;
      if (!isCurrent()) return null;
      app.sourceFileRenderer.showText(text);
      return { fileName: "old.js", fileSize: text.length, lineCount: 1, language: "javascript", updatedAtStr: "" } satisfies CodeViewMeta;
    }));
    app.elements.reloadBtn.click();
    await settle();
    return colors.resolve;
  }
  const now = () => [app.codeEdit.currentCodeDocument.currentText(), app.preview.textContent, access.writes.map(({ text }) => textOf(text))];
  const messages = () => vi.mocked(showToast).mock.calls.map(([message]) => message);

  it("AT-UI-136a should keep and show the text that is written when a save runs at the end of the wait", async () => {
    const endWait = await reloadUntilColors();
    const written = deferred();
    const writeFile = access.writeFile.bind(access);
    vi.spyOn(access, "writeFile").mockImplementation(async (...args) => (await written.promise, writeFile(...args)));
    const saved = app.ui.requestSave();
    await settle();
    endWait();
    await settle();
    expect(messages()).toEqual([CONFIG.messages.edit.savingInProgress]);
    written.resolve();
    await saved;
    await settle();
    const [text, shown, writes] = now();
    expect([text, writes, app.codeEdit.editCodeText.isUnsaved()]).toEqual([TYPED_CODE, [TYPED_CODE], false]);
    expect(shown).toContain("// typed");
  });

  it("AT-UI-136b should keep and show the text that was written when a save finished during the wait", async () => {
    const endWait = await reloadUntilColors();
    await app.ui.requestSave();
    await settle();
    endWait();
    await settle();
    const [text, shown, writes] = now();
    expect([text, writes, app.codeEdit.editCodeText.isUnsaved()]).toEqual([TYPED_CODE, [TYPED_CODE], false]);
    expect(shown).toContain("// typed");
    expect(messages()).toContain(CONFIG.messages.edit.reloadCanceled);
  });

  it("AT-UI-136d (INV-137 (4)) should keep and show the text that was written during the wait also when the document could not take it as saved", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const endWait = await reloadUntilColors();
    vi.spyOn(CodeDocument.prototype, "withSaved").mockImplementation(() => {
      throw new RangeError("the base of the document");
    });
    await app.ui.requestSave();
    await settle();
    endWait();
    await settle();
    const [text, shown, writes] = now();
    expect([text, writes, app.codeEdit.editCodeText.isUnsaved()]).toEqual([TYPED_CODE, [TYPED_CODE], true]);
    expect(shown).toContain("// typed");
    expect(messages()).toContain(CONFIG.messages.edit.reloadCanceled);
  });

  const RELOADED = { fileName: "old.js", fileSize: 1, lineCount: 1, language: "javascript", updatedAtStr: "" } satisfies CodeViewMeta;
  it.each([["stops", null], ["does not stop", RELOADED]])("AT-UI-136e (INV-21 (14-g) to (14-i), 11-h) should keep the document, and an editor that takes its keys, and tell the user, when the user starts to edit during the wait and the view %s the reload", async (_name, answer) => {
    await openOld("old.js", OLD_CODE);
    oldFile.state.content = [NEW_CODE];
    const colors = deferred();
    app.sourceFileRenderer.reload.mockImplementation(reloadsBy(async (_handle, _isCurrent, readText) => {
      await readText((await oldFile.getFile()) as File);
      await colors.promise;
      return answer;
    }));
    app.elements.reloadBtn.click();
    await settle();
    keydown(document.body, "e");
    const input = app.preview.querySelector("textarea.code-edit-input") as HTMLTextAreaElement;
    typeLeftover(input);
    colors.resolve();
    await settle();
    input.value += "// more\n";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    expect([app.codeEdit.editCodeText.isEditing(), app.codeEdit.currentCodeDocument.currentText()]).toEqual([true, `${OLD_CODE}${LEFTOVER}\n// more\n`]);
    expect(messages()).toEqual([CONFIG.messages.edit.reloadCanceled]);
  });

  /** Summary: The function shall edit the open code file, and leave the editor. */
  function editAndLeave(edit: (text: string) => string[]) {
    keydown(document.body, "e");
    const input = app.preview.querySelector("textarea.code-edit-input") as HTMLTextAreaElement;
    for (const text of edit(input.value)) {
      input.value = text;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
    app.elements.editBtn.click();
  }

  /** Summary: The function shall press [Reload] on a code file that waits for its colors after it was read, and return the step that ends the wait. */
  async function reloadToWait(isAsked: boolean) {
    await openOld("old.js", OLD_CODE);
    oldFile.state.content = [NEW_CODE];
    const colors = deferred();
    app.sourceFileRenderer.reload.mockImplementation(reloadsBy(async (_handle, isCurrent, readText) => {
      const text = (await readText((await oldFile.getFile()) as File)) as string;
      await colors.promise;
      if (isAsked && !isCurrent()) return null;
      app.sourceFileRenderer.showText(text);
      return RELOADED;
    }));
    app.elements.reloadBtn.click();
    await settle();
    return async () => { colors.resolve(); await settle(); };
  }

  it.each([["stops", true], ["does not stop", false]])("AT-UI-136f (INV-21 (14-j)) should keep and show the typed text, and tell the user, when the user typed and left the editor during the wait and the view %s the reload", async (_name, isAsked) => {
    const endWait = await reloadToWait(isAsked);
    editAndLeave((text) => [`${text}// typed\n`]);
    await settle();
    await endWait();
    const [text, shown] = now();
    expect([text, app.codeEdit.editCodeText.isUnsaved(), messages()]).toEqual([TYPED_CODE, true, [CONFIG.messages.edit.reloadCanceled]]);
    expect(shown).toContain("// typed");
    const drawn = app.sourceFileRenderer.showText.mock.calls.map(([each]) => each);
    expect(drawn.includes(NEW_CODE)).toBe(!isAsked); // Why: A view that asks draws nothing that has to go again.
  });

  it("AT-UI-136g (INV-21 (14-j)) should reload when the user typed during the wait, took it back and left the editor", async () => {
    const endWait = await reloadToWait(true);
    editAndLeave((text) => [`${text}// typed\n`, text]);
    await settle();
    await endWait();
    expect([...now().slice(0, 1), messages()]).toEqual([NEW_CODE, []]);
  });

  it("AT-UI-136c should show the text of the file when the wait ends with no save", async () => {
    const endWait = await reloadUntilColors();
    endWait();
    await settle();
    expect([...now(), app.codeEdit.editCodeText.isUnsaved()]).toEqual([OLD_CODE, expect.not.stringContaining("typed"), [], false]);
    expect(messages()).toEqual([]);
  });
});

describe("AT-UI-151 the view of a code file that waited shows the text of the document (INV-81 (3))", () => {
  /** Summary: The function shall drop a code file that waits for its colors, and return the step that ends the wait. */
  async function dropToWait(name: string, code: string) {
    await openOld("old.md", OLD);
    const colors = deferred();
    const draw = app.sourceFileRenderer.render.getMockImplementation() as typeof app.sourceFileRenderer.render;
    app.sourceFileRenderer.render.mockImplementationOnce(async (...args) => {
      await colors.promise;
      return draw(...args);
    });
    drop(name, code);
    await settle();
    return async () => { colors.resolve(); await settle(); };
  }

  function typeInCode() {
    keydown(document.body, "e");
    const input = app.preview.querySelector("textarea.code-edit-input") as HTMLTextAreaElement;
    input.value += "// typed\n";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }

  it.each([
    ["edited the file and left the editor", "new.js", "let a = 1;\n", () => {
      typeInCode();
      app.elements.editBtn.click();
    }, "let a = 1;\n// typed\n", "3 lines"],
    ["folded the JSON", "new.json", '{"a": [\n  1\n]}\n', () => app.codeEdit.foldOrUnfoldJson.fold("fold"), '{"a": [ 1 ]}\n', "1 lines"], // Why: The fold is not in the document, so the file information keeps the count of the file (1 in the stand-in).
  ])("AT-UI-151a should show it when the user %s during the wait", async (_name, name, code, act, text, lines) => {
    const endWait = await dropToWait(name, code);
    act();
    await settle();
    await endWait();
    expect(app.codeEdit.showCodeText.shownText()).toBe(text);
    expect([...app.preview.querySelectorAll(".code-line")].map((line) => line.textContent).join("\n")).toBe(text);
    expect(app.elements.fileInfo.textContent).toContain(`|  ${lines}  |`);
  });

  it("AT-UI-151b should draw nothing for an editor that is still open when the wait ends", async () => {
    const endWait = await dropToWait("new.js", "let a = 1;\n");
    typeInCode();
    await endWait();
    expect([app.codeEdit.editCodeText.isEditing(), app.codeEdit.currentCodeDocument.currentText()]).toEqual([true, "let a = 1;\n// typed\n"]);
    expect(app.sourceFileRenderer.showText).not.toHaveBeenCalled();
  });

  // Why: The two answers come in one turn of the event loop, and which one is first depends on the number of awaits in each.
  it.each([false, true].flatMap((isFailing) => [0, 1, 2, 3, 4, 5].map((awaits) => ({ awaits, isFailing }))))("AT-UI-151c (INV-81 (3)) should show the text that the Reload read, when the user typed, left the editor and pressed [Reload] while the opening waited, and the Reload draws $awaits awaits after the opening (the opening fails: $isFailing)", async ({ awaits, isFailing }) => {
    vi.spyOn(console, "error").mockImplementation(() => {}); // Why: A drawing that fails is logged.
    const META = { fileName: "a.js", fileSize: 1, lineCount: 1, language: "javascript", updatedAtStr: "" } satisfies CodeViewMeta;
    await openOld("old.md", OLD);
    const colors = deferred();
    const draw = (text: string) => {
      app.preview.innerHTML = '<div id="codeViewBody"></div>';
      (app.preview.firstChild as HTMLElement).textContent = text;
    };
    const onDisk = fakeFileHandle({ name: "a.js", content: ["let a = 1;\n"] });
    app.sourceFileRenderer.showText.mockImplementation((text: string) => {
      draw(text);
      return META;
    });
    app.sourceFileRenderer.render.mockImplementationOnce(rendersBy(async (_file, _isCurrent, text) => {
      await colors.promise;
      if (isFailing) throw new Error("mistake in the program");
      draw(text);
      return META;
    }));
    app.sourceFileRenderer.reload.mockImplementationOnce(reloadsBy(async (_handle, _isCurrent, readText) => {
      const text = (await readText((await onDisk.getFile()) as File)) as string;
      await colors.promise;
      for (let i = 0; i < awaits; i++) await null;
      draw(text);
      return META;
    }));
    document.dispatchEvent(dropEvent(new File(["let a = 1;\n"], "a.js"), onDisk));
    await settle();
    keydown(document.body, "e");
    const input = app.preview.querySelector("textarea.code-edit-input") as HTMLTextAreaElement;
    input.value += "// typed\n";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    app.elements.editBtn.click();
    onDisk.state.content = ["let b = 2;\n"];
    app.elements.reloadBtn.click();
    await settle();
    colors.resolve();
    await settle();
    expect([app.codeEdit.currentCodeDocument.currentText(), app.preview.textContent]).toEqual(["let b = 2;\n", "let b = 2;\n"]);
  });
});

describe("AT-UI-133 a document that opens halfway never belongs to another file (INV-55, INV-21, 5.14.11)", () => {
  it.each(BEFORE_THE_STEP.map(([way, [name, breakIt]]) => [way.name, name, way, breakIt] as const))("AT-UI-133a should keep the old document with its file, and tell the user, at %s when %s", async (_way, _name, way, breakIt) => {
    await way.before();
    const messages = await openWithBreak(way.go, breakIt);
    expect(messages).toEqual([way.message]);
    expect(await documentNow()).toEqual(whole("oldtitle", way.oldName));
  });

  const AFTER: [Way, Break][] = [
    ...[DROP, RELOAD, FROM_CODE, FROM_EDITED_CODE, TO_CODE, CODE_TO_CODE, EDITED_CODE_TO_CODE].flatMap((way) => AFTER_THE_STEP.map((one) => [way, one] as [Way, Break])),
    ...[FROM_EDITED_CODE, EDITED_CODE_TO_CODE].map((way) => [way, STOP] as [Way, Break]),
  ];
  it.each(AFTER.map(([way, [name, breakIt]]) => [way.name, name, way, breakIt] as const))("AT-UI-133b should have the new document with its file at %s when %s", async (_way, _name, way, breakIt) => {
    await way.before();
    await openWithBreak(way.go, breakIt);
    expect(await documentNow()).toEqual(whole("newtitle", way.newName));
  });

  it("AT-UI-133h (INV-85) should enter the edit mode of the new document at [Edit] when the palette of the code editor could not hide", async () => {
    await FROM_EDITED_CODE.before();
    await openWithBreak(FROM_EDITED_CODE.go, () => void vi.spyOn(app.ui.palette, "_runGestureAction").mockImplementationOnce(fail));
    if (app.ui.palette.isShown()) app.elements.editBtn.click(); // Why: The palette that stayed goes first.
    app.elements.editBtn.click();
    await settle();
    expect([app.ui.palette.isShown(), app.ui.blockEdit._currentBlockEditState, document.body.classList.contains("code-edit")]).toEqual([true, "editModeIdle", false]);
  });

  it.each([DROP, TO_CODE].map((way) => [way.name, way] as const))("AT-UI-133c should open the document at the next try after %s failed", async (_name, way) => {
    await way.before();
    await openWithBreak(way.go, way === DROP ? MODEL[1] : CODE_DOCUMENT[1]);
    way.go();
    await settle();
    expect(await documentNow()).toEqual(whole("newtitle", way.newName));
  });

  it.each([
    ["the edit mode cannot end", () => spy(app.ui.blockEdit._waitEvents, "post")()],
    ["#editor cannot be written", () => spy(app.ui.topEditor, "setText")()],
    ["the theme cannot be shown", () => spy(app.drawing.theme, "requestTheme")()],
    ["the image consent cannot be reset", () => spy(app.drawing.images, "endConsent")()],
  ] as Break[])("AT-UI-133d should leave no document on the screen at [Clear] when %s", async (_name, breakIt) => {
    await openOldAndType();
    await openWithBreak(() => app.elements.clearBtn.click(), breakIt);
    expect(ignoredErrors).toBe(0); // Why: The console line replaces the error of the page.
    // Why: Clear hides the view by the class of the page and leaves its blocks there.
    expect([app.documents.hasSession(), app.drawing.body.getBody(), app.drawing.viewKind.isInitialState(), document.body.classList.contains("view-unrendered")]).toEqual([false, "", true, true]);
  });

  it.each([
    ["the code cannot be drawn", () => void app.sourceFileRenderer.render.mockImplementationOnce(fail)],
    ["the change of the view throws at once", () => spy(app.drawing.viewKind, "renderCodeView")()],
  ] as Break[])("AT-UI-133e should leave no document, and tell the user, at a drop of a code file when %s", async (_name, breakIt) => {
    await openOldAndType();
    const messages = await openWithBreak(TO_CODE.go, breakIt);
    expect(messages).toEqual([READ_ERROR]);
    expect([app.documents.hasSession(), app.codeEdit.currentCodeDocument.document !== null, app.drawing.viewKind.isInitialState()]).toEqual([false, false, true]);
  });

  it.each([
    ["a paste", () => document.body.dispatchEvent(Object.assign(new Event("paste", { bubbles: true, cancelable: true }), { clipboardData: { getData: (type: string) => (type === "text/plain" ? NEW : ""), types: ["text/plain"] } })), ["newtitle"], "the start of a document"],
    ["[Edit]", () => keydown(document.body, "e"), [], "the start of an empty document"],
    ["[Dark] over text in #editor", () => ((app.elements.editor.value = NEW), app.elements.renderDarkBtn.click()), ["newtitle"], "the start of a document"],
  ].map(([way, go, titles, name], number) => [way, go, titles, name, [SCENES.paste, SCENES.startEdit, SCENES.showDocument][number]]) as [string, () => unknown, string[], string, string][])("AT-UI-133g (CON-03) should stay in the initial state, tell it and log one line at %s when the new model cannot be made, and start the document at the next try", async (_way, go, titles, name, message) => {
    access = fakeFileAccess();
    app = await setupApp({ fileAccess: access });
    const log = vi.mocked(console.error);
    MODEL[1]();
    go();
    await settle();
    if (message.includes("safe")) expect(app.elements.editor.value).toBe(NEW);
    expect(log.mock.calls.filter(([line]) => String(line).startsWith("the start of "))).toEqual([[`${name} failed; document 0 is there:`, "Error"]]);
    expect([app.documents.hasSession(), app.drawing.viewKind.isInitialState(), told()]).toEqual([false, true, [message]]);
    vi.mocked(MarkdownBlockModel.fromBody).mockRestore();
    go();
    await settle();
    expect([app.documents.hasSession(), titlesIn(app.drawing.body.getBody())]).toEqual([true, titles]);
  });

  it("AT-UI-133k should keep the document and tell nothing at [Clear] when the theme of the system cannot be read", async () => {
    await openOldAndType();
    expect(await openWithBreak(() => app.elements.clearBtn.click(), THEME[1])).toEqual([]);
    vi.unstubAllGlobals();
    expect(await documentNow()).toEqual(whole("oldtitle", "old.md"));
  });

  it.each([DROP, TO_CODE].map((way) => [way.name, way] as const))("AT-UI-133j (INV-79) should start the next save dialog in the folder of the file after %s", async (_name, way) => {
    await way.before();
    const noteFile = vi.spyOn(access, "noteFile");
    const handle = way.go();
    await settle();
    expect(noteFile.mock.calls).toEqual([[handle]]);
  });

  it("AT-UI-133i (11-l) should write the new text into #editor before the user types there, when it could not be written at the drop", async () => {
    await openOld("old.md", OLD);
    await openWithBreak(DROP.go, () => spy(app.ui.topEditor, "setText")());
    const { editor } = app.elements;
    editor.dispatchEvent(new Event("focusin", { bubbles: true }));
    expect(titlesIn(editor.value)).toEqual(["newtitle"]);
  });

  it("AT-UI-133f should write nothing and say that the save failed while the body belongs to another document", async () => {
    await openOld("old.md", OLD);
    app.documents.takeDocument(app.documents.documentOfFile(loadedMarkdown(NEW), "new.md", fakeFileHandle({ name: "new.md", content: [NEW] })));
    await app.ui.requestSave();
    await settle();
    expect(access.writes).toEqual([]);
    expect(vi.mocked(showToast).mock.calls.map(([message]) => message)).toEqual([CONFIG.messages.edit.saveFailed]);
  });
});
