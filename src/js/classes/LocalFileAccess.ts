import { CONFIG } from "../config.ts";
import { extensionOf, PICKER_EXTENSION } from "../fileNames.ts";
import SaveTrace from "./SaveTrace.ts";
import type { SaveTraceContext, SaveTraceEnv } from "./SaveTrace.ts";
import type { FileAccessPort, SavedKind } from "../savingPorts.ts";
import { fileTypeOf, silentTrace } from "../saveTraceText.ts";
import type { SaveTraceLike } from "../saveTraceText.ts";

// Spec: 5.14.7.
// Why: A download's blob: URL need not be revoked at once: a minute leaves the
// browser all the time it may take to read the blob (a margin).
const DOWNLOAD_URL_LIFETIME_MS = 60000;

// Spec: INV-137 (4).
// Why: The browser answers at once, and a save that waits longer than this for the answer would only look stuck.
const SAME_FILE_LIMIT_MS = 2000;

/** Summary: The type shall be one file type of the save dialog. */
type SavePickerType = { description?: string; accept: Record<string, string[]> };

/**
 * Spec: INV-90.
 * Summary: The function shall return the file types that the save dialog offers for a name: those of Markdown for a Markdown document, the file's own extension for a code document, and none for an extension that the dialog does not take.
 * Why: The save dialog keeps the extension of its file type on the name, so the type of a code file is its own extension, and "all files" stays offered so that the user can change it.
 * Why: The browser puts the type's own extension behind a name that has none of the type's, so both extensions of Markdown are in one type.
 * @purity semi-pure-immutable
 */
export function pickerTypesOf(name: string, kind: SavedKind): SavePickerType[] {
  if (kind === "markdown") return [{ description: CONFIG.messages.edit.saveFileType, accept: { "text/markdown": [".md", ".markdown"] } }];
  const extension = extensionOf(name);
  if (!PICKER_EXTENSION.test(extension)) return [];
  return [{ description: CONFIG.messages.codeEdit.fileType(extension.slice(1).toUpperCase()), accept: { "text/plain": [extension] } }];
}

/**
 * @purity non-pure
 * @param lastModified - null: not known, so the file gets the time now
 */
export function createFile(bytes: Uint8Array, name: string, lastModified: number | null): File {
  return new File([bytes as Uint8Array<ArrayBuffer>], name, lastModified === null ? {} : { lastModified });
}

/**
 * Spec: 5.14.7, INV-90, CON-14, CON-13, INV-109.
 * Summary: The class shall use only the File System Access API and blob: downloads (no network and no browser storage), and write one line to the console for each step of a save (SaveTrace).
 */
export default class LocalFileAccess implements FileAccessPort {
  declare _win: { showSaveFilePicker?: (options?: SaveFilePickerOptions) => Promise<FileSystemFileHandle> };
  declare _lastFile: FileSystemFileHandle | null;
  declare _traceEnvironment: () => SaveTraceEnv;
  declare _traces: WeakMap<object, SaveTraceLike>;

  /**
   * @purity non-pure
   * @param win - window (injected for tests)
   * @param traceEnvironment - SaveTrace.environment (injected for tests)
   */
  constructor(
    win: { showSaveFilePicker?: (options?: SaveFilePickerOptions) => Promise<FileSystemFileHandle> } = window,
    traceEnvironment: () => SaveTraceEnv = SaveTrace.environment,
  ) {
    this._win = win;
    this._lastFile = null; // Summary: The field shall hold the last file dropped or chosen in this tab (memory only, INV-79), or null when there is none yet.
    this._traceEnvironment = traceEnvironment;
    this._traces = new WeakMap(); // Summary: The field shall hold the SaveTrace of the save that will write each file handle (INV-109).
  }

  // Section: semi-pure-immutable

  /**
   * Why: Chrome and Edge can write in place, and Firefox cannot.
   * @purity semi-pure-immutable
   */
  canWriteInPlace(): boolean {
    return typeof this._win.showSaveFilePicker === "function";
  }

  // Section: semi-pure-mutable

  /**
   * Summary: The method shall read a file for Reload: all its bytes (the baseline of the check before a save, and what the text is decoded from) and lastModified.
   * Why: check(file) runs before anything is read (the open checks by name and size, INV-18 (1) (4)), and what it throws rejects the read.
   * Spec: INV-18, INV-111 (6).
   * @purity semi-pure-mutable
   */
  async readFile(
    fileHandle: FileSystemFileHandle,
    check: (file: File) => void = () => undefined,
  ): Promise<{ bytes: Uint8Array; lastModified: number }> {
    const file = await fileHandle.getFile();
    check(file);
    const bytes = new Uint8Array(await file.arrayBuffer());
    return { bytes, lastModified: file.lastModified };
  }

  /**
   * Summary: The method shall return the file a handle points to now, for the check before a save (NotFoundError passes through).
   * Spec: INV-111, INV-112.
   * @purity semi-pure-mutable
   */
  getFile(fileHandle: FileSystemFileHandle): Promise<File> {
    return fileHandle.getFile();
  }

  /**
   * @purity semi-pure-mutable
   * @returns lastModified of the file on disk (NotFoundError passes through)
   */
  async readLastModified(fileHandle: FileSystemFileHandle): Promise<number> {
    const file = await fileHandle.getFile();
    return file.lastModified;
  }

  // Section: non-pure

  /**
   * Spec: INV-79.
   * Why: The next save dialog starts in the folder of the user's file, and nothing is stored (memory only).
   * @purity non-pure
   */
  noteFile(fileHandle: FileSystemFileHandle | null) {
    if (fileHandle) this._lastFile = fileHandle;
  }

