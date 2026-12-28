import { attributeBeforeCleaning, placeIn } from "../utils.ts";
import { removeFetchingAttributes } from "../attributeRemoval.ts";
import { applyMediaHeights, readMediaHeights } from "../domMediaHeights.ts";
import { CONFIG } from "../config.ts";
import { confineElement } from "../documentConfine.ts";
import { APP_ID_PREFIX } from "../libraryNames.ts";
import { markHiddenChars, unmarkHiddenChars, firstTextNode } from "../hiddenCharMarks.ts";
import { errorNameForLog, escapeHtml } from "../textTransforms.ts";
import type AskToLoadImages from "./AskToLoadImages.ts";
import type DomImagePlaceholder from "./DomImagePlaceholder.ts";
import type MarkdownBlockModel from "./MarkdownBlockModel.ts";
import type { BlockLinks, MarkdownBlock } from "./MarkdownBlockModel.ts";
import type { DocumentToken, DocumentTokens } from "../documentTokens.ts";
import type { KatexLike, LazyMath } from "../lazyMath.ts";
import type { Library } from "../libraryNames.ts";
import type { CodeColorizerPort, DocumentSanitizerPort, MarkdownParserPort } from "../libraryPorts.ts";
import type { MarkdownDrawingPort } from "../renderingPorts.ts";
import { hiddenKind } from "./MarkdownBlockModel.ts";
import { indexRange } from "../ranges.ts";
import { readPreviewTable } from "../domTablePreview.ts";
import { isCurrentTablePreview } from "../tablePreviewKey.ts";

/**
 * Spec: INV-107.
 * Summary: The port shall let the renderer delegate drawing and paginating the marks.
 */
type PageBreakMarksPort = {
  show(wrapper: HTMLElement, block: MarkdownBlock): boolean;
  isMatchOf(wrapper: Element, block: MarkdownBlock): boolean;
  refresh(preview: HTMLElement, wrappers: Pick<WeakMap<Element, number>, "has">, isForPaper?: boolean): void;
};

const HIGHLIGHT_SELECTOR =
  "pre code:not(.language-mermaid):not(.language-plantuml):not(.language-puml)";

// Spec: INV-101 (4), 5.21.4.
// Why: The source of a diagram (Mermaid, PlantUML) and what is drawn from it, and math (KaTeX, or its source waiting for KaTeX), carry no hidden character marks; their characters count in the toast only. The placeholder of an image from another site carries none either, because its text is made from the image's alt, an attribute.
const NO_HIDDEN_MARKS =
  "code.language-mermaid, code.language-plantuml, code.language-puml, .mermaid, .plantuml-loading, " +
  ".plantuml-pending, .plantuml-wrapper, .plantuml-error, .katex, .math-pending, svg, .external-image-placeholder";

// Summary: The value shall be the most lines of one <pre> of a source that marked cannot read.
const SOURCE_PART_LINES = 10_000;

// Why: A model's links object gets a number that is never reused, so the HTML cache keys stay unique.
const LINKS_IDS: WeakMap<object, number> = new WeakMap();
let nextLinksId = 1;

/**
 * Spec: INV-42, 5.14.3.
 * Why: The number is part of the HTML cache key, so a changed definition re-renders the blocks.
 * Why: links is always MarkdownBlockModel.links: it never changes (freezeLinks) and stays the same object while the definitions do (keptOrFreshLinks), so the number stands for them; a whole definition in every block key would cost memory of blocks x definition length.
 * @purity non-pure
 * @param links - MarkdownBlockModel.links; none means no definitions
 */
function linksIdOf(links?: BlockLinks): string {
  if (!links) return "#0";
  let id = LINKS_IDS.get(links);
  if (id === undefined) {
    id = nextLinksId++;
    LINKS_IDS.set(links, id);
  }
  return `#${id}`;
}

export default class MarkdownRenderer implements MarkdownDrawingPort {
  declare preview: HTMLElement;
  declare parser: MarkdownParserPort;
  declare colorizer: CodeColorizerPort | null;
  declare math: LazyMath | null;
  declare _missing: Set<string>;
  declare _mathPendingHtml: Set<string>;
  declare _mathPendingWritten: Set<number>;
  declare _mathPendingCounts: { atWrite: number; seen: number };
  declare _pageBreakMarks: PageBreakMarksPort;
  declare sanitizer: DocumentSanitizerPort;
  declare placeholders: DomImagePlaceholder;
  declare images: Pick<AskToLoadImages, "noteDocumentShown">;
  declare _htmlCache: Map<string, string>;
  declare _wrapperById: Map<number, HTMLElement>;
  declare _htmlById: Map<number, string>;
  declare _idByWrapper: WeakMap<Element, number>;
  declare _staleIds: Set<number>;
  declare _tabById: Map<number, HTMLElement>;
  declare _writtenKeys: Map<number, string>;
  declare _tabs: WeakSet<Element>;
  declare _emptyBlock: HTMLElement | null;
  declare _gap: { element: HTMLElement; afterBlockId: number | null } | null;
  declare _blockElements: ReadonlyArray<HTMLElement> | null;
  declare _hasBomAtBodyStart: boolean;

