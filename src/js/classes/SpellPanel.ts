// Summary: The spelling panel (INV-113) shall list the document's suspect words, go to them, and offer suggestions, replacing and Ignore.
// Spec: INV-113, 5.22.1.
// Why: owner ruling S5 = a: the ignored words are kept in memory only, until the tab closes.

import { placeSidePanels } from "../sidePanels.ts";
import { countOccurrences } from "../textSearch.ts";
import { spellWordsOf, isWordChar } from "../spellWords.ts";
import { cell, choice, row, selectCell } from "../stateTable.ts";
import { findTextRanges, measureRevealGapPx } from "../domTextRanges.ts";
import EventDispatcher from "./EventDispatcher.ts";
import EventTimer from "./EventTimer.ts";
import type EventTurn from "./EventTurn.ts";
import type ScrollMemento from "./ScrollMemento.ts";
import type { SpellDictionary } from "../spellCheck.ts";
import type { TableEntry } from "../stateTable.ts";
import type MarkdownBlockModel from "./MarkdownBlockModel.ts";
import type { CONFIG } from "../config.ts";
import type { DocumentToken } from "../documentTokens.ts";
import { isImeKey } from "../keyInput.ts";
import { shiftMarks } from "../textChanges.ts";
import { lookupForm, matchCase } from "../wordForms.ts";

type SpellPlace = { word: string; start: number; length: number };
type SpellEntry = { key: string; word: string; places: SpellPlace[] };
type SpellElements = {
  button: HTMLButtonElement;
  column: HTMLElement;
  panel: HTMLElement;
  close: HTMLElement;
  status: HTMLElement;
  list: HTMLElement;
};
type SpellDocuments = {
  getModel: () => MarkdownBlockModel | null;
  getBody: () => string;
  blockElement: (blockId: number) => HTMLElement | null;
  replaceBody: (text: string, offset: number) => Promise<void>;
};
type SpellHost = {
  turn: EventTurn;
  beforeReplace: (then: () => void) => boolean;
  spelling: {
    load: () => Promise<SpellDictionary>;
    peek: () => SpellDictionary | null;
    lex: (text: string) => DocumentToken[];
    ignored: ReadonlySet<string>;
    ignore: (key: string) => void;
  };
  onIgnoredChanged: () => void;
};

/**
 * Spec: INV-113 (5).
 * Summary: The constant shall hold the name of the CSS highlight of the word gone to (style.css ::highlight).
 */
const SPELL_HIGHLIGHT = "grsmd-spell-current";
/**
 * Spec: INV-113 (7).
 * Summary: The constant shall hold how long after a press is lifted its click may still come.
 * Why: a page without a viewport meta waits about 300 ms on a touch screen before the click (a double tap zooms).
 */
const PRESS_CLICK_WAIT_MS = 1000;

/**
 * Spec: INV-113 (7).
 * Summary: The constant shall hold the events that end a press: its click, and the events after which no click comes.
 */
const PRESS_END_EVENTS = ["click", "pointercancel", "contextmenu"];

const IDLE = "idle";
const CHECK_QUEUED = "checkQueued";
const PRESSED = "pressed";
const PRESSED_CHECK_QUEUED = "pressedWithCheckQueued";
const PRESSED_CHECK_DEFERRED = "pressedWithCheckDeferred";
/** @purity pure */
const checkTransitions = (...cells: (TableEntry | null)[]) => row([IDLE, CHECK_QUEUED, PRESSED, PRESSED_CHECK_QUEUED, PRESSED_CHECK_DEFERRED], cells);

/**
 * Spec: 11-o, INV-113 (7).
 * Why: A press in the window commits an open editor, and the check that the commit asks for waits until the
 * press's click has begun, so that the row under the pointer is not rebuilt before its click.
 */
