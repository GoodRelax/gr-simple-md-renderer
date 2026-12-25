// Spec: INV-81 (4), INV-104.
// Why: The build makes an IIFE of src/js/bootScript.ts and puts it right after the markup as a classic
// script, so it runs while the rest of the file is still arriving.
// Summary: The core and the on-demand libraries shall share one global, window.__grsmdBoot, where the script after a data block calls arrive(name, data), a library's own script calls provide(name, lib), and the core calls takeEarlyInput().
// Summary: Until the core takes over, the receiver shall keep the browser from opening a dropped file (which would leave the page), and keep the last file dropped or text pasted in memory only, for the core to use as if it came now.

import {
  FILE_SYSTEM_HANDLE_SUPPORTED,
  LAUNCH_BLOCK_ID,
  requestDroppedHandle,
  isLaunchBlock,
  isOtherField,
  isTextDragOverField,
  canPasteStartDocument,
  readGrsmdUrl,
  readLaunchBlock,
} from "./earlyInput.ts";
import { dropKeptDocumentText } from "./restoredText.ts";
import { DATA_ID_PREFIX } from "./libraryNames.ts";
import type { Library } from "./libraryNames.ts";
import type { EarlyInput, LibrarySourcePort } from "./classes/LibraryLoader.ts";

/** Spec: INV-81 (4). */
export interface GrsmdBoot extends LibrarySourcePort {
  early: EarlyInput | null;
  /** Summary: The field shall hold the URL of the GRSMD.html that the launcher copied, or null (INV-125). */
  grsmdUrl: string | null;
  arrive: (name: string, data: Element | null) => void;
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

/**
 * Spec: INV-81 (4).
 * Summary: The function shall keep the last drop or paste on the page in boot.early, and return the function that ends this.
 * @purity non-pure
 */
function catchEarlyInput(doc: Document, boot: Pick<GrsmdBoot, "early">): () => void {
  /** @purity non-pure */
  const onDragOver = (e: DragEvent) => {
    if (!isTextDragOverField(e)) e.preventDefault();
  };

  /** @purity non-pure */
  const onDrop = (e: DragEvent) => {
    if (isTextDragOverField(e)) return;
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    const handlePromise = requestDroppedHandle(e.dataTransfer.items?.[0] ?? null, FILE_SYSTEM_HANDLE_SUPPORTED);
    boot.early = { kind: "drop", file, handlePromise };
  };

  /** @purity non-pure */
  const onPaste = (e: ClipboardEvent) => {
    const editor = doc.getElementById("editor") as HTMLTextAreaElement | null;
    if (isOtherField(e.target, editor)) return;
    const text = e.clipboardData?.getData("text/plain") ?? "";
    if (!canPasteStartDocument(editor?.value ?? "", text)) return;
    e.preventDefault();
    boot.early = { kind: "paste", text };
  };

  doc.addEventListener("dragover", onDragOver);
  doc.addEventListener("drop", onDrop);
  doc.addEventListener("paste", onPaste);
  /** @purity non-pure */
  return () => {
    doc.removeEventListener("dragover", onDragOver);
    doc.removeEventListener("drop", onDrop);
    doc.removeEventListener("paste", onPaste);
  };
}

/** @purity semi-pure-mutable */
function partOf<T extends HTMLElement>(doc: Document, id: string): T | null {
  return doc.getElementById(id) as T | null;
}

/** @purity non-pure */
export function installBoot(win: Window) {
  const boot: GrsmdBoot = {
    arrived: new Set(),
    data: new Map(), // Why: A name maps to its data block by reference, so a document's id never stands in (INV-81 (5)).
    provided: new Map(),
    onArrive: null,
    early: null,
    grsmdUrl: null,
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
      stopCatching();
      const early = boot.early;
      boot.early = null;
      return early;
    },
  };

  dropKeptDocumentText(partOf(win.document, "editor"), partOf(win.document, "editorTextOwner")); // Why: Nothing is typed yet, and Firefox and WebKit put the text back while they read the page.
  const stopCatching = catchEarlyInput(win.document, boot);
  takeLaunchBlock(win, boot);
  win.__grsmdBoot = boot;
}

/**
 * Spec: INV-104, INV-125.
 * Summary: The function shall read the launch block, remove it from the page, and keep its file as the early drop (no file handle), or leave no early input and one console warning when the block cannot be read.
 * Why: The URL of the GRSMD.html belongs to the page, not to the file, so it stays when another drop replaces the file.
 * @purity non-pure
 */
function takeLaunchBlock(win: Window, boot: Pick<GrsmdBoot, "early" | "grsmdUrl">) {
  const doc = win.document;
  const block = doc.getElementById(LAUNCH_BLOCK_ID);
  if (!isLaunchBlock(block, doc.head)) return;
  const launched = readLaunchBlock(block);
  boot.grsmdUrl = readGrsmdUrl(block);
  block.remove();
  if (!launched) {
    console.warn("GRSMD: the launch file could not be read.");
    return;
  }
  const { bytes, name, path, lastModified } = launched;
  const file = new win.File([bytes], name, lastModified === null ? {} : { lastModified });
  boot.early = { kind: "drop", file, handlePromise: null, launchPath: path, lastModified }; // Spec: INV-105, INV-104 (1).
}
