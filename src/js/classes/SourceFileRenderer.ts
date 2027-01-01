import { codeWidthSamples } from "../codeWidthSamples.ts";
import { languageOfFileName } from "../fileNames.ts";
import { markHiddenChars, firstTextNode } from "../hiddenCharMarks.ts";
import { canHoldHiddenChars } from "../hiddenChars.ts";
import { indexRange } from "../ranges.ts";
import { errorNameForLog, escapeHtml, formatDateTime } from "../textTransforms.ts";
import type { CONFIG } from "../config.ts";
import type { Library } from "../libraryNames.ts";
import type { CodeColorizerPort } from "../libraryPorts.ts";
import type { BackgroundWorkPort, ColorResult, ColorTask, WorkOutcome } from "../backgroundWorkPorts.ts";
import type { CodeDrawingPort, CodeViewMeta, CodeViewShown } from "../renderingPorts.ts";
import { textChange } from "../textChanges.ts";
import { splitHighlightedLines } from "../highlightedLines.ts";

const CODE_BLOCK_THRESHOLD_LINES = 2_000;
const CODE_BLOCK_LINES = 256;

// Spec: 5.19.5.
// Summary: The lines shall be removed in pieces of this many, each one timed.
const RELEASE_PIECE_LINES = 256;
// Why: The other end is timed on this many lines only, because it can be the slow one (WebKit from the first down: about 14 ms a line at 100,000 lines).
const RELEASE_SAMPLE_LINES = 4;
// Summary: When RELEASE_SLOW_PIECES pieces in a row take RELEASE_SLOW_PIECE_MS or more each, the function shall time the other end, and change the end when the last piece took this many times as long a line.
const RELEASE_SLOWER_RATIO = 4;
// Why: Under this a piece is fast in any way, and the clock (1 ms in some browsers) cannot tell the two ends apart.
const RELEASE_SLOW_PIECE_MS = 8;
// Why: One slow piece alone is often a pause of the browser's own (a garbage collection) in the fast end, where timing the other end would cost more than it saves.
const RELEASE_SLOW_PIECES = 2;

/** Spec: INV-127. */
interface CodeColoringListener {
  /** Summary: The method shall come when a view shown plain got its colors. */
  viewRecolored: (metadata: CodeViewMeta) => void;
  /** Summary: The method shall come when the colors of this whole text, or the word that it gets none, are there for the code editor. */
  editorColorsChanged: (text: string) => void;
}

type ColoringJob = { text: string; language: string; isForEditor: boolean };
type CodeSelectionPoint = { lineIndex: number; offset: number };

const codeLinesByBody = new WeakMap<Element, readonly Element[]>();

// Section: semi-pure-mutable

/** @purity semi-pure-mutable */
function codeTextPoint(line: Element, offset: number): [Node, number] {
  const walker = line.ownerDocument.createTreeWalker(line, NodeFilter.SHOW_TEXT);
  let remaining = offset;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node as Text;
    if (remaining <= text.length) return [text, remaining];
    remaining -= text.length;
  }
  return [line, line.childNodes.length];
}

// Section: non-pure

/**
 * Spec: INV-152 (3).
 * Why: The Index asks for line positions on every scroll refresh.
 * @purity non-pure
 */
function groupedCodeLines(body: Element): readonly Element[] {
  const cached = codeLinesByBody.get(body);
  if (cached) return cached;
  const lines: Element[] = [];
  for (const block of body.children) {
    if (block.classList.contains("code-line-block")) lines.push(...block.children);
  }
  const snapshot = Object.freeze(lines);
  codeLinesByBody.set(body, snapshot);
  return snapshot;
}

/** Spec: INV-152 (8). @purity non-pure */
function codeSelectionPoint(body: Element, node: Node, offset: number): CodeSelectionPoint | null {
  if (!body.contains(node)) return null;
  const element = node.nodeType === Node.ELEMENT_NODE ? node as Element : node.parentElement;
  if (!element) return null;

  const lines = groupedCodeLines(body);
  const line = element.closest(".code-line");
  if (line) {
    const prefix = body.ownerDocument.createRange();
    prefix.setStart(line, 0);
    prefix.setEnd(node, offset);
    return { lineIndex: lines.indexOf(line), offset: prefix.toString().length };
  }

  const isBody = element === body;
  const isBlock = element.parentElement === body && element.classList.contains("code-line-block");
  if (!isBody && !isBlock) return null;
  const next = element.children.item(offset);
  const nextLine = isBody ? next?.querySelector(":scope > .code-line") : next;
  if (nextLine) return { lineIndex: lines.indexOf(nextLine), offset: 0 };
  const lastLine = isBody ? lines.at(-1) : element.lastElementChild;
  return lastLine ? { lineIndex: lines.indexOf(lastLine), offset: lastLine.textContent?.length ?? 0 } : null;
}

