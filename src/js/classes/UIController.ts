import { attemptEach, throwFirst } from "../attemptEach.ts";
import { CONFIG } from "../config.ts";
import { systemTheme, showToast, isInActionToast } from "../utils.ts";
import ModalController from "./ModalController.ts";
import TopEditor from "./TopEditor.ts";
import PaletteButtonRefresh from "./PaletteButtonRefresh.ts";
import UnsavedMark from "./UnsavedMark.ts";
import ViewModeChrome from "./ViewModeChrome.ts";
import HelpPress from "./HelpPress.ts";
import PromptCopy from "./PromptCopy.ts";
import KeyboardShortcuts from "./KeyboardShortcuts.ts";
import PaletteCommands from "./PaletteCommands.ts";
import BlockClipboard from "./BlockClipboard.ts";
import BrowserImagePaste from "./BrowserImagePaste.ts";
import { FILE_SYSTEM_HANDLE_SUPPORTED, requestDroppedHandle, isOtherField, isTextDragOverField } from "../earlyInput.ts";
import { findAnchor, openDetailsAround } from "../documentAnchors.ts";
import { INPUT_ROUTES } from "../inputRoutes.ts";
import DocumentOpening from "./DocumentOpening.ts";
import DocumentSaving from "./DocumentSaving.ts";
import type EventTurn from "./EventTurn.ts";
import { handlePress, type Press, type WorkFailed } from "./EventTurn.ts";
import { listenToDrawingSide } from "../drawingSide.ts";
import type { DrawingSide } from "../drawingSide.ts";
import type { ViewInputAction, ViewInputName } from "../viewKindTransitions.ts";
import type ApplicationState from "./ApplicationState.ts";
import type CheckUnsavedText from "./CheckUnsavedText.ts";
import type { TextPlaces } from "./CheckUnsavedText.ts";
import type SmoothScrollEngine from "./SmoothScrollEngine.ts";
import type { FileDialog } from "../readFileText.ts";
import type { CodeViewMeta, MarkdownLexers } from "../renderingPorts.ts";
import type { DownloadOffer } from "../savingPorts.ts";
import type CodeEditor from "./CodeEditor.ts";
import type CurrentCodeDocument from "./CurrentCodeDocument.ts";
import type EditCodeText from "./EditCodeText.ts";
import type FoldOrUnfoldJson from "./FoldOrUnfoldJson.ts";
import type ReadCodeFile from "./ReadCodeFile.ts";
import type SaveCodeDocument from "./SaveCodeDocument.ts";
import type ShowCodeText from "./ShowCodeText.ts";
import type SwitchCodeEditMode from "./SwitchCodeEditMode.ts";
import type TellColoringDisabled from "./TellColoringDisabled.ts";
import type { CodeEditInputKind } from "../codeEditTransitions.ts";
import type EditPalette from "./EditPalette.ts";
import type { BlockEditEventOfTopEditor } from "./TopEditor.ts";
import type BlockEditController from "./BlockEditController.ts";
import type { BlockEditInputKind } from "../blockEditTransitions.ts";
import type { InputPart, RoutedInput } from "../inputRoutes.ts";
import type DocumentFind from "./DocumentFind.ts";
import type SpellPanel from "./SpellPanel.ts";
import type CodeCommandPalette from "./CodeCommandPalette.ts";
import type DocumentIndex from "./DocumentIndex.ts";
import type HoldMarkdownDocument from "./HoldMarkdownDocument.ts";
import type SaveMarkdownDocument from "./SaveMarkdownDocument.ts";
import type SwitchDocument from "./SwitchDocument.ts";
import type { DocumentTexts } from "./SwitchDocument.ts";
import type SaveConflictDialog from "./SaveConflictDialog.ts";
import type { SpellDictionary } from "../spellCheck.ts";
import type { BlockEditTarget } from "../blockEditPorts.ts";
import { linkedFileName } from "../linkAddresses.ts";
import { documentLinkOf } from "../domDocumentLinks.ts";
import { canPasteStartDocument } from "../pasteChecks.ts";
import type { FileReference } from "../fileReference.ts";
import type { LaunchedFile, LauncherAddress } from "../launcherLink.ts";
import type { EarlyInput } from "./LibraryLoader.ts";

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

/** Summary: main.ts shall share this spelling service between the window and the block editor. */
interface SpellingService {
  ignored: ReadonlySet<string>;
  ignore: (key: string) => void;
  lex: (text: string) => ReturnType<MarkdownLexers["lexFull"]>;
  peek: () => SpellDictionary | null;
  load: () => Promise<SpellDictionary>;
}

