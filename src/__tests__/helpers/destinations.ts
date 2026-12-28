import { vi } from "vitest";
import { showToast, showActionToast, waitForDOMStability } from "../../js/utils.ts";
import { CONFIG } from "../../js/config.ts";
import { SpellDictionary } from "../../js/spellCheck.ts";
import { setupApp, dropEvent } from "./appStack.ts";
import { pointer, tap } from "./editDom.ts";
import { deferred, fakeFileAccess, fakeFileHandle } from "./fakeFs.ts";
import { OrderLog } from "./orderLog.ts";
import type { TestApp } from "./appStack.ts";

// Why: One input goes to one part of the page, and which one depends on what the page shows; a record of every input on every screen shows each change of a destination as one changed line.
// Why: The page is asked, not the classes, so the record stays the same when the classes choose the destination another way.

const DOC = "# Title\n\nPara one.\n\n| A | B |\n|---|---|\n| x | y |\n\nRecieve.\n";
const TOP_TEXT = "# Top\n\nTyped above.\n";
const JSON_TEXT = '{\n  "a": [\n    1\n  ]\n}\n';
const SETTLE_MS = 1000;

const messageKeys = new Map<unknown, string>(
  [CONFIG.messages.edit, CONFIG.messages.blockRange, CONFIG.messages.codeEdit, CONFIG.codeView].flatMap((group) => Object.entries(group).filter(([, text]) => typeof text === "string").map(([key, text]) => [text, key] as const)),
);

let app: TestApp;
let log: OrderLog | null = null;
let fileCalls: string[] = [];
let saving: ReturnType<typeof deferred<"granted">> | null = null;

const settle = () => vi.advanceTimersByTimeAsync(SETTLE_MS);
const note = (line: string) => log?.note(line);

/** Summary: The class shall be the list that a fake file access writes its calls to, with each call a line of the log. */
class NotedCalls extends Array<string> {
  push(...calls: string[]) {
    for (const call of calls) note(`file: ${call}`);
    return super.push(...calls);
  }
}

export function startPage() {
  vi.useFakeTimers();
  vi.mocked(waitForDOMStability).mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve(true), CONFIG.rendering.stabilityDebounce)));
  vi.mocked(showToast).mockImplementation((message) => note(`toast ${messageKeys.get(message) ?? message}`));
  vi.mocked(showActionToast).mockImplementation((message) => note(`toast ${messageKeys.get(message) ?? message}`));
  vi.spyOn(window, "confirm").mockImplementation((message) => {
    note(`question ${messageKeys.get(message) ?? message}`);
    return true;
  });
  vi.spyOn(window, "open").mockImplementation(() => {
    note("new tab");
    return null;
  });
}

function closePage() {
  window.getSelection()?.removeAllRanges();
  log?.dispose();
  log = null;
  app?.teardown();
  vi.mocked(showToast).mockClear();
}

export function endPage() {
  delete (document as Partial<Document>).execCommand;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
}

// Section: the screens

async function openPage() {
  fileCalls = new NotedCalls();
  saving = null;
  const access = fakeFileAccess({ calls: fileCalls });
  const words = ["title", "para", "one", "typed", "above", "top", "receive", "changed"];
  const dictionary = new SpellDictionary(words.map((word, i) => [word, i]));
  app = await setupApp({
    fileAccess: access,
    clipboard: null,
    withIndex: true,
    withSearch: true,
    codeDialog: {},
    codeEditor: true,
    spelling: { load: () => Promise.resolve(dictionary), peek: () => dictionary, lex: (text: string) => app.markdownRenderer.lexFull(text), ignored: new Set<string>(), ignore: () => {} } as Parameters<typeof setupApp>[0] extends { spelling?: infer S } | undefined ? S : never,
  });
  const requestPermission = access.startPermissionRequest.bind(access);
  access.startPermissionRequest = (handle: FileSystemFileHandle) => saving?.promise ?? requestPermission(handle);
}

async function drop(text: string, name: string) {
  document.dispatchEvent(dropEvent(new File([text], name, { lastModified: 1000 }), fakeFileHandle({ name, content: [text] })));
  await settle();
}

const paragraph = (start: string) => app.block((block) => block.raw.startsWith(start)).el.firstElementChild as HTMLElement;
const firstCell = () => (app.preview.querySelector("table") as HTMLTableElement).rows[1].cells[0];
const openCell = () => app.preview.querySelector(".grsmd-cell-editing") as HTMLElement;