/**
 * Spec: 5.19.5.
 * Summary: The function shall remove a grouped view by blocks and a flat view by timed pieces from the faster end.
 * Why: Each end takes time growing with the square of the number of lines in one browser and not in another: WebKit from the first down (a 1 MB file: about 40 s, M1), Firefox from the last up (100,000 lines: 10 to 45 s, measured 2026-12-21). The body removed at once is slow in WebKit too.
 * Why: The other end is timed only after slow pieces in a row, so the browser that is fast from the last up pays nothing; another task can slow down one timing, so every such run times the other end again, and a wrong choice costs two pieces.
 * @purity non-pure
 * @param now - the clock, in ms
 */
export function releaseCodeView(previewEl: HTMLElement, now: () => number = () => performance.now()) {
  const body = previewEl.querySelector(":scope > #codeViewBody");
  if (!body) return;
  if (body.classList.contains("code-view-with-blocks")) {
    codeLinesByBody.delete(body);
    while (body.lastChild) body.lastChild.remove();
    body.remove();
    return;
  }
  /** @purity non-pure */
  const msPerLine = (isFromEnd: boolean, lines: number): number => {
    const start = now();
    let removed = 0;
    for (const _line of indexRange(0, lines)) {
      const child = isFromEnd ? body.lastChild : body.firstChild;
      if (!child) break;
      child.remove();
      removed++;
    }
    return removed === 0 ? 0 : (now() - start) / removed;
  };
  let isFromEnd = true;
  let slowPieces = 0;
  while (body.lastChild) {
    const used = msPerLine(isFromEnd, RELEASE_PIECE_LINES);
    slowPieces = used * RELEASE_PIECE_LINES < RELEASE_SLOW_PIECE_MS ? 0 : slowPieces + 1;
    if (slowPieces < RELEASE_SLOW_PIECES) continue;
    slowPieces = 0;
    if (used > RELEASE_SLOWER_RATIO * msPerLine(!isFromEnd, RELEASE_SAMPLE_LINES)) isFromEnd = !isFromEnd;
  }
  body.remove();
}

/**
 * Summary: The class shall own the code body only, because ViewModeChrome manages the UI chrome (fileInfo, keyHint).
 */
export default class SourceFileRenderer implements CodeDrawingPort {
  declare _cfg: typeof CONFIG;
  declare _isFileHandleSupported: boolean;
  declare _previewEl: HTMLElement;
  declare _tellUser: (message: string, durationMs: number) => void;
  declare _colorizer: CodeColorizerPort | null;
  declare _loadColorizer: (() => Promise<CodeColorizerPort | null>) | null;
  declare _shown: { text: string } | null;
  declare _isLibraryMissing: boolean;
  declare _hljsWaits: number;
  declare _fileName: string;
  declare _file: File | null;
  declare _meta: CodeViewMeta | null;
  declare _lastScrollTop: number;
  declare _background: BackgroundWorkPort<ColorTask, ColorResult> | null;
  declare _listener: CodeColoringListener | null;
  declare _job: ColoringJob | null;
  declare _colored: { text: string; language: string; html: string } | null;
  declare _measured: { text: string; language: string; ms: number } | null;
  declare _offLanguage: string | null;
  declare _tellEditorColorsOff: ((message: string) => void) | null;

