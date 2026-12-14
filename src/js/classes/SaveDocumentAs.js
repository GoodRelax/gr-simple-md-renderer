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
 * Save as (UseCase, spec 5.14.7): write to a file chosen in the save dialog,
 * or download when the browser cannot write files in place (INV-26).
 * It never touches the UI; the caller shows the outcome.
 *
 * SaveRequest: { session, location, bodyText, permissionOrPicker, confirmer }.
 * permissionOrPicker is the save-dialog promise, already started by the
 * caller inside the press handler (INV-33).
 *
 * SaveOutcome: { status, documentId, session, location, message,
 * downloadOffer? }, where status is "saved" | "downloadStarted" | "canceled"
 * | "failed". downloadOffer ({ fileName, start() }, INV-108) is set only
 * when the save dialog ended with AbortError: start() downloads the file
 * text of this save instead (call it inside a press, INV-33).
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
   * The download (no write API) starts synchronously, before the first await,
   * so it still runs inside the user activation of the press (INV-33).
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
        // INV-108: a cancel and a save the browser did not write (Edge, R5)
        // both end so; the caller offers the download either way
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
   * An outcome that leaves the session and the location as they were.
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
   * Toast text for a failure (INV-25).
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
 * Summary: the bytes a save writes for a file text: its UTF-8 encoding.
 * Why: a writable stream writes a string as UTF-8 (lone surrogates as U+FFFD, as TextEncoder does), so these bytes are the bytes on the disk and the baseline of the next check.
 * Spec: INV-111 (6).
 * @purity pure
 * @param {string} fileText - the text written (wrapper, line ending and BOM restored)
 * @returns {Uint8Array}
 */
export function utf8BytesOf(fileText) {
  return new TextEncoder().encode(fileText);
}
