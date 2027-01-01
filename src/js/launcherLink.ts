import type { FileReference } from "./fileReference.ts";

/** Spec: INV-150, 11-z. */
export type LauncherLinkFailure = "linkLost" | "requestUnanswered" | "requestDenied" | "writeRejected" | "fileChanged" | "fileGone";

/**
 * Spec: INV-149 (7), INV-150.
 * Summary: The type shall hold how the page reaches the launcher, the text that only the launcher can answer with, and the way from the folder of the links to the folder of the file when the launcher opens links.
 */
export type LauncherAddress = { readonly port: number; readonly key: string; readonly proof: string; readonly folderNames?: readonly string[] };

/** Summary: The type shall be the address of the page that the launcher made for a linked file, or why there is none. */
export type LinkedCopy = { readonly url: string } | "notFound" | "refused";

/** Spec: INV-150, 11-z. */
export interface LaunchedFile extends FileReference {
  readonly isLaunched: true;
  readonly name: string;
  readonly folderNames: readonly string[] | null;
  requestCopy(names: readonly string[]): Promise<LinkedCopy>;
  openLink(): void;
  closeLink(): void;
  listen(listener: (failure: LauncherLinkFailure) => void): void;
}
