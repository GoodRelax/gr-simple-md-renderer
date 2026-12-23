import { attemptEach, throwFirst } from "../attemptEach.ts";
import { CONFIG } from "../config.ts";
import { systemTheme, showToast, showActionToast, isInActionToast, nextFrame, shortcutLetter, isSecondSaveAsKey, isTypingTarget, isAnchorLink, isRelativeLink, linkedFileName } from "../utils.ts";
import { splitMarkdownWrapper, normalizeLineEndings, hasUtf8Bom, errorNameForLog } from "../textTransforms.ts";
import ModalController from "./ModalController.ts";
import TopEditor from "./TopEditor.ts";
import HelpPress from "./HelpPress.ts";
import PromptCopy from "./PromptCopy.ts";
import MarkdownTextOps from "./MarkdownTextOps.ts";
import ClipboardLink from "./ClipboardLink.ts";
import { FILE_SYSTEM_HANDLE_SUPPORTED, dropHandlePromise, isOtherField, pasteStartsDocument } from "../earlyInput.ts";
import { findAnchor, openDetailsAround } from "../documentAnchors.ts";
import { hasCodeOutline, buildCodeOutline } from "../codeOutline.ts";
import FileRefusal from "./FileRefusal.ts";
import { checkFileToOpen, checkTextToOpen } from "../fileOpenChecks.ts";
import { countHiddenRuns } from "../hiddenChars.ts";
import type EventTurn from "./EventTurn.ts";
import type { WorkFailed } from "./EventTurn.ts";
import type RendererOrchestrator from "./RendererOrchestrator.ts";
import type ApplicationState from "./ApplicationState.ts";
import type SmoothScrollEngine from "./SmoothScrollEngine.ts";
import type { CodeViewMeta, MarkdownLexers } from "../renderingPorts.ts";
import type MarkdownBlockModel from "./MarkdownBlockModel.ts";
import type CodeDocument from "./CodeDocument.ts";
import type CodeEditController from "./CodeEditController.ts";
import type EditPalette from "./EditPalette.ts";
import type { BlockEditEventOfTopEditor } from "./TopEditor.ts";
import type BlockEditController from "./BlockEditController.ts";
import type DocumentFind from "./DocumentFind.ts";
import type SpellPanel from "./SpellPanel.ts";
import type CodeCommandPalette from "./CodeCommandPalette.ts";
import type DocumentIndex from "./DocumentIndex.ts";
import type DocumentLifecycle from "./DocumentLifecycle.ts";
import type { DiskTarget, OpenedDocument, SaveResult, SaveSteps } from "./DocumentLifecycle.ts";
import type { CodeFilePlace, CodeReloadReader, NewCodeDocument } from "./CodeEditController.ts";
import type { NewDocument } from "./RendererOrchestrator.ts";
import type SaveConflictDialog from "./SaveConflictDialog.ts";
import type { TableOperation } from "./TableCellEditor.ts";
import type { SpellDictionary } from "../spellCheck.ts";
import type { TextEdit } from "./MarkdownTextOps.ts";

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

/**
 * Spec: INV-58.
 * @purity pure
 */
function noAction() {}

/**
 * Spec: INV-59 (a).
 * @purity semi-pure-mutable
 */
function isTextEntry(el: Element | null): boolean {
  if (!el) return false;
  return el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || (el as HTMLElement).isContentEditable === true;
}

/**
 * Spec: 5.8, 5.14.1.
 * Why: In the markdown view the same document is kept, with line endings normalized and no wrapper split (ruling T33).
 * @purity pure
 */
export function renderRouteFor(isCodeView: boolean, isPreRender: boolean): "theme" | "editorIntoDocument" | "newDocument" {
  if (isCodeView) return "theme";
  return isPreRender ? "newDocument" : "editorIntoDocument";
}

// Spec: 5.11, INV-52.
// Why: These one-key shortcuts wait while a block is about to open: an inserted one, or the first one of an empty document (owner ruling D5).
const ONE_KEY_SHORTCUTS = new Set(["i", "f", "l", "d", "r", "n", "c", "e", "p"]);

/**
 * Summary: The class shall translate UI events into use-case calls (render and utility buttons, file drop, paste, keyboard shortcuts, modals) and manage the view mode chrome via setViewMode() and showKeyHint().
 */
export default class UIController {
  declare turn: EventTurn;
  declare orchestrator: RendererOrchestrator;
  declare state: ApplicationState;
  declare elements: UIElements;
  declare scrollEngine: SmoothScrollEngine;
  declare _keyHintTimer: number | null;
  declare documents: DocumentLifecycle;
  declare _saveConflict: SaveConflictDialog | null;
  declare documentIndex: DocumentIndex | null;
  declare _isApple: boolean;
  declare _grsmdUrl: string | null;
  declare _clipboard: () => Clipboard | null;
  declare _paletteStatesPending: boolean;
  declare _askedMark: "exact" | "typing" | null;
  declare _askedButtons: boolean;
  declare _isReadingClipboard: boolean;
  declare _clipboardRead: number;
  declare _clipboardTextWaiting: string | null;
  declare _baseTitle: string;
  declare _lastPressPointerType: string | null;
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
  declare _keyHintDismissHandler: ((e?: Event) => void) | null;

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
    this._keyHintTimer = null;
    this._keyHintDismissHandler = null;

    // Spec: INV-55, 11-e.
    this.documents = services.documents;
    // Spec: INV-111.
    // Summary: When it is null, a plain confirm shall ask instead.
    this._saveConflict = services.saveConflict ?? null;
    this.documentIndex = services.documentIndex ?? null;
    this._isApple = Boolean(services.isApple);
    this._grsmdUrl = services.grsmdUrl ?? null; // Summary: The field shall hold the URL of the GRSMD.html that the launcher copied, or null (INV-125).
    this._clipboard = "clipboard" in services ? () => services.clipboard ?? null : () => navigator.clipboard ?? null;
    this._paletteStatesPending = false; // Summary: The field shall be true while a frame is asked for (INV-51).
    this._askedMark = null; // Summary: The field shall hold how the unsaved mark is to show at the end of this operation, exact or as for a key typed in the code editor, or null.
    this._askedButtons = false; // Summary: The field shall be true when the button states are to show at the end of this operation.
    this._isReadingClipboard = false; // Summary: The field shall be true while Paste link waits for the clipboard (INV-69).
    this._clipboardRead = 0; // Summary: The field shall hold the number of the latest clipboard read, the only one that ends the wait.
    this._clipboardTextWaiting = null; // Summary: The field shall hold a block range's source for the copy event that execCommand fires (INV-74).
    this._baseTitle = document.title;
    this._chosenTheme = null; // Summary: The field shall hold the theme pressed last since [Clear], a new object for each press, or null (11-m).
    this._lastPressPointerType = null; // Summary: The field shall hold the last press on the preview, so that a dblclick from it counts for the mouse only, not touch or a pen (AQ3, AQ13).
    this._spelling = services.spelling ?? null; // Spec: INV-113, INV-114.
    this.topEditor = new TopEditor(elements.editor, orchestrator, state, this._topEditorHost());
    this.helpPress = new HelpPress(elements.helpBtn, elements.helpModal, elements.promptModal);
    this.promptCopy = new PromptCopy(elements.copyPromptBtn, elements.promptText, elements.promptModal);
    this.palette = services.createPalette(this._paletteHost());
    this.blockEdit = services.createBlockEdit(this._blockEditHost());
    this.documentFind = services.createFind ? services.createFind(this._findHost()) : null;
    this.spellPanel = services.createSpell ? services.createSpell(this._spellHost()) : null;
    this.codeEdit = services.createCodeEdit ? services.createCodeEdit(this._codeEditHost()) : null;
    this.codeCommands = services.createCodeCommands
      ? services.createCodeCommands({ runCommand: (command) => this.codeEdit?.fold(command as "fold" | "unfold") })
      : null;
    this.orchestrator.setModelChangedListener(this);
    this.turn.setEndListener(() => this._showAsked());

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
    this.setupKeyboard();
    this.setupBlockRangeCopy();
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
  preprocessInput(rawText: string): string {
    return splitMarkdownWrapper(rawText).body;
  }

