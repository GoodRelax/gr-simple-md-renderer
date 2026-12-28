// Spec: INV-77, INV-77 (2), INV-91, INV-144.
// Why: Only the entries of the top-level blocks that changed are built again while the panel is shown, for performance (INV-77 (2)).
// Summary: In the code view the Index shall take its entries from the code outline the caller gives (setCodeOutline), show level 1 and 2 like h1 and h2, and on a refresh make only the entries that changed.
// Why: A typing pause in a large file changes only a few entries, and their lines, so a refresh keeps the unchanged entries (N2).

import { placeSidePanels } from "../sidePanels.ts";
import { keepIndexPlace } from "../indexScroll.ts";
import { endOfRun, startOfRun } from "../ranges.ts";
import { nextFrame, cancelFrame } from "../utils.ts";
import { HEADING_GAP_PX } from "../headingPager.ts";
import type { PageDirection } from "../headingPager.ts";
import { indexBlockWithChangedHeading, isIndexBlock } from "../indexHeadingDom.ts";
import { replacementCodeHeading } from "../codeHeadingMatch.ts";
import { createHeadingEntries, createOutlineEntry, firstEntryAfter, fragmentOf, indexBlocksToInsert } from "../indexListChanges.ts";
import { withHeadingEditPreview } from "../headingEditPreview.ts";
import HeadingPaging from "./HeadingPaging.ts";
import type { CodeOutline, OutlineEntry } from "./HeadingPaging.ts";
import type BlockEditController from "./BlockEditController.ts";
import IndexPagerBar from "./IndexPagerBar.ts";
import type ScrollMemento from "./ScrollMemento.ts";
import EventDispatcher from "./EventDispatcher.ts";
import EventTurn from "./EventTurn.ts";
import { indexStageStateMachine } from "../indexStageTransitions.ts";
import type { IndexStageInput, IndexStageState } from "../indexStageTransitions.ts";
import { selectCell } from "../stateTable.ts";

type AfterEdit = (run: () => void) => void;
type PagePress = { takeKey?: () => void; destination?: number };
type OutlineReplacement = { outline: CodeOutline | null; hasKeptEntries?: boolean };

// Section: non-pure

export default class DocumentIndex {
  declare button: HTMLButtonElement;
  declare panel: HTMLElement;
  declare column: HTMLElement;
  declare preview: HTMLElement;
  declare scrollMemento: ScrollMemento;
  declare _emptyText: string;
  declare _emptyCodeText: string;
  declare _empty: HTMLParagraphElement;
  declare _entries: Map<Node, HTMLButtonElement[]>;
  declare _headingOf: WeakMap<Element, HTMLElement>;
  declare _currentIndexStageState: IndexStageState;
  declare _postStage: (event: IndexStageInput, replacement?: OutlineReplacement) => void;
  declare _lineOf: WeakMap<Element, number>;
  declare _codeButtons: HTMLButtonElement[];
  declare _codeItems: OutlineEntry[] | null;
  declare _records: MutationRecord[];
  declare _buildFrame: number;
  declare _observer: MutationObserver;
  declare _onResize: () => void;
  declare _paging: {
    headings: HeadingPaging;
    bar: IndexPagerBar;
    afterEdit: AfterEdit;
    stopScroll: () => void;
    readerPaged: () => void;
    revealAt: number | null;
  };

