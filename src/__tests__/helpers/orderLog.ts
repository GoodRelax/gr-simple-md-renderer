import { CONFIG } from "../../js/config.ts";
import type { TestApp } from "./appStack.ts";

// Why: The log reads the page and the browser's functions, not the app's classes, so it stays the same when the classes behind the events are built another way.

const MAX_TEXT = 60;

/**
 * Summary: The class shall write down what the user can notice in the order it happened, each line under the event it happened in.
 * Why: "[after click]" holds what came after the handlers of the click had returned, which is too late for work that needs the user's press (INV-33, INV-69).
 */
export class OrderLog {
  _lines: string[] = [];
  _app: TestApp;
  _observer: MutationObserver;
  _isTogglePressed = false;
  _waitingHeading: string | null = null;
  _drawn: { out: number; in: number } | null = null;
  _title: string;
  _view: string | undefined;
  _undo: (() => void)[] = [];

  constructor(app: TestApp) {
    this._app = app;
    this._title = document.title;
    this._view = viewOf(document.body.classList);
    this._observer = new MutationObserver((records) => {
      this._readDom(records);
      this._endOfStep();
    });
    this._observer.observe(document, { subtree: true, childList: true, attributes: true, attributeOldValue: true });
    this._watchFocus();
    this._watchTexts();
  }

  start() {
    this._readNow();
    this._endOfStep();
    this._lines = [];
    this._isTogglePressed = true;
  }

  /**
   * Summary: The method shall return the lines, and after them the buttons and the menu as they are at the end.
   * Why: The button states are compared at the end only, because their place in the order may change with no difference a user can see.
   */
  end(): string {
    this._readNow();
    this._endOfStep();
    this._isTogglePressed = false;
    return [...this._lines, "[at the end]", ...this._paletteNow()].join("\n");
  }

  dispose() {
    this._isTogglePressed = false;
    this._observer.disconnect();
    for (const undo of this._undo.splice(0)) undo();
  }

  /** Summary: The method shall name the event of the next lines, and leave the name out when no line follows. */
  heading(text: string) {
    this._readNow();
    this._endOfStep();
    this._waitingHeading = `[${text}]`;
  }

  note(line: string) {
    this._readNow();
    this._add(line);
  }

  /** Why: takeRecords gives the changes of the page up to now, so a line that is no change of the page gets its true place among them. */
  _readNow() {
    this._readDom(this._observer.takeRecords());
  }

  /**
   * Summary: The method shall write down the unsaved mark when a handler or a step after it has ended.
   * Why: The browser shows nothing in the middle of a handler, so a mark that goes off and on again in one is not seen.
   */
  _endOfStep() {
    this._drawn = null;
    if (document.title === this._title) return;
    this._title = document.title;
    this._add(this._title.startsWith(CONFIG.edit.titleUnsavedPrefix) ? "unsaved mark on" : "unsaved mark off");
  }

  _add(line: string) {
    this._drawn = null;
    if (!this._isTogglePressed) return;
    if (this._waitingHeading) this._lines.push(this._waitingHeading);
    this._waitingHeading = null;
    this._lines.push(`  ${line}`);
  }

  /** Why: jsdom gives a contenteditable cell no focus and no focus event, so the call of focus() is watched. */
  _watchFocus() {
    const focus = HTMLElement.prototype.focus;
    const log = this;
    HTMLElement.prototype.focus = function (this: HTMLElement, options?: FocusOptions) {
      if (document.activeElement !== this) log.note(`focus: ${nameOf(this)}`);
      focus.call(this, options);
    };
    this._undo.push(() => (HTMLElement.prototype.focus = focus));
  }

  /** Why: A text given to a field or to the state makes no record of the page, so the assignment itself is watched. */
  _watchTexts() {
    const { state, elements } = this._app;
    const setText = state.setMarkdownText.bind(state);
    state.setMarkdownText = (text) => {
      if (text !== state.markdownText) this.note(`model: ${changeBetween(state.markdownText, text)}`);
      setText(text);
    };
    const prototype = HTMLTextAreaElement.prototype;
    const value = Object.getOwnPropertyDescriptor(prototype, "value") as Required<PropertyDescriptor>;
    const log = this;
    Object.defineProperty(prototype, "value", {
      ...value,
      set(this: HTMLTextAreaElement, text: string) {
        const isChange = this.isConnected && text !== this.value;
        if (isChange && this === elements.editor) log.note("#editor gets the document's text");
        else if (isChange) log.note(`${nameOf(this)}: ${changeBetween(this.value, text)}`);
        value.set.call(this, text);
      },
    });
    this._undo.push(() => Object.defineProperty(prototype, "value", value));
  }

  _readDom(records: MutationRecord[]) {
    records.forEach((record, i) => {
      if (record.type === "childList") this._readChildren(record);
      else this._readAttribute(record, valueAfter(records, i));
    });
  }

  _readChildren({ target, addedNodes, removedNodes }: MutationRecord) {
    const added = [...addedNodes].filter((node) => node instanceof Element);
    const removed = [...removedNodes].filter((node) => node instanceof Element);
    if (removed.some((el) => el.matches("textarea.md-block-editor"))) this._add("block editor closed");
    const opened = added.find((el) => el.matches("textarea.md-block-editor")) as HTMLTextAreaElement | undefined;
    if (opened) this._add(`block editor opened: ${quote(opened.value)}`);
    if (target !== this._app.preview) return;
    this._addDrawn(removed.filter((el) => el.matches(".md-block")).length, added.filter((el) => el.matches(".md-block")).length);
    if (added.some((el) => el.id === "codeViewBody")) this._add("code view drawn");
    if (added.some((el) => el.id === "affordanceText")) this._add("initial state drawn");
  }

