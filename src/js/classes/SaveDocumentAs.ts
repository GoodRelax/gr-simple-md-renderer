import DocumentLocation from "./DocumentLocation.ts";
import { errorNameForLog } from "../textTransforms.ts";
import type { EditMessages, FileAccessPort, SaveOutcome, SaveRequest } from "../savingPorts.ts";
import { outcomeOf } from "../saveOutcomes.ts";
import { utf8BytesOf } from "../textEncoding.ts";

/**
 * Spec: 5.14.7, INV-24, INV-26, INV-33, INV-108.
 * Why: The use case never touches the UI, so the caller shows the outcome.
 * Why: permissionOrPicker is the save-dialog promise, already started by the caller inside the press handler, so the use case never opens the dialog itself.
 * Summary: Only when the save dialog ended with AbortError, the result shall hold downloadOffer, whose start() the caller calls inside a press to download the file text of this save instead.
 */
export default class SaveDocumentAs {
  declare fileAccess: FileAccessPort;
  declare messages: EditMessages;
  declare defaultFileName: string;

  /**
   * @purity non-pure
   * @param messages - CONFIG.messages.edit
   * @param defaultFileName - CONFIG.edit.defaultFileName
   */
  constructor(fileAccess: FileAccessPort, messages: EditMessages, defaultFileName: string) {
    this.fileAccess = fileAccess;
    this.messages = messages;
    this.defaultFileName = defaultFileName;
  }

  // Section: semi-pure-immutable

  /**
   * Spec: INV-25.
   * @purity semi-pure-immutable
   */
  failureMessage(error: unknown): string {
    if ((error as { name?: string } | null)?.name === "SecurityError") return this.messages.saveActivationLost;
    if ((error as { name?: string } | null)?.name === "NotFoundError") return this.messages.saveNotFound;
    return this.messages.saveFailed;
  }

  // Section: non-pure

  /**
   * Spec: INV-33.
   * Why: The download (no write API) starts synchronously, before the first await, so it still runs inside the user activation of the press.
   * @purity non-pure
   */
  async execute(request: SaveRequest): Promise<SaveOutcome> {
    const name = request.location.fileName || this.defaultFileName;
    if (!this.fileAccess.canWriteInPlace()) {
      this.fileAccess.startDownload(name, request.session.toFileText(request.bodyText));
      return outcomeOf(request, "downloadStarted", this.messages.downloadStarted(name));
    }

    let handle;
    try {
      handle = await request.permissionOrPicker as FileSystemFileHandle;
    } catch (error) {
      if ((error as { name?: string } | null)?.name === "AbortError") {
        // Spec: INV-108.
        // Why: A cancel and a save the browser did not write (Edge, R5) both end so, and the caller offers the download either way.
        const text = request.session.toFileText(request.bodyText);
        /** @purity non-pure */
        const start = () => this.fileAccess.startDownload(name, text);
        const downloadOffer = { fileName: name, start, ...(request.session.fileEncoding === "utf-8" ? {} : { isMadeUtf8: true }) };
        return { ...outcomeOf(request, "canceled", null), downloadOffer };
      }
      return outcomeOf(request, "failed", this.failureMessage(error));
    }

    // Why: the save dialog empties an existing file it returns, so there is nothing left to compare (INV-111 (7)); the bytes written become the baseline of the next Save.
    const fileText = request.session.toFileText(request.bodyText);
    let lastModified;
    try {
      lastModified = await this.fileAccess.writeFile(handle, fileText);
    } catch (error) {
      return outcomeOf(request, "failed", this.failureMessage(error));
    }
    return this.savedOutcome(request, new DocumentLocation(handle.name, handle), handle.name, fileText, lastModified);
  }

  /**
   * Spec: INV-24, 11-e.
   * Summary: The method shall return the outcome of a written file, with the written text and bytes as the new base.
   * Why: The file is written already, so an error here must not tell that the save failed: the document only stays unsaved.
   * Why: Each step takes more, and what the last good one took stays: nothing of the file, then its bytes, then the body too. With the bytes of before, the next save would tell the user that another app wrote the file (INV-24 (2)).
   * @purity non-pure
   */
  savedOutcome(request: SaveRequest, writtenTo: DocumentLocation, name: string, fileText: string, lastModified: number | null): SaveOutcome {
    const saved = { ...outcomeOf(request, "saved", this.messages.saved(name)), location: writtenTo };
    try {
      saved.session = request.session.withUnknownFile();
      const fileBytes = utf8BytesOf(fileText);
      saved.session = request.session.withWrittenFile(lastModified, fileBytes);
      saved.session = request.session.withSaved(request.bodyText, lastModified, fileBytes);
    } catch (error) {
      const { documentId } = saved;
      console.error(`Taking the written text of document ${documentId} as the base failed:`, errorNameForLog(error));
    }
    return saved;
  }
}
