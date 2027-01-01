import { CONFIG } from "../config.ts";
import { extensionOf, PICKER_EXTENSION } from "../fileNames.ts";
import SaveTrace from "./SaveTrace.ts";
import type { SaveTraceContext, SaveTraceEnv } from "./SaveTrace.ts";
import type { FileAccessPort, FileFailure, FileOnDisk, PickedFile, SavedKind, WriteFailure } from "../savingPorts.ts";
import type { FileReference } from "../fileReference.ts";
import type LauncherFile from "./LauncherFile.ts";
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

// Spec: INV-25.
// Why: The errors of the browser are read only in this file, so the use cases know the reason alone.
const FAILURES: ReadonlyMap<string | undefined, FileFailure> = new Map([["SecurityError", "activationLost"], ["NotFoundError", "fileGone"]]);

/** @purity pure */
const nameOf = (error: unknown) => (error as { name?: string } | null)?.name;

/**
 * Summary: The function shall return the reason that an error of the browser stands for.
 * @purity pure
 */
const failureOf = (error: unknown): FileFailure => FAILURES.get(nameOf(error)) ?? "failed";

/**
 * Spec: INV-108.
 * Summary: The function shall return what an error of the save dialog stands for.
 * Why: Only the dialog answers an AbortError as a cancel, because the permission and the write give one for a failure.
 * @purity pure
 */
const refusalOf = (error: unknown): { failure: FileFailure | "canceled" } => ({ failure: nameOf(error) === "AbortError" ? "canceled" : failureOf(error) });

/**
 * @purity non-pure
 * @param lastModified - null: not known, so the file gets the time now
 */
export function createFile(bytes: Uint8Array, name: string, lastModified: number | null): File {
  return new File([bytes as Uint8Array<ArrayBuffer>], name, lastModified === null ? {} : { lastModified });
}

/**
 * Spec: INV-149.
 * Summary: The function shall obtain the readable file for a link without changing the save picker's starting place.
 * @purity semi-pure-mutable
 */
export function fileForLink(reference: FileSystemFileHandle): Promise<File> {
  return reference.getFile();
}