  /**
   * @param colorizer - null until highlight.js has run (useLibrary, INV-81)
   * @param sanitizer - for this renderer only, as it gets the renderer's check of each element (marked has no built-in sanitizer)
   * @param guards - the image placeholders and consent, app part ids (INV-140 (4)), and the part that draws page break marks (INV-107)
   * @param math - the lazyMath of marked's math extension, when KaTeX runs on demand
   * @purity non-pure
   */
  constructor(
    preview: HTMLElement,
    parser: MarkdownParserPort,
    colorizer: CodeColorizerPort | null,
    sanitizer: DocumentSanitizerPort,
    { placeholders, images, appPartIds, pageBreakMarks }: { placeholders: DomImagePlaceholder; images: Pick<AskToLoadImages, "noteDocumentShown">; appPartIds: ReadonlySet<string>; pageBreakMarks: PageBreakMarksPort },
    math: LazyMath | null = null,
  ) {
    this.preview = preview;
    this.parser = parser;
    this.colorizer = colorizer;
    this.math = math;
    this._missing = new Set(); // Spec: INV-81.
    // Spec: INV-81 (3).
    // Why: Math pending HTML is chosen by these sets, not by the text, because a document may write the same class.
    this._mathPendingHtml = new Set();
    this._mathPendingWritten = new Set(); // Summary: The field shall hold the ids of the blocks written in place with a formula shown pending.
    this._mathPendingCounts = { atWrite: 0, seen: 0 }; // Summary: The counts shall hold math.pendingCount() at the last markWrittenInPlace and forgetMissingLibraries, respectively.
    this._pageBreakMarks = pageBreakMarks;
    this.sanitizer = sanitizer;
    this.placeholders = placeholders;
    this.images = images;
    /** @purity non-pure */
    this.sanitizer.checkElements((node: Element) => {
      // Spec: INV-81 (5).
      // Why: The app keeps these ids for itself, so a document's own id like a library's data block id is dropped.
      if (attributeBeforeCleaning(node, "id")?.toLowerCase().startsWith(APP_ID_PREFIX)) node.removeAttribute("id");
      removeFetchingAttributes(node); // Spec: INV-19.
      confineElement(node, appPartIds);
    });
    // Spec: INV-01 (1).
    // Why: A form of the document stays as it looks, but its button sends nothing; the policy of the page (form-action) refuses a sending too. A form with method="dialog" only closes the <dialog> around it.
    /** @purity non-pure */
    preview.addEventListener("submit", (e) => {
      if (!(e.target as Element).matches('[method="dialog" i]')) e.preventDefault();
    });
    // Why: Wrappers are known by reference only (Q1), because a user-written class="md-block" or data-block-id must never be trusted.
    this._htmlCache = new Map(); // Summary: The field shall hold the sanitized HTML for each key of raw and links signature.
    this._wrapperById = new Map();
    this._htmlById = new Map();
    this._idByWrapper = new WeakMap();
    this._staleIds = new Set(); // Summary: The field shall hold the ids of the kept wrappers that show older HTML (Q-d1).
    this._tabById = new Map(); // Spec: INV-29 (b).
    this._writtenKeys = new Map(); // Spec: INV-47.
    this._tabs = new WeakSet();
    this._emptyBlock = null;
    this._gap = null; // Spec: INV-73.
    this._blockElements = null; // Summary: The field shall hold the wrappers in order, made again after the order changes.
    this._hasBomAtBodyStart = false; // Summary: The field shall tell whether the shown body starts with U+FEFF, which is not a hidden character there (5.21.1).
  }

  // Section: semi-pure-immutable: HTML generation (no DOM writes)

  /**
   * Spec: INV-41.
   * Why: Block tokens only: each block's HTML comes from a full lexing of that block (blockHtml), so the inline pass here was wasted work (about two thirds of the lexing of a commit on a 1 MB document).
   * @purity semi-pure-immutable
   * @returns tokens, with tokens.links
   */
  lex(src: string): DocumentTokens {
    return this.parser.lexBlocks(src);
  }

  /**
   * Spec: INV-67 (7).
   * @purity semi-pure-immutable
   * @param links - MarkdownBlockModel.links
   */
  lexInline(src: string, links?: BlockLinks): DocumentToken[] {
    return this.parser.lexInline(src, links);
  }

  /**
   * Spec: INV-71 (6).
   * @purity semi-pure-immutable
   */
  lexFull(src: string): DocumentTokens {
    return this.parser.lexFull(src);
  }

  /**
   * Spec: INV-71 (6).
   * @purity semi-pure-immutable
   */
  walkTokens(tokens: DocumentToken[], fn: (token: DocumentToken) => void) {
    this.parser.walkTokens(tokens, fn);
  }

