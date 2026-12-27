import type CurrentCodeDocument from "./CurrentCodeDocument.ts";
import type EditCodeText from "./EditCodeText.ts";
import type { CodeViewPort } from "../codeEditPorts.ts";

/**
 * Spec: INV-81 (3), INV-91, INV-92 (2).
 * Summary: The class shall decide which text of the code document the code view shows now, and let the view draw it.
 * Why: Folded text is only shown and never the text of the document, so it stays here and no save can write it.
 */
export default class ShowCodeText {
  declare _currentCodeDocument: CurrentCodeDocument;
  declare _editCodeText: EditCodeText;
  declare _view: CodeViewPort;
  declare _folded: { text: string; generation: number } | null;

  /** @purity non-pure */
  constructor(currentCodeDocument: CurrentCodeDocument, editCodeText: EditCodeText, view: CodeViewPort) {
    this._currentCodeDocument = currentCodeDocument;
    this._editCodeText = editCodeText;
    this._view = view;
    this._folded = null; // Summary: The field shall hold the view's text with its JSON folds (INV-92) and the generation of its document, or null when the view shows the document's text.
  }

  // Section: semi-pure-mutable

  /**
   * Spec: INV-91.
   * @purity semi-pure-mutable
   */
  shownText(): string {
    return this._editCodeText.editedText() ?? this._foldedText() ?? this._currentCodeDocument.currentText();
  }

  /**
   * Spec: INV-92.
   * @purity semi-pure-mutable
   * @returns the text of the view with its folds, or null when the view shows the text of the document
   */
  _foldedText(): string | null {
    return this._folded?.generation === this._currentCodeDocument.generation ? this._folded.text : null;
  }

  // Section: non-pure

  /**
   * Why: The end of an edit for a Reload leaves the view empty, so a Reload that fails after it calls this to show the document's text again. An editor that could not be left holds the text itself, and the view would be drawn over it (INV-137 (5)).
   * @purity non-pure
   */
  showDocumentText() {
    if (this._currentCodeDocument.document && !this._editCodeText.isEditing()) this._view.showCodeText(this.shownText(), true);
  }

  /**
   * Spec: INV-81 (3).
   * Summary: When the text to show differs from the text that the view drew, the method shall draw the view again.
   * Why: While the view of a file that was opened waits for highlight.js or its colors, the user can edit the text and leave edit mode, or fold JSON.
   * @param drawn - the text that the view drew
   * @purity non-pure
   */
  showTextOver(drawn: string) {
    const text = this.shownText();
    if (text !== drawn && !this._editCodeText.isEditing()) this._view.showCodeText(text, this._foldedText() === null);
  }

  /**
   * Spec: INV-92.
   * Summary: The method shall show a text with other folds, and change no document.
   * @purity non-pure
   */
  showFolded(text: string) {
    this._folded = { text, generation: this._currentCodeDocument.generation };
    this._view.showCodeText(text, false);
  }

  /**
   * Spec: 11-h.
   * Summary: The method shall draw the text of the document after an edit.
   * Why: The text of the editor is in the document by then (EditCodeText.takeEditedText), and the text of a document before is not shown (INV-55 (6)).
   * @purity non-pure
   */
  draw() {
    this._view.showCodeText(this._currentCodeDocument.currentText(), true);
  }

  /**
   * Spec: INV-92.
   * @purity non-pure
   */
  dropFolds() {
    this._folded = null;
  }
}
