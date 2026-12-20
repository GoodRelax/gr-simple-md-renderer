import { escapeHtml } from "../utils.js";
import { CONFIG } from "../config.js";
import ExternalImageGate from "./ExternalImageGate.js";
import { APP_ID_PREFIX } from "../libraryNames.js";
import { markHiddenChars, unmarkHiddenChars, firstTextNode } from "../hiddenCharMarks.js";
import { errorNameForLog } from "../textTransforms.js";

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

/** @typedef {typeof import("marked").marked} MarkedApi */
/** @typedef {import("highlight.js").HLJSApi} HljsApi */
/** @typedef {import("./MarkdownBlockModel.js").MarkdownBlock} MarkdownBlock */
/** @typedef {import("./MarkdownBlockModel.js").BlockLinks} BlockLinks */

// Why: A model's links object gets a number that is never reused, so the HTML cache keys stay unique.
/** @type {WeakMap<object, number>} */
const LINKS_IDS = new WeakMap();
let nextLinksId = 1;

/**
 * Spec: INV-42, 5.14.3.
 * Why: The number is part of the HTML cache key, so a changed definition re-renders the blocks.
 * Why: links is always MarkdownBlockModel.links: it never changes (freezeLinks) and stays the same object while the definitions do (sameLinks), so the number stands for them; a whole definition in every block key would cost memory of blocks x definition length.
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
    this._missing = new Set(); // Spec: INV-81.
    // Spec: INV-81 (3).
    // Why: Math pending HTML is chosen by these sets, not by the text, because a document may write the same class.
    /** @type {Set<string>} */
    this._mathPendingHtml = new Set();
    /** @type {Set<number>} */
    this._mathPendingWritten = new Set(); // Summary: The field shall hold the ids of the blocks written in place with a formula shown pending.
    this._mathCountAtWrite = 0; // Summary: The field shall hold math.pendingCount() at the last markWrittenInPlace.
    this._mathCountSeen = 0; // Summary: The field shall hold math.pendingCount() at the last takeMissingLibraries.
    // Why: A private DOMPurify instance keeps our hook from changing what mermaid sees, because mermaid sanitizes its labels with the same bundled DOMPurify.
    this.purify = purify(window);
    // Why: The configuration is set once, because a config passed per call is cloned and parsed again on every call (DOMPurify), which for the ~15,000 blocks of a 1 MB document cost more than the sanitizing itself.
    this.purify.setConfig(/** @type {import("dompurify").Config} */ (PURIFY_CONFIG));
    this.imageGate = imageGate;
    /** @purity non-pure */
    this.purify.addHook("afterSanitizeAttributes", (/** @type {Element} */ node) => {
      // Spec: INV-81 (5).
      // Why: The app keeps these ids for itself, so a document's own id like a library's data block id is dropped; the attribute is read because a form's "id" property may be a field of it.
      if (node.getAttribute?.("id")?.toLowerCase().startsWith(APP_ID_PREFIX)) node.removeAttribute("id");
      this.imageGate.neutralize(node); // Spec: INV-19.
    });
    // Why: Wrappers are known by reference only (Q1), because a user-written class="md-block" or data-block-id must never be trusted.
    /** @type {Map<string, string>} */
    this._htmlCache = new Map(); // Summary: The field shall hold the sanitized HTML for each key of raw and links signature.
    /** @type {Map<number, HTMLElement>} */
    this._wrapperById = new Map();
    /** @type {Map<number, string>} */
    this._htmlById = new Map();
    /** @type {WeakMap<Element, number>} */
    this._idByWrapper = new WeakMap();
    /** @type {Set<number>} */
    this._staleIds = new Set(); // Summary: The field shall hold the ids of the kept wrappers that show older HTML (Q-d1).
    /** @type {Map<number, HTMLElement>} */
    this._tabById = new Map(); // Spec: INV-29 (b).
    /** @type {Map<number, string>} */
    this._writtenKeys = new Map(); // Spec: INV-47.
    /** @type {WeakSet<Element>} */
    this._tabs = new WeakSet();
    /** @type {HTMLElement|null} */
    this._emptyBlock = null;
    /** @type {{element: HTMLElement, afterBlockId: number|null}|null} */
    this._gap = null; // Spec: INV-73.
    /** @type {ReadonlyArray<HTMLElement>|null} */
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
   * @param {string|null} mark - the reload mark of the document, or null
   */
  setImageReloadMark(mark) {
    this.imageGate.setReloadMark(mark);
  }

  // Section: HTML generation (no DOM writes)

  /**
   * Spec: INV-41.
   * Why: Block tokens only: each block's HTML comes from a full lexing of that block (blockHtml), so the inline pass here was wasted work (about two thirds of the lexing of a commit on a 1 MB document).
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
   * Spec: INV-67 (7).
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
   * Spec: INV-71 (6).
   * @purity semi-pure-immutable
   * @param {string} src
   * @returns {import("marked").TokensList}
   */
  lexFull(src) {
    return new this.marked.Lexer(this.marked.defaults).lex(src);
  }

  /**
   * Spec: INV-71 (6).
   * @purity semi-pure-immutable
   * @param {import("marked").Token[]|import("marked").TokensList} tokens
   * @param {(token: import("marked").Token) => void} fn
   */
  walkTokens(tokens, fn) {
    this.marked.walkTokens(tokens, fn);
  }

  /**
   * Summary: The method shall turn a parse error into an escaped error message (the caller logs it).
   * Summary: The method shall only make HTML and write nothing to the page (F-A1), while the DOMPurify hook changes only the nodes of the fragment being sanitized.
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
   * Summary: The method shall resolve reference links against the whole document's definitions (links), as a whole-document parse does.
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
   * Spec: INV-62, INV-47.
   * Summary: The method shall return the sanitized HTML of one table cell's text, in which an escaped pipe is a pipe, as marked's tables read a cell.
   * Why: The inline tokens use the same marked setup (KaTeX included), the document's reference definitions and the same private DOMPurify with its hook, so a cell renders as in the document; the caller writes the HTML and then runs the image gate on it.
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

  // Section: DOM writes

  /**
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
   * Spec: 5.14.4.
   * Summary: The method shall start with an empty HTML cache and render every block of the model.
   * @purity non-pure
   * @param {import("./MarkdownBlockModel.js").default} model
   */
  renderBlocks(model) {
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
   * @param {import("./MarkdownBlockModel.js").default} renderedModel - the model now on screen
   * @param {import("./MarkdownBlockModel.js").default} currentModel - the model to show
   * @param {number|null} [keepBlockId]
   * @returns {HTMLElement[]}
   */
  replaceBlocks(renderedModel, currentModel, keepBlockId = null) {
    void renderedModel; // Why: renderedModel is unused, because the wrappers on screen are tracked by id.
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
      // Spec: INV-73.
      // Why: The open gap editor stays where it was opened, so it is spliced back into the new order after its block.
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

  // Section: Block identity (Q1): by reference, never by attributes

  /**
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
   * Spec: INV-73, INV-51.
   * Summary: The method shall return the wrappers of the blocks on screen, in their order, without the empty block and an open gap editor.
   * Why: The list is kept until the order changes (a render; or the preview was written by another view), because the mouse asks for it on every frame.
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
   * Spec: INV-73.
   * Summary: The method shall put the wrapper of a gap editor in the gap after a block (null: before the first block) and keep it there through partial renders until removeGapEditor().
   * Why: When the wrapper of afterBlockId is not drawn yet (a commit just before), the gap wrapper goes before the wrapper of nextBlockId, so the gap still has a place.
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
   * @returns {HTMLElement|null}
   */
  getEmptyBlockElement() {
    return this._emptyBlock;
  }

  /**
   * Spec: INV-29, INV-62.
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
   * Spec: INV-29 (b).
   * Why: The tab is found by reference, because a user-written class="grsmd-table-tab" must not count as one.
   * @purity semi-pure-mutable
   * @param {Node|null} node
   * @returns {boolean}
   */
  isTableTab(node) {
    const el = node?.nodeType === Node.TEXT_NODE ? node.parentNode : node;
    return Boolean(el) && this._tabs.has(/** @type {Element} */ (el));
  }

  /**
   * Spec: INV-47, INV-43.
   * @purity non-pure
   * @param {HTMLElement} root
   */
  applyImageGate(root) {
    this.imageGate.apply(root);
  }

  /**
   * Spec: INV-101 (4).
   * Summary: The caller shall never pass an open cell as root, because it shows the INV-70 marks only.
   * @purity non-pure
   * @param {HTMLElement} root
   */
  markHiddenChars(root) {
    const textStart = this._bodyStartsWithBom ? firstTextNode(this.preview) : null;
    markHiddenChars(root, { skip: NO_HIDDEN_MARKS, textStart });
  }

  /**
   * Spec: INV-63.
   * Why: A cell about to open for editing has its text and HTML read without the marks.
   * @purity non-pure
   * @param {HTMLElement} root
   */
  unmarkHiddenChars(root) {
    unmarkHiddenChars(root);
  }

  /**
   * Spec: INV-47, INV-51.
   * Why: Partial renders take the wrapper as showing the block for as long as its text and the link definitions stay the same, so it is not drawn again when it is released; only the text is recorded, because the block's HTML is not made for it (a big table's), and when the text changes later the block is drawn as changed.
   * @purity non-pure
   * @param {{id: number, raw: string}} block
   * @param {BlockLinks} links - MarkdownBlockModel.links
   */
  markWrittenInPlace(block, links) {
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
   * @param {{raw: string}} block
   * @param {BlockLinks} links - MarkdownBlockModel.links
   * @returns {string}
   */
  cachedBlockHtml(block, links) {
    return this._cachedHtml(block, links, assignLinksId(links));
  }

  /**
   * @purity semi-pure-mutable
   * @param {number} blockId
   * @returns {boolean}
   */
  isStale(blockId) {
    return this._staleIds.has(blockId);
  }

  // Section: Libraries that run on demand (INV-81)

  /**
   * Summary: The method shall color the code from now on for "hljs" and draw the math for "katex" (the HTML that shows a formula pending is made again).
   * @purity non-pure
   * @param {string} name
   * @param {import("../libraryNames.js").Library|null} library
   */
  useLibrary(name, library) {
    if (name === "hljs") this.hljs = /** @type {HljsApi} */ (library);
    if (name !== "katex" || !this.math) return;
    this.math.useKatex(/** @type {import("../lazyMath.js").KatexLike} */ (library));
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
   * Spec: 11-g.
   * Summary: The method shall tell whether HTML that shows a formula waiting for KaTeX is kept (the preview, the cache or a block written in place), as isShownWithout asks.
   * @purity semi-pure-mutable
   * @returns {boolean}
   */
  hasPendingMath() {
    return this._mathPendingHtml.size > 0 || this._mathPendingWritten.size > 0;
  }

  /**
   * Spec: 11-g.
   * @purity semi-pure-mutable
   * @returns {boolean}
   */
  hasPendingHighlight() {
    if (this.hljs) return false;
    return /** @type {HTMLElement[]} */ ([...this.preview.querySelectorAll(HIGHLIGHT_SELECTOR)]).some((block) => !block.classList.contains("hljs"));
  }

  /**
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

  // Section: internals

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
   * Spec: 5.14.3.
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
   * Summary: The method shall build the wrapper in code and put only the sanitized HTML of the document into it.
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
   * Spec: INV-29 (b).
   * Why: The "Markdown" tab (7.1) is made in code and known by reference, and the class is for the look only; it is shown in edit mode only (style.css).
   * @purity non-pure
   * @param {HTMLElement} wrapper
   * @param {number} blockId
   */
  _addTableTab(wrapper, blockId) {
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
   * Spec: INV-49.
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
   * @purity non-pure
   * @param {HTMLElement} root
   */
  _afterInsert(root) {
    this.imageGate.apply(root);
    try {
      const blocks = /** @type {NodeListOf<HTMLElement>} */ (root.querySelectorAll(HIGHLIGHT_SELECTOR));
      if (!this.hljs) {
        // Spec: INV-81.
        if (blocks.length > 0) this._missing.add("hljs");
      } else {
        /** @purity non-pure */
        blocks.forEach((block) => this._highlight(block));
      }
    } catch (hljsError) {
      console.error("Syntax highlighting error:", errorNameForLog(hljsError));
    }
    this.markHiddenChars(root); // Why: The colors write the code again, so the INV-101 (4) marks run after them.
  }

  /**
   * Spec: 5.8.1.
   * Why: A block longer than CONFIG.rendering.highlightMaxChars stays plain text, because highlight.js has language patterns that are quadratic in a long block.
   * Why: A block without a language takes the one detected from its first highlightDetectChars characters (detection runs every language over the text), and the whole block is highlighted in it.
   * @purity non-pure
   * @param {HTMLElement} block - a code element
   */
  _highlight(block) {
    const { highlightDetectChars, highlightMaxChars } = CONFIG.rendering;
    const text = block.textContent;
    if (text.length > highlightMaxChars) {
      block.classList.add("hljs"); // Why: The hljs class gives the code color of a highlighted block, so an over-long block gets that color with no tokens.
      return;
    }
    if (!this._hasLanguage(block)) {
      const detected = /** @type {HljsApi} */ (this.hljs).highlightAuto(text.slice(0, highlightDetectChars)).language;
      block.classList.add(`language-${detected || "plaintext"}`);
    }
    // Why: The code is written again from its text, so the marks of code drawn before highlight.js had run go first (no element in it), and come back afterwards.
    unmarkHiddenChars(block);
    if (this._canHighlight(block)) {
      // Spec: CON-03.
      // Why: highlightElement logs a block that holds elements (raw HTML) and then colors its text alone, so the elements go first.
      if (block.children.length > 0) block.textContent = text;
      /** @type {HljsApi} */ (this.hljs).highlightElement(block);
    }
    this.markHiddenChars(block);
  }

  /**
   * Spec: CON-03.
   * Why: highlightElement changes nothing in a block of a language it does not know or with data-highlighted (raw HTML can carry it), but it logs the block with its text.
   * Why: It also leaves a no-highlight block as it is, so the elements in that block must stay.
   * @purity semi-pure-mutable
   * @param {HTMLElement} block
   * @returns {boolean}
   */
  _canHighlight(block) {
    if (block.dataset.highlighted) return false;
    const classes = this._classesOf(block);
    const named = LANGUAGE_CLASS_RE.exec(classes);
    if (named !== null) return Boolean(/** @type {HljsApi} */ (this.hljs).getLanguage(named[1]));
    return !NO_HIGHLIGHT_RE.test(this._plainLanguageOf(classes));
  }

  /**
   * Summary: The method shall return the first class that is a language name or no-highlight, as highlightElement reads the classes when none is language-* or lang-*, or "" when there is none.
   * @purity semi-pure-mutable
   * @param {string} classes - _classesOf
   * @returns {string}
   */
  _plainLanguageOf(classes) {
    return classes.split(/\s+/).find((name) => NO_HIGHLIGHT_RE.test(name) || (name !== "" && Boolean(/** @type {HljsApi} */ (this.hljs).getLanguage(name)))) ?? "";
  }

  /**
   * Summary: The method shall return the classes of the block and of its pre, where highlightElement reads the language.
   * @purity semi-pure-mutable
   * @param {HTMLElement} block
   * @returns {string}
   */
  _classesOf(block) {
    return `${block.className} ${/** @type {Element|null} */ (block.parentNode)?.className ?? ""}`;
  }

  /**
   * Summary: The method shall tell whether the block names a language, known to highlight.js or not, or no-highlight.
   * @purity semi-pure-mutable
   * @param {HTMLElement} block
   * @returns {boolean}
   */
  _hasLanguage(block) {
    const classes = this._classesOf(block);
    return LANGUAGE_CLASS_RE.test(classes) || this._plainLanguageOf(classes) !== "";
  }
}
