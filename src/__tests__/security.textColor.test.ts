import { describe, it, expect, afterEach } from "vitest";
import { Marked } from "marked";
import markedKatex from "marked-katex-extension";
import DompurifyDocumentSanitizer from "../js/classes/DompurifyDocumentSanitizer.ts";
import HljsColorizer from "../js/classes/HljsColorizer.ts";
import MarkdownRenderer from "../js/classes/MarkdownRenderer.ts";
import MarkedParser from "../js/classes/MarkedParser.ts";
import { CONFIG } from "../js/config.ts";

// Spec: INV-66.
// Why: The text color span goes through the same marked -> DOMPurify path; DOMPurify, ExternalImageGate and the CSP are not changed for it.

function renderer() {
  const preview = document.createElement("div");
  document.body.appendChild(preview);
  const marked = new Marked();
  marked.use(markedKatex({ throwOnError: false }));
  return new MarkdownRenderer(preview, new MarkedParser(marked), new HljsColorizer(), new DompurifyDocumentSanitizer());
}

afterEach(() => document.body.replaceChildren());

const parse = (html: string) => {
  const t = document.createElement("template");
  t.innerHTML = html;
  return t.content;
};

describe("AT-TC text color spans (INV-66)", () => {
  it.each(Object.entries(CONFIG.edit.textColors))("AT-TC-01 should keep the color of the %s span after sanitizing", (_name, { light }) => {
    const { html } = renderer().blockHtml(`a <span style="color: ${light}">b</span> c`, {});
    const span = parse(html).querySelector("span") as HTMLSpanElement;
    expect(span.getAttribute("style")).toBe(`color: ${light}`);
    expect(span.textContent).toBe("b");
  });

  it("AT-TC-02 should take the style from a span whose style loads a remote image (ExternalImageGate)", () => {
    const { html } = renderer().blockHtml('a <span style="background:url(https://example.com/x.png)">b</span>', {});
    const span = parse(html).querySelector("span") as HTMLSpanElement;
    expect(span.getAttribute("style") ?? "").not.toMatch(/url\(/i);
  });
});
