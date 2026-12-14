import { CONFIG, FILE_SYSTEM_HANDLE_SUPPORTED } from "../config.js";
import { applyTheme, applySystemTheme, systemTheme, showToast, showActionToast, isInActionToast, nextFrame, shortcutLetter, isTypingTarget } from "../utils.js";
import { splitMarkdownWrapper, normalizeLineEndings, hasUtf8Bom } from "../textTransforms.js";
import ModalController from "./ModalController.js";
import MarkdownTextOps from "./MarkdownTextOps.js";
import ClipboardLink from "./ClipboardLink.js";
import { dropHandlePromise, isOtherField, pasteStartsDocument } from "../earlyInput.js";
import { hasCodeOutline, buildCodeOutline } from "../codeOutline.js";
import FileRefusal from "./FileRefusal.js";
import { checkFileToOpen, checkTextToOpen } from "../fileOpenChecks.js";
import { countHiddenRuns } from "../hiddenChars.js";

/**
 * @typedef {import("./RendererOrchestrator.js").default} RendererOrchestrator
 * @typedef {import("./ApplicationState.js").default} ApplicationState
 * @typedef {import("./SmoothScrollEngine.js").default} SmoothScrollEngine
 * @typedef {import("./SourceFileRenderer.js").CodeViewMeta} CodeViewMeta
 * @typedef {import("./MarkdownBlockModel.js").default} MarkdownBlockModel
 * @typedef {import("./CodeEditController.js").default} CodeEditController
 * @typedef {import("./EditPalette.js").default} EditPalette
 * @typedef {import("./BlockEditController.js").default} BlockEditController
 * @typedef {import("./DocumentSearch.js").default} DocumentSearch
 * @typedef {import("./SpellPanel.js").default} SpellPanel
 * @typedef {import("./CodeCommandPalette.js").default} CodeCommandPalette
 * @typedef {import("./DocumentIndex.js").default} DocumentIndex
 * @typedef {import("./DocumentLifecycle.js").default} DocumentLifecycle
 * @typedef {import("./SaveConflictDialog.js").default} SaveConflictDialog
 */

/**
 * Summary: the elements of index.html that UIController wires (main.js looks them up).
 * @typedef {object} UIElements
 * @property {HTMLTextAreaElement} editor
 * @property {HTMLElement} fileInfo
 * @property {HTMLElement} keyHint
 * @property {HTMLElement} preview
 * @property {HTMLButtonElement} indexBtn
 * @property {HTMLElement} indexPanel
 * @property {HTMLElement} sidePanels
 * @property {HTMLButtonElement} searchBtn
 * @property {HTMLButtonElement} spellBtn
 * @property {HTMLButtonElement} commandsBtn
 * @property {HTMLButtonElement} renderLightBtn
 * @property {HTMLButtonElement} renderDarkBtn
 * @property {HTMLButtonElement} reloadBtn
 * @property {HTMLButtonElement} newTabBtn
 * @property {HTMLButtonElement} editBtn
 * @property {HTMLButtonElement} saveBtn
 * @property {HTMLButtonElement} clearBtn
 * @property {HTMLButtonElement} helpBtn
 * @property {HTMLElement} helpModal
 * @property {HTMLElement} guideModal
 * @property {HTMLElement} promptModal
 * @property {HTMLTextAreaElement} promptText
 * @property {HTMLButtonElement} copyPromptBtn
 */

/**
 * Summary: the spelling service main.js shares between the window and the block editor.
 * @typedef {object} SpellingService
 * @property {Set<string>} ignored
 * @property {(text: string) => ReturnType<import("./MarkdownRenderer.js").default["lexFull"]>} lex
 * @property {() => import("../spellCheck.js").SpellDictionary|null} peek
 * @property {() => Promise<import("../spellCheck.js").SpellDictionary>} load
 */

/**
 * Summary: the in-place editing parts main.js composes for UIController.
 * @typedef {object} UIServices
 * @property {DocumentLifecycle} documents
 * @property {SaveConflictDialog} [saveConflict]
 * @property {DocumentIndex} [documentIndex]
 * @property {boolean} [isApple]
 * @property {Clipboard|null} [clipboard]
 * @property {SpellingService} [spelling]
 * @property {(host: ReturnType<UIController["_paletteHost"]>) => EditPalette} createPalette
 * @property {(host: ReturnType<UIController["_blockEditHost"]>) => BlockEditController} createBlockEdit
 * @property {(host: ReturnType<UIController["_searchHost"]>) => DocumentSearch} [createSearch]
 * @property {(host: ReturnType<UIController["_spellHost"]>) => SpellPanel} [createSpell]
 * @property {(host: ReturnType<UIController["_codeEditHost"]>) => CodeEditController} [createCodeEdit]
 * @property {(host: {runCommand: (command: string) => void}) => CodeCommandPalette} [createCodeCommands]
 */

/**
 * An Undo or Redo of the browser's editing history.
 * @purity pure
 * @param {InputEvent} e
 * @returns {boolean}
 */
function isHistoryInput(e) {
  return e.inputType === "historyUndo" || e.inputType === "historyRedo";
}

/**
 * A shortcut that is taken and does nothing (INV-58 outside the Markdown view).
 * @purity pure
 */
function noAction() {}

/**
 * A text entry other than the block editor (INV-59 (a)): an input, a
 * textarea, a select or a contenteditable element.
 * @purity semi-pure-mutable
 * @param {Element|null} el
 * @returns {boolean}
 */
function isTextEntry(el) {
  if (!el) return false;
  return el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || /** @type {HTMLElement} */ (el).isContentEditable === true;
}

/**
 * What [Light] / [Dark] / l / d does in each view (Sect 5.8, spec 5.14.1):
 * "theme" (code view: CSS only), "editorIntoDocument" (markdown view: the
 * same document, line endings normalized, no wrapper split, ruling T33) or
 * "newDocument" (initial state: normalize, then split the wrapper).
 * @purity pure
 * @param {boolean} isCodeView
 * @param {boolean} isPreRender
 * @returns {"theme"|"editorIntoDocument"|"newDocument"}
 */
export function renderRouteFor(isCodeView, isPreRender) {
  if (isCodeView) return "theme";
  return isPreRender ? "newDocument" : "editorIntoDocument";
}

// The one-key shortcuts of setupKeyboard (5.11) that wait until an inserted
// block's cell or source has opened (INV-52, owner ruling D5).
const ONE_KEY_SHORTCUTS = new Set(["i", "f", "l", "d", "r", "n", "c", "e", "p"]);

/**
 * Translates UI events into use-case calls.
 * Handles: render buttons, utility buttons, file drop (all files),
 * paste, keyboard shortcuts, modals, long-press.
 * Manages view mode UI chrome via setViewMode() and showKeyHint().
 */
export default class UIController {
  /**
   * @param {RendererOrchestrator} orchestrator
   * @param {ApplicationState} state
   * @param {UIElements} elements
   * @param {SmoothScrollEngine} scrollEngine
   * @param {UIServices} services - in-place editing parts (composed in main.js):
   *   documents (DocumentLifecycle), createPalette(host) -> EditPalette,
   *   createBlockEdit(host) -> BlockEditController, isApple (Cmd is the
   *   primary shortcut modifier, INV-14), clipboard (what the Paste link
   *   button reads, INV-69; navigator.clipboard when not given),
   *   documentIndex (DocumentIndex; optional), createSearch(host) ->
   *   DocumentSearch (optional), createCodeEdit(host) ->
   *   CodeEditController (the code document, SC-27; optional: without it
   *   the code view reads files as UTF-8 and does not save),
   *   createCodeCommands(host) -> CodeCommandPalette (INV-92; optional)
   * @purity non-pure
   */
  constructor(orchestrator, state, elements, scrollEngine, services) {
    this.orchestrator = orchestrator;
    this.state = state;
    this.elements = elements;
    this.scrollEngine = scrollEngine;
    this.longPressTimer = null;
    this.isLongPress = false;
    this._keyHintTimer = null;

    // Session, save target and save state (INV-55, 11-e)
    this.documents = services.documents;
    this._saveConflict = services.saveConflict ?? null; // Spec: INV-111: the SaveConflictDialog, or null (a plain confirm)
    this.documentIndex = services.documentIndex ?? null;
    this._isApple = Boolean(services.isApple);
    this._clipboard = "clipboard" in services ? () => services.clipboard : () => navigator.clipboard;
    this._editorChangedSinceRender = false; // INV-45
    this._paletteStatesPending = false; // a frame is asked for (INV-51)
    this._buttonStatesDeferred = false; // asked for inside an 11-c crossing (K-1)
    this._isReadingClipboard = false; // Paste link waits for the clipboard (INV-69)
    this._clipboardRead = 0; // the latest read: only it ends the wait
    this._clipboardTextWaiting = null; // a block range's source for the copy event execCommand fires (INV-74)
    this._copyEvent = null; // a copy event the browser started while blocks are selected (INV-74)
    this._baseTitle = document.title;
    this._lastPressPointerType = null; // the last press on the preview: a dblclick from it counts for the mouse only, not touch or a pen (AQ3, AQ13)
    this._isEditorHistoryStale = false; // #editor's undo history after a system write (5.7 (6))
    this._isEditorTextStale = false; // #editor not yet given the body after a large commit (INV-47)
    this._spelling = services.spelling ?? null; // Spec: INV-113, INV-114. The shared spelling service (main.js), or null.
    this.palette = services.createPalette(this._paletteHost());
    this.blockEdit = services.createBlockEdit(this._blockEditHost());
    this.documentSearch = services.createSearch ? services.createSearch(this._searchHost()) : null;
    this.spellPanel = services.createSpell ? services.createSpell(this._spellHost()) : null;
    this.codeEdit = services.createCodeEdit ? services.createCodeEdit(this._codeEditHost()) : null;
    this.codeCommands = services.createCodeCommands
      ? services.createCodeCommands({ runCommand: (command) => this.codeEdit?.fold(/** @type {"fold"|"unfold"} */ (command)) })
      : null;
    this.orchestrator.setModelChangedListener(this);

    this.setupEventListeners();
    this.setupModals();
    this.setupPromptText();

    // Initialize view: show affordance and set initial view mode
    this._showAffordance();
    this.setViewMode("unrendered");
  }

  /** @purity non-pure */
  setupEventListeners() {
    this.setupRenderButtons();
    this.setupUtilityButtons();
    this.setupHelpButton();
    this.setupPromptButton();
    this.setupFileDrop();
    this.setupAutoRenderOnPaste();
    this.setupKeyboard();
    this.setupBlockRangeCopy();
    this.setupTouchPasteAssist();
    this.setupEditorSync();
    this.setupDoubleClickGestures();
    this.setupUnloadGuard();
    // Apply OS color-scheme preference on first load
    applySystemTheme();
  }

  /**
   * Strip an optional ```markdown fenced wrapper that AI tools sometimes add.
   * Delegates to splitMarkdownWrapper (spec 5.13): both fences must match.
   * @param {string} rawText
   * @returns {string}
   * @purity pure
   */
  /**
   * @purity pure
   * @param {string} rawText
   * @returns {string}
   */
  preprocessInput(rawText) {
    return splitMarkdownWrapper(rawText).body;
  }

