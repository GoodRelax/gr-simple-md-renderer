import type ConfirmOverwrite from "./ConfirmOverwrite.ts";
import type { DownloadOffer, EditMessages, FileAccessPort, FileContent, FileToWrite, OfferedFile, OwnFileAccess, PickedFileAccess, SaveAccess, WriteOutcome, WriteRequest } from "../savingPorts.ts";
import type { FileReference } from "../fileReference.ts";

/**
 * Spec: 5.14.7, INV-24, INV-25, INV-26, INV-33, INV-39, INV-90, INV-108, INV-111.
 * Summary: The class shall write the content of a document to the document's file, to a file that the user picks, or to a download, and tell with an event of 11-e how that ended.
 * Why: The Markdown and the code document write by one rule, so this class knows neither the encoding nor the session, and never touches the UI: the caller opens the way to the file inside the press, and shows the outcome.
 * Why: Only a failed answer of the file access ends as an outcome. An error of the caller's contentFor or of a download goes on to the caller, which logs it.
 */
export default class WriteDocumentFile {
  declare _fileAccess: FileAccessPort;
  declare _messages: EditMessages;
  declare _confirmOverwrite: ConfirmOverwrite;

  /**
   * @purity non-pure
   * @param messages - CONFIG.messages.edit
   */
  constructor(fileAccess: FileAccessPort, messages: EditMessages, confirmOverwrite: ConfirmOverwrite) {
    this._fileAccess = fileAccess;
    this._messages = messages;
    this._confirmOverwrite = confirmOverwrite;
  }

  // Section: semi-pure-immutable

  /**
   * Spec: INV-25.
   * Summary: The method shall choose the toast by the name of the error.
   * @purity semi-pure-immutable
   */
  _failedWith(error: unknown): { event: "writeFailed"; message: string } {
    const name = (error as { name?: string } | null)?.name;
    if (name === "SecurityError") return { event: "writeFailed", message: this._messages.saveActivationLost };
    if (name === "NotFoundError") return { event: "writeFailed", message: this._messages.saveNotFound };
    return { event: "writeFailed", message: this._messages.saveFailed };
  }

  // Section: semi-pure-mutable

  /**
   * Spec: INV-89 (11).
   * Summary: The method shall tell whether a save can replace the document's file, so that the caller asks first when it could not read the file whole.
   * Why: A download and Save as write another file.
   * @purity semi-pure-mutable
   */
  canReplaceFile(isSaveAs: boolean): boolean {
    return !isSaveAs && this._fileAccess.canWriteInPlace();
  }

  /**
   * Spec: INV-90 (4).
   * Summary: The method shall tell whether the user picks the file in the save dialog, so that its name is not known yet.
   * @purity semi-pure-mutable
   */
  asksForFile(ownFile: FileReference | null, isSaveAs: boolean): boolean {
    return this._fileAccess.canWriteInPlace() && (isSaveAs || ownFile === null);
  }

  // Section: non-pure

  /**
   * Spec: INV-33.
   * Summary: The method shall open the way to the file at once: the permission request for the document's own file, or the save dialog, or none for a download.
   * Why: The browser opens it only inside a press, so the caller calls this before any await. The file access gives an error as a rejected promise, never as a throw.
   * @purity non-pure
   * @param offered - what the save dialog offers
   */
  startAccess(ownFile: FileReference | null, isSaveAs: boolean, offered: OfferedFile): SaveAccess {
    if (!this._fileAccess.canWriteInPlace()) return { way: "download" };
    if (!isSaveAs && ownFile) return { way: "ownFile", fileHandle: ownFile, permission: this._fileAccess.startPermissionRequest(ownFile) };
    return { way: "pickedFile", picked: this._fileAccess.startSavePicker(offered.fileName, offered.types, offered.otherNames) };
  }

  /**
   * Summary: The method shall leave the answer of an opened way unread.
   * Why: Nobody waits for the user's answer any more, and a dialog canceled now would be an unhandled rejection.
   * @purity non-pure
   */
  ignoreAccess(access: SaveAccess) {
    /** @purity pure */
    const ignore = () => {};
    if (access.way === "ownFile") access.permission.catch(ignore);
    if (access.way === "pickedFile") access.picked.catch(ignore);
  }

