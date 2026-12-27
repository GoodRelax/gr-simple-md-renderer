import type EditCodeText from "./EditCodeText.ts";
import type HoldMarkdownDocument from "./HoldMarkdownDocument.ts";
import type MarkdownBody from "./MarkdownBody.ts";
import type { TopEditorTextPort, UncommittedTextPort } from "../savingPorts.ts";

/** Summary: The type shall hold where text can stand beside the Markdown document: its body, the code document, the open edit and #editor. */
export type TextPlaces = {
  body: Pick<MarkdownBody, "getBody">;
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
   * Spec: INV-21 (18)(19), INV-22 (2)(3).
   * Summary: The method shall return true when the user can lose text now: unsaved changes, text of a document that no file holds, or text of the initial state that is not a document yet.
   * Why: The last two show no unsaved mark: the palette says "not saved" of the one, and there is no document to save for the other. So every question before a loss asks this method, not isUnsaved.
   * @purity semi-pure-mutable
   */
  hasTextToLose(): boolean {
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
