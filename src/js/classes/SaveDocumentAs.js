import DocumentLocation from "./DocumentLocation.js";

/**
 * @typedef {typeof import("../config.js").CONFIG.messages.edit} EditMessages
 */

/**
 * @typedef {{confirmOverwrite: (facts: {reason: "changed"|"unreadable", baselineTime: number|null, diskTime: number|null}) => Promise<boolean>}} OverwriteConfirmPort
 */

/**
 * @typedef {{session: import("./DocumentSession.js").default, location: DocumentLocation, bodyText: string, permissionOrPicker: Promise<unknown>|null, confirmer: OverwriteConfirmPort}} SaveRequest
 */

/**
 * @typedef {{status: "saved"|"downloadStarted"|"canceled"|"failed", documentId: number, session: import("./DocumentSession.js").default, location: DocumentLocation, message: string|null, downloadOffer?: {fileName: string, start: () => void}}} SaveOutcome
 */

/**
 * Spec: 5.14.7, INV-26, INV-33, INV-108.
 * Why: The use case never touches the UI, so the caller shows the outcome.
 * Why: permissionOrPicker is the save-dialog promise, already started by the caller inside the press handler, so the use case never opens the dialog itself.
 * Summary: Only when the save dialog ended with AbortError, the result shall hold downloadOffer, whose start() the caller calls inside a press to download the file text of this save instead.
 */
export default class SaveDocumentAs {
  /**
   * @purity non-pure
   * @param {import("./MarkdownFileAccess.js").default} fileAccess
   * @param {EditMessages} messages - CONFIG.messages.edit
   * @param {string} defaultFileName - CONFIG.edit.defaultFileName
   */
  constructor(fileAccess, messages, defaultFileName) {
    this.fileAccess = fileAccess;
    this.messages = messages;
    this.defaultFileName = defaultFileName;
  }

  /**
   * Spec: INV-33.
   * Why: The download (no write API) starts synchronously, before the first await, so it still runs inside the user activation of the press.
   * @purity non-pure
   * @param {SaveRequest} request
   * @returns {Promise<SaveOutcome>}
   */
  async execute(request) {
    const name = request.location.fileName || this.defaultFileName;
    if (!this.fileAccess.canWriteInPlace()) {
      this.fileAccess.startDownload(name, request.session.toFileText(request.bodyText));
      return this.outcome(request, "downloadStarted", this.messages.downloadStarted(name));
    }

    let handle;
    try {
      handle = /** @type {FileSystemFileHandle} */ (await request.permissionOrPicker);
    } catch (error) {
      if (/** @type {{name?: string}|null} */ (error)?.name === "AbortError") {
        // Spec: INV-108.
        // Why: A cancel and a save the browser did not write (Edge, R5) both end so, and the caller offers the download either way.
        const text = request.session.toFileText(request.bodyText);
        /** @purity non-pure */
        const start = () => this.fileAccess.startDownload(name, text);
        const downloadOffer = { fileName: name, start };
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
    const location = new DocumentLocation(handle.name, handle);
    return {
      status: "saved",
      documentId: request.session.documentId,
      session: request.session.withSaved(request.bodyText, lastModified, utf8BytesOf(fileText)),
      location,
      message: this.messages.saved(/** @type {string} */ (location.fileName)),
    };
  }

  /**
   * @purity pure
   * @param {SaveRequest} request
   * @param {SaveOutcome["status"]} status
   * @param {string|null} message
   * @returns {SaveOutcome}
   */
  outcome(request, status, message) {
    return {
      status,
      documentId: request.session.documentId,
      session: request.session,
      location: request.location,
      message,
    };
  }

  /**
   * Spec: INV-25.
   * @purity semi-pure-immutable
   * @param {unknown} error
   * @returns {string}
   */
  failureMessage(error) {
    if (/** @type {{name?: string}|null} */ (error)?.name === "SecurityError") return this.messages.saveActivationLost;
    if (/** @type {{name?: string}|null} */ (error)?.name === "NotFoundError") return this.messages.saveNotFound;
    return this.messages.saveFailed;
  }
}

/**
 * Summary: The function shall return the bytes a save writes for a file text.
 * Why: a writable stream writes a string as UTF-8 (lone surrogates as U+FFFD, as TextEncoder does), so these bytes are the bytes on the disk and the baseline of the next check.
 * Spec: INV-111 (6).
 * @purity pure
 * @param {string} fileText - the text written (wrapper, line ending and BOM restored)
 * @returns {Uint8Array}
 */
export function utf8BytesOf(fileText) {
  return new TextEncoder().encode(fileText);
}
