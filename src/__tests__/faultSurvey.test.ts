import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Marked } from "marked";
import { partRows } from "../../tools/partSurfaces.mjs";

/** Summary: The probe shall count the steps an operation runs while it is armed, and throw at the step under test from its call number on. */
const probe = vi.hoisted(() => {
  const state = { isArmed: false, target: "", fromCall: 1, thrown: 0, counts: new Map<string, number>() };
  const hit = (step: string) => {
    if (!state.isArmed) return;
    const count = (state.counts.get(step) ?? 0) + 1;
    state.counts.set(step, count);
    if (step !== state.target || count < state.fromCall) return;
    state.thrown++;
    throw new Error(`fault at ${step}`);
  };
  return { state, hit };
});

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return {
    ...actual,
    applyTheme: vi.fn(() => probe.hit("utils.applyTheme")),
    showToast: vi.fn(() => probe.hit("utils.showToast")),
    showActionToast: vi.fn(() => probe.hit("utils.showActionToast")),
    waitForDOMStability: vi.fn(async () => {
      probe.hit("utils.waitForDOMStability");
      return true;
    }),
  };
});
vi.mock("../js/earlyInput.ts", async () => ({
  ...(await vi.importActual("../js/earlyInput.ts")),
  FILE_SYSTEM_HANDLE_SUPPORTED: true,
}));
vi.mock("../js/classes/ModalController.ts", () => ({
  default: { setupModal: vi.fn(), show: vi.fn(), hide: vi.fn() },
}));

import { showToast, showActionToast } from "../js/utils.ts";
import { CONFIG } from "../js/config.ts";
import ApplicationState from "../js/classes/ApplicationState.ts";
import AskToLoadImages from "../js/classes/AskToLoadImages.ts";
import AskToSendDiagrams from "../js/classes/AskToSendDiagrams.ts";
import BlockCaretMap from "../js/classes/BlockCaretMap.ts";
import BlockClipboard from "../js/classes/BlockClipboard.ts";
import BlockEditController from "../js/classes/BlockEditController.ts";
import BlockGapInsert from "../js/classes/BlockGapInsert.ts";
import BlockRangeSelection from "../js/classes/BlockRangeSelection.ts";
import BlockTextarea from "../js/classes/BlockTextarea.ts";
import BlockTextareaHeight from "../js/classes/BlockTextareaHeight.ts";
import BlockTextareaSpellMarks from "../js/classes/BlockTextareaSpellMarks.ts";
import ChangeTheme from "../js/classes/ChangeTheme.ts";
import CheckFileChange from "../js/classes/CheckFileChange.ts";
import CheckUnsavedText from "../js/classes/CheckUnsavedText.ts";
import ConfirmOverwrite from "../js/classes/ConfirmOverwrite.ts";
import ClipboardLink from "../js/classes/ClipboardLink.ts";
import CodeDocument from "../js/classes/CodeDocument.ts";
import CodeEditHistory from "../js/classes/CodeEditHistory.ts";
import CodeEditor from "../js/classes/CodeEditor.ts";
import CurrentCodeDocument from "../js/classes/CurrentCodeDocument.ts";
import SwitchDocument from "../js/classes/SwitchDocument.ts";
import TellFileChangedOnDisk from "../js/classes/TellFileChangedOnDisk.ts";
import TellFullPathLinks from "../js/classes/TellFullPathLinks.ts";
import DocumentFind from "../js/classes/DocumentFind.ts";
import FoldOrUnfoldJson from "../js/classes/FoldOrUnfoldJson.ts";
import HoldMarkdownDocument from "../js/classes/HoldMarkdownDocument.ts";
import DocumentOpening from "../js/classes/DocumentOpening.ts";
import DocumentSaving from "../js/classes/DocumentSaving.ts";
import DocumentSession from "../js/classes/DocumentSession.ts";
import DomImagePlaceholder from "../js/classes/DomImagePlaceholder.ts";
import DrawDiagrams from "../js/classes/DrawDiagrams.ts";
import EditCodeText from "../js/classes/EditCodeText.ts";
import EditMarkdownBody from "../js/classes/EditMarkdownBody.ts";
import EditPalette from "../js/classes/EditPalette.ts";
import EventDispatcher from "../js/classes/EventDispatcher.ts";
import EventTurn from "../js/classes/EventTurn.ts";
import InlineRuns from "../js/classes/InlineRuns.ts";
import InvisibleCharOverlay from "../js/classes/InvisibleCharOverlay.ts";
import KeyboardShortcuts from "../js/classes/KeyboardShortcuts.ts";
import MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";
import KeepReadingPlace from "../js/classes/KeepReadingPlace.ts";
import MarkdownBody from "../js/classes/MarkdownBody.ts";
import MarkdownRenderer from "../js/classes/MarkdownRenderer.ts";
import MarkdownTable from "../js/classes/MarkdownTable.ts";
import MarkdownTextOps from "../js/classes/MarkdownTextOps.ts";
import PaletteButtonRefresh from "../js/classes/PaletteButtonRefresh.ts";
import OpenedBlock from "../js/classes/OpenedBlock.ts";
import FollowLauncherLink from "../js/classes/FollowLauncherLink.ts";
import OpenLinkedDocument from "../js/classes/OpenLinkedDocument.ts";
import PaletteCommands from "../js/classes/PaletteCommands.ts";
import RedrawWithLibraries from "../js/classes/RedrawWithLibraries.ts";
import RenderDocument from "../js/classes/RenderDocument.ts";
import RenderQueue from "../js/classes/RenderQueue.ts";
import RunOneSave from "../js/classes/RunOneSave.ts";
import SaveCodeDocument from "../js/classes/SaveCodeDocument.ts";
import SaveMarkdownDocument from "../js/classes/SaveMarkdownDocument.ts";
import WriteDocumentFile from "../js/classes/WriteDocumentFile.ts";
import ScrollMemento from "../js/classes/ScrollMemento.ts";
import ReadCodeFile from "../js/classes/ReadCodeFile.ts";
import ShowCodeText from "../js/classes/ShowCodeText.ts";
import SpellPanel from "../js/classes/SpellPanel.ts";
import SwitchCodeEditMode from "../js/classes/SwitchCodeEditMode.ts";
import SwitchViewKind from "../js/classes/SwitchViewKind.ts";
import TableCellEditor from "../js/classes/TableCellEditor.ts";
import TellColoringDisabled from "../js/classes/TellColoringDisabled.ts";
import TopEditor from "../js/classes/TopEditor.ts";
import UIController from "../js/classes/UIController.ts";
import UnsavedMark from "../js/classes/UnsavedMark.ts";
import ViewModeChrome from "../js/classes/ViewModeChrome.ts";
import { SpellDictionary } from "../js/spellCheck.ts";
import { setupApp, dropEvent, BASE_TITLE } from "./helpers/appStack.ts";
import { tap, pointer, keydown } from "./helpers/editDom.ts";
import { fakeFileAccess, fakeFileHandle } from "./helpers/fakeFs.ts";
import type CodeFileDialog from "../js/classes/CodeFileDialog.ts";
import type { MarkdownBlock } from "../js/classes/MarkdownBlockModel.ts";
import type { TestApp } from "./helpers/appStack.ts";
import type { FakeFileAccess, FakeFileHandle } from "./helpers/fakeFs.ts";

// Spec: INV-134, INV-121, INV-21, INV-22, INV-45, INV-47, INV-48, INV-50, 11-c, 11-l.
// Why: A mistake in the program can throw in the middle of an operation, and then the text of the user must stay, and the page must say what is true.

// Section: the steps

