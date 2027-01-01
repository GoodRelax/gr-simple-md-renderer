import { CONFIG } from "../config.ts";
import BlockCaretMap from "./BlockCaretMap.ts";
import BlockTextareaHeight from "./BlockTextareaHeight.ts";
import ClipboardLink from "./ClipboardLink.ts";
import MarkdownTextOps from "./MarkdownTextOps.ts";
import { attemptEach, throwFirst } from "../attemptEach.ts";
import { sourceOffsetFor } from "../caretMatching.ts";
import { matchedTextStyle } from "../editorTextStyle.ts";
import { rememberHeadingPreviewContents } from "../headingPreviewContents.ts";
import { isImeKey } from "../keyInput.ts";
import { errorNameForLog } from "../textTransforms.ts";
import { keepTextFromBrowser } from "../unkeptText.ts";
import type BlockTextareaSpellMarks from "./BlockTextareaSpellMarks.ts";
import type EventTurn from "./EventTurn.ts";
import type InvisibleCharOverlay from "./InvisibleCharOverlay.ts";
import type { CapturedAnchor } from "./KeepReadingPlace.ts";
import type MarkdownRenderer from "./MarkdownRenderer.ts";
import type { TextEdit } from "./MarkdownTextOps.ts";
import type OpenedBlock from "./OpenedBlock.ts";
import type ScrollMemento from "./ScrollMemento.ts";
import type { BlockEditTarget, BlockTarget, BlockTextEntryNeeds, BlockTextEntryPort, CaretLine, OpenTextPlace, PlaceAnchor, TappedPlace } from "../blockEditPorts.ts";

/** Summary: The type shall hold the parts of the page that every text box of a block works with. */
type BlockTextareaParts = {
  preview: HTMLElement;
  blocks: MarkdownRenderer;
  scrollMemento: ScrollMemento;
  turn: EventTurn;
  spellMarks: BlockTextareaSpellMarks;
  onPicturePaste: (event: ClipboardEvent) => boolean;
  createOverlay: (textarea: HTMLTextAreaElement, options: ConstructorParameters<typeof InvisibleCharOverlay>[1]) => InvisibleCharOverlay;
};

/** Summary: The type shall hold what a text box is made for: the block, what the user pointed at, and the block's place on screen before it opened. */
type TextareaOpening = { block: OpenedBlock; target: BlockEditTarget; anchor: PlaceAnchor; wrapper: Element; needs: BlockTextEntryNeeds };

/**
 * Spec: 5.14.6, INV-27, INV-28, INV-40, INV-69, INV-70, INV-71.
 * Summary: The class shall change the text and the caret of one open block's text box, as the keys, an IME, a paste and the page ask.
 * Why: One is made at each opening, so nothing of an editor before, as an IME that composed in it, is left for the next.
 * Why: The text box never leaves the Framework layer; the use cases have it only through the port.
 */
export default class BlockTextarea implements BlockTextEntryPort {
  declare _parts: BlockTextareaParts;
  declare _needs: BlockTextEntryNeeds;
  declare _block: OpenedBlock;
  declare _target: BlockEditTarget;
  declare _anchor: PlaceAnchor;
  declare _wrapper: Element;
  declare _savedNodes: DocumentFragment;
  declare _isStyleMatched: boolean;
  declare _textarea: HTMLTextAreaElement;
  declare _overlay: InvisibleCharOverlay | null;
  declare _height: BlockTextareaHeight;
  declare _isComposing: boolean;
  declare _onKeyDown: (e: KeyboardEvent) => void;
  declare _onInput: () => void;
  declare _onPaste: (e: ClipboardEvent) => void;
  declare _onCompositionStart: () => void;
  declare _onCompositionEnd: () => void;

