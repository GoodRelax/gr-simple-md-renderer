import { CONFIG } from "../config.ts";
import { FILE_SYSTEM_HANDLE_SUPPORTED } from "../earlyInput.ts";
import { readMarkdown } from "../readFileText.ts";
import { checkFileToOpen, checkFileToReload, checkTextToOpen } from "../fileOpenChecks.ts";
import { countHiddenRuns } from "../hiddenChars.ts";
import { normalizeLineEndings, splitMarkdownWrapper } from "../textTransforms.ts";
import { systemTheme } from "../utils.ts";
import FileRefusal from "./FileRefusal.ts";
import QuestionReplaced from "./QuestionReplaced.ts";
import type ApplicationState from "./ApplicationState.ts";
import type BlockEditController from "./BlockEditController.ts";
import type CheckUnsavedText from "./CheckUnsavedText.ts";
import type CodeDocument from "./CodeDocument.ts";
import type CurrentCodeDocument from "./CurrentCodeDocument.ts";
import type EditCodeText from "./EditCodeText.ts";
import type ReadCodeFile from "./ReadCodeFile.ts";
import type SaveCodeDocument from "./SaveCodeDocument.ts";
import type ShowCodeText from "./ShowCodeText.ts";
import type SwitchCodeEditMode from "./SwitchCodeEditMode.ts";
import type { CodeReloadReader } from "./ReadCodeFile.ts";
import type { CodeFilePlace, NewCodeDocument } from "./CurrentCodeDocument.ts";
import type SwitchDocument from "./SwitchDocument.ts";
import type { DocumentChangeStages } from "./SwitchDocument.ts";
import type HoldMarkdownDocument from "./HoldMarkdownDocument.ts";
import type { OpenedDocument, ReloadTarget } from "./HoldMarkdownDocument.ts";
import type { LoadedMarkdown } from "./DocumentSession.ts";
import type EventTurn from "./EventTurn.ts";
import type { DrawingSide } from "../drawingSide.ts";
import type SmoothScrollEngine from "./SmoothScrollEngine.ts";
import type TopEditor from "./TopEditor.ts";
import type UnsavedMark from "./UnsavedMark.ts";
import type ViewModeChrome from "./ViewModeChrome.ts";
import type { FileDialog } from "../readFileText.ts";
import type { CodeViewMeta, CodeViewShown } from "../renderingPorts.ts";
import type { FileReference } from "../fileReference.ts";

/** Summary: The type shall hold what UIController hands to the opening of documents. */
type OpeningParts = {
  turn: EventTurn;
  documents: HoldMarkdownDocument;
  drawing: Pick<DrawingSide, "body" | "codeView" | "images" | "theme" | "viewKind">;
  state: ApplicationState;
  scrollEngine: SmoothScrollEngine;
  blockEdit: BlockEditController;
  currentCodeDocument: CurrentCodeDocument;
  editCodeText: EditCodeText;
  switchCodeEditMode: SwitchCodeEditMode;
  showCodeText: ShowCodeText;
  readCodeFile: ReadCodeFile;
  saveCodeDocument: SaveCodeDocument;
  topEditor: TopEditor;
  chrome: ViewModeChrome;
  checkUnsavedText: CheckUnsavedText;
  unsavedMark: UnsavedMark;
  fileDialog: FileDialog;
  toast: (message: string) => void;
};

/** Summary: The type shall hold what was read from a dropped file: a Markdown document or a code document. */
type DroppedDocument = { markdown: LoadedMarkdown } | { code: CodeDocument };

/** Summary: The type shall hold the callbacks for taking a linked document and ending its opening notice. */
type LinkedOpening = { opened: () => void; stopWaiting: () => void };

/** Summary: The type shall hold what came with a dropped file and the callbacks for an opening that GRSMD starts. */
type Drop = {
  handlePromise: Promise<FileSystemHandle | FileReference | null> | null;
  fullPath: string | null;
  lastModified: number | null;
  isWanted?: () => boolean;
  linked?: LinkedOpening;
};

/** Summary: The type shall hold the number of an opening that waits for a file, holdOlder, which makes the files that the user asked for before it wait for its end, and whether a later Reload of the same file does its work. */
type Opening = { number: number; holdOlder: () => void; isReplaced: boolean };

/**
 * Spec: INV-81 (3).
 * Summary: The function shall give who is told of one drawing of the code view, and the question what it was told, null while it was told nothing (CodeViewShown).
 * @purity non-pure
 */
function createShownNote(): { keepShown: CodeViewShown; readShown: () => CodeViewMeta | null } {
  let shown: CodeViewMeta | null = null;
  /** @purity non-pure */
  const keepShown = (metadata: CodeViewMeta) => void (shown = metadata);
  /** @purity semi-pure-mutable */
  const readShown = () => shown;
  return { keepShown, readShown };
}

/**
 * Spec: 5.8, 5.9, 5.14.11, INV-21, INV-55.
 * Summary: The class shall open, reload and clear documents: read the file, ask the user, and give each way its steps for SwitchDocument.
 */
