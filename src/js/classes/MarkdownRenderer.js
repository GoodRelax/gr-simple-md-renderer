import { escapeHtml } from "../utils.js";
import { CONFIG } from "../config.js";
import ExternalImageGate from "./ExternalImageGate.js";
import { APP_ID_PREFIX } from "../libraryNames.js";
import { markHiddenChars, unmarkHiddenChars, firstTextNode } from "../hiddenCharMarks.js";
import { errorNameForLog } from "../textTransforms.js";

// DOMPurify defaults, plus the MathML wrappers KaTeX emits:
// <semantics><mrow>...</mrow><annotation encoding="application/x-tex">TeX</annotation></semantics>.
// Without them DOMPurify unwraps <annotation> and leaves the raw TeX as stray
// text inside <math>, which screen readers then read aloud. <annotation> holds
// text only; <annotation-xml> (the HTML integration point) stays forbidden.
// <style> is forbidden: a stylesheet in the document could fetch remote
// resources (@import, url()) and restyle the whole app, including the
// external image placeholders. GitHub drops it too. Frozen to the lists.
export const PURIFY_CONFIG = Object.freeze({
  ADD_TAGS: Object.freeze(["semantics", "annotation"]),
  ADD_ATTR: Object.freeze(["encoding"]),
  FORBID_TAGS: Object.freeze(["style"]),
});

const HIGHLIGHT_SELECTOR =
  "pre code:not(.language-mermaid):not(.language-plantuml):not(.language-puml)";

// No hidden character marks inside these (INV-101 (4), spec 5.21.4): the
// source of a diagram (Mermaid, PlantUML) and what is drawn from it, and
// math (KaTeX, or its source waiting for KaTeX). Their characters count in
// the toast only. Nor in the placeholder of an image from another site: its
// text is made from the image's alt, an attribute.
const NO_HIDDEN_MARKS =
  "code.language-mermaid, code.language-plantuml, code.language-puml, .mermaid, .plantuml-loading, " +
  ".plantuml-pending, .plantuml-wrapper, .plantuml-error, .katex, .math-pending, svg, .external-image-placeholder";

/** @typedef {typeof import("marked").marked} MarkedApi */
/** @typedef {import("highlight.js").HLJSApi} HljsApi */
/** @typedef {import("./MarkdownBlockModel.js").MarkdownBlock} MarkdownBlock */
/** @typedef {import("./MarkdownBlockModel.js").BlockLinks} BlockLinks */

// A model's links object -> its number in the HTML cache keys (never reused).
/** @type {WeakMap<object, number>} */
const LINKS_IDS = new WeakMap();
let nextLinksId = 1;

/**
 * The number of a model's reference link definitions, given on first sight;
 * part of the HTML cache key, so a changed definition re-renders the blocks
 * (INV-42). links is always MarkdownBlockModel.links: it never changes
 * (freezeLinks) and stays the same object while the definitions do
 * (sameLinks), so the number stands for them. Every block carries it in its
 * key: a whole definition there costs memory of blocks x definition length
 * (spec 5.14.3).
 * @purity non-pure
 * @param {BlockLinks} [links] - MarkdownBlockModel.links; none means no definitions
 * @returns {string}
 */
function assignLinksId(links) {
  if (!links) return "#0";
  let id = LINKS_IDS.get(links);
  if (id === undefined) {
    id = nextLinksId++;
    LINKS_IDS.set(links, id);
  }
  return `#${id}`;
}

