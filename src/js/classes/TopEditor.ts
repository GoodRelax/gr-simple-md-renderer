import { CONFIG } from "../config.ts";
import MarkdownTextOps from "./MarkdownTextOps.ts";
import { attemptEach, throwFirst } from "../attemptEach.ts";
import { cell, choice, row, selectCell } from "../stateTable.ts";
import { normalizeLineEndings } from "../textTransforms.ts";
import type { TableEntry } from "../stateTable.ts";
import type ApplicationState from "./ApplicationState.ts";
import type EventTurn from "./EventTurn.ts";
import type RendererOrchestrator from "./RendererOrchestrator.ts";

/** Spec: 11-c. */
export type BlockEditEventOfTopEditor = "editorFocused" | "fullRenderRequested" | "topEditorChanged" | "topEditorMatched";

/** Summary: UIController shall give the top box these functions of the other parts of the page. */
type TopEditorHost = {
  turn: EventTurn;
  dispatchBlockEdit: (event: BlockEditEventOfTopEditor) => void;
  isEditOpen: () => boolean;
  returnToEdit: () => void;
  refreshDirtyMark: () => void;
  showMarkdownView: () => void;
  toast: (message: string) => void;
};

/** @purity pure */
function isHistoryInput(e: InputEvent): boolean {
  return e.inputType === "historyUndo" || e.inputType === "historyRedo";
}

const LINE_BREAKS = new Set(["insertLineBreak", "insertParagraph"]);
// Summary: The map shall give for a deletion of one character its command.
const DELETIONS: Readonly<Record<string, "delete" | "forwardDelete" | undefined>> = {
  deleteContentBackward: "delete",
  deleteContentForward: "forwardDelete",
};

/**
 * Summary: The function shall return the range of the whole character (with its surrogates, joiners and marks) that a deletion takes beside the caret, or an empty range at the end of the text in that direction.
 * @purity semi-pure-immutable
 */
function characterBeside(text: string, caret: number, command: "delete" | "forwardDelete"): [from: number, to: number] {
  const characters = new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text);
  if (command === "delete") return [caret > 0 ? (characters.containing(caret - 1)?.index ?? caret) : caret, caret];
  const next = characters.containing(caret);
  return [caret, next ? next.index + next.segment.length : caret];
}

/**
 * Summary: The function shall return where a place in a text is after a change of the text: moved with what stands behind the change, and at most at the end of the new text inside it.
 * @purity pure
 */
function placeAfterChange(place: number, change: { start: number; end: number; text: string }): number {
  if (place >= change.end) return place + change.text.length - (change.end - change.start);
  return Math.min(place, change.start + change.text.length);
}

const WRITTEN = "writtenByApp";
const TYPED = "typed";
const RENDERED = "typedAndRendered";
const BEHIND = "behindModel";
const UNDONE = "undoneByBrowser";
// Spec: INV-45.
const UNRENDERED_STATES = new Set([TYPED, UNDONE]);
// Spec: 5.7 (6).
const STALE_HISTORY_STATES = new Set([WRITTEN, UNDONE]);
/** @purity pure */
const topTransitions = (...cells: (TableEntry | null)[]) => row([WRITTEN, TYPED, RENDERED, BEHIND, UNDONE], cells);

/**
 * Spec: 11-l, 5.7, INV-45, INV-47.
 * Why: One state in place of three yes / no fields, whose combinations held some that cannot be.
 */
