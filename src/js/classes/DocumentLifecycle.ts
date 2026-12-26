import DocumentSession from "./DocumentSession.ts";
import DocumentLocation from "./DocumentLocation.ts";
import { loneSurrogateLines } from "../textEncoding.ts";
import { errorNameForLog } from "../textTransforms.ts";
import type { LoadedMarkdown } from "./DocumentSession.ts";
import type RunOneSave from "./RunOneSave.ts";
import type { SaveOperationState, SaveStart } from "./RunOneSave.ts";
import type SaveDocument from "./SaveDocument.ts";
import type SaveDocumentAs from "./SaveDocumentAs.ts";
import type { DiskTarget, DownloadOffer, EditMessages, FileAccessPort, OverwriteConfirmPort, SaveOutcome, SaveRequest } from "../savingPorts.ts";
import { outcomeOf } from "../saveOutcomes.ts";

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

/** Summary: The type shall hold the session and the target of a new document, made before it takes the place of the current one. */
export type OpenedDocument = { session: DocumentSession; location: DocumentLocation | null };

export type ReloadTarget = { location: DocumentLocation; session: DocumentSession | null };

export type SaveResult = {
  isApplied: boolean;
  message: string | null;
  downloadOffer?: DownloadOffer;
  isMadeUtf8?: boolean;
};

// Spec: 11-e.
const SAVE_EVENT_BY_STATUS = Object.freeze({
  saved: "fileWritten",
  downloadStarted: "downloadStarted",
  failed: "writeFailed",
  canceled: "saveCanceled",
});

/**
 * Spec: 5.14.11, 11-e, INV-55, INV-56, INV-21.
 * Why: It never touches the UI: the UI steps of a save (confirm, commit, toasts)
 * are called back through SaveSteps, and the caller asks the questions of INV-21 itself.
 * Summary: SaveResult.isApplied shall tell that the outcome replaced the current session (refresh the unsaved mark), message is the toast, or null, and isMadeUtf8 tells that a file read in another encoding was written in UTF-8.
 */
export default class DocumentLifecycle {
  declare fileAccess: FileAccessPort;
  declare saveDocument: SaveDocument;
  declare saveDocumentAs: SaveDocumentAs;
  declare _oneSave: RunOneSave;
  declare _messages: EditMessages;
  declare _defaultFileName: string;
  declare _session: DocumentSession | null;
  declare _location: DocumentLocation | null;
  declare _nextDocumentId: number;

  /**
   * @purity non-pure
   * @param deps.oneSave - shared with the code document (CodeEditController)
   * @param deps.messages - CONFIG.messages.edit
   * @param deps.defaultFileName - CONFIG.edit.defaultFileName
   */
  constructor(fileAccess: FileAccessPort, { saveDocument, saveDocumentAs, oneSave, messages, defaultFileName }: {
    saveDocument: SaveDocument;
    saveDocumentAs: SaveDocumentAs;
    oneSave: RunOneSave;
    messages: EditMessages;
    defaultFileName: string;
  }) {
    this.fileAccess = fileAccess;
    this.saveDocument = saveDocument;
    this.saveDocumentAs = saveDocumentAs;
    this._oneSave = oneSave;
    this._messages = messages;
    this._defaultFileName = defaultFileName;
    this._session = null;
    this._location = null;
    this._nextDocumentId = 1;
  }

  // Section: semi-pure-mutable

  /** @purity semi-pure-mutable */
  get session(): DocumentSession | null {
    return this._session;
  }

  /** @purity semi-pure-mutable */
  get location(): DocumentLocation | null {
    return this._location;
  }

  /**
   * Spec: INV-105.
   * Summary: The property shall give a path only for a file the launcher opened, until it is saved to a file (a new location with a file handle and no full path), while a download keeps the location and so the path.
   * @purity semi-pure-mutable
   */
  get pathToOffer(): string | null {
    return this._location?.fullPath ?? null;
  }

  /**
   * Spec: INV-26, INV-105 (3).
   * Why: There is no API to write a chosen file in Firefox, so saving is a download for the Markdown and the code documents alike.
   * @purity semi-pure-mutable
   */
  get isSavedByDownload(): boolean {
    return !this.fileAccess.canWriteInPlace();
  }

