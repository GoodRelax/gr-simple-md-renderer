import { CONFIG } from "../config.ts";
import { isSpellCheckedType, suspectWordsIn } from "../spellWords.ts";
import EventTimer from "./EventTimer.ts";
import type EventTurn from "./EventTurn.ts";
import type InvisibleCharOverlay from "./InvisibleCharOverlay.ts";
import type { DocumentToken } from "../documentTokens.ts";

export type BlockEditSpelling = {
  peek: () => { isKnown: (word: string, ignored?: ReadonlySet<string>) => boolean } | null;
  load: () => Promise<unknown>;
  lex: (text: string) => DocumentToken[];
  ignored: ReadonlySet<string>;
};

/** Summary: The type shall hold what the marks need of the open text box: its text, its block's type, the layer that draws them (null: none yet), and whether an IME composes in it now. */
type WatchedTextarea = {
  textarea: HTMLTextAreaElement;
  blockType: string | null;
  readOverlay: () => InvisibleCharOverlay | null;
  isComposing: () => boolean;
};

/**
 * Spec: INV-114.
 * Summary: The class shall draw the wavy lines under the words of the open block's text box that are not known.
 * Why: There is one for the page, because only one block is open, and the timer is of the open one.
 */
export default class BlockTextareaSpellMarks {
  declare turn: EventTurn;
  declare _spelling: BlockEditSpelling | null;
  declare _watched: WatchedTextarea | null;
  declare _timer: EventTimer;

  /** @purity non-pure */
  constructor(turn: EventTurn, spelling: BlockEditSpelling | null) {
    this.turn = turn;
    this._spelling = spelling;
    this._watched = null; // Summary: The field shall hold the open text box, or null when no block is open.
    // Spec: INV-114 (1).
    // Summary: The field shall start the check of the spelling after a typing pause.
    // Why: The check is no transition of a state machine, so it is work of its own in the queue.
    /** @purity non-pure */
    this._timer = new EventTimer(turn, () => turn.add(() => this.refresh()));
  }

  // Section: non-pure

  /** @purity non-pure */
  watch(watched: WatchedTextarea) {
    this._watched = watched;
  }

  /**
   * Spec: INV-114 (1).
   * Why: A key only sets the timer again, so the check runs after a pause.
   * @param pauseMs - 0: the first idle turn after the editor opened
   * @purity non-pure
   */
  checkSoon(pauseMs: number) {
    const canCheckSpelling = this._spelling && this._watched && isSpellCheckedType(this._watched.blockType);
    if (!canCheckSpelling) return;
    this.turn.run(() => this._timer.start(pauseMs)); // Why: A caller may come outside a turn (a text edit after a wait).
  }

  /**
   * Spec: INV-114 (1), INV-114 (4).
   * Why: Nothing runs while an IME composes, because its end checks again.
   * Why: The dictionary runs here the first time, never in the task that opens the editor.
   * @purity non-pure
   */
  refresh() {
    const spelling = this._spelling;
    const watched = this._watched;
    const overlay = watched?.readOverlay();
    const canCheckSpelling = spelling && watched && overlay && !watched.isComposing() && isSpellCheckedType(watched.blockType);
    if (!canCheckSpelling) return;
    const dictionary = spelling.peek();
    if (!dictionary) {
      /** @purity non-pure */
      const again = this.turn.entry(() => {
        if (this._watched === watched) this.refresh();
      });
      // Spec: INV-115 (2).
      // Why: A dictionary that cannot run draws no wavy lines, and there is nothing to tell here.
      /** @purity pure */
      const noLines = () => {};
      spelling.load().then(again, noLines);
      return;
    }
    const text = watched.textarea.value;
    const ranges = suspectWordsIn(text, spelling.lex, (word) => dictionary.isKnown(word, spelling.ignored), CONFIG.edit.invisibleMarkMaxChars);
    if (ranges) overlay.setSpellMarks(text, ranges);
  }

  /** @purity non-pure */
  stop() {
    this._watched = null;
    this.turn.run(() => this._timer.stop());
  }
}
