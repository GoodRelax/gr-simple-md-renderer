import type ConfirmOverwrite from "./ConfirmOverwrite.ts";
import type { DownloadOffer, FileAccessPort, FileContent, FileToWrite, OfferedFile, OwnFileAccess, PickedFileAccess, SaveAccess, SaveConfirmPort, WriteOutcome, WriteRequest } from "../savingPorts.ts";
import type { FileReference } from "../fileReference.ts";

/** Spec: INV-89 (11). @purity non-pure */
export function confirmLossySave(
  isLossy: boolean,
  canReplaceFile: boolean,
  confirmPort: Pick<SaveConfirmPort, "confirmLossyWrite">,
  acceptLoss: () => void,
): boolean {
  if (!isLossy || !canReplaceFile) return true;
  if (!confirmPort.confirmLossyWrite()) return false;
  acceptLoss();
  return true;
}

/**
 * Spec: 5.14.7, INV-24, INV-25, INV-26, INV-33, INV-39, INV-90, INV-108, INV-111.
 * Summary: The class shall write the content of a document to the document's file, to a file that the user picks, or to a download, and tell with an event of 11-e how that ended.
 * Why: The Markdown and the code document write by one rule, so this class knows neither the encoding nor the session, and never touches the UI: the caller opens the way to the file inside the press, and shows the outcome.
 * Why: Only a failed answer of the file access ends as an outcome. An error of the caller's contentFor or of a download goes on to the caller, which logs it.
 */
export default class WriteDocumentFile {
  declare _fileAccess: FileAccessPort;
  declare _confirmOverwrite: ConfirmOverwrite;

  /** @purity non-pure */
  constructor(fileAccess: FileAccessPort, confirmOverwrite: ConfirmOverwrite) {
    this._fileAccess = fileAccess;
    this._confirmOverwrite = confirmOverwrite;
  }

  // Section: semi-pure-mutable

  /**
   * Spec: INV-89 (11).
   * Summary: The method shall tell whether a save can replace the document's file, so that the caller asks first when it could not read the file whole.
   * Why: A download and Save as write another file.
   * @purity semi-pure-mutable
   */
  canReplaceFile(ownFile: FileReference | null, isSaveAs: boolean): boolean {
    return !isSaveAs && (ownFile?.isLaunched === true || this._fileAccess.canWriteInPlace());
  }

  /**
   * Spec: INV-90 (4).
   * Summary: The method shall tell whether the user picks the file in the save dialog, so that its name is not known yet.
   * @purity semi-pure-mutable
   */
  asksForFile(ownFile: FileReference | null, isSaveAs: boolean): boolean {
    return (isSaveAs || ownFile === null) && this._fileAccess.canWriteInPlace();
  }

  // Section: non-pure

  /**
   * Spec: INV-33.
   * Summary: The method shall open the way to the file at once: the permission request for the document's own file, or the save dialog, or none for a download.
   * Why: The browser opens it only inside a press, so the caller calls this before any await. The file access gives an error as an answer, never as a throw, so the caller may leave the answer unread.
   * @purity non-pure
   * @param offered - what the save dialog offers
   */
  startAccess(ownFile: FileReference | null, isSaveAs: boolean, offered: OfferedFile): SaveAccess {
    const isLaunchedSave = !isSaveAs && ownFile?.isLaunched === true;
    if (!isLaunchedSave && !this._fileAccess.canWriteInPlace()) return { way: "download" };
    if (!isSaveAs && ownFile) return { way: "ownFile", fileHandle: ownFile, permission: this._fileAccess.startPermissionRequest(ownFile) };
    return { way: "pickedFile", picked: this._fileAccess.startSavePicker(offered.fileName, offered.kind, offered.otherNames) };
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
    return { event: "downloadStarted", fileName };
  }

  /**
   * Spec: INV-24, INV-39, INV-111, INV-150.
   * @purity non-pure
   */
  async _writeOwnFile<Content extends FileContent>(
    { fileName, diskBase, contentFor, confirmer }: WriteRequest<Content>,
    { fileHandle, permission }: OwnFileAccess,
  ): Promise<WriteOutcome<Content>> {
    const allowed = await permission;
    if (allowed !== "granted") return { event: "writeFailed", reason: allowed };
    let target: FileToWrite<Content> | null = null;
    for (;;) {
      let confirmation;
      try {
        confirmation = await this._confirmOverwrite.confirm({ fileHandle, ...diskBase, confirmer });
      } catch {
        return { event: "writeFailed", reason: "failed" }; // Why: Only the modal can throw here, and without an answer of the user nothing may be written.
      }
      if (confirmation.answer === "canceled") return { event: "saveCanceled" };
      if (confirmation.answer === "gone") return { event: "writeFailed", reason: "fileGone" };
      if (target === null) {
        const content = contentFor(null);
        if (content === null) return { event: "saveCanceled" };
        target = { fileHandle, fileName, isRecognized: true, content };
      }
      const outcome = await this._writeTo(target, confirmation.seenBytes);
      if (outcome !== "changed") return outcome;
    }
  }

  /**
   * Spec: INV-24, INV-108, INV-111 (7).
   * Why: The save dialog empties an existing file it returns, so there is nothing left to compare.
   * Why: Only the answer of the dialog is read as a cancel. A write that the browser broke off is a failure, because the file is empty then.
   * Why: The question whether the file is the document's own comes before the write, because nothing may wait after it.
   * @purity non-pure
   */
  async _writePickedFile<Content extends FileContent>(
    request: WriteRequest<Content>,
    { picked }: PickedFileAccess,
  ): Promise<WriteOutcome<Content>> {
    const answer = await picked;
    if ("failure" in answer) {
      if (answer.failure !== "canceled") return { event: "writeFailed", reason: answer.failure };
      return { event: "saveCanceled", ...this._offerOf(request) };
    }
    const { fileHandle, fileName } = answer;
    const { contentFor, fileToRecognize } = request;
    const content = contentFor(fileName);
    if (content === null) return { event: "saveCanceled" };
    const isRecognized = fileToRecognize !== null && (await this._fileAccess.isSameFile(fileHandle, fileToRecognize));
    const outcome = await this._writeTo({ fileHandle, fileName, isRecognized, content });
    return outcome === "changed" ? { event: "writeFailed", reason: "failed" } : outcome;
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
  async _writeTo<Content extends FileContent>(target: FileToWrite<Content>, seenBytes: Uint8Array | null = null): Promise<WriteOutcome<Content> | "changed"> {
    const { fileHandle, content: { data } } = target;
    const answer = await (fileHandle.isLaunched
      ? this._fileAccess.writeFile(fileHandle, data, seenBytes)
      : this._fileAccess.writeFile(fileHandle, data));
    if (answer === "changed") return answer;
    if ("failure" in answer) return { event: "writeFailed", reason: answer.failure, ...(answer.keptIn === undefined ? {} : { keptIn: answer.keptIn }) };
    return { event: "fileWritten", written: { ...target, lastModified: answer.lastModified } };
  }
}
