// Spec: INV-149, 5.32.
// Summary: The adapter shall choose and walk a folder with read access only.

import { isLinkedDocumentPath, isLinkedName } from "../linkedFilePath.ts";
import { isMissingEntryError } from "../domLinkedFiles.ts";
import type { SharedPlace } from "../domLinkedFiles.ts";
import { areSameBytes } from "../ranges.ts";
import { errorNameForLog } from "../textTransforms.ts";
import { fileForLink } from "./LocalFileAccess.ts";
import type { FileReference } from "../fileReference.ts";

type Picker = (options: { mode: "read"; startIn?: FileSystemHandle }) => Promise<FileSystemDirectoryHandle>;

export type LinkedFile = { file: File; handle: FileSystemFileHandle };

export type { SharedPlace };

/**
 * Spec: INV-149.
 * Summary: The class shall use the folder picker, resolve and the named children of a directory without creating or listing entries.
 */
export default class FolderAccess {
  declare _pick: Picker | null;
  declare _clipboard: Pick<Clipboard, "writeText"> | null;

  /**
   * Spec: INV-149.
   * Why: The browser's picker needs its window as receiver, and other browsers have no picker.
   * @purity non-pure
   */
  constructor(pick: Picker | null = window.showDirectoryPicker?.bind(window) ?? null, clipboard: Pick<Clipboard, "writeText"> | null = navigator.clipboard ?? null) {
    this._pick = pick;
    this._clipboard = clipboard;
  }

  /**
   * Spec: INV-149.
   * @purity semi-pure-immutable
   */
  get isSupported(): boolean {
    return this._pick !== null;
  }

  /**
   * Spec: INV-149.
   * @purity non-pure
   */
  async copyFolder(path: string): Promise<boolean> {
    try {
      if (!this._clipboard) return false;
      await this._clipboard.writeText(path);
      return true;
    } catch (error) {
      console.error("Copying the path of the folder failed:", errorNameForLog(error));
      return false;
    }
  }

  /**
   * Spec: INV-149.
   * Summary: The method shall return null for cancellation and let a refusal to read reach the caller.
   * @purity non-pure
   */
  async pickFolder(start: FileReference | FileSystemDirectoryHandle | null): Promise<FileSystemDirectoryHandle | null> {
    if (!this._pick) return null;
    try {
      return await this._pick(start ? { mode: "read", startIn: start as FileSystemHandle } : { mode: "read" });
    } catch (error) {
      if ((error as { name?: string } | null)?.name === "AbortError") return null;
      throw error;
    }
  }

  /**
   * Spec: INV-149.
   * @purity semi-pure-mutable
   */
  async resolveInside(folder: FileSystemDirectoryHandle, child: FileReference | FileSystemDirectoryHandle): Promise<string[] | null> {
    const names = await folder.resolve(child as FileSystemHandle);
    return names?.every(isLinkedName) ? names : null;
  }

  /**
   * Spec: INV-149.
   * Why: A file's name and time alone cannot identify the document the launcher read.
   * @purity semi-pure-mutable
   */
  async matchesLaunch(folder: FileSystemDirectoryHandle, name: string, bytes: Uint8Array): Promise<boolean> {
    if (!isLinkedName(name)) return false;
    try {
      const handle = await folder.getFileHandle(name);
      const file = await fileForLink(handle);
      if (file.name !== name || file.size !== bytes.length) return false;
      const content = new Uint8Array(await file.arrayBuffer());
      return areSameBytes(content, bytes);
    } catch (error) {
      if (isMissingEntryError(error)) return false;
      throw error;
    }
  }

  /**
   * Spec: INV-149.
   * Summary: The method shall follow only previously checked child names with the default create setting of false.
   * @purity semi-pure-mutable
   */
  async readTarget(folder: FileSystemDirectoryHandle, names: string[]): Promise<LinkedFile | "notFound"> {
    if (!isLinkedDocumentPath(names)) throw new TypeError("Invalid linked path");
    try {
      let parent = folder;
      for (const name of names.slice(0, -1)) parent = await parent.getDirectoryHandle(name);
      const handle = await parent.getFileHandle(names[names.length - 1]);
      const file = await fileForLink(handle);
      if (!isLinkedDocumentPath([file.name])) throw new TypeError("Invalid linked file name");
      return { file, handle };
    } catch (error) {
      if (isMissingEntryError(error)) return "notFound";
      throw error;
    }
  }

  /**
   * Spec: INV-149.
   * Why: A cloned handle may be present without read access in this tab, so both the folder walk and the file read must work here.
   * @purity non-pure
   */
  async readUsablePlace(place: SharedPlace): Promise<SharedPlace | "inconsistent" | null> {
    try {
      const { folder, handle, names } = place;
      const actual = await this.resolveInside(folder, handle);
      if (!actual || actual.length !== names.length) return "inconsistent";
      if (!actual.every((name, at) => name.toLowerCase() === names[at].toLowerCase())) return "inconsistent";
      const found = await this.readTarget(folder, actual);
      if (found === "notFound") return null;
      await fileForLink(handle);
      return { folder, handle, names: actual };
    } catch (error) {
      console.error("Linked folder check failed", errorNameForLog(error));
      return null;
    }
  }
}