export default class DocumentOpening {
  declare parts: OpeningParts;
  declare change: SwitchDocument;
  declare _lastOpening: number;
  declare _shownOpening: number;
  declare _holding: Map<number, Promise<void>>;
  declare _lastReload: { opening: Opening; fileHandle: FileReference | null } | null;
  declare _lastReadReload: number;
  declare _chosenTheme: { theme: "light" | "dark" } | null;

  /** @purity non-pure */
  constructor(change: SwitchDocument, parts: OpeningParts) {
    this.change = change;
    this.parts = parts;
    this._lastOpening = 0; // Summary: The field shall hold the number of the last opening that began (INV-21 (16)).
    this._shownOpening = 0; // Summary: The field shall hold the number of the opening whose document is there.
    this._holding = new Map(); // Summary: The field shall hold the end of each opening that the older ones wait for, by its number: a dropped file that may ask how to read it, and a Reload (INV-21 (16)).
    this._lastReload = null; // Summary: The field shall hold the last Reload and its file (INV-21 (16)).
    this._lastReadReload = 0; // Summary: The field shall hold the number of the last Reload of a code file whose new text goes to the view (INV-21 (16)).
    this._chosenTheme = null; // Summary: The field shall hold the theme pressed last, a new object for each press, or null (11-m).
  }

  // Section: semi-pure-mutable

  /**
   * Spec: INV-149.
   * Summary: The property shall tell whether an opening has been requested in this tab.
   * @purity semi-pure-mutable
   */
  get hasOpeningRequested(): boolean {
    return this._lastOpening !== 0;
  }

  /**
   * Spec: INV-21 (16).
   * Summary: The method shall return the end of each opening that the user asked for after this one and that this one waits for.
   * @purity semi-pure-mutable
   */
  _laterHolding(opening: number): Promise<void>[] {
    return [...this._holding].filter(([number]) => number > opening).map(([, over]) => over);
  }

  /**
   * Spec: INV-21 (16).
   * Summary: The method shall tell whether a document that was asked for after this opening is there.
   * @purity semi-pure-mutable
   */
  _isOvertaken(opening: number): boolean {
    return opening < this._shownOpening;
  }

  /**
   * Spec: INV-21 (16).
   * Summary: The method shall tell whether a file does not come any more.
   * @purity semi-pure-mutable
   */
  _isUnwanted({ isWanted }: Drop, { number }: Opening): boolean {
    return this._isOvertaken(number) || isWanted?.() === false;
  }

  /**
   * Spec: INV-81 (3), INV-21 (16).
   * Summary: The method shall tell whether a Reload that has read its text still brings it to the view.
   * Why: The document has the older text until then, which must not cover the new one; a Reload that stops shows the text of the document itself.
   * @purity semi-pure-mutable
   */
  _isReloadToDraw(): boolean {
    return this._lastReadReload > this._shownOpening && this._holding.has(this._lastReadReload);
  }

  /**
   * Spec: INV-21 (16).
   * Summary: The method shall tell whether the user edited or saved the code document since it opened, or does so now.
   * @param opened - the document as it opened
   * @purity semi-pure-mutable
   */
  _isWorkedOn(opened: CodeDocument): boolean {
    const { currentCodeDocument, editCodeText, documents } = this.parts;
    return currentCodeDocument.document !== opened || editCodeText.isEditing() || documents.isSaving();
  }

  // Section: non-pure

  /**
   * Spec: 11-m.
   * Summary: The method shall keep the theme that the user pressed, for a dropped file that is still read.
   * @purity non-pure
   */
  noteChosenTheme(theme: "light" | "dark") {
    this._chosenTheme = { theme };
  }

  /**
   * Spec: 5.8, INV-21, INV-55.
   * Summary: The method shall read the file from the save target first, then check saving and unsaved changes, then replace the document synchronously.
   * @purity non-pure
   */
  async reloadMarkdownFile() {
    const target = this.parts.documents.reloadTarget();
    if (!target) {
      const msg = FILE_SYSTEM_HANDLE_SUPPORTED
        ? CONFIG.codeView.reloadNoFileMsg
        : CONFIG.codeView.reloadUnavailableMsg;
      this.parts.toast(msg);
      return;
    }
    await this._runOpening((opening) => this._reloadMarkdown(target, opening));
  }

  /**
   * Spec: INV-21, INV-89 (6), INV-18 (8), INV-101 (3).
   * Summary: In the order of a drop, the method shall read the file in the encoding it was opened with (ReadCodeFile.startReload) with the open checks of a Reload, refuse while saving, ask when unsaved, then end code edit mode and draw, and a refusal, a read error or Cancel changes nothing.
   * Summary: When a save started while the new text waited for its colors, the method shall show the text of the document again and refuse (INV-21 (14-d)).
   * Summary: When the user started to edit, changed the text, or opened another document during that wait, the method shall change nothing and tell the user (INV-21 (14-g) to (14-j)).
   * @purity non-pure
   */
  async reloadCodeFile() {
    await this._runOpening((opening) => this._reloadCode(opening));
  }

  /**
   * Spec: INV-21.
   * @purity non-pure
   */
  clearDocument() {
    if (this._rejectWhileSaving() || !this._confirmDiscardIfDirty()) return;
    this._resetToUnrendered();
  }

