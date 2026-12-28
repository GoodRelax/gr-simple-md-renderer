import { isTextOfDocument } from "../textOwner.ts";
import { runEditStep } from "../editSteps.ts";
import type CodeDocument from "./CodeDocument.ts";
import type CurrentCodeDocument from "./CurrentCodeDocument.ts";
import type TellColoringDisabled from "./TellColoringDisabled.ts";
import type { CodeEditorPort, CodeNoticePort, CodeTextPort, CreateEditor, EditedTextListener } from "../codeEditPorts.ts";

/** Summary: The type shall hold what the class works with; without createEditor there is no edit mode, and slowEditBytes is the size from which a file is slow to edit (NE-32). */
type EditCodeTextParts = {
  currentCodeDocument: CurrentCodeDocument;
  createEditor: CreateEditor | null;
  screen: CodeTextPort;
  notices: CodeNoticePort;
  tellColoringDisabled: TellColoringDisabled;
  settings: { readonly slowEditBytes: number };
};

/**
 * Spec: INV-55 (6), INV-85, INV-137.
 * Summary: The class shall bring the text of the code editor into the code document, from the start of the editor to its end, and take no text of a document before.
 * Why: The document follows the editor's text at every change, so Save writes it and the unsaved mark follows it.
 */
export default class EditCodeText {
  declare _parts: EditCodeTextParts;
  declare _editor: CodeEditorPort | null;
  declare _editorGeneration: number;
  declare _slowToldGeneration: number | null;

  /** @purity non-pure */
  constructor(parts: EditCodeTextParts) {
    this._parts = parts;
    this._editor = null; // Summary: The field shall hold the editor, made at the first edit, also while it still shows the document before (from CurrentCodeDocument.takeDocument() until its end).
    this._editorGeneration = 0; // Summary: The field shall hold the generation of the document that the editor was started with (INV-55 (6)).
    this._slowToldGeneration = null; // Summary: The field shall hold the generation of the document that the toast of a large file (NE-32) was shown for last, or null for none.
  }

  // Section: semi-pure-mutable

  /** @purity semi-pure-mutable */
  canStart(): boolean {
    return this._parts.currentCodeDocument.document !== null && this._parts.createEditor !== null;
  }

  /**
   * Spec: 5.14.11.
   * Summary: The method shall tell whether an editor is on the screen, of the document of now or of the one before.
   * @purity semi-pure-mutable
   */
  isShown(): boolean {
    return this._editor !== null && this._editor.isActive();
  }

  /**
   * Spec: INV-85, INV-55 (6).
   * Summary: The method shall tell whether the document of now is edited; the editor of a document before does not count.
   * @purity semi-pure-mutable
   */
  isEditing(): boolean {
    return this._ownEditor() !== null;
  }

  /**
   * @purity semi-pure-mutable
   * @returns the text of the open editor, or null when the document is not edited
   */
  editedText(): string | null {
    return this._ownEditor()?.text() ?? null;
  }

  /**
   * Spec: INV-88.
   * @purity semi-pure-mutable
   * @returns whether a step can be undone and redone, or null when the document is not edited
   */
  undoState(): { canUndo: boolean; canRedo: boolean } | null {
    const editor = this._ownEditor();
    return editor && { canUndo: editor.canUndo(), canRedo: editor.canRedo() };
  }

  /**
   * Spec: INV-87.
   * @purity semi-pure-mutable
   * @returns the indent of the edited text, or null when the document is not edited
   */
  indentUnit(): string | null {
    return this._ownEditor()?.indentUnit ?? null;
  }

  /**
   * @purity semi-pure-mutable
   * @returns where the selection of the edited text begins, or null when the document is not edited
   */
  caret(): number | null {
    return this._ownEditor()?.caret() ?? null;
  }

  /**
   * Spec: INV-21, INV-137 (4).
   * Summary: The method shall tell whether the document is unsaved, with the text on the screen.
   * @purity semi-pure-mutable
   * @param isTyping - asked for the mark while typing
   */
  isUnsaved(isTyping = false): boolean {
    return this._parts.currentCodeDocument.isUnsaved(() => this.editedText(), isTyping);
  }

  /** @purity semi-pure-mutable */
  _ownEditor(): CodeEditorPort | null {
    const isOwn = this.isShown() && isTextOfDocument(this._editorGeneration, this._parts.currentCodeDocument.generation);
    return isOwn ? this._editor : null;
  }

  // Section: non-pure