/** Summary: The map shall hold each class whose methods are the steps of an operation. */
const STEP_CLASSES: Readonly<Record<string, unknown>> = {
  ApplicationState, AskToLoadImages, AskToSendDiagrams, BlockCaretMap, BlockClipboard, BlockEditController, BlockGapInsert, BlockRangeSelection, BlockTextarea, BlockTextareaHeight, BlockTextareaSpellMarks, ChangeTheme, CheckFileChange, CheckUnsavedText, ClipboardLink, CodeDocument, ConfirmOverwrite,
  CodeEditHistory, CodeEditor, CurrentCodeDocument, SwitchDocument, TellFileChangedOnDisk, TellFullPathLinks, DocumentFind, HoldMarkdownDocument, DocumentOpening, DocumentSaving, DocumentSession, DomImagePlaceholder, DrawDiagrams, EditCodeText, EditMarkdownBody, EditPalette, EventDispatcher,
  EventTurn, FoldOrUnfoldJson, FollowLauncherLink, InlineRuns, InvisibleCharOverlay, KeepReadingPlace, KeyboardShortcuts, MarkdownBlockModel, MarkdownBody, MarkdownRenderer, MarkdownTable, MarkdownTextOps, OpenedBlock, OpenLinkedDocument, PaletteButtonRefresh, PaletteCommands, RedrawWithLibraries,
  ReadCodeFile, RenderDocument, RenderQueue, RunOneSave, SaveCodeDocument, SaveMarkdownDocument, ScrollMemento, ShowCodeText, SpellPanel, SwitchCodeEditMode, SwitchViewKind, TableCellEditor, TellColoringDisabled, TopEditor, UIController, UnsavedMark, ViewModeChrome,
  WriteDocumentFile,
};
// Why: EventTurn.run and what empties the queue are the frame of every step, so a throw there is no step of an operation.
const NO_STEPS = new Set(["constructor", "length", "name", "prototype", "EventTurn.run", "EventTurn.entry", "EventTurn._perform", "EventTurn._performWithAdded", "EventTurn._performFailed", "EventTurn._attempt"]);
type AnyFunction = (this: unknown, ...args: unknown[]) => unknown;
const undoWraps: (() => void)[] = [];

function wrap(owner: object, key: string, step: string) {
  const descriptor = Object.getOwnPropertyDescriptor(owner, key);
  if (!descriptor || typeof descriptor.value !== "function") return;
  const original = descriptor.value as AnyFunction;
  Object.defineProperty(owner, key, {
    ...descriptor,
    value: function (this: unknown, ...args: unknown[]) {
      probe.hit(step);
      return original.apply(this, args);
    },
  });
  undoWraps.push(() => Object.defineProperty(owner, key, descriptor));
}

// Why: The test puts the focus too, and the probe must not count that. A throw of setTimeout is no step, because jsdom calls it itself for a new selection.
const realFocus = HTMLElement.prototype.focus;

const strays: string[] = [];
const noteStray = (error: unknown) => void strays.push(String((error as Error | undefined)?.message ?? error));
const PROCESS_EVENTS = ["unhandledRejection", "uncaughtException"] as const;
const processListeners: [name: (typeof PROCESS_EVENTS)[number], listeners: AnyFunction[]][] = [];
const noteWindowError = (e: ErrorEvent) => {
  e.preventDefault();
  noteStray(e.error ?? e.message);
};

beforeAll(() => {
  for (const [name, type] of Object.entries(STEP_CLASSES)) {
    for (const owner of [type as object, (type as { prototype: object }).prototype]) {
      for (const key of Object.getOwnPropertyNames(owner)) {
        const step = `${name}.${key}`;
        if (!NO_STEPS.has(key) && !NO_STEPS.has(step)) wrap(owner, key, step);
      }
    }
  }
  wrap(HTMLElement.prototype, "focus", "browser.focus");
  wrap(HTMLElement.prototype, "blur", "browser.blur");
  wrap(HTMLTextAreaElement.prototype, "setSelectionRange", "browser.setSelectionRange");
  wrap(HTMLTextAreaElement.prototype, "setRangeText", "browser.setRangeText");
  wrap(Element.prototype, "replaceChildren", "browser.replaceChildren");
  // Why: A frame of 16 ms in each case would make the survey twice as long.
  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (callback) => {
    probe.hit("browser.requestAnimationFrame");
    return setTimeout(() => callback(performance.now()), 0) as unknown as number;
  };
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  // Why: jsdom has no layout, so a range has no place.
  Range.prototype.getBoundingClientRect = () => new DOMRect();
  undoWraps.push(() => Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame }));
  // Why: A throw in a promise or a timer of the app is what is measured here, so it must not end the test run.
  for (const name of PROCESS_EVENTS) {
    processListeners.push([name, process.listeners(name as "uncaughtException") as AnyFunction[]]);
    process.removeAllListeners(name);
    process.on(name, noteStray);
  }
  window.addEventListener("error", noteWindowError);
});

afterAll(() => {
  for (const undo of undoWraps.reverse()) undo();
  for (const [name, listeners] of processListeners) {
    process.removeAllListeners(name);
    for (const listener of listeners) process.on(name, listener);
  }
  window.removeEventListener("error", noteWindowError);
});

// Section: the app

const M = CONFIG.messages.edit;
const TYPED = "Typedword";
const GO_ON = "Goonword";
const FROM_DISK = "Fromdisk";
const URL = "https://example.com/";
const DOC = "# Title\n\nHello world.\n\nSecond para with [site](https://example.org/).\n\n| Aa | Bb |\n|---|---|\n| xx | yy |\n| pp | [qq](https://example.org/) |\n\nLast para.\n";
const OTHER = "# Otherdoc\n\nAlien text.\n";
const CODE = 'const alpha = "beta";\nconst gamma = "beta";\n';
const OTHER_CODE = "const alien = 1;\n";
// Summary: The map shall give for each file a word that only its own text has.
const OWN_WORDS: Readonly<Record<string, string>> = { "doc.md": "Title", "other.md": "Otherdoc", "a.js": "alpha", "b.js": "alien" };

let app: TestApp;
let access: FakeFileAccess;
let files: FakeFileHandle[];
let links: OpenLinkedDocument<{ name: string }, { name: string }>;
const linkedFolder = { name: "docs" };
const higherFolder = { name: "work" };

const immediate = () => new Promise<void>((resolve) => void setImmediate(resolve));
const frame = () => new Promise<void>((resolve) => void setTimeout(resolve, 2));

/** Summary: The function shall wait until the render queue and the promises are done. */
async function rest() {
  for (let i = 0; i < 3; i++) {
    await immediate();
    await app.drawing.queue.rendered();
  }
}

async function until(isTrue: () => boolean) {
  for (let i = 0; i < 400 && !isTrue(); i++) await immediate();
}

function fakeClipboard(plain: string) {
  return { read: vi.fn(async () => [{ types: ["text/plain"], getType: async () => ({ text: async () => plain }) }]), readText: vi.fn(async () => plain) } as unknown as Partial<Clipboard>;
}

const dialog = { askOpen: vi.fn(async () => null), askSaveEncoding: vi.fn(async () => null) } as unknown as Partial<CodeFileDialog>;

/** Summary: The function shall give the document "recieve" as the only unknown word of the test. */
function fakeSpelling() {
  const words = "title hello world second para with site last typedword receive relieve goonword aa bb xx yy pp qq".split(" ");
  const dictionary = new SpellDictionary(words.map((word) => [word, 0]));
  const lexer = new Marked();
  return { ignored: new Set<string>(), ignore: () => {}, lex: (text: string) => lexer.lexer(text), peek: () => dictionary, load: async () => dictionary } as unknown as NonNullable<Parameters<typeof setupApp>[0]>["spelling"];
}

