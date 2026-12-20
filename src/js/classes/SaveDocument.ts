import SaveDocumentAs, { utf8BytesOf } from "./SaveDocumentAs.ts";
import FileChangeCheck from "./FileChangeCheck.ts";
import type MarkdownFileAccess from "./MarkdownFileAccess.ts";
import type { EditMessages, SaveOutcome, SaveRequest } from "./SaveDocumentAs.ts";

/**
 * Summary: Save (UseCase): overwrite the document's own file in the order permission, content check, write, new baseline.
 * Why: without a file handle or a write API it behaves like Save as; the overwrite question goes through request.confirmer (OverwriteConfirmPort), so this class never touches the UI.
 * Spec: 5.14.7, INV-39, INV-111.
 *
 * request.permissionOrPicker is the permission promise when there is a
 * handle, or the save-dialog promise when there is none; the caller starts
 * it inside the press handler (INV-33).
 */
export default class SaveDocument {
  declare fileAccess: MarkdownFileAccess;
  declare messages: EditMessages;
  declare saveAs: SaveDocumentAs;
  declare changeCheck: FileChangeCheck;

  /**
   * @purity non-pure
   * @param messages - CONFIG.messages.edit
   * @param defaultFileName - CONFIG.edit.defaultFileName
   */
  constructor(fileAccess: MarkdownFileAccess, messages: EditMessages, defaultFileName: string) {
    this.fileAccess = fileAccess;
    this.messages = messages;
    this.saveAs = new SaveDocumentAs(fileAccess, messages, defaultFileName);
    this.changeCheck = new FileChangeCheck(fileAccess);
  }

  /** @purity non-pure */
  async execute(request: SaveRequest): Promise<SaveOutcome> {
    const handle = request.location.fileHandle as FileSystemFileHandle | null;
    if (!handle || !this.fileAccess.canWriteInPlace()) return this.saveAs.execute(request);

    let permission;
    try {
      permission = await request.permissionOrPicker;
    } catch (error) {
      return this.saveAs.outcome(request, "failed", this.saveAs.failureMessage(error));
    }
    if (permission !== "granted") {
      return this.saveAs.outcome(request, "failed", this.messages.saveDenied);
    }

    const { session } = request;
    let mayWrite;
    try {
      mayWrite = await this.changeCheck.confirmBeforeWrite({
        fileHandle: handle,
        baselineBytes: session.baselineFileBytes,
        baselineTime: session.baselineLastModified,
        confirmer: request.confirmer,
      });
    } catch (error) {
      return this.saveAs.outcome(request, "failed", this.saveAs.failureMessage(error));
    }
    if (!mayWrite) return this.saveAs.outcome(request, "canceled", null);

    const fileText = session.toFileText(request.bodyText);
    let lastModified;
    try {
      lastModified = await this.fileAccess.writeFile(handle, fileText);
    } catch (error) {
      return this.saveAs.outcome(request, "failed", this.saveAs.failureMessage(error));
    }
    return {
      status: "saved",
      documentId: session.documentId,
      session: session.withSaved(request.bodyText, lastModified, utf8BytesOf(fileText)),
      location: request.location,
      message: this.messages.saved(request.location.fileName || handle.name),
    };
  }
}