  /**
   * @param elements -
   *   panel: in column (#sidePanels), outside #preview, so a press on it is
   *   not an edit gesture
   * @param scrollMemento - where the view is and how it scrolls
   * @param options - emptyText: shown when
   *   there is no heading; emptyCodeText: ... no code outline entry (emptyText when not given)
   * @param readCodeLineElements - the lines of the code view, in order
   * @purity non-pure
   */
  constructor(
    elements: { button: HTMLButtonElement; panel: HTMLElement; column: HTMLElement; preview: HTMLElement },
    scrollMemento: ScrollMemento,
    options: { emptyText: string; emptyCodeText?: string },
    readCodeLineElements: () => ArrayLike<Element>,
  ) {
    this.button = elements.button;
    this.panel = elements.panel;
    this.column = elements.column;
    this.preview = elements.preview;
    this.scrollMemento = scrollMemento;
    this._emptyText = options.emptyText;
    this._emptyCodeText = options.emptyCodeText ?? options.emptyText;
    this._empty = document.createElement("p");
    this._empty.className = "index-empty";
    this._empty.textContent = options.emptyText;
    this._entries = new Map(); // Summary: The map shall have an entry only for a block with headings.
    this._headingOf = new WeakMap();
    this._currentIndexStageState = "unavailable";
    const turn = new EventTurn();
    const events = new EventDispatcher<IndexStageInput, OutlineReplacement>(turn, (event, replacement) => this._stepStage(event, replacement));
    this._postStage = turn.entry((event: IndexStageInput, replacement?: OutlineReplacement) => events.post(event, replacement));
    this._lineOf = new WeakMap(); // Summary: The field shall hold for each entry its 0-based line.
    // Summary: _codeItems shall hold the {level, label} of the code entries in the panel, in order, or null when none is kept (rebuilt whole).
    this._codeButtons = [];
    this._codeItems = null;
    this._records = [];
    this._buildFrame = 0; // Summary: The field shall hold the frame that applies the block changes and updates the pager, or 0 when none is asked for.
    this._paging = {
      headings: new HeadingPaging(this.preview, scrollMemento, readCodeLineElements, () => this.refreshAfterLayout()),
      bar: new IndexPagerBar(this.panel, (direction) => this.page(direction), () => this._goToCurrent()),
      afterEdit: (run) => run(),
      stopScroll: () => void 0,
      readerPaged: () => void 0,
      revealAt: null,
    };
    /** @purity non-pure */
    this._observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.target === this.preview || indexBlockWithChangedHeading(record, this.preview)) this._records.push(record);
      }
      if (this._records.length) this.refreshAfterLayout();
    });
    /** @purity non-pure */
    this._onResize = () => {
      placeSidePanels(this.column, this.scrollMemento);
      this.refreshAfterLayout();
    };

    this._writeStage();
    this.button.addEventListener("click", () => this.cycle());
    this.panel.addEventListener("click", (e) => this._onEntryClick(e));
  }

  // Section: semi-pure-mutable

  /** Spec: 11-q. @purity semi-pure-mutable */
  isShown() {
    return this._isFull() || this._currentIndexStageState === "current";
  }

  /** Spec: 11-q. @purity semi-pure-mutable */
  isAvailable() {
    return this._currentIndexStageState !== "unavailable";
  }

  // Section: non-pure

  /** Spec: INV-91, 11-q. @purity non-pure */
  setAvailable(isAvailable: boolean) {
    this._postStage(isAvailable ? "indexBecameAvailable" : "indexBecameUnavailable");
  }

  /** Spec: INV-144. @purity non-pure */
  connectPaging(isApple: boolean, stopScroll: () => void, afterEdit: AfterEdit, readerPaged: () => void) {
    this._paging.bar.setPlatform(isApple);
    this._paging.stopScroll = stopScroll;
    this._paging.afterEdit = afterEdit;
    this._paging.readerPaged = readerPaged;
  }

  /**
   * Spec: INV-144.
   * Why: The renderer captures the place as it starts. A newly opened document starts at zero even when the previous one was scrolled.
   * @purity non-pure
   */
  resetForOpen() {
    this._paging.stopScroll();
    this._paging.headings.invalidate();
    this._paging.revealAt = null;
    this.scrollMemento.restore(0, true);
  }

  /** Spec: INV-91, 11-q. @purity non-pure */
  setCodeOutline(outline: CodeOutline | null, { hasKeptEntries = false }: { hasKeptEntries?: boolean } = {}) {
    this._postStage("outlineReplaced", { outline, hasKeptEntries });
  }

  /** Spec: INV-91, INV-144, 11-q. @purity non-pure */
  refresh() {
    if (this._paging.headings.hasCodeOutline()) this._postStage("codeTextChanged");
  }

  /** Spec: INV-144, 11-q. @purity non-pure */
  refreshAfterLayout() {
    this._postStage("layoutChanged");
  }

  /** Spec: INV-144 (1), 11-q. @purity non-pure */
  cycle() {
    this._postStage("stageAdvanceRequested");
  }

  /** Spec: INV-144 (1)(2), 11-q. @purity non-pure */
  show() {
    if (this._currentIndexStageState === "off") this.cycle();
  }

  /** Spec: INV-77 (4), INV-144 (1)(2), 11-q. @purity non-pure */
  hide() {
    this._postStage("closeRequested");
  }

  /** Spec: 11-q. @purity non-pure */
  _stepStage(event: IndexStageInput, replacement: OutlineReplacement | null) {
    const source = this._currentIndexStageState;
    const next = selectCell(indexStageStateMachine[event][source], () => false);
    if (!next) return;
    this._currentIndexStageState = next.to as IndexStageState;
    for (const action of next.actions) this._runStageAction(action, replacement);
    if (next.to !== source) this._writeStage();
  }

  /** Spec: 11-q. @purity non-pure */
  _runStageAction(action: string, replacement: OutlineReplacement | null) {
    const { headings } = this._paging;
    switch (action) {
      case "buildList": return this._build();
      case "showPanel":
        this._writeStage();
        return placeSidePanels(this.column, this.scrollMemento);
      case "watchPreview":
        if (!headings.hasCodeOutline()) this._observer.observe(this.preview, { childList: true, characterData: true, subtree: true });
        return;
      case "startFollowing":
        headings.follow();
        return window.addEventListener("resize", this._onResize);
      case "syncPager": return this._syncPager();
      case "forgetList": return this._forgetList();
      case "showCurrentLine":
      case "hidePanel": return this._writeStage();
      case "stopFollowing":
        headings.stopFollowing();
        window.removeEventListener("resize", this._onResize);
        cancelFrame(this._buildFrame);
        this._buildFrame = 0;
        return;
      case "keepOutline": return this._keepOutline(replacement);
      case "forgetOutline": return this._keepOutline(null);
      case "forgetPlaces": return headings.invalidate({ isJumpKept: true });
      case "markEntryToReveal":
        this._paging.revealAt = this.scrollMemento.readScrollTop();
        return;
      case "askSync": return this._syncSoon();
    }
  }

  /** Spec: 11-q. @purity non-pure */
  _writeStage() {
    const stage = this._currentIndexStageState;
    const isShown = this.isShown();
    this.button.disabled = !this.isAvailable();
    this.panel.hidden = !isShown;
    if (isShown) this.button.dataset.stage = stage;
    else delete this.button.dataset.stage;
    this.button.setAttribute("aria-expanded", String(isShown));
    this._paging.bar.showCurrent(stage === "current");
  }

  /** Spec: INV-91, 11-q. @purity non-pure */
  _keepOutline(replacement: OutlineReplacement | null) {
    this._observer.disconnect();
    this._records = [];
    this._paging.revealAt = null;
    const outline = replacement?.outline ?? null;
    this._empty.textContent = outline ? this._emptyCodeText : this._emptyText;
    const hasKeptEntries = replacement?.hasKeptEntries === true && outline !== null && this._paging.headings.hasCodeOutline();
    if (!hasKeptEntries) this._codeItems = null;
    if (!hasKeptEntries) this._codeButtons = [];
    this._paging.headings.setCodeOutline(outline, { isJumpKept: hasKeptEntries });
  }

  /** Spec: INV-144. @purity non-pure */
  pageFromKey(direction: PageDirection, editor: BlockEditController, takeKey: () => void): void {
    const { headings } = this._paging;
    /** @purity non-pure */
    const hasHeadings = () => {
      headings.syncOutline();
      return headings.hasHeadings();
    };
    editor.withPagingModel(
      () => this.page(direction, { takeKey }),
      /** @purity non-pure */
      (model) => {
        const destination = withHeadingEditPreview(editor, model, hasHeadings, /** @purity non-pure */ (view) => {
          const { previous, next } = headings.read(null, view);
          return direction === -1 ? previous : next;
        });
        if (destination !== null) this.page(direction, { takeKey, destination });
      },
    );
  }

  /** Spec: INV-144. @purity non-pure */
  page(direction: PageDirection, press: PagePress = {}) {
    if (!this.isAvailable()) return;
    /** @purity non-pure */
    this._paging.afterEdit(() => {
      if (!this.isAvailable()) return;
      const at = press.destination ?? this._destination(direction);
      if (at !== null && this._jump(at, { isPaged: true })) press.takeKey?.();
    });
  }

  /** Spec: 11-q. @purity semi-pure-mutable */
  _isFull() {
    return this._currentIndexStageState === "full";
  }

  /** Spec: INV-144 (4). @purity non-pure */
  _destination(direction: PageDirection): number | null {
    this._syncCodeForJump();
    const { headings } = this._paging;
    const { previous, next } = headings.read(headings.syncOutline({ isPaging: true }));
    return direction === -1 ? previous : next;
  }

  /** Spec: INV-91 (3), INV-144 (9). @purity non-pure */
  _syncCodeForJump() {
    if (this._paging.headings.syncCodeForJump() && this._isFull()) this._buildCode();
  }

  /** Spec: INV-144. @purity non-pure */
  _goToCurrent() {
    /** @purity non-pure */
    this._paging.afterEdit(() => {
      if (!this.isAvailable()) return;
      this._syncCodeForJump();
      const { headings } = this._paging;
      const { current, count } = headings.read(headings.syncOutline({ isPaging: true }));
      if (count > 0) this._jump(current);
    });
  }

  /** Spec: INV-144. @purity non-pure */
  _jump(at: number, { isPaged = false }: { isPaged?: boolean } = {}): boolean {
    this._paging.stopScroll();
    if (!this._paging.headings.jumpTo(at)) return false;
    if (isPaged) this._paging.readerPaged();
    else this._paging.revealAt = null;
    this._postStage(isPaged ? "headingPaged" : "layoutChanged");
    return true;
  }

  /** Spec: INV-77. @purity non-pure */
  _forgetList() {
    this._paging.revealAt = null;
    this._observer.disconnect();
    this._records = [];
    this._entries.clear();
    this._codeButtons = [];
    this._codeItems = null;
    this._replaceList();
  }

  /**
   * Spec: INV-77, INV-144.
   * Why: Applying list changes first lets the same frame mark the current entry after a redraw.
   * @purity non-pure
   */
  _syncSoon() {
    if (this._buildFrame) return;
    /** @purity non-pure */
    this._buildFrame = nextFrame(() => {
      try {
        this._records.push(...this._observer.takeRecords());
        if (this._records.length) keepIndexPlace(this.panel, this._paging.bar.element, () => this._applyChanges());
        this._syncPager();
      } finally {
        this._buildFrame = 0;
      }
    });
  }

  /** Spec: INV-144. @purity non-pure */
  _syncPager() {
    const { headings } = this._paging;
    const state = headings.read(headings.syncOutline({ isPaging: true }));
    const label = state.count === 0 ? this._empty.textContent : state.heading?.label ?? null;
    const entry = this._isFull() ? this._currentEntry(state) : null;
    this._paging.bar.update(label, state.previous !== null, state.next !== null, entry);
    if (entry && this._paging.revealAt === state.scrollTop) this._paging.bar.reveal(this.panel, entry);
    this._paging.revealAt = null;
  }

  /** Spec: INV-144. @purity semi-pure-mutable */
  _currentEntry({ current, heading }: ReturnType<HeadingPaging["read"]>): HTMLButtonElement | null {
    if (!heading) return null;
    if ("line" in heading) return this._codeButtons[current] ?? null;
    const block = heading.element.parentNode;
    if (!block) return null;
    return this._entries.get(block)?.find((entry) => this._headingOf.get(entry) === heading.element) ?? null;
  }

  /**
   * Spec: INV-144 (5).
   * Why: Keeping the bar attached preserves focus on its buttons across a Full list rebuild.
   * @purity non-pure
   */
  _replaceList(list?: DocumentFragment) {
    this._paging.bar.mark(null);
    const bar = this._paging.bar.element;
    while (bar.nextSibling) bar.nextSibling.remove();
    if (list) this.panel.append(list);
  }

  /**
   * Spec: INV-77 (3), INV-126 (3).
   * Summary: The method shall bring the element to the top of the view, also while the panel is hidden.
   * Why: A link in the document and an entry of the Index go to a heading in the same way.
   * @purity non-pure
   */
  jumpTo(element: Element) {
    this.scrollMemento.scrollTargetTo(element, HEADING_GAP_PX);
  }

  /**
   * Summary: The method shall keep the panel's own scroll position.
   * @purity non-pure
   */
  _build() {
    this._observer.takeRecords();
    this._records = [];
    this._entries.clear();
    if (this._paging.headings.hasCodeOutline()) return this._buildCode();
    this._codeItems = null;
    const all = document.createDocumentFragment();
    for (let block = this.preview.firstElementChild; block; block = block.nextElementSibling) {
      if (!isIndexBlock(block)) continue;
      const entries = createHeadingEntries(this._paging.headings.readHeadingsOfBlock(block), this._headingOf);
      if (entries.length > 0) {
        this._entries.set(block, entries);
        for (const entry of entries) all.append(entry);
      }
    }
    const scrollTop = this.panel.scrollTop;
    this._replaceList(all);
    this._showEmptyIfNone();
    this.panel.scrollTop = scrollTop;
  }

  /**
   * Spec: INV-91.
   * Summary: The method shall keep the entries before and after the part that changed in the panel with only their lines following, and make the others (N2).
   * Why: The panel's scroll is not read, so no layout is forced.
   * @purity non-pure
   */
  _buildCode() {
    const { headings } = this._paging;
    headings.syncOutline();
    const entries = headings.readCodeEntries();
    const old = this._codeItems;
    const buttons = this._codeButtons;
    let kept: HTMLButtonElement[];
    if (old) {
      /** @purity semi-pure-immutable */
      const isSame = (a: { level: number; label: string } | undefined, b: { level: number; label: string }) => a?.level === b.level && a.label === b.label;
      const longer = old.length - entries.length;
      const head = endOfRun(entries, 0, (entry, index) => isSame(old[index], entry));
      /** @purity semi-pure-immutable */
      const isSameFromEnd = (entry: { level: number; label: string }, index: number) => index >= head && index + longer >= head && isSame(old[index + longer], entry);
      const tail = startOfRun(entries, entries.length, isSameFromEnd);
      const oldTail = tail + longer;
      for (const button of buttons.slice(head, oldTail)) button.remove();
      const made = entries.slice(head, tail).map(createOutlineEntry);
      this.panel.insertBefore(fragmentOf(made), buttons[oldTail] ?? null);
      kept = [...buttons.slice(0, head), ...made, ...buttons.slice(oldTail)];
    } else {
      kept = entries.map(createOutlineEntry);
      const scrollTop = this.panel.scrollTop;
      this._replaceList(fragmentOf(kept));
      this.panel.scrollTop = scrollTop;
    }
    entries.forEach((entry, i) => this._lineOf.set(kept[i], entry.line));
    this._codeButtons = kept;
    this._codeItems = entries;
    this._showEmptyIfNone();
  }

  /**
   * Spec: INV-77 (2).
   * Summary: The method shall remove the entries of the blocks gone and put those of the blocks come before the entries of the next block that has some, or build the list whole when every block is new (a full render).
   * Why: The blocks come are taken from the last up, so the blocks after each already have their entries, and the walk to the next one with entries is short.
   * @purity non-pure
   */
  _applyChanges() {
    const records = this._records;
    this._records = [];
    const blocks = indexBlocksToInsert(records, this.preview, this._entries, this._headingOf,
      (block) => this._paging.headings.readHeadingsOfBlock(block),
    );
    if (blocks === null) {
      this._build();
      return;
    }
    for (const block of blocks) {
      const entries = createHeadingEntries(this._paging.headings.readHeadingsOfBlock(block), this._headingOf);
      if (entries.length === 0) continue;
      this._entries.set(block, entries);
      this.panel.insertBefore(fragmentOf(entries), firstEntryAfter(block, this._entries));
    }
    this._showEmptyIfNone();
  }

  /**
   * Summary: The method shall show the empty text only when the list has no entry.
   * @purity non-pure
   */
  _showEmptyIfNone() {
    if ((this._paging.headings.hasCodeOutline() ? this._codeButtons.length : this._entries.size) > 0) this._empty.remove();
    else if (this._empty.parentNode !== this.panel) this.panel.append(this._empty);
  }

  /**
   * Spec: INV-30.
   * Why: A press outside the block editor commits it first, so the heading may have been rendered again before the list follows: then the list is built now and the entry at the same place is used.
   * @purity non-pure
   */
  _onEntryClick(e: MouseEvent) {
    const entry = (e.target as Element).closest?.(".index-entry") as HTMLButtonElement | null;
    if (entry) this._paging.afterEdit(() => this._jumpToEntry(entry));
  }

  /** Spec: INV-77, INV-91, INV-144. @purity non-pure */
  _jumpToEntry(entry: HTMLButtonElement) {
    if (!this._isFull()) return;
    const { headings } = this._paging;
    let target: Element | number | null | undefined;
    if (headings.hasCodeOutline()) {
      const before = this._codeItems?.[this._codeButtons.indexOf(entry)] ?? null;
      this._syncCodeForJump();
      target = this.panel.contains(entry) ? this._lineOf.get(entry) : replacementCodeHeading(before, this._codeItems ?? []);
    } else {
      let heading = this._headingOf.get(entry);
      if (!heading?.isConnected) {
        const at = [...this.panel.children].indexOf(entry);
        this._build();
        heading = this._headingOf.get(this.panel.children[at]);
      }
      target = heading;
    }
    if (target == null) return;
    headings.syncOutline();
    const at = headings.indexOf(target);
    if (at !== null) this._jump(at);
  }
}
