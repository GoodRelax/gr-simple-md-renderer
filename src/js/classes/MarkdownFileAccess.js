import { CONFIG } from "../config.js";
import SaveTrace, { typeOf } from "./SaveTrace.js";

// Spec: 5.14.7.
// Why: A download's blob: URL need not be revoked at once: a minute leaves the
// browser all the time it may take to read the blob (a margin).
const DOWNLOAD_URL_LIFETIME_MS = 60000;

/**
 * @typedef {{description?: string, accept: Record<string, string[]>}} SavePickerType
 */

/**
 * Spec: 5.14.7, INV-90, CON-14, CON-13, INV-109.
 * Summary: The class shall use only the File System Access API and blob: downloads (no network and no browser storage), and write one line to the console for each step of a save (SaveTrace).
 */
export default class MarkdownFileAccess {
  /**
   * @purity non-pure
   * @param {{showSaveFilePicker?: (options?: SaveFilePickerOptions) => Promise<FileSystemFileHandle>}} [win] - window (injected for tests)
   * @param {() => import("./SaveTrace.js").SaveTraceEnv} [traceEnvironment] - SaveTrace.environment (injected for tests)
   */
  constructor(win = window, traceEnvironment = SaveTrace.environment) {
    this._win = win;
    /** @type {FileSystemFileHandle|null} */
    this._lastFile = null; // Summary: The field shall hold the last file dropped or chosen in this tab (memory only, INV-79), or null when there is none yet.
    this._traceEnvironment = traceEnvironment;
    /** @type {WeakMap<object, import("./SaveTrace.js").SaveTraceLike>} */
    this._traces = new WeakMap(); // Summary: The field shall hold the SaveTrace of the save that will write each file handle (INV-109).
  }

  /**
   * Spec: INV-79.
   * Why: The next save dialog starts in the folder of the user's file, and nothing is stored (memory only).
   * @purity non-pure
   * @param {FileSystemFileHandle|null} fileHandle
   */
  noteFile(fileHandle) {
    if (fileHandle) this._lastFile = fileHandle;
  }

  /**
   * Why: Chrome and Edge can write in place, and Firefox cannot.
   * @purity semi-pure-immutable
   * @returns {boolean}
   */
  canWriteInPlace() {
    return typeof this._win.showSaveFilePicker === "function";
  }

  /**
   * Spec: INV-33.
   * Why: It is called synchronously inside the press handler, before any await, so the user activation is still valid.
   * @purity non-pure
   * @param {FileSystemFileHandle} fileHandle
   * @returns {Promise<string>} "granted" | "denied" | "prompt"
   */
  startPermissionRequest(fileHandle) {
    /** @type {import("./SaveTrace.js").SaveTraceLike|null} */
    let trace = null;
    try {
      trace = this._startTrace({ id: null, startIn: null, type: typeOf(fileHandle.name ?? ""), names: [fileHandle.name] });
      this._traces.set(fileHandle, trace);
      if (typeof fileHandle.requestPermission !== "function") return Promise.resolve("granted");
      return Promise.resolve(fileHandle.requestPermission({ mode: "readwrite" })).then(
        /** @purity non-pure */
        (state) => {
          /** @type {import("./SaveTrace.js").SaveTraceLike} */ (trace).permission(state);
          return state;
        },
        /** @purity non-pure */
        (error) => {
          /** @type {import("./SaveTrace.js").SaveTraceLike} */ (trace).fail("permission", error);
          throw error;
        },
      );
    } catch (error) {
      trace?.fail("permission", error);
      return Promise.reject(error);
    }
  }

  /**
   * Spec: INV-33, INV-79.
   * Summary: The method shall start the dialog in the folder of the last file noted in this tab (startIn), or, without one, where the browser last saved with this dialog's id (the browser remembers that by itself), and note the chosen file.
   * @purity non-pure
   * @param {string} suggestedName
   * @param {SavePickerType[]} [types] - the file types offered; default: Markdown.
   *   An empty list offers all files only (a code file without an extension)
   * @param {string[]} [otherNames] - more names to keep out of the log (INV-109 (4))
   * @returns {Promise<FileSystemFileHandle>} the chosen FileSystemFileHandle
   */
  startSavePicker(suggestedName, types = [{ description: CONFIG.messages.edit.saveFileType, accept: { "text/markdown": [".md"] } }], otherNames = []) {
    /** @type {import("./SaveTrace.js").SaveTraceLike|null} */
    let trace = null;
    try {
      /** @type {{id: string, suggestedName: string, types?: SavePickerType[], startIn?: FileSystemFileHandle}} */
      const options = { id: CONFIG.edit.savePickerId, suggestedName };
      if (types.length > 0) options.types = types;
      if (this._lastFile) options.startIn = this._lastFile;
      trace = this._startTrace({ id: Boolean(options.id), startIn: Boolean(options.startIn), type: typeOf(types), names: [suggestedName, ...otherNames] });
      return Promise.resolve(/** @type {(options?: SaveFilePickerOptions) => Promise<FileSystemFileHandle>} */ (this._win.showSaveFilePicker)(options)).then(
        /** @purity non-pure */
        (handle) => {
          /** @type {import("./SaveTrace.js").SaveTraceLike} */ (trace).addName(handle?.name);
          /** @type {import("./SaveTrace.js").SaveTraceLike} */ (trace).ok("picker");
          if (handle && typeof handle === "object") this._traces.set(handle, /** @type {import("./SaveTrace.js").SaveTraceLike} */ (trace));
          this.noteFile(handle);
          return handle;
        },
        /** @purity non-pure */
        (error) => {
          /** @type {import("./SaveTrace.js").SaveTraceLike} */ (trace).fail("picker", error);
          throw error;
        },
      );
    } catch (error) {
      trace?.fail("picker", error);
      return Promise.reject(error);
    }
  }