  /**
   * @param config - global CONFIG object
   * @param previewEl - #preview element
   * @param colorizer - colors with highlight.js (shared with MarkdownRenderer); null: loadColorizer gives it
   * @param fileHandleSupported - a drop gives a file handle (CON-01)
   * @param tellUser - shows a toast
   * @param loadColorizer - () => Promise of what colors with highlight.js; the code view waits for it
   *   (owner ruling 2026-10-25), at most config.codeView.highlightWaitMs (INV-81 (3))
   * @param background - colors a long text (INV-127); null: every text is colored here and now
   * @purity non-pure
   */
  constructor(
    config: typeof CONFIG,
    previewEl: HTMLElement,
    colorizer: CodeColorizerPort | null,
    fileHandleSupported: boolean,
    tellUser: (message: string, durationMs: number) => void,
    loadColorizer: (() => Promise<CodeColorizerPort | null>) | null = null,
    background: BackgroundWorkPort<ColorTask, ColorResult> | null = null,
  ) {
    this._cfg = config;
    this._isFileHandleSupported = fileHandleSupported;
    this._previewEl = previewEl;
    this._tellUser = tellUser;
    this._colorizer = colorizer;
    this._loadColorizer = loadColorizer;
    this._shown = null; // Summary: The field shall hold the { text } of the code shown plain while highlight.js or the colors of a long text are awaited.
    this._isLibraryMissing = false; // Summary: The field shall be true when the code was shown plain since the last forgetMissingLibraries.
    this._hljsWaits = 0; // Summary: The field shall hold how many renders and reloads wait for highlight.js now (a count, because they can overlap).
    this._fileName = "";
    this._file = null;
    this._meta = null;
    this._lastScrollTop = 0;
    this._background = background;
    this._listener = null;
    this._job = null; // Summary: The field shall hold the text being colored in the background, or null.
    this._colored = null; // Summary: The field shall hold the last text colored in the background with its colors.
    this._measured = null; // Summary: The field shall hold the last text short enough to edit in color whose coloring was measured.
    this._offLanguage = null; // Summary: The field shall hold the language whose coloring this document was given up in, or null.
    this._tellEditorColorsOff = null;
  }

  // Section: semi-pure-immutable: the colors of a long text (INV-127)

  /**
   * Why: Plain text (a .txt file) has no colors to wait for, and no worker can be missing for it.
   * @purity semi-pure-immutable
   */
  _isForBackground(text: string, language: string): boolean {
    return this._background !== null && language !== "plaintext" && text.length > this._cfg.codeView.backgroundColorChars;
  }

  /**
   * Spec: INV-140 (2).
   * Why: Only a direct child of the preview is the editor: an element of a document stands deeper, in its block, and can have the same id.
   * @purity semi-pure-immutable
   */
  _isEditorShown(): boolean {
    return this._previewEl.querySelector(":scope > #codeEditBody") !== null;
  }

  // Section: semi-pure-immutable: private helpers

  /** @purity semi-pure-immutable */
  _metaOf(file: File, text: string, language: string): CodeViewMeta {
    return {
      fileName: file.name,
      fileSize: file.size,
      lineCount: text.split("\n").length,
      language,
      updatedAtStr: formatDateTime(file.lastModified),
    };
  }

  /** Spec: INV-152. @purity semi-pure-mutable */
  _buildCodeBody(text: string, file: File): { html: string; language: string } {
    const mapped = languageOfFileName(file.name);

    // Why: Unknown extensions and languages missing from the bundle are shown as
    // plaintext, because highlightAuto is slow on large files and guesses unreliably.
    let lang = mapped && this._colorizer?.isKnownLanguage(mapped) ? mapped : null;
    const highlighted = lang && (this._isForBackground(text, lang) ? this._storedColorHtml(text, lang) : this._highlightNow(text, lang));
    if (highlighted === null) lang = null;
    const language = lang || "plaintext";

    const { lines } = splitHighlightedLines(highlighted ?? escapeHtml(text));
    const lineHtml = lines.map((line) => `<span class="code-line">${line}</span>`);
    if (lines.length <= CODE_BLOCK_THRESHOLD_LINES) {
      return { html: `<div id="codeViewBody">${lineHtml.join("")}</div>`, language };
    }

    const blocks = [];
    for (const block of indexRange(0, Math.ceil(lines.length / CODE_BLOCK_LINES))) {
      const start = block * CODE_BLOCK_LINES;
      const end = Math.min(start + CODE_BLOCK_LINES, lines.length);
      const startAndHeight = `--code-block-start: ${start}; --code-block-lines: ${end - start}`;
      blocks.push(`<div class="code-line-block" style="${startAndHeight}">${lineHtml.slice(start, end).join("")}</div>`);
    }

    const samplesHtml = codeWidthSamples(text).map((line) => `<span class="code-width-line">${line}</span>`).join("");
    const widthProbe = `<div class="code-width-probe" aria-hidden="true"><div>${samplesHtml}</div></div>`;
    return {
      html: `<div id="codeViewBody" class="code-view-with-blocks">${blocks.join("")}${widthProbe}</div>`,
      language,
    };
  }