/**
 * Spec: SC-27.
 * Summary: The type shall hold the parts of the code document, which codeEditWiring.ts makes; openCodeEditor returns the editor while its text is of the current document, or null, for the parts of the screen that work with the editor itself.
 */
export type CodeEditSide = {
  currentCodeDocument: CurrentCodeDocument;
  editCodeText: EditCodeText;
  switchCodeEditMode: SwitchCodeEditMode;
  showCodeText: ShowCodeText;
  foldOrUnfoldJson: FoldOrUnfoldJson;
  readCodeFile: ReadCodeFile;
  saveCodeDocument: SaveCodeDocument;
  tellColoringDisabled: TellColoringDisabled;
  openCodeEditor: () => CodeEditor | null;
};

/** Summary: main.ts shall compose these in-place editing parts for UIController. */
interface UIServices {
  turn: EventTurn;
  documents: HoldMarkdownDocument;
  saveMarkdownDocument: SaveMarkdownDocument;
  saveConflict: SaveConflictDialog;
  documentIndex?: DocumentIndex;
  isApple?: boolean;
  grsmdUrl?: string | null;
  createLauncherFile?: (link: LauncherAddress, name: string) => LaunchedFile;
  openLink?: (href: string) => Promise<void>;
  clipboard?: Clipboard | null;
  spelling?: SpellingService;
  fileDialog: FileDialog;
  printPdf?: (size: string) => void;
  createPalette: (host: ReturnType<UIController["_paletteHost"]>) => EditPalette;
  createBlockEdit: (host: ReturnType<UIController["_blockEditHost"]>) => BlockEditController;
  createFind?: (host: ReturnType<UIController["_findHost"]>) => DocumentFind;
  createSpell?: (host: ReturnType<UIController["_spellHost"]>) => SpellPanel;
  createCodeEdit: (host: ReturnType<UIController["_codeEditHost"]>) => CodeEditSide;
  createUnsavedCheck: (places: TextPlaces) => CheckUnsavedText;
  createSwitchDocument: (texts: DocumentTexts) => SwitchDocument;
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
  declare _createLauncherFile: NonNullable<UIServices["createLauncherFile"]> | null;
  declare _takers: Readonly<Record<InputPart, Taker>>;
  declare drawing: DrawingSide;
  declare state: ApplicationState;
  declare elements: UIElements;
  declare scrollEngine: SmoothScrollEngine;
  declare chrome: ViewModeChrome;
  declare blockClipboard: BlockClipboard;
  declare checkUnsavedText: CheckUnsavedText;
  declare paletteButtons: PaletteButtonRefresh;
  declare unsavedMark: UnsavedMark;
  declare paletteCommands: PaletteCommands;
  declare saving: DocumentSaving;
  declare opening: DocumentOpening;
  declare keyboard: KeyboardShortcuts;
  declare documents: HoldMarkdownDocument;
  declare documentIndex: DocumentIndex | null;
  declare _isApple: boolean;
  declare _grsmdUrl: string | null;
  declare _lastPressPointerType: string | null;
  declare _commitFailureShownUntil: number;
  declare _spelling: SpellingService | null;
  declare topEditor: TopEditor;
  declare helpPress: HelpPress;
  declare promptCopy: PromptCopy;
  declare palette: EditPalette;
  declare blockEdit: BlockEditController;
  declare documentFind: DocumentFind | null;
  declare spellPanel: SpellPanel | null;
  declare codeEdit: CodeEditSide;
  declare codeCommands: CodeCommandPalette | null;