  /**
   * Summary: The method shall turn a parse error into an escaped error message with the escaped source below it (the caller logs the error).
   * Summary: The method shall only make HTML and write nothing to the page (F-A1), while the check of the elements changes only the nodes of the fragment being sanitized.
   * @purity semi-pure-immutable
   */
  documentHtml(markdownText: string): { html: string; error: Error | null } {
    try {
      return { html: this.sanitizer.sanitize(this.parser.documentHtml(markdownText)), error: null };
    } catch (error) {
      return { html: this._errorHtml(error as Error, markdownText), error: error as Error };
    }
  }

  /**
   * Summary: The method shall resolve reference links against the whole document's definitions (links), as a whole-document parse does.
   * @purity semi-pure-immutable
   * @param links - MarkdownBlockModel.links
   */
  blockHtml(raw: string, links?: BlockLinks): { html: string; error: Error | null } {
    try {
      return { html: this.sanitizer.sanitize(this.parser.blockHtml(raw, links)), error: null };
    } catch (error) {
      return { html: this._errorHtml(error as Error, raw), error: error as Error };
    }
  }

  /**
   * Spec: INV-62, INV-47.
   * Summary: The method shall return the sanitized HTML of one table cell's text, in which an escaped pipe is a pipe, as marked's tables read a cell.
   * Why: The inline tokens use the same marked setup (KaTeX included), the document's reference definitions and the same private DOMPurify with its hook, so a cell renders as in the document; the caller writes the HTML and then runs applyImageConsentIn on it.
   * @purity semi-pure-immutable
   * @param links - MarkdownBlockModel.links
   * @param blockId - the table's block, for the console line of a failure
   */
  inlineHtml(cellRaw: string, links?: BlockLinks, blockId?: number): string {
    try {
      return this.sanitizer.sanitize(this._cellHtml(cellRaw, links));
    } catch (error) {
      console.error(`Markdown parse of a table cell in block ${blockId} failed:`, errorNameForLog(error));
      return escapeHtml(cellRaw);
    }
  }

  /**
   * Spec: INV-62 (8).
   * Summary: The method shall return the HTML of one table cell's text before it is cleaned, or null when the text cannot be read.
   * Why: It shows what the cleaning takes out of the source; the caller reads it in an inert template and puts it nowhere else.
   * @purity semi-pure-immutable
   */
  uncleanedInlineHtml(cellRaw: string, links?: BlockLinks): string | null {
    try {
      return this._cellHtml(cellRaw, links);
    } catch {
      return null; // Why: inlineHtml has read the same text before and told of the failure.
    }
  }

  /** @purity semi-pure-immutable */
  _cellHtml(cellRaw: string, links?: BlockLinks): string {
    return this.parser.inlineHtml(cellRaw.replace(/\\\|/g, "|"), links);
  }

  /**
   * Spec: FS-01, 5.13.2.
   * Why: The parser of the browser drops a line end right behind <pre>, so one more stands there.
   * Why: Firefox gives an element taller than about 17.9 million px (860,000 lines) no height and shows nothing of it, so a long source goes in as parts.
   * @purity semi-pure-immutable
   */
  _errorHtml(error: Error, source: string): string {
    const message = escapeHtml(CONFIG.messages.markdown.parseError(String(error?.message)));
    const lines = source.split("\n");
    const parts = indexRange(0, Math.ceil(lines.length / SOURCE_PART_LINES)).map((part) => lines.slice(part * SOURCE_PART_LINES, (part + 1) * SOURCE_PART_LINES).join("\n"));
    return `<pre style="color:red;">${message}</pre>${parts.map((part) => `<pre>\n${escapeHtml(part)}</pre>`).join("")}`;
  }

  // Section: semi-pure-mutable: DOM writes

  /**
   * Spec: INV-121 (2).
   * Summary: The method shall return what is on screen now, for putBackBlocks when the next draw fails.
   * Why: The nodes are walked one by one, because a read of childNodes makes jsdom slow down each removal after it (AT-PERF-12: every block of 1 MB took 4.4 s instead of 0.15 s).
   * @purity semi-pure-mutable
   * @returns the children of the preview, in their order
   */
  keepShownBlocks(): ChildNode[] {
    const nodes: ChildNode[] = [];
    for (let node = this.preview.firstChild; node; node = node.nextSibling) nodes.push(node);
    return nodes;
  }

  // Section: semi-pure-mutable: Block identity (Q1): by reference, never by attributes

  /**
   * Summary: The method shall return the given wrappers that are still in the page, in their order.
   * @purity semi-pure-mutable
   */
  stillShown(blocks: HTMLElement[]): HTMLElement[] {
    return blocks.filter((el) => el.isConnected);
  }

  /**
   * Summary: The method shall return the id of the block that holds a node, or the start of a range, or null outside the blocks.
   * @purity semi-pure-mutable
   */
  findBlockIdAt(place: Node | Range | null): number | null {
    let el = place instanceof Range ? place.startContainer : place;
    while (el && el.parentNode !== this.preview) el = el.parentNode;
    if (!el) return null;
    const id = this._idByWrapper.get(el as Element);
    return id === undefined ? null : id;
  }

  /**
   * @purity semi-pure-mutable
   * @returns the wrapper on screen for that block
   */
  getBlockElement(blockId: number | null): HTMLElement | null {
    return this._wrapperById.get(blockId as number) ?? null;
  }