  /**
   * @purity semi-pure-immutable
   * @returns null when highlight.js threw
   */
  _highlightNow(text: string, language: string): string | null {
    try {
      return (this._colorizer as CodeColorizerPort).color(text, language).html;
    } catch (_) {
      return null;
    }
  }

  // Section: semi-pure-mutable

  /**
   * Spec: INV-21 (16).
   * @returns what the file info shows of the file, or null when no file is shown
   * @purity semi-pure-mutable
   */
  currentMeta(): CodeViewMeta | null {
    return this._meta;
  }

  /**
   * Spec: INV-127 (4).
   * Summary: The method shall tell the code editor to show its text plain, because the coloring of the document was given up or takes longer than a typing pause allows.
   * Why: The answer is about coloring this whole text at once; a short text, or a part given to highlightText, is colored all the same.
   * @purity semi-pure-mutable
   */
  isColoringOff(text: string, language: string | null): boolean {
    if (language === null || !this._isForBackground(text, language)) return false;
    return this._offLanguage === language || this._isSlowToEdit(language);
  }

  /**
   * Spec: INV-130 (5).
   * Summary: The method shall return true when the coloring of this document was given up, which a toast has told by then.
   * @purity semi-pure-mutable
   */
  isColoringGivenUp(): boolean {
    return this._offLanguage !== null;
  }

  /**
   * Spec: 11-g.
   * @purity semi-pure-mutable
   */
  isWaitingForHljs(): boolean {
    return !this._colorizer && (this._hljsWaits > 0 || this._shown !== null);
  }

  /**
   * Spec: INV-80 (1), INV-152 (3).
   * @returns the elements of the shown lines in order; none while no code view is shown
   * @purity non-pure
   */
  readCodeLineElements(): ArrayLike<Element> {
    const body = this._previewEl.querySelector(":scope > #codeViewBody");
    if (!body) return [];
    return body.classList.contains("code-view-with-blocks") ? groupedCodeLines(body) : body.children;
  }

  /**
   * Spec: INV-80 (1), INV-92.
   * Summary: The method shall return the text as the lines show it, folded when they are.
   * @purity non-pure
   */
  readDrawnLinesText(): string {
    return Array.from(this.readCodeLineElements(), (line) => line.textContent).join("\n");
  }

  /**
   * Spec: INV-81 (3).
   * Summary: The method shall return ["hljs"] when the code was shown plain since the last forgetMissingLibraries, and an empty list otherwise.
   * @purity semi-pure-mutable
   */
  missingLibraries(): string[] {
    return this._isLibraryMissing ? ["hljs"] : [];
  }

  // Section: semi-pure-mutable: the colors of a long text (INV-127)

  /**
   * @purity semi-pure-mutable
   * @returns the language to color the text in, in the background, or null when it is colored here and now or stays plain
   */
  _backgroundLanguage(text: string, fileName: string): string | null {
    const language = languageOfFileName(fileName);
    const isColoredInBackground = language && this._isForBackground(text, language) && this._colorizer?.isKnownLanguage(language);
    return isColoredInBackground ? language : null;
  }

  /** @purity semi-pure-mutable */
  _storedColorHtml(text: string, language: string): string | null {
    return this._colored?.language === language && this._colored.text === text ? this._colored.html : null;
  }

  /** @purity semi-pure-mutable */
  _isSlowToEdit(language: string | null): boolean {
    return this._measured?.language === language && this._measured !== null && this._measured.ms > this._cfg.codeView.editingColorMaxMs;
  }

  /**
   * Why: A large paste can be of any content, so it is measured in the background first.
   * @purity semi-pure-mutable
   */
  _isKnownFast(text: string, language: string): boolean {
    if (this._measured?.language !== language || this._isSlowToEdit(language)) return false;
    return textChange(this._measured.text, text).inserted.length <= this._cfg.codeView.backgroundColorChars;
  }

