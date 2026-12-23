import { CONFIG } from "../config.ts";
import InlineRuns from "./InlineRuns.ts";
import type { InlineLink } from "./InlineRuns.ts";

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
   * @param schemes - CONFIG.edit.linkSchemes ("https:", ...)
   * @param maxLength - CONFIG.edit.maxPastedUrlLength
   */
  static isLinkableUrl(text: string | null, schemes: string[], maxLength: number): boolean {
    if (typeof text !== "string") return false;
    const s = text.trim();
    const isWrittenAsUrl = s !== "" && s.length <= maxLength && !NOT_IN_URL.test(s);
    if (!isWrittenAsUrl) return false;
    let url;
    try {
      url = new URL(s);
    } catch {
      return false;
    }
    return schemes.includes(url.protocol);
  }

  /** @purity semi-pure-immutable */
  static urlOptions(): { schemes: string[]; maxLength: number } {
    return { schemes: CONFIG.edit.linkSchemes, maxLength: CONFIG.edit.maxPastedUrlLength };
  }

  /**
   * Spec: INV-69 (iii).
   * Summary: The op shall put an inline link to toDestination(url) on a selection, where url is also the new text of a bare URL or an autolink there, and hasStrictEnds (the Ctrl+V link) keeps out of a code span, an HTML tag and a link destination.
   * @purity pure
   */
  static linkOp(url: string, hasStrictEnds = false): { kind: "link"; link: InlineLink; url: string; hasStrictEnds: boolean } {
    const text = String(url).trim();
    return { kind: "link", link: InlineRuns.inlineLink(ClipboardLink.toDestination(text)), url: text, hasStrictEnds };
  }

  /**
   * Spec: INV-69.
   * Summary: The method shall read only text/plain, synchronously (no permission), and return null when that is not a URL.
   * @purity semi-pure-mutable
   * @returns the URL without the spaces around it
   */
  static urlFromPasteEvent(
    event: ClipboardEvent | null,
    { schemes, maxLength }: { schemes: string[]; maxLength: number },
  ): string | null {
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
   * @param clipboard - navigator.clipboard (a fake in tests)
   * @returns null: no URL, refused or failed
   */
  static async readUrlAndText(
    clipboard: Clipboard | null,
    { schemes, maxLength, parseHtml = ClipboardLink._parseHtml }: { schemes: string[]; maxLength: number; parseHtml?: (html: string) => Document },
  ): Promise<{ url: string; text: string | null } | null> {
    if (!clipboard) return null;
    let copied;
    try {
      copied = await ClipboardLink._readPlainAndHtml(clipboard);
    } catch {
      return null;
    }
    if (!copied || !ClipboardLink.isLinkableUrl(copied.plainText, schemes, maxLength)) return null;
    const { plainText, html } = copied;
    const url = (plainText as string).trim();
    return { url, text: html ? ClipboardLink.linkTextOf(html, url, parseHtml) : null };
  }

  /**
   * Summary: The method shall read the first text/plain and the first text/html of the clipboard, and return null for a clipboard that cannot be read.
   * @purity non-pure
   */
  static async _readPlainAndHtml(clipboard: Clipboard): Promise<{ plainText: string | null; html: string | null } | null> {
    if (typeof clipboard.read === "function") {
      let plainText = null;
      let html = null;
      for (const item of (await clipboard.read()) ?? []) {
        const types = [...(item.types ?? [])];
        if (plainText === null && types.includes("text/plain")) plainText = await (await item.getType("text/plain")).text();
        if (html === null && types.includes("text/html")) html = await (await item.getType("text/html")).text();
      }
      return { plainText, html };
    }
    if (typeof clipboard.readText === "function") return { plainText: await clipboard.readText(), html: null };
    return null;
  }

  /**
   * Summary: The method shall make newlines spaces, drop the spaces around the text, and return null for none, more than one, or an empty text.
   * @purity semi-pure-mutable
   */
  static linkTextOf(html: string, url: string, parseHtml: (html: string) => Document = ClipboardLink._parseHtml): string | null {
    let doc;
    try {
      doc = parseHtml(html);
    } catch {
      return null;
    }
    /** @purity pure */
    const isUrl = (a: Element) => ClipboardLink._isSameUrl(a.getAttribute("href"), url);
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
   */
  static toDestination(url: string): string {
    const s = String(url).trim().replace(/\\/g, "%5C");
    if (!/[<>]/.test(s) && ClipboardLink._hasBalancedParentheses(s)) return s;
    return `<${s.replace(/</g, "%3C").replace(/>/g, "%3E")}>`;
  }

  /** @purity pure */
  static _hasBalancedParentheses(s: string) {
    let depth = 0;
    for (const ch of s) {
      if (ch === "(") depth++;
      else if (ch === ")" && --depth < 0) return false;
    }
    return depth === 0;
  }

  /** @purity pure */
  static _isSameUrl(href: unknown, url: string) {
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
   */
  static _parseHtml(html: string) {
    return new DOMParser().parseFromString(html, "text/html");
  }
}