async function start(isSpelled = false) {
  access = fakeFileAccess();
  files = [];
  app = await setupApp({ fileAccess: access, clipboard: fakeClipboard(URL), withIndex: true, withSearch: true, codeDialog: dialog, codeEditor: true, openLink: (href) => links.openLink(href), ...(isSpelled ? { spelling: fakeSpelling() } : {}) });
  links = new OpenLinkedDocument(app.documents, {
    pickFolder: async (start) => {
      probe.hit("LinkedFolder.pickFolder");
      return start === linkedFolder ? higherFolder : linkedFolder;
    },
    resolveInside: async (_folder, child) => {
      probe.hit("LinkedFolder.resolveInside");
      return child === linkedFolder ? ["docs"] : ["doc.md"];
    },
    matchesLaunch: async () => true,
    readTarget: async () => ({ name: "other.md" }),
    copyFolder: async () => true,
  }, {
    hasOriginal: true,
    openLinkedTab: () => ({ handOver: async () => true, cancel: () => {} }),
  }, {
    askHigher: () => {
      probe.hit("LinkedQuestions.askHigher");
      return true;
    },
    tell: () => {},
  });
  // Why: The app of the tests has a fake code view, so no class in STEP_CLASSES has these steps, which the page calls without a part between.
  for (const name of ["showText", "takeSavedFile", "currentMeta"] as const) {
    const run = app.sourceFileRenderer[name].getMockImplementation();
    app.sourceFileRenderer[name].mockImplementation((...args) => {
      probe.hit(`SourceFileRenderer.${name}`);
      return run?.(...args);
    });
  }
}

function drop(name: string, text: string) {
  const handle = fakeFileHandle({ name, content: [text], calls: access.calls });
  files.push(handle);
  document.dispatchEvent(dropEvent(new File([text], name, { lastModified: 1000 }), handle));
}

async function open(name: string, text: string) {
  drop(name, text);
  await until(() => app.documents.hasSession() || app.codeEdit.currentCodeDocument.document !== null);
  await until(() => document.body.classList.contains("view-markdown") || document.body.classList.contains("view-code"));
  await rest();
}

async function openMarkdown({ isEditing = true, md = DOC, isSpelled = false } = {}) {
  await start(isSpelled);
  await open("doc.md", md);
  if (!isEditing) return;
  keydown(document.body, "e");
  await rest();
}

async function openCode() {
  await start();
  await open("a.js", CODE);
  keydown(document.body, "e");
  await rest();
}

// Section: what the user does

const isBlock = (head: string) => (block: MarkdownBlock) => block.raw.startsWith(head);
const fireInput = (el: EventTarget) => el.dispatchEvent(new Event("input", { bubbles: true }));
const button = (id: string) => app.paletteRoot().querySelector(`#${id}`) as HTMLElement;
const command = (name: string, arg?: string) => void app.ui.paletteCommands.runCommand(name, arg);
const table = () => app.block((block) => block.type === "table").el.querySelector("table") as HTMLTableElement;
const cellAt = (row: number, col: number) => table().rows[row].cells[col];
const openedCell = () => app.preview.querySelector(".grsmd-cell-editing") as HTMLElement;
const codeInput = () => app.preview.querySelector("textarea.code-edit-input") as HTMLTextAreaElement;
const press = (el: Element) => tap(el);

async function openBlock(head: string) {
  tap(app.block(isBlock(head)).el.firstElementChild as HTMLElement);
  await rest();
  return app.blockEditor();
}

async function typeInBlock(head = "Hello", text = `${TYPED} here`) {
  const input = await openBlock(head);
  input.value = `${input.value} ${text}.`;
  input.setSelectionRange(input.value.length, input.value.length);
  fireInput(input);
  await frame();
}

const selectInBlock = (text: string) => {
  const input = app.blockEditor();
  const at = input.value.indexOf(text);
  input.setSelectionRange(at, at + text.length);
};

async function typeInCell(row = 1, col = 0) {
  tap(cellAt(row, col));
  await rest();
  openedCell().textContent = TYPED;
  fireInput(openedCell());
  await frame();
}

function selectIn(node: Node, from: number, to: number) {
  const range = document.createRange();
  range.setStart(node, from);
  range.setEnd(node, to);
  const selection = window.getSelection() as Selection;
  selection.removeAllRanges();
  selection.addRange(range);
}

async function openSource(isTyped = true) {
  tap(app.block((block) => block.type === "table").el.querySelector(".grsmd-table-tab") as HTMLElement);
  await rest();
  if (!isTyped) return;
  const input = app.blockEditor();
  input.value = input.value.replace("xx", TYPED);
  const at = input.value.indexOf(TYPED);
  input.setSelectionRange(at, at);
  fireInput(input);
  await frame();
}

function selectBlocks(from: string, to: string) {
  const first = (app.block(isBlock(from)).el.querySelector("h1, p") as Element).firstChild as Text;
  const last = (app.block(isBlock(to)).el.querySelector("h1, p") as Element).firstChild as Text;
  const range = document.createRange();
  range.setStart(first, 0);
  range.setEnd(last, 2);
  const selection = window.getSelection() as Selection;
  selection.removeAllRanges();
  selection.addRange(range);
}

/** Summary: The function shall commit two changes, so that there is one to undo and one to keep. */
async function changeTwice() {
  await typeInBlock("Hello");
  keydown(app.blockEditor(), "Escape");
  await rest();
  await typeInBlock("Last", "Latertext");
  keydown(app.blockEditor(), "Escape");
  await rest();
}

async function searchFor(query: string, replacement: string, isRegex = false) {
  app.search.open();
  if (isRegex) app.searchEl.regex.click();
  app.searchEl.input.value = query;
  fireInput(app.searchEl.input);
  keydown(app.searchEl.input, "Enter");
  await rest();
  await frame();
  app.searchEl.replaceInput.value = replacement;
}

const gapAfter = (head: string) => {
  const blocks = app.drawing.body.getModel()?.getBlocks() ?? [];
  const at = blocks.findIndex(isBlock(head));
  app.ui.blockEdit.dispatch("gapInsertRequested", { kind: "gap", afterBlockId: blocks[at].id, beforeBlockId: blocks[at + 1]?.id ?? null } as Parameters<BlockEditController["dispatch"]>[1]);
};

let isKeyStopped = false; // Summary: The variable shall be true when the app let no text of the case into #editor.
/** Summary: The function shall type into #editor as a browser does: the text goes in only when the app did not stop it. */
function typeInTop(text = `\n${TYPED} on top.\n`) {
  const { editor } = app.elements;
  realFocus.call(editor);
  const event = new InputEvent("beforeinput", { inputType: "insertText", data: text, bubbles: true, cancelable: true });
  editor.dispatchEvent(event);
  isKeyStopped = event.defaultPrevented;
  if (isKeyStopped) return;
  editor.value += text;
  fireInput(editor);
}

function paste(target: EventTarget, text: string) {
  const e = new Event("paste", { bubbles: true, cancelable: true }) as Event & { clipboardData: object };
  e.clipboardData = { getData: (type: string) => (type === "text/plain" ? text : ""), types: ["text/plain"] };
  target.dispatchEvent(e);
}

// Section: the operations

/** Summary: The type shall hold an operation: what is there before it, what the user does, the words that must stay, what it puts into the text, and whether the user agreed to leave the document. */
type Operation = { name: string; before: () => Promise<unknown>; act: () => unknown; keeps?: string[]; gives?: string; leaves?: boolean };

const typed = { keeps: [TYPED] };
const inTypedCell = async () => {
  await openMarkdown();
  await typeInCell();
};
const inTypedBlock = async () => {
  await openMarkdown();
  await typeInBlock();
};
const inTypedCode = async () => {
  await openCode();
  codeInput().value += "// typed\n";
  fireInput(codeInput());
  await frame();
};
const inTypedSource = async () => {
  await openMarkdown();
  await openSource();
};
const withRange = async () => {
  await openMarkdown();
  selectBlocks("Hello", "Second");
};
const key = (name: string, init: KeyboardEventInit = {}) => () => keydown(openedCell() ?? app.blockEditor() ?? document.body, name, init);
const ctrl = (letter: string) => ({ ctrlKey: true, code: `Key${letter.toUpperCase()}` });
const selectTypedInCell = async () => {
  await inTypedCell();
  selectIn(openedCell().firstChild as Node, 0, 5);
};
const selectTypedInBlock = async () => {
  await inTypedBlock();
  selectInBlock("here");
};

