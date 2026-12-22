import DocumentSession from "./DocumentSession.ts";
import DocumentLocation from "./DocumentLocation.ts";
import { errorNameForLog, hasUtf8Bom } from "../textTransforms.ts";
import { cell } from "../stateTable.ts";
import type MarkdownFileAccess from "./MarkdownFileAccess.ts";
import type SaveDocument from "./SaveDocument.ts";
import type SaveDocumentAs from "./SaveDocumentAs.ts";
import type { EditMessages, OverwriteConfirmPort, SaveOutcome } from "./SaveDocumentAs.ts";

/**
 * Spec: 11-e.
 * Why: Only the save in progress is a state; "unsaved" is derived (UIController._isDocumentDirty).
 */
export const saveOperationStateMachine = Object.freeze({
  saveRequested: Object.freeze({
    idle: cell("writingFile", ["startPermissionRequest", "commitOpenBlock", "applyEditorText", "runSaveDocument"]),
    writingFile: null,
  }),
  saveAsRequested: Object.freeze({
    idle: cell("writingFile", ["startSavePicker", "commitOpenBlock", "applyEditorText", "runSaveDocumentAs"]),
    writingFile: null,
  }),
  fileWritten: Object.freeze({
    idle: null,
    writingFile: cell("idle", ["applyOutcomeIfSameDocument", "refreshDirtyMark", "showSavedToast"]),
  }),
  downloadStarted: Object.freeze({ idle: null, writingFile: cell("idle", ["showDownloadStartedToast"]) }),
  writeFailed: Object.freeze({ idle: null, writingFile: cell("idle", ["showErrorToast"]) }),
  saveCanceled: Object.freeze({ idle: null, writingFile: cell("idle", []) }),
  replaceRequested: Object.freeze({
    idle: null,
    writingFile: cell("writingFile", ["rejectReplace", "showSavingToast"]),
  }),
});

export type SaveSteps = {
  confirmStart: () => boolean;
  commitEdits: (event: "saveRequested" | "saveAsRequested") => void;
  getBody: () => string;
  confirmer: OverwriteConfirmPort;
  onFinished: (result: SaveResult) => void;
};

/** Summary: The type shall hold the file on the disk and the bytes it had at the last load or save. */
export type DiskTarget = { fileHandle: FileSystemFileHandle; baselineBytes: Uint8Array };

export type ReloadTarget = { location: DocumentLocation; documentId: number | undefined };

