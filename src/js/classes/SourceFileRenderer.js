import { EXT_TO_HLJS, FILE_SYSTEM_HANDLE_SUPPORTED } from "../config.js";
import { escapeHtml, formatDateTime, applyTheme, showToast } from "../utils.js";
import { markHiddenChars, firstTextNode } from "../hiddenCharMarks.js";
import { errorNameForLog } from "../textTransforms.js";

/**
 * Summary: The function shall take the language from the extension, or from the whole name for Dockerfile and the like.
 * @purity semi-pure-immutable
 * @param {string} fileName
 * @returns {string|null}
 */
export function languageOfFileName(fileName) {
  const ext = fileName.includes(".") ? fileName.slice(fileName.lastIndexOf(".")).toLowerCase() : "";
  return EXT_TO_HLJS[ext] ?? EXT_TO_HLJS[fileName] ?? null;
}

/**
 * Why: The lines are removed from the last up, because WebKit takes time growing with the
 * square of the number of lines to remove CSS-counter lines from the first down
 * (a 1 MB file: about 40 s), while from the last up it is linear (M1).
 * @purity non-pure
 * @param {HTMLElement} previewEl
 */
export function releaseCodeView(previewEl) {
  const body = previewEl.querySelector("#codeViewBody");
  if (!body) return;
  while (body.lastChild) body.lastChild.remove();
  body.remove();
}

const LINE_CUT = /<span[^>]*>|<\/span>|\n/g;

/**
 * Spec: INV-86.
 * Summary: The function shall close at each line's end the spans still open and open again those open at its start, so one line can be shown or written alone.
 * @purity pure
 * @param {string} html
 * @returns {{lines: string[], carried: string[]}} carried: the tags open at each line's start
 */
export function splitHighlightedLines(html) {
  const lines = [];
  const carried = [];
  const open = [];
  let opened = "";
  let line = "";
  let last = 0;
  for (const cut of html.matchAll(LINE_CUT)) {
    line += html.slice(last, cut.index);
    last = cut.index + cut[0].length;
    if (cut[0] === "\n") {
      lines.push(line + "</span>".repeat(open.length));
      carried.push(opened);
      opened = open.join("");
      line = opened;
    } else {
      if (cut[0] === "</span>") open.pop();
      else open.push(cut[0]);
      line += cut[0];
    }
  }
  lines.push(line + html.slice(last) + "</span>".repeat(open.length));
  carried.push(opened);
  return { lines, carried };
}

/**
 * @typedef {object} CodeViewMeta
 * @property {string} fileName
 * @property {number} fileSize
 * @property {number} lineCount
 * @property {string} language
 * @property {string} updatedAtStr
 */

/**
 * Summary: The class shall own the code body only, because UIController manages the UI chrome (fileInfo, keyHint).
 */
export default class SourceFileRenderer {
  /**
   * @param {typeof import("../config.js").CONFIG} config  - global CONFIG object
   * @param {HTMLElement} previewEl - #preview element
   * @param {import("highlight.js").HLJSApi|null} hljs - highlight.js (shared with MarkdownRenderer); null: loadHljs gives it
   * @param {boolean} [fileHandleSupported] - a drop gives a file handle (CON-01)
   * @param {(() => Promise<import("highlight.js").HLJSApi|null>)|null} [loadHljs] - () => Promise of highlight.js; the code view waits for it
   *   (owner ruling 2026-10-25), at most config.codeView.highlightWaitMs (INV-81 (3))
   * @purity non-pure
   */
  constructor(config, previewEl, hljs, fileHandleSupported = FILE_SYSTEM_HANDLE_SUPPORTED, loadHljs = null) {
    this._cfg = config;
    this._fileHandleSupported = fileHandleSupported;
    this._previewEl = previewEl;
    this._hljs = hljs;
    this._loadHljs = loadHljs;
    this._shown = null; // Summary: The field shall hold the { text, file } of the code shown plain while highlight.js is awaited.
    this._missing = false; // Summary: The field shall be true when the code was shown plain since the last takeMissingLibraries.
    this._hljsWaits = 0; // Summary: The field shall hold how many renders and reloads wait for highlight.js now (a count, because they can overlap).
    this._fileHandle = null;
    this._fileName = "";
    this._file = null;
    this._meta = null;
    this._lastScrollTop = 0;
  }