/** Spec: 5.14.7, INV-90, CON-14, CON-13, INV-109, INV-150. */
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

  // Section: non-pure

  /**
   * Summary: The method shall read a file for Reload: all its bytes (the baseline of the check before a save, and what the text is decoded from) and lastModified.
   * Why: check(file) runs before anything is read (the open checks by name and size, INV-18 (1) (4)), and what it throws rejects the read.
   * Spec: INV-18, INV-111 (6).
   * @purity non-pure
   */
  async readFile(
    fileHandle: FileReference,
    check: (file: { readonly size: number }) => void = () => undefined,
  ): Promise<{ bytes: Uint8Array; lastModified: number }> {
    const file = await (fileHandle as FileSystemFileHandle | LauncherFile).getFile();
    check(file);
    const bytes = new Uint8Array(await file.arrayBuffer());
    return { bytes, lastModified: file.lastModified };
  }

  /**
   * Summary: The method shall return the file a handle points to now, for the check before a save: gone when it is not there any more, unreadable for any other failure.
   * Why: A SecurityError here is no lost press, because reading needs none.
   * Spec: INV-111, INV-112.
   * @purity non-pure
   */
  async openFile(fileHandle: FileReference): Promise<FileOnDisk | "gone" | "unreadable"> {
    let file: File;
    try {
      file = await (fileHandle as FileSystemFileHandle | LauncherFile).getFile();
    } catch (error) {
      return failureOf(error) === "fileGone" ? "gone" : "unreadable";
    }
    /** @purity semi-pure-mutable */
    const readBytes = async () => {
      try {
        return new Uint8Array(await file.arrayBuffer());
      } catch {
        return null;
      }
    };
    return { size: file.size, lastModified: file.lastModified, readBytes };
  }

  /**
   * @purity non-pure
   * @returns lastModified of the file on disk (NotFoundError passes through)
   */
  async readLastModified(fileHandle: FileReference): Promise<number> {
    const file = await (fileHandle as FileSystemFileHandle | LauncherFile).getFile();
    return file.lastModified;
  }

  /**
   * Spec: INV-79.
   * Why: The next save dialog starts in the folder of the user's file, and nothing is stored (memory only).
   * @purity non-pure
   */
  noteFile(fileHandle: FileReference | null) {
    if (fileHandle && !fileHandle.isLaunched) this._lastFile = fileHandle as FileSystemFileHandle;
  }

  /**
   * Spec: INV-33.
   * Why: It is called synchronously inside the press handler, before any await, so the user activation is still valid.
   * @purity non-pure
   * @returns denied: also when the user closed the question of the browser
   */
  startPermissionRequest(fileHandle: FileReference): Promise<"granted" | FileFailure> {
    let trace: SaveTraceLike | null = null;
    try {
      trace = this._startFileTrace(fileHandle);
      this._traces.set(fileHandle, trace);
      if (fileHandle.isLaunched) return Promise.resolve("granted");
      const handle = fileHandle as FileSystemFileHandle;
      if (typeof handle.requestPermission !== "function") return Promise.resolve("granted");
      return Promise.resolve(handle.requestPermission({ mode: "readwrite" })).then(
        /** @purity non-pure */
        (state) => {
          (trace as SaveTraceLike).permission(state);
          return state === "granted" ? "granted" : "denied";
        },
        /** @purity non-pure */
        (error) => {
          (trace as SaveTraceLike).fail("permission", error);
          return failureOf(error);
        },
      );
    } catch (error) {
      trace?.fail("permission", error);
      return Promise.resolve(failureOf(error));
    }
  }

  /**
   * Spec: INV-33, INV-79.
   * Summary: The method shall start the dialog in the folder of the last file noted in this tab (startIn), or, without one, where the browser last saved with this dialog's id (the browser remembers that by itself), and note the chosen file.
   * @purity non-pure
   * @param otherNames - more names to keep out of the log (INV-109 (4))
   * @returns the chosen file, or canceled when the dialog ended with AbortError
   */
  startSavePicker(
    suggestedName: string,
    kind: SavedKind = "markdown",
    otherNames: string[] = [],
  ): Promise<PickedFile | { failure: FileFailure | "canceled" }> {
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
          return { fileHandle: handle, fileName: handle.name };
        },
        /** @purity non-pure */
        (error) => {
          (trace as SaveTraceLike).fail("picker", error);
          return refusalOf(error);
        },
      );
    } catch (error) {
      trace?.fail("picker", error);
      return Promise.resolve(refusalOf(error));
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

  writeFile(fileHandle: FileReference, data: string | Uint8Array): Promise<{ lastModified: number | null } | { failure: FileFailure }>;
  writeFile(fileHandle: FileReference, data: string | Uint8Array, seenBytes?: Uint8Array | null): Promise<{ lastModified: number | null } | WriteFailure | "changed">;

  /**
   * Spec: INV-39, INV-109, INV-150.
   * Why: On a failed write or close the writable is aborted before the failure is
   * answered, so no partial file is left open, and an abort that fails too does not hide that failure.
   * Why: Once the file is written, a failure to read its new lastModified gives
   * null instead of an error, because the save itself succeeded (the baseline becomes unknown).
   * @purity non-pure
   */
  async writeFile(
    fileHandle: FileReference,
    data: string | Uint8Array,
    seenBytes?: Uint8Array | null,
  ): Promise<{ lastModified: number | null } | WriteFailure | "changed"> {
    const trace = this._traces.get(fileHandle) ?? this._startFileTrace(fileHandle);
    this._traces.delete(fileHandle);
    if (fileHandle.isLaunched) return this._writeLaunchedFile(fileHandle as LauncherFile, data, seenBytes ?? null, trace);

    let writable: FileSystemWritableFileStream;
    try {
      writable = await (fileHandle as FileSystemFileHandle).createWritable();
    } catch (error) {
      trace.fail("createWritable", error);
      return { failure: failureOf(error) };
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
      return { failure: failureOf(error) };
    }
    try {
      return { lastModified: await this.readLastModified(fileHandle) };
    } catch {
      return { lastModified: null };
    }
  }

  /** @purity non-pure */
  async _writeLaunchedFile(
    file: LauncherFile,
    data: string | Uint8Array,
    seenBytes: Uint8Array | null,
    trace: SaveTraceLike,
  ): Promise<{ lastModified: number | null } | WriteFailure | "changed"> {
    const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
    const answer = await file.write(bytes, seenBytes);
    if (answer === "changed") trace.fail("write", { name: "LauncherFileChanged" });
    else if ("failure" in answer) trace.fail("write", { name: "LauncherWriteFailed" });
    else trace.ok("write");
    return answer;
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
    const link = document.createElement("a");
    const url = URL.createObjectURL(blob);
    try {
      link.href = url;
      link.download = suggestedName;
      link.style.display = "none";
      document.body.appendChild(link);
      link.click();
    } finally {
      try {
        link.remove();
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_URL_LIFETIME_MS);
      }
    }
  }

  /** @purity non-pure */
  _startFileTrace(fileHandle: FileReference): SaveTraceLike {
    const name = (fileHandle as FileSystemFileHandle | LauncherFile).name ?? "";
    return this._startTrace({ hasPickerId: null, hasStartIn: null, type: fileTypeOf(name), names: [name] });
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
