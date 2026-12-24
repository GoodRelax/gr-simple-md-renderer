import { attemptEach, throwFirst } from "../attemptEach.ts";
import { CONFIG } from "../config.ts";
import { systemTheme, showToast, isInActionToast, isAnchorLink, isRelativeLink, linkedFileName } from "../utils.ts";
import { splitMarkdownWrapper, normalizeLineEndings, hasUtf8Bom, errorNameForLog } from "../textTransforms.ts";
import ModalController from "./ModalController.ts";
import TopEditor from "./TopEditor.ts";
import UnsavedMark from "./UnsavedMark.ts";
import ViewModeChrome from "./ViewModeChrome.ts";
import HelpPress from "./HelpPress.ts";
import PromptCopy from "./PromptCopy.ts";
import KeyboardShortcuts from "./KeyboardShortcuts.ts";
import PaletteCommands from "./PaletteCommands.ts";
import BlockClipboard from "./BlockClipboard.ts";
import { FILE_SYSTEM_HANDLE_SUPPORTED, requestDroppedHandle, isOtherField, canPasteStartDocument } from "../earlyInput.ts";
import { findAnchor, openDetailsAround } from "../documentAnchors.ts";
import { INPUT_ROUTES } from "../inputRoutes.ts";
import DocumentSaving from "./DocumentSaving.ts";
import FileRefusal from "./FileRefusal.ts";
import { checkFileToOpen, checkTextToOpen } from "../fileOpenChecks.ts";
import { countHiddenRuns } from "../hiddenChars.ts";
import type EventTurn from "./EventTurn.ts";
import { handlePress, type Press, type WorkFailed } from "./EventTurn.ts";
import type RendererOrchestrator from "./RendererOrchestrator.ts";
import type { ViewInputAction, ViewInputName } from "./RendererOrchestrator.ts";
import type ApplicationState from "./ApplicationState.ts";
import type SmoothScrollEngine from "./SmoothScrollEngine.ts";
import type { CodeViewMeta, MarkdownLexers } from "../renderingPorts.ts";
import type MarkdownBlockModel from "./MarkdownBlockModel.ts";
import type CodeDocument from "./CodeDocument.ts";
import type CodeEditController from "./CodeEditController.ts";
import type { CodeEditInputEvent } from "./CodeEditController.ts";
import type EditPalette from "./EditPalette.ts";
import type { BlockEditEventOfTopEditor } from "./TopEditor.ts";
import type BlockEditController from "./BlockEditController.ts";
import type { BlockEditInputEvent, BlockEditTarget } from "./BlockEditController.ts";
import type { InputPart, RoutedInput } from "../inputRoutes.ts";
import type DocumentFind from "./DocumentFind.ts";
import type SpellPanel from "./SpellPanel.ts";
import type CodeCommandPalette from "./CodeCommandPalette.ts";
import type DocumentIndex from "./DocumentIndex.ts";
import type DocumentLifecycle from "./DocumentLifecycle.ts";
import type { OpenedDocument } from "./DocumentLifecycle.ts";
import type { CodeFilePlace, CodeReloadReader, NewCodeDocument } from "./CodeEditController.ts";
import type { NewDocument } from "./RendererOrchestrator.ts";
import type SaveConflictDialog from "./SaveConflictDialog.ts";
import type { SpellDictionary } from "../spellCheck.ts";

/** Summary: main.ts shall look up these elements of index.html for UIController to wire. */
export interface UIElements {
  editor: HTMLTextAreaElement;
  fileInfo: HTMLElement;
  keyHint: HTMLElement;
  preview: HTMLElement;
  indexBtn: HTMLButtonElement;
  indexPanel: HTMLElement;
  sidePanels: HTMLElement;
  findBtn: HTMLButtonElement;
  spellBtn: HTMLButtonElement;
  commandsBtn: HTMLButtonElement;
  renderLightBtn: HTMLButtonElement;
  renderDarkBtn: HTMLButtonElement;
  reloadBtn: HTMLButtonElement;
  newTabBtn: HTMLButtonElement;
  editBtn: HTMLButtonElement;
  saveBtn: HTMLButtonElement;
  clearBtn: HTMLButtonElement;
  helpBtn: HTMLButtonElement;
  helpModal: HTMLElement;
  guideModal: HTMLElement;
  promptModal: HTMLElement;
  promptText: HTMLTextAreaElement;
  copyPromptBtn: HTMLButtonElement;
}

/** Summary: The type shall hold what takes the place of the current document, made before anything changes: null for none, and left out for a part that stays. */
type NewDocuments = { body?: NewDocument | null; opened?: OpenedDocument | null; code?: NewCodeDocument | null };

/**
 * Spec: 5.14.11.
 * Summary: The type shall hold one way of changing the document: prepare makes all that can fail and changes nothing, leave lets go of the old editors, show draws the new document, and tell tells the user that the document before was kept.
 */
type DocumentChange<Shown> = {
  name: string;
  prepare: () => { next: NewDocuments; show: () => Promise<Shown> };
  leave: readonly (() => void)[];
  tell?: () => void;
};

/** Summary: main.ts shall share this spelling service between the window and the block editor. */
interface SpellingService {
  ignored: ReadonlySet<string>;
  ignore: (key: string) => void;
  lex: (text: string) => ReturnType<MarkdownLexers["lexFull"]>;
  peek: () => SpellDictionary | null;
  load: () => Promise<SpellDictionary>;
}

/** Summary: main.ts shall compose these in-place editing parts for UIController. */
interface UIServices {
  turn: EventTurn;
  documents: DocumentLifecycle;
  saveConflict?: SaveConflictDialog;
  documentIndex?: DocumentIndex;
  isApple?: boolean;
  grsmdUrl?: string | null;
  clipboard?: Clipboard | null;
  spelling?: SpellingService;
  createPalette: (host: ReturnType<UIController["_paletteHost"]>) => EditPalette;
  createBlockEdit: (host: ReturnType<UIController["_blockEditHost"]>) => BlockEditController;
  createFind?: (host: ReturnType<UIController["_findHost"]>) => DocumentFind;
  createSpell?: (host: ReturnType<UIController["_spellHost"]>) => SpellPanel;
  createCodeEdit?: (host: ReturnType<UIController["_codeEditHost"]>) => CodeEditController;
  createCodeCommands?: (host: { runCommand: (command: string) => void }) => CodeCommandPalette;
}

/** Summary: The type shall hold what an input of the view carries, and answer, which gets the promise of what the input started, if any. */
type ViewInput = { event?: Event; text?: string; theme?: "light" | "dark"; direction?: -1 | 1; isSaveAs?: boolean; answer?: (started: Promise<void> | void) => void };

/** Summary: The type shall be how a part is offered an input: true when it took it. */
type Taker = (event: RoutedInput, input: BlockEditTarget | ViewInput | null, press: Press) => boolean;

/**
 * Spec: 5.11.
 * Why: A window has no state table; whether it is on screen is a plain value.
 * @purity non-pure
 */
function closeWindow(shown: { isShown: () => boolean; hide: () => void } | null | undefined, press: Press): boolean {
  if (!shown?.isShown()) return false;
  handlePress(() => shown.hide(), press);
  return true;
}

/**
 * Summary: The class shall translate UI events into use-case calls (render and utility buttons, file drop, paste, keyboard shortcuts, modals).
 */
export default class UIController {
  declare turn: EventTurn;
  declare _takers: Readonly<Record<InputPart, Taker>>;
  declare orchestrator: RendererOrchestrator;
  declare state: ApplicationState;
  declare elements: UIElements;
  declare scrollEngine: SmoothScrollEngine;
  declare chrome: ViewModeChrome;
  declare blockClipboard: BlockClipboard;
  declare unsavedMark: UnsavedMark;
  declare paletteCommands: PaletteCommands;
  declare saving: DocumentSaving;
  declare keyboard: KeyboardShortcuts;
  declare documents: DocumentLifecycle;
  declare documentIndex: DocumentIndex | null;
  declare _isApple: boolean;
  declare _grsmdUrl: string | null;
  declare _lastPressPointerType: string | null;
  declare _commitFailureShownUntil: number;
  declare _chosenTheme: { theme: 'light' | 'dark' } | null;
  declare _spelling: SpellingService | null;
  declare topEditor: TopEditor;
  declare helpPress: HelpPress;
  declare promptCopy: PromptCopy;
  declare palette: EditPalette;
  declare blockEdit: BlockEditController;
  declare documentFind: DocumentFind | null;
  declare spellPanel: SpellPanel | null;
  declare codeEdit: CodeEditController | null;
  declare codeCommands: CodeCommandPalette | null;

