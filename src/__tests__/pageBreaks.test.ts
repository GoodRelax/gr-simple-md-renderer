// Spec: INV-107, 5.29.
// Summary: The tests shall hold the marker rules against the real Markdown renderer and block editor.

import { afterEach, describe, expect, it, vi } from "vitest";
import { Marked } from "marked";
import { CONFIG } from "../js/config.ts";
import { breakingMarks, isPageBreakToken } from "../js/pageBreaks.ts";
import { showEditorsOnPaper } from "../js/paperEditors.ts";
import MarkedParser from "../js/classes/MarkedParser.ts";
import MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";
import PageBreakMarks from "../js/classes/PageBreakMarks.ts";
import PaperLayout from "../js/classes/PaperLayout.ts";
import { markdownRendererOf } from "./helpers/markdownRendererOf.ts";
import { drawn, setupEdit } from "./helpers/editStack.ts";
import type { EditStack } from "./helpers/editStack.ts";
import { pointer, tap } from "./helpers/editDom.ts";

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return { ...actual, applyTheme: vi.fn(), waitForDOMStability: vi.fn().mockResolvedValue(true) };
});

const MARK = "md-block-page-break";
const BREAK_AFTER = "md-block-break-after";
const maxCells = CONFIG.edit.diffMaxCells;

