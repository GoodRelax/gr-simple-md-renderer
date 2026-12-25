import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Marked } from "marked";
import markedKatex from "marked-katex-extension";
import DompurifyDocumentSanitizer from "../js/classes/DompurifyDocumentSanitizer.ts";
import HljsColorizer from "../js/classes/HljsColorizer.ts";
import MarkdownRenderer from "../js/classes/MarkdownRenderer.ts";
import MarkedParser from "../js/classes/MarkedParser.ts";
import MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";
import { findAnchor, openDetailsAround } from "../js/documentAnchors.ts";
import { headingSlug, numberRepeated } from "../js/headingSlugs.ts";

// Spec: INV-126.
// Why: The test files are ASCII (AT-STA-20), so the other characters are escapes.

const KANA = "\u306f\u3058\u3081\u306b"; // Why: A Japanese word in hiragana (hajimeni).
const CHAPTER = "\u7b2c2\u7ae0"; // Why: The Japanese for "chapter 2".

let preview: HTMLDivElement;
let renderer: MarkdownRenderer;
let marked: Marked;

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  preview = Object.assign(document.createElement("div"), { id: "preview" });
  document.body.append(preview);
  marked = new Marked();
  marked.use(markedKatex({ throwOnError: false }));
  renderer = new MarkdownRenderer(preview, new MarkedParser(marked), new HljsColorizer(), new DompurifyDocumentSanitizer());
});
afterEach(() => {
  preview.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function render(body: string) {
  renderer.renderBlocks(MarkdownBlockModel.fromBody(body, (src) => marked.lexer(src), 1));
}

/** Summary: The function shall render a document with one link and return the text of the place the link leads to, or null, with the address as marked writes it. */
function textAt(body: string, address: string): string | null {
  render(`[x](${address})\n\n${body}`);
  const href = (preview.querySelector("a") as Element).getAttribute("href") as string;
  return findAnchor(preview, href)?.textContent ?? null;
}

describe("the anchors of headings (INV-126 (1))", () => {
  it.each([
    ["Chapter 2", "chapter-2"],
    ["What's new? (v1.2.3)", "whats-new-v123"],
    ["snake_case & kebab-case", "snake_case--kebab-case"],
    ["A  B", "a--b"],
    ["C++ / C#", "c--c"],
    [`${KANA}`, KANA],
    [`${CHAPTER}\u3000${KANA}\u3001\u300cA\u300d\u30fb\uff08B\uff09`, `${CHAPTER}${KANA}ab`],
    ["\uff21\uff11 \u30c7\u30fc\u30bf", "\uff41\uff11-\u30c7\u30fc\u30bf"],
    ["\u{1f680} Launch", "-launch"],
    ["\u{1f44d}\u{1f3fd} ok \u{1f468}\u200d\u{1f4bb}", "-ok-"],
    ["\u2764\ufe0f x", "\ufe0f-x"],
    ["\u00c9t\u00e9", "\u00e9t\u00e9"],
    ["a\nb\tc", "abc"],
    ["!!!", ""],
  ])("AT-LNK-16 should give the heading %j the anchor %j", (text, slug) => {
    expect(headingSlug(text)).toBe(slug);
  });

  it.each([
    [["a", "a", "a"], ["a", "a-1", "a-2"]],
    [["a-1", "a", "a"], ["a-1", "a", "a-2"]],
    [["a", "a", "a-1"], ["a", "a-1", "a-1-1"]],
    [["", ""], ["", "-1"]],
    [["constructor", "__proto__", "constructor"], ["constructor", "__proto__", "constructor-1"]],
  ])("AT-LNK-17 should number %j as %j", (slugs, anchors) => {
    expect(numberRepeated(slugs)).toEqual(anchors);
  });
});

describe("the place a link leads to (INV-126 (1)(2))", () => {
  it.each([
    ["plain", "## Chapter 2\n", "#chapter-2", "Chapter 2"],
    ["code and emphasis", "## Use `npm run` **now**\n", "#use-npm-run-now", "Use npm run now"],
    ["a link in the heading", "## See [docs](https://example.com)\n", "#see-docs", "See docs"],
    ["upper case in the link", "## Chapter 2\n", "#Chapter-2", "Chapter 2"],
    ["a setext heading", "Old style\n===\n", "#old-style", "Old style"],
    ["a heading in a quote", "> ## Quoted\n", "#quoted", "Quoted"],
    ["a heading in HTML", "<h2>Raw one</h2>\n", "#raw-one", "Raw one"],
    ["a repeated heading", "## A\n\n## B\n\n## A\n\ntext\n", "#a-1", "A"],
  ])("AT-LNK-18 should lead to the heading for %s", (_label, body, address, text) => {
    expect(textAt(body, address)).toBe(text);
  });

  it("AT-LNK-19 should lead -1 of a repeated heading to the second one, counted in quotes too", () => {
    render("## A\n\n> ## A\n\n## A\n");
    const headings = [...preview.querySelectorAll("h2")];
    expect(["#a", "#a-1", "#a-2", "#a-3"].map((href) => findAnchor(preview, href))).toEqual([...headings, null]);
  });

  it("AT-LNK-20 should lead from the plain form and the percent-encoded form of Japanese to the same heading", () => {
    const heading = `## ${CHAPTER} ${KANA}\n`;
    const address = `#${CHAPTER}-${KANA}`;
    expect(textAt(heading, address)).toBe(`${CHAPTER} ${KANA}`);
    expect(textAt(heading, encodeURI(address))).toBe(`${CHAPTER} ${KANA}`);
    expect(findAnchor(preview, address)?.tagName).toBe("H2");
    expect(findAnchor(preview, "#%E3%81")).toBeNull();
  });

  it("AT-LNK-21 should count math as its TeX source, and an external image not at all", () => {
    render("## Energy $E = mc^2$\n\n## ![logo](https://example.com/i.png) Title\n");
    const [energy, title] = preview.querySelectorAll("h2");
    expect(title.querySelector(".external-image-placeholder")).not.toBeNull();
    expect(findAnchor(preview, "#energy-e--mc2")).toBe(energy);
    expect(findAnchor(preview, "#-title")).toBe(title);
  });

  it("AT-LNK-22 should find an anchor written as HTML: an id of any element, a name of an a element, the first in the document winning", () => {
    render('<a id="By-Id"></a>one\n\n<a name="by-name"></a>two\n\n<div id="box">three</div>\n\n<p id="far">four</p>\n\n## Far\n\n## Near\n\n<p id="near">five</p>\n');
    expect(findAnchor(preview, "#By-Id")?.tagName).toBe("A");
    expect(findAnchor(preview, "#by-name")?.getAttribute("name")).toBe("by-name");
    expect(findAnchor(preview, "#box")?.textContent).toBe("three");
    expect(findAnchor(preview, "#far")?.textContent).toBe("four");
    expect(findAnchor(preview, "#near")?.tagName).toBe("H2");
  });

  it("AT-LNK-23 should give null for no place, and take neither the app's own ids outside the document nor the ids in a drawn diagram as places", () => {
    const own = Object.assign(document.createElement("div"), { id: "helpModal" });
    document.body.append(own);
    render("## A\n");
    preview.insertAdjacentHTML("beforeend", '<div class="md-block"><div class="mermaid"><svg id="m1"><g id="node"><h2>In a label</h2></g></svg></div></div>');
    for (const href of ["#nowhere", "#helpModal", "#preview", "#node", "#m1", "#in-a-label", "#%"]) expect(findAnchor(preview, href), href).toBeNull();
    own.remove();
  });

  it("AT-LNK-24 should lead # and #top to the start, unless the document has a place named top", () => {
    render("first\n\ntext\n");
    for (const href of ["#", "#top", "#TOP", " # "]) expect(findAnchor(preview, href)).toBe(preview.firstElementChild);
    render("first\n\n## Top\n");
    expect(findAnchor(preview, "#top")?.tagName).toBe("H2");
  });

  it("AT-LNK-25 should change nothing in the page when a place is looked up", () => {
    render("## A $x$\n\n## ![l](https://example.com/i.png) B\n");
    const before = preview.innerHTML;
    findAnchor(preview, "#a-x");
    expect(preview.innerHTML).toBe(before);
    expect(preview.querySelectorAll("h2[id]")).toHaveLength(0);
  });
});

describe("the start of the document (INV-126 (2))", () => {
  it("AT-LNK-27 should pass over a comment at the start, which only edit mode shows, for #top", () => {
    render("<!-- note -->\n\n# Title\n");
    expect(preview.querySelectorAll(".md-block-hidden")).toHaveLength(1);
    expect(findAnchor(preview, "#top")?.textContent?.trim()).toBe("Title");
  });
});

describe("closed details around a place (INV-126 (3))", () => {
  it("AT-LNK-26 should open closed details around a place, the outer ones too, and not for a place in the summary", () => {
    render('<details><summary id="sum">S</summary><details><summary>T</summary><p id="deep">x</p></details></details>\n');
    const [outer, inner] = preview.querySelectorAll("details");
    openDetailsAround(preview, findAnchor(preview, "#sum") as Element);
    expect([outer.open, inner.open]).toEqual([false, false]);
    openDetailsAround(preview, findAnchor(preview, "#deep") as Element);
    expect([outer.open, inner.open]).toEqual([true, true]);
  });
});