  /**
   * @param services - in-place editing parts (composed in main.ts):
   *   turn (the page's one queue of events),
   *   documents (DocumentLifecycle), createPalette(host) -> EditPalette,
   *   createBlockEdit(host) -> BlockEditController, isApple (Cmd is the
   *   primary shortcut modifier, INV-14), clipboard (what the Paste link
   *   button reads, INV-69; navigator.clipboard when not given),
   *   documentIndex (DocumentIndex; optional), createFind(host) ->
   *   DocumentFind (optional), createCodeEdit(host) ->
   *   CodeEditController (the code document, SC-27; optional: without it
   *   the code view reads files as UTF-8 and does not save),
   *   createCodeCommands(host) -> CodeCommandPalette (INV-92; optional)
   * @purity non-pure
   */
  constructor(
    orchestrator: RendererOrchestrator,
    state: ApplicationState,
    elements: UIElements,
    scrollEngine: SmoothScrollEngine,
    services: UIServices,
  ) {
    this.turn = services.turn;
    this.orchestrator = orchestrator;
    this.state = state;
    this.elements = elements;
    this.scrollEngine = scrollEngine;

    // Spec: INV-55, 11-e.
    this.documents = services.documents;
    this.documentIndex = services.documentIndex ?? null;
    this._isApple = Boolean(services.isApple);
    this._grsmdUrl = services.grsmdUrl ?? null; // Summary: The field shall hold the URL of the GRSMD.html that the launcher copied, or null (INV-125).
    this._commitFailureShownUntil = 0; // Summary: The field shall hold until when the toast of a failed commit is on the screen, in the time of performance.now().
    this._chosenTheme = null; // Summary: The field shall hold the theme pressed last since [Clear], a new object for each press, or null (11-m).
    this._lastPressPointerType = null; // Summary: The field shall hold the last press on the preview, so that a dblclick from it counts for the mouse only, not touch or a pen (AQ3, AQ13).
    this._spelling = services.spelling ?? null; // Spec: INV-113, INV-114.
    this.topEditor = new TopEditor(elements.editor, orchestrator, state, this._topEditorHost());
    this.helpPress = new HelpPress(elements.helpBtn, elements.helpModal, elements.promptModal, this.turn);
    this.promptCopy = new PromptCopy(elements.copyPromptBtn, elements.promptText, elements.promptModal);
    this.palette = services.createPalette(this._paletteHost());
    this.blockEdit = services.createBlockEdit(this._blockEditHost());
    this.blockClipboard = new BlockClipboard({
      turn: this.turn,
      blockEdit: this.blockEdit,
      palette: this.palette,
      clipboard: "clipboard" in services ? () => services.clipboard ?? null : () => navigator.clipboard ?? null,
      offerCopy: (range) => this._offer("blockRangeCopyRequested", range),
      refreshDirtyMark: () => this._refreshDirtyMark(),
      updatePaletteStates: () => this.unsavedMark.askButtons(),
      toast: (message) => this._toast(message),
    });
    this.documentFind = services.createFind ? services.createFind(this._findHost()) : null;
    this.spellPanel = services.createSpell ? services.createSpell(this._spellHost()) : null;
    this.codeEdit = services.createCodeEdit ? services.createCodeEdit(this._codeEditHost()) : null;
    this.codeCommands = services.createCodeCommands
      ? services.createCodeCommands({ runCommand: (command) => this.codeEdit?.fold(command as "fold" | "unfold") })
      : null;
    this.paletteCommands = new PaletteCommands({
      orchestrator,
      blockEdit: this.blockEdit,
      codeEdit: this.codeEdit,
      documentFind: this.documentFind,
      palette: this.palette,
      offer: (event, input, press) => this._offer(event, input, press),
      isPastingLink: () => this.blockClipboard.isReading,
      pasteLink: () => this.blockClipboard.pasteLink(),
      save: () => void this.requestSave(),
      saveAs: () => void this.requestSaveAs(),
      refreshDirtyMark: () => this._refreshDirtyMark(),
      toast: (message) => this._toast(message),
    });
    this.unsavedMark = new UnsavedMark({
      turn: this.turn,
      documents: this.documents,
      orchestrator,
      blockEdit: this.blockEdit,
      codeEdit: this.codeEdit,
      topEditor: this.topEditor,
      palette: this.palette,
      buttonStates: () => this.paletteCommands.buttonStates(),
    });
    this.saving = new DocumentSaving({
      turn: this.turn,
      documents: this.documents,
      orchestrator,
      blockEdit: this.blockEdit,
      codeEdit: this.codeEdit,
      topEditor: this.topEditor,
      saveConflict: services.saveConflict ?? null, // Summary: When it is null, a plain confirm shall ask instead (INV-111).
      isApple: this._isApple,
      requestSave: () => this.requestSave(),
      reload: () => void this.reloadDocument(),
      takeTypedText: (then) => this._takeTypedTextThen(then),
      writeClipboardNow: (text) => this.blockClipboard.writeNow(text),
      writeClipboardAsync: (text) => this.blockClipboard.writeAsync(text),
      refreshDirtyMark: () => this._refreshDirtyMark(),
      toast: (message) => this._toast(message),
    });
    this.chrome = new ViewModeChrome(elements, {
      turn: this.turn,
      isApple: this._isApple,
      codeEdit: this.codeEdit,
      codeCommands: this.codeCommands,
      documentIndex: this.documentIndex,
      documentFind: this.documentFind,
      spellPanel: this.spellPanel,
    });
    this.keyboard = new KeyboardShortcuts({
      turn: this.turn,
      isApple: this._isApple,
      scrollEngine,
      blockEdit: this.blockEdit,
      codeEdit: this.codeEdit,
      codeCommands: this.codeCommands,
      documentIndex: this.documentIndex,
      documentFind: this.documentFind,
      offer: (event, input, press) => this._offer(event, input, press),
      chooseTheme: (theme) => void this._chooseTheme(theme),
      reload: () => void this.reloadDocument(),
      openNewTab: () => this._openNewTab(),
      clear: () => this.clearDocument(),
      toggleEditPalette: (key) => void this.toggleEditPalette(key),
      requestSave: () => this.requestSave(),
      requestSaveAs: () => this.requestSaveAs(),
      refreshDirtyMark: () => this._refreshDirtyMark(),
      toast: (message) => this._toast(message),
    });
    this.orchestrator.setModelChangedListener(this);
    this._takers = this._inputTakers();
    this.turn.setEndListener(() => this.unsavedMark.showAsked());

    this.setupEventListeners();
    this.setupModals();
    this.promptCopy.fillPromptText();

    this._showAffordance();
    this.turn.run(() => this.setViewMode("unrendered"));
  }

  /** @purity non-pure */
  setupEventListeners() {
    this.setupRenderButtons();
    this.setupUtilityButtons();
    this.helpPress.listen();
    this.promptCopy.listen();
    this.setupFileDrop();
    this.setupAutoRenderOnPaste();
    this.keyboard.listen();
    this.blockClipboard.listen();
    this.setupTouchPasteAssist();
    this.topEditor.listen();
    this.setupSelectionStates();
    this.setupDoubleClickGestures();
    this.setupDocumentLinks();
    this.setupUnloadGuard();
    this.orchestrator.requestTheme(systemTheme());
  }

  /**
   * Spec: 5.13.
   * Why: AI tools sometimes add an optional markdown fenced wrapper, and both fences must match for it to be stripped.
   * @purity pure
   */
  /** @purity pure */
  unwrapMarkdown(rawText: string): string {
    return splitMarkdownWrapper(rawText).body;
  }

  // Section: View mode management

  // Why: The opening of documents calls these three here until it moves to a class of its own (RVF-36).

  /** @purity non-pure */
  setViewMode(mode: "unrendered" | "markdown" | "code", metadata?: CodeViewMeta) {
    this.chrome.setViewMode(mode, metadata);
  }

  /** @purity non-pure */
  showKeyHint(mode: "unrendered" | "markdown" | "code") {
    this.chrome.showKeyHint(mode);
  }