export const topEditorStateMachine: Readonly<Record<string, Readonly<Record<string, TableEntry | null>>>> = Object.freeze({
  textTyped: topTransitions(
    cell(TYPED, ["sendTopEditorChanged"]),
    cell(TYPED, []),
    cell(TYPED, ["sendTopEditorChanged"]),
    // Why: A key, a focus or a drag writes the body first (textNeeded), so this text went into old text, which must not come into the document.
    cell(TYPED, ["writeBody", "sendTopEditorChanged"]),
    cell(TYPED, []),
  ),
  // Spec: 5.7 (6).
  // Why: An Undo of the browser that could not be stopped changes the text too, but it takes the history no nearer to a text of the app.
  historyApplied: topTransitions(
    cell(UNDONE, ["sendTopEditorChanged"]),
    cell(TYPED, []),
    cell(TYPED, ["sendTopEditorChanged"]),
    cell(UNDONE, ["writeBody", "sendTopEditorChanged"]),
    cell(UNDONE, []),
  ),
  textRendered: topTransitions(null, cell(RENDERED, ["sendTopEditorMatched"]), null, null, cell(WRITTEN, ["sendTopEditorMatched"])),
  textWritten: topTransitions(
    cell(WRITTEN, ["writeText"]),
    cell(WRITTEN, ["writeText", "sendTopEditorMatched"]),
    cell(WRITTEN, ["writeText"]),
    cell(WRITTEN, ["writeText"]),
    cell(WRITTEN, ["writeText", "sendTopEditorMatched"]),
  ),
  // Spec: INV-47.
  modelChanged: topTransitions(
    choice(cell(BEHIND, [], "isLargeBody"), cell(WRITTEN, ["writeText"])),
    choice(cell(BEHIND, ["sendTopEditorMatched"], "isLargeBody"), cell(WRITTEN, ["writeText", "sendTopEditorMatched"])),
    choice(cell(BEHIND, [], "isLargeBody"), cell(WRITTEN, ["writeText"])),
    choice(cell(BEHIND, [], "isLargeBody"), cell(WRITTEN, ["writeText"])),
    choice(cell(BEHIND, ["sendTopEditorMatched"], "isLargeBody"), cell(WRITTEN, ["writeText", "sendTopEditorMatched"])),
  ),
  // Why: The document has the body already, so also a text of the user gives way to it, as when the writing works.
  writingFailed: topTransitions(cell(BEHIND, []), cell(BEHIND, ["sendTopEditorMatched"]), cell(BEHIND, []), cell(BEHIND, []), cell(BEHIND, ["sendTopEditorMatched"])),
  textNeeded: topTransitions(null, null, null, cell(WRITTEN, ["writeBody"]), null),
});

/**
 * Spec: 5.7, 11-l, INV-45, INV-47, INV-56.
 * Summary: The class shall keep the text of the top box (#editor) and the body of the document the same.
 */
export default class TopEditor {
  declare editor: HTMLTextAreaElement;
  declare orchestrator: RendererOrchestrator;
  declare state: ApplicationState;
  declare host: TopEditorHost;
  declare _currentTopEditorState: string;

  /**
   * @param editor - #editor
   * @purity non-pure
   */
  constructor(editor: HTMLTextAreaElement, orchestrator: RendererOrchestrator, state: ApplicationState, host: TopEditorHost) {
    this.editor = editor;
    this.orchestrator = orchestrator;
    this.state = state;
    this.host = host;
    this._currentTopEditorState = RENDERED; // Why: At the start nobody but the user has written into #editor, so its undo history fits its text.
  }

  /**
   * Spec: 11-l.
   * Why: The state moves before the actions run, because the events sent to 11-c can come back here (a commit there writes #editor).
   * Summary: When #editor could not be written, the method shall go through the other actions and then to the state of an old #editor (writingFailed), and throw the error.
   * @purity non-pure
   * @param text - what textWritten and modelChanged write
   */
  _dispatch(event: string, text = "") {
    const isLargeBody = () => text.length > CONFIG.edit.editorSyncMaxChars; // Why: It is the only guard of the table.
    const next = selectCell(topEditorStateMachine[event][this._currentTopEditorState], isLargeBody);
    if (!next) return;
    this._currentTopEditorState = next.to;
    let isWritten = true;
    /** @purity non-pure */
    const write = (value: string) => {
      isWritten = false;
      this.editor.value = value;
      isWritten = true;
    };
    const run: Record<string, () => void> = {
      writeText: () => write(text),
      writeBody: () => write(this.orchestrator.getBody()),
      sendTopEditorChanged: () => this.host.dispatchBlockEdit("topEditorChanged"),
      sendTopEditorMatched: () => this.host.dispatchBlockEdit("topEditorMatched"),
    };
    const errors = attemptEach(next.actions.map((action) => run[action]));
    if (!isWritten) errors.push(...attemptEach([() => this._dispatch("writingFailed")]));
    throwFirst(errors, "an event of #editor");
  }