  /**
   * Spec: INV-73, INV-51.
   * Summary: The method shall return the wrappers of the blocks on screen, in their order, without the empty block and an open gap editor.
   * Why: The list is kept until the order changes (a render; or the preview was written by another view), because the mouse asks for it on every frame.
   * @purity semi-pure-mutable
   */
  getBlockElements(): ReadonlyArray<HTMLElement> {
    const kept = this._blockElements;
    const isStillOnScreen = kept && (kept.length === 0 || kept[0].parentNode === this.preview);
    if (isStillOnScreen) return kept;
    this._blockElements = Object.freeze(Array.prototype.filter.call(this.preview.children, (el) => this._idByWrapper.has(el)));
    return this._blockElements;
  }

  /**
   * Spec: INV-49.
   * Why: Only the element this renderer created counts, because a user-written .md-block-empty is not the empty block.
   * @purity semi-pure-mutable
   */
  getEmptyBlockElement(): HTMLElement | null {
    return this._emptyBlock;
  }

  /**
   * Spec: INV-29, INV-62.
   * @purity semi-pure-mutable
   */
  getTableElement(blockId: number): HTMLTableElement | null {
    if (!this._tabById.has(blockId)) return null;
    const wrapper = this._wrapperById.get(blockId);
    for (const child of wrapper?.children ?? []) if (child.tagName === "TABLE") return child as HTMLTableElement;
    return null;
  }

  /**
   * Spec: INV-29 (b).
   * Why: The tab is found by reference, because a user-written class="grsmd-table-tab" must not count as one.
   * @purity semi-pure-mutable
   */
  isTableTab(node: Node | null): boolean {
    const el = node?.nodeType === Node.TEXT_NODE ? node.parentNode : node;
    return Boolean(el) && this._tabs.has(el as Element);
  }

  /** @purity semi-pure-mutable */
  isStale(blockId: number): boolean {
    return this._staleIds.has(blockId);
  }

  // Section: semi-pure-mutable: Libraries that run on demand (INV-81)

  /**
   * Spec: 11-g.
   * Summary: The method shall tell whether HTML that shows a formula waiting for KaTeX is kept (the preview, the cache or a block written in place), as isShownWithout asks.
   * @purity semi-pure-mutable
   */
  hasPendingMath(): boolean {
    return this._mathPendingHtml.size > 0 || this._mathPendingWritten.size > 0;
  }

  /**
   * Spec: 11-g.
   * @purity semi-pure-mutable
   */
  hasPendingHighlight(): boolean {
    if (this.colorizer) return false;
    return ([...this.preview.querySelectorAll(HIGHLIGHT_SELECTOR)] as HTMLElement[]).some((block) => !block.classList.contains("hljs"));
  }

  /**
   * Spec: INV-81.
   * Summary: The method shall return the names of the libraries that the drawings since the last forgetMissingLibraries lacked.
   * @purity semi-pure-mutable
   */
  missingLibraries(): string[] {
    const isKatexMissing = (this.math?.pendingCount() ?? 0) > this._mathPendingCounts.seen;
    return isKatexMissing ? [...this._missing, "katex"] : [...this._missing];
  }

  // Section: non-pure

  // Section: non-pure: DOM writes

  /** @purity non-pure */
  async render(markdownText: string) {
    this._forgetBlocks();
    const { html, error } = this.documentHtml(markdownText);
    if (error) console.error("Markdown parse of the whole document failed:", errorNameForLog(error));
    this._hasBomAtBodyStart = markdownText.charCodeAt(0) === 0xfeff;
    this.preview.innerHTML = html;
    this.images.noteDocumentShown();
    this._afterInsert(this.preview);
  }

  /**
   * Spec: 5.14.4, INV-120 (6).
   * Summary: The method shall start with an empty HTML cache and render every block of the model.
   * @purity non-pure
   */
  renderBlocks(model: MarkdownBlockModel, isMediaHeightKept = false) {
    const heights = isMediaHeightKept ? readMediaHeights(this.preview) : undefined;
    this._forgetBlocks();
    this._hasBomAtBodyStart = model.startsWithBom();
    const signature = linksIdOf(model.links);
    const elements = model
      .getBlocks()
      .map((block) => this._createWrapper(block, this._cachedHtml(block, model.links, signature)));
    if (elements.length === 0) {
      this._emptyBlock = this._createEmptyBlock();
      elements.push(this._emptyBlock);
    }
    this.preview.replaceChildren(...elements);
    this.images.noteDocumentShown(); // Spec: INV-43 (5).
    this._afterInsert(this.preview, heights);
    this._pageBreakMarks.refresh(this.preview, this._idByWrapper);
  }

