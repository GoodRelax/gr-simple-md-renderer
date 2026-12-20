// Spec: INV-81 (4), INV-104.
// Why: The build makes an IIFE of src/js/bootScript.ts and puts it right after the markup as a classic
// script, so it runs while the rest of the file is still arriving.
// Summary: The script defines the one global the core and the on-demand libraries share, window.__grsmdBoot, with
// arrive(name, data) (the script after a library's data block; data is that block, kept by reference),
// provide(name, lib) (a library's own script), shared (what the core lends the libraries, DOMPurify for
// mermaid) and takeEarlyInput() (the core takes the last drop or paste made before it ran).
// Why: Until the core takes over, a drop never makes the browser open the file (leaving the page), and the
// last file dropped or text pasted is kept in memory only, for the core to use as if it came now.
// Why: A launch block (the file a PowerShell launcher put in a copy of the page) is taken at once as the
// first such drop and removed from the page; the rules are the core's own (earlyInput.ts).

import {
  FILE_SYSTEM_HANDLE_SUPPORTED,
  LAUNCH_BLOCK_ID,
  dropHandlePromise,
  isLaunchBlock,
  isOtherField,
  pasteStartsDocument,
  readLaunchBlock,
} from "./earlyInput.ts";
import { DATA_ID_PREFIX } from "./libraryNames.ts";
import type { Library } from "./libraryNames.ts";

/** Spec: INV-81 (4). The last drop or paste made before the core ran. */
export type EarlyInput = {
  kind: "drop";
  file: File;
  handlePromise: Promise<FileSystemHandle | null> | null;
  launchPath?: string | null;
} | { kind: "paste"; text: string };

/** Spec: INV-81 (4). The global window.__grsmdBoot. */
export interface GrsmdBoot {
  /** Summary: the libraries whose data block is all in */
  arrived: Set<string>;
  /** Summary: name to its data block */
  data: Map<string, Element>;
  /** Summary: name to the library its script handed over */
  provided: Map<string, Library>;
  /** Summary: what the core lends the libraries */
  shared: Record<string, unknown>;
  onArrive: ((name: string) => void) | null;
  early: EarlyInput | null;
  arrive: (name: string, data: Element | null) => void;
  provide: (name: string, library: Library) => void;
  takeEarlyInput: () => EarlyInput | null;
}

/** @purity semi-pure-immutable */
function isDataBlock(data: Element | null, name: string): data is HTMLScriptElement {
  return data?.tagName === "SCRIPT" && (data as HTMLScriptElement).type === "text/plain" && data.id === `${DATA_ID_PREFIX}${name}`;
}

/**
 * Spec: INV-81 (2).
 * Why: The element the note passes is the one right before it, but the page may have put an element at the end
 * of <body> while the file was still arriving (mermaid's tooltip, when a document with a diagram opened
 * early) between a data block and its note, so those are skipped.
 * @purity semi-pure-immutable
 */
function nearestScript(element: Element | null): Element | null {
  let found = element;
  while (found && found.tagName !== "SCRIPT") found = found.previousElementSibling;
  return found;
}

/** @purity non-pure */
export function installBoot(win: Window) {
  const doc = win.document;
  const boot: GrsmdBoot = {
    arrived: new Set(),
    data: new Map(), // Why: A name maps to its data block by reference, so a document's id never stands in (INV-81 (5)).
    provided: new Map(),
    shared: {},
    onArrive: null,
    early: null,
    /**
     * @param data - the element right before the note
     * @purity non-pure
     */
    arrive(name: string, data: Element | null) {
      const block = nearestScript(data);
      if (isDataBlock(block, name)) boot.data.set(name, block);
      win.performance.mark(`grsmd-arrived-${name}`);
      boot.arrived.add(name);
      if (boot.onArrive) boot.onArrive(name);
    },
    /** @purity non-pure */
    provide(name: string, library: Library) {
      boot.provided.set(name, library);
    },
    /** @purity non-pure */
    takeEarlyInput(): EarlyInput | null {
      doc.removeEventListener("dragover", onDragOver);
      doc.removeEventListener("drop", onDrop);
      doc.removeEventListener("paste", onPaste);
      const early = boot.early;
      boot.early = null;
      return early;
    },
  };

  /** @purity non-pure */
  function onDragOver(e: DragEvent) {
    e.preventDefault();
  }

  /** @purity non-pure */
  function onDrop(e: DragEvent) {
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    const handlePromise = dropHandlePromise(e.dataTransfer.items?.[0], FILE_SYSTEM_HANDLE_SUPPORTED);
    boot.early = { kind: "drop", file, handlePromise };
  }

  /** @purity non-pure */
  function onPaste(e: ClipboardEvent) {
    const editor = doc.getElementById("editor") as HTMLTextAreaElement | null;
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
 */
function takeLaunchBlock(win: Window, boot: { early: EarlyInput | null }) {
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
  boot.early = { kind: "drop", file: new win.File([launched.bytes], launched.name), handlePromise: null, launchPath: launched.path };
}