  /**
   * @param services - in-place editing parts (composed in main.ts):
   *   turn (the page's one queue of events),
   *   documents (HoldMarkdownDocument), saveMarkdownDocument
   *   (SaveMarkdownDocument), createPalette(host) -> EditPalette,
   *   createBlockEdit(host) -> BlockEditController, isApple (Cmd is the
   *   primary shortcut modifier, INV-14), clipboard (what the Paste link
   *   button reads, INV-69; navigator.clipboard when not given),
   *   documentIndex (DocumentIndex; optional), createFind(host) ->
   *   DocumentFind (optional), createCodeEdit(host) ->
   *   CodeEditSide (the parts of the code document, SC-27),
   *   createUnsavedCheck(places) -> CheckUnsavedText (INV-21, INV-22),
   *   createSwitchDocument(texts) -> SwitchDocument (5.14.11),
   *   createCodeCommands(host) -> CodeCommandPalette (INV-92; optional)
   * @purity non-pure
   */
  constructor(
    drawing: DrawingSide,
    state: ApplicationState,
    elements: UIElements,
    scrollEngine: SmoothScrollEngine,
    services: UIServices,
  ) {
    this.turn = services.turn;
    this.drawing = drawing;
    this.state = state;
    this.elements = elements;
    this.scrollEngine = scrollEngine;

    // Spec: INV-55, 11-e.
    this.documents = services.documents;
    this._createLauncherFile = services.createLauncherFile ?? null;
    this.documentIndex = services.documentIndex ?? null;
    this._isApple = Boolean(services.isApple);
    this._grsmdUrl = services.grsmdUrl ?? null; // Summary: The field shall hold the URL of the GRSMD.html that the launcher copied, or null (INV-125).
    this._commitFailureShownUntil = 0; // Summary: The field shall hold until when the toast of a failed commit is on the screen, in the time of performance.now().
    this._lastPressPointerType = null; // Summary: The field shall hold the last press on the preview, so that a dblclick from it counts for the mouse only, not touch or a pen (AQ3, AQ13).
    this._spelling = services.spelling ?? null; // Spec: INV-113, INV-114.
    this.topEditor = new TopEditor(elements.editor, drawing, state, this._topEditorHost());
    this.helpPress = new HelpPress(elements.helpBtn, elements.helpModal, elements.promptModal, this.turn);
    this.promptCopy = new PromptCopy(elements.copyPromptBtn, elements.promptText, elements.promptModal);
    this.palette = services.createPalette(this._paletteHost());
    this.blockEdit = services.createBlockEdit(this._blockEditHost());
    this.blockClipboard = this._createBlockClipboard(services);
    this.documentFind = services.createFind ? services.createFind(this._findHost()) : null;
    this.spellPanel = services.createSpell ? services.createSpell(this._spellHost()) : null;
    this.codeEdit = services.createCodeEdit(this._codeEditHost());
    this.codeCommands = services.createCodeCommands
      ? services.createCodeCommands({ runCommand: (command) => this.codeEdit.foldOrUnfoldJson.fold(command as "fold" | "unfold") })
      : null;
    this.paletteCommands = this._createPaletteCommands(services);
    this.checkUnsavedText = services.createUnsavedCheck({ body: drawing.body, currentCodeDocument: this.codeEdit.currentCodeDocument, editCodeText: this.codeEdit.editCodeText, openEdit: this.blockEdit, topEditor: this.topEditor });
    this.paletteButtons = new PaletteButtonRefresh({ turn: this.turn, palette: this.palette, createStates: () => this.paletteCommands.buttonStates() });
    this.unsavedMark = this._createUnsavedMark();
    this.saving = this._createSaving(services);
    this.chrome = this._createChrome();
    this.opening = this._createOpening(services);
    this.keyboard = this._createKeyboard();
    listenToDrawingSide(this.drawing, {
      onModelChanged: () => this.onModelChanged(),
      onBlockSplitFailed: () => this.onBlockSplitFailed(),
      onDrawFailed: () => this.onDrawFailed(),
      onMarkdownDrawn: this.turn.entry(() => this.documentFind?.refresh()),
    });
    this._takers = this._inputTakers();
    this.turn.setEndListener(() => this.unsavedMark.showAsked());

    this.setupEventListeners(services.openLink);
    this.setupModals();
    this.promptCopy.fillPromptText();

    this.chrome.showAffordance();
    this.turn.run(() => this.chrome.setViewMode("unrendered"));
  }

  // Section: semi-pure-mutable: In-place editing (SC-22 to SC-24)

  /**
   * Summary: The method shall return true when the last press on the preview was the mouse's or there was none (a dblclick without Pointer Events counts as the mouse's), and false for touch, a pen (owner ruling AQ13) and an empty pointer type.
   * @purity semi-pure-mutable
   */
  _isMouseDoubleClick(): boolean {
    const type = this._lastPressPointerType;
    return type === null || type === "mouse";
  }

  // Section: non-pure

  /** @purity non-pure */
  setupEventListeners(openLink?: (href: string) => Promise<void>) {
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
    this.paletteButtons.listen();
    this.setupDoubleClickGestures();
    this.setupDocumentLinks(openLink);
    this.setupUnloadGuard();
    this.drawing.theme.requestTheme(systemTheme());
  }

  // Section: non-pure: Event setup

