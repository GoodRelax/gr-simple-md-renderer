import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Marked } from "marked";
import { mathExtension } from "./helpers/math.ts";
import hljs from "highlight.js/lib/common";
import DompurifyDocumentSanitizer from "../js/classes/DompurifyDocumentSanitizer.ts";
import HljsColorizer from "../js/classes/HljsColorizer.ts";
import MarkdownRenderer from "../js/classes/MarkdownRenderer.ts";
import MarkedParser from "../js/classes/MarkedParser.ts";
import MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";
import { CONFIG } from "../js/config.ts";
import { loadSampleLf, loadFixtureLf } from "./helpers/samples.ts";
import type { Links, Token, TokensList } from "marked";
import type { MarkdownBlock } from "../js/classes/MarkdownBlockModel.ts";

const MAX = 250000;

// Why: Heavy tests (about 1 s alone, 2 s or more when the machine is busy) get an explicit timeout so that CPU load cannot fail them; the global 5 s default stays.
const HEAVY_TEST_TIMEOUT_MS = 30000;

function createMarked() {
  const marked = new Marked();
  marked.use(mathExtension());
  return marked;
}

describe("MarkdownRenderer.renderBlocks / replaceBlocks (real marked, DOMPurify, hljs, gate)", () => {
  let preview: HTMLDivElement;
  let renderer: MarkdownRenderer;
  let marked: Marked<string, string>;
  let lexer: (src: string) => TokensList;

  beforeEach(() => {
    preview = document.createElement("div");
    preview.id = "preview";
    document.body.appendChild(preview);
    marked = createMarked();
    lexer = (src) => marked.lexer(src);
    renderer = new MarkdownRenderer(preview, new MarkedParser(marked), new HljsColorizer(), new DompurifyDocumentSanitizer());
  });

  afterEach(() => {
    preview.remove();
    vi.restoreAllMocks();
  });

  const model = (body: string, first = 1) => MarkdownBlockModel.fromBody(body, lexer, first);
  const wrappers = () => [...preview.children].filter((el) => el.classList.contains("md-block"));

  // Summary: The function shall join the children of the wrappers (or of a whole-document render) and remove whitespace-only text nodes between top-level elements.
  function flatHtml(root: HTMLDivElement, unwrap: boolean) {
    const box = document.createElement("div");
    for (const child of [...root.childNodes]) {
      const nodes = unwrap && (child as Element).classList?.contains("md-block") ? [...child.childNodes] : [child];
      // Why: The table tabs are the renderer's own (INV-29 (b)), not document HTML.
      for (const n of nodes) if (!renderer.isTableTab(n)) box.appendChild(n.cloneNode(true));
    }
    for (const n of [...box.childNodes]) {
      if (n.nodeType === Node.TEXT_NODE && (n.textContent as string).trim() === "") n.remove();
    }
    return box.innerHTML;
  }

  it("AT-MR-01 should make one div.md-block per block, with data-block-id = model id, in model order", () => {
    const m = model("# H\n\nPara\n\n- a\n- b\n", 5);
    renderer.renderBlocks(m);
    expect(wrappers().map((w) => (w as HTMLElement).dataset.blockId)).toEqual(["5", "6", "7"]);
    expect(preview.children).toHaveLength(3);
  });

  it.each([
    "sample-data.md",
    "sample-data.txt",
    "sample-data-2.md",
    "sample-data-2.txt",
  ])("AT-MR-02a should show the same DOM from the joined blocks as from a whole-document render (%s)", async (name) => {
    const body = loadSampleLf(name);
    renderer.renderBlocks(model(body));
    const other = document.createElement("div");
    document.body.appendChild(other);
    await new MarkdownRenderer(other, new MarkedParser(createMarked()), new HljsColorizer(), new DompurifyDocumentSanitizer()).render(body);
    expect(flatHtml(preview, true)).toBe(flatHtml(other, false));
    other.remove();
  }, HEAVY_TEST_TIMEOUT_MS);

  it.each(["html-details.md", "html-details-inline.md", "html-details-heading.md", "html-details-nested.md", "html-div-center.md", "html-hidden.md", "ref-links.md"])(
    "AT-MR-02b should show the same DOM as a whole-document render for fixture %s",
    async (name) => {
      const body = loadFixtureLf(name);
      renderer.renderBlocks(model(body));
      const other = document.createElement("div");
      document.body.appendChild(other);
      await new MarkdownRenderer(other, new MarkedParser(createMarked()), new HljsColorizer(), new DompurifyDocumentSanitizer()).render(body);
      expect(flatHtml(preview, true)).toBe(flatHtml(other, false));
      other.remove();
    },
    HEAVY_TEST_TIMEOUT_MS,
  );

  it("AT-MR-03 should show def, comment-only and sanitized-away html blocks as hidden bands with their kind", () => {
    renderer.renderBlocks(model("Text\n\n<!-- note -->\n\n<script>alert(1)</script>\n\n[d]: https://example.com/x\n"));
    const w = wrappers();
    expect(w.map((x) => x.classList.contains("md-block-hidden"))).toEqual([false, true, true, true]);
    expect((w[1] as HTMLElement).title).toBe(CONFIG.messages.edit.hiddenHtml);
    expect((w[2] as HTMLElement).title).toBe(CONFIG.messages.edit.hiddenHtml);
    expect((w[3] as HTMLElement).title).toBe(CONFIG.messages.edit.hiddenLinkDefinition);
    expect((w[0] as HTMLElement).title).toBe("");
  });

  it("AT-MR-04 should keep the other wrapper elements (same reference) and their state when one block is replaced", () => {
    const m1 = model(loadFixtureLf("diagrams.md"));
    renderer.renderBlocks(m1);
    const before = wrappers();
    const diagramWrapper = before[1] as HTMLElement;
    diagramWrapper.style.transform = "scale(2)";
    diagramWrapper.dataset.zoom = "2";
    const target = m1.getBlocks()[2]; // Why: Block 2 is "Between the diagrams.".
    const m2 = m1.replaceBlock(target.id, "Between the two diagrams.", lexer, MAX).model;
    renderer.replaceBlocks(m1, m2);
    const after = wrappers();
    expect(after).toHaveLength(before.length);
    after.forEach((w, i) => {
      if (i === 2) expect(w).not.toBe(before[i]);
      else expect(w).toBe(before[i]);
    });
    expect((after[1] as HTMLElement).style.transform).toBe("scale(2)");
    expect((after[1] as HTMLElement).dataset.zoom).toBe("2");
  });

  it("AT-MR-05 should return only replaced elements, take removed blocks out of the DOM and put new blocks in model order", () => {
    const m1 = model("A\n\nB\n\nC\n");
    renderer.renderBlocks(m1);
    const [a, b, c] = wrappers();
    const m2 = m1.withBody("A\n\nX\n\nY\n\nC\n", lexer, MAX).model;
    const replaced = renderer.replaceBlocks(m1, m2);
    expect(replaced.map((w: Element) => w.textContent.trim())).toEqual(["X", "Y"]);
    expect(b.isConnected).toBe(false);
    expect(wrappers()).toEqual([a, replaced[0], replaced[1], c]);
    expect(wrappers().map((w) => (w as HTMLElement).dataset.blockId)).toEqual(m2.getBlocks().map((x) => String(x.id)));
  });

  it("AT-MR-06 should cost exactly one sanitize call for one changed block of sample-data-2", () => {
    const m1 = model(loadSampleLf("sample-data-2.md"));
    renderer.renderBlocks(m1);
    const para = m1.getBlocks().find((b) => b.type === "paragraph" && b.raw.length > 20) as Readonly<MarkdownBlock>;
    const spy = vi.spyOn(renderer.sanitizer, "sanitize");
    const m2 = m1.replaceBlock(para.id, para.raw + " edited", lexer, MAX).model;
    renderer.replaceBlocks(m1, m2);
    expect(spy).toHaveBeenCalledTimes(1);
  }, HEAVY_TEST_TIMEOUT_MS);

  it("AT-MR-07 should re-render the paragraphs that use a changed definition, not the others", () => {
    const m1 = model(loadFixtureLf("ref-links.md"));
    renderer.renderBlocks(m1);
    const [a, b, c] = wrappers();
    const def = m1.getBlocks().find((x) => x.type === "def") as Readonly<MarkdownBlock>;
    const m2 = m1.replaceBlock(def.id, "[d]: https://example.com/y", lexer, MAX).model;
    renderer.replaceBlocks(m1, m2);
    const [a2, b2, c2] = wrappers();
    expect(a2).not.toBe(a);
    expect(b2).not.toBe(b);
    expect(c2).toBe(c);
    expect((a2.querySelector("a") as HTMLAnchorElement).getAttribute("href")).toBe("https://example.com/y");
  });

  it("AT-MR-24 should keep the cache for the same definitions, so that an edit elsewhere and an Undo keep the links object and only the changed block is made", () => {
    const m1 = model("[a]: https://example.com/a\n\nsee [a]\n\nB\n\nC\n");
    renderer.renderBlocks(m1);
    const made = vi.spyOn(renderer, "blockHtml");
    const m2 = m1.withBody("[a]: https://example.com/a\n\nsee [a]\n\nB edited\n\nC\n", lexer, MAX).model;
    expect(m2.links).toBe(m1.links);
    renderer.replaceBlocks(m1, m2);
    expect(made.mock.calls.map(([raw]) => raw)).toEqual(["B edited"]);
    made.mockClear();
    const undone = m1.withNextBlockId(m2.getNextBlockId()); // Why: This stands for an Undo (EditMarkdownBody._restoreModel).
    expect(undone.links).toBe(m1.links);
    renderer.replaceBlocks(m2, undone);
    expect(made.mock.calls.map(([raw]) => raw)).toEqual(["B"]);
  });

  it("AT-MR-25 should miss the cache, make every block again and show no old HTML when a definition's content changed (href, title; the same length too), and show the first link again on going back", () => {
    const body = (href: string, title: string) => `[a]: ${href} "${title}"\n\nsee [a]\n`;
    const href = () => (preview.querySelector("a") as HTMLAnchorElement).getAttribute("href");
    const m1 = model(body("https://example.com/1", "one"));
    renderer.renderBlocks(m1);
    const made = vi.spyOn(renderer, "blockHtml");
    const m2 = m1.withBody(body("https://example.com/2", "one"), lexer, MAX).model;
    expect(m2.links).not.toBe(m1.links);
    renderer.replaceBlocks(m1, m2);
    expect(made).toHaveBeenCalledTimes(2); // Why: The definition's block changed too, besides the paragraph.
    expect(href()).toBe("https://example.com/2");
    const m3 = m2.withBody(body("https://example.com/2", "two"), lexer, MAX).model;
    renderer.replaceBlocks(m2, m3);
    expect((preview.querySelector("a") as HTMLAnchorElement).getAttribute("title")).toBe("two");
    const m4 = m3.withBody(body("https://example.com/1", "one"), lexer, MAX).model;
    renderer.replaceBlocks(m3, m4);
    expect([href(), (preview.querySelector("a") as HTMLAnchorElement).getAttribute("title")]).toEqual(["https://example.com/1", "one"]);
  });

  it("AT-MR-26 should keep a block's cache key from growing with the definitions, its length the same for a definition of 10 and of 450,000 characters", () => {
    const longestKey = (definition: string) => {
      const m = model(`[fig]: data:image/gif;base64,${definition}\n\nFirst ![x][fig]\n\nSecond\n`);
      renderer.renderBlocks(m);
      const keys = [...renderer._htmlCache.keys()];
      expect(keys).toHaveLength(3);
      return Math.max(...keys.filter((key) => !key.startsWith("[fig]:")).map((key) => key.length));
    };
    const short = longestKey("A".repeat(10));
    const long = longestKey("A".repeat(450000));
    expect(Math.abs(long - short)).toBeLessThanOrEqual(3); // Why: The difference is the number's digits at most.
    expect(long).toBeLessThan("First ![x][fig]\n".length + 32);
  });

  it("AT-MR-27 should give the model another links object, miss the cache and drop the link of the block that used it when a definition is removed", () => {
    const m1 = model("[a]: https://example.com/a\n\n[b]: https://example.com/b\n\nsee [a] and [b]\n");
    renderer.renderBlocks(m1);
    expect(preview.querySelectorAll("a")).toHaveLength(2);
    const made = vi.spyOn(renderer, "blockHtml");
    const m2 = m1.withBody("[b]: https://example.com/b\n\nsee [a] and [b]\n", lexer, MAX).model;
    expect(m2.links).not.toBe(m1.links);
    expect(Object.keys(m2.links)).toEqual(["b"]);
    renderer.replaceBlocks(m1, m2);
    expect(made.mock.calls.map(([raw]) => raw)).toContain("see [a] and [b]\n");
    expect([...preview.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual(["https://example.com/b"]);
    expect(preview.textContent).toContain("[a]");
  });

  it("AT-MR-28 should keep a block written in place for the same definitions, and make it again for other definitions over the same text", () => {
    const body = (href: string, tail = "After") => `[a]: ${href}\n\n| [x][a] |\n| --- |\n| 1 |\n\n${tail}\n`;
    const m1 = model(body("https://example.com/1"));
    renderer.renderBlocks(m1);
    const table = m1.getBlocks().find((b) => b.type === "table") as Readonly<MarkdownBlock>;
    const wrapper = renderer.getBlockElement(table.id);
    const made = vi.spyOn(renderer, "blockHtml");
    renderer.markWrittenInPlace(table, m1.links);
    const same = m1.withBody(body("https://example.com/1", "Later"), lexer, MAX).model;
    expect(same.links).toBe(m1.links);
    renderer.replaceBlocks(m1, same);
    expect(made.mock.calls.map(([raw]) => raw)).not.toContain(table.raw);
    expect(renderer.getBlockElement(table.id)).toBe(wrapper);
    const other = same.withBody(body("https://example.com/2", "Later"), lexer, MAX).model;
    const kept = other.getBlocks().find((b) => b.type === "table") as Readonly<MarkdownBlock>;
    expect([kept.id, kept.raw]).toEqual([table.id, table.raw]);
    renderer.replaceBlocks(same, other);
    expect(made.mock.calls.map(([raw]) => raw)).toContain(table.raw);
    expect((preview.querySelector("a") as HTMLAnchorElement).getAttribute("href")).toBe("https://example.com/2");
  });

  it("AT-MR-29 should count no links as no definitions, drawing the block once and keeping it in the cache", () => {
    const block = { id: 1, raw: "see [a]\n" };
    expect(renderer.cachedBlockHtml(block, undefined as unknown as Links)).toContain("see [a]");
    const made = vi.spyOn(renderer, "blockHtml");
    expect(renderer.cachedBlockHtml(block, undefined as unknown as Links)).toContain("see [a]");
    expect(made).not.toHaveBeenCalled();
  });

  it("AT-MR-30 should keep the links object in a table's two paths, so that a table change makes only the table", () => {
    const check = (body: (cell: string) => string) => {
      const m1 = model(body("1"));
      renderer.renderBlocks(m1);
      const table = m1.getBlocks().find((b) => b.type === "table") as Readonly<MarkdownBlock>;
      const made = vi.spyOn(renderer, "blockHtml");
      const plan = m1.planTableReplace(table.id, "| x |\n| --- |\n| 2 |", lexer, MAX);
      expect(plan.isIdKept).toBe(true);
      expect(plan.model.links).toBe(m1.links);
      renderer.replaceBlocks(m1, plan.model);
      expect(made).toHaveBeenCalledTimes(1);
      made.mockRestore();
    };
    check((cell: string) => `[a]: https://example.com/a\n\nIntro [a]\n\n| x |\n| --- |\n| ${cell} |\n\nAfter\n`); // Why: This case takes the path of _localTableModel.
    check((cell: string) => `[a]: https://example.com/a\n\nIntro [a]\n| x |\n| --- |\n| ${cell} |\n\nAfter\n`); // Why: With no blank line before the table the whole body is taken.
  });

  it("AT-MR-08 should keep only keys of the current model in the cache, which renderBlocks rebuilds from empty", () => {
    const m1 = model("A\n\nB\n\nC\n");
    renderer.renderBlocks(m1);
    expect(renderer._htmlCache.size).toBe(3);
    const m2 = m1.withBody("A\n\nZ\n", lexer, MAX).model;
    renderer.replaceBlocks(m1, m2);
    expect(renderer._htmlCache.size).toBe(2);
    renderer.renderBlocks(model("Only\n"));
    expect(renderer._htmlCache.size).toBe(1);
  });

  it("AT-MR-10 should gate external images in a replaced block before consent and put them direct after, never revoking on a replace", () => {
    const revoke = vi.spyOn(renderer.imageGate, "revoke");
    const m1 = model("Intro\n\nNo image yet\n");
    renderer.renderBlocks(m1);
    const m2 = m1.withBody("Intro\n\n![r](https://example.com/a.png)\n", lexer, MAX).model;
    renderer.replaceBlocks(m1, m2);
    expect(preview.querySelectorAll(".external-image-placeholder")).toHaveLength(1);
    expect(preview.querySelector("img[src]")).toBeNull();

    vi.spyOn(window, "confirm").mockReturnValue(true);
    (preview.querySelector(".external-image-placeholder") as HTMLElement).click();
    expect(renderer.imageGate.addressOf("https://example.com/a.png")).not.toBeNull();

    const m3 = m2.withBody("Intro\n\n![s](https://example.com/b.png)\n", lexer, MAX).model;
    renderer.replaceBlocks(m2, m3);
    expect((preview.querySelector("img") as HTMLImageElement).getAttribute("src")).toBe("https://example.com/b.png");
    expect(revoke).not.toHaveBeenCalled();
  });

  it("AT-MR-12 should highlight only the replaced block's code, not mermaid and plantuml", () => {
    const m1 = model("```js\na\n```\n\n```py\nb\n```\n");
    renderer.renderBlocks(m1);
    const spy = vi.spyOn(hljs, "highlightElement");
    const m2 = m1.withBody("```js\na\n```\n\n```py\nc\n```\n\n```mermaid\nflowchart TD\nA-->B\n```\n\n```plantuml\n@startuml\n@enduml\n```\n", lexer, MAX).model;
    renderer.replaceBlocks(m1, m2);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][0].textContent.trim()).toBe("c");
  });

  it("AT-MR-13a should show one empty block for an empty model (shown only in edit mode by CSS)", () => {
    renderer.renderBlocks(model(""));
    expect(preview.children).toHaveLength(1);
    expect((preview.firstElementChild as Element).classList.contains("md-block-empty")).toBe(true);
    const m = model("");
    const filled = m.withBody("Now text\n", lexer, MAX).model;
    renderer.replaceBlocks(m, filled);
    expect(preview.querySelector(".md-block-empty")).toBeNull();
    expect(wrappers()).toHaveLength(1);
    renderer.replaceBlocks(filled, filled.withBody("", lexer, MAX).model);
    expect(preview.children).toHaveLength(1);
    expect((preview.firstElementChild as Element).classList.contains("md-block-empty")).toBe(true);
  });

  it("AT-MR-13b should give only the renderer's own empty block from getEmptyBlockElement (by reference)", () => {
    expect(renderer.getEmptyBlockElement()).toBeNull();
    renderer.renderBlocks(model(""));
    expect(renderer.getEmptyBlockElement()).toBe(preview.firstElementChild);
    const m = model("");
    const filled = m.withBody("Now text\n", lexer, MAX).model;
    renderer.replaceBlocks(m, filled);
    expect(renderer.getEmptyBlockElement()).toBeNull();
    renderer.replaceBlocks(filled, filled.withBody("", lexer, MAX).model);
    expect(renderer.getEmptyBlockElement()).toBe(preview.firstElementChild);
    renderer.renderBlocks(model('<div class="md-block md-block-empty">user</div>\n'));
    expect(renderer.getEmptyBlockElement()).toBeNull();
  });

  it("AT-MR-14a should take block identity only from the renderer's own wrappers (Q1)", () => {
    const m = model(loadFixtureLf("spoof-block-id.md"));
    const paraA = m.getBlocks()[0];
    expect(paraA.id).toBe(1); // Why: The fixture's fake data-block-id="1" points at paragraph A.
    renderer.renderBlocks(m);

    const direct = [...preview.children].filter((el) => el.classList.contains("md-block"));
    expect(direct).toHaveLength(m.getBlocks().length);
    const fakeDiv = [...preview.querySelectorAll('[data-block-id="1"]')].find((el) => !direct.includes(el)) as HTMLElement;
    expect(fakeDiv).toBeTruthy();
    expect(direct).not.toContain(fakeDiv);

    const owner = direct.find((w) => w.contains(fakeDiv)) as HTMLElement;
    expect(renderer.findBlockIdAt(fakeDiv)).toBe(Number(owner.dataset.blockId));
    expect(renderer.findBlockIdAt(fakeDiv)).not.toBe(1);
    // Why: A document can write the attribute itself, so its value must not decide.
    owner.dataset.blockId = "999";
    expect(renderer.findBlockIdAt(fakeDiv)).not.toBe(999);
    expect(renderer.getBlockElement(paraA.id)).toBe(direct[0]);
    expect(renderer.findBlockIdAt(document.body)).toBe(null);
  });

  it("AT-MR-14b should keep the wrapper markup as code, not part of the sanitized string", () => {
    const spy = vi.spyOn(renderer.sanitizer, "sanitize");
    renderer.renderBlocks(model("Para\n"));
    expect(spy.mock.results[0].value).not.toMatch(/md-block|data-block-id/);
  });

  // Spec: OS-14, FS-01.
  it("should show an escaped error inside its own wrapper for a block that fails to parse", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const m = model("A\n\nB\n");
    const broken = {
      ...marked,
      Lexer: class {
        declare tokens: Token[] & { links: Links };

        constructor() {
          this.tokens = [] as unknown as Token[] & { links: Links };
          this.tokens.links = {};
        }
        lex() {
          throw new Error("<img src=x onerror=alert(1)>");
        }
      },
      defaults: marked.defaults,
      parser: () => "",
    };
    const r = new MarkdownRenderer(preview, new MarkedParser(broken as unknown as ConstructorParameters<typeof MarkedParser>[0]), new HljsColorizer(), new DompurifyDocumentSanitizer());
    r.renderBlocks(m);
    expect(preview.querySelector("img")).toBeNull();
    const message = "Reading this Markdown failed: <img src=x onerror=alert(1)>";
    expect(wrappers().map((el) => [...el.children].map((child) => child.textContent))).toEqual(m.getBlocks().map((block) => [message, block.raw]));
  });
});