  /** Summary: The method shall put the blocks that one step takes out and puts in on one line. */
  _addDrawn(out: number, into: number) {
    if (out + into === 0) return;
    const before = this._drawn;
    if (before && this._isTogglePressed) this._lines.pop();
    const drawn = { out: (before?.out ?? 0) + out, in: (before?.in ?? 0) + into };
    this._add(`drawn: ${drawn.out} blocks out, ${drawn.in} in`);
    this._drawn = drawn;
  }

  _readAttribute({ target, attributeName, oldValue }: MutationRecord, newValue: string | null) {
    const el = target as HTMLElement;
    if (oldValue === newValue) return;
    if (attributeName === "class") this._readClasses(el, wordsOf(oldValue), wordsOf(newValue));
    if (attributeName !== "hidden") return;
    const isShown = newValue === null;
    if (el === this._app.paletteRoot()) this._add(isShown ? "palette shown" : "palette hidden");
    else if (el.matches(".edit-palette-popover")) this._add(`${nameOf(el)} ${isShown ? "opened" : "closed"}`);
  }

  _readClasses(el: HTMLElement, before: string[], after: string[]) {
    const lines: [name: string, added: string, removed: string][] = [
      ["edit-mode", "edit mode on", "edit mode off"],
      ["code-edit", "code edit mode on", "code edit mode off"],
      ["edit-palette-minimized", "palette minimized", "palette expanded"],
      ["grsmd-cell-editing", `${nameOf(el)} opened`, "cell closed"],
    ];
    for (const [name, added, removed] of lines) {
      if (after.includes(name) !== before.includes(name)) this._add(after.includes(name) ? added : removed);
    }
    const view = el === document.body ? viewOf(after) : undefined;
    if (!view || view === this._view) return;
    this._view = view;
    this._add(view);
  }

  _paletteNow(): string[] {
    const root = this._app.paletteRoot();
    if (root.hidden) return ["  palette hidden"];
    const popovers = [...document.querySelectorAll<HTMLElement>(".edit-palette-popover")];
    // Why: The buttons without an ID are the Mermaid kinds, which are always on, as are Save and Save as.
    const buttons = [root, ...popovers]
      .flatMap((el) => [...el.querySelectorAll<HTMLElement>("button[id]")])
      .filter((el) => !el.hidden && !["paletteSave", "paletteSaveAs"].includes(el.id));
    const isOn = (el: HTMLElement) => el.getAttribute("aria-disabled") === "false";
    const isPressed = (el: HTMLElement) => el.getAttribute("aria-pressed") === "true";
    const namesOf = (list: HTMLElement[]) => list.map((el) => el.id.replace(/^palette/, "")).join(" ") || "none";
    return [
      `  palette ${root.classList.contains("edit-palette-minimized") ? "minimized" : "shown"}, menu open: ${popovers.filter((el) => !el.hidden).map(nameOf).join(" ") || "none"}`,
      `  buttons on: ${namesOf(buttons.filter(isOn))}`,
      ...(buttons.some(isPressed) ? [`  buttons pressed: ${namesOf(buttons.filter(isPressed))}`] : []),
    ];
  }
}

const wordsOf = (value: string | null) => (value ?? "").split(/\s+/).filter(Boolean);
const viewOf = (classes: Iterable<string>) => [...classes].find((name) => name.startsWith("view-"));

function nameOf(el: HTMLElement): string {
  if (el.matches("textarea.md-block-editor")) return "block editor";
  if (el.matches("td, th")) return `cell ${quote(el.textContent)}${tableNumber(el)}`;
  return el.id ? `#${el.id}` : el.className || el.tagName;
}

/** Summary: The function shall tell which table a cell is in, when the page has more than one. */
function tableNumber(el: HTMLElement): string {
  const tables = [...document.querySelectorAll("table")];
  return tables.length > 1 ? ` of table ${tables.indexOf(el.closest("table") as HTMLTableElement) + 1}` : "";
}

/** Summary: The function shall write the text on one line, with " / " for a line break and "..." for the rest of a long text. */
function quote(text: string | null): string {
  const line = (text ?? "").replaceAll("\n", " / ");
  return `"${line.length > MAX_TEXT ? `${line.slice(0, MAX_TEXT)}...` : line}"`;
}

/** Why: A MutationRecord tells the old value only, so the new one is the old one of the next record of the same attribute, or the value now. */
function valueAfter(records: MutationRecord[], i: number): string | null {
  const { target, attributeName } = records[i];
  const next = records.slice(i + 1).find((record) => record.target === target && record.attributeName === attributeName);
  return next ? next.oldValue : (target as Element).getAttribute(attributeName as string);
}

/** Summary: The function shall return the number of the first line that differs, and the lines that differ as they were and as they are. */
function changeBetween(before: string, after: string): string {
  const old = before.split("\n");
  const now = after.split("\n");
  let line = 1;
  while (old.length > 0 && now.length > 0 && old[0] === now[0]) {
    line++;
    old.shift();
    now.shift();
  }
  while (old.length > 0 && now.length > 0 && old.at(-1) === now.at(-1)) {
    old.pop();
    now.pop();
  }
  return `line ${line}, ${quote(old.join("\n"))} -> ${quote(now.join("\n"))}`;
}
