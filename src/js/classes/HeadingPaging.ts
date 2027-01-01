// Spec: INV-144, INV-77, INV-91.
// Summary: The class shall cache the headings, measure the ones needed for paging, and take the view to a heading or to the start.

import { watchScrollDeparture } from "../domScrollDeparture.ts";
import { nextFrame } from "../utils.ts";
import { isStillAtJump, currentHeadingAt, DOCUMENT_TOP, HEADING_GAP_PX, nextHeading, previousHeading } from "../headingPager.ts";
import { readHeadingLabel, indexBlockWithChangedHeading, isIndexBlock, isIndexHeading, hasSamePagingHeadings, watchHeadingSize } from "../indexHeadingDom.ts";
import type { MarkdownHeading, PagingHeading } from "../indexHeadingDom.ts";
import type { HeadingEditPreview } from "../headingEditPreview.ts";
import type ScrollMemento from "./ScrollMemento.ts";

export type OutlineEntry = Extract<PagingHeading, { line: number }>;
type HeadingPlace = { element: Element; offset: number; heightPx?: number };
export type CodeOutline = {
  entries: () => OutlineEntry[];
  place: (line: number) => HeadingPlace | null;
  picked?: (line: number) => void;
  sourceText?: () => string;
  readDocumentId?: () => number;
};
export type EdgePagingHost = {
  afterEdit: (run: () => void) => void;
  isAvailable: () => boolean;
  stopScroll: () => void;
  readerPaged: () => void;
  revealAt: number | null;
  refreshAfterLayout: () => void;
};
type Outline =
  | { kind: "markdown"; items: MarkdownHeading[]; start: Element | null; isHeadingFirst: boolean }
  | { kind: "code"; items: OutlineEntry[] };
type HeadingPosition = { top: number; height: number };
type JumpPosition = HeadingPosition & { index: number; scrollTop: number; items: Outline["items"]; stopWatching: () => void };
type PagingPositions = {
  scrollTop: number;
  positionAt: (index: number) => HeadingPosition;
  keptJump: number | null;
};

/**
 * Spec: INV-144.
 * @purity semi-pure-mutable
 */
