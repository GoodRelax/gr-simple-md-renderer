// Spec: INV-80 (4), INV-86 (b).
// Summary: The class shall show a match of Find on the screen: the frame of its block or line, the colors of its places, and the scroll to it.

import { findTextRanges, measureRevealGapPx, revealSideways } from "../domTextRanges.ts";
import { countBefore, lineStartIn } from "../ranges.ts";
import { textOutsidePictures } from "../embeddedImages.ts";
import { countMatches, countOccurrences, searchPattern } from "../textSearch.ts";
import type MarkdownBlockModel from "./MarkdownBlockModel.ts";
import type ScrollMemento from "./ScrollMemento.ts";

/** Summary: The type shall be what the marks take from the code editor. */
export type MarkedEditor = {
  readonly input?: HTMLTextAreaElement | null;
  select: (start: number, end: number) => void;
  rangeOf: (start: number, end: number) => Range | null;
  placeOf: (offset: number) => { element: HTMLElement; offset: number } | null;
};
/** Summary: The text shall be the whole text searched, and the word the matched one at the index. */
type MatchInText = { text: string; index: number; word: string; matchesCase: boolean };
export type MatchPlace = MatchInText & ({ kind: "body" | "code" } | { kind: "editor"; editor: MarkedEditor });
type DrawnParts = {
  getModel: () => MarkdownBlockModel | null;
  blockElement: (blockId: number) => HTMLElement | null;
  readCodeLineElements: () => ArrayLike<Element>;
};
/** Summary: The target shall be what to scroll to, and the box the element that holds it. */
type PutMark = { target: HTMLElement | Range; box: HTMLElement };

/** Summary: The constants shall name the CSS highlights (style.css ::highlight) of the other places and of the current one. */
const HIGHLIGHT = "grsmd-find";
const HIGHLIGHT_CURRENT = "grsmd-find-current";
/**
 * Spec: INV-86 (b).
 * Summary: The constant shall hold the highlight names that the code editor takes away from text it writes into.
 */
export const FIND_HIGHLIGHTS = Object.freeze([HIGHLIGHT, HIGHLIGHT_CURRENT]);

/**
 * Summary: The function shall count the first two source lines for the header (the header and the delimiter row), then one a row.
 * @purity semi-pure-mutable
 * @param before - the block's source up to the match
 */
function findTableRow(element: HTMLElement, before: string): HTMLTableRowElement | null {
  const table = element.querySelector("table");
  if (!table) return null;
  const line = countOccurrences(before, "\n");
  return table.rows[line < 2 ? 0 : line - 1] ?? null;
}

export default class MatchHighlight {
  declare scrollMemento: Pick<ScrollMemento, "shownTopEdge" | "scrollTargetTo">;
  declare drawnParts: DrawnParts;
  declare _markedBlock: HTMLElement | null;

  /**
   * @param scrollMemento - where the view is and how it scrolls
   * @param drawnParts - the blocks and the code lines on the screen
   * @purity non-pure
   */
  constructor(scrollMemento: Pick<ScrollMemento, "shownTopEdge" | "scrollTargetTo">, drawnParts: DrawnParts) {
    this.scrollMemento = scrollMemento;
    this.drawnParts = drawnParts;
    this._markedBlock = null; // Summary: The field shall hold the block or line marked, or null for none.
  }

  // Section: semi-pure-mutable

  /** @purity semi-pure-mutable */
  markedBlock(): HTMLElement | null {
    return this._markedBlock;
  }

  // Section: semi-pure-mutable: internals

  /** @purity semi-pure-mutable */
  _findBlock(index: number): { element: HTMLElement; start: number } | null {
    const model = this.drawnParts.getModel();
    const id = model ? model.blockIdAt(index) : null;
    const element = id === null ? null : this.drawnParts.blockElement(id);
    return element ? { element, start: (model as MarkdownBlockModel).startOffsetOf(id as number) } : null;
  }

  /** @purity semi-pure-mutable */
  _findCodeLine(text: string, index: number): { element: HTMLElement; start: number } | null {
    const line = countBefore(text, "\n", index);
    const element = this.drawnParts.readCodeLineElements()[line] as HTMLElement | undefined;
    return element ? { element, start: lineStartIn(text, line) } : null;
  }