  /** @purity semi-pure-mutable */
  get currentSaveOperationState(): SaveOperationState {
    return this._oneSave.currentSaveOperationState;
  }

  /** @purity semi-pure-mutable */
  hasSession(): boolean {
    return this._session !== null;
  }

  /**
   * Spec: INV-21 (19).
   * Summary: The method shall return true for a document that came from no file and that no save has written yet.
   * Why: A download is no such save, because nobody tells whether the user kept the file (INV-26).
   * @purity semi-pure-mutable
   */
  isInNoFile(): boolean {
    return this._session !== null && this._location === null;
  }

  /**
   * Summary: The method shall return false without a session.
   * @purity semi-pure-mutable
   */
  isBodyChanged(bodyText: string): boolean {
    return this._session !== null && this._session.isBodyChanged(bodyText);
  }

  /** @purity semi-pure-mutable */
  fileName(): string {
    return this._location?.fileName ?? this._defaultFileName;
  }

  /**
   * Spec: INV-54.
   * @purity semi-pure-mutable
   */
  isSaving(): boolean {
    return this._oneSave.isSaving();
  }

  // Section: semi-pure-mutable: document rebuilt (5.14.11)

  /**
   * Spec: INV-21.
   * Summary: The method shall note the save target and the current session before the read, and return null when there is no file handle.
   * @purity semi-pure-mutable
   */
  reloadTarget(): ReloadTarget | null {
    const saveTarget = this._location;
    if (!saveTarget || !saveTarget.fileHandle) return null;
    return { location: saveTarget, session: this._session };
  }

  /**
   * Spec: INV-21.
   * Why: Another drop, Reload, paste, Clear or save may have finished while
   * the file was read (a save makes a new session), so the caller calls it synchronously right after the read
   * settles, in the same step as the replace.
   * @purity semi-pure-mutable
   */
  isStale(target: ReloadTarget): boolean {
    return this._location !== target.location || this._session !== target.session;
  }

  /**
   * Summary: The method shall return what the check on the return to the tab reads, the file handle and the baseline bytes of the document, or null.
   * Why: a save in progress and a document without a handle or baseline bytes are not checked.
   * Spec: INV-112 (1).
   * @purity semi-pure-mutable
   */
  diskCheckTarget(): DiskTarget | null {
    if (this.isSaving()) return null;
    const fileHandle = (this._location?.fileHandle ?? null) as FileSystemFileHandle | null;
    const baselineBytes = this._session?.baselineFileBytes ?? null;
    if (!fileHandle || !baselineBytes) return null;
    return { fileHandle, baselineBytes };
  }

  // Section: non-pure

  /**
   * Spec: 11-e, INV-54.
   * Summary: The method shall ask for another document in the place of this one (replaceRequested).
   * Why: One question is enough, because the Markdown and the code document share the state of the save (RunOneSave).
   * @purity non-pure
   * @returns true when a save goes on, so the document stays
   */
  rejectReplace(): boolean {
    return this._oneSave.dispatch("replaceRequested");
  }

  // Section: non-pure: document rebuilt (5.14.11)

  /**
   * Summary: The method shall make the session of a dropped .md file, with the file's name and handle as the target, and change nothing yet (takeDocument).
   * Why: The handle is kept so that the next save dialog starts in its folder (INV-79), and the bytes read are kept as the baseline of the check before a save (INV-111).
   * Spec: 5.14.11, INV-79, INV-111.
   * @purity non-pure
   * @param fullPath - from the launcher (INV-105)
   */
  documentOfFile(loaded: LoadedMarkdown, fileName: string, fileHandle: FileSystemFileHandle | null, fullPath: string | null = null): OpenedDocument {
    return {
      session: DocumentSession.fromFile(loaded, this._newDocumentId()),
      location: new DocumentLocation(fileName, fileHandle, fullPath),
    };
  }

