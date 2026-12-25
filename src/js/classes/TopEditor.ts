import { CONFIG } from "../config.ts";
import MarkdownTextOps from "./MarkdownTextOps.ts";
import { attemptEach, throwFirst } from "../attemptEach.ts";
import { isTextOfDocument } from "../textOwner.ts";
import { cell, choice, row, selectCell } from "../stateTable.ts";
import { normalizeLineEndings, errorNameForLog } from "../textTransforms.ts";
import { startOfRun } from "../ranges.ts";
import type { TableEntry } from "../stateTable.ts";
import EventDispatcher from "./EventDispatcher.ts";
import type ApplicationState from "./ApplicationState.ts";
import type EventTurn from "./EventTurn.ts";
import type { Press } from "./EventTurn.ts";
import type RendererOrchestrator from "./RendererOrchestrator.ts";

/** Spec: 11-c. */
export type BlockEditEventOfTopEditor = "editorFocused" | "fullRenderRequested" | "topEditorChanged" | "topEditorMatched";

type TopEditorEvent = "textTyped" | "historyApplied" | "textRendered" | "textWritten" | "modelChanged" | "writingFailed" | "textNeeded";

/** Summary: UIController shall give the top box these functions of the other parts of the page. */
type TopEditorHost = {
  turn: EventTurn;
  dispatchBlockEdit: (event: BlockEditEventOfTopEditor) => void;
  offerBlockEdit: (event: "editorFocused" | "inputBesideEditCame", press: Press) => void;
  isEditOpen: () => boolean;
  refreshDirtyMark: () => void;
  /** Summary: The method shall let the browser keep the text of #editor for the next time the page comes, or not (INV-21 (18)). */
  letBrowserKeepText: (isKept: boolean) => void;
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
 * Summary: The function shall return the range of the whole character (with its surrogates, joiners and marks) that a deletion takes beside the caret, or an empty range at the end of the text in that direction and in a browser without Intl.Segmenter.
 * @purity semi-pure-immutable
 */
function characterBeside(text: string, caret: number, command: "delete" | "forwardDelete"): [from: number, to: number] {
  if (typeof Intl.Segmenter !== "function") return [caret, caret];
  const characters = new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text);
  if (command === "delete") return [caret > 0 ? (characters.containing(caret - 1)?.index ?? caret) : caret, caret];
  const next = characters.containing(caret);
  return [caret, next ? next.index + next.segment.length : caret];
}

/**
 * Summary: The function shall change the text at the caret of the focused field by a command of the browser, which its Undo knows, and return false when the browser does not.
 * @purity non-pure
 */
function changeByBrowser(command: "insertText" | "insertHTML" | "delete" | "forwardDelete", value: string): boolean {
  try {
    return typeof document.execCommand === "function" && document.execCommand(command, false, value);
  } catch {
    return false;
  }
}

// Why: The time of insertText grows with the square of the lines in Chromium and WebKit: 200 lines take 20 to 60 ms, 1,700 lines 1.6 to 2.2 s, 20,000 lines more than a minute.
const TYPED_INSERT_MAX_LINES = 200;

/**
 * Spec: INV-81 (4).
 * Summary: The function shall put a text in at the caret of the focused field by commands of the browser, which its Undo knows, and return false when the browser does not.
 * Why: insertHTML puts a text of many lines in at once. Firefox has no insertHTML in a field, and its insertText is fast.
 * Why: WebKit drops line ends at the end of an insertHTML, so they go in as typed ones.
 * @purity non-pure
 */