  /**
   * @param {File} file
   * @param {FileSystemFileHandle|null} fileHandle
   * @param {'light'|'dark'} theme
   * @param {() => boolean} [isCurrent] - () => false when another document was
   *   opened while the file was read or highlight.js awaited: nothing is shown
   * @param {string} [text] - the decoded LF text (INV-89); not given: file.text()
   * @returns {Promise<CodeViewMeta|null>} null when it is no longer current
   * @purity non-pure
   */
  async render(file, fileHandle, theme, isCurrent = () => true, text = undefined) {
    const shownText = text ?? (await file.text());
    await this._hljsReady();
    if (!isCurrent()) return null;
    this._fileHandle = fileHandle;
    this._fileName = file.name;
    this._file = file;
    this._lastScrollTop = 0;
    return this._show(shownText, file, theme);
  }

  /**
   * Spec: SC-27.
   * Summary: The method shall keep the file name, size and date, and let the line count follow.
   * @param {string} text - LF text
   * @returns {CodeViewMeta|null} null when no file is shown
   * @purity non-pure
   */
  showText(text) {
    if (!this._file) return null;
    const scrollTop = window.scrollY;
    const metadata = this._show(text, this._file, null);
    window.scrollTo(0, scrollTop);
    return metadata;
  }

  /**
   * Spec: INV-90.
   * @param {File} file - name, size and lastModified of the written file
   * @param {FileSystemFileHandle} fileHandle
   * @returns {CodeViewMeta|null} null when no file is shown
   * @purity non-pure
   */
  retarget(file, fileHandle) {
    if (!this._file) return null;
    this._file = file;
    this._fileName = file.name;
    this._fileHandle = fileHandle;
    return { .../** @type {CodeViewMeta} */ (this._meta), fileName: file.name, fileSize: file.size, updatedAtStr: formatDateTime(file.lastModified) };
  }

  /**
   * Summary: When fileHandle is unavailable (the browser gives none, or this file came without one), the method shall show a toast (release test N5).
   * @param {'light'|'dark'} theme
   * @param {() => boolean} [isCurrent] - as for render
   * @param {(file: File) => Promise<string|null>} [readText] - (file) => Promise of the decoded LF text,
   *   in the encoding the file was opened with (INV-89); not given: file.text().
   *   It may answer null: the reload stops and nothing is drawn (the caller's
   *   questions after the read, INV-21 (2)-(4))
   * @returns {Promise<CodeViewMeta|null>} null if fileHandle is unavailable,
   *   when readText answered null, or when it is no longer current
   * @purity non-pure
   */
  async reload(theme, isCurrent = () => true, readText = (file) => file.text()) {
    if (!this._fileHandle) {
      const codeView = this._cfg.codeView;
      showToast(
        this._fileHandleSupported ? codeView.reloadNoFileMsg : codeView.reloadUnavailableMsg,
        codeView.toastDurationMs,
      );
      return null;
    }
    const file = await this._fileHandle.getFile();
    const text = await readText(file);
    if (text === null) return null;
    this._lastScrollTop = window.scrollY; // Why: Code edit mode may have ended during readText, so the scroll position is read after it.
    await this._hljsReady();
    if (!isCurrent()) return null;
    this._file = file;
    const metadata = this._show(text, file, theme);
    window.scrollTo(0, this._lastScrollTop);
    return metadata;
  }

  /**
   * Summary: The method shall return null when there is nothing to color.
   * @returns {CodeViewMeta|null}
   * @purity non-pure
   */
  recolor() {
    // Spec: SC-27.
    // Why: While the editor takes the view's place nothing is colored here, because the view is drawn again, colored, when edit mode ends.
    if (!this._shown || !this._hljs || !this._previewEl.querySelector("#codeViewBody")) return null;
    const { text, file } = this._shown;
    const scrollTop = window.scrollY;
    const metadata = this._show(text, file, null);
    window.scrollTo(0, scrollTop);
    return metadata;
  }

  /**
   * Spec: INV-81 (3).
   * @returns {string[]}
   * @purity non-pure
   */
  takeMissingLibraries() {
    const names = this._missing ? ["hljs"] : [];
    this._missing = false;
    return names;
  }