  /**
   * Spec: INV-21, INV-89.
   * Summary: The method shall classify and read, refuse while saving, ask when unsaved and replace synchronously right after the answer, with .md to the Markdown preview (new session and save target) and other text to the code view (a code document, decoded with the open dialog when needed).
   * Summary: When a document that was asked for later is there already, the method shall let this one go and change nothing (INV-21 (16)).
   * Summary: While a file dropped later asks how to read it, the method shall wait for the end of its opening (INV-21 (16)).
   * @param handlePromise - taken before the first await (CON-01)
   * @param fullPath - the file's full path, from the launcher
   *   only (INV-105); kept with the document for [Save]
   * @param lastModified - the time of the file (INV-111, INV-89 (5)); null: not known
   * @purity non-pure
   */
  async openDroppedFile(
    file: File,
    handlePromise: Promise<FileSystemHandle | null> | null,
    fullPath: string | null = null,
    lastModified: number | null = file.lastModified,
    linked?: LinkedOpening,
  ) {
    // Spec: INV-149.
    // Why: The reader's prior opening takes precedence over the handover.
    if (linked && this.hasOpeningRequested) return;
    await this._runOpening((opening) => this._openDropped(file, { handlePromise, fullPath, lastModified, linked }, opening));
  }

  /**
   * Spec: INV-90 (8), INV-21 (16).
   * Summary: The method shall open the code file that was just saved as .md in the Markdown view, in the turn of the document that is there, and let it go without a word when that document was saved again or replaced meanwhile.
   * Why: The user asked for a save and for no other document, so a file that was dropped, before the save or after it, still comes.
   * @purity non-pure
   */
  async reopenSavedFile(file: File, fileHandle: FileReference, lastModified: number | null) {
    const { canReplace: isWanted } = this.parts.readCodeFile.startReload();
    /** @purity pure */
    const holdOlder = () => {}; // Why: Each file older than the document there is given up already, so none waits for this one.
    const opening = { number: this._shownOpening, holdOlder, isReplaced: false };
    await this._openDropped(file, { handlePromise: Promise.resolve(fileHandle), fullPath: null, lastModified, isWanted }, opening);
  }

  /**
   * Spec: INV-31.
   * @purity non-pure
   */
  openEmptyDocument() {
    if (this._rejectWhileSaving()) return;
    const name = "the start of an empty document";
    /** @purity non-pure */
    const show = async () =>
      this.change.runSteps(name, [
        () => this._writeTopEditor(""),
        () => this.parts.chrome.setViewMode("markdown"),
        () => this.parts.chrome.showKeyHint("markdown"),
        () => this.parts.blockEdit.dispatch("emptyDocumentStarted"),
        () => this.parts.unsavedMark.askMark(),
      ]);
    void this._open({ name, prepare: () => ({ next: this._newMarkdown(this.parts.documents.documentOfPaste("")), show }), leave: [], tell: () => this.parts.toast(CONFIG.failureMessages.startEdit) });
  }

  /**
   * Spec: 5.14.1.
   * Summary: The method shall normalize line endings before it splits the wrapper.
   * @param opened - a paste opened it (INV-101: the hidden
   *   characters are told; not for [Light] / [Dark] of #editor)
   * @purity non-pure
   */
  async openPastedDocument(rawText: string, theme: 'light' | 'dark', opened = false) {
    const { body } = splitMarkdownWrapper(normalizeLineEndings(rawText)); // Spec: 5.13.
    if (!body.trim() || this._rejectWhileSaving()) return;
    /** @purity non-pure */
    const show = () => (opened ? this._showOpenedBody(body, theme) : this._showBody(body, theme));
    const { paste, showDocument } = CONFIG.failureMessages;
    /** @purity non-pure */
    const tell = () => this.parts.toast(opened ? paste : showDocument);
    await this._open({ name: "the start of a document", prepare: () => ({ next: this._newMarkdown(this.parts.documents.documentOfPaste(body)), show }), leave: [], tell });
  }

  /**
   * Spec: INV-21 (16), 5.14.11.
   * Summary: The method shall change the document, and note the number of the opening that brought it.
   * @param opening - the number that the opening got when it began; not given: it began now
   * @purity non-pure
   */
  _open(stages: DocumentChangeStages, opening = ++this._lastOpening): Promise<void> {
    /** @purity non-pure */
    const prepare = () => {
      const made = stages.prepare();
      if (!this._laterHolding(opening).length) this.parts.fileDialog.closeOpen(); // Spec: INV-89 (3), INV-21 (16).
      this._shownOpening = opening; // Why: It comes after all that can fail, so an opening that failed keeps no other one out.
      return made;
    };
    return this.change.changeDocument({ ...stages, prepare });
  }

  /**
   * Spec: INV-21 (16).
   * Summary: The method shall give an opening that waits for a file its number, and end it for the older ones when all of it is done, also after an error.
   * @purity non-pure
   */
  async _runOpening(open: (opening: Opening) => Promise<void>) {
    const number = ++this._lastOpening;
    /** @purity pure */
    let end: () => void = () => {};
    /** @purity non-pure */
    const over = new Promise<void>((resolve) => (end = resolve));
    try {
      await open({ number, holdOlder: () => void this._holding.set(number, over), isReplaced: false });
    } finally {
      this._holding.delete(number);
      end();
    }
  }

