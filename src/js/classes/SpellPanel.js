// Summary: the spelling window (INV-113): the document's suspect words, going to them, suggestions, replacing and Ignore.
// Spec: INV-113, 5.22.1. A panel in the right column (#sidePanels), under Find
// and above the Index. The words come from spellWords.js and are judged by
// spellCheck.js; going to a word and coloring it take the path of Find
// (DocumentSearch: the n-th same text in the block's rendered text). Replacing
// is for the edit mode only and is one change for Undo (INV-48). The ignored
// words are kept in memory only, until the tab closes (owner ruling S5 = a).

import { placeSidePanels } from "../sidePanels.js";
import { countOccurrences } from "../textSearch.js";
import { spellWordsOf } from "../spellWords.js";
import { lookupForm, matchCase } from "../spellCheck.js";
import { textRanges } from "./DocumentSearch.js";
import InvisibleCharOverlay from "./InvisibleCharOverlay.js";

/** @typedef {import("./ScrollMemento.js").default} ScrollMemento */
/** @typedef {import("../spellCheck.js").SpellDictionary} SpellDictionary */
/** @typedef {{word: string, start: number, length: number}} SpellPlace */
/** @typedef {{key: string, word: string, places: SpellPlace[]}} SpellEntry */
/** @typedef {{button: HTMLButtonElement, column: HTMLElement, panel: HTMLElement, close: HTMLElement, status: HTMLElement, list: HTMLElement}} SpellElements */
/** @typedef {{getModel: () => import("./MarkdownBlockModel.js").default|null, blockElement: (blockId: number) => HTMLElement|null, replaceBody: (text: string, offset: number) => Promise<void>}} SpellDocuments */
/** @typedef {{beforeReplace: () => boolean, spelling: {load: () => Promise<SpellDictionary>, peek: () => SpellDictionary|null, lex: (text: string) => import("marked").Token[], ignored: Set<string>}, onIgnoredChanged: () => void}} SpellHost */

/** Spec: INV-113 (5). The CSS highlight of the word gone to (style.css ::highlight). */
export const SPELL_HIGHLIGHT = "grsmd-spell-current";
/** Spec: INV-113 (5). Where a word is scrolled to: as Find (INV-80 (4)). */
const REVEAL_RATIO = 0.25;
const REVEAL_MIN_PX = 8;
/**
 * Spec: INV-113 (7). How long after a press is lifted its click may still come.
 * Why: a page without a viewport meta waits about 300 ms on a touch screen before the click (a double tap zooms).
 */
const PRESS_CLICK_WAIT_MS = 1000;
/**
 * Summary: whether a character continues a word: an ASCII letter or an apostrophe (U+0027, U+2019).
 * @purity pure
 * @param {string|undefined} c
 * @returns {boolean}
 */
