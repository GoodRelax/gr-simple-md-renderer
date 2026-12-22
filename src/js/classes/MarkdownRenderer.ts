import { placeIn } from "../utils.ts";
import { CONFIG } from "../config.ts";
import ExternalImageGate from "./ExternalImageGate.ts";
import { APP_ID_PREFIX } from "../libraryNames.ts";
import { markHiddenChars, unmarkHiddenChars, firstTextNode } from "../hiddenCharMarks.ts";
import { errorNameForLog, escapeHtml, normalizeLineEndings } from "../textTransforms.ts";
import type { HLJSApi as HljsApi } from "highlight.js";
import type MarkdownBlockModel from "./MarkdownBlockModel.ts";
import type { BlockLinks, MarkdownBlock } from "./MarkdownBlockModel.ts";
import type { Marked, Token, TokensList } from "marked";
import type { Config, DOMPurify } from "dompurify";
import type { KatexLike, LazyMath } from "../lazyMath.ts";
import type { Library } from "../libraryNames.ts";
import type { MarkdownDrawingPort } from "../renderingPorts.ts";

// Why: Without the MathML wrappers KaTeX emits (<semantics><mrow>...</mrow><annotation encoding="application/x-tex">TeX</annotation></semantics>), DOMPurify unwraps <annotation> and leaves the raw TeX as stray text inside <math>, which screen readers then read aloud.
// Why: <annotation> holds text only, and <annotation-xml> (the HTML integration point) stays forbidden.
// Why: <style> is forbidden because a stylesheet in the document could fetch remote resources (@import, url()) and restyle the whole app, including the external image placeholders; GitHub drops it too.
export const PURIFY_CONFIG = Object.freeze({
  ADD_TAGS: Object.freeze(["semantics", "annotation"]),
  ADD_ATTR: Object.freeze(["encoding"]),
  FORBID_TAGS: Object.freeze(["style"]),
});

// Why: This is highlight.js's own languageDetectRe, so "language--" of a fence whose info string is "-" is no language.
const LANGUAGE_CLASS_RE = /\blang(?:uage)?-([\w-]+)\b/i;
const NO_HIGHLIGHT_RE = /^no-?highlight$/i;

const HIGHLIGHT_SELECTOR =
  "pre code:not(.language-mermaid):not(.language-plantuml):not(.language-puml)";

// Spec: INV-101 (4), 5.21.4.
// Why: The source of a diagram (Mermaid, PlantUML) and what is drawn from it, and math (KaTeX, or its source waiting for KaTeX), carry no hidden character marks; their characters count in the toast only. The placeholder of an image from another site carries none either, because its text is made from the image's alt, an attribute.
const NO_HIDDEN_MARKS =
  "code.language-mermaid, code.language-plantuml, code.language-puml, .mermaid, .plantuml-loading, " +
  ".plantuml-pending, .plantuml-wrapper, .plantuml-error, .katex, .math-pending, svg, .external-image-placeholder";

// Why: Only these members are used, so a Marked instance serves as well as the module's own marked function.
type MarkedApi = Pick<Marked, "Lexer" | "Parser" | "defaults" | "parse" | "parser" | "walkTokens">;

// Why: A model's links object gets a number that is never reused, so the HTML cache keys stay unique.
const LINKS_IDS: WeakMap<object, number> = new WeakMap();
let nextLinksId = 1;

/**
 * Spec: INV-42, 5.14.3.
 * Why: The number is part of the HTML cache key, so a changed definition re-renders the blocks.
 * Why: links is always MarkdownBlockModel.links: it never changes (freezeLinks) and stays the same object while the definitions do (sameLinks), so the number stands for them; a whole definition in every block key would cost memory of blocks x definition length.
 * @purity non-pure
 * @param links - MarkdownBlockModel.links; none means no definitions
 */