function insertByBrowser(text: string): boolean {
  if (text.split("\n", TYPED_INSERT_MAX_LINES + 1).length <= TYPED_INSERT_MAX_LINES) return changeByBrowser("insertText", text);
  const bodyEnd = startOfRun(text, text.length, (character) => character === "\n");
  const html = text.slice(0, bodyEnd).replace(/&/g, "&amp;").replace(/</g, "&lt;");
  if (!changeByBrowser("insertHTML", html)) return changeByBrowser("insertText", text);
  const lineEnds = text.slice(bodyEnd, bodyEnd + TYPED_INSERT_MAX_LINES);
  return lineEnds === "" || changeByBrowser("insertText", lineEnds);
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
    // Why: A key, a focus or a drag writes the body first (textNeeded), so this text went into old text, which must not come into the document; the writing comes last, because the event of its failure must come after topEditorChanged.
    cell(TYPED, ["sendTopEditorChanged", "writeBody"]),
    cell(TYPED, []),
  ),
  // Spec: 5.7 (6).
  // Why: An Undo of the browser that could not be stopped changes the text too, but it takes the history no nearer to a text of the app.
  historyApplied: topTransitions(
    cell(UNDONE, ["sendTopEditorChanged"]),
    cell(TYPED, []),
    cell(TYPED, ["sendTopEditorChanged"]),
    cell(UNDONE, ["sendTopEditorChanged", "writeBody"]),
    cell(UNDONE, []),
  ),
  textRendered: topTransitions(null, cell(RENDERED, ["sendTopEditorMatched"]), null, null, cell(WRITTEN, ["sendTopEditorMatched"])),
  // Why: The text itself is written before these two events (setText, followModel), because the rest of the operation reads and shows it at once.
  textWritten: topTransitions(cell(WRITTEN, []), cell(WRITTEN, ["sendTopEditorMatched"]), cell(WRITTEN, []), cell(WRITTEN, []), cell(WRITTEN, ["sendTopEditorMatched"])),
  // Spec: INV-47.
  modelChanged: topTransitions(
    choice(cell(BEHIND, [], "isLargeBody"), cell(WRITTEN, [])),
    choice(cell(BEHIND, ["sendTopEditorMatched"], "isLargeBody"), cell(WRITTEN, ["sendTopEditorMatched"])),
    choice(cell(BEHIND, [], "isLargeBody"), cell(WRITTEN, [])),
    choice(cell(BEHIND, [], "isLargeBody"), cell(WRITTEN, [])),
    choice(cell(BEHIND, ["sendTopEditorMatched"], "isLargeBody"), cell(WRITTEN, ["sendTopEditorMatched"])),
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
  declare _events: EventDispatcher<TopEditorEvent, { isLargeBody: boolean }>;
  declare _currentTopEditorState: string;
  declare _textDocumentId: number | null;
  declare _textRevision: number;
  declare _isInputUnheard: boolean;

  /**
   * @param editor - #editor
   * @purity non-pure
   */
  constructor(editor: HTMLTextAreaElement, orchestrator: RendererOrchestrator, state: ApplicationState, host: TopEditorHost) {
    this.editor = editor;
    this.orchestrator = orchestrator;
    this.state = state;
    this.host = host;
    this._events = new EventDispatcher(host.turn, (event: TopEditorEvent, input: { isLargeBody: boolean } | null) => this._step(event, input?.isLargeBody ?? false));
    this._currentTopEditorState = RENDERED; // Why: At the start nobody but the user has written into #editor, so its undo history fits its text.
    this._textDocumentId = null; // Summary: The field shall hold the id of the document whose text was written into #editor last, or null for none (INV-55 (6)).
    this._textRevision = orchestrator.getBodyRevision(); // Summary: The field shall hold the revision of the body that #editor was the same as last (INV-45 (8)).
    this._isInputUnheard = false; // Summary: The field shall be true from an input into #editor until the state machine has heard of it (INV-45 (9)).
  }

  /**
   * Spec: 11-l.
   * Summary: The method shall handle one 11-l event, and change nothing for a "-" cell.
   * @purity non-pure
   * @param isLargeBody - the only guard of the table (modelChanged)
   */
  _step(event: TopEditorEvent, isLargeBody: boolean) {
    const next = selectCell(topEditorStateMachine[event][this._currentTopEditorState], () => isLargeBody);
    if (!next) return;
    this._currentTopEditorState = next.to;
    this.host.letBrowserKeepText(UNRENDERED_STATES.has(next.to));
    if (event === "textTyped" || event === "historyApplied") this._isInputUnheard = false;
    const run: Record<string, () => void> = {
      writeBody: () => this._write(this.orchestrator.getBody()),
      sendTopEditorChanged: () => this.host.dispatchBlockEdit("topEditorChanged"),
      sendTopEditorMatched: () => this.host.dispatchBlockEdit("topEditorMatched"),
    };
    throwFirst(attemptEach(next.actions.map((action) => run[action])), "an event of #editor");
  }

  /**
   * Spec: 11-l, INV-47.
   * Summary: The method shall write a text into #editor, and send writingFailed when that throws.
   * Why: An old text in #editor must not come into the document with the next key typed there.
   * @purity non-pure
   */
  _write(text: string) {
    try {
      this.editor.value = text;
      this._textDocumentId = this.orchestrator.getDocumentId();
      this._textRevision = this.orchestrator.getBodyRevision();
      this._isInputUnheard = false;
    } catch (error) {
      this.stayBehind();
      throw error;
    }
  }

  /**
   * Spec: 5.7 (2), 5.7 (5), 5.7 (6), INV-45, INV-47.
   * Summary: The method shall tell the state machine of the input into #editor, and commit an open block editor when a focus moves into #editor (editorFocused).
   * Why: The browser's Undo / Redo can act on #editor while the focus is elsewhere (Chromium sends historyUndo to the last edited textarea), so the block editor's undo history is kept away from #editor, and only an Undo / Redo typed in #editor itself may change it, and only after the user's own input since the last system write.
   * @purity non-pure
   */
  listen() {
    /** @purity non-pure */
    const judge = (e: InputEvent) => {
      const isUndoFromElsewhere = isHistoryInput(e) && document.activeElement !== this.editor;
      if (isUndoFromElsewhere) this._judgeInput(e);
      else this._closeEditFirst(e);
    };
    /** @purity non-pure */
    const stopUnjudged = (e: InputEvent) => {
      if (this.host.isEditOpen() || this._isOlderThanBody()) e.preventDefault(); // Why: The next commit of the open text, or the body that #editor does not have yet, would write over what goes in now (INV-45 (9)).
    };
    this.editor.addEventListener("beforeinput", this.host.turn.entry(judge, stopUnjudged));
    /** @purity non-pure */
    this.editor.addEventListener("dragenter", this.host.turn.entry(() => this._events.post("textNeeded")));
    // Spec: INV-21 (17).
    // Summary: While an editor or a cell is open, #editor shall take no dragged text; a file goes on to the listener of the page.
    // Why: The drop ends that edit, which writes the document into #editor, and WebKit then loses the dragged text.
    /** @purity non-pure */
    const refuseWhileEditing = (e: DragEvent) => {
      if (!this.host.isEditOpen()) return;
      e.preventDefault();
      (e.dataTransfer as DataTransfer).dropEffect = "none";
    };
    this.editor.addEventListener("dragover", this.host.turn.entry(refuseWhileEditing));
    this.editor.addEventListener("drop", this.host.turn.entry(refuseWhileEditing));
    /** @purity non-pure */
    const take = (e: Event) => {
      this._isInputUnheard = true; // Why: An assignment cannot throw, so a save knows of the text whatever comes after it.
      // Why: An input that came without a focus or a beforeinput went into the old text, so it goes with it.
      if (this._catchUpWithBody()) {
        this.host.refreshDirtyMark();
        return;
      }
      this._events.post(isHistoryInput(e as InputEvent) ? "historyApplied" : "textTyped");
      // Spec: 5.7 (5), 11-c.
      // Summary: An input that could not be stopped (a script, an IME in some browsers) shall go back out of #editor while an editor or a cell is open whose commit fails, and the focus goes back there.
      // Why: The two texts cannot both go into the document, and the open one is not in it yet; what was put into #editor goes at once, so the user sees it.
      this.host.offerBlockEdit("inputBesideEditCame", { accept: () => this.setText(this.orchestrator.getBody()) });
      this.host.refreshDirtyMark();
    };
    this.editor.addEventListener("input", this.host.turn.entry(take, () => this._keepUnheardInput()));
    /** @purity non-pure */
    this.editor.addEventListener("focusin", this.host.turn.entry(() => {
      this.host.dispatchBlockEdit("editorFocused");
      this._events.post("textNeeded");
      this._dropOldText();
      this.host.turn.add(() => void this._catchUpWithBody()); // Why: The commit that editorFocused starts changes the body.
    }));
  }

  /**
   * Spec: INV-45 (9).
   * Summary: After an input whose handling threw, the method shall take the text out of #editor again while an editor or a cell is open, and otherwise tell the state machine of it once more.
   * @purity non-pure
   */
  _keepUnheardInput() {
    if (this.host.isEditOpen()) {
      this.setText(this.orchestrator.getBody());
      return;
    }
    if (!this._isInputUnheard) return;
    /** @purity non-pure */
    const tellAgain = this.host.turn.entry(() => {
      if (this._catchUpWithBody() || !this._isInputUnheard) return; // Why: A text typed into an old one goes with it, as in listen().
      this._events.post("textTyped");
      this.host.refreshDirtyMark();
    });
    setTimeout(tellAgain, 0);
  }

  /**
   * Spec: 5.7 (5), INV-30, 11-c.
   * Summary: Before an input into #editor, the method shall commit the editor or the cell that is still open, because its commit at the focus failed, and let the input go on at its place, or stop the input and give the focus back when the commit fails again.
   * Why: An input that comes first would be written over by the commit, or would take the open text's place in the document.
   * @purity non-pure
   */
  _closeEditFirst(e: InputEvent) {
    let before: Pick<HTMLTextAreaElement, "value" | "selectionStart" | "selectionEnd"> | null = null; // Summary: The variable shall hold #editor as it was before the commit, or null when nothing was open.
    /** @purity non-pure */
    const goOn = () => {
      this._judgeInput(e);
      const { value, selectionStart, selectionEnd } = before as NonNullable<typeof before>;
      const change = MarkdownTextOps.changedRange(value, this.editor.value);
      this.editor.setSelectionRange(placeAfterChange(selectionStart, change), placeAfterChange(selectionEnd, change)); // Why: Writing the body moved the caret to the end.
      if (!e.defaultPrevented) this._putInputIn(e);
    };
    /** @purity non-pure */
    const putIn = () => {
      this._events.post("textNeeded");
      this.host.turn.add(goOn);
    };
    /** @purity non-pure */
    const judgeCommit = () => {
      if (!before) this._judgeInput(e);
      else this.host.offerBlockEdit("inputBesideEditCame", { accept: () => e.preventDefault(), left: putIn });
    };
    /** @purity non-pure */
    const remember = () => {
      const { value, selectionStart, selectionEnd } = this.editor;
      before = { value, selectionStart, selectionEnd };
    };
    // Why: The two are apart, because a commit can fail with the editor open or closed.
    this.host.offerBlockEdit("editorFocused", { accept: remember });
    this.host.turn.add(judgeCommit);
  }

  /**
   * Spec: 5.7 (5), 5.7 (6), INV-47.
   * Summary: The method shall stop an input into a #editor that is behind the document, and an Undo or a Redo whose history does not fit its text or that comes while the focus is elsewhere.
   * @purity non-pure
   */
  _judgeInput(e: InputEvent) {
    if (this._dropOldText() || this._catchUpWithBody()) {
      e.preventDefault();
      return;
    }
    if (this._currentTopEditorState === BEHIND) {
      // Why: Input without focus or drag (defensive) would land in old text.
      e.preventDefault();
      this._events.post("textNeeded");
      return;
    }
    if (!isHistoryInput(e)) return;
    if (document.activeElement !== this.editor || STALE_HISTORY_STATES.has(this._currentTopEditorState)) e.preventDefault();
  }

  /**
   * Spec: 5.7 (5).
   * Summary: The method shall do an input at the caret in the browser's place, a text, a line break or a deletion of one character or of the selection.
   * Summary: The method shall stop every other input (a deletion of a word or a line, a word of the browser's spell check), which the user then does again, but leave one without the focus to the browser, because no key or press of the user makes it.
   * Why: When the page writes the field in its beforeinput, browsers drop the input or do it at an old place, and WebKit crashes the page at the deletion of a word, with all unsaved text.
   * @purity non-pure
   */
  _putInputIn(e: InputEvent) {
    if (!e.cancelable || document.activeElement !== this.editor) return;
    e.preventDefault();
    if (e.inputType === "insertReplacementText") return;
    const text = LINE_BREAKS.has(e.inputType) ? "\n" : normalizeLineEndings(e.data ?? "");
    const isSelected = this.editor.selectionStart !== this.editor.selectionEnd;
    const deletion = e.inputType.startsWith("delete") ? DELETIONS[isSelected ? "deleteContentBackward" : e.inputType] : undefined;
    if (text === "" && !deletion) return;
    const value = deletion ? "" : text;
    if (changeByBrowser(deletion ?? "insertText", value)) return;
    const { selectionStart, selectionEnd } = this.editor;
    const [from, to] = deletion && !isSelected ? characterBeside(this.editor.value, selectionStart, deletion) : [selectionStart, selectionEnd];
    if (deletion && from === to) return;
    this.editor.setRangeText(value, from, to, "end");
    this.editor.dispatchEvent(new Event("input", { bubbles: true }));
  }

  /**
   * Spec: INV-47, 11-l.
   * Summary: The method shall note that #editor could not be written after a change of the model.
   * @purity non-pure
   */
  stayBehind() {
    this._events.post("writingFailed");
  }

  /**
   * Spec: INV-45.
   * Summary: The method shall return true when #editor has a change of the user that is not rendered yet.
   * @purity semi-pure-mutable
   */
  isChangedSinceRender(): boolean {
    return this._isInputUnheard || UNRENDERED_STATES.has(this._currentTopEditorState);
  }

  /**
   * Spec: INV-21 (18), INV-22 (2).
   * Summary: The method shall return true when #editor of the start screen holds text that is not blank, which no document has yet.
   * Why: After an error #editor can still show the text of a document that the user let go of, and text() gives none then.
   * @purity semi-pure-mutable
   */
  hasUnopenedText(): boolean {
    return this.orchestrator.isPreRenderState() && this.text().trim() !== "";
  }

  /**
   * Spec: INV-47.
   * Why: Writing a large body into #editor costs a long layout on each commit, so it is written before the user can use #editor (textNeeded), and the system reads the model meanwhile (text).
   * @purity non-pure
   * @param body - the body of a model that a commit, an insert or an undo just changed
   */
  followModel(body: string) {
    const isLargeBody = body.length > CONFIG.edit.editorSyncMaxChars;
    if (!isLargeBody) this._write(body);
    this._events.post("modelChanged", { isLargeBody });
  }

  /**
   * Spec: 5.14.11.
   * Why: Ruling T33: only line endings are normalized and the wrapper is not split again, and the session and its baseline stay.
   * @purity non-pure
   */
  async renderIntoDocument(theme: "light" | "dark") {
    /** @purity non-pure */
    const render = () => {
      const rendering = this.takeIntoModel(theme);
      this.host.showMarkdownView();
      return rendering;
    };
    await this.host.turn.answerAfter(() => this.host.dispatchBlockEdit("fullRenderRequested"), render);
  }

  /**
   * Spec: INV-45 (7).
   * Summary: The method shall make the text of #editor the body of the same document, or throw at once and change nothing, and then go through each step also after one that threw.
   * Why: Ruling T33: only line endings are normalized, and the mark drops here (T32).
   * Why: textRendered comes only when the body has the text, because the next commit writes over a #editor that waits for nothing.
   * Why: An error before that stops the save that asked; one after it is only logged, because the save has the text.
   * @returns the queued render
   * @purity non-pure
   */
  takeIntoModel(theme: "light" | "dark"): Promise<void> {
    this._dropOldText();
    const late = attemptEach([() => this._catchUpWithBody()]); // Why: A text typed into an old one goes with it, so it must not stay in #editor after a save.
    // Spec: INV-45, 11-c.
    // Why: Without a change of the user the body is the text; #editor can be behind it when a commit threw before it followed.
    const isTextTaken = this.isChangedSinceRender();
    const isTextOfBody = isTextTaken || !this._isOlderThanBody();
    const body = normalizeLineEndings(isTextTaken ? this.text() : this.orchestrator.getBody());
    this.orchestrator.takeDocument(this.orchestrator.prepareDocument(body, this.orchestrator.getDocumentId()));
    if (isTextOfBody) this._textRevision = this.orchestrator.getBodyRevision();
    this._isInputUnheard = false;
    let rendering: Promise<void> = Promise.resolve();
    const errors = attemptEach([
      () => this.state.setMarkdownText(body),
      () => this._events.post("textRendered"),
      /** @purity non-pure */
      () => {
        rendering = this.orchestrator.reRender(theme);
      },
      () => this.host.refreshDirtyMark(),
    ]);
    const documentId = this.orchestrator.getDocumentId() ?? 0;
    for (const error of [...late, ...errors]) console.error(`A step of taking in the text of #editor, document ${documentId}, failed:`, errorNameForLog(error));
    return rendering;
  }

  /**
   * Spec: INV-45.
   * @purity non-pure
   */
  renderFirst() {
    if (!this.confirmIntoDocument()) return;
    void this.renderIntoDocument(this.state.currentThemeState);
    this.host.turn.add(() => this.host.toast(CONFIG.messages.edit.editorRenderedFirst));
  }

  /**
   * Spec: INV-33 (0), INV-56, INV-80 (5).
   * Summary: The method shall ask as confirmIntoDocument does before a save or a replace takes the typed text in, and ask nothing when no typed text waits.
   * @returns true to go on
   * @purity non-pure
   */
  confirmTypedText(): boolean {
    this._dropOldText();
    return !this.isChangedSinceRender() || this.confirmIntoDocument();
  }

  /**
   * Spec: INV-55 (6).
   * Summary: When #editor still holds the text of a document that is not there any more, the method shall write the text of the current one into it.
   * Why: #editor is written after the document changed, so an error between the two leaves the old text, and what is typed into it.
   * @purity non-pure
   * @returns true when there was such a text
   */
  _dropOldText(): boolean {
    if (isTextOfDocument("#editor", this._textDocumentId, this.orchestrator.getDocumentId())) return false;
    this.setText(this.orchestrator.getBody());
    return true;
  }

  /**
   * Spec: INV-45 (8).
   * Summary: The method shall tell whether the body changed after #editor was last the same as it, and #editor does not know it.
   * Why: The state behindModel is the one that knows, and a text of the user that waits is newer than the body.
   * @purity semi-pure-mutable
   */
  _isOlderThanBody(): boolean {
    if (this._currentTopEditorState === BEHIND || UNRENDERED_STATES.has(this._currentTopEditorState)) return false;
    return this._textRevision !== this.orchestrator.getBodyRevision();
  }

  /**
   * Spec: INV-45 (8).
   * Summary: When #editor is older than the body, the method shall write the body into it.
   * Why: The notice of a change can be lost by an error, and what is typed into the old text would take the change back.
   * @purity non-pure
   * @returns true when it was older
   */
  _catchUpWithBody(): boolean {
    if (!this._isOlderThanBody()) return false;
    this.setText(this.orchestrator.getBody());
    return true;
  }

  /**
   * Spec: 5.7 (4), INV-80 (5).
   * @purity non-pure
   */
  takeTypedText(theme: "light" | "dark") {
    this._dropOldText();
    if (this.isChangedSinceRender()) void this.takeIntoModel(theme);
  }

  /**
   * Spec: 5.7 (6).
   * Summary: The method shall write the text into #editor, where nothing then waits to be rendered.
   * Why: A system write leaves the browser's undo history of #editor not matching its text, so #editor's own Undo / Redo waits until the user types in #editor again.
   * @purity non-pure
   */
  setText(text: string) {
    this._write(text);
    this._events.post("textWritten");
  }

  /**
   * Spec: INV-81 (4).
   * Summary: The method shall put a pasted text on a line of its own behind the text that the user typed, as an input of the user, and leave the caret where it is.
   * Why: A text that the page writes itself is not in the browser's history, and then Undo and Redo put the typed text in twice (Chromium, WebKit).
   * @purity non-pure
   */
  addPastedText(text: string) {
    const { value } = this.editor;
    const added = (value.endsWith("\n") ? "" : "\n") + normalizeLineEndings(text);
    if (this._addByBrowser(added)) return;
    this.editor.setRangeText(added, value.length, this.editor.value.length, "preserve"); // Why: The user can be typing, and the browser can have put in a part of the text.
    this.editor.dispatchEvent(new Event("input", { bubbles: true }));
  }

  /**
   * Spec: INV-81 (4).
   * Summary: The method shall let the browser put a text behind the text of #editor, put the caret and the focus back, and return false when the browser did not put in all of it.
   * Why: The browser writes only into the field that has the focus, and the user can have left #editor by then.
   * @purity non-pure
   */
  _addByBrowser(added: string): boolean {
    const { value, selectionStart, selectionEnd } = this.editor;
    const focused = document.activeElement;
    if (focused !== this.editor) this.editor.focus({ preventScroll: true });
    this.editor.setSelectionRange(value.length, value.length);
    const isDone = document.activeElement === this.editor && insertByBrowser(added) && this.editor.value === value + added;
    this.editor.setSelectionRange(selectionStart, selectionEnd);
    if (focused !== this.editor) {
      this.editor.blur();
      if (focused instanceof HTMLElement && focused !== document.body) focused.focus({ preventScroll: true });
    }
    return isDone;
  }

  /**
   * Spec: INV-47.
   * Summary: The method shall return the body while #editor is behind it, and otherwise what #editor shows.
   * @purity semi-pure-mutable
   */
  text(): string {
    return this._currentTopEditorState === BEHIND || this._isOlderThanBody() ? this.orchestrator.getBody() : this.editor.value;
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