  /**
   * Spec: INV-21 (16), INV-89 (3).
   * Summary: The method shall read a file after the end of each later opening that holds the older ones, and read it once more when a later one took the dialog from it.
   * Why: There is one dialog, and what this file asks or shows would take the place of what the user asked for later.
   * Why: A text that needs no question comes back at once, so no save can end between the read and what follows it (INV-54).
   * @param read - reads, and asks when it must
   * @param isGone - whether the file is not wanted any more, asked right before each read
   * @returns null when the user closed the dialog or the file is not wanted any more
   * @purity non-pure
   */
  _readInTurn<Read>(opening: Opening, read: () => Read | Promise<Read | null>, isGone: () => boolean): Read | null | Promise<Read | null> {
    const { number } = opening;
    const { turn } = this.parts;
    /** @purity non-pure */
    const readAgain = turn.entry(() => this._readInTurn(opening, read, isGone));
    if (this._laterHolding(number).length) return this._waitForLater(number).then(readAgain);
    if (isGone()) return null;
    const reading = read();
    if (!(reading instanceof Promise)) return reading;
    opening.holdOlder();
    /** @purity non-pure */
    const follow = turn.entry((answer: Read | null) => (answer === null && this._isOvertaken(number) ? readAgain() : answer)); // Why: A document that came during the question closed it, and isGone tells the user what must be told.
    /** @purity non-pure */
    const followError = turn.entry((error: unknown) => {
      if (error instanceof QuestionReplaced) return readAgain();
      throw error;
    });
    return reading.then(follow, followError);
  }

  /**
   * Spec: INV-21 (16).
   * Summary: The method shall make the older files wait for a Reload, and make a Reload of the same file that still runs end without a word.
   * Why: The later one reads the same file again, so the user is asked once and told once, however often [Reload] is pressed.
   * @purity non-pure
   */
  _beginReload(opening: Opening, fileHandle: FileReference | null) {
    opening.holdOlder(); // Why: An older file that opened now would take the place of the document that is read again.
    if (this._lastReload?.fileHandle === fileHandle) this._lastReload.opening.isReplaced = true;
    this._lastReload = { opening, fileHandle };
  }

  /**
   * Spec: INV-21.
   * Summary: The method shall return true when a Reload may not go on, and tell the user that it stopped, unless a later Reload does its work.
   * @param isStillOpen - whether the document of the Reload is there as it was when the Reload began
   * @purity non-pure
   */
  _stopReload(opening: Opening, isStillOpen: () => boolean): boolean {
    if (opening.isReplaced) return true;
    if (isStillOpen()) return false;
    this.parts.toast(CONFIG.messages.edit.reloadCanceled);
    return true;
  }

  /**
   * Spec: INV-21 (16).
   * Summary: The method shall wait until no later opening holds the older ones.
   * @purity non-pure
   */
  async _waitForLater(opening: number) {
    while (this._laterHolding(opening).length) await Promise.all(this._laterHolding(opening));
  }

  /**
   * Spec: 5.8, INV-21, INV-55.
   * Summary: The method shall do what reloadMarkdownFile says, for the document that is there now.
   * @purity non-pure
   */
  async _reloadMarkdown(target: ReloadTarget, opening: Opening) {
    this._beginReload(opening, target.location.fileHandle);
    /** @purity non-pure */
    const isGone = () => this._stopReload(opening, () => !this.parts.documents.isStale(target));
    let loaded: LoadedMarkdown | null;
    try {
      // Spec: INV-18, INV-89 (10).
      // Summary: The read shall run the open checks of a file that is open already, the size before it and U+0000 after it, and ask for the encoding only when it is not valid UTF-8 and may be in another encoding than before, and a refusal or a closed dialog changes nothing.
      const { bytes, lastModified } = await this.parts.documents.readFile(target, checkFileToReload);
      const { session } = target;
      const before = session && { encoding: session.fileEncoding, bytes: session.baselineFileBytes };
      /** @purity non-pure */
      const read = () => readMarkdown(this.parts.fileDialog, target.location.fileName as string, bytes, lastModified, before);
      const reading = this._readInTurn(opening, read, isGone); // Why: No dialog asks about the file of a document that is gone.
      loaded = reading instanceof Promise ? await reading : reading;
    } catch (error) {
      if (!opening.isReplaced && !this._alertRefusal(error)) this.parts.toast(CONFIG.messages.edit.reloadFailed);
      return;
    }
    if (!loaded) return;
    const read = loaded;
    // Why: One synchronous step from here on, so nothing can change the document between the stale check, the questions and the replace.
    /** @purity non-pure */
    await this.parts.turn.run(() => {
      if (isGone()) return;
      if (this._rejectWhileSaving() || !this._confirmDiscardIfDirty()) return;
      return this._open({
        name: "the reload of a Markdown file",
        /** @purity non-pure */
        prepare: () => {
          const next = this._newMarkdown(this.parts.documents.documentOfReload(read));
          const theme = this.parts.state.currentThemeState;
          /** @purity non-pure */
          return { next, show: () => this._showOpenedBody(next.body.body, theme, { isReload: true }) }; // Spec: INV-101 (3), INV-110 (1).
        },
        leave: [() => this.parts.blockEdit.dispatch("documentReplaced"), () => this.parts.blockEdit.letLeftEditorGo()],
        tell: () => this.parts.toast(CONFIG.messages.edit.reloadFailed),
      }, opening.number);
    });
  }