const OPERATIONS: Operation[] = [
  {
    name: "document: open a link outside the chosen folder",
    before: async () => { await openMarkdown({ md: `${DOC}\n[Linked](../other.md)\n` }); await typeInBlock(); },
    act: () => (app.preview.querySelector('a[href="../other.md"]') as HTMLElement).click(),
    ...typed,
  },
  {
    name: "document: receive a linked folder",
    before: inTypedBlock,
    act: () => links.remember(linkedFolder, ["doc.md"], files[0]),
    ...typed,
  },
  { name: "cell: type", before: async () => { await openMarkdown(); tap(cellAt(1, 0)); await rest(); openedCell().textContent = TYPED; }, act: () => fireInput(openedCell()), ...typed },
  { name: "cell: Tab", before: inTypedCell, act: key("Tab"), ...typed },
  { name: "cell: Shift+Tab", before: inTypedCell, act: key("Tab", { shiftKey: true }), ...typed },
  { name: "cell: Enter", before: inTypedCell, act: key("Enter"), ...typed },
  { name: "cell: Esc", before: inTypedCell, act: key("Escape"), ...typed },
  { name: "cell: press outside", before: inTypedCell, act: () => pointer(document.body, "pointerdown"), ...typed },
  { name: "cell: press another cell", before: inTypedCell, act: () => tap(cellAt(2, 0)), ...typed },
  { name: "cell: press a block", before: inTypedCell, act: () => tap(app.block(isBlock("Last")).el.firstElementChild as HTMLElement), ...typed },
  { name: "cell: press the table tab", before: inTypedCell, act: () => tap(app.preview.querySelector(".grsmd-table-tab") as HTMLElement), ...typed },
  { name: "cell: add a row", before: inTypedCell, act: () => command("insertRow"), ...typed },
  { name: "cell: add a column", before: inTypedCell, act: () => command("insertColumn"), ...typed },
  { name: "cell: delete the row", before: inTypedCell, act: () => command("rowDelete"), ...typed },
  { name: "cell: delete the column", before: inTypedCell, act: () => command("columnDelete"), ...typed },
  { name: "cell: align the column", before: inTypedCell, act: () => command("alignColumn", "center"), ...typed, gives: ":-" },
  { name: "cell: line break", before: inTypedCell, act: key("Enter", { shiftKey: true }), ...typed },
  { name: "cell: bold", before: selectTypedInCell, act: () => command("bold"), keeps: ["Typed", "word"], gives: "<strong>" },
  { name: "cell: color", before: selectTypedInCell, act: () => command("textColor", "red"), keeps: ["Typed", "word"], gives: "color" },
  { name: "cell: link from the clipboard", before: selectTypedInCell, act: () => command("linkPaste"), keeps: ["Typed", "word"], gives: "href=\"https://example.com/\"" },
  { name: "cell: paste a URL on a selection", before: selectTypedInCell, act: () => paste(openedCell(), URL), keeps: ["Typed", "word"], gives: "href=\"https://example.com/\"" },
  {
    name: "cell: remove a link",
    before: async () => { await openMarkdown(); tap(cellAt(2, 1)); await rest(); selectIn((openedCell().querySelector("a") as Element).firstChild as Node, 0, 2); },
    act: () => command("linkRemove"),
  },
  { name: "table source: type", before: async () => { await openMarkdown(); await openSource(false); const input = app.blockEditor(); input.value = input.value.replace("xx", TYPED); }, act: () => fireInput(app.blockEditor()), ...typed },
  { name: "table source: add a row", before: inTypedSource, act: () => command("insertRow"), ...typed },
  { name: "table source: add a column", before: inTypedSource, act: () => command("insertColumn"), ...typed },
  { name: "table source: Esc", before: inTypedSource, act: key("Escape"), ...typed },
  { name: "block: press a table cell", before: inTypedBlock, act: () => tap(cellAt(1, 0)), ...typed },
  { name: "block: type", before: async () => { await openMarkdown(); const input = await openBlock("Hello"); input.value += ` ${TYPED}.`; }, act: () => fireInput(app.blockEditor()), ...typed },
  { name: "block: bold", before: selectTypedInBlock, act: () => command("bold"), ...typed, gives: "**here**" },
  { name: "block: Ctrl+I", before: selectTypedInBlock, act: () => keydown(app.blockEditor(), "i", ctrl("i")), ...typed, gives: "*here*" },
  { name: "block: color", before: selectTypedInBlock, act: () => command("textColor", "red"), ...typed, gives: "<span" },
  { name: "block: link from the clipboard", before: selectTypedInBlock, act: () => command("linkPaste"), ...typed, gives: "[here](https://example.com/)" },
  { name: "block: paste a URL on a selection", before: selectTypedInBlock, act: () => paste(app.blockEditor(), URL), ...typed, gives: "[here](https://example.com/)" },
  { name: "block: remove a link", before: async () => { await openMarkdown(); await typeInBlock("Second"); selectInBlock("site"); }, act: () => command("linkRemove"), ...typed, gives: "with site" },
  { name: "block: inline math", before: inTypedBlock, act: () => command("insertInlineMath"), ...typed, gives: "$" },
  { name: "block: hard break", before: inTypedBlock, act: key("Enter"), ...typed },
  { name: "gap: open", before: () => openMarkdown(), act: () => gapAfter("Hello") },
  { name: "gap: open from a typed block", before: inTypedBlock, act: () => gapAfter("Second"), ...typed },
  {
    name: "gap: put in what was typed",
    before: async () => { await openMarkdown(); gapAfter("Hello"); await rest(); app.blockEditor().value = `${TYPED} block.`; fireInput(app.blockEditor()); await frame(); },
    act: key("Escape"),
    ...typed,
  },
  { name: "insert: a table", before: () => openMarkdown(), act: () => command("insertTable"), gives: "Col" },
  { name: "insert: a table from a typed block", before: inTypedBlock, act: () => command("insertTable"), ...typed, gives: "Col" },
  { name: "insert: a diagram from a typed block", before: inTypedBlock, act: () => command("insertMermaid", "flowchart"), ...typed, gives: "mermaid" },
  { name: "insert: math from a typed block", before: inTypedBlock, act: () => command("insertMathBox"), ...typed, gives: "$" },
  { name: "range: delete", before: withRange, act: () => keydown(document.body, "Delete") },
  { name: "range: cut", before: withRange, act: () => keydown(document.body, "x", ctrl("x")) },
  { name: "range: copy", before: withRange, act: () => keydown(document.body, "c", ctrl("c")) },
  { name: "undo", before: async () => { await openMarkdown(); await changeTwice(); }, act: () => keydown(document.body, "z", ctrl("z")), keeps: [TYPED, "Latertext"] },
  { name: "undo: from a typed block", before: async () => { await openMarkdown(); await changeTwice(); await typeInBlock("# Title", "Newest"); }, act: () => command("undo"), keeps: [TYPED, "Latertext", "Newest"] },
  { name: "undo: from a typed cell", before: async () => { await openMarkdown(); await changeTwice(); await typeInCell(2, 0); openedCell().textContent = "Newest"; fireInput(openedCell()); }, act: () => command("undo"), keeps: [TYPED, "Latertext", "Newest"] },
  {
    name: "redo",
    before: async () => { await openMarkdown(); await changeTwice(); keydown(document.body, "z", ctrl("z")); await rest(); },
    act: () => keydown(document.body, "z", { ...ctrl("z"), shiftKey: true }),
    keeps: [TYPED, "Latertext"],
  },
  { name: "replace: one", before: async () => { await openMarkdown(); await searchFor("para", "parry"); app.searchEl.replaceOne.click(); await rest(); }, act: () => app.searchEl.replaceOne.click(), gives: "parry" },
  { name: "replace: all", before: async () => { await openMarkdown(); await searchFor("para", "parry"); }, act: () => app.searchEl.replaceAll.click(), gives: "parry" },
  { name: "replace: all from a typed block", before: async () => { await openMarkdown(); await searchFor("para", "parry"); await typeInBlock(); }, act: () => app.searchEl.replaceAll.click(), ...typed, gives: "parry" },
  { name: "replace: all by a regular expression", before: async () => { await openMarkdown(); await searchFor("pa.a", "parry", true); await typeInBlock(); }, act: () => app.searchEl.replaceAll.click(), ...typed, gives: "parry" },
  { name: "replace: one in code", before: async () => { await openCode(); await searchFor("beta", "delta"); app.searchEl.replaceOne.click(); await rest(); }, act: () => app.searchEl.replaceOne.click(), gives: "delta" },
  { name: "replace: all in code", before: async () => { await openCode(); await searchFor("beta", "delta"); }, act: () => app.searchEl.replaceAll.click(), gives: "delta" },
  {
    name: "replace: a misspelled word",
    before: async () => {
      await openMarkdown({ md: DOC.replace("Last", "Last recieve"), isSpelled: true });
      app.ui.spellPanel?.open();
      await rest();
      await frame();
      (app.spellEl.list.querySelector(".spell-word") as HTMLElement).click();
      await typeInBlock();
    },
    act: () => (app.spellEl.list.querySelector(".spell-suggestion") as HTMLElement).click(),
    ...typed,
  },
  { name: "top box: type", before: () => openMarkdown(), act: () => typeInTop(), ...typed, leaves: true },
  { name: "top box: type with a typed block open", before: async () => { await openMarkdown(); await typeInBlock("Last", "Blockword"); }, act: () => typeInTop(), keeps: [TYPED, "Blockword"], leaves: true },
  { name: "top box: [Light]", before: async () => { await openMarkdown(); typeInTop(); }, act: () => app.elements.renderLightBtn.click(), ...typed, leaves: true },
  { name: "top box: press a block", before: async () => { await openMarkdown(); typeInTop(); }, act: () => tap(app.block(isBlock("Last")).el.firstElementChild as HTMLElement), ...typed, leaves: true },
  { name: "top box: Save", before: async () => { await openMarkdown(); typeInTop(); }, act: () => void app.ui.requestSave(), ...typed, leaves: true },
  { name: "document: paste", before: () => start(), act: () => paste(document.body, `# Pasted\n\n${TYPED} doc.\n`), leaves: true },
  { name: "document: start an empty one", before: () => start(), act: () => keydown(document.body, "e"), leaves: true },
  { name: "document: drop over a typed block", before: inTypedBlock, act: () => drop("other.md", OTHER), leaves: true },
  { name: "document: drop code over a typed block", before: inTypedBlock, act: () => drop("a.js", CODE), leaves: true },
  { name: "document: drop over edited code", before: inTypedCode, act: () => drop("other.md", OTHER), leaves: true },
  { name: "document: drop code over edited code", before: inTypedCode, act: () => drop("b.js", OTHER_CODE), leaves: true },
  {
    name: "document: Reload over a typed block",
    before: async () => { await inTypedBlock(); files[0].state.content = [`${DOC}\n${FROM_DISK}.\n`]; },
    act: () => app.elements.reloadBtn.click(),
    leaves: true,
  },
  { name: "document: Clear over a typed block", before: inTypedBlock, act: () => app.elements.clearBtn.click(), leaves: true },
  { name: "document: theme with a typed block", before: inTypedBlock, act: () => app.elements.renderDarkBtn.click(), ...typed, leaves: true },
  { name: "mode: start", before: () => openMarkdown({ isEditing: false }), act: () => app.elements.editBtn.click() },
  { name: "mode: double click", before: () => openMarkdown({ isEditing: false }), act: () => app.block(isBlock("Hello")).el.firstElementChild?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 })) },
  { name: "mode: end with a typed block", before: inTypedBlock, act: () => app.elements.editBtn.click(), ...typed },
  { name: "mode: end with a typed cell", before: inTypedCell, act: () => app.elements.editBtn.click(), ...typed },
  { name: "mode: end by Esc", before: async () => { await openMarkdown(); await changeTwice(); }, act: () => keydown(document.body, "Escape"), keeps: [TYPED, "Latertext"] },
  { name: "palette: make small with a typed block", before: inTypedBlock, act: () => app.ui.palette.dispatchDisplay("minimizeToggled"), ...typed },
  { name: "palette: press the Format button with a typed block", before: inTypedBlock, act: () => press(button("paletteFormat")), ...typed },
];