  /**
   * Spec: 5.14.3 (step 6), 11-y.
   * Why: The kept block (an open editor, Q-d1) keeps its wrapper even when its HTML changed, and stays stale until a later call without keepBlockId.
   * @purity non-pure
   * @param renderedModel - the last drawn model
   * @param currentModel - the model to show
   * @param isMediaHeightKept - a library redraw carries held heights and measures loaded media
   */
  replaceBlocks(
    renderedModel: MarkdownBlockModel,
    currentModel: MarkdownBlockModel,
    keepBlockId: number | null = null,
    isMediaHeightKept = false,
    isForPaging = false,
  ): HTMLElement[] {
    this._hasBomAtBodyStart = currentModel.startsWithBom();
    const signature = linksIdOf(currentModel.links);
    const replaced: HTMLElement[] = [];
    const writtenInPlace: HTMLElement[] = [];
    const oldRawById = isForPaging && this._writtenKeys.size > 0
      ? new Map(renderedModel.getBlocks().map((block) => [block.id, block.raw] as const))
      : null;
    const order: HTMLElement[] = [];
    const keep = new Set<number>();
    const heights = isMediaHeightKept ? new Map<HTMLElement, ReturnType<typeof readMediaHeights>>() : null;
    for (const block of currentModel.getBlocks()) {
      const shown = this._wrapperById.get(block.id);
      const previous = heights && shown ? readMediaHeights(shown) : undefined;
      const el = this._wrapperFor(block, shown, currentModel.links, signature, block.id === keepBlockId);
      if (el !== shown) {
        replaced.push(el);
        if (previous) heights?.set(el, previous);
      } else {
        const hasChangedInterior = oldRawById !== null && this._writtenKeys.has(block.id) && oldRawById.get(block.id) !== block.raw;
        if (hasChangedInterior) writtenInPlace.push(el);
      }
      keep.add(block.id);
      order.push(el);
    }
    this._removeGoneWrappers(keep);
    this._pruneCache(currentModel, signature);
    this._putGapInto(order);
    this._putEmptyBlockInto(order);
    this._placeInOrder(order);
    this._blockElements = null;
    for (const el of replaced) this._afterInsert(el, heights?.get(el));
    this._pageBreakMarks.refresh(this.preview, this._idByWrapper);
    return writtenInPlace.length ? replaced.concat(writtenInPlace) : replaced;
  }

  /**
   * Spec: INV-107
   * Summary: The method shall count open markers as content on paper and return the step that restores normal pagination.
   * @purity non-pure
   */
  preparePageBreaksForPaper(): () => void {
    this._pageBreakMarks.refresh(this.preview, this._idByWrapper, true);
    return () => this._pageBreakMarks.refresh(this.preview, this._idByWrapper);
  }

  /**
   * Spec: INV-121 (1).
   * Summary: The method shall draw every block of the model again after a draw that failed, as replaceBlocks does for changed blocks, and return the new wrappers.
   * Why: A draw that failed part way can leave on screen something else than what is recorded for a block, so nothing recorded is trusted.
   * @purity non-pure
   */
  redrawBlocks(model: MarkdownBlockModel, keepBlockId: number | null = null): HTMLElement[] {
    this._htmlCache.clear();
    this._htmlById.clear();
    this._writtenKeys.clear();
    return this.replaceBlocks(model, model, keepBlockId);
  }

  /**
   * Spec: INV-121 (2).
   * Summary: The method shall show what was on screen before a draw that failed, and record its blocks again, so that a press finds them.
   * Why: The failed draw dropped the records with the elements, and a block without a record opens no editor.
   * Why: The numbers are read from the wrappers, which only this class makes as children of the preview, so no text of the document stands in for them.
   * @param nodes - from keepShownBlocks() before the draw
   * @purity non-pure
   */
  putBackBlocks(nodes: ChildNode[]) {
    this.preview.replaceChildren(...nodes);
    this._wrapperById.clear();
    this._tabById.clear();
    this._blockElements = null;
    this._emptyBlock = null;
    for (const el of this.preview.children as HTMLCollectionOf<HTMLElement>) {
      if (el.dataset.blockId === undefined) {
        if (el.classList.contains("md-block-empty")) this._emptyBlock = el;
        continue;
      }
      const id = Number(el.dataset.blockId);
      this._wrapperById.set(id, el);
      this._idByWrapper.set(el, id);
      const tab = [...el.children].find((child) => this._tabs.has(child));
      if (tab) this._tabById.set(id, tab as HTMLElement);
    }
    this._pageBreakMarks.refresh(this.preview, this._idByWrapper);
  }

  /**
   * Spec: 5.14.3 (step 6), INV-51.
   * Summary: The method shall return the wrapper that shows a block now: the one on screen when it is right or kept, and otherwise a new one, with the old one removed.
   * Why: This runs for every block of the document on each commit, so it makes no object of its own.
   * @purity non-pure
   * @param shown - the wrapper on screen
   * @param isKept - the block has an open editor (Q-d1)
   */
  _wrapperFor(block: MarkdownBlock, shown: HTMLElement | undefined, links: BlockLinks, signature: string, isKept: boolean): HTMLElement {
    if (shown && this._isWrittenInPlace(block, signature)) return shown;
    const html = this._cachedHtml(block, links, signature);
    const canReuse = shown && this.isShownHtml(block.id, html) && this._pageBreakMarks.isMatchOf(shown, block);
    if (canReuse) {
      this._staleIds.delete(block.id);
      return shown;
    }
    if (shown && isKept) {
      this._staleIds.add(block.id);
      return shown;
    }
    if (shown) {
      shown.remove();
      this._dropWrapper(block.id);
    }
    return this._createWrapper(block, html);
  }

