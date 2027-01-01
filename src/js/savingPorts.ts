// Spec: 5.14.7, 5.16.7.
// Summary: The module shall hold the ports and the values of the save use cases, types only, which the adapters implement and main.ts wires.
// Why: The adapters, the classes that hold and save a document, and the dialog share these types, so none of them imports another for a type, as the parts of the drawing use renderingPorts.ts.

import type { DiskBase } from "./fileStamps.ts";
import type { FileReference } from "./fileReference.ts";
import type { FullPathLinkNotice } from "./fullPathLinks.ts";

export type OverwriteConfirmPort = {
  confirmOverwrite: (facts: { reason: "changed" | "unreadable"; baselineTime: number | null; diskTime: number | null }) => Promise<boolean>;
};

export type OverwriteAnswer =
  | { answer: "mayWrite"; seenBytes: Uint8Array | null }
  | { answer: "canceled" }
  | { answer: "gone" };

/** Summary: The port shall ask before a save writes over what it would lose: a file that changed, or one whose text could not be read whole (INV-89 (11)). */
export interface SaveConfirmPort extends OverwriteConfirmPort {
  confirmLossyWrite: () => boolean;
}

/** Summary: The port shall take into the Markdown document what the user is still typing, before a save reads the document. */
export interface EditsToSavePort {
  /** Summary: The method shall ask first when the text of #editor is about to be taken in (INV-56), and return false when nothing may start. */
  confirmStart(): boolean;
  /** Summary: The method shall give the texts that wait to go into the body. */
  openTexts(): string[];
  /** Summary: The method shall go on with then when the open edits are in the document, or with failed when they could not go in. */
  commitEdits(then: () => void, failed: (error: unknown) => boolean): void;
}

/** Summary: The port shall tell whether the open editor or cell of a block holds a change that is not in the body yet. */
export interface UncommittedTextPort {
  hasUncommittedChange(): boolean;
}

/** Summary: The port shall tell of the text of #editor whether it differs from the document that was drawn, and whether it is text of the initial state that is no document yet (INV-21 (18)). */
export interface TopEditorTextPort {
  isChangedSinceRender(): boolean;
  hasUnopenedText(): boolean;
}

/** Summary: The port shall tell the user how a save ended: the lines (1-based) that the encoding cannot write, the download to offer (INV-108), and what became of a save of the Markdown document. */
export interface SaveOutcomePort {
  tellUnencodable(encoding: string, lines: readonly number[]): void;
  offerDownload(offer: DownloadOffer): void;
  saveFinished(result: SaveResult): void;
}

/** Summary: The port shall tell the user that another program changed the file of the document, and offer a Reload. */
export interface DiskNoticePort {
  /** Summary: The method shall ask isStillTarget when the user takes the offer, and reload only the document that was looked at (INV-112 (6)). */
  notifyDiskChanged(isStillTarget: () => boolean): void;
}

/**
 * Spec: INV-147.
 * Summary: The function shall count the links with a full path in the text that was written, and return the notice when one is due.
 * Why: It reads the whole text, so the user hears of the save before it runs.
 */
export type MakeFullPathNotice = () => FullPathLinkNotice | null;

/** Summary: The type shall be what became of a save: isApplied tells that the document took what was written as its base, told is the end to tell the user, or null after a cancel, and isMadeUtf8 tells that a file read in another encoding was written in UTF-8. */
export type SaveResult = {
  isApplied: boolean;
  told: ToldEnd | null;
  downloadOffer?: DownloadOffer;
  isMadeUtf8?: boolean;
  makeFullPathNotice?: MakeFullPathNotice;
};

/** Summary: The type shall be the kind of a document to save, which decides the file types that the save dialog offers. */
export type SavedKind = "markdown" | "code";

/** Summary: The type shall be why the browser did not open or write a file: the press was over (INV-33), the file is not there any more, the user did not allow it, or anything else. */
export type FileFailure = "activationLost" | "fileGone" | "denied" | "failed";

/**
 * Spec: INV-150.
 * Summary: The type shall be a write that failed, with the name of the file that holds the new content when the document lost its own name.
 */
export type WriteFailure = { readonly failure: FileFailure | "writeUnanswered"; readonly keptIn?: string };

/** Summary: The type shall be the file that the user picked in the save dialog, with its name. */
export type PickedFile = { fileHandle: FileReference; fileName: string };

/**
 * Spec: INV-111.
 * Summary: The type shall be a file as it stands on the disk now; readBytes returns null when the content cannot be read, for whatever reason.
 */
export type FileOnDisk = { size: number; lastModified: number; readBytes(): Promise<Uint8Array | null> };