  /** @purity non-pure */
  _showAffordance() {
    this.chrome.showAffordance();
  }

  // Section: Event setup

  /**
   * Spec: FS-16.
   * Why: In the pre-render state with an empty editor, touching or clicking #preview focuses the editor so the user can long-press to paste on iOS.
   * @purity non-pure
   */
  setupTouchPasteAssist() {
    const preview = this.elements.preview;
    /** @purity non-pure */
    preview.addEventListener("click", this.turn.entry(() => this._offer("pagePressed")));
  }

  /** @purity non-pure */
  setupRenderButtons() {
    /** @purity non-pure */
    this.elements.renderLightBtn.addEventListener("click", this.turn.entry(async () => {
      await this._chooseTheme("light");
    }));
    /** @purity non-pure */
    this.elements.renderDarkBtn.addEventListener("click", this.turn.entry(async () => {
      await this._chooseTheme("dark");
    }));
  }

  /** @purity non-pure */
  setupUtilityButtons() {
    /** @purity non-pure */
    this.elements.reloadBtn.addEventListener("click", this.turn.entry(async () => {
      await this.reloadDocument();
    }));
    /** @purity non-pure */
    this.elements.newTabBtn.addEventListener("click", this.turn.entry(() => {
      this._openNewTab();
    }));
    /** @purity non-pure */
    this.elements.clearBtn.addEventListener("click", this.turn.entry(() => {
      this.clearDocument();
    }));
    /** @purity non-pure */
    this.elements.editBtn.addEventListener("click", this.turn.entry(() => {
      this.toggleEditPalette();
    }));
    const saveBtn = this.elements.saveBtn;
    if (saveBtn) {
      // Spec: INV-105.
      // Summary: The tooltip shall say Ctrl+V only when there is a path to paste.
      /** @purity non-pure */
      const retitle = this.turn.entry(() => {
        saveBtn.title = this.saving.buttonTitle();
      });
      /** @purity non-pure */
      saveBtn.addEventListener("click", this.turn.entry(() => {
        // Why: A save gives the document its file, and the pointer may still be over the button, so the title is refreshed after the save.
        void this.saving.saveFromButton().finally(retitle);
      }));
      saveBtn.addEventListener("pointerenter", retitle);
      saveBtn.addEventListener("focus", retitle);
      retitle();
    }
  }

  /**
   * Spec: SC-15, INV-125.
   * Summary: The method shall open the GRSMD.html that the launcher copied, when the page knows it, else the address of the page itself.
   * Why: The launcher deletes its copy, so the page's own address leads to a missing file then.
   * @purity non-pure
   */
  _openNewTab() {
    window.open(this._grsmdUrl ?? window.location.href, "_blank");
  }

  /**
   * Spec: INV-124, INV-126.
   * Summary: The method shall take a press on a link of the preview to its place in the document, or, for a relative link, keep it from leaving the page and say why in one alert; every other link stays with the browser.
   * Why: The browser's own jump would change the address and the history, and a new tab would open an empty GRSMD.
   * Why: Enter and Ctrl+click come as click, and a middle click as auxclick.
   * Why: The browser follows no link inside an open table cell (contenteditable), so a press there only moves the caret.
   * @purity non-pure
   */
  setupDocumentLinks() {
    /** @purity non-pure */
    const onPress = this.turn.entry((e: MouseEvent) => {
      if (e.defaultPrevented || e.button > 1) return;
      const link = (e.target as Element).closest<HTMLElement | SVGElement>("a, area");
      if (!link || (link as HTMLElement).isContentEditable) return;
      const href = link.getAttribute("href") ?? link.getAttribute("xlink:href");
      if (href === null) return;
      if (isAnchorLink(href)) {
        e.preventDefault();
        this._goToAnchor(href);
        return;
      }
      if (!isRelativeLink(href, link.baseURI)) return;
      e.preventDefault();
      alert(CONFIG.messages.link.notOpened(linkedFileName(href)));
    });
    this.elements.preview.addEventListener("click", onPress);
    this.elements.preview.addEventListener("auxclick", onPress);
  }

  /**
   * Spec: INV-126.
   * @purity non-pure
   */
  _goToAnchor(href: string) {
    const place = findAnchor(this.elements.preview, href);
    if (!place) return;
    openDetailsAround(this.elements.preview, place);
    this.documentIndex?.jumpTo(place);
  }

  /**
   * Spec: 11-m.
   * Summary: The method shall render in the theme the user pressed, and keep it for a dropped file that is still read.
   * @purity non-pure
   */
  _chooseTheme(theme: 'light' | 'dark'): Promise<void> {
    this._chosenTheme = { theme };
    return this.renderWithTheme(theme);
  }

  /**
   * Spec: 5.8, INV-45, INV-56.
   * Summary: The method shall toggle the theme only in the code view (CSS only, no DOM rebuild), put the #editor text into the same document in the Markdown view (an open block editor is committed first), and start a new document from the initial state with editor content.
   * @purity non-pure
   */
  renderWithTheme(theme: 'light' | 'dark'): Promise<void> {
    return this._askView("renderRequested", { theme });
  }

  /**
   * Spec: 5.8, INV-21, INV-55.
   * Summary: The method shall reload via sourceFileRenderer in the code view, and in the Markdown view read the file from the save target first, then check saving and unsaved changes, then replace the document synchronously; in the initial state it does nothing.
   * @purity non-pure
   */
  async reloadDocument() {
    if (this.orchestrator.isPreRenderState()) return;
    if (this.orchestrator.isCodeViewActive()) {
      await this._reloadCodeView();
      return;
    }
    const target = this.documents.reloadTarget();
    if (!target) {
      const msg = FILE_SYSTEM_HANDLE_SUPPORTED
        ? CONFIG.codeView.reloadNoFileMsg
        : CONFIG.codeView.reloadUnavailableMsg;
      this._toast(msg);
      return;
    }
    let loaded;
    try {
      // Spec: INV-18.
      // Summary: The read shall run the same open checks as a drop, by name and size before it and U+0000 after it, and a refusal changes nothing.
      loaded = await this.documents.readFile(target, checkFileToOpen);
      checkTextToOpen(loaded.text);
    } catch (error) {
      if (!this._alertRefusal(error)) this._toast(CONFIG.messages.edit.reloadFailed);
      return;
    }
    // Why: One synchronous step from here on, so nothing can change the document between the stale check, the questions and the replace.
    /** @purity non-pure */
    await this.turn.run(() => {
      if (this.documents.isStale(target)) {
        this._toast(CONFIG.messages.edit.reloadCanceled);
        return;
      }
      if (this._rejectWhileSaving() || !this._confirmDiscardIfDirty()) return;
      return this._changeDocument({
        name: "the reload of a Markdown file",
        /** @purity non-pure */
        prepare: () => {
          const next = this._newMarkdown(this.documents.documentOfReload(loaded));
          const theme = this.state.currentThemeState;
          /** @purity non-pure */
          return { next, show: () => this._showOpenedBody(next.body.body, theme, { isReload: true }) }; // Spec: INV-101 (3), INV-110 (1).
        },
        leave: [() => this.blockEdit.dispatch("documentReplaced")],
        tell: () => this._toast(CONFIG.messages.edit.reloadFailed),
      });
    });
  }