  /**
   * Spec: INV-51.
   * Summary: The method shall tell whether the block was written in place (markWrittenInPlace) for this very text, and forget the record of an older text.
   * Why: Such a block is current, so its HTML is not made (a big table's), and one with an older text must be found changed by the comparison of the HTML.
   * @purity non-pure
   */
  _isWrittenInPlace(block: MarkdownBlock, signature: string): boolean {
    const written = this._writtenKeys.get(block.id);
    if (written === undefined) return false;
    if (written === `${block.raw}\u0000${signature}`) {
      this._staleIds.delete(block.id);
      return true;
    }
    this._writtenKeys.delete(block.id);
    this._htmlById.delete(block.id);
    return false;
  }

  /** @purity non-pure */
  _removeGoneWrappers(keep: ReadonlySet<number>) {
    for (const id of [...this._wrapperById.keys()]) {
      if (keep.has(id)) continue;
      this._wrapperById.get(id)?.remove();
      this._dropWrapper(id);
    }
  }

  /**
   * Spec: INV-73.
   * Why: The open gap editor stays where it was opened, so it goes back into the new order after its block.
   * @purity non-pure
   */
  _putGapInto(order: HTMLElement[]) {
    if (!this._gap) return;
    const { element, afterBlockId } = this._gap;
    const after = afterBlockId === null ? -1 : order.indexOf(this._wrapperById.get(afterBlockId) as HTMLElement);
    const isBlockGone = after < 0 && afterBlockId !== null;
    order.splice(isBlockGone ? order.length : after + 1, 0, element);
  }

  /**
   * Spec: INV-49.
   * Summary: The method shall give an order without elements the empty block, and take the empty block away from any other.
   * @purity non-pure
   */
  _putEmptyBlockInto(order: HTMLElement[]) {
    if (order.length === 0) {
      this._emptyBlock ??= this._createEmptyBlock();
      order.push(this._emptyBlock);
    } else if (this._emptyBlock) {
      this._emptyBlock.remove();
      this._emptyBlock = null;
    }
  }

  // Section: non-pure: Block identity (Q1): by reference, never by attributes

  /**
   * Spec: INV-73.
   * Summary: The method shall put the wrapper of a gap editor in the gap after a block (null: before the first block) and keep it there through partial renders until removeGapEditor().
   * Why: When the wrapper of afterBlockId is not drawn yet (a commit just before), the gap wrapper goes before the wrapper of nextBlockId, so the gap still has a place.
   * @purity non-pure
   */
  placeGapEditor(element: HTMLElement, afterBlockId: number | null, nextBlockId: number | null) {
    this._gap = { element, afterBlockId };
    const after = afterBlockId === null ? null : this._wrapperById.get(afterBlockId);
    const next = nextBlockId === null ? null : this._wrapperById.get(nextBlockId);
    if (after) after.after(element);
    else if (next) next.before(element);
    else if (afterBlockId === null) this.preview.prepend(element);
    else this.preview.append(element);
  }

  /**
   * @purity non-pure
   */
  removeGapEditor() {
    this._gap?.element.remove();
    this._gap = null;
  }

  /**
   * Spec: INV-47, INV-43.
   * @purity non-pure
   */
  applyImageConsentIn(root: HTMLElement) {
    this.placeholders.applyImageConsentIn(root);
  }

  /**
   * Spec: INV-101 (4).
   * Summary: The caller shall never pass an open cell as root, because it shows the INV-70 marks only.
   * @purity non-pure
   */
  markHiddenChars(root: HTMLElement) {
    const textStart = this._hasBomAtBodyStart ? firstTextNode(this.preview) : null;
    markHiddenChars(root, { skip: NO_HIDDEN_MARKS, textStart });
  }

  /**
   * Spec: INV-63.
   * Why: A cell about to open for editing has its text and HTML read without the marks.
   * @purity non-pure
   */
  unmarkHiddenChars(root: HTMLElement) {
    unmarkHiddenChars(root);
  }

  /**
   * Spec: INV-47, INV-51.
   * Why: Partial renders take the wrapper as showing the block for as long as its text and the link definitions stay the same, so it is not drawn again when it is released; only the text is recorded, because the block's HTML is not made for it (a big table's), and when the text changes later the block is drawn as changed.
   * @purity non-pure
   * @param links - MarkdownBlockModel.links
   */
  markWrittenInPlace(block: { id: number; raw: string }, links: BlockLinks) {
    // Why: A formula drawn pending since the last mark is in what was written.
    const count = this.math?.pendingCount() ?? 0;
    if (count > this._mathPendingCounts.atWrite) this._mathPendingWritten.add(block.id);
    this._mathPendingCounts.atWrite = count;
    if (!this._wrapperById.has(block.id)) return;
    this._writtenKeys.set(block.id, `${block.raw}\u0000${linksIdOf(links)}`);
    this._staleIds.delete(block.id);
  }

