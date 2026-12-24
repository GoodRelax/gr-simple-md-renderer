import DocumentLocation from "./DocumentLocation.ts";
import { errorNameForLog } from "../textTransforms.ts";
import type { CONFIG } from "../config.ts";
import type DocumentSession from "./DocumentSession.ts";

export type EditMessages = typeof CONFIG.messages.edit;

export type OverwriteConfirmPort = {
  confirmOverwrite: (facts: { reason: "changed" | "unreadable"; baselineTime: number | null; diskTime: number | null }) => Promise<boolean>;
};

/**
 * Spec: 5.14.7.
 * Summary: The port shall be the file access as the save and reload use cases call it (MarkdownFileAccess implements it).
 */
export interface FileAccessPort {
  canWriteInPlace(): boolean;
  noteFile(fileHandle: FileSystemFileHandle | null): void;
  getFile(fileHandle: FileSystemFileHandle): Promise<File>;
  readFile(fileHandle: FileSystemFileHandle, check?: (file: File) => void): Promise<{ bytes: Uint8Array; lastModified: number }>;
  writeFile(fileHandle: FileSystemFileHandle, data: string): Promise<number | null>;
  startPermissionRequest(fileHandle: FileSystemFileHandle): Promise<string>;
  startSavePicker(suggestedName: string): Promise<FileSystemFileHandle>;
  startDownload(suggestedName: string, data: string): void;
}

export type SaveRequest = {
  session: DocumentSession;
  location: DocumentLocation;
  bodyText: string;
  permissionOrPicker: Promise<unknown> | null;
  confirmer: OverwriteConfirmPort;
};

/** Summary: The type shall be the download that a toast offers when the save dialog ended with AbortError (INV-108), with isMadeUtf8 for a file read in another encoding that it writes in UTF-8. */
export type DownloadOffer = { fileName: string; start: () => void; isMadeUtf8?: boolean };

export type SaveOutcome = {
  status: "saved" | "downloadStarted" | "canceled" | "failed";
  documentId: number;
  session: DocumentSession;
  location: DocumentLocation;
  message: string | null;
  isMadeUtf8?: boolean;
  downloadOffer?: DownloadOffer;
};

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

  /**
   * Spec: INV-33.
   * Why: The download (no write API) starts synchronously, before the first await, so it still runs inside the user activation of the press.
   * @purity non-pure
   */
  async execute(request: SaveRequest): Promise<SaveOutcome> {
    const name = request.location.fileName || this.defaultFileName;
    if (!this.fileAccess.canWriteInPlace()) {
      this.fileAccess.startDownload(name, request.session.toFileText(request.bodyText));
      return this.outcome(request, "downloadStarted", this.messages.downloadStarted(name));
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
        return { ...this.outcome(request, "canceled", null), downloadOffer };
      }
      return this.outcome(request, "failed", this.failureMessage(error));
    }

    // Why: the save dialog empties an existing file it returns, so there is nothing left to compare (INV-111 (7)); the bytes written become the baseline of the next Save.
    const fileText = request.session.toFileText(request.bodyText);
    let lastModified;
    try {
      lastModified = await this.fileAccess.writeFile(handle, fileText);
    } catch (error) {
      return this.outcome(request, "failed", this.failureMessage(error));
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
    const saved = { ...this.outcome(request, "saved", this.messages.saved(name)), location: writtenTo };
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

  /**
   * Spec: INV-44, INV-89 (10).
   * Summary: The method shall tell with isMadeUtf8 that a file read in another encoding was written in UTF-8.
   * @purity pure
   */
  outcome(request: SaveRequest, status: SaveOutcome["status"], message: string | null): SaveOutcome {
    const isWritten = status === "saved" || status === "downloadStarted";
    const isMadeUtf8 = isWritten && request.session.fileEncoding !== "utf-8";
    return {
      status,
      documentId: request.session.documentId,
      session: request.session,
      location: request.location,
      message,
      ...(isMadeUtf8 ? { isMadeUtf8 } : {}),
    };
  }

  /**
   * Spec: INV-25.
   * @purity semi-pure-immutable
   */
  failureMessage(error: unknown): string {
    if ((error as { name?: string } | null)?.name === "SecurityError") return this.messages.saveActivationLost;
    if ((error as { name?: string } | null)?.name === "NotFoundError") return this.messages.saveNotFound;
    return this.messages.saveFailed;
  }
}

/**
 * Summary: The function shall return the bytes a save writes for a file text.
 * Why: a writable stream writes a string as UTF-8 (lone surrogates as U+FFFD, as TextEncoder does), so these bytes are the bytes on the disk and the baseline of the next check.
 * Spec: INV-111 (6).
 * @purity pure
 * @param fileText - the text written (wrapper, line ending and BOM restored)
 */
function utf8BytesOf(fileText: string): Uint8Array {
  return new TextEncoder().encode(fileText);
}
