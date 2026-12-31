import { describe, it, expect, vi } from "vitest";
import ClipboardLink from "../js/classes/ClipboardLink.ts";
import { CONFIG } from "../js/config.ts";
import { toDestination } from "../js/linkMarkdown.ts";
import { isLinkableUrl } from "../js/linkAddresses.ts";
import { linkOp } from "../js/classes/InlineRuns.ts";

// Spec: INV-69, INV-72 (a).
// Why: INV-69's URL condition is used by INV-72 (a) for a changed autolink text.
const SCHEMES = ["http:", "https:", "mailto:"];
const OPTIONS = { schemes: SCHEMES, maxLength: 2048 };

describe("AT-CL-01 isLinkableUrl (pure)", () => {
  it.each([
    ["https://example.com/", true],
    ["  http://example.com/a?b=c  ", true],
    ["mailto:a@example.com", true],
    ["javascript:alert(1)", false],
    ["data:text/html,x", false],
    ["ftp://example.com/", false],
    ["example.com", false],
    ["https://a.example/\nb", false],
    ["", false],
    // Why: No control, white space or hidden character may stand inside, as new URL() would drop or encode it and what is checked would not be what is written (INV-69).
    ["https://a\tb.example", false],
    ["\u0000https://x.example", false],
    ["\u0001https://a.example/", false],
    ["https://x.example/\u0001", false],
    ["https://x.example/a\u0000b", false],
    ["https://a.example/\u0007x", false],
    ["https://a.example/\u001bx", false],
    ["https://x.example/\u007f", false],
    ["https://x.example/\u0085", false],
    ["https://x.example/a b", false],
    ["https://x.example/a\u00a0b", false],
    ["https://x.example/a\u3000b", false],
    ["https://x.example/a\u2028b", false],
    ["https://x.example/a\u2029b", false],
    ["https://x.example/a\u200bb", false],
    ["https://x.example/a\u2060b", false],
    ["https://x.example/a\u00adb", false],
    ["https://x.example/\u202egpj.exe", false],
    ["https://x.example/a\u200eb", false],
    ["https://x.example/a\u2066b", false],
    ["https://x.example/a\ufeffb", false],
    // Why: Letters of other scripts are fine.
    ["https://example.com/\u65e5\u672c", true],
  ])("should answer %j with linkable: %s", (text, expected) => {
    expect(isLinkableUrl(text, SCHEMES, 2048)).toBe(expected);
  });

  it("should not take a URL longer than the limit as one", () => {
    const url = `https://example.com/${"a".repeat(40)}`;
    expect(isLinkableUrl(url, SCHEMES, url.length)).toBe(true);
    expect(isLinkableUrl(url, SCHEMES, url.length - 1)).toBe(false);
    expect(isLinkableUrl(null, SCHEMES, 10)).toBe(false);
  });
});

/** Summary: The function shall make a paste event whose clipboardData holds the given types. */
function pasteEvent(data: Record<string, string>) {
  const getData = vi.fn((type) => data[type] ?? "");
  return { event: { clipboardData: { getData } }, getData };
}

describe("AT-CL-02 urlFromPasteEvent: the paste's text/plain only (INV-69, Ctrl+V)", () => {
  it("should give a URL without the spaces around it and not read the HTML", () => {
    const { event, getData } = pasteEvent({ "text/plain": "  https://example.com/a  ", "text/html": '<a href="https://evil.example/">x</a>' });
    expect(ClipboardLink.urlFromPasteEvent(event as unknown as ClipboardEvent, OPTIONS)).toBe("https://example.com/a");
    expect(getData).toHaveBeenCalledWith("text/plain");
    expect(getData).not.toHaveBeenCalledWith("text/html");
  });

  it("should give null for no URL, another scheme, two lines, too long or no clipboard data", () => {
    for (const text of ["hello", "javascript:alert(1)", "https://a.example/\nhttps://b.example/", ""]) {
      expect(ClipboardLink.urlFromPasteEvent(pasteEvent({ "text/plain": text }).event as unknown as ClipboardEvent, OPTIONS), text).toBeNull();
    }
    const long = `https://example.com/${"a".repeat(30)}`;
    expect(ClipboardLink.urlFromPasteEvent(pasteEvent({ "text/plain": long }).event as unknown as ClipboardEvent, { schemes: SCHEMES, maxLength: 20 })).toBeNull();
    expect(ClipboardLink.urlFromPasteEvent({} as unknown as ClipboardEvent, OPTIONS)).toBeNull();
    expect(ClipboardLink.urlFromPasteEvent(null, OPTIONS)).toBeNull();
  });
});