  /**
   * Spec: INV-21.
   * Summary: The method shall do what reloadCodeFile says, for the document that is there now.
   * @purity non-pure
   */
  async _reloadCode(opening: Opening) {
    const fileHandle = this.parts.currentCodeDocument.fileHandle;
    this._beginReload(opening, fileHandle);
    const isShown = this.parts.drawing.viewKind.createCodeViewCheck();
    const reader = this.parts.readCodeFile.startReload();
    let text = null as string | null;
    let givenUpText = ""; // Summary: The variable shall hold the text of the document that the user agreed to lose, or that is saved.
    /** @purity semi-pure-mutable */
    const isTextKept = () => this.parts.currentCodeDocument.currentText() === givenUpText;
    /** @purity semi-pure-mutable */
    const canReplace = () => reader.canReplace() && isTextKept();
    /** @purity semi-pure-mutable */
    const isStillOpen = () => isShown() && reader.isCurrent();
    /** @purity non-pure */
    const isGone = () => this._stopReload(opening, isStillOpen); // Why: Another document came while the file was read, so this reload stops, as one of the Markdown view does.
    /** @purity non-pure */
    const readText = async (file: File) => {
      checkFileToReload(file);
      const bytes = new Uint8Array(await file.arrayBuffer()); // Why: The file is read before its turn, so no later file can come between the turn and the question.
      const decoded = await this._readInTurn(opening, () => reader.readText(file, bytes), isGone);
      if (decoded === null) return null; // Why: The user closed the open dialog, so nothing changes (INV-89 (6-l)), or was told.
      const read = checkTextToOpen(decoded);
      /** @purity non-pure */
      return this.parts.turn.run(() => {
        if (isGone()) return null;
        if (this._rejectAfterSave(reader) || !this._confirmDiscardIfDirty()) return null;
        // Why: Edit mode ends now, without drawing the view, because the reload draws it (SC-27, L5).
        this.parts.switchCodeEditMode.stopEditing();
        givenUpText = this.parts.currentCodeDocument.currentText();
        text = read;
        this._lastReadReload = opening.number;
        return text;
      });
    };
    /** @purity non-pure */
    const showOldText = () => {
      const isViewOfLater = this._lastReadReload > opening.number; // Why: A later Reload can have drawn its text a moment before its document comes, and it shows the old text itself when it stops.
      if (isStillOpen() && !isViewOfLater) this.parts.showCodeText.showDocumentText(); // Why: The editor left the view empty, or the new text is in it already.
    };
    const note = createShownNote();
    try {
      await this.parts.drawing.viewKind.reloadCodeView(fileHandle, readText, () => !opening.isReplaced && canReplace(), note.keepShown);
    } catch (error) {
      if (text !== null) showOldText();
      // Summary: A refusal shall get the alert of a drop, and any other error the toast that the file could not be read (N4).
      if (!opening.isReplaced && !this._alertRefusal(error)) this.parts.toast(CONFIG.messages.edit.reloadFailed);
      return;
    }
    const shown = note.readShown();
    if (!shown) {
      if (text === null) return; // Why: The user was told already.
      const isTold = opening.isReplaced || (isStillOpen() && this._rejectAfterSave(reader));
      if (!isTold) this.parts.toast(CONFIG.messages.edit.reloadCanceled); // Why: The user started to edit or changed the text, or another document came, while the new text waited for its colors.
      showOldText();
      return;
    }
    const name = "the reload of a code file";
    /** @purity non-pure */
    const showReloaded = async () =>
      this.change.runSteps(name, [
        () => this.parts.chrome.setViewMode("code", shown),
        () => this.parts.unsavedMark.askMark(),
        () => this._announceHiddenChars(text as string),
      ]);
    // Why: The text on the screen and the document change with no await between, so no key can come between them.
    /** @purity non-pure */
    void this.parts.turn.run(() => {
      if (isGone()) return showOldText(); // Why: The view gave its answer a moment ago, and another document or a later Reload can have come since.
      const canTakeReload = isTextKept() && this.parts.switchCodeEditMode.take("reloadArrived"); // Spec: 11-h, INV-21 (14).
      if (canTakeReload) return this._open({ name, prepare: () => ({ next: { code: reader.next() ?? undefined }, show: showReloaded }), leave: [] }, opening.number);
      this.parts.toast(CONFIG.messages.edit.reloadCanceled);
      showOldText();
    });
  }

  /**
   * Spec: INV-18.
   * Why: A drop and a Reload share it, so both show the same alert.
   * @returns whether error was such a refusal (and told)
   * @purity non-pure
   */
  _alertRefusal(error: unknown): boolean {
    if (!(error instanceof FileRefusal)) return false;
    alert(CONFIG.fileDrop.messages[error.reason]);
    return true;
  }

