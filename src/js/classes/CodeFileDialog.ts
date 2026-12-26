import ModalController from "./ModalController.ts";
import QuestionReplaced from "./QuestionReplaced.ts";
import { TEXT_ENCODINGS, countLineEndings, detectBom, hasMixedLineEndings, readAs } from "../textEncoding.ts";
import { sampleOfText } from "../textSample.ts";
import { singleLineEnding } from "./CodeDocument.ts";
import type { CONFIG } from "../config.ts";

type OpenAnswer = { encoding: string; lineEndingMode: "\r\n" | "\n" | "\r" | "keep" };

type OpenPending = {
  bytes: Uint8Array;
  counts: { crlf: number; lf: number; cr: number } | null;
  asksLineEnding: boolean;
  resolve: (answer: OpenAnswer | null) => void;
  reject: (error: QuestionReplaced) => void;
  answer: OpenAnswer | null;
};

type SavePending = { resolve: (answer: "original" | "utf-8" | null) => void; answer: "original" | "utf-8" | null };

/**
 * Spec: INV-89, INV-90, INV-19.
 * Summary: When a question closes without an answer button (Cancel, Esc, a click outside), the dialog shall answer null.
 * Why: File content may hold HTML, so it reaches the page as textContent only (INV-19).
 */
export default class CodeFileDialog {
  declare _messages: typeof CONFIG.messages.codeEdit;
  declare _sampleLines: number;
  declare _open: {
    modal: HTMLElement;
    fileName: HTMLElement;
    encodingBox: HTMLElement;
    encoding: HTMLSelectElement;
    bom: HTMLElement;
    preview: HTMLElement;
    lineCounts: HTMLElement;
    mixedNote: HTMLElement;
    unifyCrlf: HTMLElement;
    unifyLf: HTMLElement;
    keep: HTMLElement;
    openBtn: HTMLElement;
    cancel: HTMLElement;
  };
  declare _save: {
    modal: HTMLElement;
    question: HTMLElement;
    original: HTMLElement;
    utf8: HTMLElement;
    cancel: HTMLElement;
  };
  declare _opening: OpenPending | null;
  declare _saving: SavePending | null;

  /**
   * @purity non-pure
   * @param openModal - #codeOpenModal
   * @param saveModal - #codeSaveModal
   * @param messages - CONFIG.messages.codeEdit
   * @param sampleLines - CONFIG.codeEdit.sampleLines
   */
  constructor(openModal: HTMLElement, saveModal: HTMLElement, messages: typeof CONFIG.messages.codeEdit, sampleLines: number) {
    this._messages = messages;
    this._sampleLines = sampleLines;
    /**
     * @purity semi-pure-immutable
     * @returns non-null: every id named here is in src/index.html
     */
    const find = (modal: HTMLElement, id: string): HTMLElement => modal.querySelector(`#${id}`) as HTMLElement;
    this._open = {
      modal: openModal,
      fileName: find(openModal, "codeOpenFileName"),
      encodingBox: find(openModal, "codeOpenEncodingBox"),
      encoding: find(openModal, "codeOpenEncoding") as HTMLSelectElement,
      bom: find(openModal, "codeOpenBom"),
      preview: find(openModal, "codeOpenPreview"),
      lineCounts: find(openModal, "codeOpenLineCounts"),
      mixedNote: find(openModal, "codeOpenMixedNote"),
      unifyCrlf: find(openModal, "codeOpenCrlfBtn"),
      unifyLf: find(openModal, "codeOpenLfBtn"),
      keep: find(openModal, "codeOpenKeepBtn"),
      openBtn: find(openModal, "codeOpenBtn"),
      cancel: find(openModal, "codeOpenCancelBtn"),
    };
    this._save = {
      modal: saveModal,
      question: find(saveModal, "codeSaveQuestion"),
      original: find(saveModal, "codeSaveOriginalBtn"),
      utf8: find(saveModal, "codeSaveUtf8Btn"),
      cancel: find(saveModal, "codeSaveCancelBtn"),
    };
    this._opening = null; // Summary: The field shall hold {bytes, counts, resolve, reject, answer} while the open dialog is shown.
    this._saving = null; // Summary: The field shall hold {resolve, answer} while the save question is shown.
    this._fillEncodings();
    this._wireOpen();
    this._wireSave();
  }

  // Section: semi-pure-immutable: private

  /** @purity semi-pure-immutable */
  _encodingName(encoding: string): string {
    return (this._messages.encodingNames as Record<string, string>)[encoding] ?? encoding;
  }

  // Section: non-pure

  /**
   * Spec: INV-89.
   * Summary: The method shall show the encoding part only when the bytes are not valid UTF-8, and the three line ending buttons only when the endings are mixed (else one Open button).
   * @purity non-pure
   * @param a.decoded - decodeFileBytes
   * @param a.asksLineEnding - false for a Markdown file, whose line endings no user chooses (INV-44)
   * @returns null: canceled
   * @throws {QuestionReplaced} another question took the dialog
   */
  askOpen({ fileName, bytes, decoded, asksLineEnding = true }: {
    fileName: string;
    bytes: Uint8Array;
    decoded: { text: string; encoding: string; hasBom: boolean; valid: boolean };
    asksLineEnding?: boolean;
  }): Promise<{ encoding: string; lineEndingMode: "\r\n" | "\n" | "\r" | "keep" } | null> {
    this._opening?.reject(new QuestionReplaced());
    const o = this._open;
    o.fileName.textContent = fileName;
    o.encodingBox.hidden = decoded.valid;
    o.encoding.value = decoded.encoding;
    /** @purity non-pure */
    const asked: Promise<OpenAnswer | null> = new Promise((resolve, reject) => {
      this._opening = { bytes, counts: null, asksLineEnding, resolve, reject, answer: null };
    });
    this._showEncoding(decoded.encoding);
    ModalController.show(o.modal);
    (o.openBtn.hidden ? o.keep : o.openBtn).focus();
    return asked;
  }

