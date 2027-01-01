import { CONFIG } from "../config.ts";
import { languageOrPlaintext } from "../fileNames.ts";
import { hasCodeOutline, buildCodeOutline } from "../codeOutline.ts";
import { formatDateTime } from "../textTransforms.ts";
import type { CodeViewMeta } from "../renderingPorts.ts";
import type CodeCommandPalette from "./CodeCommandPalette.ts";
import type CodeEditor from "./CodeEditor.ts";
import type CurrentCodeDocument from "./CurrentCodeDocument.ts";
import type ShowCodeText from "./ShowCodeText.ts";
import type DocumentFind from "./DocumentFind.ts";
import type DocumentIndex from "./DocumentIndex.ts";
import type EventTurn from "./EventTurn.ts";
import type SpellPanel from "./SpellPanel.ts";

type ViewMode = "unrendered" | "markdown" | "code";

/** Summary: The type shall hold the elements of the page that the class shows, hides or writes into. */
type ChromeElements = {
  editor: HTMLTextAreaElement;
  fileInfo: HTMLElement;
  keyHint: HTMLElement;
  preview: HTMLElement;
  editBtn: HTMLButtonElement;
  saveBtn: HTMLButtonElement;
};

/** Summary: The type shall hold the parts of the page that follow the view mode. */
type FollowingParts = {
  turn: EventTurn;
  isApple: boolean;
  currentCodeDocument: CurrentCodeDocument;
  showCodeText: ShowCodeText;
  openCodeEditor: () => CodeEditor | null;
  codeCommands: CodeCommandPalette | null;
  documentIndex: DocumentIndex | null;
  documentFind: DocumentFind | null;
  spellPanel: SpellPanel | null;
};

/**
 * Spec: 5.7, SC-27.
 * Summary: The class shall switch what surrounds the document (buttons, file info, start text, key hint, windows) to fit the view mode.
 */
export default class ViewModeChrome {
  declare elements: ChromeElements;
  declare parts: FollowingParts;
  declare _keyHintTimer: number | null;
  declare _keyHintDismissHandler: ((e?: Event) => void) | null;
  declare _affordance: HTMLElement | null;

  /** @purity non-pure */
  constructor(elements: ChromeElements, parts: FollowingParts) {
    this.elements = elements;
    this.parts = parts;
    this._keyHintTimer = null;
    this._keyHintDismissHandler = null;
    this._affordance = null; // Summary: The field shall hold the text of the initial state once it was shown.
  }

  // Section: semi-pure-immutable

  /**
   * Spec: INV-89.
   * @purity semi-pure-immutable
   */
  _formatFileInfo(metadata: (CodeViewMeta & { encoding?: string; hasBom?: boolean; lineEndingMode?: string }) | undefined): string {
    if (!metadata) return "";
    const { fileName, fileSize, lineCount, updatedAtStr, encoding } = metadata;
    const text = CONFIG.messages.fileInfo;
    const sizeStr = text.size((fileSize / 1024).toFixed(2));
    const linesStr = text.lines(lineCount.toLocaleString());
    let second = text.updated(updatedAtStr);
    if (encoding) {
      const name = (CONFIG.messages.codeEdit.encodingNames as Record<string, string>)[encoding] ?? encoding;
      second += `  |  ${text.encoding(name, metadata.hasBom ?? false)}  |  ${(text.lineEndings as Record<string, string>)[metadata.lineEndingMode as string]}`;
    }
    return `${fileName}  |  ${linesStr}  |  ${sizeStr}\n${second}`;
  }

  // Section: non-pure

  /** Spec: INV-144. @purity non-pure */
  startDocument() {
    this.parts.documentIndex?.resetForOpen();
  }

  /**
   * @param metadata - required when mode is 'code'
   * @purity non-pure
   */
  setViewMode(mode: ViewMode, metadata?: CodeViewMeta) {
    document.body.classList.remove("view-unrendered", "view-markdown", "view-code");
    document.body.classList.add(`view-${mode}`);

    const fileInfo = this.elements.fileInfo;
    const editor = this.elements.editor;
    const affordance = this._affordance;
    // Spec: INV-58, INV-105.
    if (this.elements.saveBtn) this.elements.saveBtn.disabled = mode === "unrendered";
    this.updateCodeTools(mode);
    this.parts.documentFind?.setMode(mode);
    this.parts.spellPanel?.setMode(mode);

    switch (mode) {
      case "code":
        if (fileInfo) {
          this.showCodeFileInfo(metadata);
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
  updateCodeTools(mode: ViewMode, hasKeptIndexEntries = false) {
    const { currentCodeDocument } = this.parts;
    const language = mode === "code" && currentCodeDocument.document ? languageOrPlaintext(currentCodeDocument.fileName()) : null;
    const hasOutline = language !== null && hasCodeOutline(language);
    this.parts.documentIndex?.setAvailable(mode === "markdown" || hasOutline);
    this.parts.documentIndex?.setCodeOutline(hasOutline ? this._codeOutline() : null, { hasKeptEntries: hasKeptIndexEntries });
    this.parts.codeCommands?.setAvailable(language === "json");
  }

  /** @purity non-pure */
  showKeyHint(mode: ViewMode) {
    const hint = this.elements.keyHint;
    if (!hint) return;
    // Spec: INV-92.
    // Summary: On a Mac, the hint shall show the fold keys as Option+Left / Right (NE-23).
    const key = mode === "code" && this.parts.isApple ? "codeApple" : mode;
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
    const dismiss = this.parts.turn.entry((e?: Event) => {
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
   * Spec: INV-89 (5).
   * Summary: The method shall show the file of the code view, with the time that the code document holds, or "unknown" when it holds none.
   * @purity non-pure
   */
  showCodeFileInfo(metadata?: CodeViewMeta) {
    if (!this.elements.fileInfo) return;
    const codeDocument = this.parts.currentCodeDocument.document;
    if (!metadata || !codeDocument) {
      this.elements.fileInfo.textContent = this._formatFileInfo(metadata);
      return;
    }
    const { encoding, hasBom, lineEndingMode, lastModified } = codeDocument;
    const updatedAtStr = lastModified === null ? CONFIG.messages.edit.saveConflict.unknownTime : formatDateTime(lastModified);
    this.elements.fileInfo.textContent = this._formatFileInfo({ ...metadata, encoding, hasBom, lineEndingMode, updatedAtStr });
  }

  /**
   * @purity non-pure
   */
  showAffordance() {
    const el = this._affordance ?? document.createElement("div");
    this._affordance = el;
    el.id = "affordanceText";
    if (!this.elements.preview.contains(el)) this.elements.preview.appendChild(el);
    const msg = CONFIG.messages.startScreen;
    // Spec: FS-16.
    // Why: iOS Safari needs rendered content to register click events across the entire preview area, so whitespace lines pad it.
    const pad = "\n" + " \n".repeat(50);
    el.textContent = msg + pad;
    el.style.display = "block";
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
    sourceText: () => string;
    readDocumentId: () => number;
  } {
    return {
      sourceText: () => this.parts.showCodeText.shownText(),
      readDocumentId: () => this.parts.currentCodeDocument.generation,
      entries: () => buildCodeOutline(this.parts.showCodeText.shownText(), languageOrPlaintext(this.parts.currentCodeDocument.fileName())),
      place: (line: number) => this.parts.openCodeEditor()?.linePlace(line) ?? null,
      picked: (line: number) => this.parts.openCodeEditor()?.moveCaretToLine(line),
    };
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
}