  /**
   * Spec: 5.7 (2), 5.7 (5), 5.7 (6), INV-45, INV-47.
   * Summary: The method shall tell the state machine of the input into #editor, and commit an open block editor when a focus moves into #editor (editorFocused).
   * Why: The browser's Undo / Redo can act on #editor while the focus is elsewhere (Chromium sends historyUndo to the last edited textarea), so the block editor's undo history is kept away from #editor, and only an Undo / Redo typed in #editor itself may change it, and only after the user's own input since the last system write.
   * @purity non-pure
   */
  listen() {
    /** @purity non-pure */
    this.editor.addEventListener("beforeinput", this.host.turn.entry((e) => {
      const isFocused = document.activeElement === this.editor;
      if (this.host.isEditOpen() && (isFocused || !isHistoryInput(e))) this._closeEditFirst(e);
      if (this._currentTopEditorState === BEHIND) {
        // Why: Input without focus or drag (defensive) would land in old text.
        e.preventDefault();
        this._dispatch("textNeeded");
        return;
      }
      if (!isHistoryInput(e)) return;
      if (!isFocused || STALE_HISTORY_STATES.has(this._currentTopEditorState)) e.preventDefault();
    }));
    /** @purity non-pure */
    this.editor.addEventListener("dragenter", this.host.turn.entry(() => this._dispatch("textNeeded")));
    /** @purity non-pure */
    this.editor.addEventListener("input", this.host.turn.entry((e) => {
      try {
        this._dispatch(isHistoryInput(e) ? "historyApplied" : "textTyped");
      } finally {
        if (this.host.isEditOpen()) this._refuseInput();
        this.host.refreshDirtyMark(); // Why: The text is typed even when the commit of an open block fails (11-c topEditorChanged).
      }
    }));
    /** @purity non-pure */
    this.editor.addEventListener("focusin", this.host.turn.entry(() => {
      this.host.dispatchBlockEdit("editorFocused");
      this._dispatch("textNeeded");
    }));
  }

  /**
   * Spec: 5.7 (5), INV-30, 11-c.
   * Summary: Before an input into #editor, the method shall commit the editor or the cell that is still open, because its commit at the focus failed, and let the input go on at its place, or stop the input and give the focus back when the commit fails again.
   * Why: An input that comes first would be written over by the commit, or would take the open text's place in the document.
   * @purity non-pure
   */
  _closeEditFirst(e: InputEvent) {
    const { value, selectionStart, selectionEnd } = this.editor;
    try {
      this.host.dispatchBlockEdit("editorFocused");
    } finally {
      if (this.host.isEditOpen()) {
        e.preventDefault();
        this.host.returnToEdit();
      } else {
        this._dispatch("textNeeded");
        const change = MarkdownTextOps.changedRange(value, this.editor.value);
        this.editor.setSelectionRange(placeAfterChange(selectionStart, change), placeAfterChange(selectionEnd, change)); // Why: Writing the body moved the caret to the end.
        this._putInputIn(e);
      }
    }
  }

  /**
   * Spec: 5.7 (5).
   * Summary: The method shall do an input at the caret in the browser's place, a text, a line break or a deletion of one character or of the selection.
   * Summary: The method shall stop every other input (a deletion of a word or a line, a drop without the focus, a word of the browser's spell check), which the user then does again.
   * Why: When the page writes the field in its beforeinput, browsers drop the input or do it at an old place, and WebKit crashes the page at the deletion of a word, with all unsaved text.
   * @purity non-pure
   */
  _putInputIn(e: InputEvent) {
    if (!e.cancelable) return;
    e.preventDefault();
    if (document.activeElement !== this.editor || e.inputType === "insertReplacementText") return;
    const text = LINE_BREAKS.has(e.inputType) ? "\n" : normalizeLineEndings(e.data ?? "");
    const isSelected = this.editor.selectionStart !== this.editor.selectionEnd;
    const deletion = e.inputType.startsWith("delete") ? DELETIONS[isSelected ? "deleteContentBackward" : e.inputType] : undefined;
    if (text === "" && !deletion) return;
    const [command, value] = deletion ? [deletion, ""] : ["insertText", text];
    let isDone = false;
    try {
      isDone = typeof document.execCommand === "function" && document.execCommand(command, false, value);
    } catch {
      // Why: Refused, so it is done below.
    }
    if (isDone) return;
    const { selectionStart, selectionEnd } = this.editor;
    const [from, to] = deletion && !isSelected ? characterBeside(this.editor.value, selectionStart, deletion) : [selectionStart, selectionEnd];
    if (deletion && from === to) return;
    this.editor.setRangeText(value, from, to, "end");
    this.editor.dispatchEvent(new Event("input", { bubbles: true }));
  }

  /**
   * Spec: 5.7 (5), 11-c.
   * Summary: The method shall take an input that could not be stopped (a script, an IME in some browsers) back out of #editor and give the focus back, while an editor or a cell is open whose commit fails.
   * Why: The two texts cannot both go into the document, and the open one is not in it yet; what was put into #editor goes at once, so the user sees it.
   * @purity non-pure
   */
  _refuseInput() {
    this.setText(this.orchestrator.getBody());
    this.host.returnToEdit();
  }

