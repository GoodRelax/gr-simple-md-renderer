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
