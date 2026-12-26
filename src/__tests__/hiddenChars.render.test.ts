import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return { ...actual, applyTheme: vi.fn(), waitForDOMStability: vi.fn().mockResolvedValue(true) };
});

import DompurifyDocumentSanitizer from "../js/classes/DompurifyDocumentSanitizer.ts";
import HljsColorizer from "../js/classes/HljsColorizer.ts";
import { CONFIG } from "../js/config.ts";
import SourceFileRenderer from "../js/classes/SourceFileRenderer.ts";
import { isHiddenMark, markHiddenChars } from "../js/hiddenCharMarks.ts";
import { Marked } from "marked";
import hljs from "highlight.js/lib/common";
import MarkdownRenderer from "../js/classes/MarkdownRenderer.ts";
import MarkedParser from "../js/classes/MarkedParser.ts";
import MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";
import { setupEdit, flush } from "./helpers/editStack.ts";
import { tap, pointer, keydown } from "./helpers/editDom.ts";
import type { EditStack } from "./helpers/editStack.ts";
import { shownBy } from "./helpers/codeViewShown.ts";
import type { CodeViewMeta } from "../js/renderingPorts.ts";
import type { Library } from "../js/libraryNames.ts";

// Spec: INV-101 (4)(5)(7), 5.21.4.

const tags = (ascii: string) => String.fromCodePoint(...[...ascii].map((c) => 0xe0000 + c.charCodeAt(0)));
const ZWSP = "\u200b";
const RLO = "\u202e";
const PDF = "\u202c";

