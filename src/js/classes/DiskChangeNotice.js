import { sameStamp } from "./FileChangeCheck.js";

/**
 * Summary: the check on the return to the tab (UI): when the user comes back, it reads the document's file again and tells once when its content changed on disk.
 * Why: a notice before the user edits more saves merging the changes by hand later; the owner asked whether a browser tells a page that the tab is back, and it does (visibilitychange and focus; owner ruling JGQA F6 = b).
 * Spec: INV-112.
 */
export default class DiskChangeNotice {
  /**
   * @purity non-pure
   * @param {Window} win - gives the focus event
   * @param {Document} doc - gives the visibilitychange event and visibilityState
   * @param {object} deps
   * @param {() => ({fileHandle: FileSystemFileHandle, baselineBytes: Uint8Array}|null)} deps.target - the document to check now, or null
   * @param {{inspect: (fileHandle: FileSystemFileHandle, baselineBytes: Uint8Array) => Promise<import("./FileChangeCheck.js").InspectResult>}} deps.check - FileChangeCheck
   * @param {(target: {fileHandle: FileSystemFileHandle, baselineBytes: Uint8Array}) => void} deps.notify - shows the toast with [Reload] for this target
   */
  constructor(win, doc, { target, check, notify }) {
    this._doc = doc;
    this._target = target;
    this._check = check;
    this._notify = notify;
    this._running = false; // Spec: INV-112 (3): one check at a time
    this._told = null; // Spec: INV-112 (4): {baselineBytes, stamp} of the last notice, or null
    /** @purity non-pure */
    doc.addEventListener("visibilitychange", () => {
      if (doc.visibilityState === "visible") this.checkNow();
    });
    win.addEventListener("focus", () => this.checkNow());
  }

  /**
   * Summary: check the current document once; the promise settles when the check has ended (for tests and callers that wait).
   * Why: events that come while a check runs are dropped, and a result is dropped when the document or its baseline changed during the read (INV-112 (3) (5)).
   * Spec: INV-112.
   * @purity non-pure
   * @returns {Promise<void>}
   */
  async checkNow() {
    if (this._running) return;
    const target = this._target();
    if (!target) return;
    this._running = true;
    let seen;
    try {
      seen = await this._check.inspect(target.fileHandle, target.baselineBytes);
    } catch {
      return; // Why: a file that is gone or can't be read is not told here; the next save tells it (INV-112 (2)).
    } finally {
      this._running = false;
    }
    if (seen.state !== "changed" || !this._isCurrent(target)) return;
    const told = this._told;
    if (told && told.baselineBytes === target.baselineBytes && sameStamp(told.stamp, seen.stamp)) return;
    this._told = { baselineBytes: target.baselineBytes, stamp: seen.stamp };
    this._notify(target);
  }

  /**
   * Summary: whether the target read is still the document to check (same handle and same baseline bytes, not saving).
   * @purity semi-pure-mutable
   * @param {{fileHandle: FileSystemFileHandle, baselineBytes: Uint8Array}} target
   * @returns {boolean}
   */
  _isCurrent(target) {
    const now = this._target();
    return now !== null && now.fileHandle === target.fileHandle && now.baselineBytes === target.baselineBytes;
  }
}
