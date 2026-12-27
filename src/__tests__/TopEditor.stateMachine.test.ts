import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return { ...actual, applyTheme: vi.fn(), showToast: vi.fn(), waitForDOMStability: vi.fn().mockResolvedValue(true) };
});
vi.mock("../js/classes/ModalController.ts", () => ({
  default: { setupModal: vi.fn(), show: vi.fn(), hide: vi.fn() },
}));

import EventTurn from "../js/classes/EventTurn.ts";
import type { Press } from "../js/classes/EventTurn.ts";
import TopEditor, { topEditorStateMachine } from "../js/classes/TopEditor.ts";
import { CONFIG } from "../js/config.ts";
import { setupApp, dropEvent, settle } from "./helpers/appStack.ts";
import { inTurn } from "./helpers/inTurn.ts";
import { setupEdit } from "./helpers/editStack.ts";
import { tap, keydown } from "./helpers/editDom.ts";
import { diagramTransitions, tableTransitions } from "./helpers/specDiagram.ts";
import type { EditStack } from "./helpers/editStack.ts";
import { drawingSideOf } from "./helpers/uiMocks.ts";
import type { TestApp } from "./helpers/appStack.ts";
import type ApplicationState from "../js/classes/ApplicationState.ts";

// Spec: 11-l, 5.7, INV-45, INV-47, INV-56.
// Why: The states are told apart from outside: text() reads the body only behind the model, isChangedSinceRender() is true only for text not rendered yet, and Undo in the focused #editor is stopped only while its history is of a time before a write of the app.

const WRITTEN = "writtenByApp";
const TYPED = "typed";
const RENDERED = "typedAndRendered";
const BEHIND = "behindModel";
const UNDONE = "undoneByBrowser";
const STATES = [WRITTEN, TYPED, RENDERED, BEHIND, UNDONE];
const BODY = "The body.\n";
const SMALL = "Small.\n";
const LARGE_CHARS = 100;
const LARGE = `${"x".repeat(LARGE_CHARS)}\n`;

let limit: number;

beforeEach(() => {
  limit = CONFIG.edit.editorSyncMaxChars;
  CONFIG.edit.editorSyncMaxChars = LARGE_CHARS;
});

