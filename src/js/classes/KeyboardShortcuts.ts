import { isBlockDeleteFocusAllowed } from "../blockDeleteFocus.ts";
import { CONFIG } from "../config.ts";
import type { RoutedInput } from "../inputRoutes.ts";
import { isTypingTarget, isPageKeyKept, usesMoveKey } from "../utils.ts";
import ModalController from "./ModalController.ts";
import type BlockEditController from "./BlockEditController.ts";
import type CodeCommandPalette from "./CodeCommandPalette.ts";
import type CurrentCodeDocument from "./CurrentCodeDocument.ts";
import type FoldOrUnfoldJson from "./FoldOrUnfoldJson.ts";
import type DocumentFind from "./DocumentFind.ts";
import type DocumentIndex from "./DocumentIndex.ts";
import type EventTurn from "./EventTurn.ts";
import type { Press } from "./EventTurn.ts";
import type SmoothScrollEngine from "./SmoothScrollEngine.ts";
import type { BlockEditTarget } from "../blockEditPorts.ts";
import { headingPageKey, isCellBelowKey, isImeKey, isSecondSaveAsKey, shortcutLetter } from "../keyInput.ts";

/** Summary: The type shall hold what UIController hands to the keyboard shortcuts. */
type ShortcutParts = {
  turn: EventTurn;
  isApple: boolean;
  scrollEngine: SmoothScrollEngine;
  blockEdit: BlockEditController;
  currentCodeDocument: CurrentCodeDocument;
  foldOrUnfoldJson: FoldOrUnfoldJson;
  codeCommands: CodeCommandPalette | null;
  documentIndex: DocumentIndex | null;
  documentFind: DocumentFind | null;
  showCommittedBlocksForPaging: () => boolean;
  offer: (event: RoutedInput, input?: BlockEditTarget | { direction: -1 | 1 } | null, press?: Press) => void;
  chooseTheme: (theme: "light" | "dark") => void;
  reload: () => void;
  openNewTab: () => void;
  clear: () => void;
  toggleEditPalette: (key: KeyboardEvent) => void;
  requestSave: () => Promise<void>;
  requestSaveAs: () => Promise<void>;
  refreshDirtyMark: () => void;
  toast: (message: string) => void;
};

// Spec: 5.11, INV-52.
// Why: These one-key shortcuts wait while a block is about to open: an inserted one, or the first one of an empty document (owner ruling D5).
const ONE_KEY_SHORTCUTS = new Set(["i", "f", "l", "d", "r", "n", "c", "e", "p"]);

/**
 * Spec: INV-59 (a).
 * @purity semi-pure-mutable
 */
function isTextEntry(el: Element | null): boolean {
  if (!el) return false;
  return el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || (el as HTMLElement).isContentEditable === true;
}

// Section: non-pure

/**
 * Spec: 5.11, INV-14.
 * Summary: The class shall turn a key pressed on the page into the operation that it is a shortcut for.
 */
export default class KeyboardShortcuts {
  declare parts: ShortcutParts;
  declare _acceptedPagingKeys: Set<string>;
  /**
   * Spec: INV-146 (11).
   * Summary: The field shall hold the key that deleted a block, until it is let go.
   */
  declare _acceptedDeleteKey: string | null;

  /** @purity non-pure */
  constructor(parts: ShortcutParts) {
    this.parts = parts;
    this._acceptedPagingKeys = new Set();
    this._acceptedDeleteKey = null;
    /** @purity non-pure */
    const afterEdit = (run: () => void) => parts.turn.run(() => {
      let isCommitted = false;
      /** @purity non-pure */
      const commitOpenEdit = () => {
        isCommitted = parts.blockEdit.take("commitRequested");
      };
      /** @purity non-pure */
      const pageAfterCommit = () => {
        if (isCommitted && !parts.showCommittedBlocksForPaging()) return;
        run();
      };
      parts.turn.add(commitOpenEdit, pageAfterCommit);
    });
    parts.documentIndex?.connectPaging(parts.isApple, () => parts.scrollEngine.destroy(), afterEdit, () => parts.blockEdit.readerPaged());
  }

