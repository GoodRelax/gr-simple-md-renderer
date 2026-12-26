// Spec: INV-77, INV-77 (2), INV-91.
// Why: Only the entries of the top-level blocks that changed are built again while the panel is shown, for performance (INV-77 (2)).
// Summary: In the code view the Index shall take its entries from the code outline the caller gives (setCodeOutline), show level 1 and 2 like h1 and h2, and on a refresh make only the entries that changed.
// Why: A typing pause in a large file changes only a few entries, and their lines, so a refresh keeps the unchanged entries (N2).

import { placeSidePanels } from "../sidePanels.ts";
import { endOfRun, startOfRun } from "../ranges.ts";
import { nextFrame, cancelFrame } from "../utils.ts";
import { textWithTex } from "../documentAnchors.ts";
import type ScrollMemento from "./ScrollMemento.ts";

type OutlineEntry = { line: number; level: number; label: string };
type CodeOutline = {
  entries: () => OutlineEntry[];
  place: (line: number) => { element: Element; offset: number } | null;
  picked?: (line: number) => void;
};

/** Why: The tag is read only on the children of a block the renderer made, because a user-written .md-block is never a direct child of #preview. */
const HEADING_TAG = /^H[1-6]$/;
/** Summary: The constant shall hold the room between the top of the view and a heading the index scrolled to. */
const JUMP_MARGIN_PX = 8;

/**
 * Summary: The function shall return the heading's text with math as its TeX source and the spaces joined.
 * @purity semi-pure-mutable
 */
function headingText(heading: HTMLElement): string {
  return textWithTex(heading).replace(/\s+/g, " ").trim();
}

/** @purity semi-pure-mutable */
function isBlock(node: Node): node is HTMLElement {
  return node.nodeType === Node.ELEMENT_NODE && (node as HTMLElement).classList.contains("md-block");
}

/**
 * Summary: The function shall put the later sibling first.
 * @purity semi-pure-mutable
 */
function laterFirst(a: Node, b: Node): number {
  return a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? 1 : -1;
}

// Section: non-pure

export default class DocumentIndex {
  declare button: HTMLButtonElement;
  declare panel: HTMLElement;
  declare column: HTMLElement;
  declare preview: HTMLElement;
  declare scrollMemento: ScrollMemento;
  declare _readCodeLineElements: () => ArrayLike<Element>;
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
    this._readCodeLineElements = readCodeLineElements;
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
    this._buildFrame = 0; // Summary: The field shall hold the frame that applies the block changes in _records (a nextFrame id), or 0 when none is asked for.
    /** @purity non-pure */
    this._observer = new MutationObserver((records) => {
      this._records.push(...records);
      if (!this._buildFrame) this._buildFrame = nextFrame(() => this._applyChanges());
    });
    this._onResize = () => placeSidePanels(this.column, this.scrollMemento);

    this.button.addEventListener("click", () => this.toggle());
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
    if (!isAvailable) this.hide();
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
  setCodeOutline(outline: CodeOutline | null) {
    this._code = outline;
    this._codeItems = null;
    this._empty.textContent = outline ? this._emptyCodeText : this._emptyText;
    if (!this.isShown()) return;
    if (outline) this._observer.disconnect();
    else this._observer.observe(this.preview, { childList: true });
    this._build();
  }

  /**
   * Summary: The method shall do nothing for the Markdown headings, because they follow the blocks by themselves.
   * @purity non-pure
   */
  refresh() {
    if (this._code && this.isShown()) this._build();
  }

  /** @purity non-pure */
  toggle() {
    if (this.isShown()) this.hide();
    else this.show();
  }

  /** @purity non-pure */
  show() {
    if (this.button.disabled || this.isShown()) return;
    this._build();
    this.panel.hidden = false;
    this.button.setAttribute("aria-expanded", "true");
    this._onResize();
    if (!this._code) this._observer.observe(this.preview, { childList: true });
    window.addEventListener("resize", this._onResize);
  }

  /** @purity non-pure */
  hide() {
    if (!this.isShown()) return;
    this._observer.disconnect();
    window.removeEventListener("resize", this._onResize);
    cancelFrame(this._buildFrame);
    this._buildFrame = 0;
    this._records = [];
    this.panel.hidden = true;
    this.button.setAttribute("aria-expanded", "false");
    this.panel.replaceChildren();
    this._entries.clear();
    this._codeItems = null; // Why: Null here so that the next build makes them all.
  }

  /**
   * Spec: INV-77 (3), INV-126 (3).
   * Summary: The method shall bring the element to the top of the view, also while the panel is hidden.
   * Why: A link in the document and an entry of the Index go to a heading in the same way.
   * @purity non-pure
   */
  jumpTo(element: Element) {
    this.scrollMemento.scrollTargetTo(element, JUMP_MARGIN_PX);
  }

  /**
   * Summary: The method shall keep the panel's own scroll position.
   * @purity non-pure
   */
  _build() {
    this._entries.clear();
    if (this._code) {
      this._buildCode();
      return;
    }
    this._codeItems = null;
    const all = document.createDocumentFragment();
    for (let block = this.preview.firstElementChild; block; block = block.nextElementSibling) {
      if (!isBlock(block)) continue;
      const entries = this._headingEntriesOf(block);
      if (entries.length > 0) {
        this._entries.set(block, entries);
        for (const entry of entries) all.append(entry);
      }
    }
    const scrollTop = this.panel.scrollTop;
    this.panel.replaceChildren(all);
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
    const entries = (this._code as CodeOutline).entries();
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
      this.panel.replaceChildren(this._fragment(kept));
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
    this._buildFrame = 0;
    const records = this._records;
    this._records = [];
    const added: Set<HTMLElement> = new Set();
    for (const record of records) {
      for (const node of record.removedNodes) {
        for (const entry of this._entries.get(node) ?? []) entry.remove();
        this._entries.delete(node);
      }
      for (const node of record.addedNodes) if (isBlock(node)) added.add(node);
    }
    if (added.size > 0 && added.size >= this.preview.childElementCount) {
      this._build();
      return;
    }
    const blocks = [...added].filter((block) => block.parentNode === this.preview);
    blocks.sort(laterFirst);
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
    for (const heading of block.children as HTMLCollectionOf<HTMLElement>) {
      if (!HEADING_TAG.test(heading.tagName)) continue;
      const text = headingText(heading);
      if (!text) continue;
      const entry = document.createElement("button");
      entry.type = "button";
      entry.className = `index-entry index-${heading.tagName.toLowerCase()}`;
      entry.textContent = text;
      this._headingOf.set(entry, heading);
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
    if (!entry) return;
    if (this._code) {
      this._jumpToLine(entry);
      return;
    }
    let heading = this._headingOf.get(entry);
    if (!heading?.isConnected) {
      const n = [...this.panel.children].indexOf(entry);
      this._build();
      heading = this._headingOf.get(this.panel.children[n]);
    }
    if (heading) this.jumpTo(heading);
  }

  /**
   * Spec: INV-91.
   * Summary: The method shall bring the line to the top of the view, in the editor (the outline's place) or in the view (the n-th code line).
   * @purity non-pure
   */
  _jumpToLine(entry: HTMLButtonElement) {
    const line = this._lineOf.get(entry);
    if (line === undefined) return;
    const element = this._readCodeLineElements()[line] ?? null;
    const place = (this._code as CodeOutline).place(line) ?? (element ? { element, offset: 0 } : null);
    if (place) this.scrollMemento.scrollTargetTo(place.element, JUMP_MARGIN_PX - place.offset);
    (this._code as CodeOutline).picked?.(line);
  }
}
