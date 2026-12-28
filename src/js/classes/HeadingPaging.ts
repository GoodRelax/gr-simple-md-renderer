// Spec: INV-144, INV-77, INV-91.
// Summary: The class shall cache the headings, measure the ones needed for paging, and take the view to a heading or to the start.

import { textWithTex } from "../documentAnchors.ts";
import { watchScrollDeparture } from "../domScrollDeparture.ts";
import { currentHeadingAt, DOCUMENT_TOP, HEADING_GAP_PX, nextHeading, previousHeading } from "../headingPager.ts";
import type ScrollMemento from "./ScrollMemento.ts";

export type OutlineEntry = { line: number; level: number; label: string };
type HeadingPlace = { element: Element; offset: number };
export type CodeOutline = {
  entries: () => OutlineEntry[];
  place: (line: number) => HeadingPlace | null;
  picked?: (line: number) => void;
};
type MarkdownHeading = { element: HTMLElement; label: string };
type PagingHeading = MarkdownHeading | OutlineEntry;
type Outline =
  | { kind: "markdown"; items: MarkdownHeading[]; start: Element | null; startsWithHeading: boolean }
  | { kind: "code"; items: OutlineEntry[] };
type HeadingPosition = { top: number; height: number };
type JumpPosition = HeadingPosition & { index: number; scrollTop: number; items: Outline["items"]; stopWatching: () => void };

const HEADING_TAG = /^H[1-6]$/;

/**
 * Spec: INV-77 (1).
 * Why: Only callers walking the direct children of the preview can identify its renderer blocks this way.
 * @purity semi-pure-mutable
 */
export function isIndexBlock(node: Node): node is HTMLElement {
  return node.nodeType === Node.ELEMENT_NODE && (node as HTMLElement).classList.contains("md-block");
}

/**
 * Spec: INV-77, INV-144.
 * Summary: The function shall identify a preview block whose direct headings were removed or restored.
 * @purity semi-pure-mutable
 */
export function indexBlockWithChangedHeading(record: MutationRecord, preview: HTMLElement): HTMLElement | null {
  const block = record.target;
  if (block.parentNode !== preview || !isIndexBlock(block)) return null;
  return [...record.addedNodes, ...record.removedNodes].some(
    (node) => node instanceof HTMLElement && HEADING_TAG.test(node.tagName),
  ) ? block : null;
}

/**
 * Spec: INV-144.
 * @purity semi-pure-mutable
 */
function firstBlockContent(block: HTMLElement): Node | null {
  const isHidden = block.hidden || block.classList.contains("md-block-hidden") || block.classList.contains("md-block-empty");
  if (isHidden) return null;
  for (let child = block.firstChild; child; child = child.nextSibling) {
    if (child.nodeType === Node.TEXT_NODE && child.textContent?.trim()) return child;
    if (!(child instanceof Element) || child.hasAttribute("hidden")) continue;
    if (child instanceof HTMLElement && child.style.display === "none") continue;
    return child;
  }
  return null;
}

/**
 * Spec: INV-144 (3)(9).
 * @purity semi-pure-mutable
 */
function positionOf(place: HeadingPlace, edge: number): HeadingPosition {
  const rect = place.element.getBoundingClientRect();
  return { top: rect.top + place.offset - edge, height: rect.height };
}

export default class HeadingPaging {
  declare _preview: HTMLElement;
  declare _scroll: ScrollMemento;
  declare _readCodeLines: () => ArrayLike<Element>;
  declare _changed: () => void;
  declare _code: CodeOutline | null;
  declare _outline: Outline | null;
  declare _jump: JumpPosition | null;
  declare _headingsByElement: WeakMap<HTMLElement, MarkdownHeading | null>;
  declare _observer: MutationObserver;
  declare _onScroll: (event: Event) => void;

