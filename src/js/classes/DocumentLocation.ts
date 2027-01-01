import type { FileReference } from "../fileReference.ts";

/**
 * Spec: INV-55.
 * Summary: The value shall hold the document's name, file reference and path.
 */
export default class DocumentLocation {
  declare fileName: string | null;
  declare fileHandle: FileReference | null;
  declare fullPath: string | null;
  declare readonly linkSource: object;

  /**
   * @purity pure
   * @param fullPath - the file's full path on the PC, known
   *   only for a file the PowerShell launcher opened (INV-105); else null
   */
  constructor(fileName: string | null, fileHandle: FileReference | null, fullPath: string | null = null, linkSource: object = Object.freeze({})) {
    this.fileName = fileName ?? null;
    this.fileHandle = fileHandle ?? null;
    this.fullPath = fullPath ?? null;
    this.linkSource = linkSource;
    Object.freeze(this);
  }

  /** @purity pure */
  get browserHandle(): FileReference | null {
    return this.fileHandle?.isLaunched ? null : this.fileHandle;
  }
}