  /**
   * Spec: 5.14.11, INV-55.
   * Summary: The method shall leave no document and show the initial state.
   * @param opening - the number of the opening that ends here; not given: the user asked for the initial state now
   * @purity non-pure
   */
  _resetToUnrendered(opening?: number) {
    const name = "the clearing of the document";
    const { viewKind } = this.parts.drawing;
    /** @purity non-pure */
    const prepare = () => {
      const theme = systemTheme();
      /** @purity non-pure */
      const show = async () => {
        this.change.runSteps(name, [
          () => this.parts.scrollEngine.destroy(),
          () => viewKind.clear(),
          () => this._writeTopEditor(""),
          () => this.parts.drawing.theme.requestTheme(theme),
          () => this.parts.chrome.showAffordance(),
          () => this.parts.chrome.setViewMode("unrendered"),
          () => this.parts.unsavedMark.askMark(),
        ]);
        /** @purity semi-pure-mutable */
        const isStillGone = () => !this.parts.documents.hasSession() && !this.parts.currentCodeDocument.document;
        try {
          const clearing = viewKind.finishRefusedClear(isStillGone);
          if (clearing) await clearing;
        } catch (error) {
          this.change.noteDocumentFailure(name, error);
        }
      };
      return { next: { body: null, opened: null, code: this._noCode() }, show };
    };
    // Why: Find lets go of the code editor before the view changes under it.
    void this._open({ name, prepare, leave: [() => this.parts.switchCodeEditMode.letEditorGo(), () => this.parts.blockEdit.dispatch("documentCleared"), () => this.parts.blockEdit.letLeftEditorGo()] }, opening);
  }

  /**
   * Spec: 5.14.11.
   * Summary: The method shall make the parts of a new Markdown document, and change nothing yet.
   * @purity non-pure
   */
  _newMarkdown(opened: OpenedDocument) {
    return { body: this.parts.drawing.body.prepareDocument(opened.session.getBaselineBodyText(), opened.session.documentId), opened };
  }

  /**
   * Spec: 5.14.11, SC-27.
   * Summary: The method shall make the end of the code document, and change nothing yet.
   * Why: With no code document there is nothing to end, so the part of the code is not in the way of the new document (INV-55 (4-b)).
   * @returns undefined when no code document is there
   * @purity non-pure
   */
  _noCode(): NewCodeDocument | undefined {
    const { currentCodeDocument } = this.parts;
    return currentCodeDocument.document ? currentCodeDocument.prepareDocument(null, null) : undefined;
  }

  /**
   * Spec: INV-47, 11-l.
   * Summary: The method shall write the text of a new document into #editor.
   * Why: A #editor that could not be written keeps an old text, as in UIController._letTopEditorFollow.
   * @purity non-pure
   */
  _writeTopEditor(text: string) {
    try {
      this.parts.topEditor.setText(text);
    } catch (error) {
      this.parts.topEditor.stayBehind();
      throw error;
    }
  }

  /**
   * Spec: INV-21, INV-89.
   * Summary: The method shall do what openDroppedFile says, for this opening.
   * @purity non-pure
   */
  async _openDropped(file: File, drop: Drop, opening: Opening) {
    const before = this._chosenTheme; // Why: Another drop can come and be refused while this one is read, so each drop finds out by itself whether a theme was pressed after it.
    let dropped: DroppedDocument | null;
    try {
      dropped = await this._readDropped(file, drop, opening);
    } catch (error) {
      drop.linked?.stopWaiting();
      if (!this._isUnwanted(drop, opening) && !this._alertRefusal(error)) alert(CONFIG.fileDrop.messages.readError);
      return;
    }
    if (!dropped) return;
    const read = dropped;
    const handle = drop.handlePromise ? await drop.handlePromise : null;
    const isFileReference = (given: typeof handle): given is FileReference => given?.kind === "file";
    const place = { fileHandle: isFileReference(handle) ? handle : null, fullPath: drop.fullPath };
    if (this._laterHolding(opening.number).length) await this._waitForLater(opening.number); // Why: A Reload can have begun while the user was asked or the handle came.
    /** @purity non-pure */
    await this.parts.turn.run(() => {
      if (this._isUnwanted(drop, opening)) return;
      if (this._rejectWhileSaving() || !this._confirmDiscardIfDirty(drop.linked?.stopWaiting)) return;
      const theme = this._chosenTheme === before ? null : (this._chosenTheme?.theme ?? null);
      if ("markdown" in read) return this._showDroppedMarkdown(file, place, read.markdown, theme, opening.number, drop.linked);
      return this._showDroppedCode(file, place, read.code, theme, opening.number);
    });
  }

  /**
   * Spec: INV-18, INV-89.
   * Summary: The method shall read a dropped file and ask what its text needs, and change nothing in the document.
   * Why: Owner ruling AQ11: size and type are checked before the read and U+0000 in the decoded text, all before any question, so a refusal changes nothing on the screen (Reload runs the same checks).
   * @returns null when the user closed the dialog or the file was overtaken
   * @purity non-pure
   */
  async _readDropped(file: File, drop: Drop, opening: Opening): Promise<DroppedDocument | null> {
    const { lastModified } = drop;
    const kind = checkFileToOpen(file);
    const bytes = new Uint8Array(await file.arrayBuffer());
    /** @purity semi-pure-mutable */
    const isGone = () => this._isUnwanted(drop, opening);
    if (kind === "markdown") {
      /** @purity non-pure */
      const read = () => {
        const loaded = readMarkdown(this.parts.fileDialog, file.name, bytes, lastModified);
        if (loaded instanceof Promise) drop.linked?.stopWaiting();
        return loaded;
      };
      const markdown = await this._readInTurn(opening, read, isGone);
      return markdown && { markdown };
    }
    // Summary: When the text is not UTF-8 or mixes line endings, the open dialog shall ask (Cancel changes nothing), after a text with U+0000 was refused (FileRefusal).
    const code = await this._readInTurn(opening, () => this.parts.readCodeFile.read(file.name, bytes, lastModified), isGone);
    return code && { code };
  }

