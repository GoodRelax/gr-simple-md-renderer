// Spec: INV-149, 5.32.2.
// Summary: The module shall find the source document's position in a folder using a file handle or the launcher's original bytes.

import type { FileReference } from "./fileReference.ts";

export type SourcePlace = {
  readonly fileHandle: FileReference | null;
  readonly fileName: string | null;
  readonly fullPath: string | null;
};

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
  if (place?.fileHandle) {
    const names = await folders.resolveInside(folder, place.fileHandle);
    return names?.length ? names.slice(0, -1) : null;
  }
  if (!place?.fullPath) return hasChosenFolder ? [] : null;
  const { fileName } = place;
  if (!fileName || !bytes) return null;
  return (await folders.matchesLaunch(folder, fileName, bytes)) ? [] : null;
}