  /**
   * Spec: INV-65.
   * @purity non-pure
   * @param links - MarkdownBlockModel.links
   */
  cachedBlockHtml(block: { id: number; raw: string }, links: BlockLinks): string {
    return this._cachedHtml(block, links, linksIdOf(links));
  }

  /** Spec: INV-144. @purity semi-pure-mutable */
  isShownHtml(blockId: number, html: string): boolean {
    return this._htmlById.get(blockId) === html;
  }

  /**
   * Spec: INV-47 (27), INV-48 (11).
   * Why: Undo can change the model before its queued redraw while keeping the table's id.
   * @purity non-pure
   */
  refreshTableForEditing(block: MarkdownBlock, links: BlockLinks): HTMLTableElement | null {
    const table = this.getTableElement(block.id);
    if (!table) return null;
    const signature = linksIdOf(links);
    const key = `${block.raw}\u0000${signature}`;
    const isCurrent = isCurrentTablePreview(key, this._writtenKeys.get(block.id), this._htmlById.get(block.id), this._htmlCache.get(key));
    if (isCurrent) return table;

    const html = this._cachedHtml(block, links, signature);
    const fresh = readPreviewTable(html);
    if (!fresh) return null;
    table.replaceWith(fresh);
    this.applyImageConsentIn(fresh);
    this.markHiddenChars(fresh);
    this._htmlById.set(block.id, html);
    this._writtenKeys.delete(block.id);
    this._staleIds.delete(block.id);
    return fresh;
  }

  // Section: non-pure: Libraries that run on demand (INV-81)

  /**
   * Summary: The method shall color the code from now on for "hljs" and draw the math for "katex" (the HTML that shows a formula pending is made again).
   * @purity non-pure
   */
  useLibrary(name: string, library: Library | null) {
    if (name === "hljs") this.colorizer = library as CodeColorizerPort;
    if (name !== "katex" || !this.math) return;
    this.math.useKatex(library as KatexLike);
    // Spec: 5.17.3.
    for (const [key, html] of [...this._htmlCache]) {
      if (this._mathPendingHtml.has(html)) this._htmlCache.delete(key);
    }
    for (const [id, html] of [...this._htmlById]) {
      if (this._mathPendingHtml.has(html)) this._htmlById.delete(id);
    }
    for (const id of this._mathPendingWritten) {
      if (!this._writtenKeys.delete(id)) continue;
      this._htmlById.delete(id);
    }
    this._mathPendingHtml.clear();
    this._mathPendingWritten.clear();
  }

  /**
   * Spec: INV-81.
   * @purity non-pure
   */
  forgetMissingLibraries() {
    this._mathPendingCounts.seen = this.math?.pendingCount() ?? 0;
    this._missing.clear();
  }

  /**
   * @purity non-pure
   */
  highlightPending() {
    if (!this.colorizer) return;
    this._highlightAll([...this.preview.querySelectorAll<HTMLElement>(HIGHLIGHT_SELECTOR)].filter((block) => !block.classList.contains("hljs")));
  }

  // Section: non-pure: internals

  /** @purity non-pure */
  _cachedHtml(block: { id: number; raw: string }, links: BlockLinks, signature: string): string {
    const key = `${block.raw}\u0000${signature}`;
    let html = this._htmlCache.get(key);
    if (html === undefined) {
      const before = this.math?.pendingCount() ?? 0;
      const result = this.blockHtml(block.raw, links);
      const { id } = block;
      if (result.error) console.error(`Markdown parse of block ${id} failed:`, errorNameForLog(result.error));
      html = result.html;
      this._htmlCache.set(key, html);
      if ((this.math?.pendingCount() ?? 0) > before) this._mathPendingHtml.add(html);
    }
    return html;
  }

  /**
   * Spec: 5.14.3.
   * @purity non-pure
   */
  _pruneCache(model: MarkdownBlockModel, signature: string) {
    const live = new Set(model.getBlocks().map((b) => `${b.raw}\u0000${signature}`));
    for (const key of [...this._htmlCache.keys()]) {
      if (!live.has(key)) this._htmlCache.delete(key);
    }
    if (this._mathPendingHtml.size === 0) return;
    const shown = new Set([...this._htmlCache.values(), ...this._htmlById.values()]);
    for (const html of this._mathPendingHtml) {
      if (!shown.has(html)) this._mathPendingHtml.delete(html);
    }
  }

  /**
   * Summary: The method shall build the wrapper and fill it with the page break mark or sanitized document HTML.
   * @purity non-pure
   */
  _createWrapper(block: MarkdownBlock, html: string): HTMLElement {
    const el = document.createElement("div");
    el.className = "md-block";
    el.dataset.blockId = String(block.id);
    if (!this._pageBreakMarks.show(el, block)) el.innerHTML = html;
    const kind = hiddenKind(block, html);
    if (kind) {
      el.classList.add("md-block-hidden");
      el.dataset.hiddenKind = kind;
      el.title =
        kind === "link"
          ? CONFIG.messages.edit.hiddenLinkDefinition
          : CONFIG.messages.edit.hiddenHtml;
    }
    if (block.type === "table") this._addTableTab(el, block.id);
    this._wrapperById.set(block.id, el);
    this._htmlById.set(block.id, html);
    this._idByWrapper.set(el, block.id);
    return el;
  }

