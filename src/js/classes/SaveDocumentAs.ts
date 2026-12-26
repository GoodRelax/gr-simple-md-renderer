import DocumentLocation from "./DocumentLocation.ts";
import WriteDocumentFile from "./WriteDocumentFile.ts";
import { errorNameForLog } from "../textTransforms.ts";
import type { EditMessages, FileAccessPort, SaveAccess, SaveOutcome, SaveRequest, WrittenFile } from "../savingPorts.ts";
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
  declare writeDocumentFile: WriteDocumentFile;
  declare defaultFileName: string;

  /**
   * @purity non-pure
   * @param messages - CONFIG.messages.edit
   * @param defaultFileName - CONFIG.edit.defaultFileName
   */
  constructor(fileAccess: FileAccessPort, messages: EditMessages, defaultFileName: string) {
    this.fileAccess = fileAccess;
    this.writeDocumentFile = new WriteDocumentFile(fileAccess, messages);
    this.defaultFileName = defaultFileName;
  }

  // Section: non-pure

  /**
   * Spec: INV-33.
   * Why: The download (no write API) starts synchronously, before the first await, so it still runs inside the user activation of the press.
   * @purity non-pure
   */
  execute(request: SaveRequest): Promise<SaveOutcome> {
    const picked = request.permissionOrPicker as Promise<FileSystemFileHandle>;
    return this.writeDocument(request, this.fileAccess.canWriteInPlace() ? { way: "pickedFile", picked } : { way: "download" }, request.location.fileName || this.defaultFileName);
  }

  /**
   * Summary: The method shall write the document through WriteDocumentFile, and turn how that ended into the outcome for the session.
   * @purity non-pure
   */
  async writeDocument(request: SaveRequest, access: SaveAccess, fileName: string): Promise<SaveOutcome> {
    const { session, bodyText, confirmer } = request;
    const diskBase = { baselineBytes: session.baselineFileBytes, baselineTime: session.baselineLastModified };
    const outcome = await this.writeDocumentFile.execute({ access, fileName, fileToRecognize: null, diskBase, contentFor: () => ({ data: session.toFileText(bodyText) }), confirmer });
    if (outcome.event === "fileWritten") return this.savedOutcome(request, outcome.message, outcome.written);
    if (outcome.event !== "saveCanceled") return outcomeOf(request, outcome.event === "writeFailed" ? "failed" : "downloadStarted", outcome.message);
    const canceled = outcomeOf(request, "canceled", null);
    const { downloadOffer } = outcome;
    return downloadOffer ? { ...canceled, downloadOffer: { ...downloadOffer, ...(session.fileEncoding === "utf-8" ? {} : { isMadeUtf8: true }) } } : canceled;
  }

  /**
   * Spec: INV-24, 11-e.
   * Summary: The method shall return the outcome of a written file, with the written text and bytes as the new base.
   * Why: The file is written already, so an error here must not tell that the save failed: the document only stays unsaved.
   * Why: Each step takes more, and what the last good one took stays: nothing of the file, then its bytes, then the body too. With the bytes of before, the next save would tell the user that another app wrote the file (INV-24 (2)).
   * @purity non-pure
   */
  savedOutcome(request: SaveRequest, message: string, { fileHandle, fileName, isRecognized, content, lastModified }: WrittenFile<{ data: string }>): SaveOutcome {
    const saved = { ...outcomeOf(request, "saved", message), location: isRecognized ? request.location : new DocumentLocation(fileName, fileHandle) };
    try {
      saved.session = request.session.withUnknownFile();
      const fileBytes = utf8BytesOf(content.data);
      saved.session = request.session.withWrittenFile(lastModified, fileBytes);
      saved.session = request.session.withSaved(request.bodyText, lastModified, fileBytes);
    } catch (error) {
      const { documentId } = saved;
      console.error(`Taking the written text of document ${documentId} as the base failed:`, errorNameForLog(error));
    }
    return saved;
  }
}
