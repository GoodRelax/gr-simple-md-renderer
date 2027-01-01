import type CheckFileChange from "./CheckFileChange.ts";
import type { DiskBase } from "../fileStamps.ts";
import type { OverwriteAnswer, OverwriteConfirmPort } from "../savingPorts.ts";
import type { FileReference } from "../fileReference.ts";

/**
 * Spec: INV-111, 5.14.7.
 * Summary: The class shall ask before a save overwrites a file that changed, and ask again when the file changed once more during the question.
 */
export default class ConfirmOverwrite {
  declare _checkFileChange: CheckFileChange;

  /** @purity non-pure */
  constructor(checkFileChange: CheckFileChange) {
    this._checkFileChange = checkFileChange;
  }

  /**
   * Spec: INV-111 (1)-(5).
   * Summary: The method shall tell whether a save may write now: at once when the content is the same, else by the answer of the save conflict modal.
   * Why: After [Overwrite] the file is read again; when its content moved while the modal was open, the check starts again, so a write made during the question is not lost silently, and a change of the time alone does not ask again (owner ruling JGQA F4 = a).
   * @purity non-pure
   * @param check.baselineTime - the file time of the baseline; null: not known
   * @returns gone: the file is not there any more, so there is nothing to ask about (INV-25)
   */
  async confirm({ fileHandle, baselineBytes, baselineTime, confirmer }: {
    fileHandle: FileReference;
    confirmer: OverwriteConfirmPort;
  } & DiskBase): Promise<OverwriteAnswer> {
    for (;;) {
      const seen = await this._checkFileChange.inspect(fileHandle, baselineBytes, { readAll: true });
      if (seen.state === "same") return { answer: "mayWrite", seenBytes: baselineBytes };
      if (seen.state === "gone") return { answer: "gone" };
      const isConfirmed = await confirmer.confirmOverwrite({ reason: seen.state, baselineTime, diskTime: seen.diskTime });
      if (!isConfirmed) return { answer: "canceled" };
      if (fileHandle.isLaunched && seen.state === "unreadable") return { answer: "mayWrite", seenBytes: null }; // Why: The launcher writes only over content that was seen, so nothing is sent and the save fails (INV-111 (13-a)).
      const again = await this._checkFileChange.compareWithSeen(fileHandle, seen);
      if (again === "gone") return { answer: "gone" };
      if (again === "asSeen") return { answer: "mayWrite", seenBytes: seen.bytes };
    }
  }
}
