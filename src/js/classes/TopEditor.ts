import { CONFIG } from "../config.ts";
import { normalizeLineEndings } from "../textTransforms.ts";
import type ApplicationState from "./ApplicationState.ts";
import type RendererOrchestrator from "./RendererOrchestrator.ts";

/** Summary: UIController shall give the top box these functions of the other parts of the page. */
type TopEditorHost = {
  isBlockEditing: () => boolean;
  dispatchBlockEdit: (event: "editorFocused" | "fullRenderRequested") => void;
  refreshDirtyMark: () => void;
  showMarkdownView: () => void;
  toast: (message: string) => void;
};

/** @purity pure */
function isHistoryInput(e: InputEvent): boolean {
  return e.inputType === "historyUndo" || e.inputType === "historyRedo";
}

/**
 * Spec: 5.7, INV-45, INV-47, INV-56.
 * Summary: The class shall keep the text of the top box (#editor) and the body of the document the same.
 */
export default class TopEditor {
  declare editor: HTMLTextAreaElement;
  declare orchestrator: RendererOrchestrator;
  declare state: ApplicationState;
  declare host: TopEditorHost;
  declare _isChangedSinceRender: boolean;
  declare _isHistoryStale: boolean;
  declare _isTextStale: boolean;

  /**
   * @param editor - #editor
   * @purity non-pure
   */
  constructor(editor: HTMLTextAreaElement, orchestrator: RendererOrchestrator, state: ApplicationState, host: TopEditorHost) {
    this.editor = editor;
    this.orchestrator = orchestrator;
    this.state = state;
    this.host = host;
    this._isChangedSinceRender = false; // Spec: INV-45.
    this._isHistoryStale = false; // Summary: The field shall be true when #editor's undo history is stale after a system write (5.7 (6)).
    this._isTextStale = false; // Summary: The field shall be true when #editor is not yet given the body after a large commit (INV-47).
  }

  /**
   * Spec: 5.7 (2), 5.7 (5), 5.7 (6), INV-45.
   * Summary: The method shall mark unrendered changes on #editor input, and commit an open block editor when a focus moves into #editor (editorFocused).
   * Why: The browser's Undo / Redo can act on #editor while the focus is elsewhere (Chromium sends historyUndo to the last edited textarea), so the block editor's undo history is kept away from #editor, and only an Undo / Redo typed in #editor itself may change it, and only after the user's own input since the last system write.
   * @purity non-pure
   */
  listen() {
    /** @purity non-pure */
    this.editor.addEventListener("beforeinput", (e) => {
      if (this._isTextStale) {
        // Why: Input without focus or drag (defensive) would land in old text.
        e.preventDefault();
        this._syncText();
        return;
      }
      if (!isHistoryInput(e)) return;
      if (document.activeElement !== this.editor || this._isHistoryStale) e.preventDefault();
    });
    /** @purity non-pure */
    this.editor.addEventListener("dragenter", () => this._syncText());
    /** @purity non-pure */
    this.editor.addEventListener("input", (e) => {
      if (!isHistoryInput(e)) this._isHistoryStale = false;
      this._isChangedSinceRender = true;
      this.host.refreshDirtyMark();
    });
    /** @purity non-pure */
    this.editor.addEventListener("focusin", () => {
      if (this.host.isBlockEditing()) this.host.dispatchBlockEdit("editorFocused");
      this._syncText(); // Spec: INV-47.
    });
  }

  /**
   * Spec: INV-45.
   * Summary: The method shall return true when #editor has a change of the user that is not rendered yet.
   * @purity semi-pure-mutable
   */
  isChangedSinceRender(): boolean {
    return this._isChangedSinceRender;
  }

  /**
   * Spec: INV-45.
   * @purity non-pure
   */
  markRendered() {
    this._isChangedSinceRender = false;
  }

  /**
   * Spec: INV-47.
   * @purity non-pure
   * @param body - the body of a model that a commit, an insert or an undo just changed
   */
  followModel(body: string) {
    if (body.length > CONFIG.edit.editorSyncMaxChars) {
      // Why: #editor is written before the user can use it (_syncText), and the system reads the model meanwhile (text).
      this._isTextStale = true;
    } else {
      this.setText(body);
    }
    this._isChangedSinceRender = false;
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
    this.state.setMarkdownText(normalizeLineEndings(this.text()));
    this._isChangedSinceRender = false;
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
    this.renderIntoDocument(this.state.currentTheme);
    this.host.toast(CONFIG.messages.edit.editorRenderedFirst);
  }

  /**
   * Spec: 5.7 (6).
   * Why: A system write leaves the browser's undo history of #editor not matching its text, so #editor's own Undo / Redo waits until the user types in #editor again.
   * @purity non-pure
   */
  setText(text: string) {
    this.editor.value = text;
    this._isHistoryStale = true;
    this._isTextStale = false;
  }

  /**
   * Spec: INV-47.
   * Summary: The method shall return the body while a large commit has not been written into #editor yet, and otherwise what #editor shows.
   * @purity semi-pure-mutable
   */
  text(): string {
    return this._isTextStale ? this.orchestrator.getBody() : this.editor.value;
  }

  /**
   * Spec: INV-47.
   * @purity non-pure
   */
  _syncText() {
    if (this._isTextStale) this.setText(this.orchestrator.getBody());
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
    this._isChangedSinceRender = false;
    this.host.refreshDirtyMark();
    return false;
  }
}
