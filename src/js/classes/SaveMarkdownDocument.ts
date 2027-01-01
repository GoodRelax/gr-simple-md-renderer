import DocumentLocation from "./DocumentLocation.ts";
import { loneSurrogateLines, utf8BytesOf } from "../textEncoding.ts";
import { errorNameForLog } from "../textTransforms.ts";
import type HoldMarkdownDocument from "./HoldMarkdownDocument.ts";
import type { OpenedDocument } from "./HoldMarkdownDocument.ts";
import DocumentSession from "./DocumentSession.ts";
import type MarkdownBody from "./MarkdownBody.ts";
import type RunOneSave from "./RunOneSave.ts";
import type { SaveStart } from "./RunOneSave.ts";
import type TellFullPathLinks from "./TellFullPathLinks.ts";
import { confirmLossySave } from "./WriteDocumentFile.ts";
import type WriteDocumentFile from "./WriteDocumentFile.ts";
import type { EditsToSavePort, SaveAccess, SaveConfirmPort, SaveOutcomePort, SaveResult, ToldOutcome, WriteOutcome, WrittenFile } from "../savingPorts.ts";

/** Summary: The type shall be what one save asks of the outside: the edits that wait, the questions, and what is told. */
export type SavePorts = { edits: EditsToSavePort; confirm: SaveConfirmPort; outcomes: SaveOutcomePort };

