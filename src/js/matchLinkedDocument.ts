// Spec: INV-149, 5.32.2.
// Summary: The module shall find the source document's position in a folder using a browser handle or the document's disk baseline.

import type { FileReference } from "./fileReference.ts";

export type SourcePlace = {
  readonly fileName: string | null;
  readonly fullPath: string | null;
  readonly linkSource?: object;
} & ({ readonly browserHandle: FileReference | null } | { readonly fileHandle: FileReference | null });

/** @purity pure */
export function browserHandleOf(place: SourcePlace | null): FileReference | null {
  if (place === null) return null;
  if ("browserHandle" in place) return place.browserHandle;
  return place.fileHandle?.isLaunched ? null : place.fileHandle;
}

export type FolderProofPort<Folder> = {
  resolveInside: (folder: Folder, child: FileReference | Folder) => Promise<string[] | null>;
  matchesLaunch: (folder: Folder, name: string, bytes: Uint8Array) => Promise<boolean>;
};

/**
 * Spec: INV-149, 5.32.2.
 * @purity semi-pure-mutable
 */
export async function matchLinkedDocument<Folder>(
  folders: FolderProofPort<Folder>,
  folder: Folder,
  place: SourcePlace | null,
  bytes: Uint8Array | null,
  hasChosenFolder = false,
): Promise<string[] | null> {
  const browserHandle = browserHandleOf(place);
  if (browserHandle !== null) {
    const names = await folders.resolveInside(folder, browserHandle);
    return names?.length ? names.slice(0, -1) : null;
  }
  if (!place?.fullPath) return hasChosenFolder ? [] : null;
  const { fileName } = place;
  if (!fileName || !bytes) return null;
  return (await folders.matchesLaunch(folder, fileName, bytes)) ? [] : null;
}
