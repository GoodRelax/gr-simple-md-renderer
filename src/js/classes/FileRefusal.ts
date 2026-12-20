/**
 * Spec: INV-18 (1), INV-18 (4), INV-18 (5).
 * Summary: The open checks shall throw it for a file they refuse, with reason as the key of its alert in CONFIG.fileDrop.messages.
 */
export default class FileRefusal extends Error {
  declare reason: "tooLarge" | "notAllowed" | "binaryFile";

  /** @purity pure */
  constructor(reason: "tooLarge" | "notAllowed" | "binaryFile") {
    super(reason);
    this.reason = reason;
  }
}
