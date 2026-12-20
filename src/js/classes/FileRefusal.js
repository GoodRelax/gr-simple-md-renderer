/**
 * Spec: INV-18 (1), INV-18 (4), INV-18 (5).
 * Summary: The open checks throw it for a file they refuse, and reason is the key of its alert in CONFIG.fileDrop.messages.
 */
export default class FileRefusal extends Error {
  /**
   * @purity pure
   * @param {"tooLarge"|"notAllowed"|"binaryFile"} reason
   */
  constructor(reason) {
    super(reason);
    this.reason = reason;
  }
}
