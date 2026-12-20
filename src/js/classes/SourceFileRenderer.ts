import { EXT_TO_HLJS, FILE_SYSTEM_HANDLE_SUPPORTED } from "../config.ts";
import { escapeHtml, formatDateTime, applyTheme, showToast } from "../utils.ts";
import { markHiddenChars, firstTextNode } from "../hiddenCharMarks.ts";
import { errorNameForLog } from "../textTransforms.ts";
import type { HLJSApi } from "highlight.js";
import type { CONFIG } from "../config.ts";
import type { Library } from "../libraryNames.ts";

/**
 * Summary: The function shall take the language from the extension, or from the whole name for Dockerfile and the like.
 * @purity semi-pure-immutable
 */
export function languageOfFileName(fileName: string): string | null {
  const ext = fileName.includes(".") ? fileName.slice(fileName.lastIndexOf(".")).toLowerCase() : "";
  return EXT_TO_HLJS[ext] ?? EXT_TO_HLJS[fileName] ?? null;
}

/**
 * Why: The lines are removed from the last up, because WebKit takes time growing with the
 * square of the number of lines to remove CSS-counter lines from the first down
 * (a 1 MB file: about 40 s), while from the last up it is linear (M1).
 * @purity non-pure
 */
export function releaseCodeView(previewEl: HTMLElement) {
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
 * @returns carried: the tags open at each line's start
 */
export function splitHighlightedLines(html: string): { lines: string[]; carried: string[] } {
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

export interface CodeViewMeta {
  fileName: string;
  fileSize: number;
  lineCount: number;
  language: string;
  updatedAtStr: string;
}

/**
 * Summary: The class shall own the code body only, because UIController manages the UI chrome (fileInfo, keyHint).
 */
export default class SourceFileRenderer {
  declare _cfg: typeof CONFIG;
  declare _fileHandleSupported: boolean;
  declare _previewEl: HTMLElement;
  declare _hljs: HLJSApi | null;
  declare _loadHljs: (() => Promise<HLJSApi | null>) | null;
  declare _shown: { text: string; file: File } | null;
  declare _missing: boolean;
  declare _hljsWaits: number;
  declare _fileHandle: FileSystemFileHandle | null;
  declare _fileName: string;
  declare _file: File | null;
  declare _meta: CodeViewMeta | null;
  declare _lastScrollTop: number;

  /**
   * @param config - global CONFIG object
   * @param previewEl - #preview element
   * @param hljs - highlight.js (shared with MarkdownRenderer); null: loadHljs gives it
   * @param fileHandleSupported - a drop gives a file handle (CON-01)
   * @param loadHljs - () => Promise of highlight.js; the code view waits for it
   *   (owner ruling 2026-10-25), at most config.codeView.highlightWaitMs (INV-81 (3))
   * @purity non-pure
   */
  constructor(
    config: typeof CONFIG,
    previewEl: HTMLElement,
    hljs: HLJSApi | null,
    fileHandleSupported: boolean = FILE_SYSTEM_HANDLE_SUPPORTED,
    loadHljs: (() => Promise<HLJSApi | null>) | null = null,
  ) {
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
   * @param isCurrent - () => false when another document was
   *   opened while the file was read or highlight.js awaited: nothing is shown
   * @param text - the decoded LF text (INV-89); not given: file.text()
   * @returns null when it is no longer current
   * @purity non-pure
   */
  async render(
    file: File,
    fileHandle: FileSystemFileHandle | null,
    theme: 'light' | 'dark',
    isCurrent: () => boolean = () => true,
    text: string | undefined = undefined,
  ): Promise<CodeViewMeta | null> {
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
   * @param text - LF text
   * @returns null when no file is shown
   * @purity non-pure
   */
  showText(text: string): CodeViewMeta | null {
    if (!this._file) return null;
    const scrollTop = window.scrollY;
    const metadata = this._show(text, this._file, null);
    window.scrollTo(0, scrollTop);
    return metadata;
  }

  /**
   * Spec: INV-90.
   * @param file - name, size and lastModified of the written file
   * @returns null when no file is shown
   * @purity non-pure
   */
  retarget(file: File, fileHandle: FileSystemFileHandle): CodeViewMeta | null {
    if (!this._file) return null;
    this._file = file;
    this._fileName = file.name;
    this._fileHandle = fileHandle;
    return { ...(this._meta as CodeViewMeta), fileName: file.name, fileSize: file.size, updatedAtStr: formatDateTime(file.lastModified) };
  }

  /**
   * Summary: When fileHandle is unavailable (the browser gives none, or this file came without one), the method shall show a toast (release test N5).
   * @param isCurrent - as for render
   * @param readText - (file) => Promise of the decoded LF text,
   *   in the encoding the file was opened with (INV-89); not given: file.text().
   *   It may answer null: the reload stops and nothing is drawn (the caller's
   *   questions after the read, INV-21 (2)-(4))
   * @returns null if fileHandle is unavailable,
   *   when readText answered null, or when it is no longer current
   * @purity non-pure
   */
  async reload(
    theme: 'light' | 'dark',
    isCurrent: () => boolean = () => true,
    readText: (file: File) => Promise<string | null> = (file) => file.text(),
  ): Promise<CodeViewMeta | null> {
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
   * @purity non-pure
   */
  recolor(): CodeViewMeta | null {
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
   * @purity non-pure
   */
  takeMissingLibraries(): string[] {
    const names = this._missing ? ["hljs"] : [];
    this._missing = false;
    return names;
  }

  /**
   * Spec: INV-86.
   * Summary: The method shall return null when highlight.js is not there (yet) or has no such language.
   * @param language - a highlight.js language id
   * @purity semi-pure-immutable
   */
  highlightText(text: string, language: string | null): string | null {
    if (!language || !this._hljs?.getLanguage(language)) return null;
    try {
      return this._hljs.highlight(text, { language }).value;
    } catch (_) {
      return null;
    }
  }

  /**
   * Spec: 11-g.
   * @purity semi-pure-mutable
   */
  isWaitingForHljs(): boolean {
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

  /** @purity non-pure */
  useLibrary(name: string, library: Library | null) {
    if (name === "hljs") this._hljs = library as HLJSApi;
  }

  // Section: private helpers

  /**
   * Summary: When theme is null (recolor), the method shall keep the theme.
   * @purity non-pure
   */
  _show(text: string, file: File, theme: 'light' | 'dark' | null): CodeViewMeta {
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
   * @param text - the text drawn
   * @purity non-pure
   */
  _markHiddenChars(text: string) {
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
    const limit = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), this._cfg.codeView.highlightWaitMs)));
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

  /** @purity semi-pure-immutable */
  _buildCodeBody(text: string, file: File): { html: string; lineCount: number; language: string } {
    const mapped = languageOfFileName(file.name);

    // Why: Unknown extensions and languages missing from the bundle are shown as
    // plaintext, because highlightAuto is slow on large files and guesses unreliably.
    let lang = mapped && this._hljs?.getLanguage(mapped) ? mapped : null;
    let highlighted;
    try {
      highlighted = lang
        ? (this._hljs as HLJSApi).highlight(text, { language: lang }).value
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

  /** @purity pure */
  _splitHighlightedLines(html: string): string[] {
    return splitHighlightedLines(html).lines;
  }

  /** @purity non-pure */
  _applyCodeTheme(theme: 'light' | 'dark') {
    applyTheme(theme);
  }
}