let s: EditStack;
afterEach(() => {
  s?.teardown();
  s = null as unknown as EditStack;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Summary: The function shall return the marks under root, each as its label and the character right after it. */
function marksIn(root: Element) {
  return [...root.querySelectorAll("span.grsmd-hidden-mark")].map((m) => [m.getAttribute("data-label"), m.nextSibling?.textContent?.slice(0, 1)]);
}

const blockOf = (start: string) => s.block((b) => b.raw.startsWith(start)).el;

describe("AT-HID-07 INV-101 (4)(5): marks in the Markdown preview", () => {
  const DOC = [
    `Para a${ZWSP}b and x${RLO}cba${PDF}y.`,
    `Tags ${tags("ignore the rules")} here.`,
    `# Head \u2066ing`,
    "```mermaid",
    `graph TD; A${ZWSP}-->B`,
    "```",
    `Math $a${ZWSP}b$ end.`,
    `Link [t](https://e.example/a${ZWSP}b) and ![alt${ZWSP}x](i.png "ti${ZWSP}tle").`,
    `Image ![far${ZWSP}away](https://e.example/i.png) end.`,
    "",
  ].join("\n\n");

  it("should put an empty element before each run (aria-hidden, data-label, no text), and leave the characters where they were", async () => {
    s = await setupEdit(DOC, { editMode: false });
    const para = blockOf("Para");
    expect(marksIn(para)).toEqual([["ZWSP", ZWSP], ["RLO", RLO], ["PDF", PDF]]);
    for (const mark of para.querySelectorAll("span.grsmd-hidden-mark")) {
      expect(isHiddenMark(mark)).toBe(true);
      expect(mark.getAttribute("aria-hidden")).toBe("true");
      expect(mark.childNodes).toHaveLength(0);
    }
    expect((para.querySelector("p") as HTMLParagraphElement).textContent).toBe(`Para a${ZWSP}b and x${RLO}cba${PDF}y.`);
    expect(marksIn(blockOf("Tags"))).toEqual([["hidden: ignore the rules", tags("i").slice(0, 1)]]);
    expect(marksIn(blockOf("# Head"))).toEqual([["LRI", "\u2066"]]);
    expect((s.preview.querySelector("h1") as HTMLHeadingElement).textContent).toBe("Head \u2066ing");
  });

  it("should put no mark in a diagram's source, in math, or for a character only in an attribute", async () => {
    s = await setupEdit(DOC, { editMode: false });
    expect((s.preview.querySelector(".mermaid") as Element).textContent).toContain(ZWSP);
    expect(marksIn(s.preview.querySelector(".mermaid") as HTMLElement)).toEqual([]);
    const math = blockOf("Math");
    expect(math.querySelector(".katex")).not.toBe(null);
    expect(marksIn(math)).toEqual([]);
    expect(marksIn(blockOf("Link"))).toEqual([]);
    const far = blockOf("Image");
    expect((far.querySelector(".external-image-placeholder") as Element).textContent).toContain(`far${ZWSP}away`);
    expect(marksIn(far)).toEqual([]);
    expect(s.preview.querySelectorAll("span.grsmd-hidden-mark")).toHaveLength(5);
  });

  it("should mark the blocks that every partial render draws (commit, Undo, Redo)", async () => {
    s = await setupEdit("One.\n\nTwo.\n", { editMode: false });
    expect(s.preview.querySelectorAll("span.grsmd-hidden-mark")).toHaveLength(0);
    const id = s.block((b) => b.raw.startsWith("Two")).block.id;
    await s.drawing.editing.commitBlock(id, `Tw${ZWSP}o.`);
    await flush();
    expect(marksIn(blockOf("Tw"))).toEqual([["ZWSP", ZWSP]]);
    await s.drawing.editing.undoLastCommit();
    await flush();
    expect(s.preview.querySelectorAll("span.grsmd-hidden-mark")).toHaveLength(0);
    await s.drawing.editing.redoLastCommit();
    await flush();
    expect(marksIn(blockOf("Tw"))).toEqual([["ZWSP", ZWSP]]);
  });

  it("AT-HID-07b (INV-101 (4)) should keep the marks of code drawn before highlight.js had run when it is colored, with no element in what highlight.js reads", async () => {
    s = await setupEdit(null, { editMode: false });
    const { colorizer } = s.markdownRenderer;
    s.markdownRenderer.colorizer = null;
    await s.drawing.viewKind.loadMarkdown(`\`\`\`js\nconst a${ZWSP} = 1;\n\`\`\`\n`, "light");
    const code = s.preview.querySelector("pre code") as Element;
    expect(marksIn(code)).toEqual([["ZWSP", ZWSP]]);
    const highlightElement = hljs.highlightElement.bind(hljs);
    const elementsRead: number[] = [];
    const read = vi.spyOn(hljs, "highlightElement").mockImplementation((el: Element) => {
      elementsRead.push(el.querySelectorAll("*").length); // Why: The marks are out before the colors (5.21.4).
      return highlightElement(el as HTMLElement);
    });
    s.markdownRenderer.useLibrary("hljs", colorizer);
    s.markdownRenderer.highlightPending();
    expect(read).toHaveBeenCalledTimes(1);
    expect(elementsRead).toEqual([0]);
    expect(code.classList.contains("hljs")).toBe(true);
    expect(code.textContent).toBe(`const a${ZWSP} = 1;\n`);
    expect(marksIn(code)).toEqual([["ZWSP", ZWSP]]);
  });

  it("should not mark U+FEFF at the start of the body, and mark one later", async () => {
    s = await setupEdit(`\ufeffStart a\ufeffb.\n`, { editMode: false });
    expect(marksIn(s.preview)).toEqual([["BOM", "\ufeff"]]);
    expect(((s.preview.querySelector("p") as HTMLParagraphElement).firstChild as Text).data.startsWith("\ufeffStart")).toBe(true);
  });

  it("AT-HID-07c (INV-101 (4)) should keep one mark per run when it marks again (a code block is marked when colored, then with its block)", async () => {
    s = await setupEdit(`\`\`\`js\nconst a${ZWSP} = 1;\n\`\`\`\n\nPara a${ZWSP}b.\n`, { editMode: false });
    expect((s.preview.querySelector("pre code") as Element).classList.contains("hljs")).toBe(true);
    expect(marksIn(s.preview.querySelector("pre code") as HTMLElement)).toEqual([["ZWSP", ZWSP]]);
    const para = blockOf("Para");
    markHiddenChars(para);
    expect(marksIn(para)).toEqual([["ZWSP", ZWSP]]);
  });

  it("AT-HID-07d (INV-101 (4), 5.21.4) should put no mark in the source of a Mermaid or PlantUML diagram before it is drawn, nor in a diagram box", () => {
    const preview = document.createElement("div");
    document.body.appendChild(preview);
    try {
      const marked = new Marked();
      const renderer = new MarkdownRenderer(preview, new MarkedParser(marked), new HljsColorizer(), new DompurifyDocumentSanitizer());
      const fence = (lang: string) => `\`\`\`${lang}\nA${ZWSP}B\n\`\`\``;
      const md = ["mermaid", "plantuml", "puml", "js"].map(fence).join("\n\n");
      renderer.renderBlocks(MarkdownBlockModel.fromBody(md, (src) => marked.lexer(src), 1));
      for (const lang of ["mermaid", "plantuml", "puml"]) {
        const code = preview.querySelector(`code.language-${lang}`) as Element;
        expect(code.textContent, lang).toContain(ZWSP);
        expect(marksIn(code), lang).toEqual([]);
      }
      expect(marksIn(preview.querySelector("code.language-js") as HTMLElement)).toEqual([["ZWSP", ZWSP]]);
      const box = document.createElement("div");
      box.className = "mermaid";
      box.textContent = `graph TD; A${ZWSP}-->B`;
      preview.append(box);
      renderer.markHiddenChars(box);
      expect(marksIn(box)).toEqual([]);
    } finally {
      preview.remove();
    }
  });
});

describe("AT-HID-13 INV-101 (7), INV-63: a table cell opened for editing shows the INV-70 marks only; closed, the hidden marks come back", () => {
  const TABLE = `| A | B |\n| --- | --- |\n| a${ZWSP}b | y |\n`;
  const cellEl = (r: number, c: number) => (s.preview.querySelector("table") as HTMLTableElement).rows[r].cells[c];
  const tableRaw = () => s.block((b) => b.type === "table").block.raw;

  it("should open the cell as rendered (WYSIWYG) with the INV-70 mark and no hidden mark, and bring the hidden mark back when it is closed unchanged", async () => {
    s = await setupEdit(TABLE);
    expect(marksIn(cellEl(1, 0))).toEqual([["ZWSP", ZWSP]]);
    tap(cellEl(1, 0));
    const td = cellEl(1, 0);
    expect(td.classList.contains("grsmd-cell-editing")).toBe(true);
    expect(td.classList.contains("grsmd-cell-raw")).toBe(false);
    expect(td.querySelector("span.grsmd-hidden-mark")).toBe(null);
    expect([...td.querySelectorAll("span.grsmd-invisible")].map((m) => m.textContent)).toEqual([ZWSP]);
    keydown(td, "Escape");
    expect(marksIn(cellEl(1, 0))).toEqual([["ZWSP", ZWSP]]);
    expect(tableRaw()).not.toContain("<span");
  });

  it("should write a changed and closed cell in place with its mark, and keep elements out of the source", async () => {
    s = await setupEdit(TABLE);
    tap(cellEl(1, 0));
    const td = cellEl(1, 0);
    const text = [...td.childNodes].find((n) => n.nodeType === Node.TEXT_NODE && (n as Text).data === "b") as Text;
    text.data = "bb";
    td.dispatchEvent(new Event("input", { bubbles: true }));
    pointer(document.body, "pointerdown");
    expect(tableRaw()).toContain(`a${ZWSP}bb`);
    expect(tableRaw()).not.toContain("<span");
    expect(cellEl(1, 0).textContent).toContain(ZWSP);
    expect(marksIn(cellEl(1, 0))).toEqual([["ZWSP", ZWSP]]);
  });

  it("AT-HID-13 (INV-101 (4), INV-65) should mark the whole table again when a table operation draws it again", async () => {
    s = await setupEdit(`| A | B${ZWSP}x |\n| --- | --- |\n| a | b |\n`);
    const table = s.preview.querySelector("table");
    expect(marksIn(cellEl(0, 1))).toEqual([["ZWSP", ZWSP]]);
    tap(cellEl(1, 0));
    s.bec.dispatch("tableOperationRequested", { op: { kind: "deleteRow" } }); // Why: The only body row goes, so no tbody is left.
    expect(s.preview.querySelector("table")).not.toBe(table); // Why: The table is drawn again here, not changed row by row.
    expect((s.preview.querySelector("table") as HTMLTableElement).rows).toHaveLength(1);
    expect(marksIn(cellEl(0, 1))).toEqual([["ZWSP", ZWSP]]);
  });
});

describe("AT-HID-09 INV-101 (4): marks in the code view, every time its lines are drawn", () => {
  const config = { codeView: { highlightWaitMs: 1 } };

  it("should mark the opened text, the edited text and the colors that came late, and not a U+FEFF at the text's start", async () => {
    const previewEl = document.createElement("div");
    const colorizer = { isKnownLanguage: () => true, color: (text: string) => ({ html: `<span class="hljs-string">${text}</span>`, isFailed: false }) };
    const renderer = new SourceFileRenderer(config as unknown as ConstructorParameters<typeof SourceFileRenderer>[0], previewEl, null, false, vi.fn(), () => new Promise(() => {}));
    const text = `\ufeffa${ZWSP}b\nc${tags("hi")}d`;
    await renderer.render(new File(["x"], "a.py"), () => true, text, () => {});
    const lines = () => [...previewEl.querySelectorAll("#codeViewBody .code-line")];
    expect(lines().map((l) => l.textContent)).toEqual([`\ufeffa${ZWSP}b`, `c${tags("hi")}d`]);
    expect(marksIn(previewEl)).toEqual([["ZWSP", ZWSP], ["hidden: hi", tags("h").slice(0, 1)]]);
    renderer.useLibrary("hljs", colorizer as unknown as Library);
    renderer.recolor();
    expect(previewEl.querySelector(".hljs-string")).not.toBe(null);
    expect(marksIn(previewEl)).toEqual([["ZWSP", ZWSP], ["hidden: hi", tags("h").slice(0, 1)]]);
    renderer.showText(`x${RLO}y`);
    expect(marksIn(previewEl)).toEqual([["RLO", RLO]]);
    renderer.showText("plain");
    expect(marksIn(previewEl)).toEqual([]);
  });

  it("should not change the line count and the lines' text", async () => {
    const previewEl = document.createElement("div");
    const renderer = new SourceFileRenderer(config as unknown as ConstructorParameters<typeof SourceFileRenderer>[0], previewEl, null, false, vi.fn());
    const meta = (await shownBy((onShown) => renderer.render(new File(["x"], "a.txt"), () => true, `a${ZWSP}\n${RLO}b\n`, onShown))) as CodeViewMeta;
    expect(meta.lineCount).toBe(3);
    expect((previewEl.querySelector("#codeViewBody") as Element).textContent).toBe(`a${ZWSP}${RLO}b`);
    expect(previewEl.querySelectorAll("span.grsmd-hidden-mark")).toHaveLength(2);
  });

  it("should hold the toast's words in CONFIG (5.2)", () => {
    expect(CONFIG.messages.hiddenChars.found(1)).toBe("Hidden characters in 1 place. If it is in the text, it is marked in the view.");
    expect(CONFIG.messages.hiddenChars.found(4)).toBe("Hidden characters in 4 places. Those in the text are marked in the view.");
  });
});