  /** @purity non-pure */
  constructor(
    preview: HTMLElement,
    scroll: ScrollMemento,
    readCodeLines: () => ArrayLike<Element>,
    changed: () => void,
  ) {
    this._preview = preview;
    this._scroll = scroll;
    this._readCodeLines = readCodeLines;
    this._changed = changed;
    this._code = null;
    this._outline = null;
    this._jump = null;
    this._headingsByElement = new WeakMap();
    /** @purity non-pure */
    this._observer = new MutationObserver((records) => this._noteChanges(records));
    /** @purity non-pure */
    this._onScroll = (event) => {
      const isView = event.target === preview || event.target === preview.ownerDocument || event.target === window;
      if (isView) this._changed();
    };
  }

  /** Spec: INV-144. @purity non-pure */
  follow() {
    window.addEventListener("scroll", this._onScroll, true);
  }

  /** Spec: INV-144. @purity non-pure */
  stopFollowing() {
    window.removeEventListener("scroll", this._onScroll, true);
  }

  /** Spec: INV-144. @purity non-pure */
  setCodeOutline(outline: CodeOutline | null) {
    this._observer.disconnect();
    this._code = outline;
    this.invalidate();
  }

  /** Spec: INV-144. @purity non-pure */
  invalidate() {
    this._outline = null;
    this._clearJump();
  }

  /** Spec: INV-144 (3). @purity non-pure */
  _clearJump() {
    this._jump?.stopWatching();
    this._jump = null;
  }

  /**
   * Spec: INV-77, INV-144.
   * Why: Closing an unchanged editor restores the original nodes. Reuse their labels and read membership from the wrapper.
   * @purity non-pure
   */
  headingsOfBlock(block: HTMLElement): readonly MarkdownHeading[] {
    const headings: MarkdownHeading[] = [];
    for (const element of block.children as HTMLCollectionOf<HTMLElement>) {
      if (!HEADING_TAG.test(element.tagName)) continue;
      let heading = this._headingsByElement.get(element);
      if (heading === undefined) {
        const label = textWithTex(element).replace(/\s+/g, " ").trim();
        heading = label ? { element, label } : null;
        this._headingsByElement.set(element, heading);
      }
      if (heading) headings.push(heading);
    }
    return headings;
  }

  /** Spec: INV-91, INV-144. @purity non-pure */
  codeEntries(): OutlineEntry[] {
    const outline = this._readOutline();
    return outline.kind === "code" ? outline.items : [];
  }

  /**
   * Spec: INV-144 (3)(4)(8).
   * Why: The binary search reads positions as needed. The same read also serves the jump check and the previous-heading rule.
   * @purity non-pure
   */
  read() {
    const outline = this._readOutline();
    const { items } = outline;
    const scrollTop = this._scroll.readScrollTop();
    const edge = this._scroll.shownTopEdge();
    const atStart = scrollTop <= 0;
    const startsWithHeading = outline.kind === "markdown" ? outline.startsWithHeading : outline.items[0]?.line === 0;
    const atTitleStart = atStart && startsWithHeading;
    const positions = new Map<number, HeadingPosition>();
    let codeLines: ArrayLike<Element> | null = null;
    /** @purity non-pure */
    const positionAt = (index: number): HeadingPosition => {
      const kept = positions.get(index);
      if (kept) return kept;
      const place = this._placeOf(items[index], () => (codeLines ??= this._readCodeLines()));
      const position = place ? positionOf(place, edge) : { top: Infinity, height: 0 };
      positions.set(index, position);
      return position;
    };
    const jump = this._jump;
    if (jump && !this._stillAtJump(jump, scrollTop, positionAt)) this._clearJump();
    const current = this._jump?.index ?? currentHeadingAt(items.length, HEADING_GAP_PX, (index) => positionAt(index).top, atStart, startsWithHeading);
    const top = current === DOCUMENT_TOP || atTitleStart ? HEADING_GAP_PX : positionAt(current).top;
    return {
      current,
      heading: items[current] ?? null,
      count: items.length,
      previous: previousHeading(current, top, HEADING_GAP_PX, atTitleStart),
      next: nextHeading(current, items.length),
      scrollTop,
    };
  }

  /** Spec: INV-144. @purity non-pure */
  indexOf(target: Element | number): number | null {
    const at = this._readOutline().items.findIndex((item) => ("line" in item ? item.line : item.element) === target);
    return at < 0 ? null : at;
  }

