import { countLines, countText, isSpace, renderedPlaceFor } from "../caretMatching.ts";
import { endOfRun, firstIndexIn, lastIndexIn } from "../ranges.ts";

// Spec: INV-84.
// Why: Matching the rendered text to the source is caretMatching.ts (pure); this class only reads and measures the DOM.

// Summary: The selector shall match text that is not the block's own: KaTeX's MathML copy, a table's tab, a diagram's copy bar, controls and drawings.
const SKIP_SELECTOR = ".katex-mathml, .grsmd-table-tab, .diagram-copy-bar, button, svg, script, style, textarea";
// Summary: The constant shall be a mark with no width: a place in the measuring copy, not a character.
const ZERO_WIDTH = "\u200b";
const MIRROR_PROPS = [
  "boxSizing",
  "width",
  "fontFamily",
  "fontSize",
  "fontWeight",
  "fontStyle",
  "lineHeight",
  "letterSpacing",
  "wordSpacing",
  "tabSize",
  "textIndent",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
  "borderTopWidth",
  "borderRightWidth",
  "borderBottomWidth",
  "borderLeftWidth",
  "borderTopStyle",
  "borderRightStyle",
  "borderBottomStyle",
  "borderLeftStyle",
];

export default class BlockCaretMap {
  /** @purity semi-pure-mutable */
  static textOf(element: Element): string {
    return BlockCaretMap._textNodes(element)
      .map((node) => node.data)
      .join("");
  }

  /** @purity semi-pure-mutable */
  static caretAt(x: number, y: number): { node: Node; offset: number } | null {
    if (typeof document.caretPositionFromPoint === "function") {
      const position = document.caretPositionFromPoint(x, y);
      return position ? { node: position.offsetNode, offset: position.offset } : null;
    }
    if (typeof document.caretRangeFromPoint === "function") {
      const range = document.caretRangeFromPoint(x, y);
      return range ? { node: range.startContainer, offset: range.startOffset } : null;
    }
    return null;
  }

  /**
   * Summary: The method shall return, for a point in a rendered block, how many non-whitespace characters are before the caret there, whether whitespace is right before it, and the top of its line from the block's top, or null when the point is not on the block's text.
   * @purity semi-pure-mutable
   * @returns
   *   index: the caret's index in text, which is textOf(element) at the press
   */
  static textPlaceAtPoint(
    element: Element,
    x: number,
    y: number,
  ): { count: number; isAfterSpace: boolean; lineOffset: number; index: number; text: string } | null {
    const caret = BlockCaretMap.caretAt(x, y);
    const isOnBlockText = caret && element.contains(caret.node) && caret.node.nodeType === Node.TEXT_NODE;
    if (!isOnBlockText) return null;
    let count = 0;
    let index = 0;
    let last = -1;
    let found = false;
    const nodes = BlockCaretMap._textNodes(element);
    for (const node of nodes) {
      const end = node === caret.node ? caret.offset : node.data.length;
      count += countText(node.data, end);
      index += end;
      if (end > 0) last = node.data.charCodeAt(end - 1);
      if (node === caret.node) {
        found = true;
        break;
      }
    }
    if (!found) return null;
    const isAfterSpace = last < 0 || isSpace(last);
    // Summary: The method shall measure a character in the caret's own text node when it can.
    const isBefore = !isAfterSpace && caret.offset > 0;
    const at = isBefore ? caret.offset - 1 : BlockCaretMap._nextCharIn((caret.node as Text).data, caret.offset);
    const lineOffset = at >= 0 ? BlockCaretMap._charTop(element, caret.node as Text, at) : BlockCaretMap.lineTopOfPlace(element, count, isAfterSpace);
    if (lineOffset === null) return null;
    return { count, isAfterSpace, lineOffset, index, text: nodes.map((node) => node.data).join("") };
  }

  /**
   * Summary: The method shall return the top of the line of a rendered place from the block's top, taken at the character the caret is after (isAfterSpace false), else the one it is before (the last one at the end), or null when there is none.
   * @purity semi-pure-mutable
   */
  static lineTopOfPlace(element: Element, count: number, isAfterSpace: boolean): number | null {
    const wanted = !isAfterSpace && count > 0 ? count - 1 : count;
    let seen = 0;
    let last = null;
    for (const node of BlockCaretMap._textNodes(element)) {
      const data = node.data;
      const inNode = countText(data, data.length);
      if (inNode === 0) continue;
      if (seen + inNode <= wanted) {
        // Summary: When the whole node is before the place, the method shall keep only its last character, the only one a place at the end can still need.
        seen += inNode;
        last = node;
        continue;
      }
      let before = wanted - seen;
      const at = firstIndexIn(0, data.length, (index) => !isSpace(data.charCodeAt(index)) && before-- === 0);
      return BlockCaretMap._charTop(element, node, at);
    }
    if (!last) return null;
    return BlockCaretMap._charTop(element, last, BlockCaretMap._lastCharIn(last.data, 0, last.data.length));
  }