function type(field: HTMLElement, text: string) {
  if (field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement) field.value = text;
  else field.textContent = text;
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

const leaveField = () => (document.activeElement as HTMLElement | null)?.blur?.();

async function read() {
  await openPage();
  await drop(DOC, "doc.md");
}

async function edit() {
  await read();
  app.elements.editBtn.click();
  await settle();
}

async function typeAbove(text = TOP_TEXT) {
  app.elements.editor.focus();
  type(app.elements.editor, text);
  leaveField();
  await settle();
}

async function openBlock(isChanged: boolean) {
  await edit();
  tap(paragraph("Para"));
  if (isChanged) type(app.blockEditor(), "Para changed.");
  await settle();
}

async function changeCell(isChanged: boolean) {
  await edit();
  tap(firstCell());
  if (isChanged) type(openCell(), "changed");
  await settle();
}

async function openTableSource() {
  await edit();
  tap(app.preview.querySelector(".grsmd-table-tab") as HTMLElement);
  await settle();
}

function selectBlocks() {
  const range = document.createRange();
  range.setStart(paragraph("Para").firstChild as ChildNode, 0);
  range.setEnd(firstCell().firstChild as ChildNode, 1);
  const selection = window.getSelection() as Selection;
  selection.removeAllRanges();
  selection.addRange(range);
  document.dispatchEvent(new Event("selectionchange"));
}

async function readCode(name: string, text: string) {
  await openPage();
  await drop(text, name);
}

async function editCode() {
  await readCode("a.json", JSON_TEXT);
  app.elements.editBtn.click();
  await settle();
  type(codeField(), JSON_TEXT.replace("1", "12"));
  await settle();
}

const codeField = () => document.querySelector("textarea.code-edit-input") as HTMLTextAreaElement;

function openWindows() {
  app.index.cycle();
  app.elements._bar.querySelector<HTMLElement>("#spellBtn")?.click();
  app.search.open();
  leaveField();
}

/** Summary: The function shall start a save that waits for the answer to the question of the browser. */
async function startSaving() {
  saving = deferred<"granted">();
  app.elements.saveBtn.click();
  await settle();
}

/** Summary: The table shall make each kind of screen on which an input can come. */
export const SCREENS: Readonly<Record<string, () => Promise<void>>> = {
  "start": openPage,
  "start, text in the top box": async () => {
    await openPage();
    await typeAbove();
  },
  "reading": read,
  "reading, text in the top box": async () => {
    await read();
    await typeAbove();
  },
  "reading, windows open": async () => {
    await read();
    openWindows();
    await settle();
  },
  "editing": edit,
  "editing, text in the top box": async () => {
    await edit();
    await typeAbove();
  },
  "editing, focus in the top box": async () => {
    await edit();
    app.elements.editor.focus();
    await settle();
  },
  "editing, windows open": async () => {
    await edit();
    openWindows();
    await settle();
  },
  "editing, blocks selected": async () => {
    await edit();
    selectBlocks();
    await settle();
  },
  "block open": () => openBlock(false),
  "block changed": () => openBlock(true),
  "block changed, focus outside": async () => {
    await openBlock(true);
    leaveField();
  },
  "block changed, focus in Find": async () => {
    await openBlock(true);
    app.search.open();
    await settle();
  },
  "cell open": () => changeCell(false),
  "cell changed": () => changeCell(true),
  "table source open": openTableSource,
  "insert waits": async () => {
    await edit();
    app.ui.blockEdit.dispatch("blockInsertRequested", { kind: "insert", raw: CONFIG.edit.tableTemplate, opens: "cell" });
  },
  "saving": async () => {
    await openBlock(true);
    await startSaving();
  },
  "code": () => readCode("a.py", "a = 1\n"),
  "code, JSON": () => readCode("a.json", JSON_TEXT),
  "code, JSON, windows open": async () => {
    await readCode("a.json", JSON_TEXT);
    openWindows();
    app.commandsBtn.click();
    leaveField();
    await settle();
  },
  "code editing": editCode,
  "code editing, focus outside": async () => {
    await editCode();
    leaveField();
  },
  "code editing, focus in Find": async () => {
    await editCode();
    app.search.open();
    await settle();
  },
  "code editing, windows open": async () => {
    await editCode();
    openWindows();
    await settle();
  },
  "code, saving": async () => {
    await editCode();
    await startSaving();
  },
};

// Section: the inputs

const target = () => document.activeElement ?? document.body;

function key(name: string, init: KeyboardEventInit = {}, field: Element = target()) {
  const letter = /^[a-z]$/.test(name);
  const e = new KeyboardEvent("keydown", { key: name, code: letter ? `Key${name.toUpperCase()}` : name, bubbles: true, cancelable: true, ...init });
  field.dispatchEvent(e);
  return e.defaultPrevented;
}

const ctrl = (name: string, init: KeyboardEventInit = {}) => key(name, { ctrlKey: true, ...init });

function fire(el: EventTarget, e: Event) {
  el.dispatchEvent(e);
  return e.defaultPrevented;
}

/** Summary: The function shall press Enter in the open text, after "Para" or the first "x", and write down the text and the caret when they changed. */
function enter(init: KeyboardEventInit = {}) {
  const field = document.activeElement;
  const isBlockEditor = field instanceof HTMLTextAreaElement && app.preview.contains(field) && field !== codeField();
  if (isBlockEditor) {
    const head = /^[^]*?(?:Para|x)/.exec(field.value)?.[0] ?? "";
    field.setSelectionRange(head.length, head.length);
  }
  const read = () => (isBlockEditor ? `${JSON.stringify(field.value)}, caret at ${field.selectionStart}` : (openCell()?.innerHTML ?? ""));
  const before = read();
  const isKept = key("Enter", init, openCell() ?? target()); // Why: jsdom gives the focus to no cell.
  if (read() !== before) note(`text ${read()}`);
  return isKept;
}

const withClipboard = (type: string, clipboardData: object) => Object.assign(new Event(type, { bubbles: true, cancelable: true }), { clipboardData });

const command = (name: string, value?: string) => () => {
  app.ui.paletteCommands.runCommand(name, value);
  return false;
};

const click = (find: () => HTMLElement) => () => {
  find().click();
  return false;
};

/** Summary: The table shall send each input, and tell whether the page kept it from the browser. */
const INPUTS: Readonly<Record<string, () => boolean>> = {
  "[Edit]": click(() => app.elements.editBtn),
  "e": () => key("e"),
  "[Save]": click(() => app.elements.saveBtn),
  "Ctrl+S": () => ctrl("s"),
  "Ctrl+Shift+S": () => ctrl("s", { shiftKey: true }),
  "[Reload]": click(() => app.elements.reloadBtn),
  "r": () => key("r"),
  "[Light]": click(() => app.elements.renderLightBtn),
  "[Dark]": click(() => app.elements.renderDarkBtn),
  "l": () => key("l"),
  "d": () => key("d"),
  "[Clear]": click(() => app.elements.clearBtn),
  "c": () => key("c"),
  "Esc": () => key("Escape"),
  "Esc held": () => key("Escape", { repeat: true }),
  "Esc in an IME": () => key("Escape", { isComposing: true }),
  "ArrowUp": () => key("ArrowUp"),
  "ArrowDown": () => key("ArrowDown"),
  "i": () => key("i"),
  "f": () => key("f"),
  "n": () => key("n"),
  "p": () => key("p"),
  "Delete": () => key("Delete"),
  "Backspace held": () => key("Backspace", { repeat: true }),
  "Ctrl+F": () => ctrl("f"),
  "Ctrl+Z": () => ctrl("z"),
  "Ctrl+Z held": () => ctrl("z", { repeat: true }),
  "Ctrl+Shift+Z": () => ctrl("z", { shiftKey: true }),
  "Ctrl+Y": () => ctrl("y"),
  "Ctrl+C": () => ctrl("c"),
  "Ctrl+X": () => ctrl("x"),
  "Ctrl+B": () => ctrl("b"),
  "Ctrl+I": () => ctrl("i"),
  "Ctrl+Left": () => ctrl("ArrowLeft"),
  "Ctrl+Right": () => ctrl("ArrowRight"),
  "Enter": () => enter(),
  "Shift+Enter": () => enter({ shiftKey: true }),
  "Ctrl+Enter": () => enter({ ctrlKey: true }),
  "Alt+Enter": () => enter({ altKey: true }),
  "Enter in an IME": () => enter({ isComposing: true }),
  "copy event": () => fire(target(), withClipboard("copy", { setData: () => note("clipboard written") })),
  "paste event": () => fire(target(), withClipboard("paste", { getData: () => "# Pasted\n" })),
  "click on the page": () => fire(app.preview, new MouseEvent("click", { bubbles: true, cancelable: true })),
  "double click": () => {
    const el = app.preview.querySelector("p, .code-line") ?? app.preview;
    pointer(el, "pointerdown", { x: 10, y: 10 });
    pointer(el, "pointerup", { x: 10, y: 10 });
    return fire(el, new MouseEvent("dblclick", { bubbles: true, cancelable: true, detail: 2, clientX: 10, clientY: 10 }));
  },
  "closing the tab": () => fire(window, new Event("beforeunload", { cancelable: true })),
  "palette: undo": command("undo"),
  "palette: redo": command("redo"),
  "palette: find": command("find"),
  "palette: bold": command("bold"),
  "palette: insertRow": command("insertRow"),
  "palette: insertColumn": command("insertColumn"),
  "palette: rowDelete": command("rowDelete"),
  "palette: columnDelete": command("columnDelete"),
  "palette: alignColumn": command("alignColumn", "left"),
  "palette: insertTable": command("insertTable"),
  "palette: insertMermaid": command("insertMermaid", "flowchart"),
  "palette: insertMathBox": command("insertMathBox"),
};

/** Summary: The function shall tell what the page shows that the log does not write down. */
function shown() {
  const isOpen = (el: Element | null | undefined) => Boolean(el && !(el as HTMLElement).hidden);
  return {
    index: isOpen(app.indexPanel),
    indexStage: app.indexBtn.dataset.stage,
    find: isOpen(app.searchEl.panel),
    spelling: isOpen(app.spellEl.panel),
    commands: Boolean(app.ui.codeCommands?.isShown()),
    selection: (window.getSelection()?.toString() ?? "") !== "",
    code: codeField()?.value ?? app.preview.querySelector("#codeViewBody")?.textContent ?? "",
    theme: app.state.currentThemeState,
    scrolling: app.scrollEngine.startScroll.mock.calls.join(" "),
    unsaved: document.title.startsWith(CONFIG.edit.titleUnsavedPrefix),
  };
}

function changeOf(before: ReturnType<typeof shown>): string[] {
  const after = shown();
  const lines = (["index", "find", "spelling", "commands"] as const).filter((name) => before[name] !== after[name]).map((name) => `${name} ${after[name] ? "shown" : "hidden"}`);
  const changedIndexStage = before.index && after.index && before.indexStage !== after.indexStage;
  if (changedIndexStage) lines.unshift(`index stage ${after.indexStage}`);
  if (before.selection !== after.selection) lines.push(after.selection ? "text selected" : "selection gone");
  if (before.code !== after.code) lines.push(`code: ${JSON.stringify(after.code)}`);
  if (before.theme !== after.theme) lines.push(`theme ${after.theme}`);
  if (before.scrolling !== after.scrolling) lines.push(`scroll ${after.scrolling}`);
  return lines;
}

/** Summary: The function shall return the buttons of the palette that work on the screen. */
async function buttonsOn(openScreen: () => Promise<void>): Promise<string> {
  await openScreen();
  log = new OrderLog(app);
  log.start();
  const [, atEnd] = log.end().split("[at the end]\n");
  saving?.resolve("granted");
  await settle();
  closePage();
  return `[the palette] ${atEnd.split("\n").map((line) => line.trim()).join("; ")}`;
}

/**
 * Summary: The function shall send every input to a new page with the screen, and return one line an input: whether the page kept it from the browser, and all that a user can notice then.
 */
export async function destinationsOn(openScreen: () => Promise<void>): Promise<string> {
  const records = [await buttonsOn(openScreen)];
  for (const [name, sendInput] of Object.entries(INPUTS)) {
    await openScreen();
    allowCopy();
    app.scrollEngine.startScroll.mockClear();
    log = new OrderLog(app);
    const before = shown();
    log.start();
    const isKept = sendInput();
    saving?.resolve("granted");
    await settle();
    const [noticed] = log.end().split("[at the end]");
    const lines = noticed.split("\n").filter((line) => line.startsWith("  ")).map((line) => line.trim());
    records.push(`${name}${isKept ? " (kept)" : ""}: ${[...lines, ...changeOf(before)].join("; ") || "nothing"}`);
    closePage();
  }
  return `${records.join("\n")}\n`;
}

/** Summary: The function shall give the page an execCommand("copy") that fires the copy event as a browser does. */
function allowCopy() {
  document.execCommand = (name) => name === "copy" && document.dispatchEvent(withClipboard("copy", { setData: () => note("clipboard written") }));
}