let stack: EditStack | null = null;
afterEach(() => {
  stack?.teardown();
  stack = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Summary: The function shall return a preview and a block renderer for the given Markdown. */
function render(body: string) {
  const preview = document.createElement("div");
  const marked = new Marked();
  const lexer = (source: string) => marked.lexer(source);
  const renderer = markdownRendererOf(preview, new MarkedParser(marked), { colorizer: null });
  const model = MarkdownBlockModel.fromBody(body, lexer);
  renderer.renderBlocks(model);
  return { preview, renderer, model, lexer };
}

/** Summary: The function shall return the indices of direct wrappers with the given class. */
function indicesWith(preview: HTMLElement, name: string): number[] {
  return Array.from(preview.children).flatMap((wrapper, index) => wrapper.classList.contains(name) ? [index] : []);
}

describe("AT-PBK page break markers (INV-107)", () => {
  it.each([
    ["***", true],
    ["* * *", true],
    ["****", true],
    ["   ***", true],
    ["---", false],
    ["___", false],
  ])("AT-PBK-01 should classify the horizontal rule %j as a mark only if expected (%s)", (raw, expected) => {
    const [token] = new Marked().lexer(raw);
    expect(token.type).toBe("hr");
    expect(isPageBreakToken(token)).toBe(expected);
  });

  it("AT-PBK-02 should accept only a standalone command in a paragraph", () => {
    for (const raw of ["\\newpage", "\t\\pagebreak \n", " \\clearpage "]) {
      expect(isPageBreakToken({ type: "paragraph", raw }), raw).toBe(true);
    }
    for (const raw of [
      "text \\newpage", "\\newpage text", "\\newpage\n\\pagebreak",
      "\\Newpage", "\\\\newpage", "`\\clearpage`",
    ]) {
      expect(isPageBreakToken({ type: "paragraph", raw }), raw).toBe(false);
    }
    for (const type of ["code", "html", "blockquote", "text"]) {
      expect(isPageBreakToken({ type, raw: "\\pagebreak" }), type).toBe(false);
    }
  });

  it("AT-PBK-03 should choose the last mark between content blocks across hidden blocks", () => {
    expect(breakingMarks([
      "mark", "hidden", "content", "mark", "hidden", "mark", "hidden",
      "content", "mark", "content", "mark", "hidden",
    ])).toEqual([5, 8]);
    expect(breakingMarks([])).toEqual([]);
    expect(breakingMarks(["mark", "mark"])).toEqual([]);
    expect(breakingMarks(["hidden", "mark", "hidden", "mark"])).toEqual([]);
    expect(breakingMarks(["hidden", "mark", "content"])).toEqual([]);
    expect(breakingMarks(["content", "mark", "hidden"])).toEqual([]);
  });

  it.each(["***", "* * *", "****", " \\newpage ", "\\pagebreak", "\\clearpage"])(
    "AT-PBK-04a should show %s as an empty labelled separator and carry a break",
    (source) => {
      const body = `A\n\n${source}\n\nB`;
      const { preview, model } = render(body);
      const mark = preview.querySelector<HTMLElement>(".grsmd-page-break-mark");
      expect(indicesWith(preview, MARK)).toEqual([1]);
      expect(indicesWith(preview, BREAK_AFTER)).toEqual([1]);
      expect(mark?.getAttribute("role")).toBe("separator");
      expect(mark?.getAttribute("aria-label")).toBe("Page break");
      expect(mark?.dataset.label).toBe("Page break");
      expect(mark?.childNodes).toHaveLength(0);
      const range = document.createRange();
      range.selectNodeContents(preview);
      expect(range.toString()).toMatch(/^\s*A\s*B\s*$/);
      expect(model.toBody()).toBe(body);
    },
  );

  it("AT-PBK-04b should keep dash and underscore rules as horizontal lines", () => {
    const { preview } = render("A\n\n---\n\nB\n\n___\n\nC");
    expect(preview.querySelectorAll("hr")).toHaveLength(2);
    expect(indicesWith(preview, MARK)).toEqual([]);
    expect(indicesWith(preview, BREAK_AFTER)).toEqual([]);
  });

  it.each([
    ["- item\n\n  ***\n\n  tail", "ul hr"],
    ["> ***\n>\n> \\newpage", "blockquote hr"],
    ["| Marker |\n| --- |\n| \\clearpage |", "td"],
    ["```\n***\n\\pagebreak\n```", "pre code"],
    ['<div id="author-example">***\n\\newpage</div>', "#author-example"],
    ["text \\newpage text", "p"],
  ])("AT-PBK-04c should leave %s in its usual rendered block", (source, selector) => {
    const { preview } = render(`A\n\n${source}\n\nB`);
    expect(preview.querySelector(selector)).not.toBeNull();
    expect(indicesWith(preview, MARK)).toEqual([]);
    expect(indicesWith(preview, BREAK_AFTER)).toEqual([]);
  });

  it("AT-PBK-05a should break once in a run and skip markers at either end", () => {
    const { preview } = render("***\n\nA\n\n***\n\n[d]: /x\n\n<!-- note -->\n\n\\newpage\n\nB\n\n***");
    expect(indicesWith(preview, "md-block-hidden")).toEqual([3, 4]);
    expect(indicesWith(preview, MARK)).toEqual([0, 2, 5, 7]);
    expect(indicesWith(preview, BREAK_AFTER)).toEqual([5]);
  });

  it.each([
    "***\n\n\\newpage\n\n[d]: /x",
    "[d]: /x\n\n***\n\nA",
    "A\n\n***\n\n<!-- note -->",
    "A\n\n***\n\n<script></script>",
  ])(
    "AT-PBK-05b should skip the breaks when either side lacks visible content in %s",
    (body) => {
      const { preview } = render(body);
      expect(indicesWith(preview, BREAK_AFTER)).toEqual([]);
    },
  );

  it("AT-PBK-05c should keep authored content and remove application classes from it", () => {
    const html = '<div id="author-mark" class="author-card md-block md-block-page-break md-block-break-after" data-block-id="99"><div class="grsmd-page-break-mark" data-label="Fake">Authored</div></div>';
    const { preview } = render(`A\n\n${html}\n\nB`);
    const authored = preview.querySelector("#author-mark");
    expect(authored?.textContent).toBe("Authored");
    expect(authored?.className).toBe("author-card");
    expect(authored?.firstElementChild?.getAttribute("data-label")).toBe("Fake");
    expect(preview.querySelector(`.${MARK}, .${BREAK_AFTER}, .grsmd-page-break-mark`)).toBeNull();
  });

  it("AT-PBK-05d should leave a trailing mark without a break when a gap editor follows it", () => {
    const { preview, renderer, model } = render("A\n\n***");
    const gap = document.createElement("div");
    gap.textContent = "Uncommitted gap text";
    renderer.placeGapEditor(gap, model.getBlocks()[1].id, null);
    renderer.replaceBlocks(model, model);
    expect(preview.lastElementChild).toBe(gap);
    expect(indicesWith(preview, MARK)).toEqual([1]);
    expect(indicesWith(preview, BREAK_AFTER)).toEqual([]);
  });

  it("AT-PBK-05e should leave the empty document placeholder without a mark or a break", () => {
    const { preview } = render("");
    expect(indicesWith(preview, "md-block-empty")).toEqual([0]);
    expect(indicesWith(preview, MARK)).toEqual([]);
    expect(indicesWith(preview, BREAK_AFTER)).toEqual([]);
  });

  it("AT-PBK-06a should recompute breaks for kept wrappers after recovery", () => {
    const { preview, model, renderer, lexer } = render("A\n\n***\n\nB");
    const marker = preview.children[1];
    const remembered = renderer.keepShownBlocks();
    const last = model.getBlocks()[2].id;
    const shortened = model.removeRange(last, last, lexer, maxCells).model;
    renderer.replaceBlocks(model, shortened);
    expect(preview.children[1]).toBe(marker);
    expect(indicesWith(preview, BREAK_AFTER)).toEqual([]);
    renderer.putBackBlocks(remembered);
    expect(preview.children[1]).toBe(marker);
    expect(indicesWith(preview, BREAK_AFTER)).toEqual([1]);
    renderer.redrawBlocks(shortened);
    expect(indicesWith(preview, BREAK_AFTER)).toEqual([]);
  });

  it("AT-PBK-06b should match a full draw after commit, insert, delete, undo, redo and replace", async () => {
    const s = stack = await setupEdit("A\n\nMiddle\n\nB");
    const { body, editing } = s.drawing;
    const assertBreaks = (expected: number[]) => {
      const full = render(body.getBody());
      const actual = indicesWith(s.preview, BREAK_AFTER);
      expect(actual).toEqual(expected);
      expect(actual).toEqual(indicesWith(full.preview, BREAK_AFTER));
      expect(indicesWith(s.preview, MARK)).toEqual(indicesWith(full.preview, MARK));
    };

    await editing.commitBlock(s.block((block) => block.raw.startsWith("Middle")).block.id, "***");
    assertBreaks([1]);
    const marker = s.block((block) => block.type === "hr").block;
    const inserted = editing.insertBlock("\\clearpage", { afterBlockId: marker.id });
    await inserted.rendering;
    assertBreaks([2]);
    expect(inserted.blockId).not.toBeNull();
    const insertedId = inserted.blockId as number;
    await editing.deleteBlocks(insertedId, insertedId);
    assertBreaks([1]);
    await editing.undoLastCommit();
    assertBreaks([2]);
    await editing.redoLastCommit();
    assertBreaks([1]);
    await editing.replaceBody("A\n\n---\n\nB", 0);
    assertBreaks([]);
    expect(s.preview.querySelector("hr")).not.toBeNull();
  });

  it.each(["***", "* * *", "\\newpage", "\\pagebreak", "\\clearpage"])(
    "AT-PBK-07 should reopen %s and leave the body revision alone on an unchanged commit",
    async (source) => {
      const s = stack = await setupEdit(`A\n\n${source}\n\nB`);
      const { body } = s.drawing;
      const original = body.getBody();
      const revision = body.getBodyRevision();
      const { el } = s.block((block) => block.raw.trim() === source);
      const mark = el.firstElementChild as HTMLElement;
      tap(mark);
      expect(s.editor().value).toBe(source);
      pointer(document.body, "pointerdown");
      await drawn(s);
      expect(s.editor()).toBeNull();
      expect(el.firstElementChild).toBe(mark);
      expect(body.getBody()).toBe(original);
      expect(body.getBodyRevision()).toBe(revision);
      expect(body.canUndo()).toBe(false);
    },
  );

  it("AT-PBK-08 should give the paper the uncommitted marker editor text and keep its editor open", async () => {
    const s = stack = await setupEdit("A\n\n\\newpage\n\nB");
    const { body } = s.drawing;
    const original = body.getBody();
    const { el } = s.block((block) => block.raw.startsWith("\\newpage"));
    tap(el.firstElementChild as HTMLElement);
    const editor = s.editor();
    expect(editor.value).toBe("\\newpage");
    editor.value = "Typed for paper\nSecond line";
    const takeBack = showEditorsOnPaper(s.preview);
    expect(el.classList.contains("md-block-editing")).toBe(true);
    expect(editor.nextElementSibling?.textContent).toBe(editor.value);
    expect(body.getBody()).toBe(original);
    takeBack();
    expect(el.querySelector(".grsmd-paper-text")).toBeNull();
    expect(s.editor()).toBe(editor);
    expect(editor.value).toBe("Typed for paper\nSecond line");
    expect(body.getBody()).toBe(original);
  });

  it.each([
    { source: "A\n\n***\n\n***\n\nB", openIndex: 2, paperBreaks: [1] },
    { source: "A\n\n***\n\nB", openIndex: 1, paperBreaks: [] },
  ])("AT-PBK-21 should count the open marker at index $openIndex as content during printing", async ({
    source, openIndex, paperBreaks,
  }) => {
    const s = stack = await setupEdit(source);
    const marker = s.preview.children[openIndex];
    tap(marker.firstElementChild as HTMLElement);
    const editor = s.editor();
    editor.value = "Draft";
    expect(indicesWith(s.preview, BREAK_AFTER)).toEqual([openIndex]);

    const win = new EventTarget();
    new PaperLayout(win as unknown as Window, {
      editors: () => showEditorsOnPaper(s.preview),
      pageBreaks: () => s.markdownRenderer.preparePageBreaksForPaper(),
    });
    win.dispatchEvent(new Event("beforeprint"));
    expect(indicesWith(s.preview, BREAK_AFTER)).toEqual(paperBreaks);
    expect(editor.nextElementSibling?.textContent).toBe("Draft");

    win.dispatchEvent(new Event("afterprint"));
    expect(indicesWith(s.preview, BREAK_AFTER)).toEqual([openIndex]);
    expect(marker.querySelector(".grsmd-paper-text")).toBeNull();
    expect(s.editor()).toBe(editor);
    expect(editor.value).toBe("Draft");
    expect(s.drawing.body.getBody()).toBe(source);
  });

  it.each([
    { before: "---", after: "***", marks: [1], child: ".grsmd-page-break-mark" },
    { before: "***", after: "---", marks: [], child: "hr" },
  ])("AT-PBK-22 should update the marker when the same block id goes from $before to $after", ({
    before, after, marks, child,
  }) => {
    const { preview, renderer, model, lexer } = render(`A\n\n${before}\n\nB`);
    const next = MarkdownBlockModel.fromBody(`A\n\n${after}\n\nB`, lexer);
    const previousBlock = model.getBlocks()[1];
    const nextBlock = next.getBlocks()[1];
    expect(nextBlock.id).toBe(previousBlock.id);
    expect(renderer.cachedBlockHtml(nextBlock, next.links)).toBe(renderer.cachedBlockHtml(previousBlock, model.links));

    renderer.replaceBlocks(model, next);
    expect(indicesWith(preview, MARK)).toEqual(marks);
    expect(indicesWith(preview, BREAK_AFTER)).toEqual(marks);
    expect(preview.children[1].firstElementChild?.matches(child)).toBe(true);
  });

  it("AT-PBK-09a should visit each wrapper once per full, partial or recovery draw of one megabyte", () => {
    const refresh = vi.spyOn(PageBreakMarks.prototype, "refresh");
    const nextSibling = vi.spyOn(Element.prototype, "nextElementSibling", "get");
    const paragraph = "x".repeat(4096);
    const body = Array.from({ length: 256 }, (_, index) => `${index} ${paragraph}`).join("\n\n***\n\n");
    const { preview, renderer, model, lexer } = render(body);
    const expectOnePass = (breaks: number) => {
      expect(refresh).toHaveBeenCalledTimes(1);
      const visited = nextSibling.mock.contexts.filter((node) => (node as Element).parentElement === preview);
      expect(visited).toEqual(Array.from(preview.children));
      expect(indicesWith(preview, BREAK_AFTER)).toHaveLength(breaks);
      refresh.mockClear();
      nextSibling.mockClear();
    };

    expectOnePass(255);
    const last = model.getBlocks().at(-1)!.id;
    const shortened = model.removeRange(last, last, lexer, maxCells).model;
    renderer.replaceBlocks(model, shortened);
    expectOnePass(254);
    renderer.redrawBlocks(model);
    expectOnePass(255);
  }, 30000);

  it("AT-PBK-09b should read each block kind once when choosing page breaks", () => {
    const run = ["content", "mark", "hidden", "mark"] as const;
    const kinds = Array.from({ length: 4096 }, () => run).flat();
    let reads = 0;
    const counted = new Proxy(kinds, {
      get(target, key, receiver) {
        if (typeof key === "string" && /^\d+$/.test(key)) reads++;
        return Reflect.get(target, key, receiver);
      },
    });
    expect(breakingMarks(counted)).toEqual(Array.from({ length: 4095 }, (_, index) => 4 * index + 3));
    expect(reads).toBe(kinds.length);
  });
});