  /**
   * Spec: INV-33.
   * Why: It is called synchronously inside the press handler, before any await, so the user activation is still valid.
   * @purity non-pure
   * @returns "granted" | "denied" | "prompt"
   */
  startPermissionRequest(fileHandle: FileSystemFileHandle): Promise<string> {
    let trace: SaveTraceLike | null = null;
    try {
      trace = this._startTrace({ hasPickerId: null, hasStartIn: null, type: fileTypeOf(fileHandle.name ?? ""), names: [fileHandle.name ?? ""] });
      this._traces.set(fileHandle, trace);
      if (typeof fileHandle.requestPermission !== "function") return Promise.resolve("granted");
      return Promise.resolve(fileHandle.requestPermission({ mode: "readwrite" })).then(
        /** @purity non-pure */
        (state) => {
          (trace as SaveTraceLike).permission(state);
          return state;
        },
        /** @purity non-pure */
        (error) => {
          (trace as SaveTraceLike).fail("permission", error);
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
   * @param otherNames - more names to keep out of the log (INV-109 (4))
   * @returns the chosen FileSystemFileHandle
   */
  startSavePicker(
    suggestedName: string,
    kind: SavedKind = "markdown",
    otherNames: string[] = [],
  ): Promise<FileSystemFileHandle> {
    let trace: SaveTraceLike | null = null;
    try {
      const types = pickerTypesOf(suggestedName, kind);
      const options: { id: string; suggestedName: string; types?: SavePickerType[]; startIn?: FileSystemFileHandle } = { id: CONFIG.edit.savePickerId, suggestedName };
      if (types.length > 0) options.types = types;
      if (this._lastFile) options.startIn = this._lastFile;
      trace = this._startTrace({ hasPickerId: Boolean(options.id), hasStartIn: Boolean(options.startIn), type: fileTypeOf(types), names: [suggestedName, ...otherNames] });
      return Promise.resolve((this._win.showSaveFilePicker as (options?: SaveFilePickerOptions) => Promise<FileSystemFileHandle>)(options)).then(
        /** @purity non-pure */
        (handle) => {
          (trace as SaveTraceLike).addName(handle?.name ?? "");
          (trace as SaveTraceLike).ok("picker");
          if (handle && typeof handle === "object") this._traces.set(handle, trace as SaveTraceLike);
          this.noteFile(handle);
          return handle;
        },
        /** @purity non-pure */
        (error) => {
          (trace as SaveTraceLike).fail("picker", error);
          throw error;
        },
      );
    } catch (error) {
      trace?.fail("picker", error);
      return Promise.reject(error);
    }
  }

  /**
   * Spec: INV-137 (4).
   * Summary: The method shall tell whether two handles stand for one file.
   * Why: When the browser cannot tell, or not in SAME_FILE_LIMIT_MS, the answer is no, because the save goes on all the same and only asks once more than it must.
   * @purity non-pure
   */
  async isSameFile(one: FileSystemFileHandle, other: FileSystemFileHandle): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    /** @purity non-pure */
    const noAnswer = new Promise<boolean>((resolve) => (timer = setTimeout(() => resolve(false), SAME_FILE_LIMIT_MS)));
    try {
      return await Promise.race([one.isSameEntry(other), noAnswer]);
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Spec: INV-39, INV-109.
   * Why: On a failed write or close the writable is aborted before the error is
   * passed on, so no partial file is left open, and an abort that fails too does not hide that error.
   * Why: Once the file is written, a failure to read its new lastModified gives
   * null instead of an error, because the save itself succeeded (the baseline becomes unknown).
   * Summary: The method shall log a line for each of createWritable, write and close, in the trace of the save that started this write (a new one without it).
   * @purity non-pure
   * @param data - the text, or the encoded bytes of a code file (INV-90)
   * @returns lastModified after the write, or null
   */
  async writeFile(fileHandle: FileSystemFileHandle, data: string | Uint8Array): Promise<number | null> {
    const trace =
      this._traces.get(fileHandle) ??
      this._startTrace({ hasPickerId: null, hasStartIn: null, type: fileTypeOf(fileHandle.name ?? ""), names: [fileHandle.name ?? ""] });
    this._traces.delete(fileHandle);
    let writable: FileSystemWritableFileStream;
    try {
      writable = await fileHandle.createWritable();
    } catch (error) {
      trace.fail("createWritable", error);
      throw error;
    }
    trace.ok("createWritable");
    let step = "write";
    try {
      await writable.write(data as string | Uint8Array<ArrayBuffer>);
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
   * Spec: INV-90, INV-33.
   * Summary: The method shall download a .md text by default, or the bytes of a code file with their own type.
   * Why: The link is clicked synchronously (inside the press handler), and the URL
   * is revoked a minute later (DOWNLOAD_URL_LIFETIME_MS) so that the browser has read it first.
   * @purity non-pure
   */
  startDownload(suggestedName: string, data: string | Uint8Array, mimeType = "text/markdown;charset=utf-8") {
    const blob = new Blob([data as BlobPart], { type: mimeType });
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

  /**
   * Spec: INV-109, INV-109 (6).
   * Summary: The method shall start the trace's clock now (at the press).
   * Why: When it cannot be made, a silent one is used, so the log never changes the save.
   * @purity non-pure
   * @param context - see SaveTrace
   */
  _startTrace(context: SaveTraceContext): SaveTraceLike {
    try {
      return new SaveTrace(context, this._traceEnvironment());
    } catch {
      return silentTrace();
    }
  }
}
