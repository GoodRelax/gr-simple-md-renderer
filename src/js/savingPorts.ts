// Spec: 5.14.7, 5.16.7.
// Summary: The module shall hold the ports and the values of the save use cases, types only, which the adapters implement and main.ts wires.
// Why: The adapters, the lifecycle and the dialog need these types and not the class that saves, as the parts of the drawing use renderingPorts.ts.

import type { CONFIG } from "./config.ts";
import type DocumentLocation from "./classes/DocumentLocation.ts";
import type DocumentSession from "./classes/DocumentSession.ts";

export type EditMessages = typeof CONFIG.messages.edit;

export type OverwriteConfirmPort = {
  confirmOverwrite: (facts: { reason: "changed" | "unreadable"; baselineTime: number | null; diskTime: number | null }) => Promise<boolean>;
};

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

/** Summary: The type shall hold what a file held when it was last read or written here: its bytes and its time, or null for what is not known. */
export type DiskBase = { baselineBytes: Uint8Array | null; baselineTime: number | null };

/** Summary: The type shall hold the file on the disk and the bytes it had at the last load or save. */
export type DiskTarget = { fileHandle: FileSystemFileHandle; baselineBytes: Uint8Array };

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
  | { event: "fileWritten"; message: string; written: WrittenFile<Content> }
  | { event: "downloadStarted" | "writeFailed"; message: string }
  | { event: "saveCanceled"; downloadOffer?: DownloadOffer };

export type SaveRequest = {
  session: DocumentSession;
  location: DocumentLocation;
  bodyText: string;
  permissionOrPicker: Promise<unknown> | null;
  confirmer: OverwriteConfirmPort;
};

/** Summary: The type shall be the download that a toast offers when the save dialog ended with AbortError (INV-108), with isMadeUtf8 for a file read in another encoding that it writes in UTF-8. */
export type DownloadOffer = { fileName: string; start: () => void; isMadeUtf8?: boolean };

export type SaveOutcome = {
  status: "saved" | "downloadStarted" | "canceled" | "failed";
  documentId: number;
  session: DocumentSession;
  location: DocumentLocation;
  message: string | null;
  isMadeUtf8?: boolean;
  downloadOffer?: DownloadOffer;
};