  /**
   * Spec: 5.14.11, INV-55.
   * Summary: The method shall put the Markdown document in the place of the document before and draw it.
   * @param place - of the file
   * @param theme - pressed while the file was read, or null
   * @param opening - the number of the drop
   * @purity non-pure
   */
  _showDroppedMarkdown(file: File, place: CodeFilePlace, loaded: LoadedMarkdown, theme: "light" | "dark" | null, opening: number, linked?: LinkedOpening) {
    const name = "the opening of a Markdown file";
    /** @purity non-pure */
    const prepare = () => {
      const next = this._newMarkdown(this.parts.documents.documentOfFile(loaded, file.name, place.fileHandle, place.fullPath));
      const shownTheme = theme ?? systemTheme();
      /** @purity non-pure */
      const show = () => {
        this.change.runSteps(name, [
          () => this.parts.documents.noteFile(), // Spec: INV-79.
          () => this.parts.drawing.images.endConsent(place.fullPath), // Spec: INV-43, INV-143 (1).
        ]);
        return this._showOpenedBody(next.body.body, shownTheme, { onShown: linked?.stopWaiting });
      };
      return { next: { ...next, code: this._noCode() }, show };
    };
    return this._open({
      name,
      prepare,
      taken: linked?.opened,
      leave: [() => this.parts.blockEdit.dispatch("documentReplaced"), () => this.parts.blockEdit.letLeftEditorGo(), () => this.parts.switchCodeEditMode.letEditorGo()],
      /** @purity non-pure */
      tell: () => {
        linked?.stopWaiting();
        alert(CONFIG.fileDrop.messages.readError);
      },
    }, opening);
  }

  /**
   * Spec: INV-89, INV-81 (3), INV-55.
   * Summary: The method shall put the code document in the place of the document before and draw the code view, and when it cannot be drawn, tell the user and show the initial state, or keep the document when the user worked on it meanwhile.
   * @param theme - pressed while the file was read, or null
   * @param opening - the number of the drop
   * @purity non-pure
   */
  async _showDroppedCode(file: File, place: CodeFilePlace, opened: CodeDocument, theme: "light" | "dark" | null, opening: number) {
    const name = "the opening of a code file";
    const { text } = opened;
    const note = createShownNote();
    /** @purity non-pure */
    const tell = () => alert(CONFIG.fileDrop.messages.readError);
    /** @purity non-pure */
    const show = () => {
      let drawing = Promise.resolve();
      /** @purity non-pure */
      const draw = () => {
        try {
          drawing = this.parts.drawing.viewKind.renderCodeView(file, text, note.keepShown);
        } catch (error) {
          drawing = Promise.reject(error);
        }
      };
      this.change.runSteps(name, [
        () => this.parts.chrome.startDocument(),
        () => this.parts.saveCodeDocument.noteFile(),
        () => this._writeTopEditor(""), // Why: The text of the Markdown document before must not stay in #editor behind the code view (test round bug RTC2-07).
        draw,
        () => theme && this.parts.drawing.theme.requestTheme(theme),
        () => this.parts.unsavedMark.askMark(),
      ]);
      return drawing;
    };
    /** @purity non-pure */
    const prepare = () => ({
      next: { body: null, opened: null, code: this.parts.currentCodeDocument.prepareDocument(opened, place) },
      show,
    });
    /** @purity semi-pure-mutable */
    const isStillThere = () => opening === this._shownOpening && this.parts.currentCodeDocument.document !== null; // Why: The file opened again as Markdown has the same number.
    try {
      await this._open({
        name,
        prepare,
        leave: [() => this.parts.blockEdit.dispatch("viewSwitchedToCode"), () => this.parts.blockEdit.letLeftEditorGo(), () => this.parts.switchCodeEditMode.letEditorGo()],
        tell,
      }, opening);
    } catch (error) {
      // Why: The file could not be read after all (release test N4), so nothing is shown, unless another document is there by now.
      const isKept = isStillThere() && this._isWorkedOn(opened);
      this.change.noteDocumentFailure(name, error, isStillThere() && !isKept ? tell : undefined);
      if (isKept) this.parts.turn.run(() => this._showKeptCode(name));
      else if (isStillThere()) this.parts.turn.run(() => this._resetToUnrendered(opening));
      return;
    }
    // Spec: INV-81 (3).
    // Why: Another document was opened while it read or waited for highlight.js, so that one is shown, or the document before was kept.
    // Why: The Markdown document can have come right after the view gave its answer.
    const shown = note.readShown();
    if (!shown || !this.parts.currentCodeDocument.document) return;
    const steps = [
      () => this.parts.chrome.setViewMode("code", shown),
      () => this.parts.chrome.showKeyHint("code"),
      () => this._announceHiddenChars(text), // Summary: When the view shows, the toast shall come (INV-101 (3)).
      () => this._isReloadToDraw() || this.parts.showCodeText.showTextOver(text),
    ];
    this.parts.turn.run(() => this.change.runSteps(name, steps));
  }

