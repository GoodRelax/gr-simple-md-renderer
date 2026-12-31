import { CONFIG } from "../config.ts";
import { isLinkableUrl, isSameUrl } from "../linkAddresses.ts";

/**
 * Spec: INV-69, INV-72 (a).
 * Why: The clipboard is read inside the browser only, and nothing is fetched (no page title, ruling V2).
 */
export default class ClipboardLink {
  // Section: semi-pure-immutable

  /** @purity semi-pure-immutable */
  static urlOptions(): { schemes: string[]; maxLength: number } {
    return { schemes: CONFIG.edit.linkSchemes, maxLength: CONFIG.edit.maxPastedUrlLength };
  }

  // Section: semi-pure-mutable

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
    return isLinkableUrl(text, schemes, maxLength) ? text.trim() : null;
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
    const isUrl = (a: Element) => isSameUrl(a.getAttribute("href"), url);
    const anchors = [...doc.querySelectorAll("a[href]")].filter(isUrl);
    if (anchors.length !== 1) return null;
    const text = anchors[0].textContent.replace(/\r\n?|\n/g, " ").trim();
    return text === "" ? null : text;
  }

  /**
   * Why: DOMParser runs no script and loads no image, so the document is inert.
   * @purity semi-pure-mutable
   */
  static _parseHtml(html: string) {
    return new DOMParser().parseFromString(html, "text/html");
  }

  // Section: non-pure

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
    if (!copied || !isLinkableUrl(copied.plainText, schemes, maxLength)) return null;
    const { plainText, html } = copied;
    const url = (plainText as string).trim();
    return { url, text: html ? ClipboardLink.linkTextOf(html, url, parseHtml) : null };
  }

  /**
   * Summary: The method shall read the first text/plain and the first text/html of the clipboard, and return null for a clipboard that cannot be read or holds one over the size limit.
   * Spec: INV-69 (43).
   * @purity non-pure
   */
  static async _readPlainAndHtml(clipboard: Clipboard): Promise<{ plainText: string | null; html: string | null } | null> {
    if (typeof clipboard.read !== "function") {
      if (typeof clipboard.readText === "function") return { plainText: await clipboard.readText(), html: null };
      return null;
    }

    let plainText = null;
    let html = null;
    for (const item of (await clipboard.read()) ?? []) {
      const types = [...(item.types ?? [])];
      if (plainText === null && types.includes("text/plain")) {
        plainText = await ClipboardLink._readItemText(item, "text/plain");
        if (plainText === null) return null;
      }
      if (html === null && types.includes("text/html")) {
        html = await ClipboardLink._readItemText(item, "text/html");
        if (html === null) return null;
      }
    }
    return { plainText, html };
  }

  /** @purity non-pure */
  static async _readItemText(item: ClipboardItem, type: string): Promise<string | null> {
    const blob = await item.getType(type);
    if (blob.size > CONFIG.fileDrop.maxBytes) return null;
    return blob.text();
  }
}
