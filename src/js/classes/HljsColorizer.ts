// Spec: 5.8.1, 5.16.7, INV-129.
// Why: The data block of highlight.js holds this class (src/js/lazy/hljs.ts), so the page and the Worker color with the same code, and the file holds it once.
import hljs from "highlight.js/lib/common";
import type { CodeColorizerPort } from "../libraryPorts.ts";

// Why: This is highlight.js's own languageDetectRe, so "language--" of a fence whose info string is "-" is no language.
const LANGUAGE_CLASS_RE = /\blang(?:uage)?-([\w-]+)\b/i;
const NO_HIGHLIGHT_RE = /^no-?highlight$/i;

/** Summary: The class shall be the only code that calls highlight.js. */
export default class HljsColorizer implements CodeColorizerPort {
  declare _preparedLanguages: Set<string>;

  /** @purity non-pure */
  constructor() {
    this._preparedLanguages = new Set();
  }

  // Section: semi-pure-mutable

  /** @purity semi-pure-mutable */
  isKnownLanguage(language: string): boolean {
    return Boolean(hljs.getLanguage(language));
  }

  /** @purity semi-pure-mutable */
  detect(text: string): string | null {
    return hljs.highlightAuto(text).language || null;
  }

  /**
   * Why: highlight.js catches the engine's error (Firefox ends a slow expression with one) and returns the text without colors, as if all were well.
   * @purity semi-pure-mutable
   */
  color(text: string, language: string): { html: string; isFailed: boolean } {
    const { value, errorRaised } = hljs.highlight(text, { language });
    return { html: value, isFailed: Boolean(errorRaised) };
  }

  /** @purity semi-pure-mutable */
  hasLanguageName(block: HTMLElement): boolean {
    const classes = this._classesOf(block);
    return LANGUAGE_CLASS_RE.test(classes) || this._plainLanguageOf(classes) !== "";
  }

  /**
   * Spec: CON-03.
   * Why: highlightElement changes nothing in a block of a language it does not know or with data-highlighted (raw HTML can carry it), but it logs the block with its text.
   * Why: It also leaves a no-highlight block as it is, so the elements in that block must stay.
   * @purity semi-pure-mutable
   */
  _canColor(block: HTMLElement): boolean {
    if (block.dataset.highlighted) return false;
    const classes = this._classesOf(block);
    const named = LANGUAGE_CLASS_RE.exec(classes);
    if (named !== null) return this.isKnownLanguage(named[1]);
    return !NO_HIGHLIGHT_RE.test(this._plainLanguageOf(classes));
  }

  /**
   * Summary: The method shall return the first class that is a language name or no-highlight, as highlightElement reads the classes when none is language-* or lang-*, or "" when there is none.
   * @purity semi-pure-mutable
   * @param classes - _classesOf
   */
  _plainLanguageOf(classes: string): string {
    /** @purity semi-pure-mutable */
    const isLanguage = (name: string) => name !== "" && this.isKnownLanguage(name);
    return classes.split(/\s+/).find((name) => NO_HIGHLIGHT_RE.test(name) || isLanguage(name)) ?? "";
  }

  /**
   * Summary: The method shall return the classes of the block and of its pre, where highlightElement reads the language.
   * @purity semi-pure-mutable
   */
  _classesOf(block: HTMLElement): string {
    return `${block.className} ${(block.parentNode as Element | null)?.className ?? ""}`;
  }

  // Section: non-pure

  /**
   * Spec: INV-127 (7).
   * Why: highlight.js compiles the rules of a language when it first colors a text in it (about 5 ms, measured 2026-12-24).
   * @purity non-pure
   */
  prepare(language: string, sample: string) {
    if (this._preparedLanguages.has(language)) return;
    this._preparedLanguages.add(language);
    hljs.highlight(sample, { language });
  }

  /**
   * Spec: CON-03.
   * Why: highlightElement logs a block that holds elements (raw HTML) and then colors its text alone, so the elements go first.
   * @purity non-pure
   */
  colorBlock(block: HTMLElement) {
    if (!this._canColor(block)) return;
    if (block.children.length > 0) block.textContent = block.textContent;
    hljs.highlightElement(block);
  }
}