  /**
   * Spec: INV-21 (16).
   * Summary: The method shall show the code document that is there, after its first drawing failed, and tell the user when it cannot be drawn now either; a text that a Reload brings to the view stays.
   * @param name - the way, for the log
   * @purity non-pure
   */
  _showKeptCode(name: string) {
    /** @purity non-pure */
    const drawText = () => {
      if (this._isReloadToDraw()) return;
      try {
        this.parts.showCodeText.showDocumentText();
      } catch (error) {
        this.parts.toast(CONFIG.failureMessages.showDocument);
        throw error;
      }
    };
    this.change.runSteps(name, [
      () => this.parts.chrome.setViewMode("code", this.parts.drawing.codeView.currentMeta() ?? undefined),
      () => this.parts.chrome.showKeyHint("code"),
      () => this._announceHiddenChars(this.parts.currentCodeDocument.currentText()),
      drawText,
    ]);
  }

  /**
   * Spec: INV-101 (3), INV-110 (1).
   * Summary: The method shall tell the hidden characters of a document just opened (a dropped .md, a paste that starts a document) when its full render is done and it is still the document shown, and Reload comes here too while [Light] / [Dark] does not.
   * @param options - isReload: [Reload] read the text again
   * @purity non-pure
   */
  async _showOpenedBody(body: string, theme: 'light' | 'dark', options: { isReload?: boolean; onShown?: () => void } = {}) {
    const { session } = this.parts.documents;
    if (!options.isReload) this.parts.chrome.startDocument();
    await this._showBody(body, theme, options);
    if (this.parts.documents.session === session) this._announceHiddenChars(body);
  }

  /**
   * Spec: INV-101 (3).
   * @param text - the body, or the code file's text
   * @purity non-pure
   */
  _announceHiddenChars(text: string) {
    const count = countHiddenRuns(text);
    if (count > 0) this.parts.toast(CONFIG.messages.hiddenChars.found(count));
  }

  /**
   * Spec: INV-21, INV-47, INV-110 (1).
   * Summary: The method shall run everything up to the render synchronously, and each step also after one that threw.
   * Why: The body and the session are the new ones by then, so the page must follow them.
   * Summary: When the view refused the document (3.3), the method shall show it without the guard, so that the page never keeps the document before.
   * @param body - of the document just taken
   * @param options - isReload: [Reload] read the text again
   * @purity non-pure
   */
  async _showBody(body: string, theme: 'light' | 'dark', { isReload = false, onShown }: { isReload?: boolean; onShown?: () => void } = {}) {
    let rendering: Promise<void> = Promise.resolve();
    /** @purity non-pure */
    const draw = () => {
      rendering = this.parts.drawing.viewKind.loadMarkdown(body, theme, onShown ? { isReload, onShown } : { isReload });
    };
    const name = "the showing of a new document";
    this.change.runSteps(name, [
      () => this._writeTopEditor(body),
      draw,
      () => this.parts.unsavedMark.askMark(),
      () => this.parts.chrome.setViewMode("markdown"),
      () => this.parts.chrome.showKeyHint("markdown"),
    ]);
    try {
      await rendering;
    } catch (error) {
      let redrawing: Promise<void> | null;
      try {
        redrawing = this.parts.drawing.viewKind.showUndrawnMarkdown(body, theme, isReload, onShown);
      } catch (redrawError) {
        this.change.noteDocumentFailure(name, error); // Why: redrawError goes on to the caller, and the name of the refusal must not be lost.
        throw redrawError;
      }
      if (!redrawing) throw error;
      this.change.noteDocumentFailure(name, error);
      await redrawing;
    }
  }

  /**
   * Spec: INV-21.
   * @purity non-pure
   * @returns true to go on
   */
  _confirmDiscardIfDirty(onAsk?: () => void): boolean {
    if (!this.parts.checkUnsavedText.hasTextToLose()) return true;
    onAsk?.();
    return window.confirm(CONFIG.messages.edit.unsavedConfirm);
  }

  /**
   * Spec: INV-54.
   * @purity non-pure
   * @returns true when refused
   */
  _rejectWhileSaving(): boolean {
    if (!this.parts.documents.rejectReplace()) return false;
    this.parts.toast(CONFIG.messages.edit.savingInProgress);
    return true;
  }

  /**
   * Spec: INV-21, INV-54.
   * Summary: The method shall refuse a reload of the code view while a save runs, and after one that finished since the reload started.
   * @purity non-pure
   * @returns true when refused
   */
  _rejectAfterSave(reader: CodeReloadReader): boolean {
    if (this._rejectWhileSaving()) return true;
    if (reader.canReplace()) return false;
    this.parts.toast(CONFIG.messages.edit.reloadCanceled);
    return true;
  }
}
