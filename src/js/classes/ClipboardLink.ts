import { CONFIG } from "../config.ts";
import InlineRuns from "./InlineRuns.ts";
import type { InlineLink } from "./InlineRuns.ts";

// Spec: INV-69.
// Summary: The characters are C0 controls (the tab too), DEL, C1 controls, any white space (\s), the soft hyphen, the bidirectional controls (U+061C, U+200E / 200F, U+202A to 202E, U+2066 to 2069), the deprecated format characters (U+206A to 206F), U+180E, the zero width characters (U+200B to 200D, U+2060 to 2064) and U+FEFF.
// Why: new URL() would drop or encode them, so what is checked would not be what is written.
const NOT_IN_URL = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff]|\s/;

/**
 * Spec: INV-69, INV-72 (a).
 * Why: The clipboard is read inside the browser only, and nothing is fetched (no page title, ruling V2).
 */
export default class ClipboardLink {
  /**
   * Spec: INV-69.
   * Summary: The checked string is the one written (toDestination).
   * @purity pure
   * @param schemes - CONFIG.edit.linkSchemes ("https:", ...)
   * @param maxLength - CONFIG.edit.maxPastedUrlLength
   */
  static isLinkableUrl(text: string | null, schemes: string[], maxLength: number): boolean {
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
   * Summary: The settings are CONFIG.edit.linkSchemes and maxPastedUrlLength.
   * @purity semi-pure-immutable
   */
  static urlOptions(): { schemes: string[]; maxLength: number } {
    return { schemes: CONFIG.edit.linkSchemes, maxLength: CONFIG.edit.maxPastedUrlLength };
  }

  /**
   * Spec: INV-69 (iii).
   * Summary: The op puts an inline link to toDestination(url) on a selection, url is also the new text of a bare URL or an autolink there, and strictEnds (the Ctrl+V link) keeps out of a code span, an HTML tag and a link destination.
   * @purity pure
   */
  static linkOp(url: string, strictEnds = false): { kind: "link"; link: InlineLink; url: string; strictEnds: boolean } {
    const text = String(url).trim();
    return { kind: "link", link: InlineRuns.inlineLink(ClipboardLink.toDestination(text)), url: text, strictEnds };
  }

  /**
   * Spec: INV-69.
   * Summary: Only its text/plain is read, synchronously (no permission), and the result is null when that is not a URL.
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
   * Summary: The URL comes from the clipboard's text/plain and, when its text/html has exactly one a element with that href, that element's text.
   * Why: clipboard.read() is used when there is one, else readText(), and a refused or failed read is not asked again.
   * Why: The HTML is parsed into an inert document (no script runs, no image loads)
   * and only text is taken from it, so it never goes into the page.
   * @purity non-pure
   * @param clipboard - navigator.clipboard (a fake in tests)
   * @returns null: no URL, refused or failed
   */
  static async readUrlAndText(
    clipboard: Clipboard | null | undefined,
    { schemes, maxLength, parseHtml = ClipboardLink._parseHtml }: { schemes: string[]; maxLength: number; parseHtml?: (html: string) => Document },
  ): Promise<{ url: string; text: string | null } | null> {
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
      return null; // Summary: A refused (NotAllowedError) or failed read is not asked again.
    }
    if (!ClipboardLink.isLinkableUrl(plainText, schemes, maxLength)) return null;
    const url = (plainText as string).trim();
    return { url, text: html ? ClipboardLink.linkTextOf(html, url, parseHtml) : null };
  }

  /**
   * Summary: Newlines are spaces, the spaces around the text are dropped, and the result is null for none, more than one, or an empty text.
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
    const isUrl = (a: Element) => ClipboardLink._sameUrl(a.getAttribute("href"), url);
    const anchors = [...doc.querySelectorAll("a[href]")].filter(isUrl);
    if (anchors.length !== 1) return null;
    const text = anchors[0].textContent.replace(/\r\n?|\n/g, " ").trim();
    return text === "" ? null : text;
  }

  /**
   * Spec: INV-69.
   * Summary: The destination is not normalized by new URL(), "\" is written as %5C, and with "<", ">" or unbalanced parentheses it is written <...> with "<" ">" as %3C %3E.
   * Why: A URL that passed isLinkableUrl has no white space, so none is escaped here.
   * Why: In a table cell the writer (InlineRuns) writes the pipes as \|, so none is escaped here.
   * @purity pure
   */
  static toDestination(url: string): string {
    const s = String(url).trim().replace(/\\/g, "%5C");
    if (!/[<>]/.test(s) && ClipboardLink._balanced(s)) return s;
    return `<${s.replace(/</g, "%3C").replace(/>/g, "%3E")}>`;
  }

  /** @purity pure */
  static _balanced(s: string) {
    let depth = 0;
    for (const ch of s) {
      if (ch === "(") depth++;
      else if (ch === ")" && --depth < 0) return false;
    }
    return depth === 0;
  }

  /** @purity pure */
  static _sameUrl(href: unknown, url: string) {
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
