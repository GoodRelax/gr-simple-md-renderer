import { describe, it, expect, vi, afterEach } from "vitest";
import { Marked } from "marked";
import markedKatex from "marked-katex-extension";
import DOMPurify from "dompurify";
import DompurifyDiagramSanitizer from "../js/classes/DompurifyDiagramSanitizer.ts";
import DompurifyDocumentSanitizer, { PURIFY_CONFIG } from "../js/classes/DompurifyDocumentSanitizer.ts";
import HljsColorizer from "../js/classes/HljsColorizer.ts";
import { confineElement } from "../js/documentConfine.ts";
import MarkdownRenderer from "../js/classes/MarkdownRenderer.ts";
import MarkedParser from "../js/classes/MarkedParser.ts";
import MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";
import type { Config } from "dompurify";

// Why: The private DOMPurify instance gets its config once (setConfig) because passing it on every call made DOMPurify clone and parse it for each of the ~15,000 blocks of a 1 MB document, which was most of the full render time, and the sanitizing rules must stay exactly the same.

function setup() {
  const preview = document.createElement("div");
  document.body.appendChild(preview);
  const marked = new Marked();
  marked.use(markedKatex({ throwOnError: false }));
  const sanitizer = new DompurifyDocumentSanitizer();
  const renderer = new MarkdownRenderer(preview, new MarkedParser(marked), new HljsColorizer(), sanitizer);
  return { preview, marked, renderer, sanitizer };
}

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

const CORPUS = [
  "<p>plain <b>bold</b></p>",
  '<img src="x" onerror="alert(1)">',
  '<a href="javascript:alert(1)">x</a>',
  "<style>body{color:red}</style><p>after style</p>",
  "<script>alert(1)</script><p>after script</p>",
  '<math><semantics><mrow><mi>x</mi></mrow><annotation encoding="application/x-tex">x</annotation></semantics></math>',
  "<math><annotation-xml encoding=\"text/html\"><p>x</p></annotation-xml></math>",
  '<svg><foreignObject><img src=x onerror=alert(1)></foreignObject></svg>',
  '<details><summary>s</summary><p>body</p></details>',
  '<div data-block-id="1" class="md-block">spoof</div>',
  "<form><input name=x></form>",
  '<img src="https://example.com/a.png" alt="external">',
];

