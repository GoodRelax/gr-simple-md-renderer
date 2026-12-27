import DocumentSession from "./DocumentSession.ts";
import DocumentLocation from "./DocumentLocation.ts";
import type { LoadedMarkdown } from "./DocumentSession.ts";
import type RunOneSave from "./RunOneSave.ts";
import type { SaveOperationState } from "./RunOneSave.ts";
import type { DiskTarget } from "../fileStamps.ts";
import type { FileAccessPort } from "../savingPorts.ts";

/** Summary: The type shall hold the session and the target of a new document, made before it takes the place of the current one. */
export type OpenedDocument = { session: DocumentSession; location: DocumentLocation | null };

export type ReloadTarget = { location: DocumentLocation; session: DocumentSession | null };

/**
 * Spec: 5.14.11, INV-21, INV-55.
 * Summary: The class shall hold the session and the target of the Markdown document that is open now.
 * Why: It never touches the UI: the caller asks the questions of INV-21 itself.
 */
export default class HoldMarkdownDocument {
  declare fileAccess: FileAccessPort;
  declare _oneSave: RunOneSave;
  declare _defaultFileName: string;
  declare _session: DocumentSession | null;
  declare _location: DocumentLocation | null;
  declare _nextDocumentId: number;

  /**
   * @purity non-pure
   * @param deps.oneSave - shared with the code document (CodeEditController)
   * @param deps.defaultFileName - CONFIG.edit.defaultFileName
   */
  constructor(fileAccess: FileAccessPort, { oneSave, defaultFileName }: { oneSave: RunOneSave; defaultFileName: string }) {
    this.fileAccess = fileAccess;
    this._oneSave = oneSave;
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
  diskCheckTarget(): DiskTarget<FileSystemFileHandle> | null {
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

  /** @purity non-pure */
  _newDocumentId(): number {
    return this._nextDocumentId++;
  }
}
