/**
 * Spec: INV-18 (1), INV-18 (4), INV-18 (5).
 * Why: A drop and a Reload (the file read from disk again) run the same checks and show the same alert, so reason is its key in CONFIG.fileDrop.messages.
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
