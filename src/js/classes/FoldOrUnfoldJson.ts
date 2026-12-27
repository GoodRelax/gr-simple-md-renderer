import { languageOrPlaintext } from "../fileNames.ts";
import { inferIndentUnit } from "../indentText.ts";
import { foldJsonOnce, unfoldJsonOnce } from "../jsonFold.ts";
import type CurrentCodeDocument from "./CurrentCodeDocument.ts";
import type EditCodeText from "./EditCodeText.ts";
import type ShowCodeText from "./ShowCodeText.ts";
import type { CodeNoticePort } from "../codeEditPorts.ts";

/** Summary: The type shall hold what the class works with; defaultIndent is the indent of a text that shows none. */
type FoldParts = {
  currentCodeDocument: CurrentCodeDocument;
  editCodeText: EditCodeText;
  showCodeText: ShowCodeText;
  notices: CodeNoticePort;
  settings: { readonly defaultIndent: string };
};

/**
 * Spec: INV-92.
 * Summary: The class shall fold or unfold one level of a JSON file (NE-21, NE-22): in the editor its text as one undo step, in the view the text shown only.
 */
export default class FoldOrUnfoldJson {
  declare _parts: FoldParts;
  declare _viewUnit: { text: string; generation: number } | null;

  /** @purity non-pure */
  constructor(parts: FoldParts) {
    this._parts = parts;
    this._viewUnit = null; // Summary: The field shall hold the indent unit of an unfold in the view and the generation of its document, inferred once a document (L24), or null before the first one.
  }

  // Section: semi-pure-mutable

  /**
   * Spec: INV-92.
   * Summary: The method shall tell whether the document is a JSON file, the only kind that folds.
   * @purity semi-pure-mutable
   */
  canFold(): boolean {
    return languageOrPlaintext(this._parts.currentCodeDocument.fileName()) === "json";
  }

  // Section: non-pure

  /**
   * Spec: INV-92, INV-86 (4).
   * @purity non-pure
   */
  fold(direction: "fold" | "unfold") {
    const { currentCodeDocument, editCodeText, showCodeText, notices } = this._parts;
    if (!currentCodeDocument.document) return;
    if (!this.canFold()) {
      notices.tell("foldJsonOnly");
      return;
    }
    const source = showCodeText.shownText();
    const result = direction === "fold" ? foldJsonOnce(source) : unfoldJsonOnce(source, this._indentUnit());
    if (result.error) {
      notices.tell("foldInvalid");
      return;
    }
    if (!result.changed) {
      notices.tell(direction === "fold" ? "nothingToFold" : "nothingToUnfold");
      return;
    }
    const caret = editCodeText.caret();
    if (caret === null) showCodeText.showFolded(result.text);
    else editCodeText.replaceText(result.text, Math.min(caret, result.text.length));
  }

  /**
   * Why: An unfold uses the editor's indent unit while editing (it inferred it when editing started), else one inferred once from the document's text, not from the folded text shown (L24).
   * @purity non-pure
   */
  _indentUnit(): string {
    const { currentCodeDocument, editCodeText, settings } = this._parts;
    const editedUnit = editCodeText.indentUnit();
    if (editedUnit !== null) return editedUnit;
    const { generation } = currentCodeDocument;
    if (this._viewUnit?.generation !== generation) {
      this._viewUnit = { text: inferIndentUnit(currentCodeDocument.currentText(), settings.defaultIndent), generation };
    }
    return this._viewUnit.text;
  }
}
