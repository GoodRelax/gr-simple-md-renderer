import { CONFIG } from "../config.ts";
import { areSameBytes } from "../ranges.ts";
import type { FileAccessPort } from "../savingPorts.ts";
import { isSameStamp } from "../fileStamps.ts";
import type { FileReference } from "../fileReference.ts";

/** Summary: The type shall be what became of a file since it was last looked at. */
export type SeenAgain = "asSeen" | "moved" | "gone";

/**
 * Summary: The class shall tell whether a file changed, by reading it again and comparing its bytes with the baseline (the bytes GRSMD read or wrote last).
 * Why: comparing the time only told a time change (OneDrive) as a change and missed writers that keep the time; the bytes tell what a save would lose (owner ruling JGQA F1 = a).
 * Spec: INV-111, 5.14.7.
 */
export type InspectResult = {
  state: "same" | "changed" | "unreadable" | "gone";
  diskTime: number | null;
  stamp: { size: number; lastModified: number } | null;
  bytes: Uint8Array | null;
};

export default class CheckFileChange {
  declare fileAccess: Pick<FileAccessPort, "openFile">;

  /**
   * @purity non-pure
   * @param fileAccess - FileAccessPort
   */
  constructor(fileAccess: Pick<FileAccessPort, "openFile">) {
    this.fileAccess = fileAccess;
  }

  /**
   * Summary: If the size differs from the baseline, then the method shall report a change, with bytes included only when `readAll` is set and the file is within the read limit.
   * Why: A file that is gone is told apart, because a save has its own toast for it (INV-25); any other failure, and a document without baseline bytes, is "unreadable".
   * Spec: INV-111 (1)-(3), (13).
   * @purity non-pure
   * @param options - readAll: read the content also when the size differs and is within the limit, and return it (the version the modal shows)
   */
  async inspect(
    fileHandle: FileReference,
    baselineBytes: Uint8Array | null,
    { readAll = false }: { readAll?: boolean } = {},
  ): Promise<InspectResult> {
    const file = await this.fileAccess.openFile(fileHandle);
    if (file === "gone" || file === "unreadable") return { state: file, diskTime: null, stamp: null, bytes: null };
    const stamp = { size: file.size, lastModified: file.lastModified };
    const seen: (state: InspectResult["state"], bytes?: Uint8Array | null) => InspectResult = (state, bytes = null) => ({ state, diskTime: file.lastModified, stamp, bytes });
    if (!baselineBytes) return seen("unreadable");
    if (file.size !== baselineBytes.length) {
      const canReadChangedFile = readAll && file.size <= CONFIG.fileDrop.maxBytes;
      return seen("changed", canReadChangedFile ? await file.readBytes() : null);
    }
    const bytes = await file.readBytes();
    if (!bytes) return seen("unreadable");
    return seen(areSameBytes(bytes, baselineBytes) ? "same" : "changed", bytes);
  }

  /**
   * Summary: The method shall tell whether the file is gone, or still the version the modal showed: the same size and time, or the same size and bytes when only the time moved.
   * Why: A file that can't be read now counts as unchanged only when it couldn't be read when the modal showed it either.
   * Spec: INV-111 (5).
   * @purity non-pure
   * @param seen - what the modal showed
   */
  async compareWithSeen(
    fileHandle: FileReference,
    seen: { stamp: { size: number; lastModified: number } | null; bytes: Uint8Array | null },
  ): Promise<SeenAgain> {
    const file = await this.fileAccess.openFile(fileHandle);
    if (file === "gone") return "gone";
    if (file === "unreadable") return seen.stamp === null ? "asSeen" : "moved";
    const stamp = { size: file.size, lastModified: file.lastModified };
    if (isSameStamp(stamp, seen.stamp)) return "asSeen";
    if (!seen.bytes || stamp.size !== seen.bytes.length) return "moved";
    const bytes = await file.readBytes();
    return bytes !== null && areSameBytes(bytes, seen.bytes) ? "asSeen" : "moved";
  }
}