  // Section: View mode management

  /**
   * @param metadata - required when mode is 'code'
   * @purity non-pure
   */
  setViewMode(mode: 'unrendered' | 'markdown' | 'code', metadata?: CodeViewMeta) {
    document.body.classList.remove("view-unrendered", "view-markdown", "view-code");
    document.body.classList.add(`view-${mode}`);

    const fileInfo = this.elements.fileInfo;
    const editor = this.elements.editor;
    const affordance = document.getElementById("affordanceText");
    // Why: OS-06 as revised by SC-27: the code view is editable with a code document.
    this.elements.editBtn.disabled = mode === "code" && !this.codeEdit;
    // Spec: INV-58, INV-105.
    if (this.elements.saveBtn) this.elements.saveBtn.disabled = mode === "unrendered" || (mode === "code" && !this.codeEdit);
    if (mode !== "code") this.codeEdit?.close(); // Spec: SC-27.
    this._updateCodeTools(mode);
    this.documentFind?.setMode(mode);
    this.spellPanel?.setMode(mode);

    switch (mode) {
      case "code":
        if (fileInfo) {
          this._showCodeFileInfo(metadata);
          fileInfo.style.display = "block";
        }
        editor.readOnly = true;
        editor.style.display = "none";
        if (affordance) affordance.style.display = "none";
        break;
      case "markdown":
        if (fileInfo) fileInfo.style.display = "none";
        editor.readOnly = false;
        editor.style.display = "";
        if (affordance) affordance.style.display = "none";
        break;
      case "unrendered":
        if (fileInfo) fileInfo.style.display = "none";
        editor.readOnly = false;
        editor.style.display = "";
        if (affordance) affordance.style.display = "block";
        break;
    }
  }

  /**
   * Spec: INV-77, INV-91, INV-92.
   * Summary: The method shall let the Index and the command palette follow the view and the code document's language.
   * @purity non-pure
   */
  _updateCodeTools(mode: 'unrendered' | 'markdown' | 'code') {
    const language = mode === "code" && this.codeEdit?.hasDocument() ? this.codeEdit.language() : null;
    const hasOutline = language !== null && hasCodeOutline(language);
    this.documentIndex?.setAvailable(mode === "markdown" || hasOutline);
    this.documentIndex?.setCodeOutline(hasOutline ? this._codeOutline() : null);
    this.codeCommands?.setAvailable(language === "json");
  }

  /**
   * Spec: INV-91.
   * Summary: The outline shall be of the text shown (the view's, with its folds, or the editor's), and an entry goes to its line in the editor (with the caret) or in the view.
   * @purity non-pure
   */
  _codeOutline(): {
    entries: () => ReturnType<typeof buildCodeOutline>;
    place: (line: number) => { element: HTMLElement; offset: number } | null;
    picked: (line: number) => void;
  } {
    return {
      entries: () => buildCodeOutline((this.codeEdit as CodeEditController).shownText(), (this.codeEdit as CodeEditController).language()),
      place: (line: number) => (this.codeEdit as CodeEditController).editor?.linePlace(line) ?? null,
      picked: (line: number) => (this.codeEdit as CodeEditController).editor?.moveCaretToLine(line),
    };
  }

  /** @purity non-pure */
  showKeyHint(mode: 'unrendered' | 'markdown' | 'code') {
    const hint = this.elements.keyHint;
    if (!hint) return;
    // Spec: INV-92.
    // Summary: On a Mac, the hint shall show the fold keys as Option+Left / Right (NE-23).
    const key = mode === "code" && this._isApple ? "codeApple" : mode;
    const text = (CONFIG.keyHints as Record<string, string | undefined>)[key];
    if (!text) {
      hint.style.display = "none";
      return;
    }
    this._clearKeyHintDismiss();

    hint.textContent = text;
    hint.style.opacity = "1";
    hint.style.display = "block";

    // Spec: INV-47, PRT-D01.
    // Why: The hint can be shown inside the handler of a click or key (a render starts synchronously), and that same event still bubbles to document, so it must not dismiss the hint.
    const showingEvent = window.event;
    /** @purity non-pure */
    const dismiss = this.turn.entry((e?: Event) => {
      if (e && e === showingEvent) return;
      hint.style.opacity = "0";
      this._clearKeyHintDismiss();
    });

    this._keyHintTimer = setTimeout(dismiss, CONFIG.codeView.keyHintDurationMs);

    // Why: No { once: true }, because the showing event may reach a listener first, and _clearKeyHintDismiss removes them all.
    this._keyHintDismissHandler = dismiss;
    document.addEventListener("keydown", dismiss);
    this.elements.preview.addEventListener("scroll", dismiss);
    document.addEventListener("click", dismiss);
    document.addEventListener("touchmove", dismiss);
  }

  /**
   * @purity non-pure
   */
  _clearKeyHintDismiss() {
    clearTimeout(this._keyHintTimer as number);
    if (this._keyHintDismissHandler) {
      document.removeEventListener("keydown", this._keyHintDismissHandler);
      this.elements.preview.removeEventListener("scroll", this._keyHintDismissHandler);
      document.removeEventListener("click", this._keyHintDismissHandler);
      document.removeEventListener("touchmove", this._keyHintDismissHandler);
      this._keyHintDismissHandler = null;
    }
  }

  /**
   * Spec: INV-89.
   * @purity semi-pure-immutable
   */
  _formatFileInfo(metadata: (CodeViewMeta & { encoding?: string; bom?: boolean; lineEndingMode?: string }) | undefined): string {
    if (!metadata) return "";
    const { fileName, fileSize, lineCount, updatedAtStr, encoding } = metadata;
    const text = CONFIG.messages.fileInfo;
    const sizeStr = text.size((fileSize / 1024).toFixed(2));
    const linesStr = text.lines(lineCount.toLocaleString());
    let second = text.updated(updatedAtStr);
    if (encoding) {
      const name = (CONFIG.messages.codeEdit.encodingNames as Record<string, string>)[encoding] ?? encoding;
      second += `  |  ${text.encoding(name, metadata.bom ?? false)}  |  ${(text.lineEndings as Record<string, string>)[metadata.lineEndingMode as string]}`;
    }
    return `${fileName}  |  ${linesStr}  |  ${sizeStr}\n${second}`;
  }

  /**
   * Spec: INV-89.
   * @purity non-pure
   */
  _showCodeFileInfo(metadata: CodeViewMeta | undefined) {
    if (!this.elements.fileInfo) return;
    const codeInfo = metadata ? this.codeEdit?.fileInfo() : null;
    this.elements.fileInfo.textContent = this._formatFileInfo(codeInfo ? { ...(metadata as CodeViewMeta), ...codeInfo } : metadata);
  }

  // Section: Affordance management

  /**
   * @purity non-pure
   */
  _showAffordance() {
    let el = this.elements.preview.querySelector("#affordanceText") as HTMLElement | null;
    if (!el) {
      el = document.createElement("div");
      el.id = "affordanceText";
      this.elements.preview.appendChild(el);
    }
    const msg = CONFIG.messages.startScreen;
    // Spec: FS-16.
    // Why: iOS Safari needs rendered content to register click events across the entire preview area, so whitespace lines pad it.
    const pad = "\n" + " \n".repeat(50);
    el.textContent = msg + pad;
    el.style.display = "block";
  }

  // Section: Event setup