  // Section: non-pure

  /**
   * Summary: The method shall move neither the view nor the selection.
   * @purity non-pure
   */
  markMatch(place: MatchPlace) {
    this._mark(place);
  }

  /**
   * Spec: INV-80 (4)(5), INV-148 (1).
   * @returns whether the match was available to reveal
   * @purity non-pure
   */
  revealMatch(place: MatchPlace, { isSelected = false }: { isSelected?: boolean } = {}): boolean {
    if (place.kind === "editor") return this._revealInEditor(place, place.editor, isSelected);
    const mark = this._mark(place);
    if (!mark) return false;
    const gapPx = measureRevealGapPx(this.scrollMemento.shownTopEdge());
    mark.box.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    if (mark.target instanceof Range) revealSideways(mark.target);
    this.scrollMemento.scrollTargetTo(mark.target, gapPx);
    return true;
  }

  /** @purity non-pure */
  clearMarks() {
    this._markedBlock?.classList.remove("find-hit");
    this._markedBlock = null;
    if (typeof Highlight === "function") {
      CSS.highlights.delete(HIGHLIGHT);
      CSS.highlights.delete(HIGHLIGHT_CURRENT);
    }
  }

  // Section: non-pure: internals

  /** Spec: INV-80 (4)(5), INV-148 (1). @purity non-pure */
  _revealInEditor(place: MatchPlace, editor: MarkedEditor, isSelected: boolean): boolean {
    if (!isSelected) editor.select(place.index, place.index + place.word.length);
    const mark = this._mark(place);
    if (isSelected && !mark) return false;
    const gapPx = measureRevealGapPx(this.scrollMemento.shownTopEdge());
    // Summary: Sideways, the method shall scroll the colored piece that holds the match (a long line), not a block of lines.
    const piece = mark?.box;
    if (piece?.tagName === "SPAN" && !piece.classList.contains("code-edit-block")) {
      piece.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    }
    if (mark?.target instanceof Range) revealSideways(mark.target);
    const line = editor.placeOf(place.index);
    if (line) this.scrollMemento.scrollTargetTo(line.element, gapPx - line.offset);
    return mark !== null;
  }

  /**
   * Why: The match is the n-th place of its text from where the block (or line)
   * starts, so the n-th place in the rendered text is the current one.
   * Summary: The method shall answer the table row or the block as the target when the rendered text does not read the same as the match, and null when the screen does not hold the match.
   * @purity non-pure
   */
  _mark(place: MatchPlace): PutMark | null {
    this.clearMarks();
    const { text, index, word, matchesCase } = place;
    if (place.kind === "editor") {
      const range = place.editor.rangeOf(index, index + word.length);
      if (!range) return null;
      if (typeof Highlight === "function") CSS.highlights.set(HIGHLIGHT_CURRENT, new Highlight(range));
      return { target: range, box: range.startContainer.parentElement as HTMLElement };
    }
    const drawn = place.kind === "code" ? this._findCodeLine(text, index) : this._findBlock(index);
    if (!drawn) return null;
    const { element, start } = drawn;
    element.classList.add("find-hit");
    this._markedBlock = element;
    const before = text.slice(start, index);
    const rangesBefore = place.kind === "body" ? this.drawnParts.getModel()?.pictureRanges ?? [] : [];
    const partsBefore = rangesBefore.length ? textOutsidePictures(before, rangesBefore, start) : [{ start: 0, text: before }];
    const sameText = searchPattern(word, { isRegex: false, matchesCase });
    const nth = sameText ? partsBefore.reduce((count, part) => count + countMatches(part.text, sameText), 0) : 0;
    const ranges = findTextRanges(element, word, matchesCase, nth + 1);
    const current = ranges[nth] ?? null;
    if (typeof Highlight === "function") {
      CSS.highlights.set(HIGHLIGHT, new Highlight(...ranges.filter((range) => range !== current)));
      if (current) CSS.highlights.set(HIGHLIGHT_CURRENT, new Highlight(current));
    }
    const target = current ?? findTableRow(element, before) ?? element;
    return { target, box: (current ? current.startContainer.parentElement : target) as HTMLElement };
  }
}
