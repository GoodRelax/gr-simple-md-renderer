import { isSameDiskTarget, isSameStamp } from "../fileStamps.ts";
import type CheckFileChange from "./CheckFileChange.ts";
import type CurrentCodeDocument from "./CurrentCodeDocument.ts";
import type HoldMarkdownDocument from "./HoldMarkdownDocument.ts";
import type { DiskTarget } from "../fileStamps.ts";
import type { FileReference } from "../fileReference.ts";
import type { DiskNoticePort } from "../savingPorts.ts";

/** Summary: The type shall hold the two holders of the open document, the check of a file, and the port that tells the user. */
type DiskNoticeParts = {
  currentCodeDocument: Pick<CurrentCodeDocument, "fileHandle" | "diskBase">;
  documents: Pick<HoldMarkdownDocument, "location" | "session">;
  checkFileChange: Pick<CheckFileChange, "inspect">;
  notice: DiskNoticePort;
};

/** @purity pure */
const diskTargetOf = (fileHandle: FileReference | null | undefined, baselineBytes: Uint8Array | null | undefined): DiskTarget | null =>
  fileHandle && baselineBytes ? { fileHandle, baselineBytes } : null;

/**
 * Spec: INV-112.
 * Summary: The class shall read the open document's file again when it is asked to, and tell once when another program changed its content on disk.
 * Why: A notice before the user edits more saves merging the changes by hand later (owner ruling JGQA F6 = b).
 */
export default class TellFileChangedOnDisk {
  declare _parts: DiskNoticeParts;
  declare _isRunning: boolean;
  declare _isSaving: boolean;
  declare _told: { baselineBytes: Uint8Array; stamp: { size: number; lastModified: number } | null } | null;

  /** @purity non-pure */
  constructor(parts: DiskNoticeParts) {
    this._parts = parts;
    this._isRunning = false; // Spec: INV-112 (3).
    this._isSaving = false; // Summary: The field shall hold whether a save goes on, as noteSaving() heard last.
    // Spec: INV-112 (4).
    // Summary: The field shall hold the {baselineBytes, stamp} of the last notice, or null before the first one.
    this._told = null;
  }

  // Section: semi-pure-mutable

  /**
   * Spec: INV-112 (1).
   * Summary: The method shall return the file and the baseline bytes of the document to check, the code document in the code view, else the Markdown document, or null for none.
   * Why: A save in progress and a document without a handle or baseline bytes are not checked.
   * @purity semi-pure-mutable
   */
  _target(): DiskTarget | null {
    if (this._isSaving) return null;
    const { currentCodeDocument, documents } = this._parts;
    return (
      diskTargetOf(currentCodeDocument.fileHandle, currentCodeDocument.diskBase().baselineBytes) ??
      diskTargetOf(documents.location?.fileHandle, documents.session?.baselineFileBytes)
    );
  }

  /**
   * Spec: INV-112 (5), INV-112 (6).
   * Summary: The method shall tell whether a target is still the document to check, which it is not after another document opened, after a Reload or a save, and during a save.
   * @purity semi-pure-mutable
   */
  _isStillTarget(target: DiskTarget): boolean {
    return isSameDiskTarget(this._target(), target);
  }

  // Section: non-pure

  /**
   * Spec: 11-e, INV-112 (1).
   * Summary: The method shall remember whether a save goes on, and do nothing else.
   * @purity non-pure
   */
  noteSaving(isSaving: boolean) {
    this._isSaving = isSaving;
  }

  /**
   * Spec: INV-112 (2), INV-112 (3), INV-112 (4), INV-112 (5).
   * Summary: The method shall settle its promise when the check has ended, for tests and callers that wait.
   * @purity non-pure
   */
  async checkFile(): Promise<void> {
    if (this._isRunning) return;
    const target = this._target();
    if (!target) return;
    this._isRunning = true;
    let seen;
    try {
      seen = await this._parts.checkFileChange.inspect(target.fileHandle, target.baselineBytes);
    } finally {
      this._isRunning = false;
    }
    // Why: a file that is gone or can't be read is not told here; the next save tells it (INV-112 (2)).
    if (seen.state !== "changed" || !this._isStillTarget(target)) return;
    const told = this._told;
    const isToldAlready = told && told.baselineBytes === target.baselineBytes && isSameStamp(told.stamp, seen.stamp);
    if (isToldAlready) return;
    this._told = { baselineBytes: target.baselineBytes, stamp: seen.stamp };
    this._parts.notice.notifyDiskChanged(() => this._isStillTarget(target));
  }
}
