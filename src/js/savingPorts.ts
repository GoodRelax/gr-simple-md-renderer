// Spec: 5.14.7, 5.16.7.
// Summary: The module shall hold the ports and the values of the save use cases, types only, which the adapters implement and main.ts wires.
// Why: The adapters, the classes that hold and save a document, and the dialog share these types, so none of them imports another for a type, as the parts of the drawing use renderingPorts.ts.

import type { CONFIG } from "./config.ts";
import type { DiskBase } from "./fileStamps.ts";

export type EditMessages = typeof CONFIG.messages.edit;

export type OverwriteConfirmPort = {
  confirmOverwrite: (facts: { reason: "changed" | "unreadable"; baselineTime: number | null; diskTime: number | null }) => Promise<boolean>;
};

/** Summary: The type shall be the answer to the question whether a save may overwrite its file. */
export type OverwriteAnswer = "mayWrite" | "canceled";

/** Summary: The port shall ask before a save writes over what it would lose: a file that changed, or one whose text could not be read whole (INV-89 (11)). */
export interface SaveConfirmPort extends OverwriteConfirmPort {
  confirmLossyWrite: () => boolean;
}

/** Summary: The port shall tell the user of a save that wrote nothing: the lines (1-based) that the encoding cannot write, and the download to offer (INV-108). */
export interface SaveOutcomePort {
  tellUnencodable(encoding: string, lines: readonly number[]): void;
  offerDownload(offer: DownloadOffer): void;
}

/** Summary: The type shall be one file type of the save dialog. */
export type SavePickerType = { description?: string; accept: Record<string, string[]> };

/**
 * Spec: 5.14.7.
 * Summary: The port shall be the file access as the save and reload use cases call it (LocalFileAccess implements it).
 */
export interface FileAccessPort {
  canWriteInPlace(): boolean;
  noteFile(fileHandle: FileSystemFileHandle | null): void;
  getFile(fileHandle: FileSystemFileHandle): Promise<File>;
  readFile(fileHandle: FileSystemFileHandle, check?: (file: File) => void): Promise<{ bytes: Uint8Array; lastModified: number }>;
  writeFile(fileHandle: FileSystemFileHandle, data: string | Uint8Array): Promise<number | null>;
  startPermissionRequest(fileHandle: FileSystemFileHandle): Promise<string>;
  startSavePicker(suggestedName: string, types?: SavePickerType[], otherNames?: string[]): Promise<FileSystemFileHandle>;
  isSameFile(one: FileSystemFileHandle, other: FileSystemFileHandle): Promise<boolean>;
  startDownload(suggestedName: string, data: string | Uint8Array, mimeType?: string): void;
}

/** Summary: The type shall be the way to the file, which the caller opens inside the press (INV-33). */
export type SaveAccess = { way: "download" } | OwnFileAccess | PickedFileAccess;
export type OwnFileAccess = { way: "ownFile"; fileHandle: FileSystemFileHandle; permission: Promise<string> };
export type PickedFileAccess = { way: "pickedFile"; picked: Promise<FileSystemFileHandle> };

/** Summary: The type shall hold what the save dialog offers (without types: Markdown), and other names to keep out of the log (INV-109 (4)). */
export type OfferedFile = { fileName: string; types?: SavePickerType[]; otherNames?: string[] };

/** Summary: The type shall hold what goes into a file, and beside it what the caller wants back with the outcome. */
export type FileContent = { data: string | Uint8Array };

/** Summary: The type shall be one write of a document's file, as WriteDocumentFile takes it. */
export type WriteRequest<Content extends FileContent> = {
  access: SaveAccess;
  fileName: string; // Summary: The field shall hold the document's name now.
  fileToRecognize: FileSystemFileHandle | null; // Summary: The field shall hold the file that a picked file is compared with, or null to compare with none, because the answer can hold the write for 2 s.
  diskBase: DiskBase;
  contentFor: (pickedName: string | null) => Content | null; // Summary: The function shall make the content under the name that the user picked, or under the document's own name for null, or return null after it told the user why nothing can be written.
  mimeType?: string;
  confirmer: OverwriteConfirmPort;
};

/** Summary: The type shall hold what goes to which file; isRecognized tells that the file is the document's own, or fileToRecognize. */
export type FileToWrite<Content extends FileContent> = {
  fileHandle: FileSystemFileHandle;
  fileName: string;
  isRecognized: boolean;
  content: Content;
};

/** Summary: The type shall hold what was written and where, with the file's time, or null when it could not be read. */
export type WrittenFile<Content extends FileContent> = FileToWrite<Content> & { lastModified: number | null };

/** Summary: The type shall be the end of a write, by its event of 11-e, with the toast. */
export type WriteOutcome<Content extends FileContent> =
  | WrittenOutcome<Content>
  | UnwrittenOutcome;
export type WrittenOutcome<Content extends FileContent> = { event: "fileWritten"; message: string; written: WrittenFile<Content> };
export type UnwrittenOutcome = { event: "downloadStarted" | "writeFailed"; message: string } | { event: "saveCanceled"; downloadOffer?: DownloadOffer };

/** Summary: The type shall be the handle that a write takes and gives back. */
export type SavedFileHandle = WrittenFile<FileContent>["fileHandle"];

/** Summary: The type shall be the file of a code document as a save wrote it. */
export type SavedCodeFile = File;

/** Summary: The type shall be the download that a toast offers when the save dialog ended with AbortError (INV-108), with isMadeUtf8 for a file read in another encoding that it writes in UTF-8. */
export type DownloadOffer = { fileName: string; start: () => void; isMadeUtf8?: boolean };