  /**
   * Spec: INV-29 (b).
   * Why: The "Markdown" tab (7.1) is made in code and known by reference, and the class is for the look only; it is shown in edit mode only (style.css).
   * @purity non-pure
   */
  _addTableTab(wrapper: HTMLElement, blockId: number) {
    wrapper.classList.add("md-block-table"); // Why: The class md-block-table positions the tab in style.css, so the wrapper needs it.
    const tab = document.createElement("span");
    tab.className = "grsmd-table-tab";
    tab.textContent = CONFIG.messages.edit.tableTab;
    tab.title = CONFIG.messages.edit.tableSourceTab;
    wrapper.appendChild(tab);
    this._tabById.set(blockId, tab);
    this._tabs.add(tab);
  }

  /**
   * Spec: INV-49.
   * @purity non-pure
   */
  _createEmptyBlock() {
    const el = document.createElement("div");
    el.className = "md-block md-block-empty";
    return el;
  }

  /** @purity non-pure */
  _dropWrapper(id: number) {
    const el = this._wrapperById.get(id);
    if (el) this._idByWrapper.delete(el);
    this._wrapperById.delete(id);
    this._htmlById.delete(id);
    this._staleIds.delete(id);
    this._tabById.delete(id);
    this._writtenKeys.delete(id);
  }

  /**
   * @purity non-pure
   */
  _forgetBlocks() {
    this._htmlCache.clear();
    this._mathPendingHtml.clear();
    this._mathPendingWritten.clear();
    this._wrapperById.clear();
    this._htmlById.clear();
    this._idByWrapper = new WeakMap();
    this._staleIds.clear();
    this._tabById.clear();
    this._writtenKeys.clear();
    this._emptyBlock = null;
    this._gap = null;
    this._blockElements = null;
  }

  /**
   * Why: Kept wrappers are not re-inserted, so only the ones that are out of place move.
   * @purity non-pure
   */
  _placeInOrder(elements: HTMLElement[]) {
    let cursor = this.preview.firstChild;
    for (const el of elements) {
      if (el === cursor) {
        cursor = cursor.nextSibling;
      } else {
        this.preview.insertBefore(el, cursor);
      }
    }
    while (cursor) {
      const next = cursor.nextSibling;
      cursor.remove();
      cursor = next;
    }
  }

  /** @purity non-pure */
  _afterInsert(root: HTMLElement, heights?: ReturnType<typeof readMediaHeights>) {
    this.placeholders.applyImageConsentIn(root);
    if (heights) applyMediaHeights(root, heights);
    const blocks = root.querySelectorAll<HTMLElement>(HIGHLIGHT_SELECTOR);
    if (this.colorizer) this._highlightAll(blocks);
    else if (blocks.length > 0) this._missing.add("hljs"); // Spec: INV-81.
    this.markHiddenChars(root); // Why: The colors write the code again, so the INV-101 (4) marks run after them.
  }

  /**
   * Summary: The method shall color the code blocks until one fails, and log the place of that one among those of the page, counted from 1.
   * @purity non-pure
   */
  _highlightAll(blocks: Iterable<HTMLElement>) {
    let last: HTMLElement | null = null;
    try {
      for (const block of blocks) this._highlight((last = block));
    } catch (error) {
      const place = placeIn(this.preview, HIGHLIGHT_SELECTOR, last);
      console.error(`Coloring of code block ${place} failed:`, errorNameForLog(error));
    }
  }

  /**
   * Spec: 5.8.1.
   * Why: A block longer than CONFIG.rendering.highlightMaxChars stays plain text, because highlight.js has language patterns that are quadratic in a long block.
   * Why: A block without a language takes the one detected from its first highlightDetectChars characters (detection runs every language over the text), and the whole block is highlighted in it.
   * @purity non-pure
   * @param block - a code element
   */
  _highlight(block: HTMLElement) {
    const { highlightDetectChars, highlightMaxChars } = CONFIG.rendering;
    const text = block.textContent;
    if (text.length > highlightMaxChars) {
      block.classList.add("hljs"); // Why: The hljs class gives the code color of a highlighted block, so an over-long block gets that color with no tokens.
      return;
    }
    const colorizer = this.colorizer as CodeColorizerPort;
    if (!colorizer.hasLanguageName(block)) {
      block.classList.add(`language-${colorizer.detect(text.slice(0, highlightDetectChars)) ?? "plaintext"}`);
    }
    // Why: The code is written again from its text, so the marks of code drawn before highlight.js had run go first (no element in it), and come back afterwards.
    unmarkHiddenChars(block);
    colorizer.colorBlock(block);
    this.markHiddenChars(block);
  }
}
