import type SaveDocumentAs from "./SaveDocumentAs.ts";
import type { FileAccessPort, SaveOutcome, SaveRequest } from "../savingPorts.ts";

/**
 * Summary: The class shall overwrite the document's own file in the order permission, content check, write, new baseline.
 * Why: without a file handle or a write API it behaves like Save as; the overwrite question goes through request.confirmer (OverwriteConfirmPort), so this class never touches the UI.
 * Spec: 5.14.7, INV-24, INV-33, INV-39, INV-111.
 * Summary: request.permissionOrPicker shall be the permission promise when there is a handle, else the save-dialog promise, which the caller starts inside the press handler.
 */
export default class SaveDocument {
  declare fileAccess: FileAccessPort;
  declare saveAs: SaveDocumentAs;

  /**
   * @purity non-pure
   * @param saveAs - runs the save without a handle or a write API, and makes the outcomes of both
   */
  constructor(fileAccess: FileAccessPort, saveAs: SaveDocumentAs) {
    this.fileAccess = fileAccess;
    this.saveAs = saveAs;
  }

  /** @purity non-pure */
  async execute(request: SaveRequest): Promise<SaveOutcome> {
    const handle = request.location.fileHandle as FileSystemFileHandle | null;
    if (!handle || !this.fileAccess.canWriteInPlace()) return this.saveAs.execute(request);

    const fileName = request.location.fileName || handle.name;
    return this.saveAs.writeDocument(request, { way: "ownFile", fileHandle: handle, permission: request.permissionOrPicker as Promise<string> }, fileName);
  }
}