export default class MarkdownRenderer {
  /**
   * @param {HTMLElement} preview
   * @param {MarkedApi} marked
   * @param {HljsApi|null} hljs - null until highlight.js has run (useLibrary, INV-81)
   * @param {import("dompurify").DOMPurify} purify - DOMPurify (marked has no built-in sanitizer)
   * @param {ExternalImageGate} [imageGate]
   * @param {import("../lazyMath.js").LazyMath|null} [math] - the lazyMath of marked's math extension, when KaTeX runs on demand
   * @purity non-pure
   */
  constructor(
    preview,
    marked,
    hljs,
    purify,
    imageGate = new ExternalImageGate(preview),
    math = null,
  ) {
    this.preview = preview;
    this.marked = marked;
    this.hljs = hljs;
    this.math = math;
    /** @type {Set<string>} */
    this._missing = new Set(); // libraries a render needed and did not have (INV-81)
    // HTML with a formula shown pending (until KaTeX runs, INV-81 (3)): the
    // cache entries and the wrappers to make again then, chosen by these
    // sets, not by the text (a document may write the same class)
    /** @type {Set<string>} */
    this._mathPendingHtml = new Set(); // the HTML strings
    /** @type {Set<number>} */
    this._mathPendingWritten = new Set(); // block ids written in place with one
    this._mathCountAtWrite = 0; // math.pendingCount() at the last markWrittenInPlace
    this._mathCountSeen = 0; // math.pendingCount() at the last takeMissingLibraries
    // Private DOMPurify instance: mermaid sanitizes its labels with the same
    // bundled DOMPurify, and our hook must not change what mermaid sees.
    this.purify = purify(window);
    // Set once: a config passed per call is cloned and parsed again on every
    // call (DOMPurify), which for the ~15,000 blocks of a 1 MB document cost
    // more than the sanitizing itself. The rules are the same.
    this.purify.setConfig(/** @type {import("dompurify").Config} */ (PURIFY_CONFIG));
    this.imageGate = imageGate;
    /** @purity non-pure */
    this.purify.addHook("afterSanitizeAttributes", (/** @type {Element} */ node) => {
      // the app keeps these ids for itself (INV-81 (5)): a document's own
      // id like a library's data block id is dropped
      // (the attribute is read: a form's "id" property may be a field of it)
      if (node.getAttribute?.("id")?.toLowerCase().startsWith(APP_ID_PREFIX)) node.removeAttribute("id");
      this.imageGate.neutralize(node); // Spec: INV-19.
    });
    // Block rendering state. Wrappers are known by reference only (Q1): a
    // user-written class="md-block" or data-block-id is never trusted.
    /** @type {Map<string, string>} */
    this._htmlCache = new Map(); // key: raw + links signature -> sanitized HTML
    /** @type {Map<number, HTMLElement>} */
    this._wrapperById = new Map(); // block id -> wrapper element
    /** @type {Map<number, string>} */
    this._htmlById = new Map(); // block id -> HTML shown in that wrapper
    /** @type {WeakMap<Element, number>} */
    this._idByWrapper = new WeakMap(); // wrapper element -> block id
    /** @type {Set<number>} */
    this._staleIds = new Set(); // kept wrappers that show older HTML (Q-d1)
    /** @type {Map<number, HTMLElement>} */
    this._tabById = new Map(); // table block id -> its "Markdown" tab (INV-29 (b))
    /** @type {Map<number, string>} */
    this._writtenKeys = new Map(); // held block id -> raw + links written in place (INV-47)
    /** @type {WeakSet<Element>} */
    this._tabs = new WeakSet(); // the tabs this renderer made
    /** @type {HTMLElement|null} */
    this._emptyBlock = null;
    /** @type {{element: HTMLElement, afterBlockId: number|null}|null} */
    this._gap = null; // { element, afterBlockId }: the open gap editor's wrapper (INV-73)
    /** @type {ReadonlyArray<HTMLElement>|null} */
    this._blockElements = null; // the wrappers in order, made again after the order changes
    this._bodyStartsWithBom = false; // the shown body starts with U+FEFF (not a hidden character there, 5.21.1)
  }

  /**
   * Forget external image consent (Clear, or a new document was loaded).
   * @purity non-pure
   */
  resetExternalImageConsent() {
    this.imageGate.revoke();
  }

