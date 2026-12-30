import { attemptEach, throwFirst } from "../attemptEach.ts";
import { CONFIG } from "../config.ts";
import { alertUnencodable, textOfEnd } from "../documentNotices.ts";
import { showFullPathLinkToast } from "../domFullPathLinkToast.ts";
import { nextFrame, showActionToast } from "../utils.ts";
import type BlockEditController from "./BlockEditController.ts";
import type CurrentCodeDocument from "./CurrentCodeDocument.ts";
import type HoldMarkdownDocument from "./HoldMarkdownDocument.ts";
import type SaveMarkdownDocument from "./SaveMarkdownDocument.ts";
import type EventTurn from "./EventTurn.ts";
import type { WorkFailed } from "./EventTurn.ts";
import type SaveConflictDialog from "./SaveConflictDialog.ts";
import type { DiskNoticePort, DownloadOffer, EditsToSavePort, MakeFullPathNotice, SaveConfirmPort, SaveOutcomePort, SaveResult } from "../savingPorts.ts";
import type TopEditor from "./TopEditor.ts";

/** Summary: The type shall hold what UIController hands to the page's side of a save. */
type SavingParts = {
  turn: EventTurn;
  documents: HoldMarkdownDocument;
  saveMarkdownDocument: SaveMarkdownDocument;
  blockEdit: BlockEditController;
  currentCodeDocument: CurrentCodeDocument;
  topEditor: TopEditor;
  saveConflict: SaveConflictDialog; // Spec: INV-111.
  isApple: boolean;
  requestSave: () => Promise<void>;
  reload: () => void;
  takeTypedText: (then: () => void) => void;
  writeClipboardNow: (text: string) => boolean;
  writeClipboardAsync: (text: string) => Promise<boolean>;
  refreshDirtyMark: () => void;
  toast: (message: string) => void;
};

/**
 * Spec: 11-e, 5.14.7, INV-105, INV-108, INV-111, INV-112.
 * Summary: The class shall lead the page's side of a save, from the press to what is told about the file.
 */
export default class DocumentSaving implements DiskNoticePort, EditsToSavePort, SaveConfirmPort, SaveOutcomePort {
  declare parts: SavingParts;

  /** @purity non-pure */
  constructor(parts: SavingParts) {
    this.parts = parts;
  }

  // Section: semi-pure-mutable

  /**
   * Spec: INV-105.
   * @purity semi-pure-mutable
   */
  buttonTitle(): string {
    const labels = CONFIG.messages.saveButton;
    const mod = this.parts.isApple ? CONFIG.messages.palette.modifier.apple : CONFIG.messages.palette.modifier.other;
    if (!this._savePathToOffer()) return labels.title(mod);
    return this.parts.documents.isSavedByDownload ? labels.titleWithPathDownload(mod) : labels.titleWithPath(mod);
  }

  /**
   * Spec: INV-105.
   * Why: Only one of the two documents is open at a time.
   * @purity semi-pure-mutable
   */
  _savePathToOffer(): string | null {
    return this.parts.currentCodeDocument.pathToOffer ?? this.parts.documents.pathToOffer;
  }

  /**
   * Spec: INV-44 (8).
   * Summary: The method shall give the text of #editor and that of the open editor of a block, which wait to go into the body.
   * @purity semi-pure-mutable
   */
  openTexts(): string[] {
    return [this.parts.topEditor.text(), this.parts.blockEdit.openText() ?? ""];
  }

  // Section: non-pure

  /**
   * Spec: INV-105.
   * Why: When GRSMD knows the file's full path (the launcher opened it) and the save will ask where, the path goes to the clipboard first, inside the press, so that it can be pasted as the file name with Ctrl+V.
   * @purity non-pure
   */
  saveFromButton(): Promise<void> {
    const path = this._savePathToOffer();
    if (path && !this.parts.writeClipboardNow(path)) void this.parts.writeClipboardAsync(path);
    return this.parts.requestSave();
  }

  /**
   * Spec: 11-e, INV-33.
   * Summary: The method shall run the steps up to the use case call of SaveMarkdownDocument.save synchronously in the press handler.
   * @purity non-pure
   */
  startSave(event: "saveRequested" | "saveAsRequested"): Promise<void> {
    return this.parts.saveMarkdownDocument.save(event, { edits: this, confirm: this, outcomes: this });
  }

  /**
   * Spec: INV-56.
   * Summary: The method shall ask in step (0), when #editor is about to be taken in, and return false when nothing may start.
   * @purity non-pure
   */
  confirmStart(): boolean {
    return this.parts.topEditor.confirmTypedText();
  }

  /** @purity non-pure */
  commitEdits(then: () => void, failed: WorkFailed) {
    this.parts.blockEdit.dispatch("commitRequested", null, () => this.parts.takeTypedText(then), failed);
  }