  /**
   * Spec: INV-21, INV-89 (6), INV-18 (8), INV-101 (3).
   * Summary: In the order of a drop, the method shall read the file in the encoding it was opened with (CodeEditController.createReloadReader) with the open checks of a drop, refuse while saving, ask when unsaved, then end code edit mode and draw, and a refusal, a read error or Cancel changes nothing.
   * Summary: When a save started while the new text waited for its colors, the method shall show the text of the document again and refuse (INV-21 (14-d)).
   * @purity non-pure
   */
  async _reloadCodeView() {
    const reader = this.codeEdit?.createReloadReader() ?? null;
    const decode: (file: File) => Promise<string> = reader ? reader.readText : (file) => file.text();
    let text = null as string | null;
    let wasEditing = false;
    /** @purity non-pure */
    const readText = async (file: File) => {
      checkFileToOpen(file);
      const read = checkTextToOpen(await decode(file));
      /** @purity non-pure */
      return this.turn.run(() => {
        const isLeft = !this.orchestrator.isCodeViewActive() || (reader && !reader.isCurrent());
        if (isLeft) return null; // Why: Another document came while the file was read, so this reload stops.
        if (this._rejectAfterSave(reader) || !this._confirmDiscardIfDirty()) return null;
        // Why: Edit mode ends now, without drawing the view, because the reload draws it (SC-27, L5).
        wasEditing = this.codeEdit?.isEditing() ?? false;
        this.codeEdit?.stopEditing();
        text = read;
        return text;
      });
    };
    let metadata;
    try {
      metadata = await this.orchestrator.reloadCodeView(readText, ...(reader ? [reader.canReplace] : []));
    } catch (error) {
      if (wasEditing || text !== null) this.codeEdit?.showDocumentText(); // Why: The editor left the view empty, or the new text is in it already, so the text of the document is shown again.
      // Summary: A refusal shall get the alert of a drop, and any other error the toast that the file could not be read (N4).
      if (!this._alertRefusal(error)) this._toast(CONFIG.messages.edit.reloadFailed);
      return;
    }
    if (!metadata) {
      const wasAccepted = text !== null && reader !== null && reader.isCurrent(); // Why: Else the user was told already, or another document came.
      if (!wasAccepted || !this._rejectAfterSave(reader)) return;
      if (!this.codeEdit?.isEditing()) this.codeEdit?.showDocumentText(); // Why: The editor left the view empty.
      return;
    }
    const shown = metadata;
    const name = "the reload of a code file";
    /** @purity non-pure */
    const showReloaded = async () =>
      this._runSteps(name, [
        () => this.setViewMode("code", shown),
        () => this._refreshDirtyMark(),
        () => this._announceHiddenChars(text as string),
      ]);
    // Why: The text on the screen and the document change with no await between, so no key can come between them.
    void this.turn.run(() => this._changeDocument({ name, prepare: () => ({ next: { code: reader?.next() }, show: showReloaded }), leave: [] }));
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
   * Spec: INV-21.
   * @purity non-pure
   */
  clearDocument() {
    if (this._rejectWhileSaving() || !this._confirmDiscardIfDirty()) return;
    this._resetToUnrendered();
  }

  /**
   * Spec: 5.14.11, INV-55.
   * Summary: The method shall leave no document and show the start screen.
   * @purity non-pure
   */
  _resetToUnrendered() {
    const name = "the clearing of the document";
    /** @purity non-pure */
    const prepare = () => {
      const theme = systemTheme();
      /** @purity non-pure */
      const show = async () =>
        this._runSteps(name, [
          () => this.scrollEngine.destroy(),
          () => this.orchestrator.clear(),
          () => this._writeTopEditor(""),
          () => this.orchestrator.requestTheme(theme),
          () => this._showAffordance(),
          () => this.setViewMode("unrendered"),
          () => this._refreshDirtyMark(),
        ]);
      return { next: { body: null, opened: null, code: this._noCode() }, show };
    };
    this._chosenTheme = null;
    // Why: Find lets go of the code editor before the view changes under it.
    void this._changeDocument({ name, prepare, leave: [() => this.codeEdit?.letEditorGo(), () => this.blockEdit.dispatch("documentCleared")] });
  }

  // Section: The document and its session (5.14.11)

  /**
   * Spec: 5.14.11, INV-21, INV-55.
   * Summary: The method shall change the document in three stages, the same for every way: make all that can fail, take it in one step, and then let go of the old editors and show the new document, each also after a step that threw.
   * Summary: When something throws in the first stage, the method shall keep the document before, with its screen, and tell the user.
   * Why: The second stage calls nothing that can throw, so the text and the file it is saved to always change together.
   * @returns what show() gave, or null when the document before was kept
   * @purity non-pure
   */
  _changeDocument<Shown>({ name, prepare, leave, tell }: DocumentChange<Shown>): Promise<Shown | null> {
    let ready: ReturnType<typeof prepare>;
    try {
      ready = prepare();
    } catch (error) {
      this._noteDocumentFailure(name, error, tell);
      return Promise.resolve(null);
    }
    const { next, show } = ready;
    this._takeDocument(next);
    /** @purity non-pure */
    return new Promise((settle) => this._queueEach(name, leave, () => settle(show())));
  }

  /**
   * Spec: 5.14.11, INV-55.
   * Summary: The method shall put the parts that were made in the place of the current ones; a part left out stays.
   * @purity non-pure
   */
  _takeDocument({ body, opened, code }: NewDocuments) {
    if (body !== undefined) this.orchestrator.takeDocument(body);
    if (opened !== undefined) this.documents.takeDocument(opened);
    if (code) this.codeEdit?.takeDocument(code);
  }

  /**
   * Spec: 5.14.11.
   * Summary: The method shall make the parts of a new Markdown document, and change nothing yet.
   * @purity non-pure
   */
  _newMarkdown(opened: OpenedDocument) {
    return { body: this.orchestrator.prepareDocument(opened.session.getBaselineBodyText(), opened.session.documentId), opened };
  }

  /**
   * Spec: 5.14.11, SC-27.
   * Summary: The method shall make the end of the code document, and change nothing yet.
   * @purity non-pure
   */
  _noCode(): NewCodeDocument | null {
    return this.codeEdit?.prepareDocument(null, { fileHandle: null, fullPath: null }) ?? null;
  }

  /**
   * Summary: The method shall queue each piece of work behind all that came from the one before, also after one that threw, and then run end.
   * @purity non-pure
   */
  _queueEach(name: string, works: readonly (() => void)[], end: () => void) {
    const [work, ...rest] = works;
    if (!work) {
      end();
      return;
    }
    let isOn = false;
    /** @purity non-pure */
    const goOn = () => {
      isOn = true;
      this._queueEach(name, rest, end);
    };
    /** @purity non-pure */
    const failed = (error: unknown) => {
      this._noteDocumentFailure(name, error);
      if (!isOn) goOn();
      return true;
    };
    this.turn.add(work, goOn, failed);
  }

  /**
   * Summary: The method shall run each step, also after one that threw, and log the errors.
   * @purity non-pure
   */
  _runSteps(name: string, steps: ReadonlyArray<() => void>) {
    for (const error of attemptEach(steps)) this._noteDocumentFailure(name, error);
  }

  /**
   * Spec: CON-03, 5.14.11.
   * Summary: When a step of changing the document threw, the method shall write the name of the error and the id of the document that is there now to the console, and tell the user when the document before was kept.
   * Why: [Clear] tells nothing (owner ruling JGQA FW1), and a step after the change does not either, because the new document is there.
   * @param name - the way, a fixed text of the program
   * @purity non-pure
   */
  _noteDocumentFailure(name: string, error: unknown, tell: () => void = () => {}) {
    const documentId = this.documents.session?.documentId ?? 0;
    console.error(`${name} failed; document ${documentId} is there:`, errorNameForLog(error));
    tell();
  }

  /**
   * Spec: INV-47, 11-l.
   * Summary: The method shall write the text of a new document into #editor.
   * Why: A #editor that could not be written keeps an old text, as in _letTopEditorFollow.
   * @purity non-pure
   */
  _writeTopEditor(text: string) {
    try {
      this.topEditor.setText(text);
    } catch (error) {
      this.topEditor.stayBehind();
      throw error;
    }
  }

  /**
   * Spec: CON-01, INV-18.
   * Why: getAsFileSystemHandle() must be called synchronously before the first await.
   * @purity non-pure
   */
  setupFileDrop() {
    /** @purity non-pure */
    document.addEventListener("dragover", this.turn.entry((e) => {
      e.preventDefault();
      (e.dataTransfer as DataTransfer).dropEffect = "copy";
    }));

    /** @purity non-pure */
    document.addEventListener("drop", this.turn.entry(async (e) => {
      e.preventDefault();

      // Spec: CON-01.
      // Why: It is called synchronously before any await, the same rule as before the core ran (earlyInput.ts).
      const handlePromise = requestDroppedHandle((e.dataTransfer as DataTransfer).items?.[0] ?? null, FILE_SYSTEM_HANDLE_SUPPORTED);

      const file = (e.dataTransfer as DataTransfer).files[0];
      if (!file) return;
      await this._handleDroppedFile(file, handlePromise);
    }));
  }

  /**
   * Spec: INV-21, INV-89.
   * Summary: The method shall classify and read, refuse while saving, ask when unsaved and replace synchronously right after the answer, with .md to the Markdown preview (new session and save target) and other text to the code view (a code document, decoded with the open dialog when needed).
   * @param handlePromise - taken before the first await (CON-01)
   * @param fullPath - the file's full path, from the launcher
   *   only (INV-105); kept with the document for [Save]
   * @param lastModified - the base time of a Markdown document (INV-111); null: not known
   * @purity non-pure
   */
  async _handleDroppedFile(
    file: File,
    handlePromise: Promise<FileSystemHandle | null> | null,
    fullPath: string | null = null,
    lastModified: number | null = file.lastModified,
  ) {
    const before = this._chosenTheme; // Why: Another drop can come and be refused while this one is read, so each drop finds out by itself whether a theme was pressed after it.
    let kind;
    let text: string | null = null;
    let hasBom = false;
    let fileBytes = null;
    let codeDocument = null;
    // Spec: INV-18.
    // Why: Owner ruling AQ11: size and type are checked before the read and U+0000 in the decoded text, all before any question, so a refusal changes nothing on the screen (Reload runs the same checks).
    try {
      kind = checkFileToOpen(file);
      if (kind === "markdown") {
        // Why: the bytes read are the baseline of the check before a save (INV-111); the text is decoded from them as File.text() does (UTF-8, the BOM dropped).
        fileBytes = new Uint8Array(await file.arrayBuffer());
        hasBom = hasUtf8Bom(fileBytes.slice(0, 3));
        text = checkTextToOpen(new TextDecoder("utf-8").decode(fileBytes));
      } else if (this.codeEdit) {
        // Spec: INV-89, INV-18.
        // Summary: When the text is not UTF-8 or mixes line endings, the open dialog shall ask (Cancel changes nothing), after a text with U+0000 was refused (FileRefusal).
        codeDocument = await this.codeEdit.read(file);
        if (!codeDocument) return;
      } else {
        text = checkTextToOpen(await file.text()); // Summary: Without a code document, the view shall show the text as UTF-8.
      }
    } catch (error) {
      if (!this._alertRefusal(error)) alert(CONFIG.fileDrop.messages.readError);
      return;
    }
    const fileHandle = (handlePromise ? await handlePromise : null) as FileSystemFileHandle | null;

    /** @purity non-pure */
    const showDocument = () => {
      const chosen = this._chosenTheme === before ? null : this._chosenTheme;
      if (kind !== "markdown") return this._showDroppedCode(file, { fileHandle, fullPath }, codeDocument ?? (text as string), chosen?.theme ?? null);
      const name = "the opening of a Markdown file";
      /** @purity non-pure */
      const prepare = () => {
        const next = this._newMarkdown(this.documents.documentOfFile(text as string, hasBom, lastModified, file.name, fileHandle, fullPath, fileBytes));
        const theme = chosen?.theme ?? systemTheme();
        /** @purity non-pure */
        const show = () => {
          this._runSteps(name, [
            () => this.documents.noteFile(), // Spec: INV-79.
            () => this.orchestrator.resetExternalImageConsent(), // Spec: INV-43.
          ]);
          return this._showOpenedBody(next.body.body, theme);
        };
        return { next: { ...next, code: this._noCode() }, show };
      };
      return this._changeDocument({
        name,
        prepare,
        leave: [() => this.blockEdit.dispatch("documentReplaced"), () => this.codeEdit?.letEditorGo()],
        tell: () => alert(CONFIG.fileDrop.messages.readError),
      });
    };
    /** @purity non-pure */
    await this.turn.run(() => {
      if (this._rejectWhileSaving() || !this._confirmDiscardIfDirty()) return;
      return showDocument();
    });
  }

  /**
   * Spec: INV-89, INV-81 (3), INV-55.
   * Summary: The method shall put the code document in the place of the document before and draw the code view, and when it cannot be drawn, tell the user and show the start screen.
   * @param place - of the file
   * @param opened - the code document, or the text when there is no code document
   * @param theme - pressed while the file was read, or null
   * @purity non-pure
   */
  async _showDroppedCode(file: File, place: CodeFilePlace, opened: CodeDocument | string, theme: "light" | "dark" | null) {
    const name = "the opening of a code file";
    const text = typeof opened === "string" ? opened : opened.text;
    /** @purity non-pure */
    const tell = () => alert(CONFIG.fileDrop.messages.readError);
    /** @purity non-pure */
    const show = () => {
      let drawing: Promise<CodeViewMeta | null> = Promise.resolve(null);
      /** @purity non-pure */
      const draw = () => {
        try {
          drawing = this.orchestrator.renderCodeView(file, place.fileHandle, text);
        } catch (error) {
          drawing = Promise.reject(error);
        }
      };
      this._runSteps(name, [
        () => this.codeEdit?.noteFile(),
        () => this._writeTopEditor(""), // Why: The text of the Markdown document before must not stay in #editor behind the code view (test round bug RTC2-07).
        draw,
        () => theme && this.orchestrator.requestTheme(theme),
        () => this._refreshDirtyMark(),
      ]);
      return drawing;
    };
    /** @purity non-pure */
    const prepare = () => ({
      next: { body: null, opened: null, code: typeof opened === "string" ? null : (this.codeEdit as CodeEditController).prepareDocument(opened, place) },
      show,
    });
    let metadata: CodeViewMeta | null;
    try {
      metadata = await this._changeDocument({
        name,
        prepare,
        leave: [() => this.blockEdit.dispatch("viewSwitchedToCode"), () => this.codeEdit?.letEditorGo()],
        tell,
      });
    } catch (error) {
      // Why: The file could not be read after all (release test N4), so nothing is shown.
      this._noteDocumentFailure(name, error, tell);
      this.turn.run(() => this._resetToUnrendered());
      return;
    }
    // Spec: INV-81 (3).
    // Why: Another document was opened while it read or waited for highlight.js, so that one is shown, or the document before was kept.
    if (!metadata) return;
    const shown = metadata;
    const steps = [
      () => this.setViewMode("code", shown),
      () => this.showKeyHint("code"),
      () => this._announceHiddenChars(text), // Summary: When the view shows, the toast shall come (INV-101 (3)).
    ];
    this.turn.run(() => this._runSteps(name, steps));
  }

  /**
   * Spec: INV-81 (4), CON-01.
   * Summary: The method shall handle the last drop or paste made before the core ran as if it came now, with the same rules (earlyInput.ts, boot.ts), and the file handle was asked for inside the drop.
   * @purity non-pure
   */
  async receiveEarlyInput(early: {
    kind: "drop";
    file: File;
    handlePromise: Promise<FileSystemHandle | null> | null;
    launchPath?: string | null;
  } | { kind: "paste"; text: string }): Promise<void> {
    if (early.kind === "drop") {
      await this._handleDroppedFile(early.file, early.handlePromise, early.launchPath ?? null);
      return;
    }
    await this._askView("textPasted", { text: early.text });
  }

  /**
   * Spec: INV-81 (3).
   * Summary: The method shall write the file info (name, size, lines, date: no language) again when highlight.js came and the plain code view was colored.
   * @purity non-pure
   */
  onCodeViewRecolored(metadata: CodeViewMeta) {
    this.chrome.showCodeFileInfo(metadata);
    this.documentFind?.refresh(); // Spec: INV-80 (4).
  }

  /**
   * @purity non-pure
   */
  setupAutoRenderOnPaste() {
    /** @purity non-pure */
    document.addEventListener("paste", this.turn.entry((e) => {
      if (!isOtherField(e.target, this.elements.editor)) this._offer("textPasted", { event: e });
    }));
  }

  // Section: where an input goes (5.11, 3.3)

  /**
   * Spec: 5.11, 3.3.
   * Summary: The method shall offer an input to the parts of its row in INPUT_ROUTES, in their order.
   * @purity non-pure
   */
  _offer(event: RoutedInput, input: BlockEditTarget | ViewInput | null = null, press: Press = {}) {
    const parts: ReadonlyArray<InputPart> = INPUT_ROUTES[event];
    this.turn.offer(parts.map((part) => (offered: Press) => this._takers[part](event, input, offered)), press);
  }

  /**
   * Spec: 5.11, 11-i.
   * Summary: The method shall offer an input to the view and settle when what it started has ended, or at once when it means nothing there.
   * @purity non-pure
   */
  _askView(event: ViewInputName, input: ViewInput = {}): Promise<void> {
    /** @purity non-pure */
    return new Promise((resolve) => this._offer(event, { ...input, answer: resolve }, { left: resolve }));
  }

  /** @purity non-pure */
  _inputTakers(): Readonly<Record<InputPart, Taker>> {
    const meanings = this._viewInputMeanings();
    return {
      /** @purity non-pure */
      view: (event, input, press) => {
        const given = (input ?? {}) as ViewInput;
        /** @purity non-pure */
        const run = (action: ViewInputAction) => {
          const started = meanings[action](given);
          given.answer?.(started);
        };
        return this.orchestrator.takeInput(event as ViewInputName, press, run);
      },
      codeEdit: (event, _input, press) => this.codeEdit?.take(event as CodeEditInputEvent, press) ?? false,
      blockEdit: (event, input, press) => this.blockEdit.take(event as BlockEditInputEvent, input as BlockEditTarget | null, press),
      renderWait: (_event, _input, press) => this.blockEdit.takeOneKey(press),
      commandWindow: (_event, _input, press) => closeWindow(this.codeCommands, press),
      findWindow: (_event, _input, press) => closeWindow(this.documentFind, press),
      spellWindow: (_event, _input, press) => closeWindow(this.spellPanel, press), // Spec: INV-113 (10).
      indexWindow: (_event, _input, press) => closeWindow(this.documentIndex, press),
    };
  }

  /**
   * Spec: 11-i, 5.11.
   * Summary: The functions shall do what each input means on the start screen, in the Markdown view and in the code view, and return the promise of what it started, if any.
   * @purity non-pure
   */
  _viewInputMeanings(): Readonly<Record<ViewInputAction, (input: ViewInput) => Promise<void> | void>> {
    /** @purity non-pure */
    const isTopEditorBlank = () => this.elements.editor.value.trim() === "";
    return {
      startScroll: ({ direction }) => this.scrollEngine.startScroll(direction ?? 1),
      startDocumentFromTopEditor: ({ theme }) => this._startPastedDocument(this.elements.editor.value, theme as "light" | "dark"),
      /** @purity non-pure */
      renderTopEditor: ({ theme }) => {
        if (this.topEditor.confirmIntoDocument()) return this.topEditor.renderIntoDocument(theme as "light" | "dark");
      },
      changeCodeTheme: ({ theme }) => this.orchestrator.requestTheme(theme as "light" | "dark"), // Why: The code view's hljs uses CSS classes, so toggling body.dark is enough.
      /** @purity non-pure */
      startEditing: () => {
        if (!isTopEditorBlank()) return this._renderThenEdit();
        this._startEmptyDocument();
      },
      /** @purity non-pure */
      toggleEditMode: () => {
        this.blockEdit.dispatch("editModeToggled");
        this._refreshDirtyMark();
      },
      /** @purity non-pure */
      toggleCodeEditMode: ({ event }) => {
        event?.preventDefault(); // Why: The code editor takes the focus at once, so otherwise the e is typed into it.
        this.codeEdit?.toggleEdit();
      },
      saveMarkdown: ({ isSaveAs }) => this.saving.startSave(isSaveAs ? "saveAsRequested" : "saveRequested"),
      saveCode: ({ isSaveAs }) => (isSaveAs ? this.codeEdit?.saveAs() : this.codeEdit?.save()),
      /** @purity non-pure */
      startPastedDocument: ({ event, text }) => {
        const pasted = text ?? ((event as ClipboardEvent).clipboardData as DataTransfer).getData("text/plain");
        if (!canPasteStartDocument(this.elements.editor.value, pasted)) return;
        event?.preventDefault();
        return this._startPastedDocument(pasted, systemTheme(), true);
      },
      /** @purity non-pure */
      focusTopEditor: () => {
        if (isTopEditorBlank()) this.elements.editor.focus();
      },
      /** @purity non-pure */
      startEmptyDocument: () => {
        if (isTopEditorBlank()) this._startEmptyDocument();
      },
      openDoubleClicked: ({ event }) => this._openDoubleClicked(event as MouseEvent),
    };
  }

  /**
   * Spec: INV-31.
   * Summary: The method shall render the text of #editor as a new document, and then enter its edit mode.
   * @purity non-pure
   */
  async _renderThenEdit(): Promise<void> {
    await this.renderWithTheme(systemTheme());
    this.turn.run(() => this.blockEdit.dispatch("editModeRequested"));
  }

  // Section: In-place editing (SC-22 to SC-24)

  /**
   * Spec: 5.11, INV-31, SC-27, INV-85.
   * @purity non-pure
   * @param key - the key e, or none for the button
   */
  toggleEditPalette(key?: KeyboardEvent): Promise<void> {
    return this._askView("editRequested", { event: key });
  }

  /**
   * Spec: INV-47.
   * Why: A commit, insert or undo changed the model inside the current event handler, so #editor follows at once.
   * @purity non-pure
   */
  onModelChanged(change: { model: MarkdownBlockModel }) {
    /** @purity non-pure */
    this.turn.run(() => {
      const errors = attemptEach([
        () => this._letTopEditorFollow(),
        () => this._refreshDirtyMark(),
        () => this.documentFind?.refresh(),
        () => this.spellPanel?.refresh(),
      ]);
      throwFirst(errors, "what follows a change of the document");
    });
  }

  /**
   * Spec: INV-47, 11-l.
   * Why: A #editor that could not be written keeps an old text, which must not come into the document, so it is written before the user can use it.
   * @purity non-pure
   */
  _letTopEditorFollow() {
    try {
      this.topEditor.followModel(this.orchestrator.getBody());
    } catch (error) {
      this.topEditor.stayBehind();
      throw error;
    }
  }

  /**
   * Spec: INV-41.
   * Why: The body could not be split into blocks, so it is edited as one block.
   * @purity non-pure
   */
  onBlockSplitFailed() {
    this._toast(CONFIG.messages.edit.blockSplitFailed);
  }

  /**
   * Spec: INV-121 (2).
   * @purity non-pure
   */
  onDrawFailed() {
    this._toast(CONFIG.messages.edit.drawFailed);
  }

  /**
   * Spec: 5.15.5, INV-51.
   * Summary: Bold / Italic shall follow the editor's selection, once per frame.
   * Why: The listener uses capture, so it also sees the event when it is fired at the textarea.
   * @purity non-pure
   */
  setupSelectionStates() {
    /** @purity non-pure */
    document.addEventListener(
      "selectionchange",
      this.turn.entry(() => {
        if (this.palette.isShown()) this.unsavedMark.askButtonsNextFrame();
      }),
      true,
    );
  }

  /**
   * Spec: INV-31, INV-57, INV-29, 11-c.
   * Summary: On a mouse double click, the method shall start an empty document from the empty initial preview, and in the Markdown view outside edit mode enter edit mode and open what was double-clicked (previewDoubleClicked).
   * Why: Owner rulings AQ3, AQ13: a touch or pen double tap does neither (the pen is as touch), the browser's default stays (zooming is by pinch, IPD1), and touch or a pen enters edit mode with [Edit], then a tap opens a block.
   * Why: The browser's dblclick carries no pointer type, so the last press on the preview decides.
   * @purity non-pure
   */
  setupDoubleClickGestures() {
    const preview = this.elements.preview;
    /** @purity non-pure */
    preview.addEventListener(
      "pointerdown",
      this.turn.entry((e) => {
        this._lastPressPointerType = e.pointerType;
      }),
      true,
    );
    /** @purity non-pure */
    preview.addEventListener("dblclick", this.turn.entry((e) => {
      if (!this._isMouseDoubleClick()) return;
      this._offer("pageDoubleClicked", { event: e });
    }));
  }

  /**
   * Summary: The method shall return true when the last press on the preview was the mouse's or there was none (a dblclick without Pointer Events counts as the mouse's), and false for touch, a pen (owner ruling AQ13) and an empty pointer type.
   * @purity semi-pure-mutable
   */
  _isMouseDoubleClick(): boolean {
    const type = this._lastPressPointerType;
    return type === null || type === "mouse";
  }

  /**
   * Spec: INV-57, 11-c.
   * Why: Only browsingPreview has a cell for previewDoubleClicked in the Markdown view.
   * @purity non-pure
   * @param e - the dblclick
   */
  _openDoubleClicked(e: MouseEvent) {
    const target = this.blockEdit.doubleClickTarget(e);
    if (!target) return;
    this.blockEdit.dispatch("previewDoubleClicked", target);
    this._refreshDirtyMark();
  }

  /**
   * Spec: INV-22.
   * @purity non-pure
   */
  setupUnloadGuard() {
    /** @purity non-pure */
    window.addEventListener("beforeunload", this.turn.entry((e) => {
      if (!this._isDocumentDirty()) return;
      e.preventDefault();
      e.returnValue = "";
    }));
  }

  /**
   * Spec: INV-31.
   * @purity non-pure
   */
  _startEmptyDocument() {
    if (this._rejectWhileSaving()) return;
    const name = "the start of an empty document";
    /** @purity non-pure */
    const show = async () =>
      this._runSteps(name, [
        () => this._writeTopEditor(""),
        () => this.setViewMode("markdown"),
        () => this.showKeyHint("markdown"),
        () => this.blockEdit.dispatch("emptyDocumentStarted"),
        () => this._refreshDirtyMark(),
      ]);
    void this._changeDocument({ name, prepare: () => ({ next: this._newMarkdown(this.documents.documentOfPaste("")), show }), leave: [], tell: () => this._toast(CONFIG.failureMessages.startEdit) });
  }

  /**
   * Spec: 5.14.1.
   * Summary: The method shall normalize line endings before it splits the wrapper.
   * @param opened - a paste opened it (INV-101: the hidden
   *   characters are told; not for [Light] / [Dark] of #editor)
   * @purity non-pure
   */
  async _startPastedDocument(rawText: string, theme: 'light' | 'dark', opened = false) {
    const body = this.unwrapMarkdown(normalizeLineEndings(rawText));
    if (!body.trim() || this._rejectWhileSaving()) return;
    /** @purity non-pure */
    const show = () => (opened ? this._showOpenedBody(body, theme) : this._showBody(body, theme));
    const { paste, showDocument } = CONFIG.failureMessages;
    /** @purity non-pure */
    const tell = () => this._toast(opened ? paste : showDocument);
    await this._changeDocument({ name: "the start of a document", prepare: () => ({ next: this._newMarkdown(this.documents.documentOfPaste(body)), show }), leave: [], tell });
  }

  /**
   * Spec: INV-101 (3), INV-110 (1).
   * Summary: The method shall tell the hidden characters of a document just opened (a dropped .md, a paste that starts a document) when its full render is done and it is still the document shown, and Reload comes here too while [Light] / [Dark] does not.
   * @param options - isReload: [Reload] read the text again
   * @purity non-pure
   */
  async _showOpenedBody(body: string, theme: 'light' | 'dark', { isReload = false }: { isReload?: boolean } = {}) {
    const { session } = this.documents;
    await this._showBody(body, theme, { isReload });
    if (this.documents.session === session) this._announceHiddenChars(body);
  }

  /**
   * Spec: INV-101 (3).
   * @param text - the body, or the code file's text
   * @purity non-pure
   */
  _announceHiddenChars(text: string) {
    const count = countHiddenRuns(text);
    if (count > 0) this._toast(CONFIG.messages.hiddenChars.found(count));
  }

  /**
   * Spec: INV-21, INV-47, INV-110 (1).
   * Summary: The method shall run everything up to the render synchronously, and each step also after one that threw.
   * Why: The body and the session are the new ones by then, so the page must follow them.
   * @param body - of the document just taken
   * @param options - isReload: [Reload] read the text again
   * @purity non-pure
   */
  async _showBody(body: string, theme: 'light' | 'dark', { isReload = false }: { isReload?: boolean } = {}) {
    let rendering: Promise<void> = Promise.resolve();
    /** @purity non-pure */
    const draw = () => {
      rendering = this.orchestrator.loadMarkdown(body, theme, { isReload });
    };
    this._runSteps("the showing of a new document", [
      () => this._writeTopEditor(body),
      draw,
      () => this._refreshDirtyMark(),
      () => this.setViewMode("markdown"),
      () => this.showKeyHint("markdown"),
    ]);
    await rendering;
  }

  /**
   * Spec: 3.3, INV-46, 11-f.
   * Summary: The method shall queue the palette's change, and after it put what the reader is looking at back where it was and let the replaces work or not (_setReplaceEnabled).
   * Why: Every way into and out of the edit mode of the Markdown view comes here: [Edit], a double click, an empty document, Esc, Clear and the code view.
   * Why: What follows the palette's change is parted from it, so an error there does not keep the edit mode from following the palette.
   * @param failed - runs when the palette could not change
   * @purity non-pure
   */
  _movePalette(isShown: boolean, failed: () => void) {
    const restore = this.orchestrator.holdReadingPosition();
    /** @purity non-pure */
    const follow = () => {
      restore();
      this._setReplaceEnabled(isShown);
    };
    this.turn.add(() => (isShown ? this.palette.show(failed) : this.palette.hide(failed)), follow);
  }

  /**
   * Summary: The method shall let Find's Replace and the spelling suggestions work only while the palette is shown (the edit mode).
   * Spec: INV-80 (5), INV-113 (7).
   * @purity non-pure
   */
  _setReplaceEnabled(isEnabled: boolean) {
    this.documentFind?.setReplaceEnabled(isEnabled);
    this.spellPanel?.setReplaceEnabled(isEnabled);
  }

  // Why: The opening of documents calls these two here until it moves to a class of its own (RVF-36).

  /** @purity semi-pure-mutable */
  _isDocumentDirty(): boolean {
    return this.unsavedMark.isDirty();
  }

  /** @purity non-pure */
  _refreshDirtyMark(options?: Parameters<UnsavedMark["askMark"]>[0]) {
    this.unsavedMark.askMark(options);
  }

  /**
   * Spec: INV-21.
   * @purity non-pure
   * @returns true to go on
   */
  _confirmDiscardIfDirty(): boolean {
    return !this._isDocumentDirty() || window.confirm(CONFIG.messages.edit.unsavedConfirm);
  }

  /**
   * Spec: INV-54.
   * @purity non-pure
   * @returns true when refused
   */
  _rejectWhileSaving(): boolean {
    if (!this.documents.rejectReplace()) return false;
    this._toast(CONFIG.messages.edit.savingInProgress);
    return true;
  }

  /**
   * Spec: INV-21, INV-54.
   * Summary: The method shall refuse a reload of the code view while a save runs, and after one that finished since the reload started.
   * @purity non-pure
   * @returns true when refused
   */
  _rejectAfterSave(reader: CodeReloadReader | null): boolean {
    if (this._rejectWhileSaving()) return true;
    if (!reader || reader.canReplace()) return false;
    this._toast(CONFIG.messages.edit.reloadCanceled);
    return true;
  }

  /**
   * Spec: INV-134 (4).
   * Why: The commit of a save fails with the save, which tells it by itself, and one key can try a commit twice, so one message comes and not two.
   * @purity non-pure
   */
  _tellCommitFailure() {
    const now = performance.now();
    if (this.documents.currentSaveOperationState === "preparing" || now < this._commitFailureShownUntil) return;
    this._commitFailureShownUntil = now + CONFIG.codeView.toastDurationMs;
    this._toast(CONFIG.failureMessages.applyEdit);
  }

  /** @purity non-pure */
  _toast(message: string) {
    showToast(message, CONFIG.codeView.toastDurationMs);
  }

  /**
   * Spec: INV-80, INV-56, 11-c.
   * Summary: Before a replace, the host shall commit the open block editor or cell (11-c commitRequested) and take in #editor's unrendered changes, as for a save (INV-56 asks first).
   * @purity non-pure
   */
  _findHost() {
    return {
      turn: this.turn,
      /** @purity non-pure */
      beforeReplace: this.turn.entry((then: () => void, failed?: WorkFailed) => {
        if (!this.topEditor.confirmTypedText()) return false;
        this.blockEdit.dispatch("commitRequested", null, () => this._takeTypedTextThen(then), failed);
        return true;
      }),
      toast: (message: string) => this._toast(message),
    };
  }

  /**
   * Spec: INV-33, INV-80 (5).
   * Summary: The method shall take the typed text of #editor into the document, and go on with what reads the body.
   * @purity non-pure
   */
  _takeTypedTextThen(then: () => void) {
    this.topEditor.takeTypedText(this.state.currentThemeState);
    then();
  }

  /**
   * Summary: Before a replace, the host of SpellPanel (INV-113) shall commit as Find's does (INV-80 (5)).
   * @purity non-pure
   */
  _spellHost() {
    return {
      turn: this.turn,
      beforeReplace: (then: () => void) => this._findHost().beforeReplace(then),
      spelling: this._spelling as SpellingService,
      onIgnoredChanged: this.turn.entry(() => this.blockEdit.refreshSpelling?.()),
    };
  }

  /**
   * @purity non-pure
   */
  _topEditorHost() {
    return {
      turn: this.turn,
      dispatchBlockEdit: (event: BlockEditEventOfTopEditor) => this.blockEdit.dispatch(event), // Spec: 11-c, 11-l.
      offerBlockEdit: (event: "editorFocused" | "inputBesideEditCame", press: Press) => this.turn.offer([(offered) => this.blockEdit.take(event, null, offered)], press),
      isEditOpen: () => this.blockEdit.isEditing(),
      refreshDirtyMark: () => this._refreshDirtyMark(),
      /** @purity non-pure */
      showMarkdownView: () => {
        this.setViewMode("markdown");
        this.showKeyHint("markdown");
      },
      toast: (message: string) => this._toast(message),
    };
  }

  /**
   * @purity non-pure
   */
  _blockEditHost() {
    return {
      turn: this.turn,
      /** @purity non-pure */
      showPalette: (failed: () => void) => this._movePalette(true, failed),
      /** @purity non-pure */
      hidePalette: (failed: () => void) => {
        this.blockClipboard.endWait(); // Summary: On Esc, Clear and the code view, this shall end the wait (11-c hidePalette).
        this._movePalette(false, failed);
      },
      // Spec: INV-108 (4).
      // Summary: A press on the toast with [Download] shall not count as outside either.
      isPaletteNode: (node: EventTarget | null) => this.palette.isPaletteNode(node as Node | null) || isInActionToast(node as Node | null),
      spelling: this._spelling, // Spec: INV-114.
      renderFromEditor: () => this.topEditor.renderFirst(),
      // Spec: INV-51.
      // Summary: While typing, the host shall update the button states once per frame.
      onEditorInput: () => this._refreshDirtyMark({ deferButtonStates: true }),
      onEditStateChanged: () => this._refreshDirtyMark(),
      onCommitFailed: () => this._tellCommitFailure(),
      showToast: (message: string) => this._toast(message),
      openFind: () => this.documentFind?.open(), // Spec: INV-80.
      /** @purity non-pure */
      runFormat: (command: "bold" | "italic") => {
        if (this.blockEdit.canFormatSelection()) this.paletteCommands.runCommand(command); // Spec: INV-60.
      },
      isApple: this._isApple, // Summary: isApple shall give the cell's Redo keys (TableCellEditor) and the bar's tooltips (INV-14).
      writeClipboardNow: (text: string, copyEvent?: ClipboardEvent | null) => this.blockClipboard.writeNow(text, copyEvent), // Summary: The host shall write a block range's source with it (INV-74).
      writeClipboardAsync: (text: string) => this.blockClipboard.writeAsync(text),
    };
  }

  /**
   * @purity non-pure
   */
  _paletteHost() {
    return {
      turn: this.turn,
      runCommand: (command: string, arg?: string) => this.paletteCommands.runCommand(command, arg),
      // Spec: INV-51.
      // Summary: While their popover is open, and only then, the host shall work out the link buttons' states.
      /** @purity non-pure */
      onPopoverOpened: (key: string) => {
        if (key === "format") this.unsavedMark.askButtons();
      },
    };
  }

  // Section: Save (11-e, 5.14.7)

  /**
   * Spec: INV-33, INV-90.
   * Summary: The method shall overwrite the file (Save as without a target) and in the code view save the code document, with the steps up to the use case call run synchronously in the press handler.
   * @returns settles when the outcome is shown
   * @purity non-pure
   */
  requestSave(): Promise<void> {
    return this._askView("fileSaveRequested", { isSaveAs: false });
  }

  /** @purity non-pure */
  requestSaveAs(): Promise<void> {
    return this._askView("fileSaveRequested", { isSaveAs: true });
  }

  /**
   * @purity non-pure
   */
  _codeEditHost() {
    return {
      turn: this.turn,
      openFind: () => this.documentFind?.open(), // Spec: INV-80.
      toast: (message: string) => this._toast(message),
      offerDownload: (offer: { fileName: string; start: () => void }) => this.saving.offerDownload(offer), // Spec: INV-108.
      confirmOverwrite: (facts: Parameters<DocumentSaving["confirmOverwrite"]>[0]) => this.saving.confirmOverwrite(facts), // Spec: INV-111
      /** @purity non-pure */
      codeFileSaved: this.turn.entry((file: File, fileHandle: FileSystemFileHandle, { languageChanged, isViewStale }: { languageChanged: boolean; isViewStale: boolean }) => {
        let metadata = this.orchestrator.retargetCodeView(file, fileHandle);
        // Summary: The host shall color the view in the new name's language (the editor follows it itself).
        if (metadata && isViewStale) {
          metadata = this.orchestrator.showCodeText((this.codeEdit as CodeEditController).shownText()) ?? metadata;
        }
        if (metadata) this.chrome.showCodeFileInfo(metadata);
        this.chrome.updateCodeTools("code");
        this._refreshDirtyMark();
        if (languageChanged) this.documentFind?.refresh(); // Why: the new language wrote the view or the editor's layer again, without the current match's mark (INV-80 (3)).
      }),
      // Summary: The host shall open a file saved as .md in the Markdown view, as a drop (NE-19).
      reopenAsMarkdown: (file: File, fileHandle: FileSystemFileHandle | null, lastModified: number | null) =>
        this._handleDroppedFile(file, Promise.resolve(fileHandle), null, lastModified),
      codeEditModeChanged: this.turn.entry((isEditing: boolean) => this._codeEditModeChanged(isEditing)),
      /** @purity non-pure */
      showCodeText: this.turn.entry((text: string, isEdited: boolean) => {
        const metadata = this.orchestrator.showCodeText(text);
        if (metadata && isEdited) this.chrome.showCodeFileInfo(metadata);
        this._codeTextSettled();
      }),
      // Spec: INV-51.
      // Summary: While typing, the host shall update the button states once per frame and compare nothing on a key (G10).
      codeTextChanged: this.turn.entry(() => this._refreshDirtyMark({ deferButtonStates: true, isCodeTyping: true })),
      codeTextSettled: this.turn.entry(() => this._codeTextSettled()),
    };
  }

  /**
   * Spec: INV-85, INV-80, INV-91.
   * @purity non-pure
   */
  _codeEditModeChanged(isEditing: boolean) {
    /** @purity non-pure */
    const follow = () => {
      if (!isEditing) this.palette.setMode("markdown");
      document.body.classList.toggle("code-edit", isEditing);
      this.documentFind?.setCodeEditor(isEditing ? (this.codeEdit as CodeEditController).editor : null);
      this.documentFind?.setReplaceEnabled(isEditing);
      this.documentIndex?.refresh();
      this._refreshDirtyMark();
    };
    if (isEditing) this.palette.setMode("code");
    // Why: The code editor is gone also when the palette could not hide, so all but the palette follows; the next [Edit] starts the editor under it.
    this.turn.add(() => (isEditing ? this.palette.show(() => this.codeEdit?.leaveWithoutPalette()) : this.palette.hide()), follow, isEditing ? undefined : () => void follow());
  }

  /**
   * Summary: The method shall make Find, the Index, the unsaved mark and the buttons follow the code text shown when it changed for good (a fold, the view drawn again, a typing pause).
   * @purity non-pure
   */
  _codeTextSettled() {
    this.documentFind?.refresh();
    this.documentIndex?.refresh();
    this._refreshDirtyMark(); // Summary: The host shall make the unsaved mark and the Undo button exact now (L17).
  }

  /** @purity non-pure */
  setupModals() {
    const helpCloseBtn = this.elements.helpModal.querySelector(".close-btn") as HTMLElement;
    const promptCloseBtn = this.elements.promptModal.querySelector(".prompt-close") as HTMLElement;
    ModalController.setupModal(this.elements.helpModal, [helpCloseBtn]);
    const guide = this.elements.guideModal;
    ModalController.setupModal(guide, [guide.querySelector(".close-btn") as HTMLElement]);
    ModalController.setupModal(this.elements.promptModal, [
      promptCloseBtn,
    ]);
  }
}