function isWordChar(c) {
  return c !== undefined && /[A-Za-z'\u2019]/.test(c);
}

/** Spec: INV-113 (7). What ends a press besides its click: no click comes after these. */
const PRESS_END_EVENTS = ["click", "pointercancel", "contextmenu"];

/**
 * Summary: the suspect words of a text, one entry per word (in lowercase), in the order they first appear.
 * @purity semi-pure-immutable
 * @param {Array<{word: string, start: number, length: number}>} words - spellWordsOf()
 * @param {{isKnown: (word: string, ignored: Set<string>) => boolean}} dictionary
 * @param {Set<string>} ignored
 * @returns {Array<{key: string, word: string, places: Array<{word: string, start: number, length: number}>}>}
 */
export function suspectEntries(words, dictionary, ignored) {
  /** @type {Map<string, SpellEntry>} */
  const byKey = new Map();
  /** @type {Map<string, boolean>} */
  const known = new Map(); // Why: A word is judged once, so it costs one dictionary lookup however often it appears.
  for (const place of words) {
    const key = lookupForm(place.word);
    let isKnown = known.get(key);
    if (isKnown === undefined) {
      isKnown = dictionary.isKnown(place.word, ignored);
      known.set(key, isKnown);
    }
    if (isKnown) continue;
    let entry = byKey.get(key);
    if (!entry) {
      entry = { key, word: place.word, places: [] };
      byKey.set(key, entry);
    }
    entry.places.push(place);
  }
  return [...byKey.values()];
}

export default class SpellPanel {
  /**
   * @param {SpellElements} elements - button, column, panel, close, status, list
   * @param {ScrollMemento} scrollMemento
   * @param {SpellDocuments} documents - getModel() (MarkdownBlockModel|null), blockElement(blockId), replaceBody(text, offset) -> Promise
   * @param {SpellHost} host - beforeReplace(): boolean, spelling ({load, peek, lex, ignored}), onIgnoredChanged()
   * @param {typeof import("../config.js").CONFIG.messages.spell} messages - CONFIG.messages.spell
   * @param {{maxListed: number, maxSuggestions: number}} limits - CONFIG.spell
   * @param {{idle?: (task: () => void) => void}} [options]
   * @purity non-pure
   */
  constructor(elements, scrollMemento, documents, host, messages, limits, { idle = (task) => setTimeout(task, 0) } = {}) {
    this.el = elements;
    this.scrollMemento = scrollMemento;
    this.documents = documents;
    this.host = host;
    this.messages = messages;
    this.limits = limits;
    this.idle = idle;
    this._mode = "unrendered";
    this._canReplace = false;
    /** @type {string|null} */
    this._text = null; // Why: the body the entries were made from, or null: not checked since it changed.
    /** @type {SpellEntry[]} */
    this._entries = [];
    /** @type {string|null} */
    this._selected = null; // Summary: the key of the selected row, or null: none.
    this._place = -1; // Summary: the index of the place gone to in the selected entry, or -1: none yet.
    /** @type {HTMLElement|null} */
    this._hit = null; // Summary: the block marked, or null.
    this._isCheckQueued = false; // Why: The flag queues one check per idle turn, so many changes before it cost one check.
    this._isPressed = false; // Summary: a pointer is down in the window (from pointerdown to pointerup).
    this._isCheckDeferred = false; // Summary: a check came while pressed; it runs after the press.
    this._pressTimer = 0; // Summary: ends a press whose click does not come (a timeout id), or 0: none.
    this._onResize = () => placeSidePanels(this.el.column, this.scrollMemento);
    this._wire();
  }

  /** @purity non-pure */
  _wire() {
    this.el.button.addEventListener("click", () => (this.isShown() ? this.hide() : this.open()));
    this.el.close.addEventListener("click", () => this.hide());
    /** @purity non-pure */
    this.el.panel.addEventListener("keydown", (/** @type {KeyboardEvent} */ e) => {
      if (e.key !== "Escape" || e.isComposing) return;
      // Spec: INV-113 (10). Inside the window Esc closes it at once.
      e.preventDefault();
      e.stopPropagation();
      this.hide();
    });
    // Spec: INV-113 (7). A press in the window commits an open editor first (with a mouse on pointerdown, with
    // touch or a pen on pointerup); the check that the commit asks for waits until the press's click has begun, so
    // the row under the pointer is not rebuilt before its click. A press with no click ends by a timer, a cancel, a
    // context menu or the window losing the focus.
    /** @purity non-pure */
    const released = () => {
      for (const type of PRESS_END_EVENTS) window.removeEventListener(type, released, true);
      window.removeEventListener("pointerup", armTimer, true);
      window.removeEventListener("blur", windowBlurred);
      clearTimeout(this._pressTimer);
      this._pressTimer = 0;
      this._isPressed = false;
      if (!this._isCheckDeferred) return;
      this._isCheckDeferred = false;
      // Why: On the click's capture the row's own handler has not run yet, so refresh() checks on a later turn, after it.
      this.refresh();
    };
    /** @purity non-pure */
    const armTimer = () => {
      clearTimeout(this._pressTimer);
      this._pressTimer = setTimeout(released, PRESS_CLICK_WAIT_MS);
    };
    /** @purity non-pure */
    const windowBlurred = (/** @type {FocusEvent} */ e) => {
      // Why: Only a blur of the window ends the press, because the editor's own blur (the press takes the focus from it) is not its end.
      if (e.target === window) released();
    };
    /** @purity non-pure */
    this.el.panel.addEventListener(
      "pointerdown",
      (/** @type {PointerEvent} */ e) => {
        if (e.button !== 0) return;
        // Why: a timer left by an earlier press without a click must not end this one.
        clearTimeout(this._pressTimer);
        this._pressTimer = 0;
        this._isPressed = true;
        for (const type of PRESS_END_EVENTS) window.addEventListener(type, released, true);
        window.addEventListener("pointerup", armTimer, true);
        window.addEventListener("blur", windowBlurred);
      },
      true,
    );
    /** @purity non-pure */
    this.el.list.addEventListener("click", (/** @type {MouseEvent} */ e) => {
      const button = /** @type {HTMLButtonElement|null|undefined} */ (/** @type {Element} */ (e.target).closest?.("button"));
      if (!button || !this.el.list.contains(button)) return;
      const key = /** @type {HTMLElement|null} */ (button.closest("[data-spell-key]"))?.dataset.spellKey;
      if (key === undefined) return;
      if (button.classList.contains("spell-word")) {
        // Why: A press that committed an editor left the list one change behind, so it checks first, then goes.
        if (this.host.spelling.peek() && this._bodyText() !== this._text) this._check();
        this._goNext(key);
      }
      else if (button.classList.contains("spell-ignore")) this._ignore(key);
      else if (button.classList.contains("spell-suggestion")) this._replace(key, /** @type {string} */ (button.dataset.suggestion));
    });
  }

  /** @returns {boolean} @purity semi-pure-immutable */
  isShown() {
    return !this.el.panel.hidden;
  }

  /**
   * Summary: the view mode; the window is for the Markdown view only (INV-113 (1)(10)).
   * @param {'unrendered'|'markdown'|'code'} mode
   * @purity non-pure
   */
  setMode(mode) {
    this._mode = mode;
    this.el.button.disabled = mode !== "markdown";
    if (mode !== "markdown") this.hide();
    else this.refresh();
  }

  /**
   * Summary: replacing is for the edit mode only (INV-113 (7)).
   * @param {boolean} canReplace
   * @purity non-pure
   */
  setReplaceEnabled(canReplace) {
    this._canReplace = canReplace;
    for (const button of /** @type {NodeListOf<HTMLButtonElement>} */ (this.el.list.querySelectorAll(".spell-suggestion"))) this._setSuggestionState(button);
  }

  /**
   * Summary: show the window and check the document.
   * @purity non-pure
   */
  open() {
    if (this.el.button.disabled || this.isShown()) return;
    this.el.panel.hidden = false;
    this.el.button.setAttribute("aria-expanded", "true");
    this._onResize();
    window.addEventListener("resize", this._onResize);
    this._text = null;
    this._check();
  }

  /** @purity non-pure */
  hide() {
    if (!this.isShown()) return;
    if (this.el.panel.contains(document.activeElement)) /** @type {HTMLElement} */ (document.activeElement).blur();
    this._clearHit();
    window.removeEventListener("resize", this._onResize);
    this.el.panel.hidden = true;
    this.el.button.setAttribute("aria-expanded", "false");
  }

  /**
   * Summary: the document changed: while shown, it is checked again once, when the page is idle (INV-113 (9)).
   * @purity non-pure
   */
  refresh() {
    if (!this.isShown() || this._isCheckQueued) return;
    this._isCheckQueued = true;
    /** @purity non-pure */
    this.idle(() => {
      this._isCheckQueued = false;
      if (this._isPressed) {
        this._isCheckDeferred = true;
        return;
      }
      if (this.isShown() && this._bodyText() !== this._text) this._check();
    });
  }

  /**
   * Summary: the ignored words (lookup forms), kept in memory only.
   * @returns {Set<string>}
   * @purity semi-pure-immutable
   */
  ignoredWords() {
    return this.host.spelling.ignored;
  }

  // Section: internals

  /** @returns {string} the model's body, or "" @purity semi-pure-immutable */
  _bodyText() {
    return this.documents.getModel()?.toBody() ?? "";
  }

  /**
   * Summary: check the document (after the dictionary has run) and show the list.
   * @purity non-pure
   */
  _check() {
    const spelling = this.host.spelling;
    const dictionary = spelling.peek();
    if (!dictionary) {
      this._showStatus(this.messages.loading);
      this.el.list.replaceChildren();
      /** @purity non-pure */
      const loaded = () => {
        if (this.isShown()) this._check();
      };
      /** @purity non-pure */
      const failed = () => {
        if (this.isShown()) this._showStatus(this.messages.failed);
      };
      spelling.load().then(loaded, failed);
      return;
    }
    const text = this._bodyText();
    this._text = text;
    this._entries = suspectEntries(spellWordsOf(text, spelling.lex), dictionary, spelling.ignored);
    if (!this._entries.some((e) => e.key === this._selected)) {
      this._selected = null;
      this._place = -1;
    }
    this._place = Math.min(this._place, (this._entry(this._selected)?.places.length ?? 0) - 1);
    this._render();
  }

  /**
   * @returns {SpellEntry|undefined}
   * @purity semi-pure-immutable
   * @param {string|null} key
   */
  _entry(key) {
    return this._entries.find((e) => e.key === key);
  }

  /**
   * @purity non-pure
   * @param {string} text
   */
  _showStatus(text) {
    this.el.status.textContent = text;
    this.el.status.hidden = text === "";
  }

  /**
   * Summary: the rows, the selected one with its suggestions; the focus stays on the row it was on.
   * @purity non-pure
   */
  _render() {
    const focusedKey = this.el.list.contains(document.activeElement) ? /** @type {HTMLElement|null} */ (/** @type {Element} */ (document.activeElement).closest("[data-spell-key]"))?.dataset.spellKey : undefined;
    const focusedClass = focusedKey === undefined ? null : [.../** @type {Element} */ (document.activeElement).classList].find((c) => c.startsWith("spell-"));
    const shown = this._entries.slice(0, this.limits.maxListed);
    if (this._entries.length === 0) this._showStatus(this.messages.none);
    else if (this._entries.length > shown.length) this._showStatus(this.messages.more(shown.length));
    else this._showStatus("");
    const dictionary = this.host.spelling.peek();
    /** @purity non-pure */
    const rows = shown.map((entry) => {
      const row = document.createElement("li");
      row.className = "spell-row";
      row.dataset.spellKey = entry.key;
      const word = document.createElement("button");
      word.type = "button";
      word.className = "spell-word";
      word.textContent = entry.word;
      if (entry.places.length > 1) {
        const count = document.createElement("span");
        count.className = "spell-count";
        count.textContent = this.messages.count(entry.places.length);
        word.append(" ", count);
      }
      word.setAttribute("aria-pressed", String(entry.key === this._selected));
      const ignore = document.createElement("button");
      ignore.type = "button";
      ignore.className = "spell-ignore";
      ignore.textContent = this.messages.ignore;
      row.append(word, ignore);
      if (entry.key === this._selected && dictionary) row.append(this._suggestionsOf(entry, dictionary));
      return row;
    });
    this.el.list.replaceChildren(...rows);
    if (focusedKey !== undefined && focusedClass) {
      const row = /** @type {HTMLElement[]} */ ([...this.el.list.children]).find((r) => r.dataset.spellKey === focusedKey);
      /** @type {{querySelector: (selectors: string) => HTMLElement|null}|undefined} */ (row)?.querySelector(`.${focusedClass}`)?.focus({ preventScroll: true });
    }
  }

  /**
   * Summary: the suggestions under the selected row (INV-113 (6)), or the "no suggestions" line.
   * @purity non-pure
   * @param {SpellEntry} entry
   * @param {SpellDictionary} dictionary
   * @returns {HTMLDivElement}
   */
  _suggestionsOf(entry, dictionary) {
    const box = document.createElement("div");
    box.className = "spell-suggestions";
    const suggestions = dictionary.suggest(entry.key, this.limits.maxSuggestions);
    if (suggestions.length === 0) {
      const none = document.createElement("p");
      none.className = "spell-no-suggestions";
      none.textContent = this.messages.noSuggestions;
      box.append(none);
      return box;
    }
    for (const suggestion of suggestions) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "spell-suggestion";
      button.dataset.suggestion = suggestion;
      button.textContent = matchCase(entry.word, suggestion);
      this._setSuggestionState(button);
      box.append(button);
    }
    return box;
  }

  /**
   * @purity non-pure
   * @param {HTMLButtonElement} button
   */
  _setSuggestionState(button) {
    button.disabled = !this._canReplace;
    if (this._canReplace) button.removeAttribute("title");
    else button.title = this.messages.editOnly;
  }

  /**
   * Summary: go to the next place of a word (the first for a newly selected row), round to the first after the last.
   * @purity non-pure
   * @param {string} key
   */
  _goNext(key) {
    const entry = this._entry(key);
    if (!entry) return;
    if (this._selected !== key) {
      this._selected = key;
      this._place = 0;
    } else {
      this._place = (this._place + 1) % entry.places.length;
    }
    this._render();
    this._go(entry.places[this._place]);
  }

  /**
   * Summary: mark the block of a place, color the word there and scroll to it, as Find does (INV-80 (4)).
   * @purity non-pure
   * @param {SpellPlace} place
   */
  _go(place) {
    this._clearHit();
    const model = this.documents.getModel();
    const id = model ? model.blockIdAt(place.start) : null;
    const element = id === null ? null : this.documents.blockElement(id);
    if (!element) return;
    element.classList.add("spell-hit");
    this._hit = element;
    const before = /** @type {string} */ (this._text).slice(/** @type {import("./MarkdownBlockModel.js").default} */ (model).startOffsetOf(/** @type {number} */ (id)), place.start);
    const nth = countOccurrences(before, place.word);
    const current = textRanges(element, place.word, true, nth + 1)[nth] ?? null;
    if (current && typeof Highlight === "function") CSS.highlights.set(SPELL_HIGHLIGHT, new Highlight(current));
    const target = current ?? element;
    const box = /** @type {HTMLElement} */ (current ? current.startContainer.parentElement : target);
    box.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    const shown = window.innerHeight - this.scrollMemento.shownTop();
    this.scrollMemento.scrollTargetTo(target, Math.max(REVEAL_MIN_PX, REVEAL_RATIO * shown));
  }

  /** @purity non-pure */
  _clearHit() {
    this._hit?.classList.remove("spell-hit");
    this._hit = null;
    if (typeof Highlight === "function") CSS.highlights.delete(SPELL_HIGHLIGHT);
  }

  /**
   * Summary: Ignore: the word is not shown again in this tab (INV-113 (8)); nothing is stored.
   * @purity non-pure
   * @param {string} key
   */
  _ignore(key) {
    this.host.spelling.ignored.add(key);
    if (this._selected === key) {
      this._selected = null;
      this._place = -1;
      this._clearHit();
    }
    const hadFocus = this.el.list.contains(document.activeElement);
    const index = this._entries.findIndex((e) => e.key === key);
    const dictionary = this.host.spelling.peek();
    const ignored = this.host.spelling.ignored;
    // Spec: INV-113 (3)(8). The rows the ignored word makes known go too (its possessive: Firefox's).
    this._entries = this._entries.filter((e) => e.key !== key && !dictionary?.isKnown(e.word, ignored));
    if (this._selected !== null && !this._entry(this._selected)) {
      this._selected = null;
      this._place = -1;
      this._clearHit();
    }
    this._render();
    // Why: The focused row is gone, so the focus goes to the row that took its place (or the one before), not to the page.
    if (hadFocus) {
      const words = this.el.list.querySelectorAll(".spell-word");
      /** @type {HTMLElement} */ (words[Math.min(index, words.length - 1)] ?? this.el.close).focus();
    }
    this.host.onIgnoredChanged();
  }

  /**
   * Summary: replace the place gone to with a suggestion, one change for Undo (INV-113 (7)).
   * Spec: INV-113 (7). The open editor is committed first; a commit that changed
   * the place's text replaces nothing and checks again. With no place gone to
   * yet, the press goes to the first place only.
   * @purity non-pure
   * @param {string} key
   * @param {string} suggestion
   */
  _replace(key, suggestion) {
    if (!this._canReplace || this._selected !== key) return;
    const entry = this._entry(key);
    if (!entry) return;
    if (this._place < 0) return this._goNext(key);
    if (!this.host.beforeReplace()) return;
    const body = this._bodyText();
    // Spec: INV-113 (7). The commit may have changed the text before the place: the place moves with it.
    const [moved] = InvisibleCharOverlay.shiftMarks(/** @type {string} */ (this._text), body, [entry.places[this._place]]);
    const place = moved ? { ...entry.places[this._place], start: moved.start } : null;
    // Why: A change that touches the word (recieve -> recieves) leaves its letters but makes another word, so the list is checked again.
    if (!place || body.slice(place.start, place.start + place.length) !== place.word || isWordChar(body[place.start - 1]) || isWordChar(body[place.start + place.length])) {
      this._check();
      return;
    }
    const replacement = matchCase(place.word, suggestion);
    const text = body.slice(0, place.start) + replacement + body.slice(place.start + place.length);
    const after = place.start + replacement.length;
    this._clearHit();
    /** @purity non-pure */
    void this.documents.replaceBody(text, place.start).then(() => {
      if (!this.isShown()) return;
      if (this._bodyText() !== this._text) this._check();
      const still = this._entry(key);
      if (!still) return;
      const next = still.places.findIndex((p) => p.start >= after);
      this._selected = key;
      this._place = (next < 0 ? 0 : next) - 1;
      this._goNext(key);
    });
  }
}