  /**
   * Spec: INV-144.
   * Why: Remember the geometry reached by the jump so a heading near the end still counts when the browser clamps the scroll.
   * @purity non-pure
   */
  jumpTo(index: number): boolean {
    const outline = this._readOutline();
    if (index === DOCUMENT_TOP) return this._jumpToStart(outline);
    const item = outline.items[index];
    const place = item ? this._placeOf(item) : null;
    if (!place) return false;
    this._scroll.scrollTargetTo(place.element, HEADING_GAP_PX - place.offset);
    if ("line" in item) this._code?.picked?.(item.line);
    const position = positionOf(place, this._scroll.shownTopEdge());
    const scrollTop = this._scroll.readScrollTop();
    this._clearJump();
    const stopWatching = watchScrollDeparture(this._scroll, scrollTop, () => this._clearJump());
    this._jump = { ...position, index, scrollTop, items: outline.items, stopWatching };
    return true;
  }

  /**
   * Spec: INV-144.
   * Why: The first block can start below the preview's edge because of padding or margins. Its position at scroll zero supplies the anchor for an in-flight render.
   * @purity non-pure
   */
  _jumpToStart(outline: Outline): boolean {
    const anchor = outline.kind === "markdown" ? outline.start : this._codePlace(0)?.element ?? null;
    if (!anchor) return false;
    const offset = anchor.getBoundingClientRect().top + this._scroll.readScrollTop() - this._scroll.shownTopEdge();
    this._scroll.scrollTargetTo(anchor, offset);
    if (outline.kind === "code") this._code?.picked?.(0);
    this._clearJump();
    return true;
  }

  /** Spec: INV-144. @purity semi-pure-mutable */
  _stillAtJump(jump: JumpPosition, scrollTop: number, positionAt: (index: number) => HeadingPosition): boolean {
    if (scrollTop !== jump.scrollTop) return false;
    const position = positionAt(jump.index);
    return position.top === jump.top && position.height === jump.height;
  }

  /** Spec: INV-91 (3). @purity semi-pure-mutable */
  _placeOf(item: PagingHeading, readCodeLines = this._readCodeLines): HeadingPlace | null {
    return "line" in item ? this._codePlace(item.line, readCodeLines) : { element: item.element, offset: 0 };
  }

  /** Spec: INV-91 (3). @purity semi-pure-mutable */
  _codePlace(line: number, readCodeLines = this._readCodeLines): HeadingPlace | null {
    const place = this._code?.place(line);
    if (place) return place;
    const element = readCodeLines()[line];
    return element ? { element, offset: 0 } : null;
  }

  /**
   * Spec: INV-144.
   * Why: A commit and the jump after it can run in the same turn, before the observer's callback.
   * @purity non-pure
   */
  _readOutline(): Outline {
    this._noteChanges(this._observer.takeRecords());
    if (this._outline) return this._outline;
    const outline = this._code ? { kind: "code" as const, items: this._code.entries() } : this._readMarkdown();
    const jump = this._jump;
    const jumpOutlineChanged = jump && (jump.items.length !== outline.items.length || jump.items.some((item, i) => item !== outline.items[i]));
    if (jumpOutlineChanged) this._clearJump();
    this._outline = outline;
    return outline;
  }

  /** Spec: INV-144. @purity non-pure */
  _noteChanges(records: MutationRecord[]) {
    const relevant = records.some((record) => record.target === this._preview || indexBlockWithChangedHeading(record, this._preview));
    if (!relevant) return;
    this._outline = null;
    this._changed();
  }

  /** Spec: INV-77, INV-144. @purity non-pure */
  _readMarkdown(): Outline {
    this._observer.observe(this._preview, { childList: true, subtree: true });
    const items: MarkdownHeading[] = [];
    let start: HTMLElement | null = null;
    let first: Node | null = null;
    for (let block = this._preview.firstElementChild; block; block = block.nextElementSibling) {
      if (!isIndexBlock(block)) continue;
      if (!first) {
        first = firstBlockContent(block);
        if (first) start = block;
      }
      for (const heading of this.headingsOfBlock(block)) items.push(heading);
    }
    return { kind: "markdown", items, start, startsWithHeading: items[0]?.element === first };
  }
}