describe("the private DOMPurify instance is configured once (render speed, OS-14)", () => {
  it("should forbid <style> and keep MathML annotation on a call without a config, as the instance holds PURIFY_CONFIG", () => {
    const { renderer } = setup();
    expect(renderer.sanitizer.sanitize("<p>a</p><style>x</style>")).toBe("<p>a</p>");
    expect(renderer.sanitizer.sanitize('<math><semantics><mi>x</mi><annotation encoding="application/x-tex">x</annotation></semantics></math>')).toContain(
      '<annotation encoding="application/x-tex">x</annotation>',
    );
  });

  it("should never pass a config per call from renderBlocks and documentHtml", () => {
    const { renderer, marked, sanitizer } = setup();
    const sanitize = vi.spyOn(sanitizer._purify, "sanitize");
    const body = "# A\n\nText with <b>b</b>.\n\n```js\nlet x = 1;\n```\n\n<div>raw</div>\n";
    renderer.renderBlocks(MarkdownBlockModel.fromBody(body, (s) => marked.lexer(s), 1));
    renderer.documentHtml(body);
    expect(sanitize).toHaveBeenCalled();
    for (const call of sanitize.mock.calls) expect(call).toHaveLength(1);
  });

  it.each(CORPUS)("should give the same output as a fresh instance given the config per call (same check of each element) for %s", (html) => {
    const { renderer } = setup();
    const reference = DOMPurify(window);
    reference.addHook("afterSanitizeAttributes", (node) => {
      renderer.imageGate.neutralize(node);
      confineElement(node);
    });
    expect(renderer.sanitizer.sanitize(html)).toBe(reference.sanitize(html, PURIFY_CONFIG as Config));
  });

  it("should still gate an external image (INV-19)", () => {
    const { renderer } = setup();
    expect(renderer.sanitizer.sanitize('<img src="https://example.com/a.png" alt="e">')).not.toMatch(/\ssrc="https:/);
  });

  // Spec: INV-02 (7).
  it("should take out of a document a meta or a link that asks for lookups", () => {
    const html = '<p>a</p><meta http-equiv="x-dns-prefetch-control" content="on"><link rel="dns-prefetch" href="https://a.example/"><link rel="preconnect" href="https://a.example/"><p>b</p>';
    expect(setup().renderer.sanitizer.sanitize(html)).toBe("<p>a</p><p>b</p>");
  });

  // Spec: INV-01 (1).
  it.each([
    ["with a target of its own", '<form action="https://a.example/"><button>Go</button></form>', true],
    ["with post", '<form action="https://a.example/" method="post"><input type="submit"></form>', true],
    ["with no action", "<form><button>Go</button></form>", true],
    ["that closes a <dialog>", '<dialog open><form method="DIALOG"><button>Close</button></form></dialog>', false],
  ])("should keep the look of a form %s and stop its sending: %s", (_label, html, isStopped) => {
    const { renderer, preview } = setup();
    preview.innerHTML = renderer.sanitizer.sanitize(html);
    const form = preview.querySelector("form") as HTMLFormElement;
    const button = form.querySelector("button, input") as HTMLElement;
    expect(button).not.toBeNull();
    const submit = new Event("submit", { bubbles: true, cancelable: true });
    form.dispatchEvent(submit);
    expect(submit.defaultPrevented).toBe(isStopped);
  });

  it("should take from a button of the document what names a target of its own for the form", () => {
    const { renderer } = setup();
    expect(renderer.sanitizer.sanitize('<button formaction="https://a.example/" formmethod="post" formtarget="x">Go</button>')).toBe("<button>Go</button>");
  });

  // Why: A named window would let the page that a link opens reach this tab.
  it("should open in this tab, without the name, a link of the document that names a window", () => {
    const { renderer } = setup();
    expect(renderer.sanitizer.sanitize('<a href="https://example.com/" target="x" rel="opener">a</a>')).not.toContain("target");
  });

  it("should keep the own defaults of the DOMPurify that both sanitizers make their instance from", () => {
    setup();
    expect(DOMPurify.sanitize("<p>a</p><style>x</style>")).toContain("<style>");
  });

  // Spec: INV-19, INV-81 (5), 5.28.
  it("should run the check of the renderer on the document's instance only, which takes the app's id away and holds the image", () => {
    const { renderer } = setup();
    const html = '<img id="grsmd-lib-katex" src="https://example.com/a.png" alt="e">';
    const drawing = `<svg id="grsmd-lib-katex"><a href="https://example.com/">x</a></svg>`;
    expect(renderer.sanitizer.sanitize(html)).not.toMatch(/grsmd-lib|\ssrc="https:/);
    expect(new DompurifyDocumentSanitizer().sanitize(html)).toContain('id="grsmd-lib-katex"');
    expect(new DompurifyDiagramSanitizer().sanitize(drawing).querySelector("svg")?.id).toBe("grsmd-lib-katex");
    expect(DOMPurify.sanitize(html)).toBe(html);
  });

  // Spec: CON-14, 5.28.
  // Why: A hook on the imported instance stands for anything that other code of the page does to it, which must not reach the two instances of the app.
  it("should give the same document and the same drawing whatever hook the imported DOMPurify has", () => {
    const html = "<p>a <b>b</b></p>";
    const drawing = "<svg><g><text>a</text></g></svg>";
    const cleaned = () => {
      const box = document.createElement("div");
      box.append(new DompurifyDiagramSanitizer().sanitize(drawing));
      return [new DompurifyDocumentSanitizer().sanitize(html), box.innerHTML];
    };
    const before = cleaned();
    DOMPurify.addHook("afterSanitizeAttributes", (node) => node.setAttribute?.("data-hooked", "1"));
    try {
      expect(DOMPurify.sanitize(html)).toContain("data-hooked");
      expect(cleaned()).toEqual(before);
    } finally {
      DOMPurify.removeAllHooks();
    }
  });

  // Spec: 5.28, CON-12.
  it("should clean a drawing as a fragment of SVG that keeps the labels and the targets of the links, and drops HTML, style sheets, scripts and images", () => {
    const drawing = '<svg><style>a{color:red}</style><foreignObject><p>a<img src="x"></p></foreignObject><a target="_blank" href="https://example.com/"><text dominant-baseline="middle">b</text></a><script>alert(1)</script></svg>';
    const cleaned = new DompurifyDiagramSanitizer().sanitize(drawing);
    expect(cleaned).toBeInstanceOf(DocumentFragment);
    expect(cleaned.textContent).toBe("b");
    expect(cleaned.querySelector("a")?.getAttribute("target")).toBe("_blank");
    expect(cleaned.querySelector("text")?.getAttribute("dominant-baseline")).toBe("middle");
    expect(cleaned.querySelector("img, script, style, foreignObject, p")).toBeNull();
  });
});

describe("AT-STA-13 PURIFY_CONFIG is the frozen agreed value (spec 5.14.3, CON-14)", () => {
  it("should equal the agreed value and refuse a change", () => {
    expect(PURIFY_CONFIG).toEqual({
      ADD_TAGS: ["semantics", "annotation"],
      ADD_ATTR: ["encoding"],
      FORBID_TAGS: ["style"],
      FORBID_ATTR: ["popover", "popovertarget", "popovertargetaction", "command", "commandfor", "closedby", "interestfor", "autofocus", "accesskey"],
    });
    expect(Object.isFrozen(PURIFY_CONFIG)).toBe(true);
    for (const key of Object.keys(PURIFY_CONFIG)) expect(Object.isFrozen(PURIFY_CONFIG[key as keyof typeof PURIFY_CONFIG]), key).toBe(true);
  });
});