  // ---- View mode management ----

  /**
   * Set the application view mode and update UI chrome accordingly.
   * @param {'unrendered'|'markdown'|'code'} mode
   * @param {CodeViewMeta} [metadata] - required when mode is 'code'
   * @purity non-pure
   */
  setViewMode(mode, metadata) {
    // Set body class: view-unrendered / view-markdown / view-code
    document.body.classList.remove("view-unrendered", "view-markdown", "view-code");
    document.body.classList.add(`view-${mode}`);

    const fileInfo = this.elements.fileInfo;
    const editor = this.elements.editor;
    const affordance = document.getElementById("affordanceText");
    // OS-06 as revised by SC-27: the code view is editable with a code document
    this.elements.editBtn.disabled = mode === "code" && !this.codeEdit;
    // [Save] works where Ctrl+S does (INV-58, INV-105)
    if (this.elements.saveBtn) this.elements.saveBtn.disabled = mode === "unrendered" || (mode === "code" && !this.codeEdit);
    if (mode !== "code") this.codeEdit?.close(); // the code document goes with the code view (SC-27)
    this._updateCodeTools(mode);
    this.documentSearch?.setMode(mode);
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
   * The Index (INV-77; INV-91: the code view of a language with an outline)
   * and the command palette (INV-92: the code view of a JSON file) follow
   * the view and the code document's language.
   * @param {'unrendered'|'markdown'|'code'} mode
   * @purity non-pure
   */
  _updateCodeTools(mode) {
    const language = mode === "code" && this.codeEdit?.hasDocument() ? this.codeEdit.language() : null;
    const hasOutline = language !== null && hasCodeOutline(language);
    this.documentIndex?.setAvailable(mode === "markdown" || hasOutline);
    this.documentIndex?.setCodeOutline(hasOutline ? this._codeOutline() : null);
    this.codeCommands?.setAvailable(language === "json");
  }

  /**
   * The code outline the Index lists (INV-91): of the text shown (the
   * view's, with its folds, or the editor's); an entry goes to its line in
   * the editor (with the caret) or in the view.
   * @purity non-pure
   * @returns {{entries: () => ReturnType<typeof buildCodeOutline>, place: (line: number) => {element: HTMLElement, offset: number}|null, picked: (line: number) => void}}
   */
  _codeOutline() {
    return {
      entries: () => buildCodeOutline(/** @type {CodeEditController} */ (this.codeEdit).shownText(), /** @type {CodeEditController} */ (this.codeEdit).language()),
      /** @param {number} line */
      place: (line) => /** @type {CodeEditController} */ (this.codeEdit).editor?.linePlace(line) ?? null,
      /** @param {number} line */
      picked: (line) => /** @type {CodeEditController} */ (this.codeEdit).editor?.moveCaretToLine(line),
    };
  }

  /**
   * Show keyboard shortcut hints in #keyHint, then dismiss on
   * timeout (5s), keydown, scroll, or click.
   * @param {'unrendered'|'markdown'|'code'} mode
   * @purity non-pure
   */
  showKeyHint(mode) {
    const hint = this.elements.keyHint;
    if (!hint) return;
    // the fold keys of a Mac are Option+Left / Right (INV-92, NE-23)
    const key = mode === "code" && this._isApple ? "codeApple" : mode;
    const text = /** @type {Record<string, string|undefined>} */ (CONFIG.keyHints)[key];
    if (!text) {
      hint.style.display = "none";
      return;
    }
    // Clear any previous dismissal listeners
    this._clearKeyHintDismiss();

    hint.textContent = text;
    hint.style.opacity = "1";
    hint.style.display = "block";

    // The hint can be shown inside the handler of a click or key (a render
    // starts synchronously, INV-47). That same event still bubbles to
    // document, so it must not dismiss the hint (PRT-D01).
    const showingEvent = window.event;
    /**
     * @purity non-pure
     * @param {Event} [e]
     */
    const dismiss = (e) => {
      if (e && e === showingEvent) return;
      hint.style.opacity = "0";
      this._clearKeyHintDismiss();
    };

    this._keyHintTimer = setTimeout(dismiss, CONFIG.codeView.keyHintDurationMs);

    // No { once: true }: the showing event may reach a listener first.
    // _clearKeyHintDismiss removes them all.
    this._keyHintDismissHandler = dismiss;
    document.addEventListener("keydown", dismiss);
    this.elements.preview.addEventListener("scroll", dismiss);
    document.addEventListener("click", dismiss);
    document.addEventListener("touchmove", dismiss);
  }

  /**
   * Remove all keyHint dismissal listeners and clear timer.
   * @purity non-pure
   */
  _clearKeyHintDismiss() {
    clearTimeout(/** @type {number} */ (this._keyHintTimer));
    if (this._keyHintDismissHandler) {
      document.removeEventListener("keydown", this._keyHintDismissHandler);
      this.elements.preview.removeEventListener("scroll", this._keyHintDismissHandler);
      document.removeEventListener("click", this._keyHintDismissHandler);
      document.removeEventListener("touchmove", this._keyHintDismissHandler);
      this._keyHintDismissHandler = null;
    }
  }

  /**
   * Format CodeViewMeta into a display string for #fileInfo. With the code
   * document's encoding, BOM and line ending mode (INV-89) the second line
   * shows them too.
   * @param {(CodeViewMeta & {encoding?: string, bom?: boolean, lineEndingMode?: string})|undefined} metadata
   * @returns {string}
   * @purity semi-pure-immutable
   */
  _formatFileInfo(metadata) {
    if (!metadata) return "";
    const { fileName, fileSize, lineCount, updatedAtStr, encoding } = metadata;
    const text = CONFIG.messages.fileInfo;
    const sizeStr = text.size((fileSize / 1024).toFixed(2));
    const linesStr = text.lines(lineCount.toLocaleString());
    let second = text.updated(updatedAtStr);
    if (encoding) {
      const name = /** @type {Record<string, string>} */ (CONFIG.messages.codeEdit.encodingNames)[encoding] ?? encoding;
      second += `  |  ${text.encoding(name, metadata.bom)}  |  ${/** @type {Record<string, string>} */ (text.lineEndings)[/** @type {string} */ (metadata.lineEndingMode)]}`;
    }
    return `${fileName}  |  ${linesStr}  |  ${sizeStr}\n${second}`;
  }

  /**
   * #fileInfo of the code view: the file, and the code document's encoding
   * and line endings (INV-89).
   * @param {CodeViewMeta|undefined} metadata
   * @purity non-pure
   */
  _showCodeFileInfo(metadata) {
    if (!this.elements.fileInfo) return;
    const codeInfo = metadata ? this.codeEdit?.fileInfo() : null;
    this.elements.fileInfo.textContent = this._formatFileInfo(codeInfo ? { .../** @type {CodeViewMeta} */ (metadata), ...codeInfo } : metadata);
  }

  // ---- Affordance management ----

  /**
   * Show affordance text in #preview. Called during initialization
   * and on clear to display the initial state hint.
   * @purity non-pure
   */
  _showAffordance() {
    let el = /** @type {HTMLElement|null} */ (this.elements.preview.querySelector("#affordanceText"));
    if (!el) {
      el = document.createElement("div");
      el.id = "affordanceText";
      this.elements.preview.appendChild(el);
    }
    const msg = CONFIG.messages.startScreen;
    // FS-16: Pad with whitespace lines so iOS Safari has rendered content
    // to register click events across the entire preview area.
    const pad = "\n" + " \n".repeat(50);
    el.textContent = msg + pad;
    el.style.display = "block";
  }

  // ---- Event setup ----

  /**
   * FS-16: Touch paste assist.
   * In pre-render state with empty editor, touching/clicking #preview
   * focuses the editor so the user can long-press to paste on iOS.
   * @purity non-pure
   */
  setupTouchPasteAssist() {
    const preview = this.elements.preview;
    const editor = this.elements.editor;

    /** @purity non-pure */
    preview.addEventListener("click", (e) => {
      if (!this.orchestrator.isPreRenderState()) return;
      if (editor.value.trim() !== "") return;
      editor.focus();
    });
  }

  /** @purity non-pure */
  setupRenderButtons() {
    /** @purity non-pure */
    this.elements.renderLightBtn.addEventListener("click", async () => {
      await this.handleRender("light");
    });
    /** @purity non-pure */
    this.elements.renderDarkBtn.addEventListener("click", async () => {
      await this.handleRender("dark");
    });
  }

  /** @purity non-pure */
  setupUtilityButtons() {
    /** @purity non-pure */
    this.elements.reloadBtn.addEventListener("click", async () => {
      await this.handleReload();
    });
    /** @purity non-pure */
    this.elements.newTabBtn.addEventListener("click", () => {
      window.open(window.location.href, "_blank");
    });
    /** @purity non-pure */
    this.elements.clearBtn.addEventListener("click", () => {
      this.doClear();
    });
    /** @purity non-pure */
    this.elements.editBtn.addEventListener("click", () => {
      this.toggleEditPalette();
    });
    const saveBtn = this.elements.saveBtn;
    if (saveBtn) {
      // the tooltip says Ctrl+V only when there is a path to paste (INV-105)
      /** @purity non-pure */
      const retitle = () => {
        saveBtn.title = this._saveButtonTitle();
      };
      /** @purity non-pure */
      saveBtn.addEventListener("click", () => {
        // a save gives the document its file: the pointer may still be over the button
        void this.saveFromButton().finally(retitle);
      });
      saveBtn.addEventListener("pointerenter", retitle);
      saveBtn.addEventListener("focus", retitle);
      retitle();
    }
  }

  /**
   * [Save] (INV-105): the same as Ctrl+S. When GRSMD knows the file's full
   * path (the launcher opened it) and the save will ask where, the path
   * goes to the clipboard first, inside the press, so that it can be pasted
   * as the file name with Ctrl+V.
   * @returns {Promise<void>}
   * @purity non-pure
   */
  saveFromButton() {
    if (this.orchestrator.isPreRenderState()) return Promise.resolve();
    if (this.orchestrator.isCodeViewActive() && !this.codeEdit) return Promise.resolve();
    const path = this._savePathToOffer();
    if (path && !this._writeClipboardNow(path)) void this._writeClipboardLater(path);
    return this.requestSave();
  }

  /**
   * The path [Save] puts on the clipboard, or null (INV-105).
   * @purity semi-pure-mutable
   * @returns {string|null}
   */
  _savePathToOffer() {
    if (this._isCodeDocumentShown()) return /** @type {CodeEditController} */ (this.codeEdit).pathToOffer;
    if (this.orchestrator.isPreRenderState() || this.orchestrator.isCodeViewActive()) return null;
    return this.documents.pathToOffer;
  }

  /**
   * The tooltip of [Save] (INV-105).
   * @purity semi-pure-mutable
   * @returns {string}
   */
  _saveButtonTitle() {
    const labels = CONFIG.messages.saveButton;
    const mod = this._isApple ? CONFIG.messages.palette.modifier.apple : CONFIG.messages.palette.modifier.other;
    if (!this._savePathToOffer()) return labels.title(mod);
    return this.documents.savesByDownload ? labels.titleWithPathDownload(mod) : labels.titleWithPath(mod);
  }

  /**
   * Dispatch render / theme switch based on current view state (Sect 5.8).
   * - Code view: CSS-only toggle (no DOM rebuild).
   * - Markdown view: the #editor text into the same document (an open block
   *   editor is committed first; no unsaved confirm, INV-45; an empty
   *   #editor over a non-empty document asks first, INV-56).
   * - Initial state with editor content: a new document.
   * @param {'light'|'dark'} theme
   * @purity non-pure
   */
  async handleRender(theme) {
    const route = renderRouteFor(
      this.orchestrator.isCodeViewActive(),
      this.orchestrator.isPreRenderState(),
    );
    if (route === "theme") {
      // Code view: hljs uses CSS classes, so just toggle body.dark
      applyTheme(theme);
      this.state.setTheme(theme);
    } else if (route === "editorIntoDocument") {
      if (!this._confirmEditorIntoDocument()) return;
      await this._renderEditorIntoDocument(theme);
    } else {
      await this._startPastedDocument(this.elements.editor.value, theme);
    }
  }

  /**
   * Reload the current file (Sect 5.8, INV-21 Reload order, INV-55).
   * - Code view: reload via sourceFileRenderer.
   * - Markdown view: read the file from the save target first, then check
   *   saving and unsaved changes, then replace the document synchronously.
   * - Initial state: no-op.
   * @purity non-pure
   */
  async handleReload() {
    if (this.orchestrator.isPreRenderState()) return;
    const theme = this.state.currentTheme;
    if (this.orchestrator.isCodeViewActive()) {
      await this._reloadCodeView(theme);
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
      // the same open checks as a drop (INV-18): by name and size before
      // the read, U+0000 after it; a refusal changes nothing
      loaded = await this.documents.readFile(target, checkFileToOpen);
      checkTextToOpen(loaded.text);
    } catch (error) {
      if (!this._alertRefusal(error)) this._toast(CONFIG.messages.edit.reloadFailed);
      return;
    }
    // One synchronous step from here: nothing can change the document
    // between the stale check, the questions and the replace.
    if (this.documents.isStale(target)) {
      this._toast(CONFIG.messages.edit.reloadCanceled);
      return;
    }
    if (this._rejectWhileSaving() || !this._confirmDiscardIfDirty()) return;
    this.blockEdit.dispatch("documentReplaced");
    this.documents.reload(loaded);
    await this._showOpenedSessionBody(theme, { isReload: true }); // Spec: INV-101 (3), INV-110 (1).
  }

  /**
   * Reload in the code view, in the order of a drop (INV-21): (2) read the
   * file in the encoding it was opened with (INV-89 (6);
   * CodeEditController.reloadReader) with the open checks of a drop
   * (INV-18 (8)), (3) refuse while saving, (4) ask when unsaved, then end
   * code edit mode and draw. A refusal, a read error or Cancel changes
   * nothing (edit mode goes on). The hidden characters are told as at open
   * (INV-101 (3)).
   * @param {'light'|'dark'} theme
   * @purity non-pure
   */
  async _reloadCodeView(theme) {
    const reader = this.codeEdit?.reloadReader() ?? null;
    /** @type {(file: File) => Promise<string>} */
    const decode = reader ? reader.readText : (file) => file.text();
    let text = /** @type {string|null} */ (null);
    let wasEditing = false;
    /**
     * @purity non-pure
     * @param {File} file
     */
    const readText = async (file) => {
      checkFileToOpen(file);
      const read = checkTextToOpen(await decode(file));
      // another document came while the file was read: this reload stops
      if (!this.orchestrator.isCodeViewActive() || (reader && !reader.isCurrent())) return null;
      if (this._rejectWhileSaving() || !this._confirmDiscardIfDirty()) return null;
      // edit mode ends now, without drawing the view: the reload draws it (SC-27, L5)
      wasEditing = this.codeEdit?.stopEditing() ?? false;
      text = read;
      return text;
    };
    let metadata;
    try {
      metadata = await this.orchestrator.reloadCodeView(theme, readText);
    } catch (error) {
      if (wasEditing) /** @type {CodeEditController} */ (this.codeEdit).showDocumentText(); // the editor left the view empty
      // refused: the alert of a drop; else the file could not be read (N4)
      if (!this._alertRefusal(error)) this._toast(CONFIG.messages.edit.reloadFailed);
      return;
    }
    if (!metadata) return;
    reader?.commit();
    this.setViewMode("code", metadata);
    this._refreshDirtyMark();
    this._announceHiddenChars(/** @type {string} */ (text));
  }

  /**
   * The alert of a file the open checks refused (INV-18), for a drop and a
   * Reload alike.
   * @param {unknown} error
   * @returns {boolean} whether error was such a refusal (and told)
   * @purity non-pure
   */
  _alertRefusal(error) {
    if (!(error instanceof FileRefusal)) return false;
    alert(CONFIG.fileDrop.messages[error.reason]);
    return true;
  }

  /**
   * Full clear: destroy view, clear editor, restore system theme,
   * set view mode to unrendered. Asks first when unsaved (INV-21).
   * @purity non-pure
   */
  doClear() {
    if (this._rejectWhileSaving() || !this._confirmDiscardIfDirty()) return;
    this._resetToInitial();
  }

  /**
   * Back to the initial state (the clear, without its questions).
   * @purity non-pure
   */
  _resetToInitial() {
    this.blockEdit.dispatch("documentCleared");
    this.documents.close();
    this._editorChangedSinceRender = false;
    this.scrollEngine.destroy();
    this.orchestrator.clear();
    this._setEditorText("");
    applySystemTheme();
    this._showAffordance();
    this.setViewMode("unrendered");
    this._refreshDirtyMark();
  }

  /**
   * Document-level drag-and-drop handler.
   * Routes by extension: .md -> Markdown Preview, all others -> Code View.
   * Follows CON-01: getAsFileSystemHandle() must be called synchronously
   * before the first await.
   * @purity non-pure
   */
  setupFileDrop() {
    /** @purity non-pure */
    document.addEventListener("dragover", (e) => {
      e.preventDefault();
      /** @type {DataTransfer} */ (e.dataTransfer).dropEffect = "copy";
    });

    /** @purity non-pure */
    document.addEventListener("drop", async (e) => {
      e.preventDefault();

      // CON-01: call synchronously before any await (the same rule as
      // before the core ran, earlyInput.js)
      const handlePromise = dropHandlePromise(/** @type {DataTransfer} */ (e.dataTransfer).items?.[0], FILE_SYSTEM_HANDLE_SUPPORTED);

      const file = /** @type {DataTransfer} */ (e.dataTransfer).files[0];
      if (!file) return;
      await this._handleDroppedFile(file, handlePromise);
    });
  }

  /**
   * INV-21 order: (2) classify and read, (3) refuse while saving, (4) ask
   * when unsaved, (5) replace synchronously right after the answer.
   * .md -> Markdown preview (new session and save target); other text ->
   * code view (a code document, decoded with the open dialog when needed,
   * INV-89).
   * @param {File} file
   * @param {Promise<FileSystemHandle|null>|null} handlePromise - taken before the first await (CON-01)
   * @param {string|null} [fullPath] - the file's full path, from the launcher
   *   only (INV-105); kept with the document for [Save]
   * @purity non-pure
   */
  async _handleDroppedFile(file, handlePromise, fullPath = null) {
    let kind;
    let text;
    let hasBom = false;
    let fileBytes = null;
    let codeDocument = null;
    // INV-18, owner ruling AQ11: size and type before the read, U+0000 in
    // the decoded text, all before any question; a refusal changes nothing
    // on the screen (Reload runs the same checks)
    try {
      kind = checkFileToOpen(file);
      if (kind === "markdown") {
        // Why: the bytes read are the baseline of the check before a save (INV-111); the text is decoded from them as File.text() does (UTF-8, the BOM dropped).
        fileBytes = new Uint8Array(await file.arrayBuffer());
        hasBom = hasUtf8Bom(fileBytes.slice(0, 3));
        text = checkTextToOpen(new TextDecoder("utf-8").decode(fileBytes));
      } else if (this.codeEdit) {
        // INV-89: decoded here; the open dialog asks when it is not UTF-8
        // or mixes line endings. Cancel: nothing changes. A text with
        // U+0000 is refused (FileRefusal) before the dialog (INV-18).
        codeDocument = await this.codeEdit.read(file);
        if (!codeDocument) return;
      } else {
        text = checkTextToOpen(await file.text()); // no code document: shown as UTF-8
      }
    } catch (error) {
      if (!this._alertRefusal(error)) alert(CONFIG.fileDrop.messages.readError);
      return;
    }
    const fileHandle = /** @type {FileSystemFileHandle|null} */ (handlePromise ? await handlePromise : null);

    if (this._rejectWhileSaving() || !this._confirmDiscardIfDirty()) return;
    this.codeEdit?.close(); // the code document is replaced (SC-27)
    if (kind === "markdown") {
      this.blockEdit.dispatch("documentReplaced");
      this.documents.openFile(/** @type {string} */ (text), hasBom, file.lastModified, file.name, fileHandle, fullPath, fileBytes);
      this.orchestrator.resetExternalImageConsent(); // INV-43
      await this._showOpenedSessionBody(systemTheme());
      return;
    }
    this.blockEdit.dispatch("viewSwitchedToCode");
    this.documents.close();
    this._editorChangedSinceRender = false;
    this._setEditorText(""); // RTC2-07: clear editor before code view
    let rendering;
    if (codeDocument) {
      /** @type {CodeEditController} */ (this.codeEdit).opened(codeDocument, fileHandle, fullPath);
      rendering = this.orchestrator.renderCodeView(file, fileHandle, codeDocument.text);
    } else {
      rendering = this.orchestrator.renderCodeView(file, fileHandle, text);
    }
    this._refreshDirtyMark();
    let metadata;
    try {
      metadata = await rendering;
    } catch {
      // the file could not be read after all (release test N4): nothing is shown
      alert(CONFIG.fileDrop.messages.readError);
      this._resetToInitial();
      return;
    }
    // another document was opened while it read or waited for highlight.js
    // (INV-81 (3)): that one is shown
    if (!metadata) return;
    this.setViewMode("code", metadata);
    this.showKeyHint("code");
    this._announceHiddenChars(codeDocument ? codeDocument.text : /** @type {string} */ (text)); // INV-101 (3), after the view shows
  }

  /**
   * The last drop or paste made before the core ran (INV-81 (4), boot.js):
   * handled as if it came now, with the same rules (earlyInput.js; the file
   * handle was asked for inside the drop, CON-01).
   * @param {{kind: "drop", file: File, handlePromise: Promise<FileSystemHandle|null>|null, launchPath?: string|null}|{kind: "paste", text: string}} early
   * @returns {Promise<void>}
   * @purity non-pure
   */
  async receiveEarlyInput(early) {
    if (early.kind === "drop") {
      await this._handleDroppedFile(early.file, early.handlePromise, early.launchPath ?? null);
      return;
    }
    if (!this.orchestrator.isPreRenderState() || !pasteStartsDocument(this.elements.editor.value, early.text)) return;
    await this._startPastedDocument(early.text, systemTheme(), true);
  }

  /**
   * ModelChangedPort: the code view shown plain was colored when
   * highlight.js came (INV-81 (3)); the file info (name, size, lines,
   * date: no language) is written again.
   * @param {CodeViewMeta} metadata
   * @purity non-pure
   */
  onCodeViewRecolored(metadata) {
    this._showCodeFileInfo(metadata);
  }

  /**
   * Global paste handler: auto-render when in initial state and editor is empty.
   * @purity non-pure
   */
  setupAutoRenderOnPaste() {
    /** @purity non-pure */
    document.addEventListener("paste", async (e) => {
      if (isOtherField(e.target, this.elements.editor)) return;
      // Only auto-render from initial state with empty editor (earlyInput.js)
      if (!this.orchestrator.isPreRenderState()) return;
      const raw = /** @type {DataTransfer} */ (e.clipboardData).getData("text/plain");
      if (!pasteStartsDocument(this.elements.editor.value, raw)) return;
      e.preventDefault();
      await this._startPastedDocument(raw, systemTheme(), true);
    });
  }

  /**
   * Keyboard shortcuts (Sect 5.11).
   * Up/Down: smooth scroll (disabled in initial state).
   * l / d: render or reload with theme.
   * n: new tab.
   * c: clear.
   * @purity non-pure
   */
  setupKeyboard() {
    /** @purity non-pure */
    document.addEventListener("keydown", (e) => {
      // INV-14 (1): a key an editor, a cell or the palette already handled.
      if (e.defaultPrevented) return;
      // INV-14 (2): the primary-modifier shortcuts come before the guard.
      if (this._handlePrimaryShortcut(e)) return;
      // INV-14. The event target counts too: Esc in the block editor closes
      // it, so the focus has already left when the key reaches the document.
      if (isTypingTarget(document.activeElement) || isTypingTarget(/** @type {Element|null} */ (e.target))) return;
      if (this._handleCodeFoldKey(e)) return; // INV-92: before the modifier guard
      if (e.ctrlKey || e.metaKey || e.altKey) return; // INV-14: modifier guard
      // INV-52: until the inserted block's cell or source opens, a typed
      // letter is not a shortcut (owner ruling D5)
      if (this.blockEdit.isInsertPending() && ONE_KEY_SHORTCUTS.has(e.key)) return;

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
          e.preventDefault(); // the f is not typed into the search box
          this.documentSearch?.open();
          break;
        case "l":
          this.handleRender("light");
          break;
        case "d":
          this.handleRender("dark");
          break;
        case "r":
          this.handleReload();
          break;
        case "n":
          window.open(window.location.href, "_blank");
          break;
        case "c":
          this.doClear();
          break;
        case "e":
          // the code editor takes the focus at once: the e is not typed into it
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
          // Markdown view: take a block range away (INV-74), hide the palette,
          // or apply and close the open block editor when the focus is outside
          // it (5.11, 11-c escapePressed). A held Esc acts once: its repeats do
          // nothing (owner ruling Q-a).
          if (e.repeat) break;
          if (this.orchestrator.isPreRenderState()) break;
          // The order (owner rulings 2026-10-25): the block editor, the
          // popover, the block range and the palette (11-c), then Search,
          // then the Index. The code view: the command palette, then Search,
          // then the Index; its edit mode stays (left by e / [Edit], SC-27).
          if (this.codeCommands?.isShown()) this.codeCommands.hide();
          else if (this.palette.isShown() && !this.codeEdit?.isEditing()) this.blockEdit.dispatch("escapePressed");
          else if (this.documentSearch?.isShown()) this.documentSearch.hide();
          else if (this.spellPanel?.isShown()) this.spellPanel.hide(); // Spec: INV-113 (10). After Find, before the Index.
          else if (this.documentIndex?.isShown()) this.documentIndex.hide();
          break;
      }
    });

    /** @purity non-pure */
    document.addEventListener("keyup", (e) => {
      if (e.key === "ArrowUp" || e.key === "ArrowDown")
        this.scrollEngine.stopScroll();
    });
  }

