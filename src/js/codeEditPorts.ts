// Spec: SC-27, 5.16.7.
// Summary: The module shall hold the ports of the editing of a code document, types only, which the parts of the screen implement or call.
// Why: The use cases of the code document and the editor on the screen share these types, so neither imports the other for a type.

import type CodeEditHistory from "./classes/CodeEditHistory.ts";
import type { SavedCodeFile, SavePickerType } from "./savingPorts.ts";
import type { FileReference } from "./fileReference.ts";

// Spec: INV-86 (2), INV-127 (4), INV-130.
// Summary: The type shall name why an edited text has no colors: "length" over the length limit, "longLine" where the colors stand off the characters of a long line, "slow" where the host turned them off for the time they take.
export type PlainReason = "length" | "longLine" | "slow";

/** Summary: The port shall be what the editor tells of its text: a change at each key, and the pause after typing. */
export interface EditedTextListener {
  onTextChanged: (text: string) => void;
  onTextSettled: () => void;
}

export interface CodeEditorHost extends EditedTextListener {
  highlight: (text: string, language?: string | null) => string | null;
  /** Spec: INV-127 (4). */
  isColoringOff?: (text: string) => boolean;
  canFold: () => boolean;
  onFold: (direction: "fold" | "unfold") => void;
}

/**
 * Spec: INV-85, INV-137.
 * Summary: The port shall be the editor on the screen as the editing of the text uses it (CodeEditor implements it).
 */
export interface CodeEditorPort {
  readonly indentUnit: string;
  readonly plainReason: PlainReason | null;
  isActive(): boolean;
  text(): string;
  caret(): number;
  canUndo(): boolean;
  canRedo(): boolean;
  start(text: string, history: CodeEditHistory): void;
  stop(): void;
  undo(): void;
  redo(): void;
  setText(text: string, selStart: number, selEnd: number): void;
  recolor(): void;
}

export type CreateEditor = (listener: EditedTextListener) => CodeEditorPort;

/** Summary: The port shall be what the screen does when the text of the code document changed, and when typing stopped or a fold ran, so that the mark, Find and the Index follow. */
export interface CodeTextPort {
  codeTextChanged(): void;
  codeTextSettled(): void;
}

/** Summary: The port shall let the screen follow the edit mode: its palette and buttons, and the find window over the editor (INV-80). */
export interface CodeEditModePort {
  codeEditModeChanged(isEditing: boolean): void;
  openFind(): void;
}

/** Summary: The port shall draw a text of the code document in the code view; isEdited tells that the line count of the file info follows the text. */
export interface CodeViewPort {
  showCodeText(text: string, isEdited: boolean): void;
}

/** Summary: The type shall name what the user is told about the code document (codeEditNotices.ts holds the texts). */
export type CodeNotice = "foldJsonOnly" | "foldInvalid" | "nothingToFold" | "nothingToUnfold" | "slowEdit" | "colorsOffByLength" | "colorsOffByLongLine" | "savedMarkdownInUtf8" | "saveFailed";

export interface CodeNoticePort {
  tell(notice: CodeNotice): void;
  /** Summary: The method shall show the message that WriteDocumentFile made. */
  tellWriteEnded(message: string): void;
}

/** Summary: The port shall ask how a save writes a text whose encoding is not UTF-8, or whose encoding cannot write some lines (1-based). */
export interface SaveEncodingQuestionPort {
  askSaveEncoding(encoding: string): Promise<"original" | "utf-8" | null>;
  askSaveUtf8(encoding: string, lines: readonly number[]): Promise<boolean>;
}

/** Summary: The port shall do on the screen what follows a write of the code document: its name and mark, its language, and the reopen of a file saved as .md (NE-19). */
export interface CodeSaveFollowUpPort {
  /** Summary: The method shall make the file of the bytes; for null (not known) it gets the time now. */
  createFile(bytes: Uint8Array, fileName: string, lastModified: number | null): SavedCodeFile;
  codeFileSaved(file: SavedCodeFile): void;
  codeLanguageChanged(isViewShown: boolean): void;
  reopenAsMarkdown(file: SavedCodeFile, fileHandle: FileReference, lastModified: number | null): Promise<void>;
}

/** Summary: The port shall give the file types that the save dialog offers for a name. */
export interface PickerTypesPort {
  typesOf(name: string): SavePickerType[];
}

/**
 * Spec: INV-130 (5).
 * Summary: The port shall tell whether the view gave up the colors of the document, and told the user.
 */
export interface ColoringPort {
  isColoringGivenUp(): boolean;
}