  /**
   * Summary: The constructor shall put the text box on the page in place of what the block shows, and listen to nothing yet.
   * Why: Nothing that can fail follows the text box, because the block editor holds it only after this; letTypeIn() does the rest.
   * @purity non-pure
   */
  constructor(parts: BlockTextareaParts, { block, target, anchor, wrapper, needs }: TextareaOpening) {
    this._parts = parts;
    this._needs = needs;
    this._block = block;
    this._target = target;
    this._anchor = anchor;
    this._wrapper = wrapper;
    this._overlay = null;
    this._isComposing = false;
    // Spec: INV-83, INV-84.
    const textStyle = matchedTextStyle(parts.preview, wrapper, block.blockType, block.blockId === null);
    this._isStyleMatched = textStyle !== null;
    this._textarea = BlockTextarea._makeTextarea(block.original, textStyle);
    const saved = [...wrapper.childNodes];
    wrapper.replaceChildren(this._textarea);
    // Why: A zoom frame can be unwrapped while this block is being edited.
    this._savedNodes = wrapper.ownerDocument.createDocumentFragment();
    this._savedNodes.append(...saved);
    rememberHeadingPreviewContents(parts.preview, wrapper, this._savedNodes);
    wrapper.classList.add("md-block-editing");
    this._height = new BlockTextareaHeight(this._textarea, parts.scrollMemento, () => this._isComposing);
    const { turn } = parts;
    /** @purity non-pure */
    this._onKeyDown = turn.entry((e: KeyboardEvent) => this._handleKeyDown(e));
    this._onInput = turn.entry(() => this._handleInput());
    /** @purity non-pure */
    this._onPaste = turn.entry((e: ClipboardEvent) => this._handlePaste(e));
    this._onCompositionStart = turn.entry(() => this._setComposing(true));
    this._onCompositionEnd = turn.entry(() => this._handleCompositionEnd());
  }

  // Section: semi-pure-mutable

  /** @purity semi-pure-mutable */
  readSelection(): TextEdit {
    const { value, selectionStart, selectionEnd } = this._textarea;
    return { text: value, selStart: selectionStart, selEnd: selectionEnd };
  }

  /** @purity semi-pure-mutable */
  isComposing(): boolean {
    return this._isComposing;
  }

  /** @purity semi-pure-mutable */
  shownElement(): HTMLTextAreaElement {
    return this._textarea;
  }

  // Section: non-pure

  /**
   * Spec: INV-46, INV-73, 5.14.6.
   * Summary: The method shall open the block's text on the page in place of what it shows, or return null when the block is not on the page.
   * @purity non-pure
   */
  static open(parts: BlockTextareaParts, target: BlockEditTarget, block: OpenedBlock, tapped: TappedPlace | null, needs: BlockTextEntryNeeds): BlockTextarea | null {
    const wrapper = BlockTextarea._wrapperOf(parts.blocks, target, block);
    if (!wrapper) return null;
    const anchor = tapped && tapped.wrapper === wrapper ? tapped.anchor : parts.scrollMemento.captureAnchor(wrapper);
    return new BlockTextarea(parts, { block, target, anchor, wrapper, needs });
  }

  /**
   * Spec: INV-40, INV-46.
   * @purity non-pure
   */
  letTypeIn() {
    this._listen();
    this._parts.spellMarks.watch({ textarea: this._textarea, blockType: this._block.blockType, readOverlay: () => this._overlay, isComposing: () => this._isComposing });
    this._height.fit();
    this._attachOverlay();
    this._textarea.focus({ preventScroll: true });
    this._parts.scrollMemento.restoreAnchor(this._placeOpeningCaret(), this._wrapper);
    // Spec: INV-40.
    // Why: This runs after the anchor, so the view is where it stays while typing.
    this._height.noteScrolls();
  }

  /**
   * Spec: INV-52, OS-18.
   * @purity non-pure
   */
  replaceText(edit: TextEdit) {
    // Why: a value assigned without the browser fires no input event, so no wavy-line check would follow (INV-114 (1)).
    if (!this._putIn(edit)) this._parts.spellMarks.checkSoon(CONFIG.spell.squigglePauseMs);
    this._height.fit();
  }

  /**
   * Spec: INV-40.
   * @purity non-pure
   */
  moveCaret(offset: number) {
    this._textarea.setSelectionRange(offset, offset);
    this._height.fitKeepingView(true); // Why: A caret that a program moves does not take the view with it.
  }

