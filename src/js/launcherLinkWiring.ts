// Spec: INV-150, 11-z, 5.33.
// Summary: The module shall make the file that the launcher opened and connect its link with the documents and the save.
import { CONFIG } from "./config.ts";
import FollowLauncherLink from "./classes/FollowLauncherLink.ts";
import LauncherFile from "./classes/LauncherFile.ts";
import { showToast } from "./utils.ts";
import type EventTurn from "./classes/EventTurn.ts";
import type { FileReference } from "./fileReference.ts";
import type { LaunchedFile, LauncherAddress, LinkedCopy } from "./launcherLink.ts";
import type { SaveOperationState } from "./classes/RunOneSave.ts";

type FileHolder = { releaseFile(file: FileReference): void };

interface LauncherLinkHost {
  turn: EventTurn;
  fileAccess: { canWriteInPlace(): boolean };
  documents: FileHolder & { readonly location: { readonly fileHandle: FileReference | null } | null };
  codeDocument: () => FileHolder & { readonly fileHandle: FileReference | null };
  showSaveTitle: () => void;
}

/**
 * Why: A page opens at most one launch block, so there is at most one link, and without a block the notes go nowhere.
 * @purity non-pure
 */
export function createLauncherLink(host: LauncherLinkHost) {
  let link: FollowLauncherLink | null = null;
  let launched: LaunchedFile | null = null;
  return {
    /** @purity non-pure */
    openFile(address: LauncherAddress, name: string): LaunchedFile {
      const file = new LauncherFile(host.turn, address, name);
      launched = file;
      link = new FollowLauncherLink(host.turn, file, {
        holdsFile: () => host.documents.location?.fileHandle === file || host.codeDocument().fileHandle === file,
        /** @purity non-pure */
        releaseFile: () => {
          host.documents.releaseFile(file);
          host.codeDocument().releaseFile(file);
          host.showSaveTitle();
        },
        /** @purity non-pure */
        tellLost: () => {
          const messages = CONFIG.messages.edit;
          showToast(host.fileAccess.canWriteInPlace() ? messages.directSavingStoppedPick : messages.directSavingStoppedDownload, CONFIG.codeView.toastDurationMs);
        },
      });
      return file;
    },
    /**
     * Spec: INV-149 (7).
     * Why: The launcher knows the folder of the file that it opened, and of no other document that the tab shows later.
     * @purity semi-pure-mutable
     */
    folderNames: () => (launched !== null && host.documents.location?.fileHandle === launched ? launched.folderNames : null),
    /** @purity non-pure */
    requestCopy: (names: readonly string[]): Promise<LinkedCopy> => launched?.requestCopy(names) ?? Promise.resolve("refused"),
    /** @purity non-pure */
    noteDocumentTaken: () => link?.noteDocumentTaken(),
    /** @purity non-pure */
    noteOpeningEnded: () => link?.noteOpeningEnded(),
    /** @purity non-pure */
    noteSaveState: (state: SaveOperationState) => link?.noteSaveState(state),
  };
}