describe("AT-CL-03 toDestination: the user's string as a link destination (pure)", () => {
  it.each([
    ["https://example.com/a?b=c#d", "https://example.com/a?b=c#d"],
    ["  https://example.com/  ", "https://example.com/"],
    // Why: The user's string is kept, not normalized by new URL().
    ["https://EXAMPLE.com/%7Ex", "https://EXAMPLE.com/%7Ex"],
    ["https://example.com/a\\b", "https://example.com/a%5Cb"],
    ["https://example.com/a_(b)c", "https://example.com/a_(b)c"],
    ["https://example.com/a(b", "<https://example.com/a(b>"],
    ["https://example.com/a)b", "<https://example.com/a)b>"],
    ["https://example.com/<x>", "<https://example.com/%3Cx%3E>"],
    ["mailto:a@example.com", "mailto:a@example.com"],
    // Why: An entity form is kept as typed (marked reads it, a known limit).
    ["https://example.com/?a=1&amp;b=2", "https://example.com/?a=1&amp;b=2"],
  ])("should turn %j into %j", (url, dest) => {
    expect(toDestination(url)).toBe(dest);
  });

  it("should make with linkOp an inline link to the destination, with the URL (trimmed) as the new text of a bare URL", () => {
    const op = linkOp("  https://example.com/a(b  ", true);
    expect(op).toMatchObject({ kind: "link", url: "https://example.com/a(b", hasStrictEnds: true });
    expect(op.link).toMatchObject({ kind: "inline", href: "https://example.com/a(b", dest: "(<https://example.com/a(b>)" });
  });

  it("should write what passed the check, the checked (trimmed) string as the destination, unchanged", () => {
    for (const url of ["https://example.com/p?q=1#f", "mailto:a@example.com", "https://example.com/%7Ex"]) {
      expect(isLinkableUrl(` ${url} `, SCHEMES, 2048)).toBe(true);
      expect(linkOp(` ${url} `).link.href).toBe(url);
    }
  });
});

/** Summary: The function shall make a clipboard item as navigator.clipboard.read() gives it. */
function item(types: Record<string, string>) {
  return {
    types: Object.keys(types),
    getType: vi.fn(async (type: string) => ({
      size: new TextEncoder().encode(types[type]).byteLength,
      text: async () => types[type],
    })),
  };
}