  // Section: pure

  /**
   * Spec: 5.11, INV-50.
   * Summary: The method shall return what goes with a key that changes the document: the unsaved mark is asked for after the change, also when it threw.
   * @purity pure
   */
  _changePress(e: KeyboardEvent): Press {
    /** @purity non-pure */
    return { accept: () => e.preventDefault(), handled: () => this.parts.refreshDirtyMark(), isHeld: e.repeat };
  }

  // Section: non-pure

  /**
   * Spec: 5.11.
   * @purity non-pure
   */
  listen() {
    /** @purity non-pure */
    document.addEventListener("keydown", this.parts.turn.entry((e) => {
      if (!e.repeat) this._forgetAcceptedKey(e.key);
      else if (e.key === this._acceptedDeleteKey) return e.preventDefault(); // Why: The first press closed the editor, so the browser would bookmark the page.
      // Spec: INV-14 (1).
      if (e.defaultPrevented) return;
      // Spec: INV-14 (2).
      if (this._handlePrimaryShortcut(e) || this._handleCellBelowKey(e)) return;
      if (this._handleHeadingPageKey(e)) return;
      // Spec: INV-14.
      // Why: The event target counts too, because Esc in the block editor closes it, so the focus has already left when the key reaches the document.
      if (isTypingTarget(document.activeElement) || isTypingTarget(e.target as Element | null)) return;
      if (this._handleCodeFoldKey(e)) return; // Summary: The fold key shall run before the modifier guard (INV-92).
      const hasModifier = e.ctrlKey || e.metaKey || e.altKey;
      if (hasModifier) return; // Spec: INV-14.
      if (ONE_KEY_SHORTCUTS.has(e.key)) this.parts.offer("oneKeyPressed", null, { left: () => this._runPageKey(e) });
      else this._runPageKey(e);
    }));

    /** @purity non-pure */
    document.addEventListener("keyup", this.parts.turn.entry((e) => {
      this._forgetAcceptedKey(e.key);
      if (e.key === "ArrowUp" || e.key === "ArrowDown")
        this.parts.scrollEngine.stopScroll();
    }));
  }

  /** @purity non-pure */
  _forgetAcceptedKey(key: string) {
    this._acceptedPagingKeys.delete(key);
    if (key === this._acceptedDeleteKey) this._acceptedDeleteKey = null;
  }

  /**
   * Spec: 5.11.
   * Summary: The method shall run a key that was pressed outside every text field, without a modifier.
   * @purity non-pure
   */
  _runPageKey(e: KeyboardEvent) {
    switch (e.key) {
      case "ArrowUp":
      case "ArrowDown":
        if (usesMoveKey(e.target as Element | null, e.key)) break; // Spec: INV-14 (8).
        e.preventDefault();
        this.parts.offer("scrollKeyPressed", { direction: e.key === "ArrowUp" ? -1 : 1 });
        break;
      case "i":
        this.parts.documentIndex?.cycle();
        break;
      case "f":
        e.preventDefault(); // Why: Otherwise the f is typed into the find box.
        this.parts.documentFind?.open();
        break;
      case "l":
        this.parts.chooseTheme("light");
        break;
      case "d":
        this.parts.chooseTheme("dark");
        break;
      case "r":
        this.parts.reload();
        break;
      case "n":
        this.parts.openNewTab();
        break;
      case "c":
        this.parts.clear();
        break;
      case "e":
        this.parts.toggleEditPalette(e);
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
        // Summary: In the code view Esc shall close the command palette, then Find, then the Index, and its edit mode stays (left by e / [Edit], SC-27).
        // Why: A held Esc acts once, and its repeats do nothing (owner ruling Q-a).
        if (!e.repeat) this.parts.offer("escapePressed");
        break;
    }
  }