// Section: what is true after it

const reader = new Marked();
const wordsIn = (text: string) => (text.match(/[A-Za-z]{2,}/g) ?? []).join(" ");

/** Summary: The function shall return the words a reader sees of a Markdown text, without math and diagrams. */
function wordsOf(markdown: string): string {
  const plain = markdown.replace(/```mermaid[\s\S]*?```/g, "").replace(/\$\$[\s\S]*?\$\$/g, "").replace(/\$[^$\n]+\$/g, "");
  const box = document.createElement("div");
  box.innerHTML = reader.parse(plain, { async: false });
  return wordsIn(textWithGaps(box));
}

/** Why: textContent joins the words of two blocks, and a mark inside a word must not cut it. */
function textWithGaps(root: Element): string {
  for (const el of root.querySelectorAll("p, h1, td, th, li, pre, br, div")) el.append(" ");
  for (const el of root.querySelectorAll("br")) el.replaceWith(" ");
  return root.textContent ?? "";
}

const isInCode = () => app.drawing.viewKind.isCodeViewActive();

/** Summary: The function shall return the words on the screen, with the text of an open editor in its place; text typed in the top box stands for all of the document. */
function wordsOnScreen(): string {
  if (isInCode()) return wordsIn(codeInput()?.value ?? app.preview.textContent ?? "");
  if (app.ui.topEditor.isChangedSinceRender()) return wordsOf(app.elements.editor.value);
  const values = [...app.preview.querySelectorAll("textarea")].map((input) => input.value);
  const shown = app.preview.cloneNode(true) as Element;
  for (const [i, input] of [...shown.querySelectorAll("textarea")].entries()) {
    const box = document.createElement("div");
    box.textContent = wordsOf(values[i]);
    input.replaceWith(box);
  }
  for (const el of shown.querySelectorAll('button, .grsmd-table-tab, .katex, .katex-display, .mermaid, [aria-hidden="true"], .md-invisible-overlay')) el.remove();
  return wordsIn(textWithGaps(shown));
}

const textOf = (part: unknown) => (typeof part === "string" ? part : new TextDecoder().decode(part as Uint8Array));
const lastWrite = () => {
  const write = access.writes.at(-1);
  return write ? textOf(write.text) : null;
};
const fileOfDocument = () => (isInCode() ? app.codeEdit.currentCodeDocument.fileHandle : app.documents.location?.fileHandle) as FakeFileHandle | null | undefined;
const isMarked = () => document.title === CONFIG.edit.titleUnsavedPrefix + BASE_TITLE;

function isCloseStopped() {
  const e = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(e);
  return e.defaultPrevented;
}

type History = { _undoModels: MarkdownBlockModel[]; _redoModels: MarkdownBlockModel[] };
const history = () => {
  const { _undoModels, _redoModels } = app.drawing.body as unknown as History;
  return { undo: _undoModels.map((model) => model.toBody()), redo: _redoModels.map((model) => model.toBody()) };
};
const openText = () => app.blockEditor()?.value ?? openedCell()?.textContent ?? "";
const allBodies = () => new Set([app.drawing.body.getBody(), ...history().undo, ...history().redo]);

