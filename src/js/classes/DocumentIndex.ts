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
import { indexBlocksToInsert } from "../indexListChanges.ts";
import { withHeadingEditPreview } from "../headingEditPreview.ts";
import HeadingPaging from "./HeadingPaging.ts";
import type { CodeOutline, OutlineEntry } from "./HeadingPaging.ts";
import type BlockEditController from "./BlockEditController.ts";
import IndexPagerBar from "./IndexPagerBar.ts";
import type ScrollMemento from "./ScrollMemento.ts";

type AfterEdit = (run: () => void) => void;
type PagePress = { takeKey?: () => void; destination?: number };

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
  declare _code: CodeOutline | null;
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
    this._code = null; // Summary: The field shall hold the code outline (setCodeOutline), or null for the Markdown headings.
    this._lineOf = new WeakMap(); // Summary: The field shall hold for each entry its 0-based line.
    // Summary: _codeItems shall hold the {level, label} of the code entries in the panel, in order, or null when none is kept (rebuilt whole).
    this._codeButtons = [];
    this._codeItems = null;
    this._records = [];
    this._buildFrame = 0; // Summary: The field shall hold the frame that applies the block changes and updates the pager, or 0 when none is asked for.
    this._paging = {
      headings: new HeadingPaging(this.preview, scrollMemento, readCodeLineElements, () => this._syncSoon()),
      bar: new IndexPagerBar(this.panel, (direction) => this.page(direction), () => this._goToCurrent()),
      afterEdit: (run) => run(),
      stopScroll: () => void 0,
      revealAt: null,
    };
    /** @purity non-pure */
    this._observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.target === this.preview || indexBlockWithChangedHeading(record, this.preview)) this._records.push(record);
      }
      if (this._records.length) this._syncSoon();
    });
    /** @purity non-pure */
    this._onResize = () => {
      placeSidePanels(this.column, this.scrollMemento);
      this._syncSoon();
    };

    this.button.addEventListener("click", () => this.cycle());
    this.panel.addEventListener("click", (e) => this._onEntryClick(e));
  }

  // Section: semi-pure-mutable

  /** @purity semi-pure-mutable */
  isShown() {
    return !this.panel.hidden;
  }

  /**
   * Summary: The method shall return null when no later block has entries.
   * @purity semi-pure-mutable
   */
  _firstEntryAfter(block: HTMLElement): HTMLButtonElement | null {
    for (let next = block.nextElementSibling; next; next = next.nextElementSibling) {
      const entries = this._entries.get(next);
      if (entries) return entries[0];
    }
    return null;
  }

  // Section: non-pure

  /**
   * Spec: INV-91.
   * Summary: In a view without an Index (the code view of a language with no outline), the method shall turn the button off.
   * @purity non-pure
   */
  setAvailable(isAvailable: boolean) {
    this.button.disabled = !isAvailable;
    if (!isAvailable) {
      this.hide();
      this._paging.headings.setCodeOutline(null);
    }
  }

  /** Spec: INV-144. @purity non-pure */
  connectPaging(isApple: boolean, stopScroll: () => void, afterEdit: AfterEdit) {
    this._paging.bar.setPlatform(isApple);
    this._paging.stopScroll = stopScroll;
    this._paging.afterEdit = afterEdit;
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

  /**
   * Spec: INV-91.
   * Summary: The method shall build a shown list again.
   * @param outline - entries() -> {line, level, label}[] (0-based
   *   lines); place(line) -> {element, offset}|null: where the line is when the
   *   view does not show it (the editor), offset px below the element's top;
   *   picked(line): an entry was pressed (optional)
   * @purity non-pure
   */
  setCodeOutline(outline: CodeOutline | null, keepEntries = false) {
    const keepCodeEntries = keepEntries && this._code !== null && outline !== null;
    if (!keepCodeEntries) this._codeItems = null;
    this._code = outline;
    this._paging.headings.setCodeOutline(outline, keepCodeEntries);
    this._empty.textContent = outline ? this._emptyCodeText : this._emptyText;
    this._observer.disconnect();
    this._records = [];
    if (this._isFull()) {
      if (!outline) this._observer.observe(this.preview, { childList: true, characterData: true, subtree: true });
      this._build();
    }
    this._syncSoon();
  }

  /**
   * Spec: INV-91, INV-144.
   * Summary: The method shall discard the code headings and refresh the open Index.
   * @purity non-pure
   */
  refresh(kind?: "layout") {
    if (!this._code) return;
    if (kind !== "layout") {
      this._paging.headings.invalidate(true);
      if (this._isFull()) this._build();
    }
    this._syncSoon();
  }

  /** Spec: INV-144 (1). @purity non-pure */
  cycle() {
    if (this.button.disabled) return;
    if (!this.isShown()) {
      this.show();
    } else if (this._isFull()) {
      this.button.dataset.stage = "current";
      this._forgetList();
      this._paging.bar.showCurrent(true);
      this._syncPager();
    } else {
      this.hide();
    }
  }

  /** Spec: INV-144 (1)(2). @purity non-pure */
  show() {
    if (this.button.disabled || this.isShown()) return;
    this.button.dataset.stage = "full";
    this._build();
    this.panel.hidden = false;
    this.button.setAttribute("aria-expanded", "true");
    placeSidePanels(this.column, this.scrollMemento);
    if (!this._code) this._observer.observe(this.preview, { childList: true, characterData: true, subtree: true });
    this._paging.headings.follow();
    window.addEventListener("resize", this._onResize);
    this._syncPager();
  }

  /** Spec: INV-77 (4), INV-144 (1)(2). @purity non-pure */
  hide() {
    if (!this.isShown()) return;
    this._forgetList();
    this._paging.headings.stopFollowing();
    window.removeEventListener("resize", this._onResize);
    cancelFrame(this._buildFrame);
    this._buildFrame = 0;
    this._paging.revealAt = null;
    this.panel.hidden = true;
    delete this.button.dataset.stage;
    this.button.setAttribute("aria-expanded", "false");
    this._paging.bar.showCurrent(false);
  }

  /** Spec: INV-144. @purity non-pure */
  pageFromKey(direction: PageDirection, editor: BlockEditController, takeKey: () => void): void {
    const { headings } = this._paging;
    editor.withPagingModel(
      () => this.page(direction, { takeKey }),
      /** @purity non-pure */
      (model) => {
        const destination = withHeadingEditPreview(editor, model, () => headings.hasHeadings(), /** @purity non-pure */ (view) => {
          const { previous, next } = headings.read(view);
          return direction === -1 ? previous : next;
        });
        if (destination !== null) this.page(direction, { takeKey, destination });
      },
    );
  }

  /** Spec: INV-144. @purity non-pure */
  page(direction: PageDirection, press: PagePress = {}) {
    if (this.button.disabled) return;
    /** @purity non-pure */
    this._paging.afterEdit(() => {
      if (this.button.disabled) return;
      const at = press.destination ?? this._destination(direction);
      if (at !== null && this._jump(at, true)) press.takeKey?.();
    });
  }

  /** Spec: INV-144. @purity semi-pure-mutable */
  _isFull() {
    return this.button.dataset.stage === "full";
  }

  /** Spec: INV-144 (4). @purity non-pure */
  _destination(direction: PageDirection): number | null {
    this._syncCodeForJump();
    const { previous, next } = this._paging.headings.read();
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
      this._syncCodeForJump();
      const { current, count } = this._paging.headings.read();
      if (count > 0 && !this.button.disabled) this._jump(current, false);
    });
  }

  /** Spec: INV-144. @purity non-pure */
  _jump(at: number, reveal: boolean): boolean {
    this._paging.stopScroll();
    if (!this._paging.headings.jumpTo(at)) return false;
    this._paging.revealAt = reveal ? this.scrollMemento.readScrollTop() : null;
    this._syncSoon();
    return true;
  }

  /** Spec: INV-77. @purity non-pure */
  _forgetList() {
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
    if (!this.isShown() || this._buildFrame) return;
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
    const state = this._paging.headings.read();
    const label = state.count === 0 ? this._code ? this._emptyCodeText : this._emptyText : state.heading?.label ?? null;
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
    if (this._code) {
      this._buildCode();
      return;
    }
    this._codeItems = null;
    const all = document.createDocumentFragment();
    for (let block = this.preview.firstElementChild; block; block = block.nextElementSibling) {
      if (!isIndexBlock(block)) continue;
      const entries = this._headingEntriesOf(block);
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
    const entries = this._paging.headings.codeEntries();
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
      const made = entries.slice(head, tail).map((entry) => this._createOutlineEntry(entry));
      this.panel.insertBefore(this._fragment(made), buttons[oldTail] ?? null);
      kept = [...buttons.slice(0, head), ...made, ...buttons.slice(oldTail)];
    } else {
      kept = entries.map((entry) => this._createOutlineEntry(entry));
      const scrollTop = this.panel.scrollTop;
      this._replaceList(this._fragment(kept));
      this.panel.scrollTop = scrollTop;
    }
    entries.forEach((entry, i) => this._lineOf.set(kept[i], entry.line));
    this._codeButtons = kept;
    this._codeItems = entries;
    this._showEmptyIfNone();
  }

  /** @purity non-pure */
  _createOutlineEntry({ level, label }: { level: number; label: string }): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `index-entry index-h${level}`;
    button.textContent = label;
    return button;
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
      (block) => this._paging.headings.headingsOfBlock(block),
    );
    if (blocks === null) {
      this._build();
      return;
    }
    for (const block of blocks) {
      const entries = this._headingEntriesOf(block);
      if (entries.length === 0) continue;
      this._entries.set(block, entries);
      this.panel.insertBefore(this._fragment(entries), this._firstEntryAfter(block));
    }
    this._showEmptyIfNone();
  }

  /** @purity non-pure */
  _headingEntriesOf(block: HTMLElement): HTMLButtonElement[] {
    const entries: HTMLButtonElement[] = [];
    for (const { element, label } of this._paging.headings.headingsOfBlock(block)) {
      const entry = document.createElement("button");
      entry.type = "button";
      entry.className = `index-entry index-${element.tagName.toLowerCase()}`;
      entry.textContent = label;
      this._headingOf.set(entry, element);
      entries.push(entry);
    }
    return entries;
  }

  /** @purity non-pure */
  _fragment(nodes: HTMLElement[]): DocumentFragment {
    const fragment = document.createDocumentFragment();
    for (const node of nodes) fragment.append(node);
    return fragment;
  }

  /**
   * Summary: The method shall show the empty text only when the list has no entry.
   * @purity non-pure
   */
  _showEmptyIfNone() {
    if ((this._code ? this._codeButtons.length : this._entries.size) > 0) {
      this._empty.remove();
    } else if (this._empty.parentNode !== this.panel) {
      this.panel.append(this._empty);
    }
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
    let target: Element | number | null | undefined;
    if (this._code) {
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
    const at = this._paging.headings.indexOf(target);
    if (at !== null) this._jump(at, false);
  }
}