  /**
   * Spec: INV-46, INV-84.
   * Summary: The method shall return the place on screen of the open editor and of its caret's line, to be kept over the commit.
   * Why: The anchor is taken while the editor is still open and the layout is still clean, because taking it after closing forced a layout of the whole preview (~20 ms on a 1 MB document); the block's top does not move when its own content changes.
   * Why: A place that cannot be measured is left out, because the text must get into the document all the same.
   * @purity non-pure
   */
  measurePlace(): OpenTextPlace {
    const { blockId, gap } = this._block;
    if (blockId === null && !gap) return { anchor: null, line: null };
    try {
      const anchor = this._parts.scrollMemento.captureAnchor(this._wrapper);
      const canMeasureLine = anchor && blockId !== null && this._isStyleMatched;
      return { anchor, line: canMeasureLine ? this._caretLine() : null };
    } catch (error) {
      console.error(`Measuring the place of the open editor of block ${blockId} failed:`, errorNameForLog(error)); // Spec: CON-03.
      return { anchor: null, line: null };
    }
  }

  /**
   * Spec: INV-84.
   * Summary: The method shall keep the caret's line where it was when the editor closes without a change.
   * @purity non-pure
   */
  keepCaretLine(line: CaretLine, anchor: CapturedAnchor) {
    const place = BlockCaretMap.placeOfLine(line, this._wrapper, this._block.original, this._block.blockType);
    this._parts.scrollMemento.restoreAnchor(BlockCaretMap.anchorMovedToCaretLine({ ...anchor, line } as CapturedAnchor, this._wrapper, place), this._wrapper);
  }

  /**
   * Spec: 11-c.
   * Summary: The method shall end the listening, before the closing steps change the page.
   * @purity non-pure
   */
  stopListening() {
    this._textarea.removeEventListener("keydown", this._onKeyDown);
    this._textarea.removeEventListener("input", this._onInput);
    this._textarea.removeEventListener("paste", this._onPaste);
    this._textarea.removeEventListener("compositionstart", this._onCompositionStart);
    this._textarea.removeEventListener("compositionend", this._onCompositionEnd);
  }

  /**
   * Spec: 11-c.
   * Why: The part that closes the block goes through each step also after one that threw, and has steps of its own to add.
   * @purity non-pure
   */
  closingSteps(): (() => void)[] {
    const { spellMarks, blocks } = this._parts;
    return [
      () => spellMarks.stop(),
      () => this._overlay?.detach(),
      () => this._height.stop(),
      () => this._wrapper.replaceChildren(this._savedNodes),
      () => this._wrapper.classList.remove("md-block-editing"),
      () => void (this._block.gap && blocks.removeGapEditor()), // Why: Its text is in the document, so a gap editor that stayed would show it twice.
    ];
  }

  // Section: non-pure: internals: opening

  /**
   * Spec: INV-46, INV-73.
   * Summary: The method shall return the element a block's text opens in, after putting a gap's element on the page, or null when it is gone.
   * @purity non-pure
   */
  static _wrapperOf(blocks: MarkdownRenderer, target: BlockEditTarget, block: OpenedBlock): Element | null {
    if (target.kind === "empty") return blocks.getEmptyBlockElement();
    if (target.kind !== "gap") return blocks.getBlockElement(block.blockId as number);
    const wrapper = document.createElement("div");
    wrapper.className = "md-block md-block-gap";
    blocks.placeGapEditor(wrapper, target.afterBlockId, target.beforeBlockId);
    return wrapper;
  }

  /**
   * @purity non-pure
   * @param textStyle - matchedTextStyle
   */
  static _makeTextarea(text: string, textStyle: Record<string, string> | null): HTMLTextAreaElement {
    const textarea = document.createElement("textarea");
    textarea.className = "md-block-editor";
    keepTextFromBrowser(textarea);
    textarea.spellcheck = false;
    textarea.rows = 1;
    textarea.value = text;
    textarea.style.overflowY = "hidden"; // Spec: INV-40.
    if (textStyle) Object.assign(textarea.style, textStyle);
    return textarea;
  }

