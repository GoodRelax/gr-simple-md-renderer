import DocumentLocation from "./DocumentLocation.ts";
import { loneSurrogateLines, utf8BytesOf } from "../textEncoding.ts";
import { errorNameForLog } from "../textTransforms.ts";
import type HoldMarkdownDocument from "./HoldMarkdownDocument.ts";
import type { OpenedDocument } from "./HoldMarkdownDocument.ts";
import type DocumentSession from "./DocumentSession.ts";
import type RunOneSave from "./RunOneSave.ts";
import type { SaveEnd, SaveStart } from "./RunOneSave.ts";
import type WriteDocumentFile from "./WriteDocumentFile.ts";
import type { DownloadOffer, EditMessages, OverwriteConfirmPort, SaveAccess, WriteOutcome, WrittenFile } from "../savingPorts.ts";

export type SaveSteps = {
  confirmStart: () => boolean;
  confirmLossyWrite: () => boolean;
  /** Summary: The step shall go on with then when the open edits are in the document, or with failed when they could not go in. */
  commitEdits: (then: () => void, failed: (error: unknown) => boolean) => void;
  getBody: () => string;
  /** Summary: The step shall give the body and what waits to go into it. */
  textsToSave: () => string[];
  /** Summary: The step shall tell that nothing was written, because UTF-8 has no bytes for a character of these lines (1-based). */
  tellUnwritable: (lines: number[]) => void;
  /** Summary: The step shall tell which session the body belongs to. */
  getDocumentId: () => number | null;
  confirmer: OverwriteConfirmPort;
  onFinished: (result: SaveResult) => void;
};

/** Summary: The type shall be what became of a save: isApplied tells that the document took what was written as its base, message is the toast, or null, and isMadeUtf8 tells that a file read in another encoding was written in UTF-8. */
export type SaveResult = {
  isApplied: boolean;
  message: string | null;
  downloadOffer?: DownloadOffer;
  isMadeUtf8?: boolean;
};

/** Summary: The type shall hold what a save takes of the document in the press; access is null until the way to the file is open. */
export type MarkdownSource = {
  session: DocumentSession;
  saveTarget: DocumentLocation | null;
  fileName: string;
  bodyText: string;
  access: SaveAccess | null;
};

type TextContent = { data: string };

/**
 * Spec: INV-44, INV-89 (10).
 * Summary: The function shall tell that a file read in another encoding goes out in UTF-8.
 * @purity pure
 */
const madeUtf8 = ({ session }: MarkdownSource): { isMadeUtf8?: true } => (session.fileEncoding === "utf-8" ? {} : { isMadeUtf8: true });

/**
 * Summary: The function shall return what is told of a save that was not canceled.
 * @purity pure
 */
const toldOf = (source: MarkdownSource, event: SaveEnd, message: string) => ({ message, ...(event === "writeFailed" ? {} : madeUtf8(source)) });

/**
 * Spec: 5.14.7, 11-e, INV-24, INV-33, INV-54, INV-55, INV-56.
 * Summary: The class shall lead the save of the Markdown document from the press to what the document takes of the written file.
 * Why: It never touches the UI: the UI steps of a save (confirm, commit, toasts) are called back through SaveSteps.
 */
export default class SaveMarkdownDocument {
  declare _documents: HoldMarkdownDocument;
  declare _writeDocumentFile: WriteDocumentFile;
  declare _oneSave: RunOneSave;
  declare _messages: EditMessages;

  /**
   * @purity non-pure
   * @param documents - holds the document to save
   * @param deps.oneSave - shared with the code document (CodeEditController)
   * @param deps.messages - CONFIG.messages.edit
   */
  constructor(documents: HoldMarkdownDocument, { writeDocumentFile, oneSave, messages }: { writeDocumentFile: WriteDocumentFile; oneSave: RunOneSave; messages: EditMessages }) {
    this._documents = documents;
    this._writeDocumentFile = writeDocumentFile;
    this._oneSave = oneSave;
    this._messages = messages;
  }

  // Section: non-pure

