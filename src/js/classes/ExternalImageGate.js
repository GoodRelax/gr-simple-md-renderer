import { CONFIG } from "../config.js";
import { markSrcsetForReload, markUrlForReload } from "../imageReloadMark.js";
import { srcsetCandidates } from "../srcset.js";
import { stripUrlEnds } from "../urlEnds.js";

const SVG_NS = "http://www.w3.org/2000/svg";

// Spec: INV-19.
// Summary: Only these schemes are guaranteed not to touch the network, and a local URL starts with data: or blob: after stripUrlEnds (the characters URL parsing strips).
// Why: Everything else is external (http(s), protocol-relative "//host", and
// relative paths), because the document is pasted or dropped, so a relative path
// would resolve against the host serving this app, which is a request the author
// of the .md controls.
// Why: URL parsing strips only C0 controls and SPACE, so a candidate that starts with U+00A0 or U+3000 is a relative URL.
const LOCAL_URL = /^(?:data|blob):/i;

const PENDING_SRC = "data-external-src";
const PENDING_SRCSET = "data-external-srcset";
const PLACEHOLDER_CLASS = "external-image-placeholder";

// Summary: These are the attributes (other than <img src/srcset>) that DOMPurify keeps by default and that make the browser fetch a URL as soon as the element is rendered (<video src/poster>, <audio src>, <source src/srcset>, <track src>, <input type=image src>, <table background>).
// Why: They are removed for good rather than gated, because they are rare in
// Markdown, have no natural placeholder, and media is blocked by the CSP anyway
// (no media-src).
const FETCHING_ATTRS = ["src", "srcset", "poster", "background"];