  // Section: non-pure

  /**
   * Spec: INV-130 (5).
   * Why: The code editor can have no colors for other reasons too, so the one who knows them all (TellColoringDisabled) remembers that it told.
   * @purity non-pure
   * @param tell - gets the toast's text
   */
  setEditorColorsOffTeller(tell: (message: string) => void) {
    this._tellEditorColorsOff = tell;
  }

  /** @purity non-pure */
  setColoringListener(listener: CodeColoringListener) {
    this._listener = listener;
  }

  /**
   * @param isCurrent - () => false when another document was
   *   opened while the file was read or highlight.js awaited: nothing is shown
   * @param text - the decoded LF text (INV-89)
   * @param onShown - told as CodeViewShown says
   * @purity non-pure
   */
  async render(
    file: File,
    isCurrent: () => boolean,
    text: string,
    onShown: CodeViewShown,
  ): Promise<void> {
    const waitStartedAt = performance.now();
    this._fileName = file.name;
    this._file = file; // Why: The file is there before the waits, because a save during them can give the document another name (INV-90 (7-g)).
    this._meta = this._metaOf(file, text, "plaintext");
    this._lastScrollTop = 0;
    this._forgetColoring();
    await this._waitForHljs();
    if (!isCurrent()) return;
    if (this._backgroundLanguage(text, this._fileName) !== null) {
      await this._waitForColors(text, this._fileName, waitStartedAt);
      if (!isCurrent()) return;
    }
    // Why: Who started to edit during a wait keeps the editor, and its end draws the view.
    const drawing = this._isEditorShown() ? "metadata" : "open";
    this._show(text, this._file as File, drawing);
    onShown(this._meta as CodeViewMeta);
  }

  /** Spec: INV-144, INV-152. @purity non-pure */
  _resetOpenScroll() {
    this._previewEl.scrollTop = 0;
    this._previewEl.scrollLeft = 0;
    if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
  }

  /**
   * Spec: SC-27.
   * Summary: While a code file is shown, the method shall draw another text of it, keep its name, size and date, and let the line count follow (currentMeta).
   * @param text - LF text
   * @purity non-pure
   */
  showText(text: string) {
    if (!this._file) return;
    this._showKeepingScroll(text, this._file);
  }

  /**
   * Spec: INV-90.
   * Summary: While a code file is shown, the method shall take the written file in its place, also for what still waits for its colors (currentMeta follows).
   * @param file - name, size and lastModified of the written file
   * @purity non-pure
   */
  takeSavedFile(file: File) {
    if (!this._file) return;
    this._file = file;
    this._fileName = file.name;
    this._meta = { ...(this._meta as CodeViewMeta), fileName: file.name, fileSize: file.size, updatedAtStr: formatDateTime(file.lastModified) };
  }

  /**
   * Summary: When fileHandle is unavailable (the browser gives none, or this file came without one), the method shall show a toast (release test N5).
   * @param fileHandle - the file that the document is saved to; the view keeps none (INV-55 (2))
   * @param isCurrent - as for render
   * @param readText - (file) => Promise of the decoded LF text,
   *   read again as the document was read (INV-89 (6)).
   *   It may answer null: the reload stops and nothing is drawn (the caller's
   *   questions after the read, INV-21 (2)-(4))
   * @param onShown - told as CodeViewShown says
   * @purity non-pure
   */
  async reload(
    fileHandle: FileSystemFileHandle | null,
    isCurrent: () => boolean,
    readText: (file: File) => Promise<string | null>,
    onShown: CodeViewShown,
  ): Promise<void> {
    if (!fileHandle) {
      const codeView = this._cfg.codeView;
      this._tellUser(
        this._isFileHandleSupported ? codeView.reloadNoFileMsg : codeView.reloadUnavailableMsg,
        codeView.toastDurationMs,
      );
      return;
    }
    const file = await fileHandle.getFile();
    const text = await readText(file);
    if (text === null) return;
    this._lastScrollTop = window.scrollY; // Why: Code edit mode may have ended during readText, so the scroll position is read after it.
    const waitStartedAt = performance.now();
    await this._waitForHljs();
    // Why: Who started to edit during a wait would lose what was typed, so this reload stops.
    if (!isCurrent() || this._isEditorShown()) return;
    this._forgetColoring();
    if (this._backgroundLanguage(text, file.name) !== null) {
      await this._waitForColors(text, file.name, waitStartedAt);
      if (!isCurrent() || this._isEditorShown()) return;
      if (this._previewEl.querySelector(":scope > #codeViewBody")) this._lastScrollTop = window.scrollY;
    }
    this._show(text, file);
    this._fileName = file.name;
    this._file = file; // Why: A drawing that failed leaves the old file, whose text is shown again then.
    window.scrollTo(0, this._lastScrollTop);
    onShown(this._meta as CodeViewMeta);
  }