describe("AT-CL-04 readUrlAndText: the button's clipboard read (INV-69, ruling V2)", () => {
  it("should take from read() the URL from text/plain and the text of the one a element with that href", async () => {
    const clipboard = { read: vi.fn(async () => [item({ "text/plain": "https://example.com/", "text/html": '<p>see <a href="https://example.com/"> Example\npage </a></p>' })]), readText: vi.fn() };
    expect(await ClipboardLink.readUrlAndText(clipboard as unknown as Clipboard, OPTIONS)).toEqual({ url: "https://example.com/", text: "Example page" });
    expect(clipboard.readText).not.toHaveBeenCalled();
  });

  it("should give no text (the URL is the text) for no a element, two with that href or one whose text is empty", async () => {
    for (const html of [
      "<p>https://example.com/</p>",
      '<a href="https://example.com/">A</a> <a href="https://example.com/">B</a>',
      '<a href="https://other.example/">A</a>',
      '<a href="https://example.com/">  </a>',
    ]) {
      const clipboard = { read: async () => [item({ "text/plain": "https://example.com/", "text/html": html })] };
      expect(await ClipboardLink.readUrlAndText(clipboard as unknown as Clipboard, OPTIONS), html).toEqual({ url: "https://example.com/", text: null });
    }
  });

  it("should parse the HTML in an inert document, so that nothing goes into the page, no image is fetched and no script runs", async () => {
    const page = window as Window & { __clipboardScriptRan?: boolean };
    page.__clipboardScriptRan = false;
    const before = document.body.innerHTML;
    const html = '<img src="https://evil.example/x.png" onerror="window.__clipboardScriptRan = true"><script>window.__clipboardScriptRan = true</script><a href="https://example.com/">ok</a>';
    const clipboard = { read: async () => [item({ "text/plain": "https://example.com/", "text/html": html })] };
    // Why: jsdom fetches no image, but a browser does for an element of the page's document, in the page or not, so none may be made to hold the HTML; a template is inert.
    const made = vi.spyOn(document, "createElement");
    expect(await ClipboardLink.readUrlAndText(clipboard as unknown as Clipboard, OPTIONS)).toEqual({ url: "https://example.com/", text: "ok" });
    expect(made.mock.calls.filter(([tag]) => tag !== "template")).toEqual([]);
    made.mockRestore();
    await new Promise((r) => setTimeout(r, 0));
    expect(page.__clipboardScriptRan).toBe(false);
    expect(document.body.innerHTML).toBe(before);
    expect(document.querySelector('img[src^="https://evil"]')).toBeNull();
    delete page.__clipboardScriptRan;
  });

  it("should use readText() without read(), with the URL as the text", async () => {
    const clipboard = { readText: vi.fn(async () => " https://example.com/x ") };
    expect(await ClipboardLink.readUrlAndText(clipboard as unknown as Clipboard, OPTIONS)).toEqual({ url: "https://example.com/x", text: null });
  });

  it("should give null (the noUrlInClipboard toast) for no URL, a refusal, a failure or no clipboard", async () => {
    const refused = Object.assign(new Error("denied"), { name: "NotAllowedError" });
    const cases = [
      { read: async () => [item({ "text/plain": "just text" })] },
      { read: async () => [item({ "text/html": '<a href="https://example.com/">x</a>' })] },
      { read: async () => [] },
      { read: async () => Promise.reject(refused), readText: vi.fn(async () => "https://example.com/") },
      { readText: async () => Promise.reject(refused) },
      { readText: async () => "javascript:alert(1)" },
      {},
      null,
      undefined,
    ];
    for (const clipboard of cases) expect(await ClipboardLink.readUrlAndText(clipboard as unknown as Clipboard, OPTIONS)).toBeNull();
    expect(cases[3]?.readText).not.toHaveBeenCalled();
  });

  it("should take a read() that throws at once as a refusal too", async () => {
    const clipboard = {
      read: () => {
        throw new Error("no");
      },
    };
    expect(await ClipboardLink.readUrlAndText(clipboard as unknown as Clipboard, OPTIONS)).toBeNull();
  });

  it("AT-CL-05 should stop at either clipboard blob above the read limit and read either blob exactly at the limit", async () => {
    const url = "https://example.com/";
    const html = `<a href="${url}">Example</a>`;
    const maxBytes = CONFIG.fileDrop.maxBytes;

    for (const [type, value] of [["text/plain", url], ["text/html", html]]) {
      const blob = { size: maxBytes + 1, text: vi.fn(async () => value) };
      const first = { types: [type], getType: async () => blob };
      const later = item({ "text/plain": url, "text/html": html });
      const clipboard = {
        read: async () => [first, later],
        readText: vi.fn(),
      };

      expect(await ClipboardLink.readUrlAndText(clipboard as unknown as Clipboard, OPTIONS)).toBeNull();
      expect(blob.text).not.toHaveBeenCalled();
      expect(later.getType).not.toHaveBeenCalled();
      expect(clipboard.readText).not.toHaveBeenCalled();

      blob.size = maxBytes;
      expect(await ClipboardLink.readUrlAndText(clipboard as unknown as Clipboard, OPTIONS)).toEqual({ url, text: "Example" });
      expect(blob.text).toHaveBeenCalledTimes(1);
    }
  });
});