  /**
   * Summary: The method shall return the top of the caret's line in a textarea from the textarea's top, taken at the character the caret is after, else the one it is before (the last one at the end), or null when more than maxChars come before the caret.
   * Why: The same character rule as textPlaceAtPoint and lineTopOfPlace puts a caret at a wrap on the same line in the editor and in the rendered block.
   * @purity non-pure
   */
  static caretTextLineTopIn(textarea: HTMLTextAreaElement, offset: number, maxChars: number = Infinity): number | null {
    return BlockCaretMap._lineTopIn(textarea, offset, BlockCaretMap._lineCharIn(textarea.value, offset), maxChars);
  }

  /**
   * Spec: INV-40.
   * Summary: The method shall return the top of the line that the caret itself is on in a textarea, from the textarea's top, or null when more than maxChars come before the caret.
   * Why: caretTextLineTopIn passes over blank lines to the next text, as the rendered block has no place in them, so after an Enter among blank lines it gives a line far below the caret.
   * @purity non-pure
   */
  static caretLineTopIn(textarea: HTMLTextAreaElement, offset: number, maxChars: number = Infinity): number | null {
    return BlockCaretMap._lineTopIn(textarea, offset, BlockCaretMap._ownLineCharIn(textarea.value, offset), maxChars);
  }

  /**
   * Spec: INV-84.
   * Summary: The method shall return null when the caret is past the source (the block was cut).
   * @purity semi-pure-mutable
   * @param source - the block's source (as the editor showed it)
   */
  static placeOfLine(
    line: { offset: number; sourceOffset: number },
    element: Element,
    source: string,
    type: string | null,
  ): { count: number; isAfterSpace: boolean } | null {
    if (line.sourceOffset > source.length) return null;
    return renderedPlaceFor(source, BlockCaretMap.textOf(element), type, line.sourceOffset);
  }

  /**
   * Spec: INV-84, INV-46.
   * Summary: The method shall return an anchor that puts the block's top where the caret line keeps its editor position (anchor.line.offset: the line's top from the block's top in the editor), or one that leaves the top where it was without a line, a place or a character there.
   * @purity semi-pure-mutable
   */
  static anchorMovedToCaretLine(
    anchor: { offsetTop: number; line?: { offset: number } } | null,
    element: Element | null,
    place: { count: number; isAfterSpace: boolean } | null,
  ): { offsetTop: number } | null {
    const line = anchor?.line;
    const hasLineToHold = anchor && line && element;
    if (!hasLineToHold) return anchor;
    const plain = { offsetTop: anchor.offsetTop };
    if (!place) return plain;
    const offset = BlockCaretMap.lineTopOfPlace(element, place.count, place.isAfterSpace);
    if (offset === null) return plain;
    return { offsetTop: anchor.offsetTop + line.offset - offset };
  }

  // Section: internals

  /**
   * Summary: The method shall return the top of the line of the character at index at, or of the place offset when at is -1, or null when more than maxChars come before the caret.
   * Why: When no line wraps (most code), the top is counted from the first line and the line height of a small hidden copy, which is cheap.
   * Why: Otherwise the hidden copy holds the text up to the end of that character's word with the character in a mark, so that the text after the word does not move the mark.
   * Why: Beyond maxChars the method returns null because laying out the copy costs as much as the editor itself.
   * @purity non-pure
   */
  static _lineTopIn(textarea: HTMLTextAreaElement, offset: number, at: number, maxChars: number): number | null {
    const value = textarea.value;
    const style = getComputedStyle(textarea);
    const one = BlockCaretMap._measureCopy(style, ["x"], ZERO_WIDTH, "x\nx");
    const lines = countLines(value, value.length);
    const content = textarea.scrollHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    if (Math.abs(content - lines * one.lineHeight) < one.lineHeight / 2) {
      return one.firstTop + (countLines(value, at < 0 ? offset : at) - 1) * one.lineHeight;
    }
    if (offset > maxChars) return null;
    if (at < 0) return BlockCaretMap._measureCopy(style, [value.slice(0, offset)], ZERO_WIDTH, "").markTop;
    const end = endOfRun(value, at + 1, (character) => !isSpace(character.charCodeAt(0)));
    return BlockCaretMap._measureCopy(style, [value.slice(0, at)], value[at], value.slice(at + 1, end)).markTop;
  }

