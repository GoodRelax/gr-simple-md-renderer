import { CONFIG } from "../config.ts";
import { isTypingTarget } from "../utils.ts";
import ClipboardLink from "./ClipboardLink.ts";
import type BlockEditController from "./BlockEditController.ts";
import type EditPalette from "./EditPalette.ts";
import type EventTurn from "./EventTurn.ts";
import type { BlockEditTarget } from "../blockEditPorts.ts";

// Spec: INV-69.
// Summary: The constant shall name the values of a link target that must be as they were for the link to go in there.
const LINK_TARGET_KEYS = ["kind", "blockId", "row", "col", "generation", "start", "end"];
/** @purity pure */
const isSameLinkTarget = (a: object, b: object | null) => b !== null && LINK_TARGET_KEYS.every((key) => (a as Record<string, unknown>)[key] === (b as Record<string, unknown>)[key]);

/** Summary: The type shall hold what UIController hands to the clipboard's part of the page. */
type ClipboardParts = {
  turn: EventTurn;
  blockEdit: BlockEditController;
  palette: EditPalette;
  clipboard: () => Clipboard | null;
  offerCopy: (range: BlockEditTarget) => void;
  refreshDirtyMark: () => void;
  updatePaletteStates: () => void;
  toast: (message: string) => void;
};

/**
 * Spec: INV-69, INV-74.
 * Summary: The class shall carry the source of the selected blocks to the clipboard, and a link from it.
 */
export default class BlockClipboard {
  declare parts: ClipboardParts;
  declare isReading: boolean;
  declare _read: number;
  declare _textWaiting: string | null;

  /** @purity non-pure */
  constructor(parts: ClipboardParts) {
    this.parts = parts;
    this.isReading = false; // Summary: The field shall be true while Paste link waits for the clipboard (INV-69).
    this._read = 0; // Summary: The field shall hold the number of the latest clipboard read, the only one that ends the wait.
    this._textWaiting = null; // Summary: The field shall hold a block range's source for the copy event that execCommand fires (INV-74).
  }

  /**
   * Spec: INV-74 (4).
   * Why: Owner ruling 2026-10-25: while blocks are selected in edit mode, every copy writes their source, also one that the browser starts (the context menu, the callout of a phone, the Edit menu of a Mac).
   * Summary: The method shall send such a copy event through 11-c as the key's copy and write its own clipboardData, and give the copy event that writeNow fires the text waiting for it, with nothing read.
   * @purity non-pure
   */
  listen() {
    /** @purity non-pure */
    document.addEventListener(
      "copy",
      this.parts.turn.entry((e) => {
        if (!e.clipboardData) return;
        if (this._textWaiting !== null) {
          e.clipboardData.setData("text/plain", this._textWaiting);
          e.preventDefault();
          this._textWaiting = null; // Why: The text is written, so nothing waits.
          return;
        }
        if (e.defaultPrevented || isTypingTarget(document.activeElement)) return;
        const range = this.parts.blockEdit.readSelectedBlockRange();
        if (range) this.parts.offerCopy({ ...range, copyEvent: e });
      }),
      true,
    );
  }

  /**
   * Spec: INV-74 (4).
   * Summary: In a copy event the method shall put the text into its clipboardData, and otherwise fire one with execCommand("copy"), which listen gives the text (no permission, nothing read).
   * @purity non-pure
   * @param copyEvent - the copy event the browser started, or null
   * @returns true when written
   */
  writeNow(text: string, copyEvent: ClipboardEvent | null = null): boolean {
    if (copyEvent) {
      (copyEvent.clipboardData as DataTransfer).setData("text/plain", text);
      copyEvent.preventDefault();
      return true;
    }
    this._textWaiting = text;
    try {
      if (typeof document.execCommand === "function") document.execCommand("copy");
    } catch {
      // Why: Refused, so the text is still waiting and was not written.
    }
    const isWritten = this._textWaiting === null;
    this._textWaiting = null;
    return isWritten;
  }

  /**
   * Spec: INV-74 (4).
   * @purity non-pure
   * @returns whether it was written
   */
  writeAsync(text: string): Promise<boolean> {
    const clipboard = this.parts.clipboard();
    if (typeof clipboard?.writeText !== "function") return Promise.resolve(false);
    return clipboard.writeText(text).then(
      () => true,
      () => false,
    );
  }

  /**
   * Spec: INV-69.
   * Why: The clipboard is read now, inside the button's pointerup, because the read needs user activation and the browser may ask for its permission.
   * Summary: The method shall note the target now (the open editor or cell, its selection and edit generation) and compare it when the read has ended, and for a changed target, a clipboard without a URL or a refused read change nothing and show a toast.
   * Why: One read at a time, so a press while one waits is ignored (the button is off meanwhile).
   * @purity non-pure
   */
  async pasteLink(): Promise<void> {
    if (this.isReading) return;
    const target = this.parts.blockEdit.linkPasteTarget();
    if (!target) return;
    this.isReading = true;
    const read = ++this._read;
    this.parts.updatePaletteStates();
    let found;
    try {
      found = await ClipboardLink.readUrlAndText(this.parts.clipboard(), ClipboardLink.urlOptions());
    } finally {
      // Why: Only the latest read ends the wait, because an older one, given up when edit mode ended, may settle while a newer one waits.
      /** @purity non-pure */
      this.parts.turn.run(() => {
        if (read !== this._read) return;
        this.isReading = false;
        if (this.parts.palette.isShown()) this.parts.updatePaletteStates();
      });
    }
    /** @purity non-pure */
    this.parts.turn.run(() => {
      if (read !== this._read) return; // Summary: A read that was given up shall end silently.
      if (!found) this.parts.toast(CONFIG.messages.edit.noUrlInClipboard);
      else if (!isSameLinkTarget(target, this.parts.blockEdit.linkPasteTarget())) this.parts.toast(CONFIG.messages.edit.linkTargetChanged);
      else if (this.parts.blockEdit.pasteLink(found.url, found.text)) this.parts.refreshDirtyMark();
      else this.parts.toast(CONFIG.messages.edit.linkNotPastable); // Why: Owner ruling F-R2.
    });
  }

  /**
   * Spec: INV-69.
   * Summary: The method shall free Paste link from a read that never settles (a prompt not answered), whose late answer then changes nothing and shows nothing.
   * @purity non-pure
   */
  endWait() {
    this.isReading = false;
    this._read++;
  }
}