  /**
   * Spec: 5.14.11, INV-55.
   * Summary: The method shall make the opened document the current one, or leave none (null: Clear, or a non-.md drop).
   * Why: The caller changes the body right beside it, so the two must change together; both lines only assign, so nothing can throw between them.
   * @purity non-pure
   */
  takeDocument(next: OpenedDocument | null) {
    this._session = next?.session ?? null;
    this._location = next?.location ?? null;
  }

  /**
   * Spec: INV-79.
   * Summary: The method shall note the file of the current document, so that the next save dialog starts in its folder.
   * @purity non-pure
   */
  noteFile() {
    this.fileAccess.noteFile((this._location?.fileHandle ?? null) as FileSystemFileHandle | null);
  }

  /**
   * Summary: The method shall read the target's file: its bytes and its time.
   * Why: the promise of the file access is returned as it is (no await here), so the caller's await settles in the same microtask as the read itself.
   * Spec: INV-21, INV-111.
   * @purity non-pure
   * @param target - from reloadTarget()
   * @param check - before the content is read (INV-18 on Reload)
   */
  readFile(
    target: { location: DocumentLocation },
    check?: (file: File) => void,
  ): Promise<{ bytes: Uint8Array; lastModified: number }> {
    return this.fileAccess.readFile(target.location.fileHandle as FileSystemFileHandle, check);
  }

  /**
   * Summary: The method shall make the session of the file read by readFile (BOM, line ending and baseline bytes read again) with the same target, and change nothing yet (takeDocument).
   * Spec: 5.14.11, INV-111.
   * @purity non-pure
   */
  documentOfReload(loaded: LoadedMarkdown): OpenedDocument {
    return { session: DocumentSession.fromFile(loaded, this._newDocumentId()), location: this._location };
  }

  /**
   * Summary: On a paste, a render from #editor in the initial state, or an empty document (""), the method shall make a session with no target, and change nothing yet (takeDocument).
   * @purity non-pure
   * @param bodyText - LF body, wrapper already removed
   */
  documentOfPaste(bodyText: string): OpenedDocument {
    return { session: DocumentSession.fromPastedText(bodyText, this._newDocumentId()), location: null };
  }