  /**
   * Spec: INV-14 (9), INV-144 (7), 5.11.
   * @returns true for a paging chord, including when it stays with the browser
   * @purity non-pure
   */
  _handleHeadingPageKey(e: KeyboardEvent): boolean {
    const pagingKey = headingPageKey(e, this.parts.isApple);
    if (pagingKey === null) return false;
    const { direction, isPageKey } = pagingKey;
    const index = this.parts.documentIndex;
    if (!index?.isAvailable()) return true;
    if (ModalController.isAnyOpen()) return true;
    const keepsKey = isPageKey && (isPageKeyKept(document.activeElement, e.key) || isPageKeyKept(e.target as Element | null, e.key));
    if (keepsKey) return true;
    if (e.repeat) {
      if (this._acceptedPagingKeys.has(e.key)) e.preventDefault();
      return true;
    }
    /** @purity non-pure */
    const accept = () => {
      this._acceptedPagingKeys.add(e.key);
      e.preventDefault();
    };
    index.pageFromKey(direction, this.parts.blockEdit, accept);
    return true;
  }

  /**
   * Spec: INV-64, INV-118 (5)(6).
   * Summary: The method shall offer the key that goes to the cell below, pressed in an open cell or block editor; a held key goes on row by row.
   * @purity non-pure
   * @returns true when the key was such a one
   */
  _handleCellBelowKey(e: KeyboardEvent): boolean {
    if (!isCellBelowKey(e, this.parts.isApple)) return false;
    const pressed = e.target as Node | null;
    const isInEdit = this.parts.blockEdit.isEditorElement(pressed) || this.parts.blockEdit.isCellElement(pressed);
    if (isInEdit) this.parts.offer("cellBelowRequested", null, { accept: () => e.preventDefault() });
    return true;
  }

  /**
   * Spec: INV-92.
   * Why: A held key would repeat the fold, so it acts once.
   * @purity non-pure
   * @returns true when the key was taken
   */
  _handleCodeFoldKey(e: KeyboardEvent): boolean {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return false;
    const isOnlyAlt = e.altKey && !e.ctrlKey && !e.metaKey;
    const isOnlyCtrl = e.ctrlKey && !e.altKey && !e.metaKey;
    const isFoldKey = (this.parts.isApple ? isOnlyAlt : isOnlyCtrl) && !e.shiftKey && !isImeKey(e);
    if (!isFoldKey || !this.parts.foldOrUnfoldJson.canFold()) return false;
    e.preventDefault();
    if (!e.repeat) this.parts.foldOrUnfoldJson.fold(e.key === "ArrowLeft" ? "fold" : "unfold");
    return true;
  }

  /**
   * Spec: INV-92.
   * @purity non-pure
   */
  _toggleCodeCommands() {
    if (!this.parts.currentCodeDocument.document) return;
    if (!this.parts.foldOrUnfoldJson.canFold()) this.parts.toast(CONFIG.messages.codeEdit.foldJsonOnly);
    else this.parts.codeCommands?.toggle();
  }

  /**
   * Spec: INV-58, INV-59, INV-60, INV-74, INV-80.
   * Summary: The method shall send a primary-modifier shortcut where it belongs, and a key that nobody takes stays with the browser.
   * Why: A taken key has its default stopped, and it acts unless it is a repeat, so a held key acts once (owner ruling, 2026-10-21).
   * @purity non-pure
   * @returns true when the key is such a shortcut
   */
  _handlePrimaryShortcut(e: KeyboardEvent): boolean {
    const letter = isSecondSaveAsKey(e, this.parts.isApple) ? "s" : shortcutLetter(e, this.parts.isApple);
    if (letter === null) return false;
    const press: Press = { accept: () => e.preventDefault(), isHeld: e.repeat };
    const isFindKey = letter === "f" && !e.shiftKey && this.parts.documentFind;
    if (letter === "s") this._saveByKey(e);
    else if (isFindKey) this.parts.offer("findKeyPressed", null, press);
    else if (letter === "z" || letter === "y") this._undoByKey(letter, e);
    else if (!e.shiftKey) this._editByKey(letter, e, press);
    return true;
  }

