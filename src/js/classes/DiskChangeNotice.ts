import { isSameStamp } from "./CheckFileChange.ts";
import type { InspectResult } from "./CheckFileChange.ts";
import type { DiskTarget } from "./DocumentLifecycle.ts";

/**
 * Summary: When the user comes back to the tab, the class shall read the document's file again and tell once when its content changed on disk.
 * Why: a notice before the user edits more saves merging the changes by hand later; the owner asked whether a browser tells a page that the tab is back, and it does (visibilitychange and focus; owner ruling JGQA F6 = b).
 * Spec: INV-112.
 */
export default class DiskChangeNotice {
  declare _doc: Document;
  declare _target: () => (DiskTarget | null);
  declare _check: { inspect: (fileHandle: FileSystemFileHandle, baselineBytes: Uint8Array) => Promise<InspectResult> };
  declare _notify: (target: DiskTarget) => void;
  declare _isRunning: boolean;
  declare _told: {
    baselineBytes: Uint8Array<ArrayBufferLike>;
    stamp: { size: number; lastModified: number } | null;
  } | null;

  /**
   * @purity non-pure
   * @param win - gives the focus event
   * @param doc - gives the visibilitychange event and visibilityState
   * @param deps.target - the document to check now, or null
   * @param deps.check - CheckFileChange
   * @param deps.notify - shows the toast with [Reload] for this target
   */
  constructor(win: Window, doc: Document, { target, check, notify }: {
    target: () => (DiskTarget | null);
    check: { inspect: (fileHandle: FileSystemFileHandle, baselineBytes: Uint8Array) => Promise<InspectResult> };
    notify: (target: DiskTarget) => void;
  }) {
    this._doc = doc;
    this._target = target;
    this._check = check;
    this._notify = notify;
    this._isRunning = false; // Spec: INV-112 (3).
    // Spec: INV-112 (4).
    // Summary: The field shall hold the {baselineBytes, stamp} of the last notice, or null before the first one.
    this._told = null;
    /** @purity non-pure */
    doc.addEventListener("visibilitychange", () => {
      if (doc.visibilityState === "visible") this.checkNow();
    });
    win.addEventListener("focus", () => this.checkNow());
  }

  /**
   * Summary: When the check has ended, the method shall settle its promise, for tests and callers that wait.
   * Spec: INV-112 (3), INV-112 (5).
   * @purity non-pure
   */
  async checkNow(): Promise<void> {
    if (this._isRunning) return;
    const target = this._target();
    if (!target) return;
    this._isRunning = true;
    let seen;
    try {
      seen = await this._check.inspect(target.fileHandle, target.baselineBytes);
    } catch {
      return; // Why: a file that is gone or can't be read is not told here; the next save tells it (INV-112 (2)).
    } finally {
      this._isRunning = false;
    }
    if (seen.state !== "changed" || !this._isTargetCurrentDocument(target)) return;
    const told = this._told;
    const isToldAlready = told && told.baselineBytes === target.baselineBytes && isSameStamp(told.stamp, seen.stamp);
    if (isToldAlready) return;
    this._told = { baselineBytes: target.baselineBytes, stamp: seen.stamp };
    this._notify(target);
  }

  /**
   * Summary: The method shall tell whether the target read is still the document to check (same handle and same baseline bytes, not saving).
   * @purity semi-pure-mutable
   */
  _isTargetCurrentDocument(target: DiskTarget): boolean {
    const now = this._target();
    return now !== null && now.fileHandle === target.fileHandle && now.baselineBytes === target.baselineBytes;
  }
}