  /**
   * Spec: INV-81 (3).
   * Summary: The method shall draw the code shown plain again in its colors and tell the listener (viewRecolored), and tell nothing when it drew nothing.
   * @purity non-pure
   */
  recolor() {
    // Spec: SC-27.
    // Why: While the editor takes the view's place nothing is colored here, because the view is drawn again, colored, when edit mode ends.
    const shown = this._shown;
    const canColorView = shown && this._colorizer && this._previewEl.querySelector(":scope > #codeViewBody");
    if (!canColorView) return;
    const { text } = shown;
    const language = this._backgroundLanguage(text, this._fileName);
    if (language !== null && this._storedColorHtml(text, language) === null) {
      this._startColoring(text, language);
      return;
    }
    this._showKeepingScroll(text, this._file as File, true);
    this._listener?.viewRecolored(this._meta as CodeViewMeta);
  }

  /** Spec: INV-80, INV-144, INV-152 (8). @purity non-pure */
  _showKeepingScroll(text: string, file: File, keepsSelection = false) {
    const { scrollX, scrollY } = window;
    const { scrollLeft, scrollTop } = this._previewEl;
    const body = keepsSelection
      ? Array.from(this._previewEl.querySelectorAll(":scope > #codeViewBody")).find((element) => element.classList.contains("code-view-with-blocks")) ?? null
      : null;
    const selection = body?.ownerDocument.getSelection();
    const canSaveAnchor = body && selection?.anchorNode && !selection.isCollapsed;
    const anchor = canSaveAnchor
      ? codeSelectionPoint(body, selection.anchorNode, selection.anchorOffset) : null;
    const canSaveFocus = body && selection?.focusNode && anchor;
    const focus = canSaveFocus
      ? codeSelectionPoint(body, selection.focusNode, selection.focusOffset) : null;

    this._show(text, file);
    const canRestoreSelection = selection && anchor && focus;
    if (canRestoreSelection) {
      const lines = this.readCodeLineElements();
      const anchorLine = lines[anchor.lineIndex];
      const focusLine = lines[focus.lineIndex];
      if (anchorLine && focusLine) {
        selection.setBaseAndExtent(...codeTextPoint(anchorLine, anchor.offset), ...codeTextPoint(focusLine, focus.offset));
      }
    }
    this._previewEl.scrollLeft = scrollLeft;
    this._previewEl.scrollTop = scrollTop;
    window.scrollTo(scrollX, scrollY);
  }

  /**
   * Spec: INV-81 (3).
   * @purity non-pure
   */
  forgetMissingLibraries() {
    this._isLibraryMissing = false;
  }

  /**
   * Spec: INV-86, INV-127 (4).
   * Summary: The method shall return null when highlight.js is not there (yet), has no such language, or colors this long text in the background first (editorColorsChanged follows).
   * Why: A long text known to be fast, with a short change since, is colored here and now, so the colors do not go away at a typing pause.
   * @param language - a highlight.js language id
   * @purity non-pure
   */
  highlightText(text: string, language: string | null): string | null {
    if (!language || !this._colorizer?.isKnownLanguage(language)) return null;
    if (!this._isForBackground(text, language)) return this._highlightNow(text, language);
    if (this.isColoringOff(text, language)) return null;
    const ready = this._storedColorHtml(text, language);
    if (ready !== null) {
      this._prepareForKeys(text, language);
      return ready;
    }
    if (this._isKnownFast(text, language)) {
      const startedAt = performance.now();
      const html = this._highlightNow(text, language);
      this._measured = { text, language, ms: performance.now() - startedAt };
      if (html !== null) this._colored = { text, language, html };
      if (this._isSlowToEdit(language)) this._tellColorsOffInEditor();
      return html;
    }
    this._startColoring(text, language, true);
    this._prepareForKeys(text, language);
    return null;
  }