  // Section: non-pure: save (11-e)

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
    if (!this._session || !this._oneSave.dispatch(event)) return Promise.resolve();
    const saveTarget = this._location ?? new DocumentLocation(this._defaultFileName, null);
    const request: SaveRequest = { session: this._session, location: saveTarget, bodyText: "", permissionOrPicker: null, confirmer: steps.confirmer };
    /** @purity non-pure */
    return new Promise((settle) => {
      /** @purity non-pure */
      const fail = (error: unknown) => {
        this._endFailed(request, steps, error);
        settle();
        return true;
      };
      let isDoubtful = false;
      /** @purity non-pure */
      const startAccess = () => {
        request.permissionOrPicker = this._startSaveAccess(event === "saveAsRequested", saveTarget);
      };
      /** @purity non-pure */
      const write = () => {
        if (steps.getDocumentId() !== this._session?.documentId) {
          fail(new Error("The body belongs to another document"));
          return;
        }
        request.session = this._session as DocumentSession;
        request.bodyText = steps.getBody();
        const unwritable = loneSurrogateLines(request.bodyText);
        if (unwritable.length > 0) {
          this._ignoreAccess(request); // Why: The commit itself can make such a character, after the access started.
          this._oneSave.dispatch("saveCanceled");
          steps.tellUnwritable(unwritable);
          settle();
          return;
        }
        if (isDoubtful) startAccess();
        this._oneSave.dispatch("editsCommitted");
        settle(this._write(request, event, steps));
      };
      try {
        if (!steps.confirmStart() || !this._mayWriteLossy(event, steps)) {
          this._oneSave.dispatch("saveCanceled");
          settle();
          return;
        }
        isDoubtful = steps.textsToSave().some((text) => loneSurrogateLines(text).length > 0);
        if (!isDoubtful) startAccess();
        steps.commitEdits(write, fail);
      } catch (error) {
        fail(error);
      }
    });
  }

  /**
   * Spec: 11-e, INV-24, INV-54.
   * Summary: The method shall change the session and the target only for the document the save started from, and leave it unsaved on a failure.
   * @purity non-pure
   * @returns null when
   *   the state has no cell for it; downloadOffer: the save dialog ended with AbortError (INV-108)
   */
  finishSave(outcome: SaveOutcome): SaveResult | null {
    const event = SAVE_EVENT_BY_STATUS[outcome.status] ?? "writeFailed";
    if (!this._oneSave.dispatch(event)) return null;
    const isApplied = event === "fileWritten" && this._session !== null && outcome.documentId === this._session.documentId;
    if (isApplied) {
      this._session = outcome.session;
      this._location = outcome.location;
    }
    const message = event !== "saveCanceled" && outcome.message ? outcome.message : null;
    return {
      isApplied,
      message,
      ...(outcome.downloadOffer ? { downloadOffer: outcome.downloadOffer } : {}),
      ...(outcome.isMadeUtf8 ? { isMadeUtf8: true } : {}),
    };
  }

  /**
   * Spec: INV-89 (11).
   * Summary: Before the first Save over a file that could not be read whole, the method shall ask once, inside the press.
   * Why: A document from the launcher has no handle, but the user can choose its own file in the save dialog, so it asks too; a download writes a new file, so it does not.
   * @purity non-pure
   * @returns false: nothing is written
   */
  _mayWriteLossy(event: SaveStart, steps: SaveSteps): boolean {
    const session = this._session;
    const canReplaceFile = event === "saveRequested" && this.fileAccess.canWriteInPlace();
    if (!canReplaceFile || !session?.isLossy) return true;
    if (!steps.confirmLossyWrite()) return false;
    this._session = session.withLossAccepted();
    return true;
  }

  /**
   * Spec: 11-e, INV-24.
   * @purity non-pure
   */
  async _write(request: SaveRequest, event: SaveStart, steps: SaveSteps): Promise<void> {
    let outcome;
    try {
      outcome = await (event === "saveAsRequested" ? this.saveDocumentAs : this.saveDocument).execute(request);
    } catch (error) {
      this._endFailed(request, steps, error);
      return;
    }
    this._end(outcome, steps);
  }

  /**
   * Spec: 11-e, INV-24, CON-03.
   * @purity non-pure
   */
  _endFailed(request: SaveRequest, steps: SaveSteps, error: unknown) {
    const documentId = request.session?.documentId;
    console.error(`Saving document ${documentId} failed:`, errorNameForLog(error));
    this._ignoreAccess(request);
    this._end(outcomeOf(request, "failed", this._messages.saveFailed), steps);
  }

  /**
   * Why: Nobody waits for the user's answer any more, and a dialog canceled now would be an unhandled rejection.
   * @purity non-pure
   */
  _ignoreAccess(request: SaveRequest) {
    /** @purity pure */
    request.permissionOrPicker?.catch(() => {});
  }

  /**
   * Spec: 11-e, INV-54.
   * Why: A save that stays "writing" makes every later Save do nothing without a word, so an error in its end ends it too, with the message of what became of the file.
   * @purity non-pure
   */
  _end(outcome: SaveOutcome, steps: SaveSteps) {
    let result: SaveResult | null;
    try {
      result = this.finishSave(outcome);
    } catch (error) {
      const documentId = this._session?.documentId ?? 0;
      console.error(`Ending the save of document ${documentId} failed:`, errorNameForLog(error));
      if (this.isSaving()) this._oneSave.dispatch("writeFailed");
      result = { isApplied: false, message: outcome.message ?? null, ...(outcome.isMadeUtf8 ? { isMadeUtf8: true } : {}) };
    }
    if (result) steps.onFinished(result);
  }

  /**
   * Summary: The method shall return null when the browser cannot write files (download).
   * @purity non-pure
   */
  _startSaveAccess(isSaveAs: boolean, saveTarget: DocumentLocation): Promise<unknown> | null {
    if (!this.fileAccess.canWriteInPlace()) return null;
    if (!isSaveAs && saveTarget.fileHandle) return this.fileAccess.startPermissionRequest(saveTarget.fileHandle as FileSystemFileHandle);
    return this.fileAccess.startSavePicker(saveTarget.fileName as string);
  }

  /** @purity non-pure */
  _newDocumentId(): number {
    return this._nextDocumentId++;
  }
}
