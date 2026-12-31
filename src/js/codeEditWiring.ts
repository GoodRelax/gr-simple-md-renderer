// Spec: SC-27, 5.16.7, INV-85.
// Summary: The module shall make the parts of the code document and give each the parts that it works with.
import { CONFIG } from "./config.ts";
import { languageOrPlaintext } from "./fileNames.ts";
import CheckFileChange from "./classes/CheckFileChange.ts";
import CodeEditHistory from "./classes/CodeEditHistory.ts";
import ConfirmOverwrite from "./classes/ConfirmOverwrite.ts";
import CurrentCodeDocument from "./classes/CurrentCodeDocument.ts";
import EditCodeText from "./classes/EditCodeText.ts";
import FoldOrUnfoldJson from "./classes/FoldOrUnfoldJson.ts";
import ReadCodeFile from "./classes/ReadCodeFile.ts";
import SaveCodeDocument from "./classes/SaveCodeDocument.ts";
import ShowCodeText from "./classes/ShowCodeText.ts";
import SwitchCodeEditMode from "./classes/SwitchCodeEditMode.ts";
import TellColoringDisabled from "./classes/TellColoringDisabled.ts";
import WriteDocumentFile from "./classes/WriteDocumentFile.ts";
import { createFile } from "./classes/LocalFileAccess.ts";
import { alertUnencodable, textOfEnd, textOfNotice } from "./documentNotices.ts";
import { listedLines } from "./unencodableText.ts";
import type CodeEditor from "./classes/CodeEditor.ts";
import type CodeFileDialog from "./classes/CodeFileDialog.ts";
import type LocalFileAccess from "./classes/LocalFileAccess.ts";
import type EventTurn from "./classes/EventTurn.ts";
import type RunOneSave from "./classes/RunOneSave.ts";
import type { CodeEditSide } from "./classes/UIController.ts";
import type { CodeEditModePort, CodeEditorHost, CodeNoticePort, CodeSaveFollowUpPort, CodeTextPort, CodeViewPort, EditedTextListener } from "./codeEditPorts.ts";
import type { SaveConfirmPort, SaveOutcomePort } from "./savingPorts.ts";

/** Summary: The type shall be what the screen answers for the code document (UIController). */
type CodeEditHost = SaveConfirmPort & CodeEditModePort & CodeViewPort & CodeTextPort & Omit<CodeSaveFollowUpPort, "createFile"> & Pick<SaveOutcomePort, "offerDownload"> & {
  turn: EventTurn;
  toast(message: string): void;
};

/**
 * Summary: The type shall hold what the edit mode works with: the editor (without it there is no edit mode), the colors (SourceFileRenderer), the clock of the Undo steps, and the write of a file that the Markdown document uses too.
 */
interface CodeEditing {
  createEditor?: (host: CodeEditorHost) => CodeEditor;
  highlight?: (text: string, language: string | null) => string | null;
  isColoringOff?: (text: string, language: string | null) => boolean;
  isColoringGivenUp?: () => boolean;
  stopWholeColoring?: () => void;
  now?: () => number;
  writeDocumentFile?: WriteDocumentFile;
}

/**
 * @purity non-pure
 * @param host - CodeEditHost
 * @param oneSave - shared with the Markdown document (SaveMarkdownDocument), INV-54
 */
export function createCodeEdit(fileAccess: LocalFileAccess, dialog: CodeFileDialog, host: CodeEditHost, oneSave: RunOneSave, editing: CodeEditing = {}): CodeEditSide {
  const { createEditor, highlight = () => null, isColoringOff = () => false, isColoringGivenUp = () => false, now = () => performance.now() } = editing; // Why: A pause (INV-88) is an elapsed time, so a monotonic clock measures it (R3 Time).
  const currentCodeDocument = new CurrentCodeDocument(() => new CodeEditHistory({ limit: CONFIG.edit.undoMaxSteps, pauseMs: CONFIG.codeEdit.undoPauseMs, now }));
  const notices: CodeNoticePort = { tell: (notice) => host.toast(textOfNotice(notice)), tellWriteEnded: (end) => host.toast(textOfEnd(end)) };
  const tellColoringDisabled = new TellColoringDisabled(currentCodeDocument, notices, { isColoringGivenUp });
  /** @purity semi-pure-mutable */
  const language = () => languageOrPlaintext(currentCodeDocument.fileName());
  /** @purity semi-pure-immutable */
  const createEditorHost = (listener: EditedTextListener): CodeEditorHost => ({
    ...listener,
    highlight: (text, given) => highlight(text, given ?? language()),
    isColoringOff: (text) => isColoringOff(text, language()),
    isJson: () => language() === "json",
    stopWholeColoring: editing.stopWholeColoring,
    canFold: () => foldOrUnfoldJson.canFold(),
    onFold: (direction) => foldOrUnfoldJson.fold(direction),
  });
  let editor: CodeEditor | null = null;
  const editCodeText = new EditCodeText({
    currentCodeDocument,
    createEditor: createEditor ? (listener) => (editor = createEditor(createEditorHost(listener))) : null,
    screen: host,
    notices,
    tellColoringDisabled,
    settings: CONFIG.codeEdit,
  });
  const showCodeText = new ShowCodeText(currentCodeDocument, editCodeText, host);
  const foldOrUnfoldJson = new FoldOrUnfoldJson({ currentCodeDocument, editCodeText, showCodeText, notices, settings: CONFIG.codeEdit });
  const readCodeFile = new ReadCodeFile(currentCodeDocument, dialog);
  oneSave.listenToSaveState((state) => readCodeFile.noteSaving(state !== "idle"));
  const saveCodeDocument = new SaveCodeDocument({
    currentCodeDocument,
    editCodeText,
    oneSave,
    fileAccess,
    writeDocumentFile: editing.writeDocumentFile ?? new WriteDocumentFile(fileAccess, new ConfirmOverwrite(new CheckFileChange(fileAccess))), // Spec: INV-111 (9).
    questions: {
      askSaveEncoding: (encoding) => dialog.askSaveEncoding(encoding),
      askSaveUtf8: (encoding, lines) => dialog.askSaveUtf8(encoding, listedLines(lines)),
    },
    confirm: host,
    outcomes: {
      tellUnencodable: alertUnencodable,
      offerDownload: (offer) => host.offerDownload(offer),
    },
    notices,
    followUp: {
      createFile,
      codeFileSaved: (file) => host.codeFileSaved(file),
      codeLanguageChanged: (isViewShown) => host.codeLanguageChanged(isViewShown),
      reopenAsMarkdown: (file, fileHandle, lastModified) => host.reopenAsMarkdown(file, fileHandle, lastModified),
    },
    screen: host,
    settings: CONFIG.codeEdit,
  });
  const switchCodeEditMode = new SwitchCodeEditMode({ turn: host.turn, editCodeText, showCodeText, screen: host });
  /** @purity semi-pure-mutable */
  const openCodeEditor = () => (editCodeText.isEditing() ? editor : null); // Spec: INV-80.
  return { currentCodeDocument, editCodeText, switchCodeEditMode, showCodeText, foldOrUnfoldJson, readCodeFile, saveCodeDocument, tellColoringDisabled, openCodeEditor };
}