  /**
   * Spec: INV-89 (3).
   * Summary: The method shall close the open question of a file that no longer comes, with the answer null.
   * @purity non-pure
   */
  closeOpen() {
    if (this._opening) ModalController.hide(this._open.modal);
  }

  /**
   * @purity non-pure
   * @param encoding - the document's encoding
   * @returns null: canceled
   */
  askSaveEncoding(encoding: string): Promise<"original" | "utf-8" | null> {
    const name = this._encodingName(encoding);
    return this._askSave(this._messages.saveQuestion(name), this._messages.saveOriginal(name), this._encodingName("utf-8"));
  }

  /**
   * @purity non-pure
   * @param encoding - the encoding chosen
   * @param lines - the 1-based lines, listed
   * @returns true: save in UTF-8
   */
  askSaveUtf8(encoding: string, lines: string): Promise<boolean> {
    const question = this._messages.unencodableAsk(this._encodingName(encoding), lines);
    return this._askSave(question, null, this._messages.saveInUtf8).then((answer) => answer === "utf-8");
  }

  // Section: non-pure: private

  /** @purity non-pure */
  _askSave(question: string, original: string | null, utf8: string): Promise<"original" | "utf-8" | null> {
    this._settle(this._saving);
    const s = this._save;
    s.question.textContent = question;
    s.original.hidden = original === null;
    s.original.textContent = original ?? "";
    s.utf8.textContent = utf8;
    /** @purity non-pure */
    const asked: Promise<"original" | "utf-8" | null> = new Promise((resolve) => {
      this._saving = { resolve, answer: null };
    });
    ModalController.show(s.modal);
    (original === null ? s.utf8 : s.original).focus();
    return asked;
  }

  /**
   * @purity non-pure
   */
  _fillEncodings() {
    const select = this._open.encoding;
    select.textContent = "";
    for (const encoding of TEXT_ENCODINGS) {
      const option = document.createElement("option");
      option.value = encoding;
      option.textContent = this._encodingName(encoding);
      select.appendChild(option);
    }
  }

  /**
   * @purity non-pure
   */
  _wireOpen() {
    const o = this._open;
    ModalController.setupModal(o.modal, [o.cancel], () => this._finish("_opening"));
    o.unifyCrlf.addEventListener("click", () => this._answerOpen("\r\n"));
    o.unifyLf.addEventListener("click", () => this._answerOpen("\n"));
    o.keep.addEventListener("click", () => this._answerOpen("keep"));
    /** @purity non-pure */
    o.openBtn.addEventListener("click", () => {
      if (this._opening) this._answerOpen(singleLineEnding(this._opening.counts as { crlf: number; lf: number; cr: number }));
    });
    /** @purity non-pure */
    o.encoding.addEventListener("change", () => {
      if (this._opening) this._showEncoding(o.encoding.value);
    });
  }

  /**
   * @purity non-pure
   */
  _wireSave() {
    const s = this._save;
    ModalController.setupModal(s.modal, [s.cancel], () => this._finish("_saving"));
    s.original.addEventListener("click", () => this._answer(this._saving, s.modal, "original"));
    s.utf8.addEventListener("click", () => this._answer(this._saving, s.modal, "utf-8"));
  }

  /**
   * @purity non-pure
   * @param text - the bytes decoded in that encoding
   */
  _showEncoding(encoding: string) {
    const o = this._open;
    const opening = this._opening as OpenPending;
    const counts = countLineEndings(readAs(opening.bytes, encoding).text);
    const mixed = opening.asksLineEnding && hasMixedLineEndings(counts);
    opening.counts = counts;
    o.bom.textContent = this._messages.bom(detectBom(opening.bytes) === encoding);
    o.preview.textContent = sampleOfText(opening.bytes, encoding, this._sampleLines);
    o.lineCounts.textContent = this._messages.lineEndingCounts(counts);
    o.mixedNote.hidden = !mixed;
    o.unifyCrlf.hidden = !mixed;
    o.unifyLf.hidden = !mixed;
    o.keep.hidden = !mixed;
    o.openBtn.hidden = mixed;
  }

  /** @purity non-pure */
  _answerOpen(lineEndingMode: "\r\n" | "\n" | "\r" | "keep") {
    this._answer(this._opening, this._open.modal, { encoding: this._open.encoding.value, lineEndingMode });
  }

  /**
   * Why: Closing the modal settles the question, so the answer is recorded first.
   * @purity non-pure
   */
  _answer(pending: OpenPending | SavePending | null, modal: HTMLElement, answer: unknown) {
    if (!pending) return;
    (pending as { answer: unknown }).answer = answer;
    ModalController.hide(modal);
  }

  /**
   * Summary: When the modal closed, the method shall give its question the recorded answer, or null.
   * @purity non-pure
   */
  _finish(key: "_opening" | "_saving") {
    const pending = this[key];
    this[key] = null;
    this._settle(pending);
  }

  /** @purity non-pure */
  _settle(pending: OpenPending | SavePending | null) {
    if (pending) (pending.resolve as (answer: unknown) => void)(pending.answer);
  }
}