function findFirstBlockContent(block: HTMLElement): Node | null {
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
function readPosition(place: HeadingPlace, edge: number): HeadingPosition {
  const rect = place.element.getBoundingClientRect();
  return { top: rect.top + place.offset - edge, height: place.heightPx ?? rect.height };
}

export default class HeadingPaging {
  declare _preview: HTMLElement;
  declare _scroll: ScrollMemento;
  declare _readCodeLines: () => ArrayLike<Element>;
  declare _changed: () => void;
  declare _code: CodeOutline | null;
  declare _codeText: string | null;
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
    this._codeText = null;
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
  setCodeOutline(outline: CodeOutline | null, options: { isJumpKept?: boolean } = {}) {
    this._observer.disconnect();
    this._code = outline;
    this.invalidate(options);
  }

  /** Spec: INV-144. @purity non-pure */
  invalidate({ isJumpKept = false }: { isJumpKept?: boolean } = {}) {
    this._outline = null;
    this._codeText = null;
    if (!isJumpKept) this._clearJump();
  }

  /** Spec: INV-91. @purity semi-pure-mutable */
  hasCodeOutline(): boolean {
    return this._code !== null;
  }

  /** Spec: INV-91 (3), INV-144 (9). @purity non-pure */
  syncCodeForJump(): boolean {
    if (this._outline?.kind !== "code" || (this._code?.sourceText?.() ?? null) === this._codeText) return false;
    this.invalidate({ isJumpKept: true });
    return true;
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
  readHeadingsOfBlock(block: HTMLElement): readonly MarkdownHeading[] {
    this._noteChanges(this._observer.takeRecords());
    return this._readBlockHeadings(block);
  }

  /** Spec: INV-77, INV-144. @purity non-pure */
  _readBlockHeadings(block: HTMLElement, labels: WeakMap<HTMLElement, MarkdownHeading | null> | null = this._headingsByElement): readonly MarkdownHeading[] {
    const headings: MarkdownHeading[] = [];
    for (const element of block.children) {
      if (!isIndexHeading(element)) continue;
      let heading = labels?.get(element);
      if (heading === undefined) {
        const label = readHeadingLabel(element);
        heading = label ? { element, label } : null;
        labels?.set(element, heading);
      }
      if (heading) headings.push(heading);
    }
    return headings;
  }

  /** Spec: INV-144. @purity semi-pure-mutable */
  hasHeadings(): boolean {
    return (this._outline?.items.length ?? 0) > 0;
  }

  /** Spec: INV-91, INV-144. @purity semi-pure-mutable */
  readCodeEntries(): OutlineEntry[] {
    return this._outline?.kind === "code" ? this._outline.items : [];
  }

  /** Spec: INV-144 (3)(4)(8). @purity non-pure */
  read(positions: PagingPositions | null = null, prospective?: HeadingEditPreview) {
    const outline = prospective ? this._readMarkdown(prospective.root, null) : this._outline;
    const items = outline?.items ?? [];
    const { scrollTop, positionAt, keptJump } = positions ?? this._readPositions(items, prospective);
    const isAtStart = scrollTop <= 0;
    const isHeadingFirst = outline?.kind === "markdown" ? outline.isHeadingFirst : outline?.items[0]?.line === 0;
    const isAtTitleStart = isAtStart && isHeadingFirst;
    const current = keptJump ?? currentHeadingAt(items.length, HEADING_GAP_PX, (index) => positionAt(index).top, isAtStart, isHeadingFirst);
    const top = current === DOCUMENT_TOP || isAtTitleStart ? HEADING_GAP_PX : positionAt(current).top;
    return {
      current,
      heading: items[current] ?? null,
      count: items.length,
      previous: previousHeading(current, top, HEADING_GAP_PX, isAtTitleStart),
      next: nextHeading(current, items.length),
      scrollTop,
    };
  }

  /**
   * Spec: INV-144 (3)(4)(8).
   * Why: The jump check and the binary search can need the same position, including when the check rejects the jump.
   * @purity semi-pure-mutable
   */
  _readPositions(items: Outline["items"], prospective?: HeadingEditPreview): PagingPositions {
    const scrollTop = prospective?.scrollTop ?? this._scroll.readScrollTop();
    const edge = this._scroll.shownTopEdge();
    const positions = new Map<number, HeadingPosition>();
    let codeLines: ArrayLike<Element> | null = null;
    /** @purity non-pure */
    const positionAt = (index: number): HeadingPosition => {
      const kept = positions.get(index);
      if (kept) return kept;
      const item = items[index];
      const element = prospective && "element" in item ? prospective.measureAt(item.element) : null;
      const place = element ? { element, offset: 0 } : this._placeOf(item, () => (codeLines ??= this._readCodeLines()));
      const position = place ? readPosition(place, edge) : { top: Infinity, height: 0 };
      positions.set(index, position);
      return position;
    };
    const jump = this._jump;
    const isSameOrder = !prospective || (jump !== null && hasSamePagingHeadings(jump.items, items, prospective.originalOf));
    const canReadJump = jump !== null && isSameOrder && jump.scrollTop === scrollTop;
    const position = canReadJump ? positionAt(jump.index) : null;
    const canKeepJump = jump !== null && position !== null && isStillAtJump(jump, position);
    const keptJump = canKeepJump ? jump.index : null;
    return { scrollTop, positionAt, keptJump };
  }

  /** Spec: INV-144. @purity semi-pure-mutable */
  indexOf(target: Element | number): number | null {
    const at = this._outline?.items.findIndex((item) => ("line" in item ? item.line : item.element) === target) ?? -1;
    return at < 0 ? null : at;
  }

  /**
   * Spec: INV-144.
   * Why: Remember the geometry reached by the jump so a heading near the end still counts when the browser clamps the scroll.
   * @purity non-pure
   */
  jumpTo(index: number): boolean {
    this.syncOutline();
    const outline = this._outline;
    if (!outline) return false;
    if (index === DOCUMENT_TOP) return this._jumpToStart(outline);
    const item = outline.items[index];
    const place = item ? this._placeOf(item) : null;
    if (!place) return false;
    this._scroll.scrollTargetTo(place.element, HEADING_GAP_PX - place.offset);
    if ("line" in item) this._code?.picked?.(item.line);
    const position = readPosition(place, this._scroll.shownTopEdge());
    const scrollTop = this._scroll.readScrollTop();
    this._clearJump();
    const stopScroll = watchScrollDeparture(this._scroll, scrollTop, () => this._clearJump());
    const stopSize = "element" in item ? watchHeadingSize(item.element, this._changed) : null;
    /** @purity non-pure */
    const stopWatching = () => {
      stopScroll();
      stopSize?.();
    };
    this._jump = { ...position, index, scrollTop, items: outline.items, stopWatching };
    return true;
  }

  /** Spec: INV-144. @purity semi-pure-mutable */
  readDocumentEdges(scrollTop: number) {
    const scroller = this._scroll.isDocumentScrollUsed ? this._preview.ownerDocument.documentElement : this._preview;
    return {
      isAtStart: scrollTop <= 0,
      isAtEnd: scroller.scrollHeight - scroller.clientHeight - scrollTop <= 1,
    };
  }

  /** Spec: INV-144. @purity non-pure */
  takeEdgePress(edge: "top" | "bottom", host: EdgePagingHost) {
    host.afterEdit(/** @purity non-pure */ () => {
      if (!host.isAvailable()) return;
      host.stopScroll();
      this.jumpToEdge(edge);
      host.readerPaged();
      host.revealAt = null;
      host.refreshAfterLayout();
    });
  }

  /** Spec: INV-144. @purity non-pure */
  jumpToEdge(edge: "top" | "bottom") {
    this._clearJump();
    const codeBody = this._preview.firstElementChild;
    if (edge === "top" || !codeBody?.classList.contains("code-view-with-blocks")) return this._scroll.scrollToDocumentEdge(edge);

    const widthProbe = codeBody.lastElementChild;
    const lastLine = widthProbe?.previousElementSibling?.lastElementChild;
    if (!lastLine) return this._scroll.scrollToDocumentEdge(edge);
    const documentId = this._code?.readDocumentId?.() ?? this._code;
    lastLine.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    const reachedTop = this._scroll.readScrollTop();
    // Why: The skipped block can still contribute its intrinsic size in the click handler.
    nextFrame(/** @purity non-pure */ () => {
      const isSameDocument = documentId === (this._code?.readDocumentId?.() ?? this._code);
      if (isSameDocument && this._scroll.readScrollTop() === reachedTop) this._scroll.scrollToDocumentEdge("bottom");
    });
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
  syncOutline({ isPaging = false }: { isPaging?: boolean } = {}): PagingPositions | null {
    this._noteChanges(this._observer.takeRecords());
    if (!this._outline) {
      this._codeText = this._code?.sourceText?.() ?? null;
      if (!this._code) this._observer.observe(this._preview, { childList: true, characterData: true, subtree: true });
      this._outline = this._code ? { kind: "code", items: this._code.entries() } : this._readMarkdown(this._preview);
      const jump = this._jump;
      if (jump && !hasSamePagingHeadings(jump.items, this._outline.items)) this._clearJump();
    }
    if (!isPaging) return null;
    const positions = this._readPositions(this._outline.items);
    const isJumpOver = this._jump !== null && positions.keptJump === null;
    if (isJumpOver) this._clearJump();
    return positions;
  }

  /** Spec: INV-144. @purity non-pure */
  _noteChanges(records: MutationRecord[]) {
    let isRelevant = false;
    /** @purity non-pure */
    const forgetLabel = (heading: HTMLElement) => this._headingsByElement.delete(heading);
    for (const record of records) {
      if (record.target === this._preview || indexBlockWithChangedHeading(record, this._preview, forgetLabel)) isRelevant = true;
    }
    if (!isRelevant) return;
    this._outline = null;
    this._changed();
  }

  /** Spec: INV-77, INV-144. @purity non-pure */
  _readMarkdown(root: HTMLElement, labels: WeakMap<HTMLElement, MarkdownHeading | null> | null = this._headingsByElement): Outline {
    const items: MarkdownHeading[] = [];
    let start: HTMLElement | null = null;
    let first: Node | null = null;
    for (let block = root.firstElementChild; block; block = block.nextElementSibling) {
      if (!isIndexBlock(block)) continue;
      if (!first) {
        first = findFirstBlockContent(block);
        if (first) start = block;
      }
      for (const heading of this._readBlockHeadings(block, labels)) items.push(heading);
    }
    return { kind: "markdown", items, start, isHeadingFirst: items[0]?.element === first };
  }
}