  /**
   * Spec: INV-110 (1)(5).
   * @purity non-pure
   * @param {string|null} mark - the reload mark of the document, or null
   */
  setImageReloadMark(mark) {
    this.imageGate.setReloadMark(mark);
  }

  // ---- HTML generation (no DOM writes) ----

  /**
   * Top-level tokens of a body, with the same marked setup as rendering:
   * block tokens only. The block model needs the block boundaries and the
   * link definitions (INV-41); each block's HTML comes from a full lexing of
   * that block (blockHtml), so the inline pass here was wasted work (about
   * two thirds of the lexing of a commit on a 1 MB document).
   * @purity semi-pure-immutable
   * @param {string} src
   * @returns {import("marked").TokensList} tokens, with tokens.links
   */
  lex(src) {
    const lexer = new this.marked.Lexer(this.marked.defaults);
    lexer.blockTokens(src.replace(/\r\n?/g, "\n"), lexer.tokens);
    return lexer.tokens;
  }

  /**
   * Inline tokens of one inline range (INV-67 (7)), with the reference
   * definitions of the document (links).
   * @purity semi-pure-immutable
   * @param {string} src
   * @param {BlockLinks} [links] - MarkdownBlockModel.links
   * @returns {import("marked").Token[]}
   */
  lexInline(src, links) {
    const lexer = new this.marked.Lexer(this.marked.defaults);
    Object.assign(lexer.tokens.links, links || {});
    return lexer.inlineTokens(src);
  }

  /**
   * Block and inline tokens of one block's text (INV-71 (6)).
   * @purity semi-pure-immutable
   * @param {string} src
   * @returns {import("marked").TokensList}
   */
  lexFull(src) {
    return new this.marked.Lexer(this.marked.defaults).lex(src);
  }

  /**
   * marked.walkTokens over tokens (INV-71 (6)).
   * @purity semi-pure-immutable
   * @param {import("marked").Token[]|import("marked").TokensList} tokens
   * @param {(token: import("marked").Token) => void} fn
   */
  walkTokens(tokens, fn) {
    this.marked.walkTokens(tokens, fn);
  }

  /**
   * Sanitized HTML of a whole document (marked.parse + private DOMPurify).
   * A parse error becomes an escaped error message (the caller logs it).
   * Generation only: it writes nothing to the page (F-A1). The DOMPurify hook
   * changes only the nodes of the fragment being sanitized.
   * @purity semi-pure-immutable
   * @param {string} markdownText
   * @returns {{html: string, error: Error|null}}
   */
  documentHtml(markdownText) {
    try {
      return { html: this.purify.sanitize(/** @type {string} */ (this.marked.parse(markdownText))), error: null };
    } catch (error) {
      return { html: this._errorHtml(/** @type {Error} */ (error)), error: /** @type {Error} */ (error) };
    }
  }

  /**
   * Sanitized HTML of one block. Reference links resolve against the whole
   * document's definitions (links), as in a whole-document parse.
   * @purity semi-pure-immutable
   * @param {string} raw
   * @param {BlockLinks} [links] - MarkdownBlockModel.links
   * @returns {{html: string, error: Error|null}}
   */
  blockHtml(raw, links) {
    try {
      const lexer = new this.marked.Lexer(this.marked.defaults);
      Object.assign(lexer.tokens.links, links || {});
      const tokens = lexer.lex(raw);
      const walk = this.marked.defaults?.walkTokens;
      if (typeof walk === "function") this.marked.walkTokens(tokens, walk);
      return { html: this.purify.sanitize(this.marked.parser(tokens)), error: null };
    } catch (error) {
      return { html: this._errorHtml(/** @type {Error} */ (error)), error: /** @type {Error} */ (error) };
    }
  }

