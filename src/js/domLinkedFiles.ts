// Spec: INV-149, 5.32.3.

import { isLinkedDocumentPath } from "./linkedFilePath.ts";

export type SharedPlace = {
  folder: FileSystemDirectoryHandle;
  handle: FileSystemFileHandle;
  names: string[];
};

export type Delivery = { file: File; names: string[]; folder?: FileSystemDirectoryHandle; handle?: FileSystemFileHandle };
export type Received = { file: File; place: SharedPlace | null };

/** @purity pure */
export function canCloseTab(hasOpeningRequested: boolean, hasTextToLose: boolean): boolean {
  return !hasOpeningRequested && !hasTextToLose;
}

/** @purity pure */
export function isMissingEntryError(error: unknown): boolean {
  const name = (error as { name?: string } | null)?.name;
  return name === "NotFoundError" || name === "TypeMismatchError";
}

/** @purity semi-pure-immutable */
export function deliveryOf(value: unknown): Received | null {
  if (!value || typeof value !== "object") return null;
  const { file, names, folder, handle } = value as Partial<Delivery>;
  if (!(file instanceof File) || !isLinkedDocumentPath(names)) return null;
  if (names.at(-1) !== file.name) return null;
  const keys = Object.keys(value);
  if (keys.length === 2) return { file, place: null };
  if (keys.length !== 4 || folder?.kind !== "directory") return null;
  if (handle?.kind !== "file" || handle.name !== file.name) return null;
  const hasMethods = typeof folder.resolve === "function" && typeof folder.getFileHandle === "function" && typeof handle.getFile === "function";
  if (!hasMethods) return null;
  return { file, place: { folder, handle, names } };
}