  /**
   * Spec: INV-33, INV-56, 11-e.
   * Summary: The method shall ask, start the access to the file, have the open edits taken in, and then read and write the text, in the INV-33 order and within the press until the use case awaits (a download starts inside the use case), and ignore a press while a save goes on or without a session.
   * Why: A step that throws ends the save as failed, with its toast, because a save that stops without a word looks like a written file.
   * Why: A body of another session would go into the wrong file (INV-55), so such a save writes nothing and ends as failed too.
   * Why: The save dialog can empty the file it gives, so a text that UTF-8 may not hold (a lone surrogate) is taken in and looked at before the access starts, still within the press (INV-44 (8)).
   * @purity non-pure
   * @returns settles when the save has finished (after
   *   steps.onFinished), or at once when it was not started (ignored or
   *   canceled by confirmStart); onFinished is not called then
   */
  save(event: SaveStart, steps: SaveSteps): Promise<void> {
    const { session } = this._documents;
    if (!session || !this._oneSave.dispatch(event)) return Promise.resolve();
    const source: MarkdownSource = { session, saveTarget: this._documents.location, fileName: this._documents.fileName(), bodyText: "", access: null };
    /** @purity non-pure */
    return new Promise((settle) => {
      /** @purity non-pure */
      const fail = (error: unknown) => {
        this._endFailed(source, steps, error);
        settle();
        return true;
      };
      /** @purity non-pure */
      const write = () => {
        if (steps.getDocumentId() !== this._documents.session?.documentId) {
          fail(new Error("The body belongs to another document"));
          return;
        }
        source.session = this._documents.session as DocumentSession; // Why: The answer to the question about a lossy file made a new one.
        source.bodyText = steps.getBody();
        const unwritable = loneSurrogateLines(source.bodyText);
        if (unwritable.length > 0) {
          this._ignoreAccess(source); // Why: The commit itself can make such a character, after the access started.
          this._oneSave.dispatch("saveCanceled");
          steps.tellUnwritable(unwritable);
          settle();
          return;
        }
        const access = source.access ?? this._startAccess(event, source);
        source.access = access; // Why: A save that fails later leaves the answer unread, whenever the access started.
        this._oneSave.dispatch("editsCommitted");
        settle(this._write(source, access, steps));
      };
      try {
        if (!steps.confirmStart() || !this._mayWriteLossy(event, steps)) {
          this._oneSave.dispatch("saveCanceled");
          settle();
          return;
        }
        const isDoubtful = steps.textsToSave().some((text) => loneSurrogateLines(text).length > 0);
        if (!isDoubtful) source.access = this._startAccess(event, source);
        steps.commitEdits(write, fail);
      } catch (error) {
        fail(error);
      }
    });
  }

  /**
   * Spec: 11-e, INV-24, INV-54.
   * Summary: The method shall end the state of the save, and let the document take what was written only when it is the document the save started from.
   * @purity non-pure
   * @returns null when the state has no cell for the event
   */
  finishSave(source: MarkdownSource, outcome: WriteOutcome<TextContent>): SaveResult | null {
    const taken = outcome.event === "fileWritten" ? this._documentOfWritten(source, outcome.written) : null;
    if (!this._oneSave.dispatch(outcome.event)) return null;
    const isApplied = taken !== null && source.session.documentId === this._documents.session?.documentId;
    if (isApplied) this._documents.takeDocument(taken);
    if (outcome.event !== "saveCanceled") return { isApplied, ...toldOf(source, outcome.event, outcome.message) };
    const { downloadOffer } = outcome;
    return { isApplied, message: null, ...(downloadOffer ? { downloadOffer: { ...downloadOffer, ...madeUtf8(source) } } : {}) };
  }

  /**
   * Spec: INV-89 (11).
   * Summary: Before the first Save over a file that could not be read whole, the method shall ask once, inside the press.
   * Why: A document from the launcher has no handle, but the user can choose its own file in the save dialog, so it asks too; a download writes a new file, so it does not.
   * @purity non-pure
   * @returns false: nothing is written
   */
  _mayWriteLossy(event: SaveStart, steps: SaveSteps): boolean {
    const { session } = this._documents;
    if (!session?.isLossy || !this._writeDocumentFile.canReplaceFile(event === "saveAsRequested")) return true;
    if (!steps.confirmLossyWrite()) return false;
    this._documents.takeDocument({ session: session.withLossAccepted(), location: this._documents.location });
    return true;
  }