afterEach(() => {
  CONFIG.edit.editorSyncMaxChars = limit;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function setupTopEditor() {
  const editor = document.createElement("textarea");
  document.body.append(editor);
  const sent: string[] = [];
  const drawing = { getBody: vi.fn(() => BODY), getDocumentId: () => null, getBodyRevision: vi.fn(() => 0), prepareDocument: (body: string) => ({ body }), takeDocument: vi.fn(), endConsentIfOtherText: vi.fn(), reRender: vi.fn(() => Promise.resolve()) };
  const state = { setMarkdownText: vi.fn(), currentThemeState: "light" };
  const turn = new EventTurn();
  // Why: No editor is open here, so 11-c leaves each input that it is offered.
  const offerBlockEdit = vi.fn((_event: string, press: Press) => turn.offer([], press));
  const host = { turn, dispatchBlockEdit: vi.fn((event: string) => void sent.push(event)), offerBlockEdit, isEditOpen: () => false, refreshDirtyMark: vi.fn(), showMarkdownView: vi.fn(), toast: vi.fn() };
  const top = inTurn(new TopEditor(editor, drawingSideOf(drawing), state as unknown as ApplicationState, host), host.turn);
  top.listen();
  const input = (text: string, inputType: string) => {
    editor.value = text;
    editor.dispatchEvent(new InputEvent("input", { inputType, bubbles: true }));
  };
  const type = (text: string) => input(text, "insertText");
  const undo = (text: string) => input(text, "historyUndo");
  const isUndoStopped = () => {
    editor.focus();
    return !editor.dispatchEvent(new InputEvent("beforeinput", { inputType: "historyUndo", bubbles: true, cancelable: true }));
  };
  return { editor, sent, drawing, state, host, top, type, undo, isUndoStopped };
}
type Stack = ReturnType<typeof setupTopEditor>;

/** Summary: The function shall bring a new top editor into the state by what brings it there in the app. */
function inState(name: string): Stack {
  const s = setupTopEditor();
  if (name === WRITTEN) s.top.setText("Written.\n");
  if (name === TYPED) s.type("Typed.\n");
  if (name === BEHIND) s.top.followModel(LARGE);
  if (name === UNDONE) {
    s.top.setText("Written.\n");
    s.undo("Undone.\n");
  }
  expect(s.top._currentTopEditorState).toBe(name);
  s.sent.length = 0;
  return s;
}

const EVENTS: Record<string, (s: Stack) => unknown> = {
  textTyped: (s) => s.type("New.\n"),
  historyApplied: (s) => s.undo("New.\n"),
  textRendered: (s) => s.top.takeIntoModel("light"),
  textWritten: (s) => s.top.setText(SMALL),
  "modelChanged (small)": (s) => s.top.followModel(SMALL),
  "modelChanged (large)": (s) => s.top.followModel(LARGE),
  writingFailed: (s) => s.top.stayBehind(),
  textNeeded: (s) => s.editor.dispatchEvent(new Event("dragenter")),
};

/** Summary: The type shall hold the next state, the text of #editor (null: as before) and the event sent to 11-c. */
type ExpectedCell = [next: string, text: string | null, sent: string[]];

const CHANGED = ["topEditorChanged"];
const MATCHED = ["topEditorMatched"];
const TABLE: Record<string, ExpectedCell[]> = {
  textTyped: [[TYPED, "New.\n", CHANGED], [TYPED, "New.\n", []], [TYPED, "New.\n", CHANGED], [TYPED, BODY, CHANGED], [TYPED, "New.\n", []]],
  historyApplied: [[UNDONE, "New.\n", CHANGED], [TYPED, "New.\n", []], [TYPED, "New.\n", CHANGED], [UNDONE, BODY, CHANGED], [UNDONE, "New.\n", []]],
  textRendered: [[WRITTEN, null, []], [RENDERED, null, MATCHED], [RENDERED, null, []], [BEHIND, null, []], [WRITTEN, null, MATCHED]],
  textWritten: [[WRITTEN, SMALL, []], [WRITTEN, SMALL, MATCHED], [WRITTEN, SMALL, []], [WRITTEN, SMALL, []], [WRITTEN, SMALL, MATCHED]],
  "modelChanged (small)": [[WRITTEN, SMALL, []], [WRITTEN, SMALL, MATCHED], [WRITTEN, SMALL, []], [WRITTEN, SMALL, []], [WRITTEN, SMALL, MATCHED]],
  "modelChanged (large)": [[BEHIND, null, []], [BEHIND, null, MATCHED], [BEHIND, null, []], [BEHIND, null, []], [BEHIND, null, MATCHED]],
  writingFailed: [[BEHIND, null, []], [BEHIND, null, MATCHED], [BEHIND, null, []], [BEHIND, null, []], [BEHIND, null, MATCHED]],
  textNeeded: [[WRITTEN, null, []], [TYPED, null, []], [RENDERED, null, []], [WRITTEN, BODY, []], [UNDONE, null, []]],
};

describe("AT-TEM 11-l the top editor state machine", () => {
  it("AT-TEM-01a should show exactly the transitions of the table in the spec diagram", () => {
    expect(diagramTransitions("11-l")).toEqual(tableTransitions(topEditorStateMachine));
  });

  it("AT-TEM-01b should have the five states, with each event in the cells below", () => {
    const events = Object.keys(TABLE).map((name) => name.split(" ")[0]);
    expect([...new Set(events)]).toEqual(Object.keys(topEditorStateMachine));
    for (const byState of Object.values(topEditorStateMachine)) expect(Object.keys(byState)).toEqual(STATES);
  });

  it.each(Object.entries(TABLE).flatMap(([event, cells]) => cells.map((cell, i): [string, string, ExpectedCell] => [event, STATES[i], cell])))(
    "AT-TEM-01c should make the table's next state, #editor text and sent event on %s in %s",
    (event, state, [next, text, sent]) => {
      const s = inState(state);
      const before = s.editor.value;

      EVENTS[event](s);

      expect(s.sent).toEqual(sent);
      expect(s.editor.value).toBe(text ?? before);
      expect(s.top._currentTopEditorState).toBe(next);
      expect(s.top.isChangedSinceRender()).toBe(next === TYPED || next === UNDONE);
      expect(s.top.text()).toBe(next === BEHIND ? BODY : s.editor.value);
    },
  );

  it("AT-TEM-02 should leave Undo in the focused #editor to the browser only while its history fits its text (5.7 (6))", () => {
    expect(STATES.map((state) => inState(state).isUndoStopped())).toEqual([true, false, false, true, true]);
  });

  it("AT-TEM-03 should tell 11-c first of a focus into #editor and then write the body (5.7 (5), INV-47)", () => {
    const s = inState(BEHIND);
    s.host.dispatchBlockEdit.mockImplementation((event) => void s.sent.push(`${event}, #editor has the body: ${s.editor.value === BODY}`));
    s.editor.focus();
    expect(s.sent).toEqual(["editorFocused, #editor has the body: false"]);
    expect(s.editor.value).toBe(BODY);
  });

  it("AT-TEM-04 should ask for and take in only typed text before a save or a replace (INV-33, INV-56, INV-80 (5))", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    for (const state of [WRITTEN, RENDERED, BEHIND]) {
      const s = inState(state);
      s.editor.value = "";
      expect(s.top.confirmTypedText(), state).toBe(true);
      s.top.takeTypedText("light");
      expect(s.state.setMarkdownText, state).not.toHaveBeenCalled();
    }
    expect(confirm).not.toHaveBeenCalled();
    const s = inState(TYPED);
    s.top.takeTypedText("light");
    expect(s.state.setMarkdownText).toHaveBeenCalledWith("Typed.\n");
    s.type(" ");
    expect(s.top.confirmTypedText()).toBe(false);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(s.editor.value).toBe(BODY);
  });
});

describe("AT-TEM 11-l and 11-c together (INV-45)", () => {
  const DOC = "# Title\n\nHello world.\n\nSecond para.\n";
  const IDLE = "editModeIdle";
  const IDLE_UNRENDERED = "editModeIdleWithUnrenderedEditor";
  let app: TestApp | null = null;
  let stack: EditStack | null = null;

  beforeEach(() => {
    CONFIG.edit.editorSyncMaxChars = limit;
  });

  afterEach(() => {
    app?.teardown();
    stack?.teardown();
    app = null;
    stack = null;
  });

  async function openApp(text = DOC) {
    const opened = await setupApp();
    app = opened;
    document.dispatchEvent(dropEvent(new File([text], "doc.md")));
    await settle();
    keydown(document.body, "e");
    return opened;
  }
  const paragraph = (opened: TestApp, start: string) => opened.block((b) => b.raw.startsWith(start)).el.firstElementChild as HTMLElement;
  const typeWithoutFocus = (opened: TestApp, text: string) => {
    opened.elements.editor.value = text;
    opened.elements.editor.dispatchEvent(new Event("input", { bubbles: true }));
  };
  /** Why: The browser asks with beforeinput before it changes the text. */
  const insertWithoutFocus = (opened: TestApp, text: string) => {
    if (opened.elements.editor.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertFromDrop", bubbles: true, cancelable: true }))) typeWithoutFocus(opened, text);
  };
  const blockEditState = (opened: TestApp) => opened.ui.blockEdit._currentBlockEditState;

  it("AT-TEM-05a should end in the state of the matched text after a transition that renders #editor", async () => {
    const opened = await openApp();
    opened.elements.editor.focus();
    typeWithoutFocus(opened, "Typed.\n");
    expect(blockEditState(opened)).toBe(IDLE_UNRENDERED);
    tap(paragraph(opened, "Hello"));
    expect(blockEditState(opened)).toBe(IDLE);
    expect(opened.drawing.body.getBody()).toBe("Typed.\n");
  });

  /** Summary: The function shall open the block "Hello" and change it, so that text put into #editor commits it (11-c topEditorChanged). */
  async function openChanged() {
    const s = await setupEdit(DOC);
    stack = s;
    tap(s.block((b) => b.raw.startsWith("Hello")).el.firstElementChild as HTMLElement);
    s.editor().value = "Hello changed.";
    return s;
  }

  it("AT-TEM-05b should make topEditorMatched in the middle of a transition wait for its end, and tell the host of the end once", async () => {
    const s = await openChanged();
    const ended: string[] = [];
    s.host.turn.setEndListener(() => ended.push(s.bec._currentBlockEditState));
    vi.spyOn(s.drawing.editing, "commitBlock").mockImplementationOnce(() => {
      s.bec.dispatch("topEditorMatched");
      expect(s.bec._currentBlockEditState).toBe("editingBlock");
      return Promise.resolve();
    });
    s.bec.dispatch("topEditorChanged");
    expect(ended).toEqual([IDLE]);
  });

  it("AT-TEM-05c should still handle the waiting topEditorMatched after an error in the transition, and open a block on the next press", async () => {
    const s = await openChanged();
    vi.spyOn(s.drawing.editing, "commitBlock").mockImplementationOnce(() => {
      s.bec.dispatch("topEditorMatched");
      throw new Error("commit failed");
    });
    expect(() => s.bec.dispatch("topEditorChanged")).toThrow("commit failed");
    expect(() => s.host.turn.checkBetweenTransitions("after the error")).not.toThrow();
    await s.drawing.queue.rendered(); // Why: The document took the text before the commit threw, so its block is drawn again.
    tap(s.block((b) => b.raw.startsWith("Hello")).el.firstElementChild as HTMLElement);
    expect(s.editor().value).toBe("Hello changed.");
  });

  it("AT-TEM-06a should close an unchanged open block when text comes into #editor before its focus, and render the text on the next press", async () => {
    const opened = await openApp();
    tap(paragraph(opened, "Hello"));
    typeWithoutFocus(opened, "Typed.\n");
    expect(opened.blockEditor()).toBeNull();
    expect(blockEditState(opened)).toBe(IDLE_UNRENDERED);
    tap(paragraph(opened, "Second"));
    expect(opened.drawing.body.getBody()).toBe("Typed.\n");
  });

  it("AT-TEM-06b should commit a changed open block when text comes into #editor before its focus, and make #editor follow the document (INV-47)", async () => {
    const opened = await openApp();
    tap(paragraph(opened, "Hello"));
    opened.blockEditor().value = "Hello changed.";
    typeWithoutFocus(opened, "Typed.\n");
    const body = DOC.replace("Hello world.", "Hello changed.");
    expect(opened.drawing.body.getBody()).toBe(body);
    expect(opened.elements.editor.value).toBe(body);
    expect(opened.ui.topEditor.isChangedSinceRender()).toBe(false);
    expect(blockEditState(opened)).toBe(IDLE);
  });

  it.each([
    ["block", (opened: TestApp) => paragraph(opened, "Hello")],
    ["cell", (opened: TestApp) => (opened.preview.querySelector("table") as HTMLTableElement).rows[1].cells[0]],
  ] as [string, (opened: TestApp) => HTMLElement][])("AT-TEM-07a should turn the unsaved mark on and render on the next press the text, which no commit writes over, when the commit of a changed %s fails as text comes into #editor", async (kind, elementOf) => {
    const opened = await openApp(`${DOC}\n| A | B |\n| --- | --- |\n| x | y |\n`);
    const errors: unknown[] = [];
    const onError = (e: ErrorEvent) => {
      errors.push(e.error);
      e.preventDefault();
    };
    window.addEventListener("error", onError);
    const element = elementOf(opened);
    tap(element);
    if (kind === "block") opened.blockEditor().value = "Hello changed.";
    else element.textContent = "x changed";
    element.dispatchEvent(new Event("input", { bubbles: true }));
    document.title = "GRSMD";
    const failure = new Error("commit failed");
    vi.spyOn(opened.state, "setMarkdownText").mockImplementationOnce(() => {
      throw failure;
    });

    insertWithoutFocus(opened, "Typed.\n");
    window.removeEventListener("error", onError);

    expect(errors).toEqual([failure]);
    expect(document.title.startsWith(CONFIG.edit.titleUnsavedPrefix)).toBe(true);
    expect(() => opened.ui.turn.checkBetweenTransitions("after the error")).not.toThrow();
    expect(blockEditState(opened)).toBe(IDLE_UNRENDERED);
    tap(paragraph(opened, "Second"));
    expect(opened.drawing.body.getBody()).toBe("Typed.\n");
    expect(blockEditState(opened)).toBe(IDLE);
  });

  const LATE_KEYS: [name: string, use: (opened: TestApp) => void][] = [
    ["a focus and a key", ({ elements: { editor } }) => (editor.focus(), typeAt(editor, true))],
    ["a key without a focus event", ({ elements: { editor } }) => typeAt(editor, true)],
    ["an input that nobody announced", ({ elements: { editor } }) => typeAt(editor, false)],
  ];
  function typeAt(editor: HTMLTextAreaElement, isAnnounced: boolean) {
    const isLetIn = !isAnnounced || editor.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertText", data: "Z", bubbles: true, cancelable: true }));
    if (!isLetIn) return;
    editor.value += "Z";
    editor.dispatchEvent(new InputEvent("input", { inputType: "insertText", data: "Z", bubbles: true }));
  }
  it.each(LATE_KEYS)("AT-TEM-08a (INV-45 (8), INV-21) should keep a committed change when #editor never heard of it and gets %s", async (_name, use) => {
    const opened = await openApp(DOC);
    const { ui, elements, drawing } = opened;
    tap(paragraph(opened, "Hello"));
    opened.blockEditor().value = "Hello changed.";
    opened.blockEditor().dispatchEvent(new Event("input", { bubbles: true }));
    vi.spyOn(ui, "onModelChanged").mockImplementation(() => {});
    keydown(opened.blockEditor(), "Escape");
    vi.mocked(ui.onModelChanged).mockRestore();
    await settle();
    use(opened);
    expect(elements.editor.value).toContain("Hello changed.");
    elements.renderDarkBtn.click();
    await settle();
    expect(drawing.body.getBody()).toContain("Hello changed.");
  });

  it.each([["EventDispatcher", "_events", "post"], ["TopEditor", "", "_step"]] as const)("AT-TEM-08d (INV-45 (9), INV-24) should save the text typed in #editor when %s failed at the input", async (_name, part, method) => {
    const opened = await openApp(DOC);
    const { ui, elements, drawing } = opened;
    const owner = part ? ui.topEditor[part] : ui.topEditor;
    vi.spyOn(owner as unknown as Record<string, () => void>, method).mockImplementation(() => {
      throw new Error("mistake in the program");
    });
    const onError = (e: ErrorEvent) => e.preventDefault();
    window.addEventListener("error", onError);
    typeWithoutFocus(opened, `${elements.editor.value}Late.\n`);
    vi.restoreAllMocks();
    window.removeEventListener("error", onError);
    expect(ui.topEditor.isChangedSinceRender()).toBe(true);
    await ui.requestSave();
    expect(drawing.body.getBody()).toContain("Late.");
  });

  it("AT-TEM-08e (INV-45 (9)) should tell 11-c of a text in #editor once more after the first time failed", async () => {
    const opened = await openApp(DOC);
    const { ui, elements } = opened;
    vi.spyOn(ui.topEditor, "_step").mockImplementationOnce(() => {
      throw new Error("mistake in the program");
    });
    const onError = (e: ErrorEvent) => e.preventDefault();
    window.addEventListener("error", onError);
    typeWithoutFocus(opened, `${elements.editor.value}Late.\n`);
    window.removeEventListener("error", onError);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(blockEditState(opened)).toBe(IDLE_UNRENDERED);
  });

  it("AT-TEM-08f (INV-45 (9), INV-30) should let no key into #editor while a block is open and 11-c fails", async () => {
    const opened = await openApp(DOC);
    tap(paragraph(opened, "Hello"));
    opened.blockEditor().value = "Hello changed.";
    opened.blockEditor().dispatchEvent(new Event("input", { bubbles: true }));
    const onError = (e: ErrorEvent) => e.preventDefault();
    window.addEventListener("error", onError);
    vi.spyOn(opened.ui.blockEdit, "_nextTransition").mockImplementation(() => {
      throw new Error("mistake in the program");
    });
    const { editor } = opened.elements;
    editor.focus();
    const isLetIn = editor.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertText", data: "Z", bubbles: true, cancelable: true }));
    vi.restoreAllMocks();
    window.removeEventListener("error", onError);
    expect([isLetIn, opened.blockEditor().value]).toEqual([false, "Hello changed."]);
  });

  it("AT-TEM-08g (INV-45 (8), CON-01) should let the first key into #editor while the code view is shown", async () => {
    app = await setupApp();
    const { editor } = app.elements;
    document.dispatchEvent(dropEvent(new File(["const a = 1;\n"], "a.js")));
    await settle();
    typeAt(editor, true);
    expect(editor.value).toBe("Z");
  });

  it("AT-TEM-08h (INV-45 (8)) should not take an old text of #editor for a typed one after the body could not be read at the input", async () => {
    const opened = await openApp(DOC);
    const { ui, elements, drawing } = opened;
    tap(paragraph(opened, "Hello"));
    opened.blockEditor().value = "Hello changed.";
    opened.blockEditor().dispatchEvent(new Event("input", { bubbles: true }));
    vi.spyOn(ui, "onModelChanged").mockImplementation(() => {});
    keydown(opened.blockEditor(), "Escape");
    await settle();
    const onError = (e: ErrorEvent) => e.preventDefault();
    window.addEventListener("error", onError);
    vi.spyOn(drawing.body, "getBody").mockImplementation(() => {
      throw new Error("mistake in the program");
    });
    typeAt(elements.editor, false);
    vi.restoreAllMocks();
    window.removeEventListener("error", onError);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect([ui.topEditor.isChangedSinceRender(), elements.editor.value === drawing.body.getBody()]).toEqual([false, true]);
    expect(drawing.body.getBody()).toContain("Hello changed.");
  });

  it.each([["with its beforeinput", true], ["that nobody announced", false]])("AT-TEM-08i (INV-45 (8)(9)) should show in #editor what a save wrote after #editor could not be written and got an input %s", async (_name, isAnnounced) => {
    const opened = await openApp(DOC);
    const { ui, elements, drawing } = opened;
    tap(paragraph(opened, "Hello"));
    opened.blockEditor().value = "Hello changed.";
    opened.blockEditor().dispatchEvent(new Event("input", { bubbles: true }));
    const onError = (e: ErrorEvent) => e.preventDefault();
    window.addEventListener("error", onError);
    const processListeners = process.listeners("uncaughtException");
    process.removeAllListeners("uncaughtException");
    const timerErrors: string[] = []; // Why: The second try runs from a timer, whose error goes to the process here and to the console in a browser.
    process.on("uncaughtException", (e: Error) => timerErrors.push(e.message));
    vi.spyOn(ui.topEditor, "_write").mockImplementation(() => {
      throw new Error("mistake in the program");
    });
    elements.editor.focus();
    typeAt(elements.editor, isAnnounced);
    await new Promise((resolve) => setTimeout(resolve, 5));
    vi.restoreAllMocks();
    process.removeAllListeners("uncaughtException");
    for (const listener of processListeners) process.on("uncaughtException", listener);
    expect(timerErrors).toEqual(isAnnounced ? [] : ["mistake in the program"]);
    window.removeEventListener("error", onError);
    if (isAnnounced) expect(elements.editor.value).not.toContain("Z");
    await ui.requestSave();
    await settle();
    expect(drawing.body.getBody()).toContain("Hello changed.");
    expect(!elements.editor.value.includes("Z") || drawing.body.getBody().includes("Z")).toBe(true);
  });

  it("AT-TEM-08b (INV-45 (8)) should compare no text and write nothing at a key while #editor is the same as the body", async () => {
    const opened = await openApp(DOC);
    const { editor } = opened.elements;
    editor.focus();
    const write = vi.spyOn(opened.ui.topEditor, "_write");
    const read = vi.spyOn(opened.drawing.body, "getBody");
    editor.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertText", data: "Z", bubbles: true, cancelable: true }));
    expect([write.mock.calls, read.mock.calls]).toEqual([[], []]);
  });

  it("AT-TEM-08c (5.7 (6)) should leave the browser's Undo of #editor working after [Dark] took its text in", async () => {
    const opened = await openApp(DOC);
    const { editor } = opened.elements;
    editor.focus();
    typeAt(editor, true);
    opened.elements.renderDarkBtn.click();
    await settle();
    const write = vi.spyOn(opened.ui.topEditor, "_write");
    editor.blur();
    editor.focus();
    expect(write).not.toHaveBeenCalled();
  });

  describe("AT-TEM-09 the consent for images and the text of #editor (INV-43 (6))", () => {
    const image = (host: string) => `![${host}](https://${host}.example/a.png)\n`;
    const FIRST = `# First\n\nHello world.\n\n${image("a")}`;
    const OTHER = `# Other\n\nNothing of the text before.\n\n${image("b")}`;
    /** Summary: The function shall return how many images the preview holds, and how many placeholders that ask. */
    const shown = (opened: TestApp) => [opened.preview.querySelectorAll("img").length, opened.preview.querySelectorAll(".external-image-placeholder").length];
    async function openConsented() {
      vi.spyOn(window, "confirm").mockReturnValue(true);
      const opened = await openApp(FIRST);
      expect(shown(opened)).toEqual([0, 1]);
      (opened.preview.querySelector(".external-image-placeholder") as HTMLElement).click();
      expect(shown(opened)).toEqual([1, 0]);
      return opened;
    }

    it.each([
      ["[Light]", (opened: TestApp) => opened.elements.renderLightBtn.click()],
      ["[Dark]", (opened: TestApp) => opened.elements.renderDarkBtn.click()],
      ["[Save]", (opened: TestApp) => void opened.ui.requestSave()],
      ["a press on a block", (opened: TestApp) => tap(paragraph(opened, "Hello"))],
    ])("(a) should ask again when %s takes in another text", async (_name, take) => {
      const opened = await openConsented();
      typeWithoutFocus(opened, OTHER);
      expect(shown(opened)).toEqual([1, 0]);
      take(opened);
      await settle();
      expect([opened.drawing.body.getBody(), shown(opened)]).toEqual([OTHER, [0, 1]]);
    });

    it("(b) should keep the consent for a text that the user goes on editing, also in many steps", async () => {
      const opened = await openConsented();
      let text = FIRST;
      for (const [from, to] of [["Hello world.", "Hello there."], ["# First", "# The first one"], [image("a"), image("a") + image("c") + "More text.\n".repeat(50)]]) {
        text = text.replace(from, to);
        typeWithoutFocus(opened, text);
        opened.elements.renderLightBtn.click();
        await settle();
      }
      expect([opened.drawing.body.getBody(), shown(opened)]).toEqual([text, [2, 0]]);
    });

    it("(c) should ask again when the box was emptied first, in one step or shown blank between", async () => {
      const opened = await openConsented();
      typeWithoutFocus(opened, "");
      opened.elements.renderLightBtn.click();
      await settle();
      typeWithoutFocus(opened, FIRST);
      opened.elements.renderLightBtn.click();
      await settle();
      expect(shown(opened)).toEqual([0, 1]);
    });

    it("(d) should not take a consent given while the other text waits in the box as one for that text", async () => {
      vi.spyOn(window, "confirm").mockReturnValue(true);
      const opened = await openApp(FIRST);
      typeWithoutFocus(opened, OTHER);
      (opened.preview.querySelector(".external-image-placeholder") as HTMLElement).click();
      expect(shown(opened)).toEqual([1, 0]);
      opened.elements.renderLightBtn.click();
      await settle();
      expect(shown(opened)).toEqual([0, 1]);
    });

    it("(e) should keep the consent when [Dark] finds no new text in the box", async () => {
      const opened = await openConsented();
      opened.elements.renderDarkBtn.click();
      await settle();
      expect(shown(opened)).toEqual([1, 0]);
    });

    it("(f) should compare no texts when [Dark] finds no new text, because two blank ones count as another document", async () => {
      const opened = await openConsented();
      const compare = vi.spyOn(opened.drawing.images, "endConsentIfOtherText");
      opened.elements.renderDarkBtn.click();
      await settle();
      expect(compare).not.toHaveBeenCalled();
    });
  });

  it("AT-TEM-07b should still handle the later events after an error in a waiting event, tell the host of the end once and throw the first error", async () => {
    const s = await setupEdit("```js\nconst a = 1;\n```\n");
    stack = s;
    tap(s.block((b) => b.type === "code").el.firstElementChild as HTMLElement);
    s.editor().value = "```js\nconst a = 2;\n```";
    s.editor().setSelectionRange(8, 8);
    const ended: string[] = [];
    s.host.turn.setEndListener(() => ended.push(s.bec._currentBlockEditState));
    s.host.showToast.mockImplementationOnce(() => {
      s.bec.dispatch("topEditorChanged");
      s.bec.dispatch("topEditorMatched");
    });
    vi.spyOn(s.drawing.editing, "commitBlock").mockImplementationOnce(() => {
      throw new Error("commit failed");
    });
    expect(() => s.bec.dispatch("blockInsertRequested", { kind: "insert", raw: CONFIG.edit.tableTemplate, opens: "cell" })).toThrow("commit failed");
    expect(ended).toEqual([IDLE]);
  });
});