  /**
   * Summary: The method shall return the index of the character whose line is the caret's (see caretTextLineTopIn): the one before the caret when it is not whitespace, else the next non-whitespace one, else the last one, or -1 when there is none.
   * @purity pure
   */
  static _lineCharIn(value: string, offset: number): number {
    if (offset > 0 && !isSpace(value.charCodeAt(offset - 1))) return offset - 1;
    const next = BlockCaretMap._nextCharIn(value, offset);
    return next >= 0 ? next : BlockCaretMap._lastCharIn(value, 0, offset);
  }

  /**
   * @purity pure
   * @returns the index of the first character from start on that is not whitespace, or -1
   */
  static _nextCharIn(text: string, start: number, end: number = text.length): number {
    const at = firstIndexIn(start, end, (index) => !isSpace(text.charCodeAt(index)));
    return at < end ? at : -1;
  }

  /**
   * @purity pure
   * @returns the index of the last character of [start, end) that is not whitespace, or -1
   */
  static _lastCharIn(text: string, start: number, end: number): number {
    const at = lastIndexIn(start, end, (index) => !isSpace(text.charCodeAt(index)));
    return at >= start ? at : -1;
  }

  /**
   * Summary: The method shall return the index of a character on the caret's own line: the one before the caret when it is not whitespace, else the next non-whitespace one before the line feed, else the last one after the line feed before the caret, or -1 when the line is blank.
   * @purity pure
   */
  static _ownLineCharIn(value: string, offset: number): number {
    if (offset > 0 && !isSpace(value.charCodeAt(offset - 1))) return offset - 1;
    const lineStart = offset > 0 ? value.lastIndexOf("\n", offset - 1) + 1 : 0;
    const lineFeed = value.indexOf("\n", offset);
    const next = BlockCaretMap._nextCharIn(value, offset, lineFeed < 0 ? value.length : lineFeed);
    return next >= 0 ? next : BlockCaretMap._lastCharIn(value, lineStart, offset);
  }

  /**
   * Summary: The method shall lay out a hidden copy of a textarea's text box (style) holding the parts of before, a mark (one character, or a zero-width one for a place), then after, and return where the mark is from the copy's top, the top of the first line and the height of one line.
   * Summary: firstTop and lineHeight shall hold only for "x" as before and "x\nx" as after, whose two lines give the line height.
   * @purity non-pure
   */
  static _measureCopy(
    style: CSSStyleDeclaration,
    before: string[],
    markText: string,
    after: string,
  ): { markTop: number; firstTop: number; lineHeight: number } {
    const copy = document.createElement("div");
    for (const prop of MIRROR_PROPS)
      (copy.style as unknown as Record<string, string>)[prop] =
        (style as unknown as Record<string, string>)[prop];
    Object.assign(copy.style, {
      position: "absolute",
      visibility: "hidden",
      top: "0",
      left: "0",
      height: "auto",
      overflow: "hidden",
      whiteSpace: "pre-wrap",
      overflowWrap: "break-word",
    });
    const mark = document.createElement("span");
    mark.textContent = markText;
    const tail = document.createElement("span");
    tail.textContent = after;
    copy.append(...before.map((text) => document.createTextNode(text)), mark, tail);
    document.body.append(copy);
    const top = copy.getBoundingClientRect().top;
    const markTop = mark.getBoundingClientRect().top - top;
    const rects = tail.getClientRects();
    const lineHeight = rects.length > 1 ? rects[rects.length - 1].top - rects[0].top : 0;
    copy.remove();
    return { markTop, firstTop: markTop, lineHeight };
  }

  /** @purity semi-pure-mutable */
  static _textNodes(element: Element): Text[] {
    const nodes = [];
    // Why: Elements are visited too, so that a skipped one skips its whole subtree (one check per element, not one per text node).
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      /** @purity semi-pure-mutable */
      acceptNode: (node: Node): number => {
        if (node.nodeType === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT;
        return (node as Element).matches(SKIP_SELECTOR) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
      },
    });
    for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node as Text);
    return nodes;
  }

  /**
   * @purity semi-pure-mutable
   * @returns the top of one character, from the block's top
   */
  static _charTop(element: Element, node: Text, index: number): number | null {
    const range = document.createRange();
    range.setStart(node, index);
    range.setEnd(node, index + 1);
    if (typeof range.getClientRects !== "function") return null; // Why: jsdom has no layout, so there is nothing to measure.
    const rects = range.getClientRects();
    if (rects.length === 0) return null;
    return rects[0].top - element.getBoundingClientRect().top;
  }
}