  /**
   * Spec: INV-127 (3)(4).
   * Summary: When code edit mode starts, the method shall stop the coloring that only the view asked for, and tell when the editor shows no colors although the view did.
   * @purity non-pure
   */
  editingStarted() {
    if (this._job && !this._job.isForEditor) this.stopColoring();
    if (this._file && this._isSlowToEdit(languageOfFileName(this._fileName))) this._tellColorsOffInEditor();
  }

  /**
   * Spec: INV-127 (3).
   * @purity non-pure
   */
  stopColoring() {
    this._job = null;
    this._background?.cancel();
  }

  /**
   * @purity non-pure
   */
  destroy() {
    this._forgetColoring();
    releaseCodeView(this._previewEl);
    this._previewEl.innerHTML = "";
    this._fileName = "";
    this._lastScrollTop = 0;
    this._shown = null;
    this._file = null;
    this._meta = null;
  }

  /** @purity non-pure */
  useLibrary(name: string, library: Library | null) {
    if (name === "hljs") this._colorizer = library as CodeColorizerPort;
  }

  /**
   * Spec: INV-127 (7).
   * Why: The Worker colored the whole text, so the page has not used the language yet, and the first key would wait for that.
   * Why: It comes a typing pause later, so the editor opens as fast as without it.
   * @purity non-pure
   */
  _prepareForKeys(text: string, language: string) {
    const { highlightPauseMs, typedColorMaxChars } = this._cfg.codeEdit;
    /** @purity non-pure */
    setTimeout(() => this._colorizer?.prepare(language, text.slice(0, typedColorMaxChars)), highlightPauseMs);
  }

  // Section: non-pure: the colors of a long text (INV-127)

  /**
   * Summary: For another document or a Reload, the method shall stop the coloring and drop all that is known about the colors of the one before.
   * @purity non-pure
   */
  _forgetColoring() {
    this.stopColoring();
    this._shown = null;
    this._colored = null;
    this._measured = null;
    this._offLanguage = null;
  }

  /**
   * Spec: INV-81 (3), INV-127 (1).
   * Summary: The method shall wait for the colors of a long text at most config.codeView.colorWaitMs, and no longer than what the wait for highlight.js left of config.codeView.highlightWaitMs.
   * Why: The owner ruled 3 s as the longest time without the text, so the two waits share it; the coloring goes on after the wait.
   * @param waitStartedAt - performance.now() when the wait for highlight.js began
   * @purity non-pure
   */
  async _waitForColors(text: string, fileName: string, waitStartedAt: number) {
    const { colorWaitMs, highlightWaitMs } = this._cfg.codeView;
    const waitMs = Math.max(0, Math.min(colorWaitMs, highlightWaitMs - (performance.now() - waitStartedAt)));
    let timer = 0;
    /** @purity non-pure */
    const limit = new Promise<void>((resolve) => (timer = setTimeout(resolve, waitMs)));
    await Promise.race([this._startColoring(text, this._backgroundLanguage(text, fileName) as string), limit]);
    clearTimeout(timer);
  }

  /**
   * Summary: The method shall return whether the text just shown still gets its colors, and color it in the background when no one does yet.
   * @purity non-pure
   */
  _startMissingColors(text: string, fileName: string): boolean {
    if (this._background === null) return false;
    const language = this._backgroundLanguage(text, fileName);
    const isColorMissing = language !== null && this._storedColorHtml(text, language) === null && this._offLanguage !== language;
    if (!isColorMissing) {
      this.stopColoring();
      if (text.length > this._cfg.codeEdit.highlightMaxChars) this._colored = null; // Why: Only a text short enough to edit in color is asked for again; the colors of a long one take many times its size.
      return false;
    }
    void this._startColoring(text, language);
    return true;
  }