  /**
   * Spec: INV-47, 11-l.
   * Summary: The method shall note that #editor could not be written after a change of the model.
   * @purity non-pure
   */
  stayBehind() {
    this._dispatch("writingFailed");
  }

  /**
   * Spec: INV-45.
   * Summary: The method shall return true when #editor has a change of the user that is not rendered yet.
   * @purity semi-pure-mutable
   */
  isChangedSinceRender(): boolean {
    return UNRENDERED_STATES.has(this._currentTopEditorState);
  }

  /**
   * Spec: INV-47.
   * Why: Writing a large body into #editor costs a long layout on each commit, so it is written before the user can use #editor (textNeeded), and the system reads the model meanwhile (text).
   * @purity non-pure
   * @param body - the body of a model that a commit, an insert or an undo just changed
   */
  followModel(body: string) {
    this._dispatch("modelChanged", body);
  }

  /**
   * Spec: 5.14.11.
   * Why: Ruling T33: only line endings are normalized and the wrapper is not split again, and the session and its baseline stay.
   * @purity non-pure
   */
  async renderIntoDocument(theme: "light" | "dark") {
    this.host.dispatchBlockEdit("fullRenderRequested");
    const rendering = this.takeIntoModel(theme);
    this.host.showMarkdownView();
    await rendering;
  }

  /**
   * Why: Ruling T33: only line endings are normalized, and the mark drops here (T32).
   * @returns the queued render
   * @purity non-pure
   */
  takeIntoModel(theme: "light" | "dark"): Promise<void> {
    // Spec: INV-45, 11-c.
    // Why: Without a change of the user the body is the text; #editor can be behind it when a commit threw before it followed.
    const text = this.isChangedSinceRender() ? this.text() : this.orchestrator.getBody();
    this.state.setMarkdownText(normalizeLineEndings(text));
    this._dispatch("textRendered");
    const rendering = this.orchestrator.reRender(theme);
    this.host.refreshDirtyMark();
    return rendering;
  }

  /**
   * Spec: INV-45.
   * @purity non-pure
   */
  renderFirst() {
    if (!this.confirmIntoDocument()) return;
    this.renderIntoDocument(this.state.currentThemeState);
    this.host.toast(CONFIG.messages.edit.editorRenderedFirst);
  }

  /**
   * Spec: INV-33 (0), INV-56, INV-80 (5).
   * Summary: The method shall ask as confirmIntoDocument does before a save or a replace takes the typed text in, and ask nothing when no typed text waits.
   * @returns true to go on
   * @purity non-pure
   */
  confirmTypedText(): boolean {
    return !this.isChangedSinceRender() || this.confirmIntoDocument();
  }

  /**
   * Spec: 5.7 (4), INV-80 (5).
   * @purity non-pure
   */
  takeTypedText(theme: "light" | "dark") {
    if (this.isChangedSinceRender()) void this.takeIntoModel(theme);
  }

  /**
   * Spec: 5.7 (6).
   * Summary: The method shall write the text into #editor, where nothing then waits to be rendered.
   * Why: A system write leaves the browser's undo history of #editor not matching its text, so #editor's own Undo / Redo waits until the user types in #editor again.
   * @purity non-pure
   */
  setText(text: string) {
    this._dispatch("textWritten", text);
  }

  /**
   * Spec: INV-47.
   * Summary: The method shall return the body while a large commit has not been written into #editor yet, and otherwise what #editor shows.
   * @purity semi-pure-mutable
   */
  text(): string {
    return this._currentTopEditorState === BEHIND ? this.orchestrator.getBody() : this.editor.value;
  }

  /**
   * Spec: INV-56.
   * Why: An empty #editor (whitespace only) taken into a document that is not empty would empty the document, so it asks first, before anything changes.
   * Summary: On Cancel, the method shall put the document back into #editor (a value assignment: no input event, so the mark stays down), recompute the unsaved mark, and leave the model, an open block editor and the save state as they were.
   * @returns true to go on
   * @purity non-pure
   */
  confirmIntoDocument(): boolean {
    const isEditorBlank = this.text().trim() === "";
    const isDocumentBlank = this.orchestrator.getBody().trim() === "";
    if (!isEditorBlank || isDocumentBlank) return true;
    if (window.confirm(CONFIG.messages.edit.emptyEditorConfirm)) return true;
    this.setText(this.orchestrator.getBody());
    this.host.refreshDirtyMark();
    return false;
  }
}