  /**
   * Spec: INV-85 (1), INV-88.
   * Summary: The method shall show the text of the document in the editor, with the undo record of the document, and tell once for a document that it is large.
   * @purity non-pure
   */
  start() {
    const { currentCodeDocument, createEditor, notices, settings, tellColoringDisabled } = this._parts;
    const editedDocument = currentCodeDocument.document as CodeDocument;
    this._editor ??= (createEditor as CreateEditor)(this._createListener());
    this._editorGeneration = currentCodeDocument.generation;
    this._editor.start(editedDocument.text, currentCodeDocument.history);
    // Why: NE-32: a file of slowEditBytes or more (its size now, as the file info shows) gets one toast a document.
    if (this._slowToldGeneration !== currentCodeDocument.generation && editedDocument.fileBytes >= settings.slowEditBytes) {
      this._slowToldGeneration = currentCodeDocument.generation;
      notices.tell("slowEdit");
    }
    tellColoringDisabled.noteGivenUp();
    this._tellNoColors();
  }

  /**
   * Summary: The method shall end the editor that is on the screen, also one of a document before; takeEditedText() keeps its text first.
   * @purity non-pure
   */
  stop() {
    this._editor?.stop();
  }

  /**
   * Spec: 5.14.11.
   * Summary: The method shall let go of the editor of a document before that is still shown after its end, so that the next edit makes a new one.
   * Why: One that could not stop is not started again.
   * @purity non-pure
   */
  forgetStuckEditor() {
    if (this.isShown() && !this.isEditing()) this._editor = null;
  }

  /**
   * Spec: INV-137 (3)(5).
   * Summary: The method shall take the text on the screen into the document when they differ.
   * @purity non-pure
   */
  takeEditedText() {
    const edited = this.editedText();
    if (edited !== null && edited !== this._parts.currentCodeDocument.currentText()) this._takeText(edited);
  }

  /**
   * Spec: INV-88.
   * @purity non-pure
   */
  undo() {
    this._ownEditor()?.undo();
  }

  /**
   * Spec: INV-88.
   * @purity non-pure
   */
  redo() {
    this._ownEditor()?.redo();
  }

  /**
   * Spec: INV-86 (4).
   * Summary: The method shall put another text into the editor as one undo step, with the caret there; Find and the Index follow at the typing pause (N1).
   * @purity non-pure
   */
  replaceText(text: string, caret: number) {
    this._ownEditor()?.setText(text, caret, caret);
  }

  /**
   * Spec: INV-90 (7).
   * Summary: The method shall color the edited text again, and tell when it has no colors.
   * Why: recolor does the pause's work without its onTextSettled, and a text typed over the limit just before may be plain now (INV-86 (2)), so the notice follows it.
   * @purity non-pure
   */
  recolor() {
    this._ownEditor()?.recolor();
    this._tellNoColors();
  }

  /**
   * Why: The editor of a document before tells nothing about this one.
   * @purity non-pure
   */
  _tellNoColors() {
    this._parts.tellColoringDisabled.tellReason(this._ownEditor()?.plainReason ?? null);
  }

  /**
   * Spec: INV-55 (6).
   * Summary: The method shall be the one way of the editor's text into the document, and take no text of a document before.
   * @purity non-pure
   * @returns true when the document took it
   */
  _takeText(text: string): boolean {
    const openedOn = this._editorGeneration;
    const now = this._parts.currentCodeDocument.generation;
    if (!isTextOfDocument(openedOn, now)) {
      console.error(`The text of the code editor was not taken: it is of document ${openedOn}, and document ${now} is there`);
      return false;
    }
    this._parts.currentCodeDocument.updateText(text);
    return true;
  }

  /** @purity non-pure */
  _createListener(): EditedTextListener {
    return {
      /** @purity non-pure */
      onTextChanged: (text) => {
        let isTaken = true;
        /** @purity non-pure */
        const take = () => {
          isTaken = this._takeText(text);
        };
        runEditStep("document", take);
        if (isTaken) runEditStep("mark", () => this._parts.screen.codeTextChanged());
      },
      /** @purity non-pure */
      onTextSettled: () => {
        runEditStep("colors off toast", () => this._tellNoColors());
        runEditStep("settled text", () => this._parts.screen.codeTextSettled());
      },
      /** @purity non-pure */
      onLayoutChanged: () => {
        runEditStep("colors off toast", () => this._tellNoColors());
        runEditStep("layout", () => this._parts.screen.codeLayoutChanged());
      },
      // Spec: INV-148.
      // Why: A measurement does not change the text, the undo record or the search results.
      onAlignmentChanged: () => runEditStep("colors off toast", () => this._tellNoColors()),
    };
  }
}