  /**
   * Sanitized HTML of one table cell's text (INV-62, INV-47): an escaped
   * pipe is a pipe, as marked's tables read a cell; the inline tokens use
   * the same marked setup (KaTeX included) and the document's reference
   * definitions, and the same private DOMPurify with its hook. Generation
   * only: the caller writes it and then runs the image gate on it.
   * @purity semi-pure-immutable
   * @param {string} cellRaw
   * @param {BlockLinks} [links] - MarkdownBlockModel.links
   * @returns {string}
   */
  inlineHtml(cellRaw, links) {
    try {
      const lexer = new this.marked.Lexer(this.marked.defaults);
      Object.assign(lexer.tokens.links, links || {});
      const tokens = lexer.inlineTokens(cellRaw.replace(/\\\|/g, "|"));
      const walk = this.marked.defaults?.walkTokens;
      if (typeof walk === "function") this.marked.walkTokens(tokens, walk);
      return this.purify.sanitize(new this.marked.Parser(this.marked.defaults).parseInline(tokens));
    } catch (error) {
      console.error("Markdown parse error:", errorNameForLog(error));
      return escapeHtml(cellRaw);
    }
  }

  /**
   * @purity semi-pure-immutable
   * @param {Error} error
   * @returns {string}
   */
  _errorHtml(error) {
    return `<pre style="color:red;">${escapeHtml(CONFIG.messages.markdown.parseError(String(error?.message)))}</pre>`;
  }

  // ---- DOM writes ----

  /**
   * Whole-document render into the preview (no block wrappers).
   * @purity non-pure
   * @param {string} markdownText
   */
  async render(markdownText) {
    this._forgetBlocks();
    const { html, error } = this.documentHtml(markdownText);
    if (error) console.error("Markdown parse error:", errorNameForLog(error));
    this._bodyStartsWithBom = markdownText.charCodeAt(0) === 0xfeff;
    this.preview.innerHTML = html;
    this._afterInsert(this.preview);
  }

