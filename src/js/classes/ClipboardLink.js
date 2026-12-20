import { CONFIG } from "../config.js";
import InlineRuns from "./InlineRuns.js";

// Spec: INV-69.
// Summary: The pattern shall match the C0 controls (the tab too), DEL, the C1 controls, any white space, the soft hyphen, the bidirectional controls, the deprecated format characters, U+180E, the zero width characters and U+FEFF.
// Why: new URL() would drop or encode them, so what is checked would not be what is written.
const NOT_IN_URL = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff]|\s/;

/**
 * Spec: INV-69, INV-72 (a).
 * Why: The clipboard is read inside the browser only, and nothing is fetched (no page title, ruling V2).
 */
export default class ClipboardLink {
  /**
   * Spec: INV-69.
   * Summary: The method shall check the string as it is written (toDestination).
   * @purity pure
   * @param {string|null} text
   * @param {string[]} schemes - CONFIG.edit.linkSchemes ("https:", ...)
   * @param {number} maxLength - CONFIG.edit.maxPastedUrlLength
   * @returns {boolean}
   */
  static isLinkableUrl(text, schemes, maxLength) {
    if (typeof text !== "string") return false;
    const s = text.trim();
    if (s === "" || s.length > maxLength || NOT_IN_URL.test(s)) return false;
    let url;
    try {
      url = new URL(s);
    } catch {
      return false;
    }
    return schemes.includes(url.protocol);
  }

  /**
   * @purity semi-pure-immutable
   * @returns {{schemes: string[], maxLength: number}}
   */
  static urlOptions() {
    return { schemes: CONFIG.edit.linkSchemes, maxLength: CONFIG.edit.maxPastedUrlLength };
  }

  /**
   * Spec: INV-69 (iii).
   * Summary: The op shall put an inline link to toDestination(url) on a selection, where url is also the new text of a bare URL or an autolink there, and strictEnds (the Ctrl+V link) keeps out of a code span, an HTML tag and a link destination.
   * @purity pure
   * @param {string} url
   * @param {boolean} [strictEnds]
   * @returns {{kind: "link", link: import("./InlineRuns.js").InlineLink, url: string, strictEnds: boolean}}
   */
  static linkOp(url, strictEnds = false) {
    const text = String(url).trim();
    return { kind: "link", link: InlineRuns.inlineLink(ClipboardLink.toDestination(text)), url: text, strictEnds };
  }

  /**
   * Spec: INV-69.
   * Summary: The method shall read only text/plain, synchronously (no permission), and return null when that is not a URL.
   * @purity semi-pure-mutable
   * @param {ClipboardEvent|null} event
   * @param {{schemes: string[], maxLength: number}} options
   * @returns {string|null} the URL without the spaces around it
   */
  static urlFromPasteEvent(event, { schemes, maxLength }) {
    const data = event?.clipboardData;
    if (!data || typeof data.getData !== "function") return null;
    const text = data.getData("text/plain");
    return ClipboardLink.isLinkableUrl(text, schemes, maxLength) ? text.trim() : null;
  }

  /**
   * Spec: INV-69.
   * Summary: The method shall return the URL of the clipboard's text/plain and, when its text/html has exactly one a element with that href, that element's text.
   * Summary: The method shall use clipboard.read() when there is one, else readText(), and ask only once when a read is refused or fails.
   * Why: The HTML is parsed into an inert document (no script runs, no image loads)
   * and only text is taken from it, so it never goes into the page.
   * @purity non-pure
   * @param {Clipboard|null|undefined} clipboard - navigator.clipboard (a fake in tests)
   * @param {{schemes: string[], maxLength: number, parseHtml?: (html: string) => Document}} options
   * @returns {Promise<{url: string, text: string|null}|null>} null: no URL, refused or failed
   */
  static async readUrlAndText(clipboard, { schemes, maxLength, parseHtml = ClipboardLink._parseHtml }) {
    if (!clipboard) return null;
    let plainText = null;
    let html = null;
    try {
      if (typeof clipboard.read === "function") {
        for (const item of (await clipboard.read()) ?? []) {
          const types = [...(item.types ?? [])];
          if (plainText === null && types.includes("text/plain")) plainText = await (await item.getType("text/plain")).text();
          if (html === null && types.includes("text/html")) html = await (await item.getType("text/html")).text();
        }
      } else if (typeof clipboard.readText === "function") {
        plainText = await clipboard.readText();
      } else {
        return null;
      }
    } catch {
      return null;
    }
    if (!ClipboardLink.isLinkableUrl(plainText, schemes, maxLength)) return null;
    const url = /** @type {string} */ (plainText).trim();
    return { url, text: html ? ClipboardLink.linkTextOf(html, url, parseHtml) : null };
  }

  /**
   * Summary: The method shall make newlines spaces, drop the spaces around the text, and return null for none, more than one, or an empty text.
   * @purity semi-pure-mutable
   * @param {string} html
   * @param {string} url
   * @param {(html: string) => Document} [parseHtml]
   * @returns {string|null}
   */
  static linkTextOf(html, url, parseHtml = ClipboardLink._parseHtml) {
    let doc;
    try {
      doc = parseHtml(html);
    } catch {
      return null;
    }
    /**
     * @purity pure
     * @param {Element} a
     */
    const isUrl = (a) => ClipboardLink._sameUrl(a.getAttribute("href"), url);
    const anchors = [...doc.querySelectorAll("a[href]")].filter(isUrl);
    if (anchors.length !== 1) return null;
    const text = anchors[0].textContent.replace(/\r\n?|\n/g, " ").trim();
    return text === "" ? null : text;
  }

  /**
   * Spec: INV-69.
   * Summary: The method shall write "\" as %5C, and with "<", ">" or unbalanced parentheses write the destination as <...> with "<" ">" as %3C %3E, without a normalization by new URL().
   * Why: A URL that passed isLinkableUrl has no white space, so none is escaped here.
   * Why: In a table cell the writer (InlineRuns) writes the pipes as \|, so none is escaped here.
   * @purity pure
   * @param {string} url
   * @returns {string}
   */
  static toDestination(url) {
    const s = String(url).trim().replace(/\\/g, "%5C");
    if (!/[<>]/.test(s) && ClipboardLink._balanced(s)) return s;
    return `<${s.replace(/</g, "%3C").replace(/>/g, "%3E")}>`;
  }

  /**
   * @purity pure
   * @param {string} s
   */
  static _balanced(s) {
    let depth = 0;
    for (const ch of s) {
      if (ch === "(") depth++;
      else if (ch === ")" && --depth < 0) return false;
    }
    return depth === 0;
  }

  /**
   * @purity pure
   * @param {unknown} href
   * @param {string} url
   */
  static _sameUrl(href, url) {
    if (typeof href !== "string") return false;
    const h = href.trim();
    if (h === url) return true;
    try {
      return new URL(h).href === new URL(url).href;
    } catch {
      return false;
    }
  }

  /**
   * Why: DOMParser runs no script and loads no image, so the document is inert.
   * @purity semi-pure-mutable
   * @param {string} html
   */
  static _parseHtml(html) {
    return new DOMParser().parseFromString(html, "text/html");
  }
}