export const spellCheckStateMachine: Readonly<Record<string, Readonly<Record<string, TableEntry | null>>>> = Object.freeze({
  // Why: Many changes before the idle turn cost one check, because only the first one asks for a turn.
  checkRequested: checkTransitions(
    cell(CHECK_QUEUED, ["askIdleTurn"], "isWindowShown"),
    null,
    cell(PRESSED_CHECK_QUEUED, ["askIdleTurn"], "isWindowShown"),
    null,
    cell(PRESSED_CHECK_QUEUED, ["askIdleTurn"], "isWindowShown"),
  ),
  idleTurnArrived: checkTransitions(
    null,
    choice(cell(IDLE, ["checkDocument"], "isListOutdated"), cell(IDLE, [])),
    null,
    cell(PRESSED_CHECK_DEFERRED, []),
    null,
  ),
  pressStarted: checkTransitions(
    cell(PRESSED, ["watchPressEnd"]),
    cell(PRESSED_CHECK_QUEUED, ["watchPressEnd"]),
    cell(PRESSED, ["watchPressEnd"]),
    cell(PRESSED_CHECK_QUEUED, ["watchPressEnd"]),
    cell(PRESSED_CHECK_DEFERRED, ["watchPressEnd"]),
  ),
  pointerLifted: checkTransitions(
    null,
    null,
    cell(PRESSED, ["startPressTimer"]),
    cell(PRESSED_CHECK_QUEUED, ["startPressTimer"]),
    cell(PRESSED_CHECK_DEFERRED, ["startPressTimer"]),
  ),
  pressEnded: checkTransitions(
    null,
    null,
    cell(IDLE, ["unwatchPressEnd"]),
    cell(CHECK_QUEUED, ["unwatchPressEnd"]),
    // Why: On the click's capture the row's own handler has not run yet, so the check comes on a later turn, after it.
    choice(cell(CHECK_QUEUED, ["unwatchPressEnd", "askIdleTurn"], "isWindowShown"), cell(IDLE, ["unwatchPressEnd"])),
  ),
});

/**
 * Summary: The function shall return the suspect words of a text, one entry per word (in lowercase), in the order they first appear.
 * @purity semi-pure-immutable
 * @param words - spellWordsOf()
 */