  /**
   * Summary: The method shall share the coloring that already runs for the same text.
   * @purity non-pure
   * @param isForEditor - the editor waits for it, else the view
   */
  _startColoring(text: string, language: string, isForEditor = false): Promise<void> {
    if (this._job?.text === text && this._job.language === language) {
      this._job.isForEditor = isForEditor;
      return Promise.resolve();
    }
    const job: ColoringJob = { text, language, isForEditor };
    this._job = job;
    const task: ColorTask = { kind: "color", text, language };
    /** @purity non-pure */
    return (this._background as BackgroundWorkPort<ColorTask, ColorResult>).run(task, this._cfg.codeView.colorLimitMs).then((outcome) => {
      if (this._job !== job) return; // Why: The document, its text or the view changed, so these colors are stale.
      this._job = null;
      this._coloringEnded(job, outcome);
    });
  }

  /** @purity non-pure */
  _coloringEnded({ text, language, isForEditor }: ColoringJob, outcome: WorkOutcome<ColorResult>) {
    if (outcome.kind === "done") {
      this._colored = { text, language, html: outcome.value.html };
      if (text.length <= this._cfg.codeEdit.highlightMaxChars) this._measured = { text, language, ms: outcome.value.ms };
    } else {
      this._offLanguage = language;
      const message = outcome.kind === "unavailable" ? this._cfg.codeView.colorUnavailableMsg : this._cfg.codeView.colorTooSlowMsg;
      if (isForEditor) this._tellEditorColorsOff?.(message);
      else this._toast(message);
    }
    if (isForEditor) {
      if (this._isSlowToEdit(language)) this._tellColorsOffInEditor();
      this._listener?.editorColorsChanged(text);
    } else if (this._shown?.text === text) {
      const plain = this._shown;
      if (outcome.kind === "done") this.recolor();
      if (this._shown === plain) this._shown = null; // Why: Nothing was drawn, so the code stays plain and nothing is awaited any more.
    }
  }

  /** @purity non-pure */
  _tellColorsOffInEditor() {
    if (this._offLanguage === null) this._tellEditorColorsOff?.(this._cfg.codeView.editingColorsOffMsg);
  }

  /** @purity non-pure */
  _toast(message: string) {
    this._tellUser(message, this._cfg.codeView.toastDurationMs);
  }

  // Section: non-pure: private helpers

  /** @purity non-pure */
  _show(text: string, file: File, drawing: "open" | "redraw" | "metadata" = "redraw") {
    const { html, language } = this._buildCodeBody(text, file);
    if (drawing !== "metadata") {
      releaseCodeView(this._previewEl);
      if (drawing === "open") {
        // Why: Changing scroll offsets can force layout even before the first paint.
        this._previewEl.replaceChildren();
        this._resetOpenScroll();
      }
      this._previewEl.innerHTML = html;
      this._markHiddenChars(text);
      const plain = !this._colorizer && this._loadColorizer !== null;
      this._shown = plain || this._startMissingColors(text, file.name) ? { text } : null;
      if (plain) this._isLibraryMissing = true;
    }
    this._meta = this._metaOf(file, text, language);
  }

  /**
   * Spec: INV-101 (4), INV-101 (7).
   * Why: The code editor draws its own layer, so it gets no marks here.
   * @param text - the text drawn
   * @purity non-pure
   */
  _markHiddenChars(text: string) {
    if (!canHoldHiddenChars(text)) return;
    const body = this._previewEl.querySelector(":scope > #codeViewBody");
    if (!body) return;
    // Spec: 5.21.1.
    // Summary: The method shall leave a U+FEFF at the start of the text unmarked.
    const textStart = text.charCodeAt(0) === 0xfeff ? firstTextNode(body) : null;
    markHiddenChars(body, { textStart });
  }

  /**
   * Summary: Past config.codeView.highlightWaitMs (or when highlight.js cannot load), the view shall show the code plain and color it when highlight.js comes (recolor).
   * @purity non-pure
   */
  async _waitForHljs() {
    if (this._colorizer || !this._loadColorizer) return;
    let timer = 0;
    /** @purity non-pure */
    const limit = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), this._cfg.codeView.highlightWaitMs)));
    this._hljsWaits++;
    try {
      const colorizer = await Promise.race([this._loadColorizer(), limit]);
      if (colorizer) this._colorizer = colorizer;
    } catch (error) {
      console.error("Loading highlight.js for the code view failed:", errorNameForLog(error));
    } finally {
      this._hljsWaits--;
      clearTimeout(timer);
    }
  }
}