  /** @purity non-pure */
  _startAccess(event: SaveStart, { saveTarget, fileName }: MarkdownSource): SaveAccess {
    return this._writeDocumentFile.startAccess((saveTarget?.fileHandle ?? null) as FileSystemFileHandle | null, event === "saveAsRequested", { fileName });
  }

  /**
   * Spec: 11-e, INV-24.
   * @purity non-pure
   */
  async _write(source: MarkdownSource, access: SaveAccess, steps: SaveSteps): Promise<void> {
    const { session, bodyText, fileName } = source;
    let outcome;
    try {
      outcome = await this._writeDocumentFile.execute({
        access,
        fileName,
        fileToRecognize: null, // Why: The document takes the file that was written, whichever it is, so nothing has to know the one of before.
        diskBase: { baselineBytes: session.baselineFileBytes, baselineTime: session.baselineLastModified },
        contentFor: () => ({ data: session.toFileText(bodyText) }),
        confirmer: steps.confirmer,
      });
    } catch (error) {
      this._endFailed(source, steps, error);
      return;
    }
    this._end(source, outcome, steps);
  }

  /**
   * Spec: 11-e, INV-24, CON-03.
   * @purity non-pure
   */
  _endFailed(source: MarkdownSource, steps: SaveSteps, error: unknown) {
    const { documentId } = source.session;
    console.error(`Saving document ${documentId} failed:`, errorNameForLog(error));
    this._ignoreAccess(source);
    this._end(source, { event: "writeFailed", message: this._messages.saveFailed }, steps);
  }

  /** @purity non-pure */
  _ignoreAccess({ access }: MarkdownSource) {
    if (access) this._writeDocumentFile.ignoreAccess(access);
  }

  /**
   * Spec: 11-e, INV-54.
   * Why: A save that stays "writing" makes every later Save do nothing without a word, so an error in its end ends it too, with the message of what became of the file.
   * @purity non-pure
   */
  _end(source: MarkdownSource, outcome: WriteOutcome<TextContent>, steps: SaveSteps) {
    let result: SaveResult | null;
    try {
      result = this.finishSave(source, outcome);
    } catch (error) {
      const documentId = this._documents.session?.documentId ?? 0;
      console.error(`Ending the save of document ${documentId} failed:`, errorNameForLog(error));
      if (this._oneSave.isSaving()) this._oneSave.dispatch("writeFailed");
      result = { isApplied: false, ...(outcome.event === "saveCanceled" ? { message: null } : toldOf(source, outcome.event, outcome.message)) };
    }
    if (result) steps.onFinished(result);
  }

  /**
   * Spec: INV-24, 11-e.
   * Summary: The method shall return the document of the save with the written file as its target, and the written text and bytes as its base.
   * Why: The file is written already, so an error here must not tell that the save failed: the document only stays unsaved.
   * Why: Each step takes more, and what the last good one took stays: nothing of the file, then its bytes, then the body too. With the bytes of before, the next save would tell the user that another app wrote the file (INV-24 (2)).
   * @purity non-pure
   */
  _documentOfWritten({ session, saveTarget, bodyText }: MarkdownSource, { fileHandle, fileName, isRecognized, content, lastModified }: WrittenFile<TextContent>): OpenedDocument {
    const taken: OpenedDocument = { session, location: isRecognized ? saveTarget : new DocumentLocation(fileName, fileHandle) };
    try {
      taken.session = session.withUnknownFile();
      const fileBytes = utf8BytesOf(content.data);
      taken.session = session.withWrittenFile(lastModified, fileBytes);
      taken.session = session.withSaved(bodyText, lastModified, fileBytes);
    } catch (error) {
      const { documentId } = session;
      console.error(`Taking the written text of document ${documentId} as the base failed:`, errorNameForLog(error));
    }
    return taken;
  }
}