/**
 * Spec: 5.14.7.
 * Summary: The port shall be the file access as the save and reload use cases call it (LocalFileAccess implements it).
 * Why: The answers of openFile, writeFile, startPermissionRequest and startSavePicker are values also when the browser failed, so no use case knows the errors of the browser, and an answer that nobody reads is no unhandled rejection.
 */
export interface FileAccessPort {
  canWriteInPlace(): boolean;
  noteFile(fileHandle: FileReference | null): void;
  openFile(fileHandle: FileReference): Promise<FileOnDisk | "gone" | "unreadable">;
  readFile(fileHandle: FileReference, check?: (file: { readonly size: number }) => void): Promise<{ bytes: Uint8Array; lastModified: number }>;
  writeFile(fileHandle: FileReference, data: string | Uint8Array, seenBytes?: Uint8Array | null): Promise<{ lastModified: number | null } | WriteFailure | "changed">;
  startPermissionRequest(fileHandle: FileReference): Promise<"granted" | FileFailure>;
  startSavePicker(suggestedName: string, kind?: SavedKind, otherNames?: string[]): Promise<PickedFile | { failure: FileFailure | "canceled" }>;
  isSameFile(one: FileReference, other: FileReference): Promise<boolean>;
  startDownload(suggestedName: string, data: string | Uint8Array, mimeType?: string): void;
}

/** Summary: The type shall be the way to the file, which the caller opens inside the press (INV-33). */
export type SaveAccess = { way: "download" } | OwnFileAccess | PickedFileAccess;
export type OwnFileAccess = { way: "ownFile"; fileHandle: FileReference; permission: ReturnType<FileAccessPort["startPermissionRequest"]> };
export type PickedFileAccess = { way: "pickedFile"; picked: ReturnType<FileAccessPort["startSavePicker"]> };

/** Summary: The type shall hold the name and the kind that the save dialog offers, and other names to keep out of the log (INV-109 (4)). */
export type OfferedFile = { fileName: string; kind: SavedKind; otherNames?: string[] };

/** Summary: The type shall hold what goes into a file, and beside it what the caller wants back with the outcome. */
export type FileContent = { data: string | Uint8Array };

/** Summary: The type shall be one write of a document's file, as WriteDocumentFile takes it. */
export type WriteRequest<Content extends FileContent> = {
  access: SaveAccess;
  fileName: string; // Summary: The field shall hold the document's name now.
  fileToRecognize: FileReference | null; // Summary: The field shall hold the file that a picked file is compared with, or null to compare with none, because the answer can hold the write for 2 s.
  diskBase: DiskBase;
  contentFor: (pickedName: string | null) => Content | null; // Summary: The function shall make the content under the name that the user picked, or under the document's own name for null, or return null after it told the user why nothing can be written.
  mimeType?: string;
  confirmer: OverwriteConfirmPort;
};

/** Summary: The type shall hold what goes to which file; isRecognized tells that the file is the document's own, or fileToRecognize. */
export type FileToWrite<Content extends FileContent> = {
  fileHandle: FileReference;
  fileName: string;
  isRecognized: boolean;
  content: Content;
};

/** Summary: The type shall hold what was written and where, with the file's time, or null when it could not be read. */
export type WrittenFile<Content extends FileContent> = FileToWrite<Content> & { lastModified: number | null };

/** Summary: The type shall be the end of a write, by its event of 11-e. */
export type WriteOutcome<Content extends FileContent> =
  | WrittenOutcome<Content>
  | UnwrittenOutcome;
/** Summary: The type shall be an end of a write that the user is told, which is every one but a cancel. */
export type ToldOutcome<Content extends FileContent> = WrittenOutcome<Content> | DownloadOutcome | FailedOutcome;
export type WrittenOutcome<Content extends FileContent> = { event: "fileWritten"; written: WrittenFile<Content> };
export type UnwrittenOutcome = DownloadOutcome | FailedOutcome | { event: "saveCanceled"; downloadOffer?: DownloadOffer };
type DownloadOutcome = { event: "downloadStarted"; fileName: string };
type FailedOutcome = { event: "writeFailed"; reason: WriteFailure["failure"]; keptIn?: string };

/** Summary: The type shall be the end of a save as the user is told it (documentNotices.ts holds the texts); nothing is told of a canceled one. */
export type ToldEnd = { event: "fileWritten" | "downloadStarted"; fileName: string } | FailedOutcome;

/**
 * Summary: The type shall be the file of a code document as a save wrote it.
 * Why: The save only hands it on to the screen, which made it, and reads its name.
 */
export type SavedCodeFile = { readonly name: string };

/** Summary: The type shall be the download that a toast offers when the save dialog ended without a file (INV-108), with isMadeUtf8 for a file read in another encoding that it writes in UTF-8. */
export type DownloadOffer = {
  fileName: string;
  start: () => void;
  isMadeUtf8?: boolean;
  makeFullPathNotice?: MakeFullPathNotice;
};