  /**
   * Spec: INV-86.
   * Summary: The method shall return null when highlight.js is not there (yet) or has no such language.
   * @param {string} text
   * @param {string|null} language - a highlight.js language id
   * @returns {string|null}
   * @purity semi-pure-immutable
   */
  highlightText(text, language) {
    if (!language || !this._hljs?.getLanguage(language)) return null;
    try {
      return this._hljs.highlight(text, { language }).value;
    } catch (_) {
      return null;
    }
  }

  /**
   * Spec: 11-g.
   * @returns {boolean}
   * @purity semi-pure-mutable
   */
  isWaitingForHljs() {
    return !this._hljs && (this._hljsWaits > 0 || this._shown !== null);
  }

  /**
   * @purity non-pure
   */
  destroy() {
    releaseCodeView(this._previewEl);
    this._previewEl.innerHTML = "";
    this._fileHandle = null;
    this._fileName = "";
    this._lastScrollTop = 0;
    this._shown = null;
    this._file = null;
    this._meta = null;
  }

  /**
   * @param {string} name
   * @param {import("../libraryNames.js").Library|null} library
   * @purity non-pure
   */
  useLibrary(name, library) {
    if (name === "hljs") this._hljs = /** @type {import("highlight.js").HLJSApi} */ (library);
  }

  // Section: private helpers

  /**
   * Summary: When theme is null (recolor), the method shall keep the theme.
   * @param {string} text
   * @param {File} file
   * @param {'light'|'dark'|null} theme
   * @returns {CodeViewMeta}
   * @purity non-pure
   */
  _show(text, file, theme) {
    const { html, lineCount, language } = this._buildCodeBody(text, file);
    releaseCodeView(this._previewEl);
    this._previewEl.innerHTML = html;
    this._markHiddenChars(text);
    if (theme) this._applyCodeTheme(theme);
    const plain = !this._hljs && this._loadHljs !== null;
    this._shown = plain ? { text, file } : null;
    if (plain) this._missing = true;
    this._meta = {
      fileName: file.name,
      fileSize: file.size,
      lineCount,
      language,
      updatedAtStr: formatDateTime(file.lastModified),
    };
    return this._meta;
  }

  /**
   * Spec: INV-101 (4), INV-101 (7).
   * Why: The code editor draws its own layer, so it gets no marks here.
   * @param {string} text - the text drawn
   * @purity non-pure
   */
  _markHiddenChars(text) {
    const body = this._previewEl.querySelector("#codeViewBody");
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
  async _hljsReady() {
    if (this._hljs || !this._loadHljs) return;
    let timer = 0;
    /** @purity non-pure */
    const limit = new Promise((resolve) => (timer = setTimeout(() => resolve(null), this._cfg.codeView.highlightWaitMs)));
    this._hljsWaits++;
    try {
      const hljs = await Promise.race([this._loadHljs(), limit]);
      if (hljs) this._hljs = hljs;
    } catch (error) {
      console.error("highlight.js could not be loaded:", errorNameForLog(error));
    } finally {
      this._hljsWaits--;
      clearTimeout(timer);
    }
  }

  /**
   * @param {string} text
   * @param {File} file
   * @returns {{ html: string, lineCount: number, language: string }}
   * @purity semi-pure-immutable
   */
  _buildCodeBody(text, file) {
    const mapped = languageOfFileName(file.name);

    // Why: Unknown extensions and languages missing from the bundle are shown as
    // plaintext, because highlightAuto is slow on large files and guesses unreliably.
    let lang = mapped && this._hljs?.getLanguage(mapped) ? mapped : null;
    let highlighted;
    try {
      highlighted = lang
        ? /** @type {import("highlight.js").HLJSApi} */ (this._hljs).highlight(text, { language: lang }).value
        : escapeHtml(text);
    } catch (_) {
      lang = null;
      highlighted = escapeHtml(text);
    }

    const lines = this._splitHighlightedLines(highlighted);

    const lineHtml = lines
      .map((line) => `<span class="code-line">${line}</span>`)
      .join("");

    const lineCount = text.split("\n").length;

    return {
      html: `<div id="codeViewBody">${lineHtml}</div>`,
      lineCount,
      language: lang || "plaintext",
    };
  }

  /**
   * @param {string} html
   * @returns {string[]}
   * @purity pure
   */
  _splitHighlightedLines(html) {
    return splitHighlightedLines(html).lines;
  }

  /**
   * @param {'light'|'dark'} theme
   * @purity non-pure
   */
  _applyCodeTheme(theme) {
    applyTheme(theme);
  }
}