/** Summary: The function shall return where a word still is, or null when it is nowhere. */
function placeOf(word: string): string | null {
  const { undo, redo } = history();
  const isIn = (text: string) => text.replace(/[*]|<[^>]*>|\]\([^)]*\)|\[/g, "").includes(word);
  if (isIn(app.drawing.body.getBody()) || isIn(app.codeEdit.currentCodeDocument.currentText())) return "document";
  if (isIn(openText()) || isIn(codeInput()?.value ?? "")) return "editor";
  if (undo.some(isIn)) return "Undo";
  if (redo.some(isIn)) return "Redo";
  return isIn(app.elements.editor.value) ? "top box only" : null;
}

function modeFault(): string | null {
  const state = app.ui.blockEdit._currentBlockEditState;
  const isShown = app.ui.palette.isShown();
  const view = [...document.body.classList].find((name) => name.startsWith("view-"));
  const isView = app.drawing.viewKind.isInitialState() ? "view-unrendered" : isInCode() ? "view-code" : "view-markdown";
  if (view !== isView && !(view === undefined && isView === "view-unrendered")) return `the page has ${view} for ${isView}`;
  if (isInCode()) return isShown === app.codeEdit.editCodeText.isEditing() ? null : `the palette is ${isShown ? "" : "not "}shown and code edit mode is ${app.codeEdit.editCodeText.isEditing()}`;
  if (state.startsWith("browsing") === isShown) return `the palette is ${isShown ? "" : "not "}shown in ${state}`;
  if (state === "editingBlock" && !app.blockEditor()) return "editingBlock without an editor";
  if (app.blockEditor() && state !== "editingBlock") return `an editor on the page in ${state}`;
  if (openedCell() && state !== "editingCell") return `a cell open in ${state}`;
  return state === "editingCell" && !openedCell() ? "editingCell without a cell" : null;
}

/** Summary: The function shall open the last block, first as it is, then after [Edit] twice, then after [Light], and return what it took, or null for nothing. */
async function openByAnyWay(): Promise<string | null> {
  const { editBtn, renderLightBtn } = app.elements;
  const ways: [name: string | null, go: () => void][] = [
    [null, () => {}],
    ["no editor opens until [Edit] twice", () => editBtn.click()],
    ["no editor opens until [Light]", () => renderLightBtn.click()],
  ];
  for (const [name, go] of ways) {
    go();
    await rest();
    if (!app.ui.palette.isShown()) editBtn.click();
    await rest();
    const target = [...app.preview.querySelectorAll("p")].at(-1) ?? app.preview.querySelector(".md-block");
    if (target) tap(target);
    await rest();
    if (app.blockEditor()) return name;
  }
  return "no editor opens";
}

/** Summary: The function shall type into the document as a user goes on after the failure, save, and return what does not work, or null. */
async function goOn(): Promise<string | null> {
  (document.activeElement as HTMLElement | null)?.blur();
  window.getSelection()?.removeAllRanges();
  access.writes.length = 0;
  const { editor, editBtn, renderLightBtn } = app.elements;
  const isStart = app.drawing.viewKind.isInitialState();
  let way: string | null = null;
  if (isStart) {
    editor.value += `\n\n${GO_ON}.\n`;
    fireInput(editor);
    renderLightBtn.click();
  } else if (isInCode()) {
    if (!app.codeEdit.editCodeText.isEditing()) editBtn.click();
    await rest();
    if (!codeInput()) return "the code editor does not open";
    codeInput().value += `// ${GO_ON}\n`;
    fireInput(codeInput());
  } else {
    way = await openByAnyWay();
    if (!app.blockEditor()) return way;
    app.blockEditor().value += ` ${GO_ON}`;
    fireInput(app.blockEditor());
  }
  await rest();
  if (!isStart && !(isMarked() && isCloseStopped())) return "new text gets no unsaved mark or no warning";
  await app.ui.requestSave();
  await rest();
  return lastWrite()?.includes(GO_ON) ? way : "the next save does not write new text";
}

// Section: one case

// Why: A case without a throw shows that the operation works and that the page is true before the others are judged.
const NO_STEP = "none";

/**
 * Summary: The type shall hold what one case showed, where each fault starts with its kind.
 * Why: KNOWN_FAULTS lists the kinds, so they are words. Text: LOST (a word is nowhere, not even in Undo), TOPONLY (only the top box has it, and the next commit writes over it), REDOONLY, HISTORY (a version left Undo and Redo).
 * Why: False words are worse than none: FALSESAVED (Save says it saved and leaves out what the screen shows), WRONGFILE (a file gets the text of another document), OVERDISK (the old text goes over the text that Reload read), SAVESOTHER and SCREENOLD (the screen shows another text than Save writes), TOPOLD and TOPOVER (the top box is behind the document, and typing there takes the change back), NOMARK, NOWARN, FALSEMARK and MARKSTAYS (the unsaved mark and the warning before the page closes).
 * Why: The user must be able to go on: MODE (the state, the palette and the page do not agree), STUCK (no block opens, or new text gets no mark), NOSAVE (Save does nothing and says nothing).
 */
type Row = { operation: string; step: string; call: number; thrown: number; faults: string[]; told: string[]; places: Record<string, string | null>; errors: string[] };

const toldNow = () => [...vi.mocked(showToast).mock.calls, ...vi.mocked(showActionToast).mock.calls, ...vi.mocked(window.alert).mock.calls].map(([message]) => String(message));
function forgetTold() {
  vi.mocked(showToast).mockClear();
  vi.mocked(showActionToast).mockClear();
  vi.mocked(window.alert).mockClear();
}

