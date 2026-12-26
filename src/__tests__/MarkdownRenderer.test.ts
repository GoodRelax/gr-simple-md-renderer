import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Marked } from "marked";
import { mathExtension } from "./helpers/math.ts";
import DompurifyDocumentSanitizer from "../js/classes/DompurifyDocumentSanitizer.ts";
import HljsColorizer from "../js/classes/HljsColorizer.ts";
import MarkdownRenderer from "../js/classes/MarkdownRenderer.ts";
import MarkedParser from "../js/classes/MarkedParser.ts";
import MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";
import type { TokensList } from "marked";

// Why: The marked setup is the same as in src/js/main.ts, on an isolated instance.
function createMarked() {
  const marked = new Marked();
  marked.use(mathExtension());
  return marked;
}

// Spec: AT-MR-09.
// Why: The sanitization and content tests run through all three paths that put Markdown into the preview: render (whole document), renderBlocks (full render by block) and replaceBlocks (partial render after an edit).
const PATHS = ["render", "renderBlocks", "replaceBlocks"];

describe.each(PATHS)("MarkdownRenderer via %s", (path) => {
  let preview: HTMLDivElement;
  let renderer: MarkdownRenderer;
  let lexer: (src: string) => TokensList;

  beforeEach(() => {
    preview = document.createElement("div");
    document.body.appendChild(preview);
    const marked = createMarked();
    lexer = (src) => marked.lexer(src);
    renderer = new MarkdownRenderer(preview, new MarkedParser(marked), new HljsColorizer(), new DompurifyDocumentSanitizer());
  });

  afterEach(() => {
    preview.remove();
    vi.restoreAllMocks();
  });

  // Summary: The function shall render markdown through the path, with the same signature as renderer.render(markdown).
  function show(markdown: string) {
    if (path === "render") return renderer.render(markdown);
    const model = MarkdownBlockModel.fromBody(markdown, lexer, 1);
    if (path === "renderBlocks") return renderer.renderBlocks(model);
    const before = MarkdownBlockModel.fromBody("placeholder paragraph", lexer, 1);
    renderer.renderBlocks(before);
    renderer.replaceBlocks(before, before.withBody(markdown, lexer, 250000).model);
  }

  describe("AT-MR-21 OS-14, FS-01: sanitization", () => {
    it("should strip inline event handlers from raw HTML", async () => {
      await show("before\n\n<img src=x onerror=alert(1)>\n\nafter");
      expect(preview.querySelector("[onerror]")).toBeNull();
      expect(preview.innerHTML).not.toMatch(/onerror/i);
    });

    it("should remove <script> elements", async () => {
      await show("<script>alert(1)</script>\n\ntext");
      expect(preview.querySelector("script")).toBeNull();
      expect(preview.innerHTML).not.toMatch(/<script/i);
    });

    it("should remove javascript: URLs from raw HTML anchors", async () => {
      await show('<a href="javascript:alert(1)">raw</a>');
      preview.querySelectorAll("a").forEach((a: Element) => {
        expect(a.getAttribute("href") || "").not.toMatch(/^\s*javascript:/i);
      });
    });

    it("should remove javascript: URLs from Markdown links", async () => {
      await show("[md](javascript:alert(1))");
      preview.querySelectorAll("a").forEach((a: Element) => {
        expect(a.getAttribute("href") || "").not.toMatch(/^\s*javascript:/i);
      });
    });

    it("should remove nested event handlers on other elements", async () => {
      await show('<div onclick="alert(1)"><svg onload="alert(1)"></svg></div>');
      expect(preview.querySelector("[onclick]")).toBeNull();
      expect(preview.querySelector("[onload]")).toBeNull();
    });

    it("should not let MathML annotation smuggle active HTML", async () => {
      await show(
        '<math><semantics><mi>x</mi><annotation encoding="text/html"><img src=x onerror=alert(1)></annotation></semantics></math>\n\n' +
          '<math><semantics><mi>y</mi><annotation-xml encoding="text/html"><img src=x onerror=alert(2)></annotation-xml></semantics></math>',
      );
      expect(preview.querySelector("[onerror]")).toBeNull();
      // Why: <img> breaks out of foreign content and is sanitized as a plain inert image (same as with the default config), so nothing stays inside.
      expect(preview.querySelector("math img")).toBeNull();
      expect(preview.querySelector("annotation-xml")).toBeNull();
    });
  });

  describe("AT-MR-22 FS-01, INV-05: legitimate content survives sanitization", () => {
    it("should keep class language-mermaid on mermaid fenced blocks", async () => {
      await show("```mermaid\ngraph TD\n  A-->B\n```");
      const code = preview.querySelector("pre code.language-mermaid") as Element;
      expect(code).not.toBeNull();
      expect(code.textContent).toContain("A-->B");
    });

    it("should keep class language-plantuml and language-puml", async () => {
      await show(
        "```plantuml\n@startuml\nA -> B\n@enduml\n```\n\n```puml\n@startuml\nC -> D\n@enduml\n```",
      );
      expect(preview.querySelector("pre code.language-plantuml")).not.toBeNull();
      expect(preview.querySelector("pre code.language-puml")).not.toBeNull();
    });

    it("should render KaTeX (HTML spans with style and MathML)", async () => {
      await show("Inline $x^2 + y^2 = z^2$ math.\n\n$$\n\\frac{a}{b}\n$$");
      expect(preview.querySelector(".katex")).not.toBeNull();
      expect(preview.querySelector(".katex-display")).not.toBeNull();
      expect(preview.querySelector(".katex math")).not.toBeNull();
      expect(preview.querySelector(".katex-html [style]")).not.toBeNull();
    });

    it("should keep KaTeX MathML semantics/annotation without stray TeX text", async () => {
      await show("$x^2$");
      const math = preview.querySelector(".katex math") as Element;
      const annotation = math.querySelector("semantics > annotation") as Element;
      expect(annotation).not.toBeNull();
      expect(annotation.getAttribute("encoding")).toBe("application/x-tex");
      expect(annotation.textContent).toBe("x^2");
      // Why: With the defaults bare text nodes leaked directly under <math>.
      const strayText = [...math.childNodes].filter(
        (n) => n.nodeType === Node.TEXT_NODE && (n.textContent as string).trim() !== "",
      );
      expect(strayText).toEqual([]);
    });

    it("should keep task-list checkboxes", async () => {
      await show("- [x] done\n- [ ] todo");
      const boxes = preview.querySelectorAll('input[type="checkbox"]');
      expect(boxes.length).toBe(2);
      expect((boxes[0] as HTMLInputElement).checked).toBe(true);
      expect((boxes[1] as HTMLInputElement).checked).toBe(false);
    });

    it("should keep tables", async () => {
      await show("| a | b |\n|---|---|\n| 1 | 2 |");
      expect(preview.querySelector("table thead th")).not.toBeNull();
      expect(preview.querySelectorAll("table tbody td").length).toBe(2);
    });

    it("should highlight ordinary code blocks", async () => {
      await show("```js\nconst x = 1;\n```");
      const code = preview.querySelector("pre code.language-js") as Element;
      expect(code).not.toBeNull();
      expect(code.classList.contains("hljs")).toBe(true);
    });
  });

  describe("AT-MR-23 FS-01, OS-14: parse error path", () => {
    it.runIf(path === "render")("should escape the error message instead of injecting it as HTML", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const throwingMarked = {
        parse: () => {
          throw new Error("<img src=x onerror=alert(1)>");
        },
      };
      renderer = new MarkdownRenderer(preview, new MarkedParser(throwingMarked as unknown as ConstructorParameters<typeof MarkedParser>[0]), new HljsColorizer(), new DompurifyDocumentSanitizer());
      await renderer.render("anything");

      expect(preview.querySelector("img")).toBeNull();
      const pre = preview.querySelector("pre") as HTMLPreElement;
      expect(pre).not.toBeNull();
      expect(pre.textContent).toBe(
        "Reading this Markdown failed: <img src=x onerror=alert(1)>",
      );
    });

    it.runIf(path === "render")("AT-MR-31 should show the source as plain text below the error message", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      vi.spyOn(renderer.parser, "documentHtml").mockImplementation(() => {
        throw new Error("boom");
      });
      const source = "\n# Head\n\n<b>&amp;</b> <img src=x onerror=alert(1)>\n";
      await renderer.render(source);
      expect([...preview.children].map((el) => [el.tagName, el.textContent])).toEqual([
        ["PRE", "Reading this Markdown failed: boom"],
        ["PRE", source],
      ]);
      await renderer.render("a\n".repeat(20000) + "end");
      expect([...preview.children].slice(1).map((el) => (el.textContent as string).split("\n").length)).toEqual([10000, 10000, 1]);
    });
  });
});
