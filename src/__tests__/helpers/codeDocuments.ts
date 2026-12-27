import type { CodeReloadReader } from "../../js/classes/ReadCodeFile.ts";
import type CodeDocument from "../../js/classes/CodeDocument.ts";
import type EventTurn from "../../js/classes/EventTurn.ts";
import type { CodeEditSide } from "../../js/classes/UIController.ts";
import { inTurn } from "./inTurn.ts";

// Spec: 5.14.11.
// Why: The app changes a code document in these steps with a step of the Markdown document between them (UIController), which a test of the code document alone has not.

/** Summary: The function shall return the parts of the code document, with each method as an entry of the queue. */
export function codeInTurn(codeEdit: CodeEditSide, turn: EventTurn): CodeEditSide {
  return inTurn(codeEdit, turn, Object.keys(codeEdit).filter((name) => name !== "openCodeEditor"));
}

export function openCode(codeEdit: CodeEditSide, codeDocument: CodeDocument, fileHandle: FileSystemFileHandle | null) {
  codeEdit.currentCodeDocument.takeDocument(codeEdit.currentCodeDocument.prepareDocument(codeDocument, { fileHandle, fullPath: null }));
  codeEdit.switchCodeEditMode.letEditorGo();
  codeEdit.saveCodeDocument.noteFile();
}

/** Summary: The function shall read a file as a drop does. */
export async function readCode(codeEdit: CodeEditSide, file: File): Promise<CodeDocument | null> {
  return codeEdit.readCodeFile.read(file.name, new Uint8Array(await file.arrayBuffer()), file.lastModified);
}

/** Summary: The function shall leave the code document as [Clear] and a Markdown document do. */
export function leaveCode(codeEdit: CodeEditSide) {
  codeEdit.currentCodeDocument.takeDocument(codeEdit.currentCodeDocument.prepareDocument(null, null));
  codeEdit.switchCodeEditMode.letEditorGo();
}

/** Summary: The function shall make the document that a Reload read the current one, unless the reload went stale. */
export function takeReloaded(codeEdit: CodeEditSide, reader: ReturnType<CodeEditSide["readCodeFile"]["startReload"]>) {
  const next = reader.next();
  if (!next) return;
  codeEdit.currentCodeDocument.takeDocument(next);
  codeEdit.switchCodeEditMode.letEditorGo();
}

/**
 * Summary: The function shall give a Reload its file as DocumentOpening does: the bytes first, then the text.
 */
export async function readAgain(reader: CodeReloadReader, file: File): Promise<string | null> {
  return reader.readText(file, new Uint8Array(await file.arrayBuffer()));
}