export function suspectEntries(
  words: Array<{ word: string; start: number; length: number }>,
  dictionary: { isKnown: (word: string, ignored: ReadonlySet<string>) => boolean },
  ignored: ReadonlySet<string>,
): Array<{ key: string; word: string; places: Array<{ word: string; start: number; length: number }> }> {
  const byKey: Map<string, SpellEntry> = new Map();
  const known: Map<string, boolean> = new Map(); // Why: A word is judged once, so it costs one dictionary lookup however often it appears.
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

// Section: non-pure

export default class SpellPanel {
  declare el: SpellElements;
  declare scrollMemento: ScrollMemento;
  declare documents: SpellDocuments;
  declare host: SpellHost;
  declare messages: typeof CONFIG.messages.spell;
  declare limits: { maxListed: number; maxSuggestions: number };
  declare idle: ((task: () => void) => void) | null;
  declare _mode: string;
  declare _canReplace: boolean;
  declare _text: string | null;
  declare _entries: SpellEntry[];
  declare _selected: string | null;
  declare _place: number;
  declare _hit: HTMLElement | null;
  declare _currentSpellCheckState: string;
  declare _events: EventDispatcher<string>;
  declare _pressTimer: EventTimer;
  declare _onPressEnded: () => void;
  declare _onPointerLifted: () => void;
  declare _onFocusLost: (e: FocusEvent) => void;
  declare _onResize: () => void;

  /**
   * @param elements - button, column, panel, close, status, list
   * @param documents - getModel() (MarkdownBlockModel|null), getBody(), blockElement(blockId), replaceBody(text, offset) -> Promise
   * @param host - beforeReplace(then): boolean, spelling ({load, peek, lex, ignored, ignore}), onIgnoredChanged()
   * @param messages - CONFIG.messages.spell
   * @param limits - CONFIG.spell
   * @purity non-pure
   */
  constructor(
    elements: SpellElements,
    scrollMemento: ScrollMemento,
    documents: SpellDocuments,
    host: SpellHost,
    messages: typeof CONFIG.messages.spell,
    limits: { maxListed: number; maxSuggestions: number },
    { idle = null }: { idle?: ((task: () => void) => void) | null } = {},
  ) {
    this.el = elements;
    this.scrollMemento = scrollMemento;
    this.documents = documents;
    this.host = host;
    this.messages = messages;
    this.limits = limits;
    this.idle = idle;
    this._mode = "unrendered";
    this._canReplace = false;
    this._text = null; // Summary: The field shall hold the body the entries were made from, or null when it must be checked again.
    this._entries = [];
    this._selected = null; // Summary: The field shall hold the key of the selected row, or null for none.
    this._place = -1; // Summary: The field shall hold the index of the place gone to in the selected entry, or -1 for none yet.
    this._hit = null; // Summary: The field shall hold the block marked, or null.
    this._currentSpellCheckState = IDLE;
    const { turn } = host;
    this._events = new EventDispatcher(turn, (event) => this._step(event));
    this._pressTimer = new EventTimer(turn, () => this._events.post("pressEnded")); // Summary: The field shall end a press whose click does not come.
    this._onPressEnded = turn.entry(() => this._events.post("pressEnded"));
    this._onPointerLifted = turn.entry(() => this._events.post("pointerLifted"));
    /** @purity non-pure */
    this._onFocusLost = turn.entry((e: FocusEvent) => {
      // Why: Only a blur of the window ends the press, because the editor's own blur (the press takes the focus from it) is not its end.
      if (e.target === window) this._events.post("pressEnded");
    });
    this._onResize = turn.entry(() => placeSidePanels(this.el.column, this.scrollMemento));
    this._wire();
  }

  // Section: semi-pure-immutable

  /** @purity semi-pure-immutable */
  isShown(): boolean {
    return !this.el.panel.hidden;
  }

  /**
   * Summary: The method shall return the ignored words as lookup forms, kept in memory only.
   * @purity semi-pure-immutable
   */
  ignoredWords(): ReadonlySet<string> {
    return this.host.spelling.ignored;
  }

  // Section: semi-pure-immutable: internals

  /**
   * @returns the model's body, or ""
   * @purity semi-pure-immutable
   */
  _bodyText(): string {
    return this.documents.getBody();
  }

  /** @purity semi-pure-immutable */
  _entry(key: string | null): SpellEntry | undefined {
    return this._entries.find((e) => e.key === key);
  }

  // Section: non-pure

  /** @purity non-pure */
  setMode(mode: 'unrendered' | 'markdown' | 'code') {
    this._mode = mode;
    this.el.button.disabled = mode !== "markdown";
    if (mode !== "markdown") this.hide();
    else this.refresh();
  }

  /** @purity non-pure */
  setReplaceEnabled(canReplace: boolean) {
    this._canReplace = canReplace;
    for (const button of this.el.list.querySelectorAll(".spell-suggestion") as NodeListOf<HTMLButtonElement>) this._setSuggestionState(button);
  }

  /**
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
    if (this.el.panel.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    this._clearHit();
    window.removeEventListener("resize", this._onResize);
    this.el.panel.hidden = true;
    this.el.button.setAttribute("aria-expanded", "false");
  }

  /**
   * Summary: When the document changed and the window is shown, the method shall check it again once, when the page is idle.
   * @purity non-pure
   */
  refresh() {
    this.host.turn.run(() => this._events.post("checkRequested"));
  }

  /** @purity non-pure */
  _wire() {
    const { turn } = this.host;
    this.el.button.addEventListener("click", turn.entry(() => (this.isShown() ? this.hide() : this.open())));
    this.el.close.addEventListener("click", turn.entry(() => this.hide()));
    /** @purity non-pure */
    this.el.panel.addEventListener("keydown", turn.entry((e: KeyboardEvent) => {
      if (e.key !== "Escape" || isImeKey(e)) return;
      // Spec: INV-113 (10).
      e.preventDefault();
      e.stopPropagation();
      this.hide();
    }));
    // Spec: INV-113 (7).
    /** @purity non-pure */
    this.el.panel.addEventListener(
      "pointerdown",
      turn.entry((e: PointerEvent) => {
        if (e.button === 0) this._events.post("pressStarted");
      }),
      true,
    );
    /** @purity non-pure */
    this.el.list.addEventListener("click", turn.entry((e: MouseEvent) => {
      const button = (e.target as Element).closest?.("button") as HTMLButtonElement | null | undefined;
      if (!button || !this.el.list.contains(button)) return;
      const key = (button.closest("[data-spell-key]") as HTMLElement | null)?.dataset.spellKey;
      if (key === undefined) return;
      if (button.classList.contains("spell-word")) {
        // Why: A press that committed an editor left the list one change behind, so it checks first, then goes.
        if (this.host.spelling.peek() && this._bodyText() !== this._text) this._check();
        this._goNext(key);
      }
      else if (button.classList.contains("spell-ignore")) this._ignore(key);
      else if (button.classList.contains("spell-suggestion")) this._replace(key, button.dataset.suggestion as string);
    }));
  }

  // Section: non-pure: internals

  /**
   * Spec: 11-o.
   * @purity non-pure
   */
  _step(event: string) {
    const isGuardTrue = (guard: string) => this.isShown() && (guard === "isWindowShown" || this._bodyText() !== this._text);
    const next = selectCell(spellCheckStateMachine[event][this._currentSpellCheckState], isGuardTrue);
    if (!next) return;
    this._currentSpellCheckState = next.to;
    for (const action of next.actions) {
      switch (action) {
        case "askIdleTurn":
          this._askIdleTurn();
          break;
        case "checkDocument":
          this._check();
          break;
        case "startPressTimer":
          this._pressTimer.start(PRESS_CLICK_WAIT_MS);
          break;
        case "watchPressEnd":
          this._watchPressEnd();
          break;
        case "unwatchPressEnd":
          this._unwatchPressEnd();
          break;
      }
    }
  }

  /** @purity non-pure */
  _askIdleTurn() {
    /** @purity non-pure */
    const arrived = this.host.turn.entry(() => this._events.post("idleTurnArrived"));
    if (this.idle) this.idle(arrived);
    else setTimeout(arrived, 0);
  }

  /** @purity non-pure */
  _watchPressEnd() {
    this._pressTimer.stop(); // Why: A timer left by an earlier press without a click must not end this one.
    for (const type of PRESS_END_EVENTS) window.addEventListener(type, this._onPressEnded, true);
    window.addEventListener("pointerup", this._onPointerLifted, true);
    window.addEventListener("blur", this._onFocusLost);
  }

  /** @purity non-pure */
  _unwatchPressEnd() {
    for (const type of PRESS_END_EVENTS) window.removeEventListener(type, this._onPressEnded, true);
    window.removeEventListener("pointerup", this._onPointerLifted, true);
    window.removeEventListener("blur", this._onFocusLost);
    this._pressTimer.stop();
  }

  /**
   * Summary: The method shall check the document (after the dictionary has run) and show the list.
   * @purity non-pure
   */
  _check() {
    const spelling = this.host.spelling;
    const dictionary = spelling.peek();
    if (!dictionary) {
      this._showStatus(this.messages.loading);
      this.el.list.replaceChildren();
      /** @purity non-pure */
      const loaded = this.host.turn.entry(() => {
        if (this.isShown()) this._check();
      });
      /** @purity non-pure */
      const failed = this.host.turn.entry(() => {
        if (this.isShown()) this._showStatus(this.messages.failed);
      });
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

  /** @purity non-pure */
  _showStatus(text: string) {
    this.el.status.textContent = text;
    this.el.status.hidden = text === "";
  }

  /**
   * Summary: The method shall show the rows, the selected one with its suggestions, and leave the focus on the row it was on.
   * @purity non-pure
   */
  _render() {
    const focusedKey = this.el.list.contains(document.activeElement) ? ((document.activeElement as Element).closest("[data-spell-key]") as HTMLElement | null)?.dataset.spellKey : undefined;
    const focusedClass = focusedKey === undefined ? null : [...(document.activeElement as Element).classList].find((c) => c.startsWith("spell-"));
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
      const arrow = document.createElement("span");
      arrow.className = "spell-word-arrow";
      arrow.setAttribute("aria-hidden", "true");
      word.append(arrow);
      const isSelected = entry.key === this._selected;
      const isExpanded = isSelected && dictionary !== null;
      word.setAttribute("aria-pressed", String(isSelected));
      word.setAttribute("aria-expanded", String(isExpanded));
      const ignore = document.createElement("button");
      ignore.type = "button";
      ignore.className = "spell-ignore";
      ignore.textContent = this.messages.ignore;
      row.append(word, ignore);
      if (isExpanded) row.append(this._suggestionsOf(entry, dictionary));
      return row;
    });
    this.el.list.replaceChildren(...rows);
    if (focusedKey !== undefined && focusedClass) {
      const row = ([...this.el.list.children] as HTMLElement[]).find((r) => r.dataset.spellKey === focusedKey);
      (row as { querySelector: (selectors: string) => HTMLElement | null } | undefined)?.querySelector(`.${focusedClass}`)?.focus({ preventScroll: true });
    }
  }

  /**
   * Summary: The method shall return the suggestions under the selected row (INV-113 (6)), or the "no suggestions" line.
   * @purity non-pure
   */
  _suggestionsOf(entry: SpellEntry, dictionary: SpellDictionary): HTMLDivElement {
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

  /** @purity non-pure */
  _setSuggestionState(button: HTMLButtonElement) {
    button.disabled = !this._canReplace;
    if (this._canReplace) button.removeAttribute("title");
    else button.title = this.messages.editOnly;
  }

  /**
   * Summary: The method shall go to the next place of a word (the first for a newly selected row), round to the first after the last.
   * @purity non-pure
   */
  _goNext(key: string) {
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
   * Summary: The method shall mark the block of a place, color the word there and scroll to it, as Find does (INV-80 (4)).
   * @purity non-pure
   */
  _go(place: SpellPlace) {
    this._clearHit();
    const model = this.documents.getModel();
    const id = model ? model.blockIdAt(place.start) : null;
    const element = id === null ? null : this.documents.blockElement(id);
    if (!element) return;
    element.classList.add("spell-hit");
    this._hit = element;
    const before = (this._text as string).slice((model as MarkdownBlockModel).startOffsetOf(id as number), place.start);
    const nth = countOccurrences(before, place.word);
    const current = findTextRanges(element, place.word, true, nth + 1)[nth] ?? null;
    if (current && typeof Highlight === "function") CSS.highlights.set(SPELL_HIGHLIGHT, new Highlight(current));
    const target = current ?? element;
    const box = (current ? current.startContainer.parentElement : target) as HTMLElement;
    box.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    this.scrollMemento.scrollTargetTo(target, measureRevealGapPx(this.scrollMemento.shownTopEdge()));
  }

  /** @purity non-pure */
  _clearHit() {
    this._hit?.classList.remove("spell-hit");
    this._hit = null;
    if (typeof Highlight === "function") CSS.highlights.delete(SPELL_HIGHLIGHT);
  }

  /**
   * Summary: The method shall show the word no more in this tab (INV-113 (8)) and store nothing.
   * @purity non-pure
   */
  _ignore(key: string) {
    this.host.spelling.ignore(key);
    if (this._selected === key) {
      this._selected = null;
      this._place = -1;
      this._clearHit();
    }
    const hadFocus = this.el.list.contains(document.activeElement);
    const index = this._entries.findIndex((e) => e.key === key);
    const dictionary = this.host.spelling.peek();
    const ignored = this.host.spelling.ignored;
    // Spec: INV-113 (3)(8).
    // Why: An ignored word makes its possessive known too (Firefox's), so those rows go as well.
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
      ((words[Math.min(index, words.length - 1)] ?? this.el.close) as HTMLElement).focus();
    }
    this.host.onIgnoredChanged();
  }

  /**
   * Summary: The method shall replace the place gone to with a suggestion, as one change for Undo (INV-113 (7)).
   * Spec: INV-113 (7).
   * @purity non-pure
   */
  _replace(key: string, suggestion: string) {
    if (!this._canReplace || this._selected !== key) return;
    const entry = this._entry(key);
    if (!entry) return;
    if (this._place < 0) return this._goNext(key);
    this.host.beforeReplace(() => this._replacePlace(key, entry.places[this._place], suggestion));
  }

  /**
   * Spec: INV-113 (7).
   * Summary: The method shall replace the word at the place in the text as it is once the open edits are in it, and go to the next place of the word.
   * @param was - the place in the text that was checked
   * @purity non-pure
   */
  _replacePlace(key: string, was: SpellPlace, suggestion: string) {
    const body = this._bodyText();
    // Spec: INV-113 (7).
    // Why: The commit may have changed the text before the place, so the place moves with it.
    const [moved] = shiftMarks(this._text as string, body, [was]);
    const place = moved ? { ...was, start: moved.start } : null;
    // Why: A change that touches the word (recieve -> recieves) leaves its letters but makes another word, so the list is checked again.
    const isWordStillThere =
      place && body.slice(place.start, place.start + place.length) === place.word && !isWordChar(body[place.start - 1]) && !isWordChar(body[place.start + place.length]);
    if (!isWordStillThere) {
      this._check();
      return;
    }
    const replacement = matchCase(place.word, suggestion);
    const text = body.slice(0, place.start) + replacement + body.slice(place.start + place.length);
    const after = place.start + replacement.length;
    this._clearHit();
    /** @purity non-pure */
    void this.documents.replaceBody(text, place.start).then(this.host.turn.entry(() => {
      if (!this.isShown()) return;
      if (this._bodyText() !== this._text) this._check();
      const still = this._entry(key);
      if (!still) return;
      const next = still.places.findIndex((p) => p.start >= after);
      this._selected = key;
      this._place = (next < 0 ? 0 : next) - 1;
      this._goNext(key);
    }));
  }
}
