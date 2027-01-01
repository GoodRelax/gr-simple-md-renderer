import type CurrentCodeDocument from "./CurrentCodeDocument.ts";
import type EditCodeText from "./EditCodeText.ts";
import type HoldMarkdownDocument from "./HoldMarkdownDocument.ts";
import type MarkdownBody from "./MarkdownBody.ts";
import type { TopEditorTextPort, UncommittedTextPort } from "../savingPorts.ts";

/** Summary: The type shall hold where text can stand beside the Markdown document: its body, the code document, the open edit and #editor. */
export type TextPlaces = {
  body: Pick<MarkdownBody, "getBody">;
  currentCodeDocument: Pick<CurrentCodeDocument, "fileHandle">;
  editCodeText: Pick<EditCodeText, "isUnsaved">;
  openEdit: UncommittedTextPort;
  topEditor: TopEditorTextPort;
};

/**
 * Spec: INV-21, INV-22, INV-50, 11-e.
 * Summary: The class shall answer whether there is text now that no file holds.
 * Why: Both answers are worked out on each question and never stored, so no missed event can hide text that the user would lose.
 */
export default class CheckUnsavedText {
  declare _documents: HoldMarkdownDocument;
  declare _places: TextPlaces;

  /** @purity non-pure */
  constructor(documents: HoldMarkdownDocument, places: TextPlaces) {
    this._documents = documents;
    this._places = places;
  }

  // Section: semi-pure-mutable

  /**
   * Spec: 11-e.
   * Summary: The method shall derive unsaved each time, because it is never stored (glossary).
   * @purity semi-pure-mutable
   * @param isCodeTyping - the mark of a key typed in the code editor
   */
  isUnsaved(isCodeTyping = false): boolean {
    // Spec: SC-27.
    // Why: A key typed in the code document must stay fast, so the texts are not compared on each key (G10).
    if (this._places.editCodeText.isUnsaved(isCodeTyping)) return true;
    if (!this._documents.hasSession()) return false;
    return (
      this._documents.isBodyChanged(this._places.body.getBody()) ||
      this._places.openEdit.hasUncommittedChange() ||
      this._places.topEditor.isChangedSinceRender()
    );
  }

  /**
   * Spec: INV-21 (18)(19), INV-22, INV-150 (4), 5.33.
   * Why: A dispatched write can replace the file before the answer arrives. The risk matters when leaving the page even while the ordinary unsaved mark stays unchanged.
   * @purity semi-pure-mutable
   */
  hasTextToLose(): boolean {
    const file = this._documents.location?.fileHandle ?? this._places.currentCodeDocument.fileHandle;
    if (file?.hasUnconfirmedWrite) return true;
    return this.isUnsaved() || this._hasTextInNoFile() || this._places.topEditor.hasUnopenedText();
  }

  /**
   * Spec: INV-21 (19).
   * @purity semi-pure-mutable
   */
  _hasTextInNoFile(): boolean {
    return this._documents.isInNoFile() && this._places.body.getBody().trim() !== "";
  }
}