  /**
   * Spec: INV-58, INV-90, INV-33.
   * Why: Owner ruling, 2026-10-21: the key is taken in every view, it saves in the Markdown view and the code view, and it starts inside the keydown.
   * @purity non-pure
   */
  _saveByKey(e: KeyboardEvent) {
    e.preventDefault();
    if (e.repeat) return;
    if (e.shiftKey || isSecondSaveAsKey(e, this.parts.isApple)) void this.parts.requestSaveAs();
    else void this.parts.requestSave();
  }

  /**
   * Spec: INV-59, INV-88.
   * Why: A text entry keeps the browser's Undo and Redo; the code editor handles the keys typed in it itself, and in a cell Undo is always by unit (ruling Q2), while the cell takes Redo itself.
   * Why: Redo (primary + Shift + Z, and Ctrl+Y outside Apple platforms) goes by the same rules (owner ruling D7), except in the block editor, where it is the browser's (ruling M5).
   * @purity non-pure
   */
  _undoByKey(letter: "z" | "y", e: KeyboardEvent) {
    const isRedo = letter === "z" ? e.shiftKey : !e.shiftKey && !this.parts.isApple;
    if (letter === "y" && !isRedo) return;
    const active = document.activeElement;
    if (this.parts.blockEdit.isEditorElement(active)) {
      if (!isRedo) this.parts.offer("undoKeyPressedInEditor", null, this._changePress(e));
      return;
    }
    if (isTextEntry(active) && !this.parts.blockEdit.isCellElement(active)) return;
    this.parts.offer(isRedo ? "redoRequested" : "undoRequested", null, this._changePress(e));
  }

  /**
   * Spec: INV-60, INV-59 (a), INV-74.
   * Summary: The method shall format the open editor or cell (B, I), or copy or cut the selected blocks (C, X).
   * Why: Owner rulings D3, D7: in edit mode with a block range the key copies or cuts the blocks' source, and otherwise (and in a text entry) it is the browser's.
   * @purity non-pure
   */
  _editByKey(letter: string, e: KeyboardEvent, press: Press) {
    if (letter === "d") {
      if (isBlockDeleteFocusAllowed(e, this.parts.blockEdit)) {
        const press = this._changePress(e);
        /** @purity non-pure */
        const accept = () => {
          this._acceptedDeleteKey = e.key;
          press.accept?.();
        };
        this.parts.offer("deleteBlockRequested", null, { ...press, accept }); // Spec: INV-146.
      }
      return;
    }
    if (letter === "b" || letter === "i") {
      const active = document.activeElement;
      const isInEdit = this.parts.blockEdit.isEditorElement(active) || this.parts.blockEdit.isCellElement(active);
      if (isInEdit || !isTextEntry(active)) this.parts.offer("formatKeyPressed", { kind: "format", command: letter === "b" ? "bold" : "italic" }, press);
      return;
    }
    if (letter !== "c" && letter !== "x") return;
    if (isTypingTarget(document.activeElement) || isTypingTarget(e.target as Element | null)) return;
    const range = this.parts.blockEdit.readSelectedBlockRange();
    if (range) this.parts.offer(letter === "c" ? "blockRangeCopyRequested" : "blockRangeCutRequested", range, this._changePress(e));
  }

  /**
   * Spec: INV-74.
   * Why: Owner ruling D8: in edit mode with a block range, its blocks are deleted as one unit, and otherwise the key is the browser's.
   * Why: The guards of listen ran (no text entry, no Ctrl / Meta / Alt), and Shift is not such a modifier, so Shift+Delete deletes too (owner ruling 2026-10-25).
   * Summary: The method shall act once for a held key, and do nothing during an IME composition.
   * @purity non-pure
   */
  _deleteBlockRange(e: KeyboardEvent) {
    const range = isImeKey(e) ? null : this.parts.blockEdit.readSelectedBlockRange();
    if (range) this.parts.offer("blockRangeDeleteRequested", range, this._changePress(e));
  }
}