/** Summary: The function shall do the operation with a throw at the step from its call number on, and return what is false or lost after it. */
async function measure(operation: Operation, step: string, call: number): Promise<Row> {
  isKeyStopped = false;
  await operation.before();
  const bodiesBefore = operation.leaves || isInCode() ? new Set<string>() : allBodies();
  forgetTold();
  access.writes.length = 0;
  strays.length = 0;
  Object.assign(probe.state, { isArmed: true, target: step, fromCall: call, thrown: 0 });
  probe.state.counts.clear();
  try {
    await operation.act();
  } catch (error) {
    noteStray(error);
  }
  await rest();
  await frame();
  await rest();
  probe.state.isArmed = false;
  const row: Row = { operation: operation.name, step, call, thrown: probe.state.thrown, faults: [], told: toldNow(), places: {}, errors: [...new Set(strays)] };
  const texts = [app.drawing.body.getBody(), app.codeEdit.currentCodeDocument.currentText(), openText(), openedCell()?.innerHTML ?? ""];
  if (step === NO_STEP) expect(texts.join("\n")).toContain(operation.gives ?? "");
  const add = (isFault: unknown, fault: string) => void (isFault && row.faults.push(fault));
  const isWaiting = app.ui.topEditor.isChangedSinceRender();
  // Why: A key that the app stopped is not in the page, so the user sees it and types it again.
  const wanted = (operation.keeps ?? []).filter((word) => word !== TYPED || !isKeyStopped);
  for (const word of wanted) {
    row.places[word] = placeOf(word);
    add(row.places[word] === null, `LOST ${word}`);
    add(row.places[word] === "top box only" && !isWaiting, `TOPONLY ${word}`);
    add(row.places[word] === "Redo" && !operation.name.startsWith("undo"), `REDOONLY ${word}`);
  }
  if (!isInCode()) {
    const now = allBodies();
    const gone = [...bodiesBefore].filter((body) => !now.has(body)).length;
    add(gone > 0 && !app.drawing.viewKind.isInitialState(), `HISTORY ${gone} versions gone`);
  }
  const mode = modeFault();
  add(mode, `MODE ${mode}`);
  const screen = wordsOnScreen();
    const isTopOld = !isInCode() && !isWaiting && app.elements.editor.value !== app.drawing.body.getBody();
  add(isTopOld, "TOPOLD the top box shows an older text");
  const file = fileOfDocument();
  const onDisk = file ? textOf(file.state.content[0]) : null;
  const marks = [isMarked(), isCloseStopped()];
  const isStart = app.drawing.viewKind.isInitialState();
  const { told } = row;
  const wasWritten = access.writes.length;
  strays.length = 0;
  forgetTold();
  if (!isStart) {
    vi.mocked(window.confirm).mockClear();
    await app.ui.requestSave();
    await rest();
    const text = access.writes.length > wasWritten ? lastWrite() : null;
    if (text === null) {
      add(true, `NOSAVE Save writes nothing and says ${JSON.stringify(toldNow())}`);
    } else {
      const saved = isInCode() ? wordsIn(text) : wordsOf(text);
      const unsaved = wanted.filter((word) => screen.includes(word) && !saved.includes(word) && !["Undo", "Redo"].includes(String(row.places[word])));
      add(unsaved.length > 0, `FALSESAVED Save says ${JSON.stringify(toldNow())} and leaves out ${unsaved.join(", ")}, which the screen shows`);
      add(saved !== screen && !told.includes(M.drawFailed), `SAVESOTHER Save writes other text than the screen had: ${JSON.stringify([difference(screen, saved), difference(saved, screen)])}, says ${JSON.stringify(toldNow())}`);
      add(onDisk !== null && text !== onDisk && !marks[0], "NOMARK no unsaved mark");
      add(onDisk !== null && text !== onDisk && !marks[1], "NOWARN no warning before the page closes");
      add(onDisk !== null && text === onDisk && marks[0], "FALSEMARK an unsaved mark on a text as in the file");
      const shown = wordsOnScreen();
      add(shown !== saved && !told.includes(M.drawFailed), `SCREENOLD after Save the screen is not what was written: ${JSON.stringify([difference(shown, saved), difference(saved, shown)])}`);
      add(isMarked(), "MARKSTAYS an unsaved mark after Save");
      const questions = vi.mocked(window.confirm).mock.calls.length;
      const target = access.writes.at(-1)?.handle.name;
      add(!text.includes(OWN_WORDS[target ?? ""] ?? ""), `WRONGFILE ${target} gets the text of another document after ${questions} questions, with ${JSON.stringify(toldNow())}: ${JSON.stringify(text.slice(0, 40))}`);
      add(onDisk?.includes(FROM_DISK) && !text.includes(FROM_DISK) && questions === 0, `OVERDISK Save writes the old text over the text that Reload read, without a question: ${JSON.stringify(text.slice(0, 40))}`);
    }
  }
  if (isTopOld) {
    const body = app.drawing.body.getBody();
    const written = access.writes.length;
    typeInTop("\nMore.\n");
    await rest();
    await app.ui.requestSave();
    await rest();
    const oneLine = (text: string) => text.trim().split(/\s+/).join(" ");
    add(access.writes.length > written && difference(oneLine(body), oneLine(lastWrite() ?? "")), "TOPOVER typing in the top box then writes over the change");
  }
  const trouble = await goOn().catch((error: unknown) => `an error: ${String(error)}`);
  add(trouble, `STUCK ${trouble}`);
  return row;
}

/** Summary: The function shall return the words that the first text has more than the second. */
function difference(first: string, second: string): string {
  const left = second.split(" ");
  return first.split(" ").filter((word) => {
    const at = left.indexOf(word);
    if (at >= 0) left.splice(at, 1);
    return at < 0;
  }).join(" ");
}

function close() {
  probe.state.isArmed = false;
  (window.getSelection() as Selection).removeAllRanges();
  try {
    app.teardown();
  } catch {
    // Why: A page left broken by the case may not close, and the next case makes a new one.
  }
  document.body.replaceChildren();
  document.body.className = "";
  document.title = BASE_TITLE;
}

beforeEach(() => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.spyOn(window, "alert").mockImplementation(() => {});
  for (const method of ["error", "info", "warn", "log"] as const) vi.spyOn(console, method).mockImplementation(() => {});
  // Why: execCommand("copy") fires a copy event, and jsdom has no execCommand.
  document.execCommand = (name: string) => {
    if (name !== "copy") return false;
    const e = new Event("copy", { bubbles: true, cancelable: true }) as Event & { clipboardData: object };
    e.clipboardData = { setData: () => {} };
    document.dispatchEvent(e);
    return true;
  };
});