  /**
   * Spec: INV-33.
   * Why: A download starts before the first await, so it still runs inside the user activation of the press.
   * Why: Nothing waits between the end of the write and the outcome, so no other work comes before the caller takes what was written as the base.
   * @purity non-pure
   */
  async execute<Content extends FileContent>(request: WriteRequest<Content>): Promise<WriteOutcome<Content>> {
    const { access } = request;
    if (access.way === "download") return this._download(request);
    return access.way === "ownFile" ? this._writeOwnFile(request, access) : this._writePickedFile(request, access);
  }

  /**
   * Spec: INV-26.
   * @purity non-pure
   */
  _download({ fileName, contentFor, mimeType }: WriteRequest<FileContent>): WriteOutcome<never> {
    const content = contentFor(null);
    if (content === null) return { event: "saveCanceled" };
    this._fileAccess.startDownload(fileName, content.data, mimeType);
    return { event: "downloadStarted", message: this._messages.downloadStarted(fileName) };
  }

  /**
   * Spec: INV-24, INV-39, INV-111.
   * Summary: The method shall overwrite the document's own file in the order permission, content check, write.
   * @purity non-pure
   */
  async _writeOwnFile<Content extends FileContent>(
    { fileName, diskBase, contentFor, confirmer }: WriteRequest<Content>,
    { fileHandle, permission }: OwnFileAccess,
  ): Promise<WriteOutcome<Content>> {
    try {
      if ((await permission) !== "granted") return { event: "writeFailed", message: this._messages.saveDenied };
      const answer = await this._confirmOverwrite.confirm({ fileHandle, ...diskBase, confirmer });
      if (answer === "canceled") return { event: "saveCanceled" };
    } catch (error) {
      return this._failedWith(error);
    }
    const content = contentFor(null);
    return content === null ? { event: "saveCanceled" } : this._writeTo({ fileHandle, fileName, isRecognized: true, content });
  }

  /**
   * Spec: INV-24, INV-108, INV-111 (7).
   * Why: The save dialog empties an existing file it returns, so there is nothing left to compare.
   * Why: Only the answer of the dialog is read as a cancel. An AbortError of the write is a failure, because the file is empty then.
   * Why: The question whether the file is the document's own comes before the write, because nothing may wait after it.
   * @purity non-pure
   */
  async _writePickedFile<Content extends FileContent>(
    request: WriteRequest<Content>,
    { picked }: PickedFileAccess,
  ): Promise<WriteOutcome<Content>> {
    let fileHandle;
    try {
      fileHandle = await picked;
    } catch (error) {
      if ((error as { name?: string } | null)?.name !== "AbortError") return this._failedWith(error);
      return { event: "saveCanceled", ...this._offerOf(request) };
    }
    const { contentFor, fileToRecognize } = request;
    const content = contentFor(fileHandle.name);
    if (content === null) return { event: "saveCanceled" };
    const isRecognized = fileToRecognize !== null && (await this._fileAccess.isSameFile(fileHandle, fileToRecognize));
    return this._writeTo({ fileHandle, fileName: fileHandle.name, isRecognized, content });
  }

  /**
   * Spec: INV-108.
   * Summary: The method shall offer the content of this save as a download, which the caller starts inside a press.
   * Why: A cancel and a save the browser did not write (Edge, R5) both end the dialog so, and the caller offers the download either way.
   * @purity non-pure
   */
  _offerOf({ fileName, contentFor, mimeType }: WriteRequest<FileContent>): { downloadOffer?: DownloadOffer } {
    const content = contentFor(null);
    if (content === null) return {};
    /** @purity non-pure */
    const start = () => this._fileAccess.startDownload(fileName, content.data, mimeType);
    return { downloadOffer: { fileName, start } };
  }

  /** @purity non-pure */
  async _writeTo<Content extends FileContent>(target: FileToWrite<Content>): Promise<WriteOutcome<Content>> {
    let lastModified;
    try {
      lastModified = await this._fileAccess.writeFile(target.fileHandle, target.content.data);
    } catch (error) {
      return this._failedWith(error);
    }
    return { event: "fileWritten", message: this._messages.saved(target.fileName), written: { ...target, lastModified } };
  }
}