  /**
   * Spec: FS-16.
   * Why: In the pre-render state with an empty editor, touching or clicking #preview focuses the editor so the user can long-press to paste on iOS.
   * @purity non-pure
   */
  setupTouchPasteAssist() {
    const preview = this.elements.preview;
    const editor = this.elements.editor;

    /** @purity non-pure */
    preview.addEventListener("click", this.turn.entry((e) => {
      if (!this.orchestrator.isPreRenderState()) return;
      if (editor.value.trim() !== "") return;
      editor.focus();
    }));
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
      await this.handleReload();
    }));
    /** @purity non-pure */
    this.elements.newTabBtn.addEventListener("click", this.turn.entry(() => {
      this._openNewTab();
    }));
    /** @purity non-pure */
    this.elements.clearBtn.addEventListener("click", this.turn.entry(() => {
      this.doClear();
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
        saveBtn.title = this._saveButtonTitle();
      });
      /** @purity non-pure */
      saveBtn.addEventListener("click", this.turn.entry(() => {
        // Why: A save gives the document its file, and the pointer may still be over the button, so the title is refreshed after the save.
        void this.saveFromButton().finally(retitle);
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
   * Spec: INV-105.
   * Why: When GRSMD knows the file's full path (the launcher opened it) and the save will ask where, the path goes to the clipboard first, inside the press, so that it can be pasted as the file name with Ctrl+V.
   * @purity non-pure
   */
  saveFromButton(): Promise<void> {
    if (this.orchestrator.isPreRenderState()) return Promise.resolve();
    if (this.orchestrator.isCodeViewActive() && !this.codeEdit) return Promise.resolve();
    const path = this._savePathToOffer();
    if (path && !this._writeClipboardNow(path)) void this._writeClipboardLater(path);
    return this.requestSave();
  }

  /**
   * Spec: INV-105.
   * @purity semi-pure-mutable
   */
  _savePathToOffer(): string | null {
    if (this._isCodeDocumentShown()) return (this.codeEdit as CodeEditController).pathToOffer;
    if (this.orchestrator.isPreRenderState() || this.orchestrator.isCodeViewActive()) return null;
    return this.documents.pathToOffer;
  }

  /**
   * Spec: INV-105.
   * @purity semi-pure-mutable
   */
  _saveButtonTitle(): string {
    const labels = CONFIG.messages.saveButton;
    const mod = this._isApple ? CONFIG.messages.palette.modifier.apple : CONFIG.messages.palette.modifier.other;
    if (!this._savePathToOffer()) return labels.title(mod);
    return this.documents.savesByDownload ? labels.titleWithPathDownload(mod) : labels.titleWithPath(mod);
  }

  /**
   * Spec: 11-m.
   * Summary: The method shall render in the theme the user pressed, and keep it for a dropped file that is still read.
   * @purity non-pure
   */
  _chooseTheme(theme: 'light' | 'dark'): Promise<void> {
    this._chosenTheme = { theme };
    return this.handleRender(theme);
  }

  /**
   * Spec: 5.8, INV-45, INV-56.
   * Summary: The method shall toggle the theme only in the code view (CSS only, no DOM rebuild), put the #editor text into the same document in the Markdown view (an open block editor is committed first), and start a new document from the initial state with editor content.
   * @purity non-pure
   */
  async handleRender(theme: 'light' | 'dark') {
    const route = renderRouteFor(
      this.orchestrator.isCodeViewActive(),
      this.orchestrator.isPreRenderState(),
    );
    if (route === "theme") {
      // Why: The code view's hljs uses CSS classes, so toggling body.dark is enough.
      this.orchestrator.requestTheme(theme);
    } else if (route === "editorIntoDocument") {
      if (!this.topEditor.confirmIntoDocument()) return;
      await this.topEditor.renderIntoDocument(theme);
    } else {
      await this._startPastedDocument(this.elements.editor.value, theme);
    }
  }

  /**
   * Spec: 5.8, INV-21, INV-55.
   * Summary: The method shall reload via sourceFileRenderer in the code view, and in the Markdown view read the file from the save target first, then check saving and unsaved changes, then replace the document synchronously; in the initial state it does nothing.
   * @purity non-pure
   */
  async handleReload() {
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
   * Summary: In the order of a drop, the method shall read the file in the encoding it was opened with (CodeEditController.reloadReader) with the open checks of a drop, refuse while saving, ask when unsaved, then end code edit mode and draw, and a refusal, a read error or Cancel changes nothing.
   * Summary: When a save started while the new text waited for its colors, the method shall show the text of the document again and refuse (INV-21 (14-d)).
   * @purity non-pure
   */
  async _reloadCodeView() {
    const reader = this.codeEdit?.reloadReader() ?? null;
    const decode: (file: File) => Promise<string> = reader ? reader.readText : (file) => file.text();
    let text = null as string | null;
    let wasEditing = false;
    /** @purity non-pure */
    const readText = async (file: File) => {
      checkFileToOpen(file);
      const read = checkTextToOpen(await decode(file));
      /** @purity non-pure */
      return this.turn.run(() => {
        // Why: Another document came while the file was read, so this reload stops.
        if (!this.orchestrator.isCodeViewActive() || (reader && !reader.isCurrent())) return null;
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
      if (text === null || !reader?.isCurrent() || !this._rejectAfterSave(reader)) return;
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
  doClear() {
    if (this._rejectWhileSaving() || !this._confirmDiscardIfDirty()) return;
    this._resetToInitial();
  }

  /**
   * Spec: 5.14.11, INV-55.
   * Summary: The method shall leave no document and show the start screen.
   * @purity non-pure
   */
  _resetToInitial() {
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
    return { body: this.orchestrator.prepareDocument(opened.session.getBodyText(), opened.session.documentId), opened };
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
   * Why: Every way of changing the document comes here, so a message for those that have no words yet is one default of `tell`.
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
      const handlePromise = dropHandlePromise((e.dataTransfer as DataTransfer).items?.[0] ?? null, FILE_SYSTEM_HANDLE_SUPPORTED);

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
      this.turn.run(() => this._resetToInitial());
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
    if (!this.orchestrator.isPreRenderState() || !pasteStartsDocument(this.elements.editor.value, early.text)) return;
    await this._startPastedDocument(early.text, systemTheme(), true);
  }

  /**
   * Spec: INV-81 (3).
   * Summary: The method shall write the file info (name, size, lines, date: no language) again when highlight.js came and the plain code view was colored.
   * @purity non-pure
   */
  onCodeViewRecolored(metadata: CodeViewMeta) {
    this._showCodeFileInfo(metadata);
    this.documentFind?.refresh(); // Spec: INV-80 (4).
  }

  /**
   * @purity non-pure
   */
  setupAutoRenderOnPaste() {
    /** @purity non-pure */
    document.addEventListener("paste", this.turn.entry(async (e) => {
      if (isOtherField(e.target, this.elements.editor)) return;
      if (!this.orchestrator.isPreRenderState()) return;
      const raw = (e.clipboardData as DataTransfer).getData("text/plain");
      if (!pasteStartsDocument(this.elements.editor.value, raw)) return;
      e.preventDefault();
      await this._startPastedDocument(raw, systemTheme(), true);
    }));
  }

  /**
   * Spec: 5.11.
   * @purity non-pure
   */
  setupKeyboard() {
    /** @purity non-pure */
    document.addEventListener("keydown", this.turn.entry((e) => {
      // Spec: INV-14 (1).
      if (e.defaultPrevented) return;
      // Spec: INV-14 (2).
      if (this._handlePrimaryShortcut(e)) return;
      // Spec: INV-14.
      // Why: The event target counts too, because Esc in the block editor closes it, so the focus has already left when the key reaches the document.
      if (isTypingTarget(document.activeElement) || isTypingTarget(e.target as Element | null)) return;
      if (this._handleCodeFoldKey(e)) return; // Summary: The fold key shall run before the modifier guard (INV-92).
      if (e.ctrlKey || e.metaKey || e.altKey) return; // Spec: INV-14.
      // Spec: INV-52.
      // Why: Until the block that is about to open has opened, a typed letter is not a shortcut (owner ruling D5).
      if (this.blockEdit.isBlockAboutToOpen() && ONE_KEY_SHORTCUTS.has(e.key)) return;

      switch (e.key) {
        case "ArrowUp":
          e.preventDefault();
          if (!this.orchestrator.isPreRenderState())
            this.scrollEngine.startScroll(-1);
          break;
        case "ArrowDown":
          e.preventDefault();
          if (!this.orchestrator.isPreRenderState())
            this.scrollEngine.startScroll(+1);
          break;
        case "i":
          this.documentIndex?.toggle();
          break;
        case "f":
          e.preventDefault(); // Why: Otherwise the f is typed into the find box.
          this.documentFind?.open();
          break;
        case "l":
          this._chooseTheme("light");
          break;
        case "d":
          this._chooseTheme("dark");
          break;
        case "r":
          this.handleReload();
          break;
        case "n":
          this._openNewTab();
          break;
        case "c":
          this.doClear();
          break;
        case "e":
          // Why: The code editor takes the focus at once, so otherwise the e is typed into it.
          if (this.orchestrator.isCodeViewActive()) e.preventDefault();
          this.toggleEditPalette();
          break;
        case "p":
          this._toggleCodeCommands();
          break;
        case "Delete":
        case "Backspace":
          this._deleteBlockRange(e);
          break;
        case "Escape":
          // Spec: INV-74, 5.11, 11-c.
          // Summary: In the Markdown view Esc shall take a block range away, hide the palette, or apply and close the open block editor when the focus is outside it (escapePressed).
          // Why: A held Esc acts once, and its repeats do nothing (owner ruling Q-a).
          if (e.repeat) break;
          if (this.orchestrator.isPreRenderState()) break;
          // Why: The owner ruled on 2026-10-25 that Esc acts in this order: the block editor, the popover, the block range and the palette (11-c), then Find, then the Index.
          // Summary: In the code view Esc shall close the command palette, then Find, then the Index, and its edit mode stays (left by e / [Edit], SC-27).
          if (this.codeCommands?.isShown()) this.codeCommands.hide();
          else if (this.palette.isShown() && !this.codeEdit?.isEditing()) this.blockEdit.dispatch("escapePressed");
          else if (this.documentFind?.isShown()) this.documentFind.hide();
          else if (this.spellPanel?.isShown()) this.spellPanel.hide(); // Spec: INV-113 (10).
          else if (this.documentIndex?.isShown()) this.documentIndex.hide();
          break;
      }
    }));

    /** @purity non-pure */
    document.addEventListener("keyup", this.turn.entry((e) => {
      if (e.key === "ArrowUp" || e.key === "ArrowDown")
        this.scrollEngine.stopScroll();
    }));
  }

  /**
   * Spec: INV-92.
   * Why: A held key would repeat the fold, so it acts once.
   * @purity non-pure
   * @returns true when the key was taken
   */
  _handleCodeFoldKey(e: KeyboardEvent): boolean {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return false;
    const held = this._isApple ? e.altKey && !e.ctrlKey && !e.metaKey : e.ctrlKey && !e.altKey && !e.metaKey;
    if (!held || e.shiftKey || e.isComposing || !this._isCodeDocumentShown() || !(this.codeEdit as CodeEditController).isJson()) return false;
    e.preventDefault();
    if (!e.repeat) (this.codeEdit as CodeEditController).fold(e.key === "ArrowLeft" ? "fold" : "unfold");
    return true;
  }

  /**
   * Spec: INV-92.
   * @purity non-pure
   */
  _toggleCodeCommands() {
    if (!this._isCodeDocumentShown()) return;
    if (!(this.codeEdit as CodeEditController).isJson()) this._toast(CONFIG.messages.codeEdit.foldJsonOnly);
    else this.codeCommands?.toggle();
  }

  /**
   * Spec: INV-58, INV-59, INV-60.
   * Why: A taken key has its default stopped, and the function runs unless the key is a repeat, so a held key runs it once (owner ruling, 2026-10-21).
   * @purity non-pure
   */
  _handlePrimaryShortcut(e: KeyboardEvent): boolean {
    const run = isSecondSaveAsKey(e, this._isApple) ? this._saveKeyAction(true) : this._primaryShortcutAction(shortcutLetter(e, this._isApple), e);
    if (!run) return false;
    e.preventDefault();
    if (!e.repeat) run();
    return true;
  }

  /**
   * Spec: INV-58, INV-90, INV-33.
   * Why: Owner ruling, 2026-10-21: the key is taken in every view, it saves in the Markdown view and the code view, and it starts inside the keydown.
   * @purity semi-pure-mutable
   */
  _saveKeyAction(isSaveAs: boolean): () => void {
    if (this.orchestrator.isPreRenderState()) return noAction;
    if (this.orchestrator.isCodeViewActive() && !this.codeEdit) return noAction;
    /** @purity non-pure */
    return () => (isSaveAs ? this.requestSaveAs() : this.requestSave());
  }

  /**
   * Spec: INV-58, INV-59, INV-60.
   * Summary: The method shall return what a primary-modifier shortcut does here, or null when it is left to the browser.
   * @purity semi-pure-mutable
   */
  _primaryShortcutAction(letter: string | null, e: KeyboardEvent): (() => void) | null {
    if (letter === "s") return this._saveKeyAction(e.shiftKey);
    if (letter === "f" && !e.shiftKey) {
      // Spec: INV-80.
      // Why: Owner ruling S6: in edit mode the primary + F opens Find, also from the block editor, and elsewhere the browser's find stays.
      if (!this.palette.isShown() || !this.documentFind) return null;
      return () => (this.documentFind as DocumentFind).open();
    }
    const isRedo = (letter === "z" && e.shiftKey) || (letter === "y" && !e.shiftKey && !this._isApple);
    if ((letter === "z" && !e.shiftKey) || isRedo) {
      if (this.codeEdit?.isEditing()) {
        // Spec: INV-88.
        // Why: The code editor handles the keys typed in it itself, so this is for a key pressed outside it, and a text entry keeps the browser's Undo and Redo.
        if (isTextEntry(document.activeElement)) return null;
        /** @purity non-pure */
        return () => {
          if (isRedo) (this.codeEdit as CodeEditController).redo();
          else (this.codeEdit as CodeEditController).undo();
          this._refreshDirtyMark();
        };
      }
      // Spec: INV-59.
      // Why: Edit mode only (ruling Q3).
      // Why: Redo (primary + Shift + Z, and Ctrl+Y outside Apple platforms) goes by the same rules (owner ruling D7), except in the block editor, where it is the browser's (ruling M5).
      if (!this.palette.isShown()) return null;
      const active = document.activeElement;
      if (this.blockEdit.isCellElement(active)) {
        // Why: In a cell Undo is always by unit (ruling Q2), and the cell takes Redo itself.
      } else if (this.blockEdit.isEditorElement(active)) {
        // Why: In the block editor Undo is the browser's while its text is changed, and Redo always is, because the typing an Undo took back can come again (ruling M5, 2026-10-24).
        if (isRedo || this.blockEdit.hasUncommittedChange()) return null;
      } else if (active === this.elements.editor || isTextEntry(active)) {
        return null;
      }
      const event = isRedo ? "redoRequested" : "undoRequested";
      /** @purity non-pure */
      return () => {
        this.blockEdit.dispatch(event);
        this._refreshDirtyMark();
      };
    }
    if ((letter === "c" || letter === "x") && !e.shiftKey) {
      // Spec: INV-74.
      // Why: Owner rulings D3, D7: in edit mode with a block range the key copies or cuts the blocks' source, and otherwise (and in a text entry) it is the browser's.
      if (!this.palette.isShown() || isTypingTarget(document.activeElement) || isTypingTarget(e.target as Element | null)) return null;
      const range = this.blockEdit.readBlockRange();
      if (!range) return null;
      const event = letter === "c" ? "blockRangeCopyRequested" : "blockRangeCutRequested";
      /** @purity non-pure */
      return () => {
        this.blockEdit.dispatch(event, range);
        this._refreshDirtyMark();
      };
    }
    if ((letter === "b" || letter === "i") && !e.shiftKey) {
      // Spec: INV-60, INV-59 (a).
      if (!this.blockEdit.isEditing()) return null;
      const active = document.activeElement;
      if (active === this.elements.editor) return null;
      if (isTextEntry(active) && !this.blockEdit.isEditorElement(active) && !this.blockEdit.isCellElement(active)) return null;
      const command = letter === "b" ? "bold" : "italic";
      /** @purity non-pure */
      return () => {
        if (this._paletteStates()[command]) this._runPaletteCommand(command);
      };
    }
    return null;
  }

  /**
   * Spec: INV-74.
   * Why: Owner ruling D8: in edit mode with a block range, its blocks are deleted as one unit, and otherwise the key is the browser's.
   * Why: The guards of setupKeyboard ran (no text entry, no Ctrl / Meta / Alt), and Shift is not such a modifier, so Shift+Delete deletes too (owner ruling 2026-10-25).
   * Summary: The method shall act once for a held key, and do nothing during an IME composition.
   * @purity non-pure
   */
  _deleteBlockRange(e: KeyboardEvent) {
    if (e.isComposing || e.keyCode === 229 || !this.palette.isShown()) return;
    const range = this.blockEdit.readBlockRange();
    if (!range) return;
    e.preventDefault();
    if (e.repeat) return;
    this.blockEdit.dispatch("blockRangeDeleteRequested", range);
    this._refreshDirtyMark();
  }

  /**
   * Spec: INV-74 (4).
   * Why: Owner ruling 2026-10-25: while blocks are selected in edit mode, every copy writes their source, also one that the browser starts (the context menu, the callout of a phone, the Edit menu of a Mac).
   * Summary: The method shall send such a copy event through 11-c as the key's copy and write its own clipboardData, and give the copy event that writeClipboardNow fires the text waiting for it, with nothing read.
   * @purity non-pure
   */
  setupBlockRangeCopy() {
    /** @purity non-pure */
    document.addEventListener(
      "copy",
      this.turn.entry((e) => {
        if (!e.clipboardData) return;
        if (this._clipboardTextWaiting !== null) {
          e.clipboardData.setData("text/plain", this._clipboardTextWaiting);
          e.preventDefault();
          this._clipboardTextWaiting = null; // Why: The text is written, so nothing waits.
          return;
        }
        if (e.defaultPrevented || !this.palette.isShown() || isTypingTarget(document.activeElement)) return;
        const range = this.blockEdit.readBlockRange();
        if (!range) return;
        this.blockEdit.dispatch("blockRangeCopyRequested", { ...range, copyEvent: e });
      }),
      true,
    );
  }

  /**
   * Spec: INV-74 (4).
   * Summary: In a copy event the method shall put the text into its clipboardData, and otherwise fire one with execCommand("copy"), which setupBlockRangeCopy gives the text (no permission, nothing read).
   * @purity non-pure
   * @param copyEvent - the copy event the browser started, or null
   * @returns true when written
   */
  _writeClipboardNow(text: string, copyEvent: ClipboardEvent | null = null): boolean {
    if (copyEvent) {
      (copyEvent.clipboardData as DataTransfer).setData("text/plain", text);
      copyEvent.preventDefault();
      return true;
    }
    this._clipboardTextWaiting = text;
    try {
      if (typeof document.execCommand === "function") document.execCommand("copy");
    } catch {
      // Why: Refused, so the text is still waiting and was not written.
    }
    const isWritten = this._clipboardTextWaiting === null;
    this._clipboardTextWaiting = null;
    return isWritten;
  }

  /**
   * Spec: INV-74 (4).
   * @purity non-pure
   * @returns whether it was written
   */
  _writeClipboardLater(text: string): Promise<boolean> {
    const clipboard = this._clipboard();
    if (typeof clipboard?.writeText !== "function") return Promise.resolve(false);
    return clipboard.writeText(text).then(
      () => true,
      () => false,
    );
  }

  // Section: In-place editing (SC-22 to SC-24)

  /**
   * Spec: 5.11, INV-31, SC-27, INV-85.
   * @purity non-pure
   */
  async toggleEditPalette(): Promise<void> {
    if (this.orchestrator.isCodeViewActive()) {
      this.codeEdit?.toggleEdit();
      return;
    }
    if (this.orchestrator.isPreRenderState()) {
      if (this.elements.editor.value.trim() === "") {
        this._startEmptyDocument();
        return;
      }
      await this.handleRender(systemTheme());
      /** @purity non-pure */
      this.turn.run(() => {
        if (!this.orchestrator.isPreRenderState() && !this.palette.isShown()) this._showPalette();
      });
      return;
    }
    if (this.palette.isShown()) this._hidePalette();
    else this._showPalette();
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
        if (this.palette.isShown()) this._schedulePaletteStates();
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
      this._handlePreviewDoubleClick(e);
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
   * Spec: INV-31, INV-57, 11-c.
   * Why: Only browsingPreview has a cell for previewDoubleClicked in the Markdown view.
   * @purity non-pure
   * @param e - the dblclick
   */
  _handlePreviewDoubleClick(e: MouseEvent) {
    if (this._canStartEmptyDocument()) {
      this._startEmptyDocument();
      return;
    }
    if (this.orchestrator.isPreRenderState() || this.orchestrator.isCodeViewActive()) return;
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

  /** @purity semi-pure-mutable */
  _canStartEmptyDocument(): boolean {
    return this.orchestrator.isPreRenderState() && this.elements.editor.value.trim() === "";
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
    void this._changeDocument({ name, prepare: () => ({ next: this._newMarkdown(this.documents.documentOfPaste("")), show }), leave: [] });
  }

  /**
   * Spec: 5.14.1.
   * Summary: The method shall normalize line endings before it splits the wrapper.
   * @param opened - a paste opened it (INV-101: the hidden
   *   characters are told; not for [Light] / [Dark] of #editor)
   * @purity non-pure
   */
  async _startPastedDocument(rawText: string, theme: 'light' | 'dark', opened = false) {
    const body = this.preprocessInput(normalizeLineEndings(rawText));
    if (!body.trim() || this._rejectWhileSaving()) return;
    /** @purity non-pure */
    const show = () => (opened ? this._showOpenedBody(body, theme) : this._showBody(body, theme));
    await this._changeDocument({ name: "the start of a document", prepare: () => ({ next: this._newMarkdown(this.documents.documentOfPaste(body)), show }), leave: [] });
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
   * @purity non-pure
   */
  _showPalette() {
    this._movePalette(true, { moved: () => this.blockEdit.dispatch("paletteShown") });
    this._refreshDirtyMark();
  }

  /**
   * Spec: 11-c.
   * Summary: The method shall commit an open block editor first.
   * @purity non-pure
   */
  _hidePalette() {
    this._endClipboardWait();
    this.blockEdit.dispatch("paletteHidden", null, () => this._movePalette(false, { failed: () => this.blockEdit.dispatch("paletteHideFailed") }));
  }

  /**
   * Spec: 3.3, INV-46, 11-f.
   * Summary: The method shall queue the palette's change, and after it put what the reader is looking at back where it was and let the replaces work or not (_setReplaceEnabled).
   * Why: Every way into and out of the edit mode of the Markdown view comes here: [Edit], a double click, an empty document, Esc, Clear and the code view.
   * Why: What follows the palette's change is parted from it, so an error there does not keep the edit mode from following the palette.
   * @param moved - runs right after the palette has changed
   * @param failed - runs when the palette could not change
   * @purity non-pure
   */
  _movePalette(isShown: boolean, { moved, failed }: { moved?: () => void; failed?: () => void }) {
    const restore = this.orchestrator.holdReadingPosition();
    /** @purity non-pure */
    const follow = () => {
      restore();
      this._setReplaceEnabled(isShown);
    };
    /** @purity non-pure */
    const tellMoved = () => {
      this.turn.add(follow);
      moved?.();
    };
    this.turn.add(() => (isShown ? this.palette.show(failed) : this.palette.hide(failed)), tellMoved);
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
   * Spec: 11-e.
   * Summary: The method shall derive unsaved each time, because it is never stored (glossary).
   * @purity semi-pure-mutable
   * @param isCodeTyping - the mark of a key typed in the code editor
   */
  _isDocumentDirty(isCodeTyping = false): boolean {
    // Spec: SC-27.
    // Why: A key typed in the code document must stay fast, so the texts are not compared on each key (G10).
    if (this.codeEdit?.isDirty(isCodeTyping)) return true;
    if (!this.documents.hasSession()) return false;
    return (
      this.documents.isBodyChanged(this.orchestrator.getBody()) ||
      this.blockEdit.hasUncommittedChange() ||
      this.topEditor.isChangedSinceRender()
    );
  }

  /**
   * Spec: INV-50, 5.15.5, 3.3.
   * Summary: The method shall ask for the unsaved mark and the button states, which show once at the end of the operation, or the buttons in the next frame (deferButtonStates).
   * Why: In the middle of an operation the open cell or editor is closed for a moment, and its states would disable the openers and close an open popover (K-1).
   * @purity non-pure
   * @param options -
   *   isCodeTyping: a key typed in the code editor (exact when typing stops)
   */
  _refreshDirtyMark(options: { deferButtonStates?: boolean; isCodeTyping?: boolean } = {}) {
    if (this._askedMark !== "exact") this._askedMark = options.isCodeTyping ? "typing" : "exact";
    if (options.deferButtonStates) this._schedulePaletteStates();
    else this._askedButtons = true;
  }

  /**
   * Spec: 3.3, INV-50, 5.15.5, 11-f.
   * Summary: The method shall show the unsaved mark and the button states that the operation asked for (the end listener of the queue).
   * @purity non-pure
   */
  _showAsked() {
    const mark = this._askedMark;
    const hasButtons = this._askedButtons;
    this._askedMark = null;
    this._askedButtons = false;
    if (mark) this._showDirtyMark(mark === "typing");
    if (hasButtons) this.palette.setButtonStates(this._paletteStates());
  }

  /**
   * Spec: INV-50.
   * Summary: The method shall put no file name in the title.
   * @purity non-pure
   */
  _showDirtyMark(isCodeTyping: boolean) {
    const dirty = this._isDocumentDirty(isCodeTyping);
    document.title = dirty ? CONFIG.edit.titleUnsavedPrefix + this._baseTitle : this._baseTitle;
    const m = CONFIG.messages.edit;
    const name = this.documents.fileName();
    let status = "";
    if (this.documents.hasSession()) status = dirty ? m.statusUnsaved(name) : m.statusSaved(name);
    else if (this.codeEdit?.hasDocument()) {
      const codeName = this.codeEdit.fileName();
      status = dirty ? m.statusUnsaved(codeName) : m.statusSaved(codeName);
    }
    this.palette.setStatusText(status);
    this.palette.setUnsaved(dirty);
  }

  /**
   * Spec: 5.15.5, 3.3.
   * Summary: The method shall ask for the button states, which show once at the end of the operation.
   * @purity non-pure
   */
  _updatePaletteStates() {
    this._askedButtons = true;
  }

  /**
   * Spec: INV-51.
   * Why: Several selection changes in one frame need only one update.
   * @purity non-pure
   */
  _schedulePaletteStates() {
    if (this._paletteStatesPending) return;
    this._paletteStatesPending = true;
    /** @purity non-pure */
    nextFrame(this.turn.entry(() => {
      this._paletteStatesPending = false;
      if (this.palette.isShown()) this._updatePaletteStates();
    }));
  }

  /**
   * Spec: 5.15.5, INV-60.
   * Summary: The keys shall be those of EditPalette.setButtonStates, and bold and italic are also the condition of INV-60 for primary + B / I.
   * @purity semi-pure-mutable
   */
  _paletteStates(): Record<string, boolean | string | null> {
    // Spec: INV-85.
    if (this.codeEdit?.isEditing()) return { undo: this.codeEdit.canUndo(), redo: this.codeEdit.canRedo() };
    const isEditing = this.blockEdit.isEditing();
    // Spec: INV-67 (6).
    // Summary: The value shall be true when the selection is in one inline range.
    const canFormat = isEditing && this.blockEdit.canFormatSelection();
    const isInTableSource = isEditing && this.blockEdit.isEditingTable();
    const cell = this.blockEdit.cellState(); // Summary: The value shall be null unless a cell is open.
    const isLinkMenuOpen = isEditing && this.palette.openPopoverKey() === "format";
    return {
      bold: canFormat,
      italic: canFormat,
      textColor: canFormat,
      // Spec: INV-69, INV-51.
      // Why: Lexing the inline range costs time, so it runs only while the format popover is open, and it is off while a read of the clipboard waits (one at a time).
      linkPaste: isLinkMenuOpen && !this._isReadingClipboard && this.blockEdit.canPasteLink(),
      linkRemove: isLinkMenuOpen && this.blockEdit.canRemoveLink(),
      // Spec: INV-51.
      // Why: The place of inline math is lexed only while the format popover is open, as the links.
      insertInlineMath: isLinkMenuOpen && this.blockEdit.canInsertInlineMath(),
      format: isEditing,
      insertTable: cell === null, // Why: No insert while a cell is open (W7).
      insertMermaid: cell === null,
      insertMathBox: cell === null,
      undo: this.orchestrator.canUndo() || this.blockEdit.hasUncommittedChange(), // Spec: INV-48.
      insertRow: isInTableSource || cell !== null,
      insertColumn: isInTableSource || cell !== null,
      rowDelete: cell !== null && cell.row > 0,
      columnDelete: cell !== null && cell.columns > 1,
      tableOptions: cell !== null,
      alignment: cell ? cell.alignment : null,
    };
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
    if (!this.documents.isSaving() && !this.codeEdit?.isSaving()) return false;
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

  /** @purity non-pure */
  _toast(message: string) {
    showToast(message, CONFIG.codeView.toastDurationMs);
  }

  /**
   * Spec: INV-108, INV-26.
   * Why: The save dialog ended with AbortError (a cancel, or a save the browser did not write), so the toast offers the same file as a download, and its button press starts it (still unsaved).
   * @purity non-pure
   */
  _offerDownload(offer: { fileName: string; start: () => void }) {
    const messages = CONFIG.messages.edit;
    /** @purity non-pure */
    const download = this.turn.entry(() => {
      offer.start();
      this._toast(messages.downloadStarted(offer.fileName));
    });
    showActionToast(messages.saveAborted, messages.saveAbortedDownload, download, CONFIG.edit.saveAbortedToastMs);
  }

  /**
   * Spec: INV-80, INV-56, 11-c.
   * Summary: Before a replace, the host shall commit the open block editor or cell (11-c searchReplaceRequested) and take in #editor's unrendered changes, as for a save (INV-56 asks first).
   * @purity non-pure
   */
  _findHost() {
    return {
      turn: this.turn,
      /** @purity non-pure */
      beforeReplace: this.turn.entry((then: () => void, failed?: WorkFailed) => {
        if (!this.topEditor.confirmTypedText()) return false;
        this.blockEdit.dispatch("searchReplaceRequested", null, () => this._takeTypedTextThen(then), failed);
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
      isEditOpen: () => this.blockEdit.isEditing(),
      returnToEdit: () => this.blockEdit.focusOpenEdit(),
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
      showPalette: (failed: () => void) => this._movePalette(true, { failed }),
      /** @purity non-pure */
      hidePalette: (failed: () => void) => {
        this._endClipboardWait(); // Summary: On Esc, Clear and the code view, this shall end the wait (11-c hidePalette).
        this._movePalette(false, { failed });
      },
      // Spec: INV-108 (4).
      // Summary: A press on the toast with [Download] shall not count as outside either.
      isPaletteNode: (node: EventTarget | null) => this.palette.contains(node as Node | null) || isInActionToast(node as Node | null),
      spelling: this._spelling, // Spec: INV-114.
      renderFromEditor: () => this.topEditor.renderFirst(),
      // Spec: INV-51.
      // Summary: While typing, the host shall update the button states once per frame.
      onEditorInput: () => this._refreshDirtyMark({ deferButtonStates: true }),
      onEditStateChanged: () => this._refreshDirtyMark(),
      showToast: (message: string) => this._toast(message),
      isApple: this._isApple, // Summary: isApple shall give the cell's Redo keys (TableCellEditor) and the bar's tooltips (INV-14).
      writeClipboardNow: (text: string, copyEvent?: ClipboardEvent | null) => this._writeClipboardNow(text, copyEvent), // Summary: The host shall write a block range's source with it (INV-74).
      writeClipboardLater: (text: string) => this._writeClipboardLater(text),
    };
  }

  /**
   * @purity non-pure
   */
  _paletteHost() {
    return {
      turn: this.turn,
      runCommand: (command: string, arg?: string) => this._runPaletteCommand(command, arg),
      // Spec: INV-51.
      // Summary: While their popover is open, and only then, the host shall work out the link buttons' states.
      /** @purity non-pure */
      onPopoverOpened: (key: string) => {
        if (key === "format") this._updatePaletteStates();
      },
    };
  }

  /** @purity non-pure */
  _runPaletteCommand(command: string, arg?: string) {
    switch (command) {
      case "save":
        this.requestSave();
        break;
      case "saveAs":
        this.requestSaveAs();
        break;
      case "bold":
      case "italic":
        this._formatInBlock({ kind: command === "bold" ? "strong" : "em" }); // Spec: INV-67.
        break;
      case "textColor":
        // Spec: INV-66.
        // Summary: The source shall get the light value, and "none" removes the color.
        this._formatInBlock({ kind: "color", value: (CONFIG.edit.textColors as Record<string, { light: string } | undefined>)[arg as string]?.light ?? null });
        break;
      case "linkPaste":
        void this._pasteLinkFromClipboard(); // Summary: The palette shall start it in the button's pointerup (INV-69).
        break;
      case "linkRemove":
        if (this.blockEdit.removeLink()) this._refreshDirtyMark();
        // Why: As the formats (owner ruling Q-f), a huge block's button is on without checking.
        else if (this.blockEdit.isHugeBlock()) this._toast(CONFIG.messages.edit.linkNotRemovable);
        break;
      case "insertRow":
        if (this.blockEdit.isEditingCell()) this._tableOperation({ kind: "insertRow" });
        else this._editInBlock((range) => MarkdownTextOps.insertTableRow(range.text, range.selStart));
        break;
      case "insertColumn":
        if (this.blockEdit.isEditingCell()) this._tableOperation({ kind: "insertColumn" });
        else this._editInBlock((range) => MarkdownTextOps.insertTableColumn(range.text, range.selStart));
        break;
      case "rowDelete":
        this._tableOperation({ kind: "deleteRow" });
        break;
      case "columnDelete":
        this._tableOperation({ kind: "deleteColumn" });
        break;
      case "alignColumn":
        this._tableOperation({ kind: "align", value: arg });
        break;
      case "undo":
        if (this.codeEdit?.isEditing()) this.codeEdit.undo(); // Spec: INV-88.
        else this.blockEdit.dispatch("undoRequested"); // Spec: INV-48, 11-c.
        this._refreshDirtyMark();
        break;
      case "redo": // Why: NE-2: the code editor's palette only.
        if (this.codeEdit?.isEditing()) this.codeEdit.redo();
        this._refreshDirtyMark();
        break;
      case "find":
        this.documentFind?.open();
        break;
      case "insertTable":
        this._insertBlock(CONFIG.edit.tableTemplate, "cell");
        break;
      case "insertMermaid":
        this._insertBlock((CONFIG.edit.mermaidSamples as Record<string, string>)[arg as string], "source");
        break;
      case "insertInlineMath":
        // Spec: INV-52.
        // Summary: The host shall change nothing unless the result reads as the math and as before.
        if (this.blockEdit.insertInlineMath(CONFIG.edit.inlineMathTemplate)) this._refreshDirtyMark();
        else this._toast(CONFIG.messages.edit.mathNotInsertable);
        break;
      case "insertMathBox":
        this._insertBlock(CONFIG.edit.mathBoxesTemplate, "none");
        break;
      default:
        break;
    }
  }

  /**
   * Spec: INV-65, 11-c.
   * Summary: The method shall work only while a cell is open (tableOperationRequested).
   * @purity non-pure
   */
  _tableOperation(op: TableOperation) {
    if (!this.blockEdit.isEditingCell()) return;
    this.blockEdit.dispatch("tableOperationRequested", { op });
    this._refreshDirtyMark();
  }

  /**
   * Spec: INV-52.
   * Summary: The method shall change the editor without a commit, where edit(range) returns a TextEdit, or null for no change.
   * @purity non-pure
   */
  _editInBlock(
    edit: (range: TextEdit) => Parameters<BlockEditController["applyTextEdit"]>[0] | null,
  ) {
    const range = this.blockEdit.getSelectionRange();
    const next = range ? edit(range) : null;
    if (!next) return;
    this.blockEdit.applyTextEdit(next);
    this._refreshDirtyMark();
  }

  /**
   * Spec: INV-52.
   * Summary: The method shall change the editor without a commit.
   * @purity non-pure
   */
  _formatInBlock(op: { kind: "color" | "em" | "strong"; value?: string | null }) {
    if (this.blockEdit.formatSelection(op)) this._refreshDirtyMark();
    // Spec: INV-71.
    // Why: A huge block's buttons are on without checking, so a toast says why nothing changed (owner ruling Q-f).
    else if (this.blockEdit.isHugeBlock()) this._toast(CONFIG.messages.edit.formatNotApplicable);
  }

  /**
   * Spec: INV-69.
   * Why: The clipboard is read now, inside the button's pointerup, because the read needs user activation and the browser may ask for its permission.
   * Summary: The method shall note the target now (the open editor or cell, its selection and edit generation) and compare it when the read has ended, and for a changed target, a clipboard without a URL or a refused read change nothing and show a toast.
   * Why: One read at a time, so a press while one waits is ignored (the button is off meanwhile).
   * @purity non-pure
   */
  async _pasteLinkFromClipboard(): Promise<void> {
    if (this._isReadingClipboard) return;
    const target = this.blockEdit.linkTarget();
    if (!target) return;
    this._isReadingClipboard = true;
    const read = ++this._clipboardRead;
    this._updatePaletteStates();
    let found;
    try {
      found = await ClipboardLink.readUrlAndText(this._clipboard(), ClipboardLink.urlOptions());
    } finally {
      // Why: Only the latest read ends the wait, because an older one, given up when edit mode ended, may settle while a newer one waits.
      /** @purity non-pure */
      this.turn.run(() => {
        if (read !== this._clipboardRead) return;
        this._isReadingClipboard = false;
        if (this.palette.isShown()) this._updatePaletteStates();
      });
    }
    /** @purity non-pure */
    this.turn.run(() => {
      if (read !== this._clipboardRead) return; // Summary: A read that was given up shall end silently.
      if (!found) this._toast(CONFIG.messages.edit.noUrlInClipboard);
      else if (!UIController.isSameLinkTarget(target, this.blockEdit.linkTarget())) this._toast(CONFIG.messages.edit.linkTargetChanged);
      else if (this.blockEdit.pasteLink(found.url, found.text)) this._refreshDirtyMark();
      else this._toast(CONFIG.messages.edit.linkNotPastable); // Why: Owner ruling F-R2.
    });
  }

  /**
   * Spec: INV-69.
   * Summary: The method shall free Paste link from a read that never settles (a prompt not answered), whose late answer then changes nothing and shows nothing.
   * @purity non-pure
   */
  _endClipboardWait() {
    this._isReadingClipboard = false;
    this._clipboardRead++;
  }

  /** @purity pure */
  static isSameLinkTarget(
    a: ReturnType<BlockEditController["linkTarget"]>,
    b: ReturnType<BlockEditController["linkTarget"]>,
  ): boolean {
    if (!a || !b) return false;
    const keys = ["kind", "blockId", "row", "col", "generation", "start", "end"];
    return keys.every((k) => (a as Record<string, unknown>)[k] === (b as Record<string, unknown>)[k]);
  }

  /**
   * Spec: INV-52, 11-c.
   * Summary: opens shall tell what is opened after the render, which is a table's first cell ("cell"), the Mermaid block's source ("source") or nothing ("none", the math boxes).
   * @purity non-pure
   */
  _insertBlock(blockText: string, opens: "cell" | "source" | "none") {
    if (this.blockEdit.isEditingCell()) return; // Why: No insert while a cell is open (W7).
    this.blockEdit.dispatch("blockInsertRequested", { kind: "insert", raw: blockText, opens });
    this._refreshDirtyMark();
  }

  // Section: Save (11-e, 5.14.7)

  /**
   * Spec: INV-33, INV-90.
   * Summary: The method shall overwrite the file (Save as without a target) and in the code view save the code document, with the steps up to the use case call run synchronously in the press handler.
   * @returns settles when the outcome is shown
   * @purity non-pure
   */
  requestSave(): Promise<void> {
    if (this._isCodeDocumentShown()) return (this.codeEdit as CodeEditController).save();
    return this._startSave("saveRequested");
  }

  /** @purity non-pure */
  requestSaveAs(): Promise<void> {
    if (this._isCodeDocumentShown()) return (this.codeEdit as CodeEditController).saveAs();
    return this._startSave("saveAsRequested");
  }

  /**
   * Spec: SC-27.
   * @purity semi-pure-mutable
   */
  _isCodeDocumentShown(): boolean {
    return this.orchestrator.isCodeViewActive() && this.codeEdit !== null;
  }

  /**
   * @purity non-pure
   */
  _codeEditHost() {
    return {
      turn: this.turn,
      toast: (message: string) => this._toast(message),
      offerDownload: (offer: { fileName: string; start: () => void }) => this._offerDownload(offer), // Spec: INV-108.
      confirmOverwrite: (facts: Parameters<UIController["confirmOverwrite"]>[0]) => this.confirmOverwrite(facts), // Spec: INV-111
      /** @purity non-pure */
      codeFileSaved: this.turn.entry((file: File, fileHandle: FileSystemFileHandle, languageChanged: boolean) => {
        let metadata = this.orchestrator.retargetCodeView(file, fileHandle);
        // Summary: The host shall color the view in the new name's language (the editor follows it itself).
        if (metadata && languageChanged && !(this.codeEdit as CodeEditController).isEditing()) {
          metadata = this.orchestrator.showCodeText((this.codeEdit as CodeEditController).shownText()) ?? metadata;
        }
        if (metadata) this._showCodeFileInfo(metadata);
        this._updateCodeTools("code");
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
        if (metadata && isEdited) this._showCodeFileInfo(metadata);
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
    /** @purity non-pure */
    const leaveEditing = () => {
      if (this.codeEdit?.isEditing()) this.codeEdit.toggleEdit(); // Spec: 11-h.
    };
    if (isEditing) this.palette.setMode("code");
    // Why: The code editor is gone also when the palette could not hide, so all but the palette follows; the next [Edit] starts the editor under it.
    this.turn.add(() => (isEditing ? this.palette.show(leaveEditing) : this.palette.hide()), follow, isEditing ? undefined : () => void follow());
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

  /**
   * Summary: The method shall ask, as the OverwriteConfirmPort, whether to overwrite a file that changed on disk ("changed") or that GRSMD can't read now ("unreadable").
   * Why: the save conflict modal shows the two file times and starts on Cancel; without it (a test host) a plain confirm with the same title and body asks.
   * Spec: INV-111 (1) (4).
   * @returns true: Overwrite
   * @purity non-pure
   */
  confirmOverwrite(
    facts: { reason: "changed" | "unreadable"; baselineTime: number | null; diskTime: number | null },
  ): Promise<boolean> {
    if (this._saveConflict) return this._saveConflict.ask(facts);
    const m = CONFIG.messages.edit.saveConflict;
    const unreadable = facts.reason === "unreadable";
    const lines = unreadable ? [m.unreadableTitle, m.unreadableBody] : [m.changedTitle, m.changedBody];
    return Promise.resolve(window.confirm(lines.join("\n")));
  }

  /**
   * Summary: The method shall return what the check on the return to the tab reads: the code document in the code view, else the Markdown document.
   * Spec: INV-112 (1).
   * @purity semi-pure-mutable
   */
  diskTarget(): DiskTarget | null {
    if (this.orchestrator.isCodeViewActive()) return this.codeEdit?.diskTarget() ?? null;
    return this.documents.diskTarget();
  }

  /**
   * Summary: The method shall tell that the file changed on disk, with a [Reload] button that reloads as the Reload button does, while the document is still the one the toast was shown for.
   * Why: Reload asks first when the document is unsaved (INV-21), so the button never drops edits silently; a press after another document opened, a save or a Reload does nothing, so the toast never reloads a document it was not about.
   * Spec: INV-112 (6).
   * @purity non-pure
   * @param target - the document the check found changed (DiskChangeNotice)
   */
  notifyDiskChanged(target: DiskTarget) {
    const m = CONFIG.messages.edit;
    /** @purity non-pure */
    const reload = this.turn.entry(() => {
      const now = this.diskTarget();
      if (!now || now.fileHandle !== target.fileHandle || now.baselineBytes !== target.baselineBytes) return;
      this.handleReload();
    });
    showActionToast(m.diskChanged, m.diskChangedReload, reload, CONFIG.edit.diskChangedToastMs);
  }

  /**
   * Spec: 11-e, INV-33.
   * Summary: The method shall run the steps up to the use case call of DocumentLifecycle.save synchronously in the press handler.
   * @purity non-pure
   */
  _startSave(event: "saveRequested" | "saveAsRequested"): Promise<void> {
    return this.documents.save(event, this._saveSteps());
  }

  /**
   * @purity non-pure
   */
  _saveSteps(): SaveSteps {
    return {
      // Spec: INV-56.
      // Summary: In step (0), when #editor is about to be taken in, Cancel shall start nothing.
      confirmStart: () => this.topEditor.confirmTypedText(),
      /** @purity non-pure */
      commitEdits: (event: "saveRequested" | "saveAsRequested", then: () => void, failed: WorkFailed) =>
        this.blockEdit.dispatch(event, null, () => this._takeTypedTextThen(then), failed),
      getBody: () => this.orchestrator.getBody(),
      getDocumentId: () => this.orchestrator.getDocumentId(),
      confirmer: this,
      // Summary: When the use case settles, the host shall show the outcome at once (11-e).
      /** @purity non-pure */
      onFinished: this.turn.entry((result: SaveResult) => {
        if (result.message) this._toast(result.message);
        if (result.downloadOffer) this._offerDownload(result.downloadOffer); // Spec: INV-108.
        this._refreshDirtyMark(); // Why: A save that failed committed the open edits before it, so the mark may be old then too.
      }),
    };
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
