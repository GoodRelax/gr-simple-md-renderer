// Spec: INV-81 (4), INV-104.
// Why: The build makes an IIFE of src/js/bootScript.js and puts it right after the markup as a classic
// script, so it runs while the rest of the file is still arriving.
// Why: It defines the one global the core and the on-demand libraries share, window.__grsmdBoot, with
// arrive(name, data) (the script after a library's data block; data is that block, kept by reference),
// provide(name, lib) (a library's own script), shared (what the core lends the libraries, DOMPurify for
// mermaid) and takeEarlyInput() (the core takes the last drop or paste made before it ran).
// Why: Until the core takes over, a drop never makes the browser open the file (leaving the page), and the
// last file dropped or text pasted is kept in memory only, for the core to use as if it came now.
// Why: A launch block (the file a PowerShell launcher put in a copy of the page) is taken at once as the
// first such drop and removed from the page; the rules are the core's own (earlyInput.js).

import {
  FILE_SYSTEM_HANDLE_SUPPORTED,
  LAUNCH_BLOCK_ID,
  dropHandlePromise,
  isLaunchBlock,
  isOtherField,
  pasteStartsDocument,
  readLaunchBlock,
} from "./earlyInput.js";
import { DATA_ID_PREFIX } from "./libraryNames.js";

/**
 * Spec: INV-81 (4). The last drop or paste made before the core ran.
 * @typedef {{kind: "drop", file: File, handlePromise: Promise<FileSystemHandle|null>|null, launchPath?: string|null}|{kind: "paste", text: string}} EarlyInput
 */

/**
 * Spec: INV-81 (4). The global window.__grsmdBoot.
 * @typedef {object} GrsmdBoot
 * @property {Set<string>} arrived - the libraries whose data block is all in
 * @property {Map<string, Element>} data - name to its data block
 * @property {Map<string, import("./libraryNames.js").Library>} provided - name to the library its script handed over
 * @property {Record<string, unknown>} shared - what the core lends the libraries
 * @property {((name: string) => void)|null} onArrive
 * @property {EarlyInput|null} early
 * @property {(name: string, data: Element|null) => void} arrive
 * @property {(name: string, library: import("./libraryNames.js").Library) => void} provide
 * @property {() => EarlyInput|null} takeEarlyInput
 */

/**
 * Why: The note that calls arrive() comes right after the block in the file.
 * @purity semi-pure-immutable
 * @param {Element|null} data
 * @param {string} name
 * @returns {data is HTMLScriptElement}
 */
function isDataBlock(data, name) {
  return data?.tagName === "SCRIPT" && /** @type {HTMLScriptElement} */ (data).type === "text/plain" && data.id === `${DATA_ID_PREFIX}${name}`;
}

/**
 * Spec: INV-81 (2).
 * Why: The element the note passes is the one right before it, but the page may have put an element at the end
 * of <body> while the file was still arriving (mermaid's tooltip, when a document with a diagram opened
 * early) between a data block and its note, so those are skipped.
 * @purity semi-pure-immutable
 * @param {Element|null} element
 * @returns {Element|null}
 */
function nearestScript(element) {
  let found = element;
  while (found && found.tagName !== "SCRIPT") found = found.previousElementSibling;
  return found;
}

/**
 * @purity non-pure
 * @param {Window} win
 */
export function installBoot(win) {
  const doc = win.document;
  /** @type {GrsmdBoot} */
  const boot = {
    arrived: new Set(),
    data: new Map(), // Why: A name maps to its data block by reference, so a document's id never stands in (INV-81 (5)).
    provided: new Map(),
    shared: {},
    onArrive: null,
    early: null,
    /**
     * @param {string} name
     * @param {Element|null} data - the element right before the note
     * @purity non-pure
     */
    arrive(name, data) {
      const block = nearestScript(data);
      if (isDataBlock(block, name)) boot.data.set(name, block);
      win.performance.mark(`grsmd-arrived-${name}`);
      boot.arrived.add(name);
      if (boot.onArrive) boot.onArrive(name);
    },
    /**
     * @param {string} name
     * @param {import("./libraryNames.js").Library} library
     * @purity non-pure
     */
    provide(name, library) {
      boot.provided.set(name, library);
    },
    /**
     * Why: When the core runs, the listeners here go and the last input is handed over.
     * @returns {EarlyInput|null}
     * @purity non-pure
     */
    takeEarlyInput() {
      doc.removeEventListener("dragover", onDragOver);
      doc.removeEventListener("drop", onDrop);
      doc.removeEventListener("paste", onPaste);
      const early = boot.early;
      boot.early = null;
      return early;
    },
  };

  /**
   * @param {DragEvent} e
   * @purity non-pure
   */
  function onDragOver(e) {
    e.preventDefault();
  }

  /**
   * @param {DragEvent} e
   * @purity non-pure
   */
  function onDrop(e) {
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    const handlePromise = dropHandlePromise(e.dataTransfer.items?.[0], FILE_SYSTEM_HANDLE_SUPPORTED);
    boot.early = { kind: "drop", file, handlePromise };
  }

  /**
   * @param {ClipboardEvent} e
   * @purity non-pure
   */
  function onPaste(e) {
    const editor = /** @type {HTMLTextAreaElement|null} */ (doc.getElementById("editor"));
    if (isOtherField(e.target, editor)) return;
    const text = e.clipboardData?.getData("text/plain") ?? "";
    if (!pasteStartsDocument(editor?.value ?? "", text)) return;
    e.preventDefault();
    boot.early = { kind: "paste", text };
  }

  doc.addEventListener("dragover", onDragOver);
  doc.addEventListener("drop", onDrop);
  doc.addEventListener("paste", onPaste);
  takeLaunchBlock(win, boot);
  win.__grsmdBoot = boot;
}

/**
 * Spec: INV-104.
 * Summary: The function shall read the launch block, remove it from the page, and keep its file as the early drop (no file handle), or leave no early input and one console warning when the block cannot be read.
 * @purity non-pure
 * @param {Window} win
 * @param {{early: EarlyInput|null}} boot
 */
function takeLaunchBlock(win, boot) {
  const doc = win.document;
  const block = doc.getElementById(LAUNCH_BLOCK_ID);
  if (!isLaunchBlock(block, doc.head)) return;
  const launched = readLaunchBlock(block);
  block.remove();
  if (!launched) {
    console.warn("GRSMD: the launch file could not be read.");
    return;
  }
  // Spec: INV-105.
  // Why: The full path goes with the file for [Save], and is null when unknown.
  boot.early = { kind: "drop", file: new win.File([launched.bytes], launched.name), handlePromise: null, launchPath: launched.path };
}