function assignLinksId(links?: BlockLinks): string {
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
  declare marked: MarkedApi;
  declare hljs: HljsApi | null;
  declare math: LazyMath | null;
  declare _missing: Set<string>;
  declare _mathPendingHtml: Set<string>;
  declare _mathPendingWritten: Set<number>;
  declare _mathCountAtWrite: number;
  declare _mathCountSeen: number;
  declare purify: DOMPurify;
  declare imageGate: ExternalImageGate;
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
  declare _bodyStartsWithBom: boolean;

  /**
   * @param hljs - null until highlight.js has run (useLibrary, INV-81)
   * @param purify - DOMPurify (marked has no built-in sanitizer)
   * @param math - the lazyMath of marked's math extension, when KaTeX runs on demand
   * @purity non-pure
   */
  constructor(
    preview: HTMLElement,
    marked: MarkedApi,
    hljs: HljsApi | null,
    purify: DOMPurify,
    imageGate: ExternalImageGate = new ExternalImageGate(preview),
    math: LazyMath | null = null,
  ) {
    this.preview = preview;
    this.marked = marked;
    this.hljs = hljs;
    this.math = math;
    this._missing = new Set(); // Spec: INV-81.
    // Spec: INV-81 (3).
    // Why: Math pending HTML is chosen by these sets, not by the text, because a document may write the same class.
    this._mathPendingHtml = new Set();
    this._mathPendingWritten = new Set(); // Summary: The field shall hold the ids of the blocks written in place with a formula shown pending.
    this._mathCountAtWrite = 0; // Summary: The field shall hold math.pendingCount() at the last markWrittenInPlace.
    this._mathCountSeen = 0; // Summary: The field shall hold math.pendingCount() at the last takeMissingLibraries.
    // Why: A private DOMPurify instance keeps our hook from changing what mermaid sees, because mermaid sanitizes its labels with the same bundled DOMPurify.
    this.purify = purify(window);
    // Why: The configuration is set once, because a config passed per call is cloned and parsed again on every call (DOMPurify), which for the ~15,000 blocks of a 1 MB document cost more than the sanitizing itself.
    this.purify.setConfig(PURIFY_CONFIG as Config);
    this.imageGate = imageGate;
    /** @purity non-pure */
    this.purify.addHook("afterSanitizeAttributes", (node: Element) => {
      // Spec: INV-81 (5).
      // Why: The app keeps these ids for itself, so a document's own id like a library's data block id is dropped; the attribute is read because a form's "id" property may be a field of it.
      if (node.getAttribute?.("id")?.toLowerCase().startsWith(APP_ID_PREFIX)) node.removeAttribute("id");
      this.imageGate.neutralize(node); // Spec: INV-19.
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
    this._bodyStartsWithBom = false; // Summary: The field shall tell whether the shown body starts with U+FEFF, which is not a hidden character there (5.21.1).
  }

  /**
   * @purity non-pure
   */
  resetExternalImageConsent() {
    this.imageGate.revoke();
  }

  /**
   * Spec: INV-110 (1)(5).
   * @purity non-pure
   * @param mark - the reload mark of the document, or null
   */
  setImageReloadMark(mark: string | null) {
    this.imageGate.setReloadMark(mark);
  }

  // Section: HTML generation (no DOM writes)

  /**
   * Spec: INV-41.
   * Why: Block tokens only: each block's HTML comes from a full lexing of that block (blockHtml), so the inline pass here was wasted work (about two thirds of the lexing of a commit on a 1 MB document).
   * @purity semi-pure-immutable
   * @returns tokens, with tokens.links
   */
  lex(src: string): TokensList {
    const lexer = new this.marked.Lexer(this.marked.defaults);
    lexer.blockTokens(normalizeLineEndings(src), lexer.tokens);
    return lexer.tokens;
  }

  /**
   * Spec: INV-67 (7).
   * @purity semi-pure-immutable
   * @param links - MarkdownBlockModel.links
   */
  lexInline(src: string, links?: BlockLinks): Token[] {
    const lexer = new this.marked.Lexer(this.marked.defaults);
    Object.assign(lexer.tokens.links, links || {});
    return lexer.inlineTokens(src);
  }

  /**
   * Spec: INV-71 (6).
   * @purity semi-pure-immutable
   */
  lexFull(src: string): TokensList {
    return new this.marked.Lexer(this.marked.defaults).lex(src);
  }

  /**
   * Spec: INV-71 (6).
   * @purity semi-pure-immutable
   */
  walkTokens(tokens: Token[] | TokensList, fn: (token: Token) => void) {
    this.marked.walkTokens(tokens, fn);
  }

  /**
   * Summary: The method shall turn a parse error into an escaped error message (the caller logs it).
   * Summary: The method shall only make HTML and write nothing to the page (F-A1), while the DOMPurify hook changes only the nodes of the fragment being sanitized.
   * @purity semi-pure-immutable
   */
  documentHtml(markdownText: string): { html: string; error: Error | null } {
    try {
      return { html: this.purify.sanitize(this.marked.parse(markdownText) as string), error: null };
    } catch (error) {
      return { html: this._errorHtml(error as Error), error: error as Error };
    }
  }

  /**
   * Summary: The method shall resolve reference links against the whole document's definitions (links), as a whole-document parse does.
   * @purity semi-pure-immutable
   * @param links - MarkdownBlockModel.links
   */
  blockHtml(raw: string, links?: BlockLinks): { html: string; error: Error | null } {
    try {
      const lexer = new this.marked.Lexer(this.marked.defaults);
      Object.assign(lexer.tokens.links, links || {});
      const tokens = lexer.lex(raw);
      const walk = this.marked.defaults?.walkTokens;
      if (typeof walk === "function") this.marked.walkTokens(tokens, walk);
      return { html: this.purify.sanitize(this.marked.parser(tokens)), error: null };
    } catch (error) {
      return { html: this._errorHtml(error as Error), error: error as Error };
    }
  }

  /**
   * Spec: INV-62, INV-47.
   * Summary: The method shall return the sanitized HTML of one table cell's text, in which an escaped pipe is a pipe, as marked's tables read a cell.
   * Why: The inline tokens use the same marked setup (KaTeX included), the document's reference definitions and the same private DOMPurify with its hook, so a cell renders as in the document; the caller writes the HTML and then runs the image gate on it.
   * @purity semi-pure-immutable
   * @param links - MarkdownBlockModel.links
   * @param blockId - the table's block, for the console line of a failure
   */
  inlineHtml(cellRaw: string, links?: BlockLinks, blockId?: number): string {
    try {
      const lexer = new this.marked.Lexer(this.marked.defaults);
      Object.assign(lexer.tokens.links, links || {});
      const tokens = lexer.inlineTokens(cellRaw.replace(/\\\|/g, "|"));
      const walk = this.marked.defaults?.walkTokens;
      if (typeof walk === "function") this.marked.walkTokens(tokens, walk);
      return this.purify.sanitize(new this.marked.Parser(this.marked.defaults).parseInline(tokens));
    } catch (error) {
      console.error(`Markdown parse of a table cell in block ${blockId} failed:`, errorNameForLog(error));
      return escapeHtml(cellRaw);
    }
  }

  /** @purity semi-pure-immutable */
  _errorHtml(error: Error): string {
    return `<pre style="color:red;">${escapeHtml(CONFIG.messages.markdown.parseError(String(error?.message)))}</pre>`;
  }

  // Section: DOM writes

  /** @purity non-pure */
  async render(markdownText: string) {
    this._forgetBlocks();
    const { html, error } = this.documentHtml(markdownText);
    if (error) console.error("Markdown parse of the whole document failed:", errorNameForLog(error));
    this._bodyStartsWithBom = markdownText.charCodeAt(0) === 0xfeff;
    this.preview.innerHTML = html;
    this._afterInsert(this.preview);
  }

  /**
   * Spec: 5.14.4.
   * Summary: The method shall start with an empty HTML cache and render every block of the model.
   * @purity non-pure
   */
  renderBlocks(model: MarkdownBlockModel) {
    this._forgetBlocks();
    this._bodyStartsWithBom = model.toBody?.().charCodeAt(0) === 0xfeff; // Why: A model made in a test may have no body, so toBody is called optionally.
    const signature = assignLinksId(model.links);
    const elements = model
      .getBlocks()
      .map((block) => this._createWrapper(block, this._cachedHtml(block, model.links, signature)));
    if (elements.length === 0) {
      this._emptyBlock = this._createEmptyBlock();
      elements.push(this._emptyBlock);
    }
    this.preview.replaceChildren(...elements);
    this._afterInsert(this.preview);
  }

  /**
   * Spec: 5.14.3 (step 6).
   * Summary: The method shall match wrappers by block id, keep the element (and its diagrams, zoom state and images) of a block whose HTML did not change, give changed and new blocks new wrappers, remove the wrappers of removed blocks, and return the new wrappers only.
   * Why: The kept block (an open editor, Q-d1) keeps its wrapper even when its HTML changed, and stays stale until a later call without keepBlockId.
   * @purity non-pure
   * @param renderedModel - the model now on screen
   * @param currentModel - the model to show
   */
  replaceBlocks(
    renderedModel: MarkdownBlockModel,
    currentModel: MarkdownBlockModel,
    keepBlockId: number | null = null,
  ): HTMLElement[] {
    void renderedModel; // Why: renderedModel is unused, because the wrappers on screen are tracked by id.
    this._bodyStartsWithBom = currentModel.toBody?.().charCodeAt(0) === 0xfeff;
    const signature = assignLinksId(currentModel.links);
    const replaced: HTMLElement[] = [];
    const order: HTMLElement[] = [];
    const keep = new Set();
    for (const block of currentModel.getBlocks()) {
      let el = this._wrapperById.get(block.id);
      const written = this._writtenKeys.get(block.id);
      if (el && written !== undefined) {
        if (written === `${block.raw}\u0000${signature}`) {
          // Spec: INV-51.
          // Why: A block written in place for this very text (markWrittenInPlace) is current, so its HTML is not made (a big table's).
          this._staleIds.delete(block.id);
          keep.add(block.id);
          order.push(el);
          continue;
        }
        // Why: It shows an older text, so the comparison below finds it changed.
        this._writtenKeys.delete(block.id);
        this._htmlById.delete(block.id);
      }
      const html = this._cachedHtml(block, currentModel.links, signature);
      const changed = !el || this._htmlById.get(block.id) !== html;
      if (changed && el && block.id === keepBlockId) {
        this._staleIds.add(block.id);
      } else if (changed) {
        if (el) {
          el.remove();
          this._dropWrapper(block.id);
        }
        el = this._createWrapper(block, html);
        replaced.push(el);
      }
      if (!changed) this._staleIds.delete(block.id);
      keep.add(block.id);
      order.push(el as HTMLElement);
    }
    for (const id of [...this._wrapperById.keys()]) {
      if (!keep.has(id)) {
        (this._wrapperById.get(id) as HTMLElement).remove();
        this._dropWrapper(id);
      }
    }
    this._pruneCache(currentModel, signature);

    if (this._gap) {
      // Spec: INV-73.
      // Why: The open gap editor stays where it was opened, so it is spliced back into the new order after its block.
      const after = this._gap.afterBlockId === null ? -1 : order.indexOf(this._wrapperById.get(this._gap.afterBlockId) as HTMLElement);
      order.splice(after < 0 && this._gap.afterBlockId !== null ? order.length : after + 1, 0, this._gap.element);
    }
    if (order.length === 0) {
      if (!this._emptyBlock) this._emptyBlock = this._createEmptyBlock();
      order.push(this._emptyBlock);
    } else if (this._emptyBlock) {
      this._emptyBlock.remove();
      this._emptyBlock = null;
    }
    this._placeInOrder(order);
    this._blockElements = null;
    for (const el of replaced) this._afterInsert(el);
    return replaced;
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
  }

  // Section: Block identity (Q1): by reference, never by attributes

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
    if (kept && (kept.length === 0 || kept[0].parentNode === this.preview)) return kept;
    this._blockElements = Object.freeze(Array.prototype.filter.call(this.preview.children, (el) => this._idByWrapper.has(el)));
    return this._blockElements;
  }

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

  /**
   * Spec: INV-47, INV-43.
   * @purity non-pure
   */
  applyImageGate(root: HTMLElement) {
    this.imageGate.apply(root);
  }

  /**
   * Spec: INV-101 (4).
   * Summary: The caller shall never pass an open cell as root, because it shows the INV-70 marks only.
   * @purity non-pure
   */
  markHiddenChars(root: HTMLElement) {
    const textStart = this._bodyStartsWithBom ? firstTextNode(this.preview) : null;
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
    if (count > this._mathCountAtWrite) this._mathPendingWritten.add(block.id);
    this._mathCountAtWrite = count;
    if (!this._wrapperById.has(block.id)) return;
    this._writtenKeys.set(block.id, `${block.raw}\u0000${assignLinksId(links)}`);
    this._staleIds.delete(block.id);
  }

  /**
   * Spec: INV-65.
   * @purity non-pure
   * @param links - MarkdownBlockModel.links
   */
  cachedBlockHtml(block: { id: number; raw: string }, links: BlockLinks): string {
    return this._cachedHtml(block, links, assignLinksId(links));
  }

  /** @purity semi-pure-mutable */
  isStale(blockId: number): boolean {
    return this._staleIds.has(blockId);
  }

  // Section: Libraries that run on demand (INV-81)

  /**
   * Summary: The method shall color the code from now on for "hljs" and draw the math for "katex" (the HTML that shows a formula pending is made again).
   * @purity non-pure
   */
  useLibrary(name: string, library: Library | null) {
    if (name === "hljs") this.hljs = library as HljsApi;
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

  /** @purity non-pure */
  takeMissingLibraries(): string[] {
    const count = this.math?.pendingCount() ?? 0;
    if (count > this._mathCountSeen) this._missing.add("katex");
    this._mathCountSeen = count;
    const names = [...this._missing];
    this._missing.clear();
    return names;
  }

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
    if (this.hljs) return false;
    return ([...this.preview.querySelectorAll(HIGHLIGHT_SELECTOR)] as HTMLElement[]).some((block) => !block.classList.contains("hljs"));
  }

  /**
   * @purity non-pure
   */
  highlightPending() {
    if (!this.hljs) return;
    this._highlightAll([...this.preview.querySelectorAll<HTMLElement>(HIGHLIGHT_SELECTOR)].filter((block) => !block.classList.contains("hljs")));
  }

  // Section: internals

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
   * Summary: The method shall build the wrapper in code and put only the sanitized HTML of the document into it.
   * @purity non-pure
   */
  _createWrapper(block: MarkdownBlock, html: string): HTMLElement {
    const el = document.createElement("div");
    el.className = "md-block";
    el.dataset.blockId = String(block.id);
    el.innerHTML = html;
    const kind = this._hiddenKind(block, html);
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
   * Spec: INV-41.
   * Summary: The method shall return "link" for a reference definition, "html" for HTML that shows nothing (only whitespace or comments after sanitizing), and null otherwise.
   * @purity pure
   */
  _hiddenKind(block: { type: string }, html: string): "link" | "html" | null {
    if (block.type === "def") return "link";
    if (block.type === "html" && html.replace(/<!--[\s\S]*?-->/g, "").trim() === "") return "html";
    return null;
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
  _afterInsert(root: HTMLElement) {
    this.imageGate.apply(root);
    const blocks = root.querySelectorAll<HTMLElement>(HIGHLIGHT_SELECTOR);
    if (this.hljs) this._highlightAll(blocks);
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
    if (!this._hasLanguage(block)) {
      const detected = (this.hljs as HljsApi).highlightAuto(text.slice(0, highlightDetectChars)).language;
      block.classList.add(`language-${detected || "plaintext"}`);
    }
    // Why: The code is written again from its text, so the marks of code drawn before highlight.js had run go first (no element in it), and come back afterwards.
    unmarkHiddenChars(block);
    if (this._canHighlight(block)) {
      // Spec: CON-03.
      // Why: highlightElement logs a block that holds elements (raw HTML) and then colors its text alone, so the elements go first.
      if (block.children.length > 0) block.textContent = text;
      (this.hljs as HljsApi).highlightElement(block);
    }
    this.markHiddenChars(block);
  }

  /**
   * Spec: CON-03.
   * Why: highlightElement changes nothing in a block of a language it does not know or with data-highlighted (raw HTML can carry it), but it logs the block with its text.
   * Why: It also leaves a no-highlight block as it is, so the elements in that block must stay.
   * @purity semi-pure-mutable
   */
  _canHighlight(block: HTMLElement): boolean {
    if (block.dataset.highlighted) return false;
    const classes = this._classesOf(block);
    const named = LANGUAGE_CLASS_RE.exec(classes);
    if (named !== null) return Boolean((this.hljs as HljsApi).getLanguage(named[1]));
    return !NO_HIGHLIGHT_RE.test(this._plainLanguageOf(classes));
  }

  /**
   * Summary: The method shall return the first class that is a language name or no-highlight, as highlightElement reads the classes when none is language-* or lang-*, or "" when there is none.
   * @purity semi-pure-mutable
   * @param classes - _classesOf
   */
  _plainLanguageOf(classes: string): string {
    return classes.split(/\s+/).find((name) => NO_HIGHLIGHT_RE.test(name) || (name !== "" && Boolean((this.hljs as HljsApi).getLanguage(name)))) ?? "";
  }

  /**
   * Summary: The method shall return the classes of the block and of its pre, where highlightElement reads the language.
   * @purity semi-pure-mutable
   */
  _classesOf(block: HTMLElement): string {
    return `${block.className} ${(block.parentNode as Element | null)?.className ?? ""}`;
  }

  /**
   * Summary: The method shall tell whether the block names a language, known to highlight.js or not, or no-highlight.
   * @purity semi-pure-mutable
   */
  _hasLanguage(block: HTMLElement): boolean {
    const classes = this._classesOf(block);
    return LANGUAGE_CLASS_RE.test(classes) || this._plainLanguageOf(classes) !== "";
  }
}
