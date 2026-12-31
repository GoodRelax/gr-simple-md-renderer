import ModalController from "./ModalController.ts";
import { formatDateTime } from "../textTransforms.ts";
import type { CONFIG } from "../config.ts";

type ConflictMessages = typeof CONFIG.messages.edit.saveConflict;

/**
 * Summary: The modal shall ask whether to overwrite a file that another app or tab changed, or that GRSMD can't read now.
 * Why: a modal of its own shows a title, the two file times and named buttons, which window.confirm cannot (owner ruling JGQA F3 = a); the focus starts on Cancel, so Enter alone does not overwrite.
 * Spec: INV-111 (1) (4).
 */
export default class SaveConflictDialog {
  declare _messages: ConflictMessages;
  declare _el: {
    modal: HTMLElement;
    title: HTMLElement;
    body: HTMLElement;
    baselineTime: HTMLElement;
    diskTime: HTMLElement;
    overwrite: HTMLElement;
    cancel: HTMLElement;
  };
  declare _pending: { resolve: (answer: boolean) => void; answer: boolean } | null;

  /**
   * @purity non-pure
   * @param modal - #saveConflictModal
   * @param messages - CONFIG.messages.edit.saveConflict
   */
  constructor(modal: HTMLElement, messages: ConflictMessages) {
    this._messages = messages;
    const find: (id: string) => HTMLElement = (id) => modal.querySelector(`#${id}`) as HTMLElement;
    this._el = {
      modal,
      title: find("saveConflictTitle"),
      body: find("saveConflictBody"),
      baselineTime: find("saveConflictBaselineTime"),
      diskTime: find("saveConflictDiskTime"),
      overwrite: find("saveConflictOverwriteBtn"),
      cancel: find("saveConflictCancelBtn"),
    };
    this._pending = null; // Summary: The field shall hold the {resolve, answer} while the modal is shown, else null.
    ModalController.setupModal(modal, [this._el.cancel], () => this._finish());
    /** @purity non-pure */
    this._el.overwrite.addEventListener("click", () => {
      if (!this._pending) return;
      this._pending.answer = true;
      ModalController.hide(modal);
    });
  }

  // Section: semi-pure-immutable

  /**
   * Summary: The method shall return a file time as shown in the modal, or the word for unknown.
   * @purity semi-pure-immutable
   */
  _time(ms: number | null): string {
    return typeof ms === "number" ? formatDateTime(ms) : this._messages.unknownTime;
  }

  // Section: non-pure

  /**
   * Summary: The method shall show the modal and settle with the answer: true for Overwrite, false for Cancel, Esc or a click outside.
   * Why: a question still open is settled with false first, so no save waits forever.
   * Spec: INV-111 (1) (4).
   * @purity non-pure
   * @param facts.baselineTime - ms; null: unknown
   * @param facts.diskTime - ms; null: unknown
   */
  ask(
    { reason, baselineTime, diskTime }: { reason: "changed" | "unreadable"; baselineTime: number | null; diskTime: number | null },
  ): Promise<boolean> {
    this._settle(this._pending);
    const m = this._messages;
    const e = this._el;
    const unreadable = reason === "unreadable";
    e.title.textContent = unreadable ? m.unreadableTitle : m.changedTitle;
    e.body.textContent = unreadable ? m.unreadableBody : m.changedBody;
    e.baselineTime.textContent = m.baselineTime(this._time(baselineTime));
    e.diskTime.textContent = m.diskTime(this._time(diskTime));
    /** @purity non-pure */
    const asked: Promise<boolean> = new Promise((resolve) => {
      this._pending = { resolve, answer: false };
    });
    ModalController.show(e.modal);
    e.cancel.focus();
    return asked;
  }

  /**
   * Summary: When the modal closed, the method shall give the question its recorded answer (false unless Overwrite was pressed).
   * @purity non-pure
   */
  _finish() {
    const pending = this._pending;
    this._pending = null;
    this._settle(pending);
  }

  /** @purity non-pure */
  _settle(pending: { resolve: (answer: boolean) => void; answer: boolean } | null) {
    if (pending) pending.resolve(pending.answer);
  }
}
