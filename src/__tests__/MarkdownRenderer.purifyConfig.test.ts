import { describe, it, expect, vi, afterEach } from "vitest";
import { Marked } from "marked";
import markedKatex from "marked-katex-extension";
import DOMPurify from "dompurify";
import HljsColorizer from "../js/classes/HljsColorizer.ts";
import MarkdownRenderer, { PURIFY_CONFIG } from "../js/classes/MarkdownRenderer.ts";
import MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";
import type { Config } from "dompurify";

// Why: The private DOMPurify instance gets its config once (setConfig) because passing it on every call made DOMPurify clone and parse it for each of the ~15,000 blocks of a 1 MB document, which was most of the full render time, and the sanitizing rules must stay exactly the same.

function setup() {
  const preview = document.createElement("div");
  document.body.appendChild(preview);
  const marked = new Marked();
  marked.use(markedKatex({ throwOnError: false }));
  const renderer = new MarkdownRenderer(preview, marked, new HljsColorizer(), DOMPurify);
  return { preview, marked, renderer };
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
    expect(renderer.purify.sanitize("<p>a</p><style>x</style>")).toBe("<p>a</p>");
    expect(renderer.purify.sanitize('<math><semantics><mi>x</mi><annotation encoding="application/x-tex">x</annotation></semantics></math>')).toContain(
      '<annotation encoding="application/x-tex">x</annotation>',
    );
  });

  it("should never pass a config per call from renderBlocks and documentHtml", () => {
    const { renderer, marked } = setup();
    const sanitize = vi.spyOn(renderer.purify, "sanitize");
    const body = "# A\n\nText with <b>b</b>.\n\n```js\nlet x = 1;\n```\n\n<div>raw</div>\n";
    renderer.renderBlocks(MarkdownBlockModel.fromBody(body, (s) => marked.lexer(s), 1));
    renderer.documentHtml(body);
    expect(sanitize).toHaveBeenCalled();
    for (const call of sanitize.mock.calls) expect(call).toHaveLength(1);
  });

  it.each(CORPUS)("should give the same output as a fresh instance given the config per call (same image gate hook) for %s", (html) => {
    const { renderer } = setup();
    const reference = DOMPurify(window);
    reference.addHook("afterSanitizeAttributes", (node) => renderer.imageGate.neutralize(node));
    expect(renderer.purify.sanitize(html)).toBe(reference.sanitize(html, PURIFY_CONFIG as Config));
  });

  it("should still gate an external image (INV-19)", () => {
    const { renderer } = setup();
    expect(renderer.purify.sanitize('<img src="https://example.com/a.png" alt="e">')).not.toMatch(/\ssrc="https:/);
  });

  // Why: A named window would let the page that a link opens reach this tab.
  it("should open in this tab, without the name, a link of the document that names a window", () => {
    const { renderer } = setup();
    expect(renderer.purify.sanitize('<a href="https://example.com/" target="x" rel="opener">a</a>')).not.toContain("target");
  });

  it("should keep the own defaults of the shared DOMPurify (mermaid's)", () => {
    setup();
    expect(DOMPurify.sanitize("<p>a</p><style>x</style>")).toContain("<style>");
  });
});

describe("AT-STA-13 PURIFY_CONFIG is the frozen agreed value (spec 5.14.3, CON-14)", () => {
  it("should equal the agreed value and refuse a change", () => {
    expect(PURIFY_CONFIG).toEqual({
      ADD_TAGS: ["semantics", "annotation"],
      ADD_ATTR: ["encoding"],
      FORBID_TAGS: ["style"],
    });
    expect(Object.isFrozen(PURIFY_CONFIG)).toBe(true);
    for (const key of Object.keys(PURIFY_CONFIG)) expect(Object.isFrozen(PURIFY_CONFIG[key as keyof typeof PURIFY_CONFIG]), key).toBe(true);
  });
});