afterEach(() => {
  delete (document as Partial<Document>).execCommand;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// Section: the survey

/**
 * Summary: The map shall hold the core steps, one for each place where a throw does harm, with the kinds of harm that it is known to do (measured 2026-12-23).
 * Why: Nothing of these is as it should be, so a correction takes its kinds out here, and a new kind of harm fails the test. A step with no kind stays, so that it is still measured.
 */
const KNOWN_FAULTS: Readonly<Record<string, readonly string[]>> = {
  "MarkdownBody.record": ["HISTORY"],
  "ApplicationState.setMarkdownText": [],
  "UnsavedMark.askMark": ["FALSEMARK", "MODE", "NOMARK"],
  "EditMarkdownBody._restoreModel": ["REDOONLY"],
  "MarkdownRenderer.renderBlocks": ["STUCK"],
  "TableCellEditor._setEditable": [],
  "TopEditor.setText": ["STUCK", "TOPOLD"],
  "SwitchViewKind.clear": ["MODE", "NOSAVE", "STUCK"],
  "SwitchViewKind.holdReadingPosition": ["MODE", "STUCK"],
  "utils.showToast": [],
  // Why: No operation can go on without its queue (measured 2026-12-27), but the screen must never show another document than the one that Save writes.
  "EventTurn.add": ["MODE", "NOMARK", "REDOONLY", "STUCK"],
  "EventTurn.transit": ["MODE", "NOSAVE", "REDOONLY", "STUCK"],
};

// Why: All steps take many minutes, so they run only on request, into a file of one row per line, and a second run goes on where the first one ended.
const SURVEY_PATH = process.env.GRSMD_FAULT_SURVEY;
const SURVEY_ENDS = performance.now() + Number(process.env.GRSMD_FAULT_SECONDS ?? "60") * 1000;
// Why: With GRSMD_FAULT_PART "1/4" a run measures every fourth case, so four runs share the work, and GRSMD_FAULT_SKIP names a file of steps to leave out.
const [PART, PARTS] = (process.env.GRSMD_FAULT_PART ?? "0/1").split("/").map(Number);
const skippedSteps = new Set(process.env.GRSMD_FAULT_SKIP ? readFileSync(process.env.GRSMD_FAULT_SKIP, "utf8").split("\n") : []);
const isInPart = (name: string) => [...name].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 9973, 7) % PARTS === PART;
const nameOf = (row: Pick<Row, "operation" | "step" | "call">) => [row.operation, row.step, row.call].join("|");
const measuredRows = new Set(
  SURVEY_PATH && existsSync(SURVEY_PATH)
    ? readFileSync(SURVEY_PATH, "utf8").split("\n").filter(Boolean).map((line) => nameOf(JSON.parse(line) as Row))
    : [],
);

describe("the steps where the survey throws", () => {
  it("should hold each class of the use cases (3.2), so that a rule that moves into a new one is still measured", () => {
    const spec = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../../spec/grsmd_gen2_spec_ja.md"), "utf8").replaceAll("\r\n", "\n");
    const useCases = partRows(spec).filter(({ path, layer }) => layer === "Use Case" && path.startsWith("classes/")).map(({ path }) => path.slice("classes/".length, -".ts".length));
    expect(useCases.length).toBeGreaterThan(10);
    expect(useCases.filter((name) => !(name in STEP_CLASSES))).toEqual([]);
  });

  it("should count the linked document steps when a link is opened and a folder is received (INV-149)", async () => {
    await measure(OPERATIONS.find(({ name }) => name === "document: open a link outside the chosen folder") as Operation, NO_STEP, 1);
    const steps = [...probe.state.counts.keys()];
    close();
    await measure(OPERATIONS.find(({ name }) => name === "document: receive a linked folder") as Operation, NO_STEP, 1);
    steps.push(...probe.state.counts.keys());
    close();
    expect(steps).toEqual(expect.arrayContaining([
      "OpenLinkedDocument.openLink", "OpenLinkedDocument._readOrigin", "OpenLinkedDocument._follow",
      "LinkedFolder.pickFolder", "LinkedFolder.resolveInside", "LinkedQuestions.askHigher",
      "OpenLinkedDocument._keep", "OpenLinkedDocument.remember",
    ]));
  });

  it("should count the end of the consent for the images and the reload mark when a document is dropped (INV-43, INV-110)", async () => {
    await measure(OPERATIONS.find(({ name }) => name === "document: drop over a typed block") as Operation, NO_STEP, 1);
    const steps = [...probe.state.counts.keys()];
    close();
    expect(steps).toEqual(expect.arrayContaining(["AskToLoadImages.endConsent", "AskToLoadImages.noteDocumentShown", "DomImagePlaceholder.setReloadMark"]));
  });
});

describe("a throw in the middle of an operation (INV-134, INV-21, INV-45, INV-50)", () => {
  it.each(OPERATIONS)("should do no harm that is not known: $name", async (operation) => {
    const rows = [await measure(operation, NO_STEP, 1)];
    const steps = [...probe.state.counts].filter(([step]) => (SURVEY_PATH ? !skippedSteps.has(step) : step in KNOWN_FAULTS));
    close();
    for (const [step, count] of steps) {
      for (let call = 1; call <= Math.min(count, SURVEY_PATH ? 2 : 1); call++) {
        const name = nameOf({ operation: operation.name, step, call });
        if (measuredRows.has(name) || !isInPart(name)) continue;
        if (SURVEY_PATH && performance.now() > SURVEY_ENDS) return;
        const row = await measure(operation, step, call);
        close();
        rows.push(row);
        if (SURVEY_PATH) appendFileSync(SURVEY_PATH, `${JSON.stringify(row)}\n`);
      }
    }
    const isKnown = (step: string, fault: string) => (KNOWN_FAULTS[step] ?? []).includes(fault.split(" ")[0]);
    const news = rows.flatMap(({ step, call, faults }) => faults.filter((fault) => !isKnown(step, fault)).map((fault) => `${step}, call ${call}: ${fault}`));
    expect(SURVEY_PATH ? [] : news).toEqual([]);
  }, 120_000);
});

/**
 * Summary: The list shall hold the throws that left the document before on the screen after the user had let it go, while Save wrote the new one (measured 2026-12-24): the operation, the step, and the call from which on it throws.
 * Why: takeDocument of the code is here for the day it is called again, because a document without code has none to end.
 */
const OLD_SCREENS: readonly (readonly [operation: string, step: string, call: number])[] = [
  ["document: drop over a typed block", "EventTurn.add", 1],
  ["document: drop over a typed block", "EventTurn.add", 2],
  ["document: drop over a typed block", "EventTurn.transit", 1],
  ["document: drop over a typed block", "EventTurn.checkBetweenTransitions", 1],
  ["document: drop over a typed block", "SwitchDocument._queueNext", 1],
  ["document: drop over a typed block", "CurrentCodeDocument.takeDocument", 1],
  ["document: Reload over a typed block", "EventTurn.add", 2],
  ["document: Reload over a typed block", "EventTurn.transit", 2],
  ["document: Reload over a typed block", "EventTurn.checkBetweenTransitions", 2],
  ["document: Reload over a typed block", "SwitchDocument._queueNext", 1],
];

/**
 * Summary: The list shall hold the throws that left a box of the document before open after the user had let it go, so that new typing went nowhere (measured 2026-12-28): the operation and the step.
 */
const LEFT_BOXES: readonly (readonly [operation: string, step: string])[] = ["drop over", "drop code over", "Reload over", "Clear over"].flatMap((way) =>
  ["EventTurn.transit", "EventTurn.checkBetweenTransitions", "MarkdownBody.getModel"].map((step) => [`document: ${way} a typed block`, step] as const));

describe("a box of the document before (INV-55 (4-b)(4-c))", () => {
  it.each(LEFT_BOXES)("should take no text that no document has: %s, %s", async (operation, step) => {
    const { before, act } = OPERATIONS.find(({ name }) => name === operation) as Operation;
    await before();
    const { blockEdit, checkUnsavedText } = app.ui;
    app.sourceFileRenderer.destroy.mockImplementation(() => app.preview.replaceChildren()); // Why: The real one empties the page, and the fake one does not.
    // Why: The first transition of a Reload is the press itself, and without it nothing is replaced.
    const fromCall = operation.includes("Reload") && step.startsWith("EventTurn") ? 2 : 1;
    Object.assign(probe.state, { isArmed: true, target: step, fromCall, thrown: 0 });
    probe.state.counts.clear();
    await act();
    await rest().catch(noteStray);
    await frame();
    await rest();
    probe.state.isArmed = false;
    const { thrown } = probe.state;
    const left = [app.blockEditor()?.value ?? null, openedCell()?.textContent ?? null, blockEdit.isEditing()];
    typeInTop(`\n${GO_ON}.\n`);
    await rest();
    const isAsked = checkUnsavedText.hasTextToLose();
    const isCode = isInCode();
    close();
    expect(thrown).toBeGreaterThan(0);
    expect(left).toEqual([null, null, false]);
    expect(isAsked || isCode).toBe(true); // Why: #editor is not on the page of the code view.
  });
});

describe("a new document whose work the queue refuses (INV-55 (4-b), INV-21)", () => {
  const operationOf = (operation: string) => OPERATIONS.find(({ name }) => name === operation) as Operation;
  const written = () => access.writes.map(({ handle, text }) => [handle.name, textOf(text)] as const);

  it.each(OLD_SCREENS)("should show the new document and write only its text, to its own file: %s, %s, call %i", async (operation, step, call) => {
    const isReload = operation.includes("Reload");
    const row = await measure(operationOf(operation), step, call);
    const writes = written();
    const names = files.map(({ name, state }) => [name, state.content.map(textOf).join("")]);
    close();
    expect(row.thrown > 0).toBe(step !== "CurrentCodeDocument.takeDocument");
    expect(row.faults.filter((fault) => !fault.startsWith("MODE "))).toEqual([]);
    expect(writes.length).toBeGreaterThan(0);
    for (const [name, text] of writes) {
      expect(name).toBe(isReload ? "doc.md" : "other.md");
      expect(text).toContain(isReload ? FROM_DISK : "Alien text.");
      expect(text).not.toContain(TYPED);
    }
    if (!isReload) expect(Object.fromEntries(names)["doc.md"]).toBe(DOC);
  });

  it.each(OLD_SCREENS)("should keep the typed text and its file when the user does not let it go: %s, %s, call %i", async (operation, step, call) => {
    vi.mocked(window.confirm).mockReturnValue(false);
    const { before, act } = operationOf(operation);
    await before();
    const id = app.documents.session?.documentId;
    access.writes.length = 0;
    Object.assign(probe.state, { isArmed: true, target: step, fromCall: call, thrown: 0 });
    probe.state.counts.clear();
    await act();
    await rest();
    await frame();
    await rest();
    probe.state.isArmed = false;
    expect(vi.mocked(window.confirm).mock.calls.length).toBe(1);
    expect([app.documents.session?.documentId, placeOf(TYPED), access.writes.length]).toEqual([id, "editor", 0]);
    vi.mocked(window.confirm).mockReturnValue(true);
    await app.ui.requestSave();
    await rest();
    const [name, text] = written().at(-1) ?? [];
    close();
    expect([name, text?.includes(TYPED), text?.includes("Alien")]).toEqual(["doc.md", true, false]);
  });
});