  /** @purity non-pure */
  _listen() {
    this._textarea.addEventListener("keydown", this._onKeyDown);
    this._textarea.addEventListener("input", this._onInput);
    this._textarea.addEventListener("paste", this._onPaste);
    this._textarea.addEventListener("compositionstart", this._onCompositionStart);
    this._textarea.addEventListener("compositionend", this._onCompositionEnd);
  }

  /**
   * Spec: INV-70, INV-71.
   * @purity non-pure
   */
  _attachOverlay() {
    const overlay = this._parts.createOverlay(this._textarea, {
      maxChars: CONFIG.edit.invisibleMarkMaxChars,
      maxMarks: CONFIG.edit.invisibleMarkMaxMarks,
      lineEndMarks: MarkdownTextOps.hardBreakMarksFor(this._block.blockType, this._needs.context),
    });
    this._overlay = overlay;
    overlay.attach();
    this._parts.spellMarks.checkSoon(0);
  }

  /**
   * Spec: INV-52, INV-84.
   * Summary: The method shall put the caret of an editor just opened where the target wants it (after its first lines, or at the pressed place of the rendered text), and return the anchor that keeps the pressed line, or else the block, in its place on screen.
   * @purity non-pure
   */
  _placeOpeningCaret(): PlaceAnchor {
    const textarea = this._textarea;
    const anchor = this._anchor;
    const { original, blockId, blockType } = this._block;
    const { caretAfterLines, textPlace } = this._target as BlockTarget;
    if (caretAfterLines !== undefined) {
      const end = original.split("\n").slice(0, caretAfterLines).join("\n").length;
      textarea.setSelectionRange(end, end);
      return anchor;
    }
    const canFindPressedText = textPlace && blockId !== null && this._isStyleMatched;
    if (!canFindPressedText) return anchor;
    // Why: The block's text is as it was at the press, the same unless a commit at that press changed this block too, and then the caret is a little off.
    const offset = sourceOffsetFor(original, textPlace.text, blockType, textPlace.count, textPlace.isAfterSpace, textPlace.index);
    textarea.setSelectionRange(offset, offset);
    const line = anchor ? this._lineOffset(offset) : null;
    return anchor && line !== null ? { offsetTop: anchor.offsetTop + textPlace.lineOffset - line } : anchor;
  }

  /**
   * Spec: INV-84.
   * @purity non-pure
   */
  _caretLine(): CaretLine | null {
    const sourceOffset = this._textarea.selectionStart;
    const offset = this._lineOffset(sourceOffset);
    return offset === null ? null : { offset, sourceOffset };
  }

  /**
   * Spec: INV-84.
   * Summary: The method shall return the top of the caret's line from the wrapper's top, or null for a long wrapping text (CONFIG.edit.caretLineMaxChars).
   * Why: caretTextLineTopIn adds a measuring copy to the page and removes it, so the method is non-pure.
   * @purity non-pure
   */
  _lineOffset(offset: number): number | null {
    const top = BlockCaretMap.caretTextLineTopIn(this._textarea, offset, CONFIG.edit.caretLineMaxChars);
    return top === null ? null : top + this._textarea.getBoundingClientRect().top - this._wrapper.getBoundingClientRect().top;
  }

  // Section: non-pure: internals: keys, paste and IME

  /**
   * Spec: INV-28, INV-27, INV-71, INV-73 (5), INV-53.
   * Why: Nothing is done during IME composition, because the composition owns the keys.
   * @purity non-pure
   */
  _handleKeyDown(e: KeyboardEvent) {
    if (isImeKey(e) || this._isComposing) return;
    // Why: Enter with the primary modifier goes on to the page (INPUT_ROUTES), and with any other modifier it is the browser's (owner ruling Q-b).
    const isEnter = e.key === "Enter" && !e.ctrlKey && !e.altKey && !e.metaKey;
    if (e.key === "Escape") {
      e.preventDefault();
      if (!e.repeat) this._needs.onEscape(); // Why: A held Esc acts once (ruling Q-a).
    } else if (isEnter) {
      const key = { blockType: this._block.blockType, isShift: e.shiftKey, isHuge: this._needs.isHuge(), tableLineBreak: CONFIG.edit.tableLineBreak };
      const edit = MarkdownTextOps.editForEnter(this.readSelection(), key, this._needs.context);
      if (!edit) return;
      e.preventDefault();
      if (!this._putIn(edit)) this._handleInput();
    }
  }

