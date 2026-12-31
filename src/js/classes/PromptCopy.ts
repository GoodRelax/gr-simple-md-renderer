import { CONFIG } from "../config.ts";
import ModalController from "./ModalController.ts";

/**
 * Spec: SC-17.
 * Summary: The class shall copy the text of the prompt to the clipboard.
 */
export default class PromptCopy {
  declare copyBtn: HTMLButtonElement;
  declare promptText: HTMLTextAreaElement;
  declare promptModal: HTMLElement;
  declare readonly _copyLabel: string | null;
  declare _resetTimer: number | undefined;

  /** @purity non-pure */
  constructor(copyBtn: HTMLButtonElement, promptText: HTMLTextAreaElement, promptModal: HTMLElement) {
    this.copyBtn = copyBtn;
    this.promptText = promptText;
    this.promptModal = promptModal;
    this._copyLabel = copyBtn.textContent;
  }

  /** @purity non-pure */
  listen() {
    /** @purity non-pure */
    this.copyBtn.addEventListener("click", async () => {
      const text = this.promptText.value;
      if (navigator.clipboard) {
        try {
          await navigator.clipboard.writeText(text);
          this.showCopySuccess();
          return;
        } catch {
          // Why: The browser refused the write, so the execCommand fallback below runs.
        }
      }
      this.promptText.select();
      this.promptText.setSelectionRange(0, CONFIG.ui.maxTextSelection);
      try {
        const isCopied = document.execCommand("copy");
        if (isCopied) {
          this.showCopySuccess();
        } else {
          alert(CONFIG.messages.copy.failed);
        }
      } catch {
        alert(CONFIG.messages.copy.blocked);
      }
    });
  }

  /** @purity non-pure */
  fillPromptText() {
    this.promptText.value = CONFIG.messages.prompt.body;
  }

  /** @purity non-pure */
  showCopySuccess() {
    clearTimeout(this._resetTimer);
    this.copyBtn.textContent = CONFIG.messages.prompt.copied;
    /** @purity non-pure */
    this._resetTimer = window.setTimeout(() => {
      this.copyBtn.textContent = this._copyLabel;
      ModalController.hide(this.promptModal);
    }, CONFIG.ui.copyFeedbackDuration);
  }
}