export type SaveResult = {
  applied: boolean;
  message: string | null;
  downloadOffer?: { fileName: string; start: () => void };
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
 * Summary: SaveResult.applied shall tell that the outcome replaced the current session (refresh the unsaved mark), and message is the toast, or null.
 */
export default class DocumentLifecycle {
  declare fileAccess: MarkdownFileAccess;
  declare saveDocument: SaveDocument;
  declare saveDocumentAs: SaveDocumentAs;
  declare _messages: EditMessages;
  declare _defaultFileName: string;
  declare _session: DocumentSession | null;
  declare _location: DocumentLocation | null;
  declare _nextDocumentId: number;
  declare _currentSaveOperationState: "idle" | "writingFile";

  /**
   * @purity non-pure
   * @param deps.messages - CONFIG.messages.edit
   * @param deps.defaultFileName - CONFIG.edit.defaultFileName
   */
  constructor(fileAccess: MarkdownFileAccess, { saveDocument, saveDocumentAs, messages, defaultFileName }: {
    saveDocument: SaveDocument;
    saveDocumentAs: SaveDocumentAs;
    messages: EditMessages;
    defaultFileName: string;
  }) {
    this.fileAccess = fileAccess;
    this.saveDocument = saveDocument;
    this.saveDocumentAs = saveDocumentAs;
    this._messages = messages;
    this._defaultFileName = defaultFileName;
    this._session = null;
    this._location = null;
    this._nextDocumentId = 1;
    this._currentSaveOperationState = "idle"; // Spec: 11-e.
  }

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
  get savesByDownload(): boolean {
    return !this.fileAccess.canWriteInPlace();
  }

  /** @purity semi-pure-mutable */
  get currentSaveOperationState(): "idle" | "writingFile" {
    return this._currentSaveOperationState;
  }

  /** @purity semi-pure-mutable */
  hasSession(): boolean {
    return this._session !== null;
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
    return saveOperationStateMachine.replaceRequested[this._currentSaveOperationState] !== null;
  }

  // Section: document rebuilt (5.14.11)

  /**
   * Summary: The method shall start a new session for a dropped .md file, with the file's name and handle as the target.
   * Why: The handle is kept so that the next save dialog starts in its folder (INV-79), and the bytes read are kept as the baseline of the check before a save (INV-111).
   * Spec: 5.14.11, INV-79, INV-111.
   * @purity non-pure
   * @param lastModified - the file time; null: not known
   * @param fullPath - from the launcher (INV-105)
   * @param fileBytes - the whole file as read
   */
  openFile(
    fileText: string,
    hasBom: boolean,
    lastModified: number | null,
    fileName: string,
    fileHandle: FileSystemFileHandle | null,
    fullPath: string | null = null,
    fileBytes: Uint8Array | null = null,
  ) {
    this._session = DocumentSession.fromFileText(fileText, hasBom, lastModified, this._newDocumentId(), fileBytes);
    this._location = new DocumentLocation(fileName, fileHandle, fullPath);
    this.fileAccess.noteFile(fileHandle);
  }

  /**
   * Spec: INV-21.
   * Summary: The method shall note the save target and the current document id before the read, and return null when there is no file handle.
   * @purity semi-pure-mutable
   */
  reloadTarget(): ReloadTarget | null {
    const location = this._location;
    if (!location || !location.fileHandle) return null;
    return { location, documentId: this._session?.documentId };
  }

  /**
   * Summary: The method shall read the target's file: its bytes, text and time.
   * Why: the promise of the file access is returned as it is (no await here), so the caller's await settles in the same microtask as the read itself.
   * Spec: INV-21, INV-111.
   * @purity non-pure
   * @param target - from reloadTarget()
   * @param check - before the content is read (INV-18 on Reload)
   */
  readFile(
    target: { location: DocumentLocation },
    check?: (file: File) => void,
  ): Promise<{ bytes: Uint8Array; bytesHead: Uint8Array; text: string; lastModified: number }> {
    return this.fileAccess.readFile(target.location.fileHandle as FileSystemFileHandle, check);
  }

  /**
   * Spec: INV-21.
   * Why: Another drop, Reload, paste, Clear or a Save as may have finished while
   * the file was read, so the caller calls it synchronously right after the read
   * settles, in the same step as the replace.
   * @purity semi-pure-mutable
   */
  isStale(target: ReloadTarget): boolean {
    return this._location !== target.location || this._session?.documentId !== target.documentId;
  }

  /**
   * Summary: The method shall start a new session from the file read by readFile (BOM, line ending and baseline bytes read again) and keep the target.
   * Spec: 5.14.11, INV-111.
   * @purity non-pure
   */
  reload(loaded: { bytes?: Uint8Array; bytesHead: Uint8Array; text: string; lastModified: number }) {
    this._session = DocumentSession.fromFileText(
      loaded.text,
      hasUtf8Bom(loaded.bytesHead),
      loaded.lastModified,
      this._newDocumentId(),
      loaded.bytes ?? null,
    );
  }

  /**
   * Summary: The method shall return what the check on the return to the tab reads, the file handle and the baseline bytes of the document, or null.
   * Why: a save in progress and a document without a handle or baseline bytes are not checked.
   * Spec: INV-112 (1).
   * @purity semi-pure-mutable
   */
  diskTarget(): DiskTarget | null {
    if (this.isSaving()) return null;
    const fileHandle = (this._location?.fileHandle ?? null) as FileSystemFileHandle | null;
    const baselineBytes = this._session?.baselineFileBytes ?? null;
    if (!fileHandle || !baselineBytes) return null;
    return { fileHandle, baselineBytes };
  }

  /**
   * Summary: On a paste, a render from #editor in the initial state, or an empty document (""), the method shall start a new session with no target.
   * @purity non-pure
   * @param bodyText - LF body, wrapper already removed
   */
  startPasted(bodyText: string) {
    this._session = DocumentSession.fromPastedText(bodyText, this._newDocumentId());
    this._location = null;
  }

  /**
   * Summary: On Clear, or a non-.md drop (code view), the method shall leave no session and no target.
   * @purity non-pure
   */
  close() {
    this._session = null;
    this._location = null;
  }

  // Section: save (11-e)

  /**
   * Spec: INV-33, INV-56, 11-e.
   * Summary: The method shall run the steps in the INV-33 order and synchronously until the use case awaits (a download starts inside the use case), and ignore a press while writing or without a session.
   * @purity non-pure
   * @returns settles when the save has finished (after
   *   steps.onFinished), or at once when it was not started (ignored or
   *   canceled by confirmStart); onFinished is not called then
   */
  async save(event: "saveRequested" | "saveAsRequested", steps: SaveSteps): Promise<void> {
    const next = saveOperationStateMachine[event][this._currentSaveOperationState];
    if (!next || !this._session) return;
    if (!steps.confirmStart()) return;
    const isSaveAs = event === "saveAsRequested";
    const location = this._location ?? new DocumentLocation(this._defaultFileName, null);
    const permissionOrPicker = this._startSaveAccess(isSaveAs, location);
    steps.commitEdits(event);
    this._currentSaveOperationState = next.to as "idle" | "writingFile";
    const request = {
      session: this._session,
      location,
      bodyText: steps.getBody(),
      permissionOrPicker,
      confirmer: steps.confirmer,
    };
    let outcome;
    try {
      outcome = await (isSaveAs ? this.saveDocumentAs : this.saveDocument).execute(request);
    } catch (error) {
      const documentId = request.session?.documentId;
      console.error(`Saving document ${documentId} failed:`, errorNameForLog(error));
      outcome = this.saveDocumentAs.outcome(request, "failed", this._messages.saveFailed);
    }
    const result = this.finishSave(outcome);
    if (result) steps.onFinished(result);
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
    const next = saveOperationStateMachine[event][this._currentSaveOperationState];
    if (!next) return null;
    this._currentSaveOperationState = next.to as "idle" | "writingFile";
    let applied = false;
    if (event === "fileWritten" && this._session && outcome.documentId === this._session.documentId) {
      this._session = outcome.session;
      this._location = outcome.location;
      applied = true;
    }
    const message = event !== "saveCanceled" && outcome.message ? outcome.message : null;
    return outcome.downloadOffer ? { applied, message, downloadOffer: outcome.downloadOffer } : { applied, message };
  }

  /**
   * Summary: The method shall return null when the browser cannot write files (download).
   * @purity non-pure
   */
  _startSaveAccess(isSaveAs: boolean, location: DocumentLocation): Promise<unknown> | null {
    if (!this.fileAccess.canWriteInPlace()) return null;
    if (!isSaveAs && location.fileHandle) return this.fileAccess.startPermissionRequest(location.fileHandle as FileSystemFileHandle);
    return this.fileAccess.startSavePicker(location.fileName as string);
  }

  /** @purity non-pure */
  _newDocumentId(): number {
    return this._nextDocumentId++;
  }
}