  /**
   * Spec: FS-16.
   * Why: In the initial state with an empty editor, touching or clicking #preview focuses the editor so the user can long-press to paste on iOS.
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
      this.opening.clearDocument();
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
   * Spec: INV-124, INV-126, INV-149.
   * Summary: The method shall follow a place in the document, offer a relative address to the linked document use case, and leave other links to the browser.
   * Why: The browser's own jump would change the address and the history, and a new tab would open an empty GRSMD.
   * Why: Enter and Ctrl+click come as click, and a middle click as auxclick.
   * Why: The browser follows no link inside an open table cell (contenteditable), so a press there only moves the caret.
   * @purity non-pure
   */
  setupDocumentLinks(openLink?: (href: string) => Promise<void>) {
    /** @purity non-pure */
    const onPress = this.turn.entry((e: MouseEvent) => {
      if (e.defaultPrevented) return;
      const link = documentLinkOf(this.elements.preview, e);
      if (!link) return;
      e.preventDefault();
      const { kind, href } = link;
      if (kind === "anchor") return this._goToAnchor(href);
      if (openLink) return openLink(href);
      alert(CONFIG.messages.link.notOpened(linkedFileName(href)));
    });
    this.elements.preview.addEventListener("click", onPress);
    this.elements.preview.addEventListener("auxclick", onPress);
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
   * Spec: 5.8, 5.11.
   * Summary: The method shall read the file again in the view that shows it, and do nothing in the initial state.
   * @returns settles when the reload has ended
   * @purity non-pure
   */
  reloadDocument(): Promise<void> {
    return this._askView("reloadRequested");
  }

  /**
   * Spec: CON-01, INV-18, INV-21 (17).
   * Why: getAsFileSystemHandle() must be called synchronously before the first await.
   * @purity non-pure
   */
  setupFileDrop() {
    /** @purity non-pure */
    document.addEventListener("dragover", this.turn.entry((e) => {
      if (isTextDragOverField(e)) return;
      e.preventDefault();
      (e.dataTransfer as DataTransfer).dropEffect = "copy";
    }));

    /** @purity non-pure */
    document.addEventListener("drop", this.turn.entry(async (e) => {
      if (isTextDragOverField(e)) return;
      e.preventDefault();

      // Spec: CON-01.
      // Why: It is called synchronously before any await, the same rule as before the core ran (earlyInput.ts).
      const handlePromise = requestDroppedHandle((e.dataTransfer as DataTransfer).items?.[0] ?? null, FILE_SYSTEM_HANDLE_SUPPORTED);

      const file = (e.dataTransfer as DataTransfer).files[0];
      if (!file) return;
      await this.opening.openDroppedFile(file, handlePromise);
    }));
  }

  /**
   * Spec: INV-81 (4), CON-01, INV-104, INV-150.
   * @purity non-pure
   */
  async receiveEarlyInput(early: EarlyInput): Promise<void> {
    if (early.kind === "drop") {
      const launchedFile = early.launchLink ? this._createLauncherFile?.(early.launchLink, early.file.name) : null;
      const handlePromise = launchedFile ? Promise.resolve(launchedFile) : early.handlePromise;
      await this.opening.openDroppedFile(early.file, handlePromise, early.launchPath ?? null, early.lastModified);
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
    // Why: The code view waits for highlight.js before it tells this, so no turn of the queue runs any more.
    /** @purity non-pure */
    this.turn.run(() => {
      this.chrome.showCodeFileInfo(metadata);
      this.documentFind?.refresh(); // Spec: INV-80 (4).
    });
  }

  /**
   * @purity non-pure
   */
  setupAutoRenderOnPaste() {
    /** @purity non-pure */
    document.addEventListener("paste", this.turn.entry((e) => {
      if (isOtherField(e.target, this.elements.editor)) return;
      const isContentEditable = e.target instanceof Element && e.target.closest("[contenteditable]") !== null;
      const isPictureOutsideBlock = !isContentEditable && BrowserImagePaste.readClipboardPicture(e) !== null;
      this._offer(isPictureOutsideBlock ? "picturePastedOutsideBlock" : "textPasted", { event: e });
    }));
  }

  /**
   * Spec: SC-15, INV-125.
   * Summary: The method shall open the GRSMD.html that the launcher copied, when the page knows it, else the address of the page itself.
   * Why: The launcher deletes its copy, so the page's own address leads to a missing file then.
   * Why: noopener lets the browser run the new tab in a process of its own, as Chromium does, so that a long task there does not stop this tab (INV-125 (4)).
   * @purity non-pure
   */
  _openNewTab() {
    window.open(this._grsmdUrl ?? window.location.href, "_blank", "noopener");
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
    this.opening.noteChosenTheme(theme);
    return this.renderWithTheme(theme);
  }

  // Section: non-pure: where an input goes (5.11, 3.3)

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
        return this.drawing.viewKind.takeInput(event as ViewInputName, press, run);
      },
      codeEdit: (event, _input, press) => this.codeEdit.switchCodeEditMode.take(event as CodeEditInputKind, press),
      blockEdit: (event, input, press) => this.blockEdit.take(event as BlockEditInputKind, input as BlockEditTarget | null, press),
      renderWait: (_event, _input, press) => this.blockEdit.takeOneKey(press),
      commandWindow: (_event, _input, press) => closeWindow(this.codeCommands, press),
      findWindow: (_event, _input, press) => closeWindow(this.documentFind, press),
      spellWindow: (_event, _input, press) => closeWindow(this.spellPanel, press), // Spec: INV-113 (10).
      indexWindow: (_event, _input, press) => closeWindow(this.documentIndex, press),
    };
  }

  /**
   * Spec: 11-i, 5.11.
   * Summary: The functions shall do what each input means in the initial state, in the Markdown view and in the code view, and return the promise of what it started, if any.
   * @purity non-pure
   */
  _viewInputMeanings(): Readonly<Record<ViewInputAction, (input: ViewInput) => Promise<void> | void>> {
    /** @purity non-pure */
    const isTopEditorBlank = () => this.elements.editor.value.trim() === "";
    return {
      startScroll: ({ direction }) => this.scrollEngine.startScroll(direction ?? 1),
      startDocumentFromTopEditor: ({ theme }) => this.opening.openPastedDocument(this.elements.editor.value, theme as "light" | "dark"),
      /** @purity non-pure */
      renderTopEditor: ({ theme }) => {
        if (this.topEditor.confirmIntoDocument()) return this.topEditor.renderIntoDocument(theme as "light" | "dark");
      },
      changeCodeTheme: ({ theme }) => this.drawing.theme.requestTheme(theme as "light" | "dark"), // Why: The code view's hljs uses CSS classes, so toggling body.dark is enough.
      /** @purity non-pure */
      startEditing: () => {
        if (!isTopEditorBlank()) return this._renderThenEdit();
        this.opening.openEmptyDocument();
      },
      /** @purity non-pure */
      toggleEditMode: () => {
        this.blockEdit.dispatch("editModeToggled");
        this.unsavedMark.askMark();
      },
      /** @purity non-pure */
      toggleCodeEditMode: ({ event }) => {
        event?.preventDefault(); // Why: The code editor takes the focus at once, so otherwise the e is typed into it.
        this.codeEdit.switchCodeEditMode.toggleEdit();
      },
      saveMarkdown: ({ isSaveAs }) => this.saving.startSave(isSaveAs ? "saveAsRequested" : "saveRequested"),
      reloadMarkdownFile: () => this.opening.reloadMarkdownFile(),
      reloadCodeFile: () => this.opening.reloadCodeFile(),
      saveCode: ({ isSaveAs }) => (isSaveAs ? this.codeEdit.saveCodeDocument.saveAs() : this.codeEdit.saveCodeDocument.save()),
      /** @purity non-pure */
      startPastedDocument: ({ event, text }) => {
        const pasted = text ?? ((event as ClipboardEvent).clipboardData as DataTransfer).getData("text/plain");
        if (!canPasteStartDocument(this.elements.editor.value, pasted)) {
          if (text !== undefined) this.topEditor.addPastedText(text); // Spec: INV-81 (4).
          return;
        }
        event?.preventDefault();
        return this.opening.openPastedDocument(pasted, systemTheme(), true);
      },
      /** @purity non-pure */
      sendPictureGuidanceRequest: ({ event }) => {
        if (event) this.blockEdit.dispatch("pictureGuidanceRequested", { kind: "pictureGuidance", preventPaste: () => event.preventDefault() });
      },
      /** @purity non-pure */
      focusTopEditor: () => {
        if (isTopEditorBlank()) this.elements.editor.focus();
      },
      /** @purity non-pure */
      startEmptyDocument: () => {
        if (isTopEditorBlank()) this.opening.openEmptyDocument();
      },
      openDoubleClicked: ({ event }) => this._openDoubleClicked(event as MouseEvent),
    };
  }

  /**
   * Spec: INV-31.
   * Summary: The method shall render the text of #editor as a new document, and then enter its edit mode, unless another document is there by then.
   * @purity non-pure
   */
  async _renderThenEdit(): Promise<void> {
    const rendering = this.opening.openPastedDocument(this.elements.editor.value, systemTheme());
    const documentId = this.drawing.body.getDocumentId(); // Why: The new document is there at once, and only its drawing takes time.
    await rendering;
    if (documentId === null || documentId !== this.drawing.body.getDocumentId()) return;
    this.turn.run(() => this.blockEdit.dispatch("editModeRequested"));
  }

  // Section: non-pure: In-place editing (SC-22 to SC-24)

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
  onModelChanged() {
    /** @purity non-pure */
    this.turn.run(() => {
      const errors = attemptEach([
        () => this._letTopEditorFollow(),
        () => this.unsavedMark.askMark(),
        () => this.documentFind?.refresh(),
        () => this.spellPanel?.refresh(),
      ]);
      throwFirst(errors, "what follows a change of the document");
    });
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
      if (e.defaultPrevented || !this._isMouseDoubleClick()) return; // Spec: INV-117.
      this._offer("pageDoubleClicked", { event: e });
    }));
  }

  /**
   * Spec: INV-22.
   * @purity non-pure
   */
  setupUnloadGuard() {
    /** @purity non-pure */
    window.addEventListener("beforeunload", this.turn.entry((e) => {
      if (!this.checkUnsavedText.hasTextToLose()) return;
      e.preventDefault();
      e.returnValue = "";
    }));
  }

  /**
   * Spec: INV-47, 11-l.
   * Why: A #editor that could not be written keeps an old text, which must not come into the document, so it is written before the user can use it.
   * @purity non-pure
   */
  _letTopEditorFollow() {
    try {
      this.topEditor.followModel(this.drawing.body.getBody());
    } catch (error) {
      this.topEditor.stayBehind();
      throw error;
    }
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
    this.unsavedMark.askMark();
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
    const restore = this.drawing.viewKind.holdReadingPosition();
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
      documentId: (code: boolean) => code ? this.codeEdit.currentCodeDocument.generation : this.drawing.body.getDocumentId(),
      selectionForOperation: () => this.codeEdit.currentCodeDocument.history.takeSelectionReceiver(),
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
      refreshDirtyMark: () => this.unsavedMark.askMark(),
      /** @purity non-pure */
      showMarkdownView: () => {
        this.chrome.setViewMode("markdown");
        this.chrome.showKeyHint("markdown");
      },
      toast: (message: string) => this._toast(message),
    };
  }

  /**
   * @purity non-pure
   */
  _blockEditHost() {
    /** Spec: INV-144. @purity semi-pure-mutable */
    const isDisabledPagerPress = (node: Node | null) => node instanceof Element &&
      this.documentIndex?.panel.contains(node) === true &&
      node.closest('#indexPrevBtn[aria-disabled="true"], #indexNextBtn[aria-disabled="true"]') !== null;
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
      isPointerPressKept: isDisabledPagerPress,
      hasOpenSubPalette: () => this.palette.hasOpenSubPalette(),
      spelling: this._spelling, // Spec: INV-114.
      readPictureSession: () => this.documents.session,
      renderFromEditor: () => this.topEditor.renderFirst(),
      // Spec: INV-51.
      // Summary: While typing, the host shall update the button states once per frame.
      onEditorInput: () => this.unsavedMark.askMark({ deferButtonStates: true }),
      onEditStateChanged: () => this.unsavedMark.askMark(),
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
      // Summary: While the Format Palette is open, the host shall work out the link buttons' states.
      /** @purity non-pure */
      onPopoverOpened: (key: string) => {
        if (key === "format") this.paletteButtons.ask();
      },
    };
  }

  // Section: non-pure: Save (11-e, 5.14.7)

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

  /**
   * @purity non-pure
   */
  _codeEditHost() {
    return {
      turn: this.turn,
      openFind: () => this.documentFind?.open(), // Spec: INV-80.
      toast: (message: string) => this._toast(message),
      offerDownload: (offer: DownloadOffer) => this.saving.offerDownload(offer), // Spec: INV-108.
      confirmLossyWrite: () => this.saving.confirmLossyWrite(), // Spec: INV-89 (11).
      confirmOverwrite: (facts: Parameters<DocumentSaving["confirmOverwrite"]>[0]) => this.saving.confirmOverwrite(facts), // Spec: INV-111
      /** @purity non-pure */
      codeFileSaved: this.turn.entry((file: File) => {
        this.drawing.codeView.takeSavedFile(file);
        this._followCodeFileInfo();
        this.unsavedMark.askMark();
      }),
      /** @purity non-pure */
      codeLanguageChanged: this.turn.entry((isViewShown: boolean) => {
        if (isViewShown) {
          this.drawing.codeView.showText(this.codeEdit.showCodeText.shownText());
          this._followCodeFileInfo();
        }
        this.chrome.updateCodeTools("code", true);
        this.documentFind?.refresh(); // Why: the new language wrote the view or the editor's layer again, without the current match's mark (INV-80 (3)).
      }),
      // Summary: The host shall open a file saved as .md in the Markdown view (NE-19).
      reopenAsMarkdown: (file: File, fileHandle: FileReference, lastModified: number | null) =>
        this.opening.reopenSavedFile(file, fileHandle, lastModified),
      codeEditModeChanged: this.turn.entry((isEditing: boolean) => this._codeEditModeChanged(isEditing)),
      /** @purity non-pure */
      showCodeText: this.turn.entry((text: string, isEdited: boolean) => {
        this.drawing.codeView.showText(text);
        if (isEdited) this._followCodeFileInfo();
        this._codeTextSettled();
      }),
      // Spec: INV-51.
      // Summary: While typing, the host shall update the button states once per frame and compare nothing on a key (G10).
      codeTextChanged: this.turn.entry(() => this.unsavedMark.askMark({ deferButtonStates: true, isCodeTyping: true })),
      codeTextSettled: this.turn.entry(() => this._codeTextSettled()),
      /** @purity non-pure */
      codeLayoutChanged: this.turn.entry(() => {
        this.documentFind?.refresh();
        this.documentIndex?.refreshAfterLayout();
        this.unsavedMark.askMark();
      }),
    };
  }

  /**
   * Spec: SC-27, INV-90.
   * Summary: The method shall write the file info (#fileInfo) as the code view has it now, and leave it when no code file is shown.
   * @purity non-pure
   */
  _followCodeFileInfo() {
    const metadata = this.drawing.codeView.currentMeta();
    if (metadata) this.chrome.showCodeFileInfo(metadata);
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
      this.documentFind?.setCodeEditor(isEditing ? this.codeEdit.openCodeEditor() : null);
      this.documentFind?.setReplaceEnabled(isEditing);
      this.documentIndex?.refresh();
      this.unsavedMark.askMark();
    };
    if (isEditing) this.palette.setMode("code");
    // Why: The code editor is gone also when the palette could not hide, so all but the palette follows; the next [Edit] starts the editor under it.
    this.turn.add(() => (isEditing ? this.palette.show(() => this.codeEdit.switchCodeEditMode.leaveWithoutPalette()) : this.palette.hide()), follow, isEditing ? undefined : () => void follow());
  }

  /**
   * Summary: The method shall make Find, the Index, the unsaved mark and the buttons follow the code text shown when it changed for good (a fold, the view drawn again, a typing pause).
   * @purity non-pure
   */
  _codeTextSettled() {
    this.documentFind?.refresh();
    this.documentIndex?.refresh();
    this.unsavedMark.askMark(); // Summary: The host shall make the unsaved mark and the Undo button exact now (L17).
  }

  // Section: non-pure: the parts, each made with what it needs of the others (the constructor makes them in the order in which they need each other)

  /** @purity non-pure */
  _createBlockClipboard(services: UIServices): BlockClipboard {
    return new BlockClipboard({
      turn: this.turn,
      blockEdit: this.blockEdit,
      palette: this.palette,
      clipboard: "clipboard" in services ? () => services.clipboard ?? null : () => navigator.clipboard ?? null,
      offerCopy: (range) => this._offer("blockRangeCopyRequested", range),
      refreshDirtyMark: () => this.unsavedMark.askMark(),
      updatePaletteStates: () => this.paletteButtons.ask(),
      toast: (message) => this._toast(message),
    });
  }

  /** @purity non-pure */
  _createPaletteCommands(services: UIServices): PaletteCommands {
    return new PaletteCommands({
      drawing: this.drawing,
      blockEdit: this.blockEdit,
      editCodeText: this.codeEdit.editCodeText,
      documentFind: this.documentFind,
      palette: this.palette,
      offer: (event, input, press) => this._offer(event, input, press),
      isPastingLink: () => this.blockClipboard.isReading,
      pasteLink: () => this.blockClipboard.pasteLink(),
      save: () => void this.requestSave(),
      saveAs: () => void this.requestSaveAs(),
      savePdf: (size) => services.printPdf?.(size),
      refreshDirtyMark: () => this.unsavedMark.askMark(),
      toast: (message) => this._toast(message),
    });
  }

  /** @purity non-pure */
  _createUnsavedMark(): UnsavedMark {
    return new UnsavedMark({
      documents: this.documents,
      currentCodeDocument: this.codeEdit.currentCodeDocument,
      checkUnsavedText: this.checkUnsavedText,
      palette: this.palette,
      paletteButtons: this.paletteButtons,
    });
  }

  /** @purity non-pure */
  _createSaving(services: UIServices): DocumentSaving {
    return new DocumentSaving({
      turn: this.turn,
      documents: this.documents,
      saveMarkdownDocument: services.saveMarkdownDocument,
      blockEdit: this.blockEdit,
      currentCodeDocument: this.codeEdit.currentCodeDocument,
      topEditor: this.topEditor,
      saveConflict: services.saveConflict,
      isApple: this._isApple,
      requestSave: () => this.requestSave(),
      reload: () => void this.reloadDocument(),
      takeTypedText: (then) => this._takeTypedTextThen(then),
      writeClipboardNow: (text) => this.blockClipboard.writeNow(text),
      writeClipboardAsync: (text) => this.blockClipboard.writeAsync(text),
      refreshDirtyMark: () => this.unsavedMark.askMark(),
      toast: (message) => this._toast(message),
    });
  }

  /** @purity non-pure */
  _createChrome(): ViewModeChrome {
    return new ViewModeChrome(this.elements, {
      turn: this.turn,
      isApple: this._isApple,
      currentCodeDocument: this.codeEdit.currentCodeDocument,
      showCodeText: this.codeEdit.showCodeText,
      openCodeEditor: this.codeEdit.openCodeEditor,
      codeCommands: this.codeCommands,
      documentIndex: this.documentIndex,
      documentFind: this.documentFind,
      spellPanel: this.spellPanel,
    });
  }

  /** @purity non-pure */
  _createOpening(services: UIServices): DocumentOpening {
    const change = services.createSwitchDocument({ body: this.drawing.body, currentCodeDocument: this.codeEdit.currentCodeDocument });
    return new DocumentOpening(change, {
      turn: this.turn,
      documents: this.documents,
      drawing: this.drawing,
      state: this.state,
      scrollEngine: this.scrollEngine,
      blockEdit: this.blockEdit,
      currentCodeDocument: this.codeEdit.currentCodeDocument,
      editCodeText: this.codeEdit.editCodeText,
      switchCodeEditMode: this.codeEdit.switchCodeEditMode,
      showCodeText: this.codeEdit.showCodeText,
      readCodeFile: this.codeEdit.readCodeFile,
      saveCodeDocument: this.codeEdit.saveCodeDocument,
      topEditor: this.topEditor,
      chrome: this.chrome,
      checkUnsavedText: this.checkUnsavedText,
      unsavedMark: this.unsavedMark,
      fileDialog: services.fileDialog,
      toast: (message) => this._toast(message),
    });
  }

  /** @purity non-pure */
  _createKeyboard(): KeyboardShortcuts {
    return new KeyboardShortcuts({
      turn: this.turn,
      isApple: this._isApple,
      scrollEngine: this.scrollEngine,
      blockEdit: this.blockEdit,
      currentCodeDocument: this.codeEdit.currentCodeDocument,
      foldOrUnfoldJson: this.codeEdit.foldOrUnfoldJson,
      codeCommands: this.codeCommands,
      documentIndex: this.documentIndex,
      documentFind: this.documentFind,
      showCommittedBlocksForPaging: () => this.drawing.rendering.showCommittedBlocksForPaging(),
      offer: (event, input, press) => this._offer(event, input, press),
      chooseTheme: (theme) => void this._chooseTheme(theme),
      reload: () => void this.reloadDocument(),
      openNewTab: () => this._openNewTab(),
      clear: () => this.opening.clearDocument(),
      toggleEditPalette: (key) => void this.toggleEditPalette(key),
      requestSave: () => this.requestSave(),
      requestSaveAs: () => this.requestSaveAs(),
      refreshDirtyMark: () => this.unsavedMark.askMark(),
      toast: (message) => this._toast(message),
    });
  }
}