/** Summary: The type shall hold what a save takes of the document in the press; access is null until the way to the file is open. */
type MarkdownSource = {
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
const toldOf = (source: MarkdownSource, outcome: ToldOutcome<TextContent>): Pick<SaveResult, "told" | "isMadeUtf8"> => {
  if (outcome.event === "writeFailed") return { told: outcome };
  return { told: { event: outcome.event, fileName: outcome.event === "fileWritten" ? outcome.written.fileName : outcome.fileName }, ...madeUtf8(source) };
};

/**
 * Spec: 5.14.7, 11-e, INV-24, INV-33, INV-54, INV-55, INV-56.
 * Summary: The class shall lead the save of the Markdown document from the press to what the document takes of the written file.
 * Why: It never touches the UI: the questions, the open edits and what is told go through the ports that each save brings.
 */
export default class SaveMarkdownDocument {
  declare _documents: HoldMarkdownDocument;
  declare _writeDocumentFile: WriteDocumentFile;
  declare _oneSave: RunOneSave;
  declare _body: Pick<MarkdownBody, "getBody" | "getDocumentId">;
  declare _tellFullPathLinks: TellFullPathLinks;

  /**
   * @purity non-pure
   * @param documents - holds the document to save
   * @param deps.oneSave - shared with the code document (SaveCodeDocument)
   * @param deps.body - the text to save, and the session that it belongs to
   */
  constructor(
    documents: HoldMarkdownDocument,
    { writeDocumentFile, oneSave, body, tellFullPathLinks }: {
      writeDocumentFile: WriteDocumentFile;
      oneSave: RunOneSave;
      body: Pick<MarkdownBody, "getBody" | "getDocumentId">;
      tellFullPathLinks: TellFullPathLinks;
    },
  ) {
    this._documents = documents;
    this._writeDocumentFile = writeDocumentFile;
    this._oneSave = oneSave;
    this._body = body;
    this._tellFullPathLinks = tellFullPathLinks;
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
   *   saveFinished), or at once when it was not started (ignored or
   *   canceled by confirmStart); saveFinished is not called then
   */
  save(event: SaveStart, ports: SavePorts): Promise<void> {
    const { session } = this._documents;
    if (!session || !this._oneSave.dispatch(event)) return Promise.resolve();
    const source: MarkdownSource = { session, saveTarget: this._documents.location, fileName: this._documents.fileName(), bodyText: "", access: null };
    /** @purity non-pure */
    return new Promise((settle) => {
      /** @purity non-pure */
      const fail = (error: unknown) => {
        this._endFailed(source, ports, error);
        settle();
        return true;
      };
      /** @purity non-pure */
      const write = () => {
        if (this._body.getDocumentId() !== this._documents.session?.documentId) {
          fail(new Error("The body belongs to another document"));
          return;
        }
        source.session = this._documents.session as DocumentSession; // Why: The answer to the question about a lossy file made a new one.
        source.bodyText = this._body.getBody();
        const unwritable = loneSurrogateLines(source.bodyText);
        if (unwritable.length > 0) {
          this._oneSave.dispatch("saveCanceled"); // Why: The commit itself can make such a character, after the access started, whose answer nobody reads then.
          ports.outcomes.tellUnencodable("utf-8", unwritable);
          settle();
          return;
        }
        const access = source.access ?? this._startAccess(event, source);
        this._oneSave.dispatch("editsCommitted");
        settle(this._write(source, access, ports));
      };
      try {
        if (!ports.edits.confirmStart() || !this._mayWriteLossy(event, ports)) {
          this._oneSave.dispatch("saveCanceled");
          settle();
          return;
        }
        const isDoubtful = [this._body.getBody(), ...ports.edits.openTexts()].some((text) => loneSurrogateLines(text).length > 0);
        if (!isDoubtful) source.access = this._startAccess(event, source);
        ports.edits.commitEdits(write, fail);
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
  _finishSave(source: MarkdownSource, outcome: WriteOutcome<TextContent>): SaveResult | null {
    const taken = outcome.event === "fileWritten" ? this._documentOfWritten(source, outcome.written) : null;
    if (!this._oneSave.dispatch(outcome.event)) return null;
    const session = this._documents.session;
    const isCurrent = session !== null && source.session.documentId === session.documentId;
    const isApplied = taken !== null && isCurrent;
    if (isApplied) this._documents.takeDocument(taken);
    const hasUnansweredWrite = outcome.event === "writeFailed" && outcome.reason === "writeUnanswered";
    if (isCurrent && hasUnansweredWrite) {
      this._documents.takeDocument({ session: new DocumentSession({ ...session, hasUnansweredWrite: true }), location: this._documents.location });
    }
    if (outcome.event !== "saveCanceled") return { isApplied, ...toldOf(source, outcome) };
    const { downloadOffer } = outcome;
    return { isApplied, told: null, ...(downloadOffer ? { downloadOffer: { ...downloadOffer, ...madeUtf8(source) } } : {}) };
  }

  /**
   * Spec: INV-89 (11).
   * Summary: Before the first Save over a file that could not be read whole, the method shall ask once, inside the press.
   * Why: With only a path from the launcher, the user can still choose the original file in the save dialog.
   * @purity non-pure
   * @returns false: nothing is written
   */
  _mayWriteLossy(event: SaveStart, ports: SavePorts): boolean {
    const { session } = this._documents;
    if (!session) return true;
    const ownFile = this._documents.location?.fileHandle ?? null;
    return confirmLossySave(
      session.isLossy,
      this._writeDocumentFile.canReplaceFile(ownFile, event === "saveAsRequested"),
      ports.confirm,
      () => this._documents.takeDocument({ session: session.withLossAccepted(), location: this._documents.location }),
    );
  }

  /** @purity non-pure */
  _startAccess(event: SaveStart, { saveTarget, fileName }: MarkdownSource): SaveAccess {
    return this._writeDocumentFile.startAccess(saveTarget?.fileHandle ?? null, event === "saveAsRequested", { fileName, kind: "markdown" });
  }

  /**
   * Spec: 11-e, INV-24.
   * @purity non-pure
   */
  async _write(source: MarkdownSource, access: SaveAccess, ports: SavePorts): Promise<void> {
    const { session, bodyText, fileName } = source;
    let outcome;
    try {
      outcome = await this._writeDocumentFile.execute({
        access,
        fileName,
        fileToRecognize: null, // Why: The document takes the file that was written, whichever it is, so nothing has to know the one of before.
        diskBase: { baselineBytes: session.baselineFileBytes, baselineTime: session.baselineLastModified },
        contentFor: () => ({ data: session.toFileText(bodyText) }),
        confirmer: ports.confirm,
      });
    } catch (error) {
      this._endFailed(source, ports, error);
      return;
    }
    this._end(source, outcome, ports.outcomes);
  }

  /**
   * Spec: 11-e, INV-24, CON-03.
   * @purity non-pure
   */
  _endFailed(source: MarkdownSource, ports: SavePorts, error: unknown) {
    const { documentId } = source.session;
    try {
      console.error(`Saving document ${documentId} failed:`, errorNameForLog(error));
    } finally {
      this._end(source, { event: "writeFailed", reason: "failed" }, ports.outcomes);
    }
  }

  /**
   * Spec: 11-e, INV-54.
   * Why: A save that stays "writing" makes every later Save do nothing without a word, so an error in its end ends it too, with the message of what became of the file.
   * Why: A console that something else on the page replaced can throw, so the state ends before the log is written, and the end is told after it in any case.
   * @purity non-pure
   */
  _end(source: MarkdownSource, outcome: WriteOutcome<TextContent>, outcomes: SaveOutcomePort) {
    let result: SaveResult | null = null;
    try {
      result = this._finishSave(source, outcome);
    } catch (error) {
      this._oneSave.dispatch("writeFailed"); // Why: The error can come before the state ended, and a state that ended ignores the event.
      result = { isApplied: false, ...(outcome.event === "saveCanceled" ? { told: null } : toldOf(source, outcome)) };
      const documentId = this._documents.session?.documentId ?? 0;
      console.error(`Ending the save of document ${documentId} failed:`, errorNameForLog(error));
    } finally {
      if (result) outcomes.saveFinished(this._withFullPathNotice(source, result));
    }
  }

  /**
   * Spec: INV-147.
   * Summary: The method shall add how to make the notice to a save that wrote the file, and to a download that is started or offered.
   * Why: The offered download uses the saved snapshot even if the user edits or opens a document before taking the offer.
   * @purity non-pure
   */
  _withFullPathNotice({ session: { documentId }, bodyText }: MarkdownSource, result: SaveResult): SaveResult {
    const { told, downloadOffer } = result;
    const makeFullPathNotice = () => this._tellFullPathLinks.makeNoticeOfSave(documentId, bodyText);
    if (downloadOffer) return { ...result, downloadOffer: { ...downloadOffer, makeFullPathNotice } };
    if (!told || told.event === "writeFailed") return result;
    return { ...result, makeFullPathNotice };
  }

  /** Spec: INV-147 (4). @purity non-pure */
  noteFullPathLinksTold(documentId: number, count: number): void {
    this._tellFullPathLinks.noteTold(documentId, count);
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
