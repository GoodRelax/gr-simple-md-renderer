/**
 * Spec: INV-55.
 * Summary: The value shall tell where the document is saved, with a fileHandle that is an opaque reference Entities never use.
 */
export default class DocumentLocation {
  /**
   * @purity pure
   * @param {string|null} fileName
   * @param {object|null} fileHandle - FileSystemFileHandle, or null
   * @param {string|null} [fullPath] - the file's full path on the PC, known
   *   only for a file the PowerShell launcher opened (INV-105); else null
   */
  constructor(fileName, fileHandle, fullPath = null) {
    this.fileName = fileName ?? null;
    this.fileHandle = fileHandle ?? null;
    this.fullPath = fullPath ?? null;
    Object.freeze(this);
  }
}