  /**
   * INV-92: Ctrl+Left / Ctrl+Right (Apple: Option+Left / Option+Right)
   * outside a text entry in the code view of a JSON file fold / unfold one
   * level (in the view, or in the editor's text in edit mode). Otherwise
   * the key is not taken. A held key acts once.
   * @purity non-pure
   * @param {KeyboardEvent} e
   * @returns {boolean} true when the key was taken
   */
  _handleCodeFoldKey(e) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return false;
    const held = this._isApple ? e.altKey && !e.ctrlKey && !e.metaKey : e.ctrlKey && !e.altKey && !e.metaKey;
    if (!held || e.shiftKey || e.isComposing || !this._isCodeDocumentShown() || !/** @type {CodeEditController} */ (this.codeEdit).isJson()) return false;
    e.preventDefault();
    if (!e.repeat) /** @type {CodeEditController} */ (this.codeEdit).fold(e.key === "ArrowLeft" ? "fold" : "unfold");
    return true;
  }

  /**
   * p (INV-92, NE-13): the command palette of the code view; not JSON: a
   * toast says folding is for JSON files.
   * @purity non-pure
   */
  _toggleCodeCommands() {
    if (!this._isCodeDocumentShown()) return;
    if (!/** @type {CodeEditController} */ (this.codeEdit).isJson()) this._toast(CONFIG.messages.codeEdit.foldJsonOnly);
    else this.codeCommands?.toggle();
  }

  /**
   * INV-58 to INV-60. Returns true when the key was taken: its default is
   * stopped, and the function runs unless the key is a repeat (a held key
   * runs it once; owner ruling, 2026-10-21).
   * @purity non-pure
   * @param {KeyboardEvent} e
   * @returns {boolean}
   */
  _handlePrimaryShortcut(e) {
    const run = this._primaryShortcutAction(shortcutLetter(e, this._isApple), e);
    if (!run) return false;
    e.preventDefault();
    if (!e.repeat) run();
    return true;
  }

  /**
   * What a primary-modifier shortcut does here, or null when it is left to
   * the browser (INV-58 to INV-60).
   * @purity semi-pure-mutable
   * @param {string|null} letter
   * @param {KeyboardEvent} e
   * @returns {(() => void)|null}
   */
  _primaryShortcutAction(letter, e) {
    if (letter === "s") {
      // INV-58: taken in every view (owner ruling, 2026-10-21); it saves in
      // the Markdown view and the code view (INV-90), started inside the
      // keydown (INV-33).
      if (this.orchestrator.isPreRenderState()) return noAction;
      if (this.orchestrator.isCodeViewActive() && !this.codeEdit) return noAction;
      /** @purity non-pure */
      return () => (e.shiftKey ? this.requestSaveAs() : this.requestSave());
    }
    if (letter === "f" && !e.shiftKey) {
      // INV-80 (owner ruling S6): in edit mode the primary + F opens Search,
      // also from the block editor; elsewhere the browser's find stays.
      if (!this.palette.isShown() || !this.documentSearch) return null;
      return () => /** @type {DocumentSearch} */ (this.documentSearch).open();
    }
    const isRedo = (letter === "z" && e.shiftKey) || (letter === "y" && !e.shiftKey && !this._isApple);
    if ((letter === "z" && !e.shiftKey) || isRedo) {
      if (this.codeEdit?.isEditing()) {
        // INV-88: the code editor's own, also outside it (the editor takes
        // the keys typed in it); a text entry keeps the browser's
        if (isTextEntry(document.activeElement)) return null;
        /** @purity non-pure */
        return () => {
          if (isRedo) /** @type {CodeEditController} */ (this.codeEdit).redo();
          else /** @type {CodeEditController} */ (this.codeEdit).undo();
          this._refreshDirtyMark();
        };
      }
      // INV-59: edit mode only (ruling Q3). Redo (primary + Shift + Z, and
      // Ctrl+Y outside Apple platforms) goes by the same rules (owner ruling
      // D7), except in the block editor, where it is the browser's (ruling M5).
      if (!this.palette.isShown()) return null;
      const active = document.activeElement;
      if (this.blockEdit.isCellElement(active)) {
        // (c): in a cell Undo is always by unit (ruling Q2); the cell takes Redo itself
      } else if (this.blockEdit.isEditorElement(active)) {
        // (b) the browser's character Undo with a change; its Redo always
        // (the typing an Undo took back can come again; ruling M5, 2026-10-24)
        if (isRedo || this.blockEdit.hasUncommittedChange()) return null;
      } else if (active === this.elements.editor || isTextEntry(active)) {
        return null; // (a)
      }
      const event = isRedo ? "redoRequested" : "undoRequested";
      /** @purity non-pure */
      return () => {
        this.blockEdit.dispatch(event); // (c)
        this._refreshDirtyMark();
      };
    }
    if ((letter === "c" || letter === "x") && !e.shiftKey) {
      // INV-74 (owner rulings D3, D7): in edit mode with a block range, the
      // blocks' source; otherwise (and in a text entry) the browser's.
      if (!this.palette.isShown() || isTypingTarget(document.activeElement) || isTypingTarget(/** @type {Element|null} */ (e.target))) return null;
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
      // INV-60 (Shift not pressed): only while an editor is open. Not taken
      // from #editor or another text entry (the search box), as INV-59 (a).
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
   * Delete / Backspace (INV-74, owner ruling D8): in edit mode, with a
   * block range, its blocks go as one unit. Otherwise the key is the
   * browser's. The guards of setupKeyboard ran (no text entry, no Ctrl /
   * Meta / Alt); Shift is not such a modifier, so Shift+Delete deletes
   * too (owner ruling 2026-10-25). Not during IME composition. A held key
   * acts once.
   * @purity non-pure
   * @param {KeyboardEvent} e
   */
  _deleteBlockRange(e) {
    if (e.isComposing || e.keyCode === 229 || !this.palette.isShown()) return;
    const range = this.blockEdit.readBlockRange();
    if (!range) return;
    e.preventDefault();
    if (e.repeat) return;
    this.blockEdit.dispatch("blockRangeDeleteRequested", range);
    this._refreshDirtyMark();
  }

  /**
   * INV-74 (4), owner ruling 2026-10-25: while blocks are selected in edit
   * mode, every copy writes their source, also one that the browser starts
   * (the context menu, the callout of a phone, the Edit menu of a Mac).
   * Such a copy event goes through 11-c as the key's copy does, and its
   * own clipboardData is written. The copy event that writeClipboardNow
   * fires is given the text waiting for it. Nothing is read.
   * @purity non-pure
   */
  setupBlockRangeCopy() {
    /** @purity non-pure */
    document.addEventListener(
      "copy",
      (e) => {
        if (!e.clipboardData) return;
        if (this._clipboardTextWaiting !== null) {
          e.clipboardData.setData("text/plain", this._clipboardTextWaiting);
          e.preventDefault();
          this._clipboardTextWaiting = null; // written
          return;
        }
        if (e.defaultPrevented || !this.palette.isShown() || isTypingTarget(document.activeElement)) return;
        const range = this.blockEdit.readBlockRange();
        if (!range) return;
        this._copyEvent = e;
        try {
          this.blockEdit.dispatch("blockRangeCopyRequested", range);
        } finally {
          this._copyEvent = null;
        }
      },
      true,
    );
  }

  /**
   * BlockEditHost.writeClipboardNow (INV-74 (4)): text to the clipboard as
   * text/plain, inside the key, button or copy event handler. In a copy
   * event, into its clipboardData; else execCommand("copy") fires one,
   * which setupBlockRangeCopy gives the text (no permission, nothing read).
   * @purity non-pure
   * @param {string} text
   * @returns {boolean} true when written
   */
  _writeClipboardNow(text) {
    if (this._copyEvent) {
      /** @type {DataTransfer} */ (this._copyEvent.clipboardData).setData("text/plain", text);
      this._copyEvent.preventDefault();
      return true;
    }
    this._clipboardTextWaiting = text;
    try {
      if (typeof document.execCommand === "function") document.execCommand("copy");
    } catch {
      // refused: the text is still waiting, so it was not written
    }
    const isWritten = this._clipboardTextWaiting === null;
    this._clipboardTextWaiting = null;
    return isWritten;
  }

  /**
   * BlockEditHost.writeClipboardLater (INV-74 (4)): text to the clipboard
   * through navigator.clipboard.writeText (no read).
   * @purity non-pure
   * @param {string} text
   * @returns {Promise<boolean>} whether it was written
   */
  _writeClipboardLater(text) {
    const clipboard = this._clipboard();
    if (typeof clipboard?.writeText !== "function") return Promise.resolve(false);
    return clipboard.writeText(text).then(
      () => true,
      () => false,
    );
  }

  // ---- In-place editing (SC-22 to SC-24) ----

  /**
   * [Edit] / e (5.11, INV-31): toggle the palette in the markdown view; in
   * the initial state start an empty document (empty #editor) or render
   * #editor with the system theme first; in the code view its edit mode
   * (SC-27, INV-85; nothing without a code document).
   * @returns {Promise<void>}
   * @purity non-pure
   */
  async toggleEditPalette() {
    if (this.orchestrator.isCodeViewActive()) {
      this.codeEdit?.toggleEdit();
      return;
    }
    if (this.orchestrator.isPreRenderState()) {
      if (this.elements.editor.value.trim() === "") {
        await this._startEmptyDocument();
        return;
      }
      await this.handleRender(systemTheme());
      if (!this.orchestrator.isPreRenderState() && !this.palette.isShown()) this._showPalette();
      return;
    }
    if (this.palette.isShown()) this._hidePalette();
    else this._showPalette();
  }

  /**
   * ModelChangedPort (INV-47): a commit, insert or undo changed the model
   * inside the current event handler; #editor follows at once.
   * @param {{model: MarkdownBlockModel}} change
   * @purity non-pure
   */
  onModelChanged(change) {
    const body = change.model.toBody();
    if (body.length > CONFIG.edit.editorSyncMaxChars) {
      // Written before the user can use #editor (_syncEditorText); the
      // system reads the model meanwhile (_editorText).
      this._isEditorTextStale = true;
    } else {
      this._setEditorText(body);
    }
    this._editorChangedSinceRender = false;
    this._refreshDirtyMark();
    this.documentSearch?.refresh();
    this.spellPanel?.refresh();
  }

  /**
   * ModelChangedPort: the body could not be split into blocks, so it is
   * edited as one block (INV-41).
   * @purity non-pure
   */
  onBlockSplitFailed() {
    this._toast(CONFIG.messages.edit.blockSplitFailed);
  }

  /**
   * #editor input marks unrendered changes (5.7 (2), INV-45); a focus moving
   * into #editor commits an open block editor (5.7 (5), editorFocused).
   * The browser's Undo / Redo can act on #editor while the focus is elsewhere
   * (Chromium sends historyUndo to the last edited textarea): keep the block
   * editor's undo history away from #editor, so only an Undo / Redo typed in
   * #editor itself may change it, and only after the user's own input since
   * the last system write (5.7 (6)).
   * @purity non-pure
   */
  setupEditorSync() {
    /** @purity non-pure */
    this.elements.editor.addEventListener("beforeinput", (e) => {
      if (this._isEditorTextStale) {
        // Input without focus or drag (defensive): it would land in old text.
        e.preventDefault();
        this._syncEditorText();
        return;
      }
      if (!isHistoryInput(e)) return;
      if (document.activeElement !== this.elements.editor || this._isEditorHistoryStale) e.preventDefault();
    });
    /** @purity non-pure */
    this.elements.editor.addEventListener("dragenter", () => this._syncEditorText());
    /** @purity non-pure */
    this.elements.editor.addEventListener("input", (e) => {
      if (!isHistoryInput(e)) this._isEditorHistoryStale = false;
      this._editorChangedSinceRender = true;
      this._refreshDirtyMark();
    });
    /** @purity non-pure */
    this.elements.editor.addEventListener("focusin", () => {
      if (this.blockEdit.isEditing()) this.blockEdit.dispatch("editorFocused");
      this._syncEditorText(); // before the user can type (INV-47)
    });
    // Bold / Italic follow the editor's selection (5.15.5), once per frame
    // (INV-51). Capture also sees the event when it is fired at the textarea.
    /** @purity non-pure */
    document.addEventListener(
      "selectionchange",
      () => {
        if (this.palette.isShown()) this._schedulePaletteStates();
      },
      true,
    );
  }

  /**
   * A mouse double click on the preview: on the empty initial preview it
   * starts an empty document (INV-31); in the Markdown view outside edit
   * mode it enters edit mode and opens what was double-clicked (INV-57, 11-c
   * previewDoubleClicked). A touch or pen double tap does neither (owner
   * rulings AQ3, AQ13: the pen is as touch): the browser's default stays
   * (zooming is by pinch, IPD1), and touch or a pen enters edit mode with
   * [Edit], then a tap opens a block (INV-29). The browser's dblclick
   * carries no pointer type, so the last press on the preview decides.
   * @purity non-pure
   */
  setupDoubleClickGestures() {
    const preview = this.elements.preview;
    /** @purity non-pure */
    preview.addEventListener(
      "pointerdown",
      (e) => {
        this._lastPressPointerType = e.pointerType;
      },
      true,
    );
    /** @purity non-pure */
    preview.addEventListener("dblclick", (e) => {
      if (!this._isMouseDoubleClick()) return;
      this._handlePreviewDoubleClick(e);
    });
  }

  /**
   * The double click came from the mouse: the last press on the preview was
   * the mouse's, or there was none (a dblclick without Pointer Events counts
   * as the mouse's). Touch, a pen (AQ13) and an empty pointer type do not.
   * @purity semi-pure-mutable
   * @returns {boolean}
   */
  _isMouseDoubleClick() {
    const type = this._lastPressPointerType;
    return type === null || type === "mouse";
  }

  /**
   * A mouse double click on the preview: start an empty document (INV-31),
   * or 11-c previewDoubleClicked in the Markdown view (INV-57; only
   * browsingPreview has a cell for it).
   * @purity non-pure
   * @param {MouseEvent} e - the dblclick
   */
  _handlePreviewDoubleClick(e) {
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
   * INV-22: registered once; it asks only while the document is unsaved.
   * @purity non-pure
   */
  setupUnloadGuard() {
    /** @purity non-pure */
    window.addEventListener("beforeunload", (e) => {
      if (!this._isDocumentDirty()) return;
      e.preventDefault();
      e.returnValue = "";
    });
  }

  /**
   * @purity semi-pure-mutable
   * @returns {boolean}
   */
  _canStartEmptyDocument() {
    return this.orchestrator.isPreRenderState() && this.elements.editor.value.trim() === "";
  }

  /**
   * INV-31: a new empty document with the palette and the first block's editor.
   * @returns {Promise<void>}
   * @purity non-pure
   */
  _startEmptyDocument() {
    if (this._rejectWhileSaving()) return Promise.resolve();
    this.documents.startPasted("");
    this._setEditorText("");
    this._editorChangedSinceRender = false;
    this.setViewMode("markdown");
    this.showKeyHint("markdown");
    const opening = this.blockEdit.dispatch("emptyDocumentStarted");
    this._refreshDirtyMark();
    return opening ?? Promise.resolve();
  }

  /**
   * Initial state: a new document from pasted text or #editor. Line endings
   * are normalized before the wrapper is split (spec 5.14.1).
   * @param {string} rawText
   * @param {'light'|'dark'} theme
   * @param {boolean} [opened] - a paste opened it (INV-101: the hidden
   *   characters are told; not for [Light] / [Dark] of #editor)
   * @purity non-pure
   */
  async _startPastedDocument(rawText, theme, opened = false) {
    const body = this.preprocessInput(normalizeLineEndings(rawText));
    if (!body.trim() || this._rejectWhileSaving()) return;
    this.documents.startPasted(body);
    if (opened) await this._showOpenedSessionBody(theme);
    else await this._showSessionBody(theme);
  }

  /**
   * _showSessionBody for a document just opened (a dropped .md, a paste
   * that starts a document): when its full render is done and it is still
   * the document shown, its hidden characters are told (INV-101 (3)).
   * Reload comes here too (the file read again); [Light] / [Dark] does not.
   * @param {'light'|'dark'} theme
   * @param {{isReload?: boolean}} [options] - Spec: INV-110 (1). isReload: [Reload] read the text again
   * @purity non-pure
   */
  async _showOpenedSessionBody(theme, { isReload = false } = {}) {
    const session = this.documents.session;
    await this._showSessionBody(theme, { isReload });
    if (this.documents.session === session) this._announceHiddenChars(/** @type {NonNullable<typeof session>} */ (session).getBodyText());
  }

  /**
   * INV-101 (3): the toast with the number of hidden character runs in the
   * whole text of a document just opened, when there is one.
   * @param {string} text - the body, or the code file's text
   * @purity non-pure
   */
  _announceHiddenChars(text) {
    const count = countHiddenRuns(text);
    if (count > 0) this._toast(CONFIG.messages.hiddenChars.found(count));
  }

  /**
   * Markdown view: the #editor text becomes the document body. Only line
   * endings are normalized; the wrapper is not split again (ruling T33).
   * The session and its baseline stay (5.14.11).
   * @param {'light'|'dark'} theme
   * @purity non-pure
   */
  async _renderEditorIntoDocument(theme) {
    this.blockEdit.dispatch("fullRenderRequested"); // commits an open editor first
    const rendering = this._takeEditorIntoModel(theme);
    this.setViewMode("markdown");
    this.showKeyHint("markdown");
    await rendering;
  }

  /**
   * The #editor text becomes the model now (line endings normalized only,
   * ruling T33); the full render is queued. The mark drops here (T32).
   * @param {'light'|'dark'} theme
   * @returns {Promise<void>} the queued render
   * @purity non-pure
   */
  _takeEditorIntoModel(theme) {
    this.state.setMarkdownText(normalizeLineEndings(this._editorText()));
    this._editorChangedSinceRender = false;
    const rendering = this.orchestrator.reRender(theme);
    this._refreshDirtyMark();
    return rendering;
  }

  /**
   * INV-45: a block tap (or Undo / insert) found unrendered #editor changes.
   * @purity non-pure
   */
  _renderFromEditorFirst() {
    if (!this._confirmEditorIntoDocument()) return;
    this._renderEditorIntoDocument(this.state.currentTheme);
    this._toast(CONFIG.messages.edit.editorRenderedFirst);
  }

  /**
   * A system write to #editor. The browser's undo history of #editor no
   * longer matches its text, so #editor's own Undo / Redo waits until the
   * user types in #editor again (5.7 (6)).
   * @param {string} text
   * @purity non-pure
   */
  _setEditorText(text) {
    this.elements.editor.value = text;
    this._isEditorHistoryStale = true;
    this._isEditorTextStale = false;
  }

  /**
   * The text #editor stands for: the body while a large commit has not been
   * written into it yet (INV-47), else what it shows.
   * @purity semi-pure-mutable
   * @returns {string}
   */
  _editorText() {
    return this._isEditorTextStale ? this.orchestrator.getBody() : this.elements.editor.value;
  }

  /**
   * Write the body into #editor if a large commit left it stale (INV-47).
   * @purity non-pure
   */
  _syncEditorText() {
    if (this._isEditorTextStale) this._setEditorText(this.orchestrator.getBody());
  }

  /**
   * INV-56: an empty #editor (whitespace only) taken into a document that is
   * not empty would empty the document; ask first. Called before anything
   * changes. Cancel puts the document back into #editor (a value assignment:
   * no input event, so the mark stays down) and recomputes the unsaved mark;
   * the model, an open block editor and the save state stay as they were.
   * @returns {boolean} true to go on
   * @purity non-pure
   */
  _confirmEditorIntoDocument() {
    const isEditorBlank = this._editorText().trim() === "";
    const isDocumentBlank = this.orchestrator.getBody().trim() === "";
    if (!isEditorBlank || isDocumentBlank) return true;
    if (window.confirm(CONFIG.messages.edit.emptyEditorConfirm)) return true;
    this._setEditorText(this.orchestrator.getBody());
    this._editorChangedSinceRender = false;
    this._refreshDirtyMark();
    return false;
  }

  /**
   * Show the new session's body in #editor and queue its full render.
   * Everything up to the render runs synchronously (INV-21, INV-47).
   * @param {'light'|'dark'} theme
   * @param {{isReload?: boolean}} [options] - Spec: INV-110 (1). isReload: [Reload] read the text again
   * @purity non-pure
   */
  async _showSessionBody(theme, { isReload = false } = {}) {
    const body = /** @type {NonNullable<DocumentLifecycle["session"]>} */ (this.documents.session).getBodyText();
    this._setEditorText(body);
    this._editorChangedSinceRender = false;
    const rendering = this.orchestrator.loadMarkdown(body, theme, { isReload });
    this._refreshDirtyMark();
    this.setViewMode("markdown");
    this.showKeyHint("markdown");
    await rendering;
  }

  /**
   * @purity non-pure
   */
  _showPalette() {
    this.orchestrator.keepReadingPosition(() => this.palette.show());
    this.blockEdit.dispatch("paletteShown");
    this._setReplaceEnabled(true);
    this._refreshDirtyMark();
  }

  /**
   * Hide the palette; an open block editor is committed first (11-c).
   * @purity non-pure
   */
  _hidePalette() {
    this._endClipboardWait();
    this.blockEdit.dispatch("paletteHidden");
    this.orchestrator.keepReadingPosition(() => this.palette.hide());
    this._setReplaceEnabled(false);
  }

  /**
   * Summary: Find's Replace and the spelling suggestions work while the palette is shown (the edit mode) only.
   * Spec: INV-80 (5), INV-113 (7).
   * Why: the palette also shows and hides through the BlockEditHost (a double-click, an empty document, Esc,
   * Clear, the code view), not only through the [Edit] button; every way calls this.
   * @param {boolean} isEnabled
   * @purity non-pure
   */
  _setReplaceEnabled(isEnabled) {
    this.documentSearch?.setReplaceEnabled(isEnabled);
    this.spellPanel?.setReplaceEnabled(isEnabled);
  }

  /**
   * Unsaved (glossary, 11-e): a derived value, never stored.
   * @purity semi-pure-mutable
   * @param {boolean} [isCodeTyping] - the mark of a key typed in the code editor
   * @returns {boolean}
   */
  _isDocumentDirty(isCodeTyping = false) {
    // the code document (SC-27); while typing in it, not compared on each key (G10)
    if (this.codeEdit?.isDirty(isCodeTyping)) return true;
    if (!this.documents.hasSession()) return false;
    return (
      this.documents.isBodyChanged(this.orchestrator.getBody()) ||
      this.blockEdit.hasUncommittedChange() ||
      this._editorChangedSinceRender
    );
  }

  /**
   * Title prefix and palette status (INV-50). No file name in the title.
   * The button states follow now, or in the next frame (deferButtonStates).
   * @purity non-pure
   * @param {{deferButtonStates?: boolean, isCodeTyping?: boolean}} [options] -
   *   isCodeTyping: a key typed in the code editor (exact when typing stops)
   */
  _refreshDirtyMark(options = {}) {
    const dirty = this._isDocumentDirty(options.isCodeTyping);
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
    // Inside an 11-c crossing the open cell or editor is closed for a moment
    // (the next one opens later in it): the states would disable the openers
    // and close an open popover (K-1). They follow when it ends.
    if (this.blockEdit.isInTransition()) this._buttonStatesDeferred = true;
    else if (options.deferButtonStates) this._schedulePaletteStates();
    else this._updatePaletteStates();
  }

  /**
   * BlockEditHost.onTransitionEnded: the button states deferred during the
   * crossing (5.15.5, 11-f openerDisabled after it only).
   * @purity non-pure
   */
  _onTransitionEnded() {
    if (!this._buttonStatesDeferred) return;
    this._buttonStatesDeferred = false;
    this._updatePaletteStates();
  }

  /**
   * Enable or disable the palette buttons (5.15.5).
   * @purity non-pure
   */
  _updatePaletteStates() {
    this.palette.setButtonStates(this._paletteStates());
  }

  /**
   * _updatePaletteStates in the next frame, once for all the selection
   * changes before it (INV-51).
   * @purity non-pure
   */
  _schedulePaletteStates() {
    if (this._paletteStatesPending) return;
    this._paletteStatesPending = true;
    /** @purity non-pure */
    nextFrame(() => {
      this._paletteStatesPending = false;
      if (this.palette.isShown()) this._updatePaletteStates();
    });
  }

  /**
   * The 5.15.5 table (the keys of EditPalette.setButtonStates). Also the
   * condition of INV-60 for primary + B / I.
   * @purity semi-pure-mutable
   * @returns {Record<string, boolean|string|null>}
   */
  _paletteStates() {
    // the code editor's palette: Save, Save as, Undo, Redo and Search (INV-85, NE-2)
    if (this.codeEdit?.isEditing()) return { undo: this.codeEdit.canUndo(), redo: this.codeEdit.canRedo() };
    const isEditing = this.blockEdit.isEditing();
    // A selection in one inline range (INV-67 (6)).
    const canFormat = isEditing && this.blockEdit.canFormatSelection();
    const isInTableSource = isEditing && this.blockEdit.isEditingTable();
    const cell = this.blockEdit.cellState(); // null unless a cell is open
    const isLinkMenuOpen = isEditing && this.palette.openPopoverKey() === "format";
    return {
      bold: canFormat,
      italic: canFormat,
      textColor: canFormat,
      // INV-69: lexing the inline range, so only while the format popover is
      // open (INV-51); off while a read of the clipboard waits (one at a time)
      linkPaste: isLinkMenuOpen && !this._isReadingClipboard && this.blockEdit.canPasteLink(),
      linkRemove: isLinkMenuOpen && this.blockEdit.canRemoveLink(),
      // the place of inline math is lexed only while the format popover is open, as the links (INV-51)
      insertInlineMath: isLinkMenuOpen && this.blockEdit.canInsertInlineMath(),
      format: isEditing,
      insertTable: cell === null, // W7
      insertMermaid: cell === null,
      insertMathBox: cell === null, // as Mermaid (INV-52)
      undo: this.orchestrator.canUndo() || this.blockEdit.hasUncommittedChange(), // INV-48
      insertRow: isInTableSource || cell !== null,
      insertColumn: isInTableSource || cell !== null,
      rowDelete: cell !== null && cell.row > 0, // D2
      columnDelete: cell !== null && cell.columns > 1,
      tableOptions: cell !== null, // D3 / P4
      alignment: cell ? cell.alignment : null,
    };
  }

  /**
   * INV-21: ask before replacing an unsaved document.
   * @purity non-pure
   * @returns {boolean} true to go on
   */
  _confirmDiscardIfDirty() {
    return !this._isDocumentDirty() || window.confirm(CONFIG.messages.edit.unsavedConfirm);
  }

  /**
   * INV-54: a document is not rebuilt while a save is running.
   * @purity non-pure
   * @returns {boolean} true when refused
   */
  _rejectWhileSaving() {
    if (!this.documents.isSaving() && !this.codeEdit?.isSaving()) return false;
    this._toast(CONFIG.messages.edit.savingInProgress);
    return true;
  }

  /**
   * @purity non-pure
   * @param {string} message
   */
  _toast(message) {
    showToast(message, CONFIG.codeView.toastDurationMs);
  }

  /**
   * INV-108: the save dialog ended with AbortError (a cancel, or a save the
   * browser did not write). The toast offers the same file as a download;
   * its button press starts the download (INV-26: still unsaved).
   * @purity non-pure
   * @param {{fileName: string, start: () => void}} offer
   */
  _offerDownload(offer) {
    const messages = CONFIG.messages.edit;
    /** @purity non-pure */
    const download = () => {
      offer.start();
      this._toast(messages.downloadStarted(offer.fileName));
    };
    showActionToast(messages.saveAborted, messages.saveAbortedDownload, download, CONFIG.edit.saveAbortedToastMs);
  }

  /**
   * The port DocumentSearch calls back (INV-80). Before a replace, the open
   * block editor or cell is committed (11-c searchReplaceRequested) and #editor's
   * unrendered changes are taken in, as for a save (INV-56 asks first).
   * @purity non-pure
   */
  _searchHost() {
    return {
      /** @purity non-pure */
      beforeReplace: () => {
        if (this._editorChangedSinceRender && !this._confirmEditorIntoDocument()) return false;
        this.blockEdit.dispatch("searchReplaceRequested");
        if (this._editorChangedSinceRender) this._takeEditorIntoModel(this.state.currentTheme);
        return true;
      },
      /** @param {string} message */
      toast: (message) => this._toast(message),
    };
  }

  /**
   * Summary: the port SpellPanel calls back (INV-113): the commit before a replace is Find's (INV-80 (5)).
   * @purity non-pure
   */
  _spellHost() {
    return {
      beforeReplace: () => this._searchHost().beforeReplace(),
      spelling: /** @type {SpellingService} */ (this._spelling),
      onIgnoredChanged: () => this.blockEdit.refreshSpelling?.(),
    };
  }

  /**
   * BlockEditHost (the port BlockEditController calls back).
   * @purity non-pure
   */
  _blockEditHost() {
    return {
      /** @purity non-pure */
      showPalette: () => {
        this.orchestrator.keepReadingPosition(() => this.palette.show()); // Why: a double-click or an empty document shows it here
        this._setReplaceEnabled(true);
      },
      /** @purity non-pure */
      hidePalette: () => {
        this._endClipboardWait(); // Esc, Clear, the code view (11-c hidePalette)
        this.orchestrator.keepReadingPosition(() => this.palette.hide());
        this._setReplaceEnabled(false);
      },
      // INV-108 (4): a press on the toast with [Download] is not outside either
      /** @param {EventTarget|null} node */
      isPaletteNode: (node) => this.palette.contains(/** @type {Node|null} */ (node)) || isInActionToast(/** @type {Node|null} */ (node)),
      isEditorChangedSinceRender: () => this._editorChangedSinceRender,
      spelling: this._spelling, // Spec: INV-114. The wavy lines' words and dictionary, or null.
      renderFromEditor: () => this._renderFromEditorFirst(),
      // typing: the button states once per frame (INV-51)
      onEditorInput: () => this._refreshDirtyMark({ deferButtonStates: true }),
      onEditStateChanged: () => this._refreshDirtyMark(),
      onTransitionEnded: () => this._onTransitionEnded(),
      /** @param {string} message */
      showToast: (message) => this._toast(message),
      isApple: this._isApple, // INV-14: the cell's Redo keys (TableCellEditor), the bar's tooltips
      /** @param {string} text */
      writeClipboardNow: (text) => this._writeClipboardNow(text), // a block range's source (INV-74)
      /** @param {string} text */
      writeClipboardLater: (text) => this._writeClipboardLater(text),
    };
  }

  /**
   * EditPaletteHost (the port EditPalette calls back).
   * @purity non-pure
   */
  _paletteHost() {
    return {
      /** @param {string} command @param {string} [arg] */
      runCommand: (command, arg) => this._runPaletteCommand(command, arg),
      // the link buttons' states are worked out only while their popover is open (INV-51)
      /**
       * @purity non-pure
       * @param {string} key
       */
      onPopoverOpened: (key) => {
        if (key === "format") this._updatePaletteStates();
      },
    };
  }

  /**
   * @purity non-pure
   * @param {string} command
   * @param {string} [arg]
   */
  _runPaletteCommand(command, arg) {
    switch (command) {
      case "save":
        this.requestSave();
        break;
      case "saveAs":
        this.requestSaveAs();
        break;
      case "bold":
      case "italic":
        this._formatInBlock({ kind: command === "bold" ? "strong" : "em" }); // INV-67
        break;
      case "textColor":
        // INV-66: the light value goes into the source; "none" removes the color
        this._formatInBlock({ kind: "color", value: /** @type {Record<string, {light: string}|undefined>} */ (CONFIG.edit.textColors)[/** @type {string} */ (arg)]?.light ?? null });
        break;
      case "linkPaste":
        void this._pasteLinkFromClipboard(); // INV-69: started in the button's pointerup
        break;
      case "linkRemove":
        if (this.blockEdit.removeLink()) this._refreshDirtyMark();
        // as the formats (owner ruling Q-f): a huge block's button is on without checking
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
        if (this.codeEdit?.isEditing()) this.codeEdit.undo(); // INV-88
        else this.blockEdit.dispatch("undoRequested"); // INV-48, 11-c
        this._refreshDirtyMark();
        break;
      case "redo": // the code editor's palette only (NE-2)
        if (this.codeEdit?.isEditing()) this.codeEdit.redo();
        this._refreshDirtyMark();
        break;
      case "search": // ... as primary+F in edit mode (INV-80)
        this.documentSearch?.open();
        break;
      case "insertTable":
        void this._insertBlock(CONFIG.edit.tableTemplate, "cell");
        break;
      case "insertMermaid":
        void this._insertBlock(/** @type {Record<string, string>} */ (CONFIG.edit.mermaidSamples)[/** @type {string} */ (arg)], "source");
        break;
      case "insertInlineMath":
        // INV-52: the result must read as the math and as before; else nothing changes
        if (this.blockEdit.insertInlineMath(CONFIG.edit.inlineMathTemplate)) this._refreshDirtyMark();
        else this._toast(CONFIG.messages.edit.mathNotInsertable);
        break;
      case "insertMathBox":
        void this._insertBlock(CONFIG.edit.mathBoxesTemplate, "none"); // the math boxes open nothing
        break;
      default:
        break;
    }
  }

  /**
   * INV-65: a row, column or alignment operation on the open cell's table
   * (11-c tableOperationRequested; only while a cell is open).
   * @purity non-pure
   * @param {import("./TableCellEditor.js").TableOperation} op
   */
  _tableOperation(op) {
    if (!this.blockEdit.isEditingCell()) return;
    this.blockEdit.dispatch("tableOperationRequested", { op });
    this._refreshDirtyMark();
  }

  /**
   * Change the open editor's text (not a commit; INV-52). edit(range)
   * returns a TextEdit, or null for no change.
   * @purity non-pure
   * @param {(range: {text: string, selStart: number, selEnd: number}) => Parameters<BlockEditController["applyTextEdit"]>[0]|null} edit
   */
  _editInBlock(edit) {
    const range = this.blockEdit.getSelectionRange();
    const next = range ? edit(range) : null;
    if (!next) return;
    this.blockEdit.applyTextEdit(next);
    this._refreshDirtyMark();
  }

  /**
   * A format on the open editor's selection (not a commit; INV-52).
   * @purity non-pure
   * @param {{kind: "color"|"em"|"strong", value?: string|null}} op
   */
  _formatInBlock(op) {
    if (this.blockEdit.formatSelection(op)) this._refreshDirtyMark();
    // a huge block's buttons are on without checking (INV-71): say why nothing changed (owner ruling Q-f)
    else if (this.blockEdit.isHugeBlock()) this._toast(CONFIG.messages.edit.formatNotApplicable);
  }

  /**
   * INV-69, the Paste link button: the clipboard is read now, inside the
   * button's pointerup (user activation; the browser may ask for its
   * permission). The target (the open editor or cell, its selection and
   * edit generation) is noted now and compared when the read has ended: a
   * changed target changes nothing and is told by a toast (INV-69), as is a
   * clipboard without a URL or a refused read. One read at a time: a press
   * while one waits is ignored (the button is off meanwhile).
   * @purity non-pure
   * @returns {Promise<void>}
   */
  async _pasteLinkFromClipboard() {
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
      // only the latest read ends the wait (an older one, given up when edit
      // mode ended, may settle while a newer one waits)
      if (read === this._clipboardRead) {
        this._isReadingClipboard = false;
        if (this.palette.isShown()) this._updatePaletteStates();
      }
    }
    if (read !== this._clipboardRead) return; // given up: ends silently
    if (!found) {
      this._toast(CONFIG.messages.edit.noUrlInClipboard);
      return;
    }
    if (!UIController.isSameLinkTarget(target, this.blockEdit.linkTarget())) {
      this._toast(CONFIG.messages.edit.linkTargetChanged);
      return;
    }
    if (this.blockEdit.pasteLink(found.url, found.text)) this._refreshDirtyMark();
    else this._toast(CONFIG.messages.edit.linkNotPastable); // owner ruling F-R2
  }

  /**
   * Give up waiting for the clipboard (edit mode ends): a read that never
   * settles (a prompt not answered) keeps Paste link off only until then; a
   * late answer changes nothing and shows nothing (INV-69).
   * @purity non-pure
   */
  _endClipboardWait() {
    this._isReadingClipboard = false;
    this._clipboardRead++;
  }

  /**
   * Two link targets (BlockEditController.linkTarget) are the same: the
   * same block or cell, selection and edit generation.
   * @purity pure
   * @param {ReturnType<BlockEditController["linkTarget"]>} a
   * @param {ReturnType<BlockEditController["linkTarget"]>} b
   * @returns {boolean}
   */
  static isSameLinkTarget(a, b) {
    if (!a || !b) return false;
    const keys = ["kind", "blockId", "row", "col", "generation", "start", "end"];
    return keys.every((k) => /** @type {Record<string, unknown>} */ (a)[k] === /** @type {Record<string, unknown>} */ (b)[k]);
  }

  /**
   * Insert table / Mermaid sample / math boxes (INV-52, 11-c blockInsertRequested):
   * while editing, the editor is committed and the block goes in at a line
   * boundary of it (or the press is refused with a toast); else after the
   * last opened block (or at the end). Each is a change of its own. After
   * the render, a table's first cell (opens "cell") or the Mermaid block's
   * source (opens "source") is opened; the math boxes (opens "none") open
   * nothing.
   * @param {string} blockText
   * @param {"cell"|"source"|"none"} opens
   * @returns {Promise<void>} settles when the opening after the render is done
   * @purity non-pure
   */
  _insertBlock(blockText, opens) {
    if (this.blockEdit.isEditingCell()) return Promise.resolve(); // W7: not while a cell is open
    if (!this.blockEdit.isEditing() && this._editorChangedSinceRender) {
      this._renderFromEditorFirst();
      return Promise.resolve();
    }
    const opening = this.blockEdit.dispatch("blockInsertRequested", { kind: "insert", raw: blockText, opens });
    this._refreshDirtyMark();
    return opening ?? Promise.resolve();
  }

  // ---- Save (11-e, spec 5.14.7) ----

  /**
   * Save: overwrite the file (Save as without a target). The steps up to the
   * use case call run synchronously in the press handler (INV-33). In the
   * code view the code document is saved (INV-90).
   * @returns {Promise<void>} settles when the outcome is shown
   * @purity non-pure
   */
  requestSave() {
    if (this._isCodeDocumentShown()) return /** @type {CodeEditController} */ (this.codeEdit).save();
    return this._startSave("saveRequested");
  }

  /**
   * @returns {Promise<void>}
   * @purity non-pure
   */
  requestSaveAs() {
    if (this._isCodeDocumentShown()) return /** @type {CodeEditController} */ (this.codeEdit).saveAs();
    return this._startSave("saveAsRequested");
  }

  /**
   * The code view shows a code document (SC-27).
   * @returns {boolean}
   * @purity semi-pure-mutable
   */
  _isCodeDocumentShown() {
    return this.orchestrator.isCodeViewActive() && this.codeEdit !== null;
  }

  /**
   * CodeEditHost (the port CodeEditController calls back).
   * @purity non-pure
   */
  _codeEditHost() {
    return {
      /** @param {string} message */
      toast: (message) => this._toast(message),
      /** @param {{fileName: string, start: () => void}} offer */
      offerDownload: (offer) => this._offerDownload(offer), // INV-108
      /** @param {Parameters<UIController["confirmOverwrite"]>[0]} facts */
      confirmOverwrite: (facts) => this.confirmOverwrite(facts), // Spec: INV-111
      /**
       * @purity non-pure
       * @param {File} file
       * @param {FileSystemFileHandle} fileHandle
       * @param {boolean} languageChanged
       */
      codeFileSaved: (file, fileHandle, languageChanged) => {
        let metadata = this.orchestrator.retargetCodeView(file, fileHandle);
        // the view is colored in the new name's language (the editor follows it itself)
        if (metadata && languageChanged && !/** @type {CodeEditController} */ (this.codeEdit).isEditing()) {
          metadata = this.orchestrator.showCodeText(/** @type {CodeEditController} */ (this.codeEdit).shownText()) ?? metadata;
        }
        if (metadata) this._showCodeFileInfo(metadata);
        this._updateCodeTools("code"); // Save as may change the language
        this._refreshDirtyMark();
      },
      // NE-19: a file saved as .md opens in the Markdown view, as a drop
      /** @param {File} file @param {FileSystemFileHandle|null} fileHandle */
      reopenAsMarkdown: (file, fileHandle) => this._handleDroppedFile(file, Promise.resolve(fileHandle)),
      /** @param {boolean} isEditing */
      codeEditModeChanged: (isEditing) => this._codeEditModeChanged(isEditing),
      /**
       * @purity non-pure
       * @param {string} text
       * @param {boolean} isEdited
       */
      showCodeText: (text, isEdited) => {
        const metadata = this.orchestrator.showCodeText(text);
        if (metadata && isEdited) this._showCodeFileInfo(metadata);
        this._codeTextSettled();
      },
      // typing: the button states once per frame (INV-51); nothing compared on a key (G10)
      codeTextChanged: () => this._refreshDirtyMark({ deferButtonStates: true, isCodeTyping: true }),
      codeTextSettled: () => this._codeTextSettled(),
    };
  }

  /**
   * The code view's edit mode began or ended (INV-85): the palette in its
   * code mode, Search on the editor's text with Replace (INV-80), the Index
   * of the text shown (INV-91).
   * @param {boolean} isEditing
   * @purity non-pure
   */
  _codeEditModeChanged(isEditing) {
    if (isEditing) {
      this.palette.setMode("code");
      this.palette.show();
    } else {
      this.palette.hide();
      this.palette.setMode("markdown");
    }
    document.body.classList.toggle("code-edit", isEditing);
    this.documentSearch?.setCodeEditor(isEditing ? /** @type {CodeEditController} */ (this.codeEdit).editor : null);
    this.documentSearch?.setReplaceEnabled(isEditing);
    this.documentIndex?.refresh();
    this._refreshDirtyMark();
  }

  /**
   * The code text shown changed for good (a fold, the view drawn again, a
   * typing pause): Search, the Index, the unsaved mark and the buttons follow it.
   * @purity non-pure
   */
  _codeTextSettled() {
    this.documentSearch?.refresh();
    this.documentIndex?.refresh();
    this._refreshDirtyMark(); // exact now: the mark, Undo (L17)
  }

  /**
   * Summary: OverwriteConfirmPort: ask whether to overwrite a file that changed on disk ("changed") or that GRSMD can't read now ("unreadable").
   * Why: the save conflict modal shows the two file times and starts on Cancel; without it (a test host) a plain confirm with the same title and body asks.
   * Spec: INV-111 (1) (4).
   * @param {{reason: "changed"|"unreadable", baselineTime: number|null, diskTime: number|null}} facts
   * @returns {Promise<boolean>} true: Overwrite
   * @purity non-pure
   */
  confirmOverwrite(facts) {
    if (this._saveConflict) return this._saveConflict.ask(facts);
    const m = CONFIG.messages.edit.saveConflict;
    const unreadable = facts.reason === "unreadable";
    const lines = unreadable ? [m.unreadableTitle, m.unreadableBody] : [m.changedTitle, m.changedBody];
    return Promise.resolve(window.confirm(lines.join("\n")));
  }

  /**
   * Summary: what the check on the return to the tab reads: the code document in the code view, else the Markdown document.
   * Spec: INV-112 (1).
   * @purity semi-pure-mutable
   * @returns {{fileHandle: FileSystemFileHandle, baselineBytes: Uint8Array}|null}
   */
  diskTarget() {
    if (this.orchestrator.isCodeViewActive()) return this.codeEdit?.diskTarget() ?? null;
    return this.documents.diskTarget();
  }

  /**
   * Summary: tell that the file changed on disk, with a [Reload] button that reloads as the Reload button does, while the document is still the one the toast was shown for.
   * Why: Reload asks first when the document is unsaved (INV-21), so the button never drops edits silently; a press after another document opened, a save or a Reload does nothing, so the toast never reloads a document it was not about.
   * Spec: INV-112 (6).
   * @purity non-pure
   * @param {{fileHandle: FileSystemFileHandle, baselineBytes: Uint8Array}} target - the document the check found changed (DiskChangeNotice)
   */
  notifyDiskChanged(target) {
    const m = CONFIG.messages.edit;
    /** @purity non-pure */
    const reload = () => {
      const now = this.diskTarget();
      if (!now || now.fileHandle !== target.fileHandle || now.baselineBytes !== target.baselineBytes) return;
      this.handleReload();
    };
    showActionToast(m.diskChanged, m.diskChangedReload, reload, CONFIG.edit.diskChangedToastMs);
  }

  /**
   * 11-e through DocumentLifecycle.save: the steps up to the use case call
   * run synchronously in the press handler (INV-33).
   * @param {"saveRequested"|"saveAsRequested"} event
   * @returns {Promise<void>}
   * @purity non-pure
   */
  _startSave(event) {
    return this.documents.save(event, this._saveSteps());
  }

  /**
   * SaveSteps: the UI steps DocumentLifecycle.save calls back, in its order.
   * @purity non-pure
   */
  _saveSteps() {
    return {
      // (0) INV-56 when #editor is about to be taken in (Cancel: nothing starts)
      confirmStart: () => !this._editorChangedSinceRender || this._confirmEditorIntoDocument(),
      /**
       * @purity non-pure
       * @param {"saveRequested"|"saveAsRequested"} event
       */
      commitEdits: (event) => {
        this.blockEdit.dispatch(event); // commits an open editor (11-c)
        if (this._editorChangedSinceRender) this._takeEditorIntoModel(this.state.currentTheme);
      },
      getBody: () => this.orchestrator.getBody(),
      confirmer: this,
      // the outcome is shown at once, right after the use case settles (11-e)
      /**
       * @purity non-pure
       * @param {import("./DocumentLifecycle.js").SaveResult} result
       */
      onFinished: (result) => {
        if (result.applied) this._refreshDirtyMark();
        if (result.message) this._toast(result.message);
        if (result.downloadOffer) this._offerDownload(result.downloadOffer); // INV-108
      },
    };
  }

  /** @purity non-pure */
  setupHelpButton() {
    this.elements.helpBtn.addEventListener("mousedown", (e) =>
      this.startPress(e),
    );
    this.elements.helpBtn.addEventListener("mouseup", () =>
      this.cancelPress(),
    );
    this.elements.helpBtn.addEventListener("mouseleave", () =>
      this.cancelPress(),
    );

    this.elements.helpBtn.addEventListener("touchstart", (e) =>
      this.startPress(e),
    );
    /** @purity non-pure */
    this.elements.helpBtn.addEventListener("touchend", (e) => {
      this.cancelPress();
      // Taken either way: after a long press the browser's click (and the
      // mouse events) would land on the prompt's overlay and close it.
      e.preventDefault();
      if (this.isLongPress) this.isLongPress = false;
      else this.handleHelpClick(e);
    });

    this.elements.helpBtn.addEventListener("click", (e) =>
      this.handleHelpClick(e),
    );
  }

  /** @purity non-pure */
  setupPromptButton() {
    /** @purity non-pure */
    this.elements.copyPromptBtn.addEventListener("click", async () => {
      const text = this.elements.promptText.value;
      if (navigator.clipboard) {
        try {
          await navigator.clipboard.writeText(text);
          this.showCopySuccess();
          return;
        } catch {
          // Fall through to execCommand fallback
        }
      }
      this.elements.promptText.select();
      this.elements.promptText.setSelectionRange(
        0,
        CONFIG.ui.maxTextSelection,
      );
      try {
        const ok = document.execCommand("copy");
        if (ok) {
          this.showCopySuccess();
        } else {
          alert(CONFIG.messages.copy.failed);
        }
      } catch (err) {
        alert(CONFIG.messages.copy.blocked);
      }
    });
  }

  /** @purity non-pure */
  setupModals() {
    const helpCloseBtn = /** @type {HTMLElement} */ (
      this.elements.helpModal.querySelector(".close-btn"));
    const promptCloseBtn = /** @type {HTMLElement} */ (
      this.elements.promptModal.querySelector(".prompt-close"));
    ModalController.setupModal(this.elements.helpModal, [helpCloseBtn]);
    const guide = this.elements.guideModal;
    ModalController.setupModal(guide, [/** @type {HTMLElement} */ (guide.querySelector(".close-btn"))]);
    ModalController.setupModal(this.elements.promptModal, [
      promptCloseBtn,
    ]);
  }

  /** @purity non-pure */
  setupPromptText() {
    this.elements.promptText.value = CONFIG.messages.prompt.body;
  }

  /**
   * @param {Event} e
   * @purity non-pure
   */
  startPress(e) {
    if (e.type === "mousedown" && /** @type {MouseEvent} */ (e).button !== 0) return;
    this.isLongPress = false;
    /** @purity non-pure */
    this.longPressTimer = setTimeout(() => {
      this.isLongPress = true;
      // the focus goes back to [?] when the prompt closes (5.11)
      ModalController.show(this.elements.promptModal, this.elements.helpBtn);
    }, CONFIG.ui.longPressDuration);
  }

  /** @purity non-pure */
  cancelPress() {
    clearTimeout(/** @type {number} */ (this.longPressTimer));
  }

  /**
   * @param {Event} e
   * @purity non-pure
   */
  handleHelpClick(e) {
    if (this.isLongPress) {
      e.preventDefault();
      e.stopPropagation();
      this.isLongPress = false;
      return;
    }
    ModalController.show(this.elements.helpModal, this.elements.helpBtn);
  }

  /** @purity non-pure */
  showCopySuccess() {
    const original = this.elements.copyPromptBtn.textContent;
    this.elements.copyPromptBtn.textContent = CONFIG.messages.prompt.copied;
    /** @purity non-pure */
    setTimeout(() => {
      this.elements.copyPromptBtn.textContent = original;
      ModalController.hide(this.elements.promptModal);
    }, CONFIG.ui.copyFeedbackDuration);
  }
}
