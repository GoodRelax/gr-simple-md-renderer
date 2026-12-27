import type { CodeReloadReader } from "../../js/classes/CodeEditController.ts";
import type CodeDocument from "../../js/classes/CodeDocument.ts";
import type CodeEditController from "../../js/classes/CodeEditController.ts";

// Spec: 5.14.11.
// Why: The app changes a code document in these steps with a step of the Markdown document between them (UIController), which a test of the controller alone has not.

export function openCode(ctrl: CodeEditController, codeDocument: CodeDocument, fileHandle: FileSystemFileHandle | null) {
  ctrl.currentCodeDocument.takeDocument(ctrl.prepareDocument(codeDocument, { fileHandle, fullPath: null }));
  ctrl.letEditorGo();
  ctrl.noteFile();
}

/** Summary: The function shall read a file as a drop does. */
export async function readCode(ctrl: CodeEditController, file: File): Promise<CodeDocument | null> {
  return ctrl.read(file, new Uint8Array(await file.arrayBuffer()), file.lastModified);
}

/** Summary: The function shall leave the code document as [Clear] and a Markdown document do. */
export function leaveCode(ctrl: CodeEditController) {
  ctrl.currentCodeDocument.takeDocument(ctrl.prepareDocument(null, null));
  ctrl.letEditorGo();
}

/** Summary: The function shall make the document that a Reload read the current one, unless the reload went stale. */
export function takeReloaded(ctrl: CodeEditController, reader: ReturnType<CodeEditController["createReloadReader"]>) {
  const next = reader.next();
  if (!next) return;
  ctrl.currentCodeDocument.takeDocument(next);
  ctrl.letEditorGo();
}

/**
 * Summary: The function shall give a Reload its file as DocumentOpening does: the bytes first, then the text.
 */
export async function readAgain(reader: CodeReloadReader, file: File): Promise<string | null> {
  return reader.readText(file, new Uint8Array(await file.arrayBuffer()));
}
