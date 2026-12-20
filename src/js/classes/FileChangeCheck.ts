import type { OverwriteConfirmPort } from "./SaveDocumentAs.ts";

/**
 * Summary: Before a save overwrites a file, the class shall read the file again and compare its bytes with the baseline (the bytes GRSMD read or wrote last).
 * Why: comparing the time only told a time change (OneDrive) as a change and missed writers that keep the time; the bytes tell what a save would lose (owner ruling JGQA F1 = a).
 * Spec: INV-111, 5.14.7.
 */
export type InspectResult = {
  state: "same" | "changed" | "unreadable";
  diskTime: number | null;
  stamp: { size: number; lastModified: number } | null;
  bytes: Uint8Array | null;
};

export default class FileChangeCheck {
  declare fileAccess: { getFile: (fileHandle: FileSystemFileHandle) => Promise<File> };

  /**
   * @purity non-pure
   * @param fileAccess - MarkdownFileAccess
   */
  constructor(fileAccess: { getFile: (fileHandle: FileSystemFileHandle) => Promise<File> }) {
    this.fileAccess = fileAccess;
  }

  /**
   * Summary: The method shall read the file and compare it with the baseline bytes, and take a size that differs as a change without reading the content.
   * Why: NotFoundError passes through, so the caller keeps its own toast for a file that is gone (INV-25); any other failure, and a document without baseline bytes, is "unreadable".
   * Spec: INV-111 (1)-(3).
   * @purity non-pure
   * @param options - readAll: read the content also when the size differs, and return it (the version the modal shows)
   * @throws {DOMException} NotFoundError
   */
  async inspect(
    fileHandle: FileSystemFileHandle,
    baselineBytes: Uint8Array | null,
    { readAll = false }: { readAll?: boolean } = {},
  ): Promise<InspectResult> {
    let file;
    try {
      file = await this.fileAccess.getFile(fileHandle);
    } catch (error) {
      if ((error as { name?: string } | null)?.name === "NotFoundError") throw error;
      return { state: "unreadable", diskTime: null, stamp: null, bytes: null };
    }
    const stamp = { size: file.size, lastModified: file.lastModified };
    const seen: (state: InspectResult["state"], bytes?: Uint8Array | null) => InspectResult = (state, bytes = null) => ({ state, diskTime: file.lastModified, stamp, bytes });
    if (!baselineBytes) return seen("unreadable");
    if (file.size !== baselineBytes.length) return seen("changed", readAll ? await readBytes(file) : null);
    const bytes = await readBytes(file);
    if (!bytes) return seen("unreadable");
    return seen(sameBytes(bytes, baselineBytes) ? "same" : "changed", bytes);
  }

  /**
   * Summary: The method shall tell whether a save may write now: true at once when the content is the same, else the answer of the save conflict modal.
   * Why: after [Overwrite] the file is read again; when its content moved while the modal was open, the check starts again, so a write made during the question is not lost silently, and a change of the time alone does not ask again (owner ruling JGQA F4 = a).
   * Spec: INV-111 (1)-(5).
   * @purity non-pure
   * @param check.baselineTime - the file time of the baseline; a symbol (LAST_MODIFIED_UNKNOWN) or null when not known
   * @param check.confirmer - OverwriteConfirmPort
   * @returns true: write; false: [Cancel]
   * @throws {DOMException} NotFoundError
   */
  async confirmBeforeWrite({ fileHandle, baselineBytes, baselineTime, confirmer }: {
    fileHandle: FileSystemFileHandle;
    baselineBytes: Uint8Array | null;
    baselineTime: number | null | symbol;
    confirmer: OverwriteConfirmPort;
  }): Promise<boolean> {
    const shownBaseline = typeof baselineTime === "number" ? baselineTime : null;
    for (;;) {
      const seen = await this.inspect(fileHandle, baselineBytes, { readAll: true });
      if (seen.state === "same") return true;
      const overwrite = await confirmer.confirmOverwrite({ reason: seen.state, baselineTime: shownBaseline, diskTime: seen.diskTime });
      if (!overwrite) return false;
      if (await this._stillShown(fileHandle, seen)) return true;
    }
  }

  /**
   * Summary: The method shall tell whether the file is still the version the modal showed: the same size and time, or the same size and bytes when only the time moved.
   * Why: NotFoundError passes through; a file that can't be read now counts as unchanged only when it couldn't be read when the modal showed it either.
   * Spec: INV-111 (5).
   * @purity non-pure
   * @param seen - what the modal showed
   */
  async _stillShown(
    fileHandle: FileSystemFileHandle,
    seen: { stamp: { size: number; lastModified: number } | null; bytes: Uint8Array | null },
  ): Promise<boolean> {
    let file;
    try {
      file = await this.fileAccess.getFile(fileHandle);
    } catch (error) {
      if ((error as { name?: string } | null)?.name === "NotFoundError") throw error;
      return seen.stamp === null;
    }
    const stamp = { size: file.size, lastModified: file.lastModified };
    if (sameStamp(stamp, seen.stamp)) return true;
    if (!seen.bytes || stamp.size !== seen.bytes.length) return false;
    const bytes = await readBytes(file);
    return bytes !== null && sameBytes(bytes, seen.bytes);
  }
}

/**
 * Summary: The function shall return the whole content of a file, or null when it can't be read.
 * @purity non-pure
 */
async function readBytes(file: File): Promise<Uint8Array | null> {
  try {
    return new Uint8Array(await file.arrayBuffer());
  } catch {
    return null;
  }
}

/** @purity pure */
export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Summary: The function shall tell whether two stamps name the same version of a file (null only equals null).
 * @purity pure
 */
export function sameStamp(
  a: { size: number; lastModified: number } | null,
  b: { size: number; lastModified: number } | null,
): boolean {
  if (a === null || b === null) return a === b;
  return a.size === b.size && a.lastModified === b.lastModified;
}
