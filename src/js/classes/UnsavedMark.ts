import { CONFIG } from "../config.ts";
import { nextFrame } from "../utils.ts";
import type BlockEditController from "./BlockEditController.ts";
import type CurrentCodeDocument from "./CurrentCodeDocument.ts";
import type EditCodeText from "./EditCodeText.ts";
import type HoldMarkdownDocument from "./HoldMarkdownDocument.ts";
import type EditPalette from "./EditPalette.ts";
import type EventTurn from "./EventTurn.ts";
import type { DrawingSide } from "../drawingSide.ts";
import type TopEditor from "./TopEditor.ts";

/** Summary: The type shall hold what UIController hands to the unsaved mark. */
type MarkedParts = {
  turn: EventTurn;
  documents: HoldMarkdownDocument;
  drawing: Pick<DrawingSide, "body">;
  blockEdit: BlockEditController;
  currentCodeDocument: CurrentCodeDocument;
  editCodeText: EditCodeText;
  topEditor: TopEditor;
  palette: EditPalette;
  buttonStates: () => Record<string, boolean | string | null>;
};

/**
 * Spec: INV-50, INV-51, 5.15.5, 3.3.
 * Summary: The class shall make the unsaved mark and the palette's buttons follow the document, once at the end of an operation.
 */
export default class UnsavedMark {
  declare parts: MarkedParts;
  declare _askedMark: "exact" | "typing" | null;
  declare _isButtonUpdateAsked: boolean;
  declare _isFrameAsked: boolean;
  declare _baseTitle: string;

  /** @purity non-pure */
  constructor(parts: MarkedParts) {
    this.parts = parts;
    this._askedMark = null; // Summary: The field shall hold how the unsaved mark is to show at the end of this operation, exact or as for a key typed in the code editor, or null.
    this._isButtonUpdateAsked = false; // Summary: The field shall be true when the button states are to show at the end of this operation.
    this._isFrameAsked = false; // Summary: The field shall be true while a frame is asked for (INV-51).
    this._baseTitle = document.title;
  }

  // Section: semi-pure-mutable

  /**
   * Spec: 11-e.
   * Summary: The method shall derive unsaved each time, because it is never stored (glossary).
   * @purity semi-pure-mutable
   * @param isCodeTyping - the mark of a key typed in the code editor
   */
  isDirty(isCodeTyping = false): boolean {
    // Spec: SC-27.
    // Why: A key typed in the code document must stay fast, so the texts are not compared on each key (G10).
    if (this.parts.editCodeText.isUnsaved(isCodeTyping)) return true;
    if (!this.parts.documents.hasSession()) return false;
    return (
      this.parts.documents.isBodyChanged(this.parts.drawing.body.getBody()) ||
      this.parts.blockEdit.hasUncommittedChange() ||
      this.parts.topEditor.isChangedSinceRender()
    );
  }

  /**
   * Spec: INV-21 (18)(19), INV-22 (2)(3).
   * Summary: The method shall return true when the user can lose text now: unsaved changes, text of a document that no file holds, or text of the initial state that is not a document yet.
   * Why: The last two show no unsaved mark: the palette says "not saved" of the one, and there is no document to save for the other.
   * @purity semi-pure-mutable
   */
  hasTextToLose(): boolean {
    return this.isDirty() || this._hasTextInNoFile() || this.parts.topEditor.hasUnopenedText();
  }

  /**
   * Spec: INV-21 (19).
   * @purity semi-pure-mutable
   */
  _hasTextInNoFile(): boolean {
    return this.parts.documents.isInNoFile() && this.parts.drawing.body.getBody().trim() !== "";
  }

  // Section: non-pure

  /**
   * Spec: INV-50, 5.15.5, 3.3.
   * Summary: The method shall ask for the unsaved mark and the button states, which show once at the end of the operation, or the buttons in the next frame (deferButtonStates).
   * Why: In the middle of an operation the open cell or editor is closed for a moment, and its states would disable the openers and close an open popover (K-1).
   * @purity non-pure
   * @param options -
   *   isCodeTyping: a key typed in the code editor (exact when typing stops)
   */
  askMark(options: { deferButtonStates?: boolean; isCodeTyping?: boolean } = {}) {
    if (this._askedMark !== "exact") this._askedMark = options.isCodeTyping ? "typing" : "exact";
    if (options.deferButtonStates) this.askButtonsNextFrame();
    else this._isButtonUpdateAsked = true;
  }

  /**
   * Spec: 3.3, INV-50, 5.15.5, 11-f.
   * Summary: The method shall show the unsaved mark and the button states that the operation asked for (the end listener of the queue).
   * @purity non-pure
   */
  showAsked() {
    const mark = this._askedMark;
    const hasButtons = this._isButtonUpdateAsked;
    this._askedMark = null;
    this._isButtonUpdateAsked = false;
    if (mark) this._showDirtyMark(mark === "typing");
    if (hasButtons) this.parts.palette.setButtonStates(this.parts.buttonStates());
  }

  /**
   * Spec: 5.15.5, 3.3.
   * Summary: The method shall ask for the button states, which show once at the end of the operation.
   * @purity non-pure
   */
  askButtons() {
    this._isButtonUpdateAsked = true;
  }

  /**
   * Spec: INV-51.
   * Why: Several selection changes in one frame need only one update.
   * @purity non-pure
   */
  askButtonsNextFrame() {
    if (this._isFrameAsked) return;
    this._isFrameAsked = true;
    /** @purity non-pure */
    nextFrame(this.parts.turn.entry(() => {
      this._isFrameAsked = false;
      if (this.parts.palette.isShown()) this.askButtons();
    }));
  }

  /**
   * Spec: INV-50.
   * Summary: The method shall put no file name in the title, and call a document that no file holds yet "not saved" in the palette.
   * @purity non-pure
   */
  _showDirtyMark(isCodeTyping: boolean) {
    const dirty = this.isDirty(isCodeTyping);
    document.title = dirty ? CONFIG.edit.titleUnsavedPrefix + this._baseTitle : this._baseTitle;
    const m = CONFIG.messages.edit;
    const { documents } = this.parts;
    const name = documents.fileName();
    let status = "";
    if (documents.hasSession()) {
      const statusUnchanged = documents.location ? m.statusSaved : m.statusNoFile;
      status = dirty ? m.statusUnsaved(name) : statusUnchanged(name);
    }
    else if (this.parts.currentCodeDocument.document) {
      const codeName = this.parts.currentCodeDocument.fileName();
      status = dirty ? m.statusUnsaved(codeName) : m.statusSaved(codeName);
    }
    this.parts.palette.setStatusText(status);
    this.parts.palette.setUnsaved(dirty);
  }
}
