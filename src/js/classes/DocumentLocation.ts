import type { FileReference } from "../fileReference.ts";

/**
 * Spec: INV-55.
 * Summary: The value shall tell where the document is saved, with a fileHandle that Entities never look into.
 */
export default class DocumentLocation {
  declare fileName: string | null;
  declare fileHandle: FileReference | null;
  declare fullPath: string | null;

  /**
   * @purity pure
   * @param fullPath - the file's full path on the PC, known
   *   only for a file the PowerShell launcher opened (INV-105); else null
   */
  constructor(fileName: string | null, fileHandle: FileReference | null, fullPath: string | null = null) {
    this.fileName = fileName ?? null;
    this.fileHandle = fileHandle ?? null;
    this.fullPath = fullPath ?? null;
    Object.freeze(this);
  }
}