  /**
   * Full render by block (spec 5.14.4): one div.md-block per block, each
   * filled with its own sanitized HTML. The HTML cache starts empty.
   * @purity non-pure
   * @param {import("./MarkdownBlockModel.js").default} model
   */
  renderBlocks(model) {
    this._forgetBlocks();
    this._bodyStartsWithBom = model.toBody?.().charCodeAt(0) === 0xfeff; // a model made in a test may have no body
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
   * Partial render (spec 5.14.3 step 6): wrappers are matched by block id;
   * a block whose HTML did not change keeps its element (and its diagrams,
   * zoom state and images). Changed and new blocks get new wrappers; removed
   * blocks leave the DOM. Returns the new wrappers only.
   * The kept block (an open editor, Q-d1) keeps its wrapper even when its
   * HTML changed; it stays stale until a later call without keepBlockId.
   * @purity non-pure
   * @param {import("./MarkdownBlockModel.js").default} renderedModel - the model now on screen
   * @param {import("./MarkdownBlockModel.js").default} currentModel - the model to show
   * @param {number|null} [keepBlockId]
   * @returns {HTMLElement[]}
   */
  replaceBlocks(renderedModel, currentModel, keepBlockId = null) {
    void renderedModel; // the wrappers on screen are tracked by id
    this._bodyStartsWithBom = currentModel.toBody?.().charCodeAt(0) === 0xfeff;
    const signature = assignLinksId(currentModel.links);
    /** @type {HTMLElement[]} */
    const replaced = [];
    /** @type {HTMLElement[]} */
    const order = [];
    const keep = new Set();
    for (const block of currentModel.getBlocks()) {
      let el = this._wrapperById.get(block.id);
      const written = this._writtenKeys.get(block.id);
      if (el && written !== undefined) {
        if (written === `${block.raw}\u0000${signature}`) {
          // written in place for this very text (markWrittenInPlace): it is
          // current, and its HTML is not made (a big table's, INV-51)
          this._staleIds.delete(block.id);
          keep.add(block.id);
          order.push(el);
          continue;
        }
        // it shows an older text: compared as changed below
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
      order.push(/** @type {HTMLElement} */ (el));
    }
    for (const id of [...this._wrapperById.keys()]) {
      if (!keep.has(id)) {
        /** @type {HTMLElement} */ (this._wrapperById.get(id)).remove();
        this._dropWrapper(id);
      }
    }
    this._pruneCache(currentModel, signature);

    if (this._gap) {
      // the open gap editor stays where it was opened (INV-73)
      const after = this._gap.afterBlockId === null ? -1 : order.indexOf(/** @type {HTMLElement} */ (this._wrapperById.get(this._gap.afterBlockId)));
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

  // ---- Block identity (Q1): by reference, never by attributes ----

  /**
   * Id of the block whose renderer-created wrapper (a direct child of the
   * preview) holds the node, or null.
   * @purity semi-pure-mutable
   * @param {Node|null} node
   * @returns {number|null}
   */
  findBlockIdAt(node) {
    let el = node;
    while (el && el.parentNode !== this.preview) el = el.parentNode;
    if (!el) return null;
    const id = this._idByWrapper.get(/** @type {Element} */ (el));
    return id === undefined ? null : id;
  }

  /**
   * @purity semi-pure-mutable
   * @param {number|null} blockId
   * @returns {HTMLElement|null} the wrapper on screen for that block
   */
  getBlockElement(blockId) {
    return this._wrapperById.get(/** @type {number} */ (blockId)) ?? null;
  }

  /**
   * The wrappers of the blocks on screen, in their order (the gaps between
   * them, INV-73). The empty block and an open gap editor are not blocks.
   * The list is kept until the order changes (a render; or the preview was
   * written by another view): the mouse asks for it on every frame (INV-51).
   * @purity semi-pure-mutable
   * @returns {ReadonlyArray<HTMLElement>}
   */
  getBlockElements() {
    const kept = this._blockElements;
    if (kept && (kept.length === 0 || kept[0].parentNode === this.preview)) return kept;
    this._blockElements = Object.freeze(Array.prototype.filter.call(this.preview.children, (el) => this._idByWrapper.has(el)));
    return this._blockElements;
  }

  /**
   * Put the wrapper of a gap editor in the gap after a block (null: before
   * the first block), and keep it there through partial renders until
   * removeGapEditor(). The block after it is nextBlockId: when the wrapper
   * of afterBlockId is not drawn yet (a commit just before), it goes before
   * that one (INV-73).
   * @purity non-pure
   * @param {HTMLElement} element
   * @param {number|null} afterBlockId
   * @param {number|null} nextBlockId
   */
  placeGapEditor(element, afterBlockId, nextBlockId) {
    this._gap = { element, afterBlockId };
    const after = afterBlockId === null ? null : this._wrapperById.get(afterBlockId);
    const next = nextBlockId === null ? null : this._wrapperById.get(nextBlockId);
    if (after) after.after(element);
    else if (next) next.before(element);
    else if (afterBlockId === null) this.preview.prepend(element);
    else this.preview.append(element);
  }

  /**
   * The gap editor closed: its wrapper leaves the preview.
   * @purity non-pure
   */
  removeGapEditor() {
    this._gap?.element.remove();
    this._gap = null;
  }

  /**
   * The empty block shown for an empty document (INV-49), or null. Only the
   * element this renderer created counts (a user-written .md-block-empty
   * does not).
   * @purity semi-pure-mutable
   * @returns {HTMLElement|null}
   */
  getEmptyBlockElement() {
    return this._emptyBlock;
  }

  /**
   * The table element this renderer made for a table block (a direct child
   * of its wrapper; INV-29, INV-62), or null.
   * @purity semi-pure-mutable
   * @param {number} blockId
   * @returns {HTMLTableElement|null}
   */
  getTableElement(blockId) {
    if (!this._tabById.has(blockId)) return null;
    const wrapper = this._wrapperById.get(blockId);
    for (const child of wrapper?.children ?? []) if (child.tagName === "TABLE") return /** @type {HTMLTableElement} */ (child);
    return null;
  }

  /**
   * The node is (inside) a table tab this renderer made, by reference: a
   * user-written class="grsmd-table-tab" is not one (INV-29 (b)).
   * @purity semi-pure-mutable
   * @param {Node|null} node
   * @returns {boolean}
   */
  isTableTab(node) {
    const el = node?.nodeType === Node.TEXT_NODE ? node.parentNode : node;
    return Boolean(el) && this._tabs.has(/** @type {Element} */ (el));
  }

  /**
   * The external image gate on HTML the caller has just written (a held
   * table's cell or table element; INV-47, INV-43).
   * @purity non-pure
   * @param {HTMLElement} root
   */
  applyImageGate(root) {
    this.imageGate.apply(root);
  }

  /**
   * Mark the hidden characters in HTML the caller has just written (a held
   * table's cell or table element, a cell closed unchanged; INV-101 (4)).
   * Not for an open cell: it shows the INV-70 marks only.
   * @purity non-pure
   * @param {HTMLElement} root
   */
  markHiddenChars(root) {
    const textStart = this._bodyStartsWithBom ? firstTextNode(this.preview) : null;
    markHiddenChars(root, { skip: NO_HIDDEN_MARKS, textStart });
  }

  /**
   * Take the hidden character marks out of root (a cell about to open for
   * editing: its text and HTML are read without them, INV-63).
   * @purity non-pure
   * @param {HTMLElement} root
   */
  unmarkHiddenChars(root) {
    unmarkHiddenChars(root);
  }

  /**
   * A held block was written in place to show the model's block (INV-47
   * exception): partial renders take its wrapper as showing that block for
   * as long as its text and the link definitions stay the same, so it is
   * not drawn again when it is released. Only the text is recorded: the
   * block's HTML is not made for it (a big table's, INV-51); when the text
   * changes later, the block is drawn as changed.
   * @purity non-pure
   * @param {{id: number, raw: string}} block
   * @param {BlockLinks} links - MarkdownBlockModel.links
   */
  markWrittenInPlace(block, links) {
    // a formula drawn pending since the last mark is in what was written
    const count = this.math?.pendingCount() ?? 0;
    if (count > this._mathCountAtWrite) this._mathPendingWritten.add(block.id);
    this._mathCountAtWrite = count;
    if (!this._wrapperById.has(block.id)) return;
    this._writtenKeys.set(block.id, `${block.raw}\u0000${assignLinksId(links)}`);
    this._staleIds.delete(block.id);
  }

  /**
   * One block's sanitized HTML through the cache (a table drawn again in
   * place after a table operation, INV-65).
   * @purity non-pure
   * @param {{raw: string}} block
   * @param {BlockLinks} links - MarkdownBlockModel.links
   * @returns {string}
   */
  cachedBlockHtml(block, links) {
    return this._cachedHtml(block, links, assignLinksId(links));
  }

  /**
   * A kept block whose wrapper shows older HTML (Q-d1).
   * @purity semi-pure-mutable
   * @param {number} blockId
   * @returns {boolean}
   */
  isStale(blockId) {
    return this._staleIds.has(blockId);
  }

  // ---- Libraries that run on demand (INV-81) ----

  /**
   * A library has run: "hljs" colors the code from now on, "katex" draws the
   * math (the HTML that shows a formula pending is made again).
   * @purity non-pure
   * @param {string} name
   * @param {import("../libraryNames.js").Library|null} library
   */
  useLibrary(name, library) {
    if (name === "hljs") this.hljs = /** @type {HljsApi} */ (library);
    if (name !== "katex" || !this.math) return;
    this.math.useKatex(/** @type {import("../lazyMath.js").KatexLike} */ (library));
    // the HTML that shows a formula pending is made again (spec 5.17.3)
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
   * The libraries the renders since the last call needed and did not have.
   * @purity non-pure
   * @returns {string[]}
   */
  takeMissingLibraries() {
    const count = this.math?.pendingCount() ?? 0;
    if (count > this._mathCountSeen) this._missing.add("katex");
    this._mathCountSeen = count;
    const names = [...this._missing];
    this._missing.clear();
    return names;
  }

  /**
   * Whether HTML that shows a formula waiting for KaTeX is kept (the
   * preview, the cache or a block written in place): spec 11-g isShownWithout.
   * @purity semi-pure-mutable
   * @returns {boolean}
   */
  hasPendingMath() {
    return this._mathPendingHtml.size > 0 || this._mathPendingWritten.size > 0;
  }

  /**
   * Whether the preview shows code drawn before highlight.js had run
   * (spec 11-g isShownWithout).
   * @purity semi-pure-mutable
   * @returns {boolean}
   */
  hasPendingHighlight() {
    if (this.hljs) return false;
    return /** @type {HTMLElement[]} */ ([...this.preview.querySelectorAll(HIGHLIGHT_SELECTOR)]).some((block) => !block.classList.contains("hljs"));
  }

  /**
   * Color the code blocks drawn before highlight.js had run.
   * @purity non-pure
   */
  highlightPending() {
    if (!this.hljs) return;
    try {
      /** @type {NodeListOf<HTMLElement>} */ (this.preview.querySelectorAll(HIGHLIGHT_SELECTOR)).forEach(/** @purity non-pure */ (block) => {
        if (!block.classList.contains("hljs")) this._highlight(block);
      });
    } catch (hljsError) {
      console.error("Syntax highlighting error:", errorNameForLog(hljsError));
    }
  }

  // ---- internals ----

  /**
   * @purity non-pure
   * @param {{raw: string}} block
   * @param {BlockLinks} links
   * @param {string} signature
   * @returns {string}
   */
  _cachedHtml(block, links, signature) {
    const key = `${block.raw}\u0000${signature}`;
    let html = this._htmlCache.get(key);
    if (html === undefined) {
      const before = this.math?.pendingCount() ?? 0;
      const result = this.blockHtml(block.raw, links);
      if (result.error) console.error("Markdown parse error:", errorNameForLog(result.error));
      html = result.html;
      this._htmlCache.set(key, html);
      if ((this.math?.pendingCount() ?? 0) > before) this._mathPendingHtml.add(html);
    }
    return html;
  }

  /**
   * Drop cache keys that the current model does not use (spec 5.14.3).
   * @purity non-pure
   * @param {import("./MarkdownBlockModel.js").default} model
   * @param {string} signature
   */
  _pruneCache(model, signature) {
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
   * The wrapper is built in code; only its content is sanitized HTML.
   * @purity non-pure
   * @param {MarkdownBlock} block
   * @param {string} html
   * @returns {HTMLElement}
   */
  _createWrapper(block, html) {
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
   * The "Markdown" tab of a table block (7.1): it opens the table's source
   * (INV-29 (b)). Made in code and known by reference; the class is for the
   * look only. It is shown in edit mode only (style.css).
   * @purity non-pure
   * @param {HTMLElement} wrapper
   * @param {number} blockId
   */
  _addTableTab(wrapper, blockId) {
    wrapper.classList.add("md-block-table"); // positions the tab (style.css)
    const tab = document.createElement("span");
    tab.className = "grsmd-table-tab";
    tab.textContent = CONFIG.messages.edit.tableTab;
    tab.title = CONFIG.messages.edit.tableSourceTab;
    wrapper.appendChild(tab);
    this._tabById.set(blockId, tab);
    this._tabs.add(tab);
  }

  /**
   * "link" for a reference definition, "html" for HTML that shows nothing
   * (only whitespace or comments after sanitizing), null otherwise (INV-41).
   * @purity pure
   * @param {{type: string}} block
   * @param {string} html
   * @returns {"link"|"html"|null}
   */
  _hiddenKind(block, html) {
    if (block.type === "def") return "link";
    if (block.type === "html" && html.replace(/<!--[\s\S]*?-->/g, "").trim() === "") return "html";
    return null;
  }

  /**
   * The single empty block shown for an empty document (INV-49).
   * @purity non-pure
   */
  _createEmptyBlock() {
    const el = document.createElement("div");
    el.className = "md-block md-block-empty";
    return el;
  }

  /**
   * @purity non-pure
   * @param {number} id
   */
  _dropWrapper(id) {
    const el = this._wrapperById.get(id);
    if (el) this._idByWrapper.delete(el);
    this._wrapperById.delete(id);
    this._htmlById.delete(id);
    this._staleIds.delete(id);
    this._tabById.delete(id);
    this._writtenKeys.delete(id);
  }

  /**
   * Forget all block state (whole-document render, or a new full render).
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
   * Put the elements in this order as the preview's children, moving only
   * the ones that are out of place (kept wrappers are not re-inserted).
   * @purity non-pure
   * @param {HTMLElement[]} elements
   */
  _placeInOrder(elements) {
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

  /**
   * External image gate and syntax highlighting for newly inserted HTML.
   * @purity non-pure
   * @param {HTMLElement} root
   */
  _afterInsert(root) {
    this.imageGate.apply(root);
    try {
      const blocks = /** @type {NodeListOf<HTMLElement>} */ (root.querySelectorAll(HIGHLIGHT_SELECTOR));
      if (!this.hljs) {
        // colored when highlight.js has run (highlightPending, INV-81)
        if (blocks.length > 0) this._missing.add("hljs");
      } else {
        /** @purity non-pure */
        blocks.forEach((block) => this._highlight(block));
      }
    } catch (hljsError) {
      console.error("Syntax highlighting error:", errorNameForLog(hljsError));
    }
    this.markHiddenChars(root); // INV-101 (4): after the colors, which write the code again
  }

  /**
   * Highlight one code block (5.8.1). A block longer than
   * CONFIG.rendering.highlightMaxChars stays plain text: highlight.js has
   * language patterns that are quadratic in a long block. A block without
   * a language takes the one detected from its first highlightDetectChars
   * characters (detection runs every language over the text), and the whole
   * block is highlighted in it.
   * @purity non-pure
   * @param {HTMLElement} block - a code element
   */
  _highlight(block) {
    const { highlightDetectChars, highlightMaxChars } = CONFIG.rendering;
    const text = block.textContent;
    if (text.length > highlightMaxChars) {
      block.classList.add("hljs"); // the code color of a highlighted block, no tokens
      return;
    }
    if (!this._hasLanguage(block)) {
      const detected = /** @type {HljsApi} */ (this.hljs).highlightAuto(text.slice(0, highlightDetectChars)).language;
      block.classList.add(`language-${detected || "plaintext"}`);
    }
    // the code is written again from its text: the marks of code drawn
    // before highlight.js had run go first (no element in it), and come back
    unmarkHiddenChars(block);
    /** @type {HljsApi} */ (this.hljs).highlightElement(block);
    this.markHiddenChars(block);
  }

  /**
   * Whether highlight.js takes the block's language (or no-highlight) from
   * its classes or its pre's, as highlightElement reads them: language-* /
   * lang-* (the same pattern as its languageDetectRe, so "language--" of a
   * fence whose info string is "-" is no language), or a class that names
   * a language.
   * @purity semi-pure-mutable
   * @param {HTMLElement} block
   * @returns {boolean}
   */
  _hasLanguage(block) {
    const classes = `${block.className} ${/** @type {Element|null} */ (block.parentNode)?.className ?? ""}`;
    if (/\blang(?:uage)?-([\w-]+)\b/i.test(classes)) return true;
    return classes.split(/\s+/).some((name) => /^no-?highlight$/i.test(name) || (name !== "" && Boolean(/** @type {HljsApi} */ (this.hljs).getLanguage(name))));
  }
}