// Summary: These attributes are parsed as CSS, where url(...) or image-set(...) can fetch a remote resource, and only same-document fragments (url(#id)) and data: survive.
const CSS_ATTRS = [
  "style",
  "fill",
  "stroke",
  "filter",
  "mask",
  "clip-path",
  "marker-start",
  "marker-mid",
  "marker-end",
  "cursor",
];
// Spec: INV-19. Inside url(...), only CSS whitespace (SPACE, TAB, LF, CR, FF) is skipped; U+00A0 and the like stay in the URL.
const CSS_URL = /url\([\t\n\f\r ]*(['"]?)[\t\n\f\r ]*([^'")\t\n\f\r ]*)/gi;
// Why: CSS escapes (u\72l) and string-taking image functions are too easy to
// smuggle a URL through, so any declaration that uses them is dropped.
const CSS_SUSPICIOUS = /\\|image-set\(|\bimage\(|cross-fade\(|\bsrc\(|@import/i;

/**
 * @param {string} value
 * @purity pure
 */
function isLocalUrl(value) {
  return LOCAL_URL.test(stripUrlEnds(value));
}

/**
 * Spec: INV-19, INV-110 (4). Candidate URLs of a srcset value, split by the steps of the HTML srcset parser.
 * @param {string} srcset
 * @returns {string[]}
 * @purity pure
 */
function srcsetUrls(srcset) {
  return srcsetCandidates(srcset).map((candidate) => candidate.url);
}

/**
 * Spec: INV-19. Candidate URLs of a srcset value, split at each comma and its spaces (not the HTML steps).
 * Why: A second reading keeps an external URL held even where srcsetUrls and the browser's parser disagree
 * @param {string} srcset
 * @returns {string[]}
 * @purity pure
 */
function approximateSrcsetUrls(srcset) {
  return srcset
    .split(/,\s*/)
    .map((candidate) => candidate.trim().split(/\s+/)[0])
    .filter(Boolean);
}

/**
 * Spec: INV-19, INV-110 (4). True only when both readings of the srcset value find local URLs alone.
 * @param {string} srcset
 * @returns {boolean}
 * @purity pure
 */
function isLocalSrcset(srcset) {
  return srcsetUrls(srcset).every(isLocalUrl) && approximateSrcsetUrls(srcset).every(isLocalUrl);
}

/**
 * @param {string} value
 * @purity pure
 */
function hasRemoteCssRef(value) {
  if (CSS_SUSPICIOUS.test(value)) return true;
  for (const match of value.matchAll(CSS_URL)) {
    const target = match[2];
    if (!target.startsWith("#") && !isLocalUrl(target)) return true;
  }
  return false;
}

/**
 * @param {string} url
 * @returns {string} host name for display, or the raw value if unparsable
 * @purity semi-pure-immutable
 */
function hostOf(url) {
  try {
    return new URL(url, document.baseURI).host || url;
  } catch (_) {
    return url;
  }
}

/**
 * Spec: CON-12, INV-19, INV-04.
 * Summary: neutralize() is the DOMPurify hook, and apply() replaces each pending image with a click-to-load placeholder, or restores it directly when consent is already active, with consent asked by window.confirm (same UI as PlantUML), held in memory only, and revoked on Clear or when a new file is dropped.
 */
export default class ExternalImageGate {
  /**
   * @param {HTMLElement} preview
   * @purity non-pure
   */
  constructor(preview) {
    this.preview = preview;
    this._granted = false;
    /** Spec: INV-110. The reload mark of the shown document, or null. */
    this._reloadMark = null;
    /** @type {WeakMap<HTMLElement, {img: HTMLImageElement}>} */
    this._held = new WeakMap();

    /** @purity non-pure */
    preview.addEventListener("click", (e) => {
      if (!this._placeholderFrom(e.target)) return;
      // Why: The image may sit inside a link (badges), and the click must not follow it.
      e.preventDefault();
      this.requestConsent();
    });
    /** @purity non-pure */
    preview.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      if (!this._placeholderFrom(e.target)) return;
      e.preventDefault();
      this.requestConsent();
    });
  }

  // Section: Queries

  /**
   * @returns {boolean}
   * @purity semi-pure-mutable
   */
  isGranted() {
    return this._granted;
  }

  // Section: Commands

  /**
   * Summary: This is the DOMPurify afterSanitizeAttributes hook.
   * Why: It runs on every element of the sanitized fragment, before it is
   * inserted into the live document, so no request can start from the attributes it removes.
   * @param {Element} node
   * @purity non-pure
   */
  neutralize(node) {
    if (node.nodeType !== 1) return;
    const tag = node.nodeName.toLowerCase();

    // Why: Only this class may write these markers, so the document's own are never trusted.
    node.removeAttribute(PENDING_SRC);
    node.removeAttribute(PENDING_SRCSET);

    if (tag === "img" && node.namespaceURI !== SVG_NS) {
      this._holdAttribute(node, "src", PENDING_SRC);
      this._holdAttribute(node, "srcset", PENDING_SRCSET);
    } else {
      for (const name of FETCHING_ATTRS) {
        const value = node.getAttribute(name);
        if (value === null) continue;
        const isLocal = name === "srcset" ? isLocalSrcset(value) : isLocalUrl(value);
        if (!isLocal) node.removeAttribute(name);
      }
    }

    // Summary: SVG elements such as <image> and <feImage> load their href, while links (<a>) only navigate.
    if (node.namespaceURI === SVG_NS && tag !== "a") {
      for (const name of ["href", "xlink:href"]) {
        const value = node.getAttribute(name);
        if (value === null) continue;
        if (!value.trim().startsWith("#") && !isLocalUrl(value)) {
          node.removeAttribute(name);
        }
      }
    }

    for (const name of CSS_ATTRS) {
      const value = node.getAttribute(name);
      if (value !== null && hasRemoteCssRef(value)) node.removeAttribute(name);
    }
  }

  /**
   * Spec: INV-43.
   * Summary: The placeholders show for the pending images under root (the whole preview by default), or load right away if consent is active, and a partial render passes the replaced block.
   * @purity non-pure
   * @param {ParentNode} [root]
   */
  apply(root = this.preview) {
    const pending = /** @type {NodeListOf<HTMLImageElement>} */ (
      root.querySelectorAll(`img[${PENDING_SRC}], img[${PENDING_SRCSET}]`)
    );
    /** @purity non-pure */
    pending.forEach((img) => {
      if (this._granted) {
        this._restoreImage(img);
      } else {
        img.replaceWith(this._createPlaceholder(img));
      }
    });
  }

  /**
   * Summary: On OK, consent is kept for later renders and the pending images are loaded.
   * @returns {boolean} true if consent was given
   * @purity non-pure
   */
  requestConsent() {
    const placeholders = /** @type {HTMLElement[]} */ ([
      ...this.preview.querySelectorAll(`.${PLACEHOLDER_CLASS}`),
    ]);
    if (placeholders.length === 0) return false;

    // Why: The sentence is fixed (R14), so the placeholders name the hosts.
    if (!window.confirm(CONFIG.messages.externalImage.consent)) return false;

    this._granted = true;
    /** @purity non-pure */
    placeholders.forEach((placeholder) => {
      const entry = this._held.get(placeholder);
      if (!entry) return;
      this._restoreImage(entry.img);
      placeholder.replaceWith(entry.img);
    });
    return true;
  }

  /**
   * @purity non-pure
   */
  revoke() {
    this._granted = false;
  }

  /**
   * Spec: INV-110 (1)(5). Images loaded from now on carry this mark; null loads them as written.
   * @purity non-pure
   * @param {string|null} mark
   */
  setReloadMark(mark) {
    this._reloadMark = mark;
  }

  // Section: Internals

  /**
   * @param {Element} img
   * @param {string} name - "src" | "srcset"
   * @param {string} pendingName
   * @purity non-pure
   */
  _holdAttribute(img, name, pendingName) {
    const value = img.getAttribute(name);
    if (value === null) return;
    const isLocal = name === "srcset" ? isLocalSrcset(value) : isLocalUrl(value);
    if (isLocal) return;
    img.setAttribute(pendingName, value);
    img.removeAttribute(name);
  }

  /**
   * @param {HTMLImageElement} img
   * @purity non-pure
   */
  _restoreImage(img) {
    const srcset = img.getAttribute(PENDING_SRCSET);
    if (srcset !== null) {
      img.setAttribute("srcset", markSrcsetForReload(srcset, this._reloadMark, document.baseURI));
      img.removeAttribute(PENDING_SRCSET);
    }
    const src = img.getAttribute(PENDING_SRC);
    if (src !== null) {
      img.setAttribute("src", markUrlForReload(src, this._reloadMark, document.baseURI));
      img.removeAttribute(PENDING_SRC);
    }
  }

  /**
   * @param {HTMLImageElement} img
   * @returns {HTMLSpanElement}
   * @purity non-pure
   */
  _createPlaceholder(img) {
    const urls = [];
    const src = img.getAttribute(PENDING_SRC);
    if (src !== null) urls.push(src);
    const srcset = img.getAttribute(PENDING_SRCSET);
    if (srcset !== null) {
      const external = srcsetUrls(srcset).filter((u) => !isLocalUrl(u));
      urls.push(...(external.length > 0 ? external : approximateSrcsetUrls(srcset)));
    }
    const hosts = [...new Set(urls.filter((u) => !isLocalUrl(u)).map(hostOf))];

    // Why: A span, not a <button>, because badges are often wrapped in <a>, and a button
    // inside a link is invalid HTML.
    const placeholder = document.createElement("span");
    placeholder.className = PLACEHOLDER_CLASS;
    placeholder.setAttribute("role", "button");
    placeholder.tabIndex = 0;
    const alt = img.getAttribute("alt")?.trim();
    placeholder.textContent = CONFIG.messages.externalImage.placeholder(
      /** @type {string} */ (alt),
      hosts.join(", "),
    );
    placeholder.title = CONFIG.messages.externalImage.placeholderTitle;

    this._held.set(placeholder, { img });
    return placeholder;
  }

  /**
   * @param {EventTarget|null} target
   * @returns {HTMLElement|null}
   * @purity semi-pure-mutable
   */
  _placeholderFrom(target) {
    if (!(target instanceof Element)) return null;
    const placeholder = /** @type {HTMLElement|null} */ (target.closest(`.${PLACEHOLDER_CLASS}`));
    return placeholder && this.preview.contains(placeholder)
      ? placeholder
      : null;
  }
}
