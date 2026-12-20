/**
 * Spec: INV-55.
 * Why: DocumentLifecycle holds exactly one current value and nothing else keeps a fileHandle, which is an opaque reference here that Entities never use.
 */
export default class DocumentLocation {
  declare fileName: string | null;
  declare fileHandle: object | null;
  declare fullPath: string | null;

  /**
   * @purity pure
   * @param fileHandle - FileSystemFileHandle, or null
   * @param fullPath - the file's full path on the PC, known
   *   only for a file the PowerShell launcher opened (INV-105); else null
   */
  constructor(fileName: string | null, fileHandle: object | null, fullPath: string | null = null) {
    this.fileName = fileName ?? null;
    this.fileHandle = fileHandle ?? null;
    this.fullPath = fullPath ?? null;
    Object.freeze(this);
  }
}