  /**
   * Spec: INV-69.
   * Why: The URL is read synchronously, so no permission is needed.
   * @purity non-pure
   */
  _handlePaste(e: ClipboardEvent) {
    if (this._isComposing || this._parts.onPicturePaste(e)) return;
    const selection = this.readSelection();
    // Why: At a caret, the browser can insert even a long text paste directly.
    if (selection.selStart === selection.selEnd) return;
    const limits = ClipboardLink.urlOptions();
    const url = ClipboardLink.urlFromPasteEvent(e, limits);
    const edit = url && MarkdownTextOps.editForPastedUrl(selection, url, limits, this._needs.context);
    if (!edit) return;
    e.preventDefault();
    if (!this._putIn(edit)) this._handleInput();
  }

  /**
   * Spec: INV-50.
   * Why: The text is in the editor by now, so the unsaved mark comes also when the view could not be fitted to it.
   * @purity non-pure
   */
  _handleInput() {
    this._needs.onTextEdited();
    const errors = attemptEach([
      () => this._height.fitKeepingView(),
      () => this._needs.onTyped(),
      () => this._parts.spellMarks.checkSoon(CONFIG.spell.squigglePauseMs),
    ]);
    throwFirst(errors, "an input in a block");
  }

  /** @purity non-pure */
  _setComposing(isComposing: boolean) {
    this._isComposing = isComposing;
  }

  /**
   * Spec: INV-40.
   * Why: The composed text can be shorter than what was being composed, so the height is fitted to it in full.
   * @purity non-pure
   */
  _handleCompositionEnd() {
    this._setComposing(false);
    this._height.refit();
    this._parts.spellMarks.checkSoon(CONFIG.spell.squigglePauseMs);
  }

  // Section: non-pure: internals: a text put in by the page

  /**
   * Spec: INV-52, OS-18.
   * Why: Only the changed range is selected and inserted with execCommand("insertText"), because the browser puts that on the editor's own undo history; where that is refused or missing, the value is assigned instead.
   * @purity non-pure
   * @returns true when the browser inserted it (its input event has run)
   */
  _putIn(edit: TextEdit): boolean {
    const textarea = this._textarea;
    let byBrowser = false;
    if (textarea.value !== edit.text) {
      const range = MarkdownTextOps.changedRange(textarea.value, edit.text);
      textarea.focus({ preventScroll: true });
      textarea.setSelectionRange(range.start, range.end);
      byBrowser = BlockTextarea._insertByBrowser(range.text) && textarea.value === edit.text;
      if (!byBrowser) textarea.value = edit.text;
      this._needs.onTextEdited(); // Why: An assigned value fires no input event, so the change is told here too.
    }
    const insertedEnd = textarea.selectionEnd;
    textarea.setSelectionRange(edit.selStart, edit.selEnd);
    textarea.focus({ preventScroll: true });
    this._overlay?.refresh(); // Why: An assigned value fires no input event, so the overlay is refreshed by hand.
    // Spec: INV-40.
    // Why: The browser's input event ran with the caret after the changed range; a second Enter changes the marks of the line above, so its caret goes a line further down only here.
    const isCaretMovedOn = byBrowser && edit.selStart === edit.selEnd && insertedEnd !== edit.selEnd;
    if (isCaretMovedOn) this._height.fitKeepingView(true);
    return byBrowser;
  }

  /**
   * Spec: OS-18.
   * Summary: The method shall have the browser type the text over the selection, and return false when it refused or cannot.
   * @purity non-pure
   */
  static _insertByBrowser(text: string): boolean {
    try {
      return typeof document.execCommand === "function" && document.execCommand("insertText", false, text);
    } catch {
      return false;
    }
  }
}