  /**
   * Summary: The method shall read a file for Reload: all its bytes (the baseline of the check before a save), the first bytes (the BOM), the text decoded as File.text() does (UTF-8, the BOM dropped) and lastModified.
   * Why: check(file) runs before anything is read (the open checks by name and size, INV-18 (1) (4)), and what it throws rejects the read; the text is decoded from the same bytes, so the text and the baseline bytes are one version of the file.
   * Spec: INV-18, INV-111 (6).
   * @purity semi-pure-mutable
   * @param {FileSystemFileHandle} fileHandle
   * @param {(file: File) => void} [check]
   * @returns {Promise<{bytes: Uint8Array, bytesHead: Uint8Array, text: string, lastModified: number}>}
   */
  async readFile(fileHandle, check = () => undefined) {
    const file = await fileHandle.getFile();
    check(file);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const text = new TextDecoder("utf-8").decode(bytes);
    return { bytes, bytesHead: bytes.slice(0, 3), text, lastModified: file.lastModified };
  }

  /**
   * Summary: The method shall return the file a handle points to now, for the check before a save (NotFoundError passes through).
   * Spec: INV-111, INV-112.
   * @purity semi-pure-mutable
   * @param {FileSystemFileHandle} fileHandle
   * @returns {Promise<File>}
   */
  getFile(fileHandle) {
    return fileHandle.getFile();
  }

  /**
   * @purity semi-pure-mutable
   * @param {FileSystemFileHandle} fileHandle
   * @returns {Promise<number>} lastModified of the file on disk (NotFoundError passes through)
   */
  async readLastModified(fileHandle) {
    const file = await fileHandle.getFile();
    return file.lastModified;
  }

  /**
   * Spec: INV-39, INV-109.
   * Why: On a failed write or close the writable is aborted before the error is
   * passed on, so no partial file is left open, and an abort that fails too does not hide that error.
   * Why: Once the file is written, a failure to read its new lastModified gives
   * null instead of an error, because the save itself succeeded (the baseline becomes unknown).
   * Summary: The method shall log a line for each of createWritable, write and close, in the trace of the save that started this write (a new one without it).
   * @purity non-pure
   * @param {FileSystemFileHandle} fileHandle
   * @param {string|Uint8Array} data - the text, or the encoded bytes of a code file (INV-90)
   * @returns {Promise<number|null>} lastModified after the write, or null
   */
  async writeFile(fileHandle, data) {
    const trace =
      this._traces.get(fileHandle) ??
      this._startTrace({ id: null, startIn: null, type: typeOf(fileHandle.name ?? ""), names: [fileHandle.name] });
    this._traces.delete(fileHandle);
    /** @type {FileSystemWritableFileStream} */
    let writable;
    try {
      writable = await fileHandle.createWritable();
    } catch (error) {
      trace.fail("createWritable", error);
      throw error;
    }
    trace.ok("createWritable");
    let step = "write";
    try {
      await writable.write(/** @type {string|Uint8Array<ArrayBuffer>} */ (data));
      trace.ok("write");
      step = "close";
      await writable.close();
      trace.ok("close");
    } catch (error) {
      trace.fail(step, error);
      try {
        await writable.abort();
      } catch {
        // Why: The abort error is dropped, because the write or close error is the one to report.
      }
      throw error;
    }
    try {
      return await this.readLastModified(fileHandle);
    } catch {
      return null;
    }
  }

  /**
   * Spec: INV-109, INV-109 (6).
   * Summary: The method shall start the trace's clock now (at the press).
   * Why: When it cannot be made, a silent one is used, so the log never changes the save.
   * @purity non-pure
   * @param {import("./SaveTrace.js").SaveTraceContext} context - see SaveTrace
   * @returns {import("./SaveTrace.js").SaveTraceLike}
   */
  _startTrace(context) {
    try {
      return new SaveTrace(context, this._traceEnvironment());
    } catch {
      return SaveTrace.silent();
    }
  }

  /**
   * Spec: INV-90, INV-33.
   * Summary: The method shall download a .md text by default, or the bytes of a code file with their own type.
   * Why: The link is clicked synchronously (inside the press handler), and the URL
   * is revoked a minute later (DOWNLOAD_URL_LIFETIME_MS) so that the browser has read it first.
   * @purity non-pure
   * @param {string} suggestedName
   * @param {string|Uint8Array} data
   * @param {string} [mimeType]
   */
  startDownload(suggestedName, data, mimeType = "text/markdown;charset=utf-8") {
    const blob = new Blob([/** @type {BlobPart} */ (data)], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = suggestedName;
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_URL_LIFETIME_MS);
  }
}