  /**
   * Spec: INV-116.
   * Summary: The method shall take the open edits into the document as Save as does, for a print.
   * Why: The print calls it from its own asynchronous work, which must not depend on a turn of the queue that runs by chance, so the method is an entry of its own.
   * @returns false when the user keeps the text of #editor out; it rejects when an edit cannot be committed, which then stays open
   * @purity non-pure
   */
  takeEditsIn(): Promise<boolean> {
    /** @purity non-pure */
    return new Promise((settle, refuse) => {
      /** @purity non-pure */
      const fail = (error: unknown) => {
        refuse(error);
        return true;
      };
      // Why: The question comes inside the turn too, because its answer can put the text of the document back into #editor, which queues work.
      /** @purity non-pure */
      this.parts.turn.run(() => {
        if (this.confirmStart()) this.commitEdits(() => settle(true), fail);
        else settle(false);
      });
    });
  }

  /**
   * Spec: INV-108, INV-26, INV-147 (5).
   * @purity non-pure
   */
  offerDownload(offer: DownloadOffer) {
    const messages = CONFIG.messages.edit;
    /** @purity non-pure */
    const download = this.parts.turn.entry(() => {
      offer.start();
      throwFirst(attemptEach([
        () => this.parts.toast(textOfEnd({ event: "downloadStarted", fileName: offer.fileName })),
        () => offer.isMadeUtf8 && this.parts.toast(CONFIG.messages.codeEdit.savedMarkdownUtf8), // Spec: INV-89 (10).
        () => offer.makeFullPathNotice && this._tellFullPathLinks(offer.makeFullPathNotice),
      ]), "the start of a download");
    });
    showActionToast(messages.saveAborted, messages.saveAbortedDownload, download, CONFIG.edit.saveAbortedToastMs);
  }

  /**
   * Spec: INV-89 (11).
   * Summary: The method shall ask whether a save may write over a file whose text could not be read whole.
   * @purity non-pure
   */
  confirmLossyWrite(): boolean {
    return window.confirm(CONFIG.messages.edit.lossyWrite);
  }

  /**
   * Summary: The method shall ask, as the OverwriteConfirmPort, whether to overwrite a file that changed on disk ("changed") or that GRSMD can't read now ("unreadable").
   * Why: the save conflict modal shows the two file times and starts on Cancel.
   * Spec: INV-111 (1) (4).
   * @returns true: Overwrite
   * @purity non-pure
   */
  confirmOverwrite(
    facts: { reason: "changed" | "unreadable"; baselineTime: number | null; diskTime: number | null },
  ): Promise<boolean> {
    return this.parts.saveConflict.ask(facts);
  }

  /**
   * Summary: The method shall tell that the file changed on disk, with a [Reload] button that reloads as the Reload button does, while the document is still the one the toast was shown for.
   * Why: Reload asks first when the document is unsaved (INV-21), so the button never drops edits silently; a press after another document opened, a save or a Reload does nothing, so the toast never reloads a document it was not about.
   * Spec: INV-112 (6).
   * @purity non-pure
   * @param isStillTarget - asked at the press, tells whether the document is still the one the check found changed (TellFileChangedOnDisk)
   */
  notifyDiskChanged(isStillTarget: () => boolean) {
    const m = CONFIG.messages.edit;
    /** @purity non-pure */
    const reload = this.parts.turn.entry(() => {
      if (isStillTarget()) this.parts.reload();
    });
    showActionToast(m.diskChanged, m.diskChangedReload, reload, CONFIG.edit.diskChangedToastMs);
  }

  /**
   * Spec: INV-44 (8).
   * @purity non-pure
   */
  tellUnencodable(encoding: string, lines: readonly number[]) {
    alertUnencodable(encoding, lines);
  }

  /**
   * Spec: 11-e.
   * Summary: The method shall show at once what became of a save.
   * Why: The save settles behind a wait, outside the press, so the method opens a turn of the queue.
   * @purity non-pure
   */
  saveFinished(result: SaveResult) {
    /** @purity non-pure */
    this.parts.turn.run(() => {
      const errors = attemptEach([
        () => result.told && this.parts.toast(textOfEnd(result.told)),
        () => result.isMadeUtf8 && this.parts.toast(CONFIG.messages.codeEdit.savedMarkdownUtf8), // Spec: INV-89 (10).
        () => result.downloadOffer && this.offerDownload(result.downloadOffer), // Spec: INV-108.
        () => result.makeFullPathNotice && this._tellFullPathLinks(result.makeFullPathNotice),
        () => this.parts.refreshDirtyMark(), // Why: A save that failed committed the open edits before it, so the mark may be old then too.
      ]);
      throwFirst(errors, "the end of a save");
    });
  }

  /**
   * Spec: INV-147.
   * Summary: The method shall add the full-path notice after the outcome toast, with the usual toast duration.
   * Why: Counting reads the whole text again, so it waits until the outcome toast is on the screen: a timer that a frame starts runs after the picture of that frame.
   * @purity non-pure
   */
  _tellFullPathLinks(makeNotice: MakeFullPathNotice) {
    /** @purity non-pure */
    const tell = this.parts.turn.entry(() => {
      const notice = makeNotice();
      const isTold = notice !== null && showFullPathLinkToast(notice);
      if (isTold) this.parts.saveMarkdownDocument.noteFullPathLinksTold(notice.documentId, notice.count);
    });
    nextFrame(this.parts.turn.entry(() => void setTimeout(tell)));
  }
}
