import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return { ...actual, applyTheme: vi.fn(), waitForDOMStability: vi.fn().mockResolvedValue(true) };
});

import { Marked } from "marked";
import markedKatex from "marked-katex-extension";
import hljs from "highlight.js/lib/common";
import DompurifyDocumentSanitizer from "../js/classes/DompurifyDocumentSanitizer.ts";
import HljsColorizer from "../js/classes/HljsColorizer.ts";
import MarkdownRenderer from "../js/classes/MarkdownRenderer.ts";
import MarkedParser from "../js/classes/MarkedParser.ts";
import MermaidRenderer from "../js/classes/MermaidRenderer.ts";
import PlantUMLRenderer from "../js/classes/PlantUMLRenderer.ts";
import ScrollMemento from "../js/classes/ScrollMemento.ts";
import EventTurn from "../js/classes/EventTurn.ts";
import RendererOrchestrator from "../js/classes/RendererOrchestrator.ts";
import ApplicationState from "../js/classes/ApplicationState.ts";
import MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";
import BlockDiff from "../js/classes/BlockDiff.ts";
import { CONFIG } from "../js/config.ts";
import { loadSampleLf, makeLexer, makeOneMegabyteDoc, makeDocWithDuplicateDefs, makeOneMegabyteTextDoc } from "./helpers/samples.ts";
import { setupEdit, drawn } from "./helpers/editStack.ts";
import { tap } from "./helpers/editDom.ts";
import { fakeDrawer } from "./helpers/fakeDrawer.ts";
import { viewPortOf } from "./helpers/viewPort.ts";
import type { TokensList } from "marked";
import type { MarkdownBlock } from "../js/classes/MarkdownBlockModel.ts";
import type SourceFileRenderer from "../js/classes/SourceFileRenderer.ts";

// Why: A whole-document render in jsdom can pass the global 5 s under CPU load.
const HEAVY_TEST_TIMEOUT_MS = 30000;
const PERF = process.env.GRSMD_PERF === "1";

function realStack() {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  const preview = document.createElement("div");
  document.body.appendChild(preview);
  const marked = new Marked();
  marked.use(markedKatex({ throwOnError: false }));
  const mermaidLib = fakeDrawer();
  const markdownRenderer = new MarkdownRenderer(preview, new MarkedParser(marked), new HljsColorizer(), new DompurifyDocumentSanitizer());
  const orchestrator = new RendererOrchestrator(
    new ApplicationState(),
    markdownRenderer,
    new MermaidRenderer(preview, mermaidLib),
    new PlantUMLRenderer(preview, { encode: () => "ENC" }),
    new ScrollMemento(preview),
    viewPortOf(preview),
    { render: vi.fn(), reload: vi.fn(), destroy: vi.fn() } as unknown as SourceFileRenderer,
    new EventTurn(),
  );
  return { preview, orchestrator, markdownRenderer, mermaidLib };
}

describe("AT-PERF-01 deterministic cost checks (always run; INV-51, INV-42)", () => {
  let stack: ReturnType<typeof realStack>;

  beforeEach(() => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
  });

  afterEach(() => {
    stack?.preview.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("(a) should run one sanitize, and no highlight, mermaid run or PlantUML dialog, when one paragraph of sample-data-2 changes", async () => {
    stack = realStack();
    await stack.orchestrator.loadMarkdown(loadSampleLf("sample-data-2.md"), "light");
    const para = (stack.orchestrator
      .getModel() as MarkdownBlockModel)
      .getBlocks()
      .find((b) => b.type === "paragraph" && b.raw.length > 40) as Readonly<MarkdownBlock>;
    const sanitize = vi.spyOn(stack.markdownRenderer.sanitizer, "sanitize");
    const highlight = vi.spyOn(hljs, "highlightElement");
    stack.mermaidLib.draw.mockClear();
    vi.mocked(window.confirm).mockClear();
    await stack.orchestrator.commitBlock(para.id, para.raw.replace(/\w+/, "Changed"));
    expect(sanitize).toHaveBeenCalledTimes(1);
    expect(highlight).not.toHaveBeenCalled();
    expect(stack.mermaidLib.draw).not.toHaveBeenCalled();
    expect(window.confirm).not.toHaveBeenCalled();
  }, HEAVY_TEST_TIMEOUT_MS);

  it("(c) should read neither children nor childNodes of the preview in the full render of a new document and in a delete of every block, where no ResizeObserver is (jsdom slows down each removal after such a read; AT-PERF-12)", async () => {
    stack = realStack();
    const reads: string[] = [];
    for (const name of ["children", "childNodes"]) {
      const getter = (Object.getOwnPropertyDescriptor(Element.prototype, name) ?? Object.getOwnPropertyDescriptor(Node.prototype, name))?.get as () => unknown;
      Object.defineProperty(stack.preview, name, { configurable: true, get: () => (reads.push(name), getter.call(stack.preview)) });
    }
    await stack.orchestrator.loadMarkdown("# A\n\nOne $x$.\n\n```mermaid\nflowchart LR\n  A --> B\n```\n\nThree.\n", "light");
    const blocks = (stack.orchestrator.getModel() as MarkdownBlockModel).getBlocks();
    await stack.orchestrator.deleteBlocks(blocks[0].id, (blocks.at(-1) as Readonly<MarkdownBlock>).id);
    expect(reads).toEqual([]);
    stack.preview.remove();
  });

  it("(a) should show the pending box and never ask or send when a PlantUML block is edited (INV-23)", async () => {
    stack = realStack();
    await stack.orchestrator.loadMarkdown("Intro\n\n```plantuml\n@startuml\nA -> B\n@enduml\n```\n", "light");
    vi.mocked(window.confirm).mockClear();
    const puml = (stack.orchestrator.getModel() as MarkdownBlockModel).getBlocks().find((b) => b.type === "code") as Readonly<MarkdownBlock>;
    await stack.orchestrator.commitBlock(puml.id, "```plantuml\n@startuml\nA -> C\n@enduml\n```");
    expect(window.confirm).not.toHaveBeenCalled();
    expect(stack.preview.querySelector(".plantuml-pending")).not.toBeNull();
    expect(stack.preview.innerHTML).not.toContain(CONFIG.plantuml.serverUrl);
  }, HEAVY_TEST_TIMEOUT_MS);

  it("PRT-U25 should leave one 'grsmd-commit' measure (commit start to replaceBlocks) and no marks after a commit, and add none after an unchanged commit", async () => {
    stack = realStack();
    await stack.orchestrator.loadMarkdown("Para one.\n\nPara two.\n", "light");
    performance.clearMarks();
    performance.clearMeasures();
    const order: string[] = [];
    const starts: number[] = [];
    const replacedAt: number[] = [];
    const replace = stack.markdownRenderer.replaceBlocks.bind(stack.markdownRenderer);
    vi.spyOn(stack.markdownRenderer, "replaceBlocks").mockImplementation((...args) => {
      const marks = performance.getEntriesByName("grsmd-commit-start", "mark");
      order.push(`replace(marks=${marks.length})`);
      starts.push(marks[0].startTime);
      const replaced = replace(...args);
      replacedAt.push(performance.now());
      return replaced;
    });
    const [a, b] = (stack.orchestrator.getModel() as MarkdownBlockModel).getBlocks();
    await stack.orchestrator.commitBlock(a.id, "Para one changed.");
    await stack.orchestrator.commitBlock(b.id, "Para two changed.");
    const measures = performance.getEntriesByName("grsmd-commit", "measure");
    expect(order).toEqual(["replace(marks=1)", "replace(marks=1)"]);
    expect(measures).toHaveLength(1);
    expect(measures[0].startTime).toBe(starts[1]);
    expect(measures[0].startTime + measures[0].duration).toBeGreaterThanOrEqual(replacedAt[1]);
    expect(performance.getEntriesByName("grsmd-commit-start", "mark")).toHaveLength(0);

    const last = measures[0];
    const current = (stack.orchestrator.getModel() as MarkdownBlockModel).getBlocks()[0];
    await stack.orchestrator.commitBlock(current.id, current.raw);
    expect(performance.getEntriesByName("grsmd-commit", "measure")).toEqual([last]);
    expect(performance.getEntriesByName("grsmd-commit-start", "mark")).toHaveLength(0);
  });

  describe("(b) 1 MB document, model only (no DOM)", () => {
    let doc: string;
    let lexer: (src: string) => TokensList;
    beforeAll(() => {
      doc = makeOneMegabyteDoc();
      lexer = makeLexer();
    }, HEAVY_TEST_TIMEOUT_MS);

    it("should build a document of just over 1 MiB", () => {
      expect(doc.length).toBeGreaterThanOrEqual(1024 * 1024);
      expect(doc.length).toBeLessThan(1024 * 1024 + 20000);
    });

    it("should leave a 1 x 1 middle range, so that n - 1 blocks match, after a one-word change", () => {
      const m1 = MarkdownBlockModel.fromBody(doc, lexer, 1);
      const blocks = m1.getBlocks();
      const target = blocks.slice(Math.floor(blocks.length / 2)).find((b) => b.type === "paragraph") as Readonly<MarkdownBlock>;
      expect(target).toBeTruthy();
      const m2 = m1.replaceBlock(target.id, target.raw.replace(/\w+/, "Changed"), lexer, CONFIG.edit.diffMaxCells).model;
      const matches = BlockDiff.diffBlocks(m1.getBlocks(), m2.getBlocks(), CONFIG.edit.diffMaxCells);
      expect(m2.getBlocks().length).toBe(blocks.length);
      expect(matches.length).toBe(blocks.length - 1);
    }, HEAVY_TEST_TIMEOUT_MS);
  });
});

describe("AT-PERF-08 a table session never makes the whole table's HTML inside a step (INV-51, INV-47)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("should make no table HTML when a cell opens and commits, and only a small table's for a row operation", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const rows = Array.from({ length: 50 }, (_, i) => `| r${i} | a${i} |`).join("\n");
    const s = await setupEdit(`| A | B |\n| --- | --- |\n${rows}\n\nAfter.\n`);
    const tableEl = () => s.block((b) => b.type === "table").el.querySelector(":scope > table") as HTMLTableElement;
    const blockHtml = vi.spyOn(s.markdownRenderer, "blockHtml");
    tap(tableEl().rows[3].cells[1]);
    const td = tableEl().rows[3].cells[1];
    (td.firstChild as Text).data = "changed";
    td.dispatchEvent(new Event("input", { bubbles: true }));
    td.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
    expect(blockHtml).not.toHaveBeenCalled(); // Why: The commit writes the cell only; the render makes the table's HTML later.
    s.bec.dispatch("tableOperationRequested", { op: { kind: "insertRow" } });
    expect(blockHtml).toHaveBeenCalledTimes(1);
    expect(blockHtml.mock.calls[0][0].split("\n")).toHaveLength(3); // Why: The small table has 3 lines: the header, the delimiter and one empty row.
    s.teardown();
  });
});

// Why: These times depend on the machine, so they count only in a run of their own (R6 Independence).
describe.runIf(PERF)("AT-PERF-02..07, 09 and 10 timing (GRSMD_PERF=1 only)", () => {
  const PERF_TIMEOUT_MS = 60000;

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("AT-PERF-02 should take at most commitBudgetMs (median of 5) from a commit to the DOM swap in 1 MB (diagrams excluded)", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const stack = realStack();
    await stack.orchestrator.loadMarkdown(makeOneMegabyteDoc(), "light");
    const paras = (stack.orchestrator
      .getModel() as MarkdownBlockModel)
      .getBlocks()
      .filter((b) => b.type === "paragraph" && b.raw.length > 40);
    const times = [];
    for (let i = 0; i < 5; i++) {
      const p = paras[Math.floor(((i + 1) * paras.length) / 6)];
      const t0 = performance.now();
      await stack.orchestrator.commitBlock(p.id, p.raw.replace(/\w+/, `Changed${i}`));
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    console.log(`AT-PERF-02 times (ms): ${times.map((t) => t.toFixed(1)).join(", ")}`);
    expect(times[2]).toBeLessThanOrEqual(CONFIG.edit.commitBudgetMs);
    stack.preview.remove();
  }, PERF_TIMEOUT_MS);

  it("AT-PERF-03 should stay under 100 ms for the diff of a 9,000 x 9,000 full replacement", () => {
    const a = Array.from({ length: 9000 }, (_, i) => ({ raw: `old ${i}` }));
    const b = Array.from({ length: 9000 }, (_, i) => ({ raw: `new ${i}` }));
    const t0 = performance.now();
    BlockDiff.diffBlocks(a, b, CONFIG.edit.diffMaxCells);
    const ms = performance.now() - t0;
    console.log(`AT-PERF-03 diff (ms): ${ms.toFixed(1)}`);
    expect(ms).toBeLessThan(100);
  }, PERF_TIMEOUT_MS);

  it("AT-PERF-05 should take at most commitBudgetMs (median of 5) from a commit to the DOM swap in 1 MB with 55 duplicate definitions spread over it", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const stack = realStack();
    const body = makeDocWithDuplicateDefs(58, 55);
    expect(body.length).toBeGreaterThan(1024 * 1024);
    await stack.orchestrator.loadMarkdown(body, "light");
    expect((stack.orchestrator.getModel() as MarkdownBlockModel).isWholeDocument).toBe(false);
    const paras = (stack.orchestrator
      .getModel() as MarkdownBlockModel)
      .getBlocks()
      .filter((b) => b.type === "paragraph" && b.raw.length > 40);
    const times = [];
    for (let i = 0; i < 5; i++) {
      const p = paras[Math.floor(((i + 1) * paras.length) / 6)];
      const t0 = performance.now();
      await stack.orchestrator.commitBlock(p.id, p.raw.replace(/\w+/, `Changed${i}`));
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    console.log(`AT-PERF-05 times (ms): ${times.map((t) => t.toFixed(1)).join(", ")}`);
    expect(times[2]).toBeLessThanOrEqual(CONFIG.edit.commitBudgetMs);
    stack.preview.remove();
  }, PERF_TIMEOUT_MS);

  it("AT-PERF-06 (PRT-U25) should take at most commitBudgetMs (median of 5) from a commit to the DOM swap after the full render of a 1 MB text document", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const stack = realStack();
    const body = makeOneMegabyteTextDoc();
    const t0 = performance.now();
    await stack.orchestrator.loadMarkdown(body, "light");
    const full = performance.now() - t0;
    const paras = (stack.orchestrator
      .getModel() as MarkdownBlockModel)
      .getBlocks()
      .filter((b) => b.type === "paragraph" && b.raw.length > 40);
    const times = [];
    for (let i = 0; i < 5; i++) {
      const p = paras[Math.floor(((i + 1) * paras.length) / 6)];
      const t1 = performance.now();
      await stack.orchestrator.commitBlock(p.id, p.raw.replace(/\w+/, `Changed${i}`));
      times.push(performance.now() - t1);
    }
    times.sort((a, b) => a - b);
    console.log(`AT-PERF-06 full render (ms): ${full.toFixed(1)}; commits (ms): ${times.map((t) => t.toFixed(1)).join(", ")}`);
    expect(times[2]).toBeLessThanOrEqual(CONFIG.edit.commitBudgetMs);
    stack.preview.remove();
  }, PERF_TIMEOUT_MS);

  it("AT-PERF-04 should log the time of an edit of a reference definition (record only, outside INV-51)", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const stack = realStack();
    // Why: The 1 MiB cut may end inside a code fence, which would swallow a definition at the end.
    const body = `[d]: https://example.com/x\n\n${makeOneMegabyteDoc()}`;
    await stack.orchestrator.loadMarkdown(body, "light");
    const def = (stack.orchestrator.getModel() as MarkdownBlockModel).getBlocks().find((b) => b.type === "def") as Readonly<MarkdownBlock>;
    const t0 = performance.now();
    await stack.orchestrator.commitBlock(def.id, "[d]: https://example.com/y");
    console.log(`AT-PERF-04 definition edit (ms): ${(performance.now() - t0).toFixed(1)}`);
    stack.preview.remove();
  }, PERF_TIMEOUT_MS);

  it("AT-PERF-07 (INV-51) should take at most commitBudgetMs each to open the first cell, to commit it to the next cell and to format, and log a table operation, in 1 MB with a 1,000 x 5 table", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const rows = Array.from({ length: 1000 }, (_, i) => `| r${i} | a${i} | b${i} | c${i} | d${i} |`).join("\n");
    const table = `| A | B | C | D | E |\n| --- | --- | --- | --- | --- |\n${rows}\n`;
    // Why: The 1 MiB cut may end inside a code fence, so the table comes first.
    const s = await setupEdit(`${table}\n${makeOneMegabyteDoc()}`);
    const tableEl = () => s.block((b) => b.type === "table").el.querySelector(":scope > table") as HTMLTableElement;
    const time = (fn: (() => void) | (() => Promise<void>) | (() => boolean)) => {
      const t0 = performance.now();
      fn();
      return performance.now() - t0;
    };
    const open = time(() => tap(tableEl().rows[500].cells[1]));
    const td = tableEl().rows[500].cells[1];
    (td.firstChild as Text).data = "changed";
    td.dispatchEvent(new Event("input", { bubbles: true }));
    const commit = time(() => td.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true })));
    const operation = time(() => s.bec.dispatch("tableOperationRequested", { op: { kind: "insertRow" } }));
    const cell = tableEl().rows[500].cells[2];
    const range = document.createRange();
    range.selectNodeContents(s.block((b) => b.type === "table").el.querySelector(".grsmd-cell-editing") as HTMLElement);
    (window.getSelection() as Selection).removeAllRanges();
    (window.getSelection() as Selection).addRange(range);
    s.bec.dispatch("escapePressed");
    tap(cell);
    const r2 = document.createRange();
    r2.selectNodeContents(cell);
    (window.getSelection() as Selection).removeAllRanges();
    (window.getSelection() as Selection).addRange(r2);
    const format = time(() => s.bec.formatSelection({ kind: "strong" }));
    console.log(`AT-PERF-07 (ms): open ${open.toFixed(1)}, commit ${commit.toFixed(1)}, operation ${operation.toFixed(1)}, format ${format.toFixed(1)}`);
    // Why: The table operation draws the whole table through DOMPurify, which jsdom runs many times slower than Chrome, so e2e/tableCell.e2e.js times it in Chromium (PRT-X23) and AT-PERF-01 fixes its count of HTML runs here.
    for (const ms of [open, commit, format]) expect(ms).toBeLessThanOrEqual(CONFIG.edit.commitBudgetMs);
    s.teardown();
  }, PERF_TIMEOUT_MS);

  it("AT-PERF-10 (INV-51, INV-52) should take at most commitBudgetMs (median of 5) from the press on Insert table in an open paragraph to the open Col1, in 1 MB", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const s = await setupEdit(makeOneMegabyteDoc());
    const times = [];
    for (let i = 0; i < 5; i++) {
      const paras = (s.orchestrator.getModel() as MarkdownBlockModel).getBlocks().filter((b) => b.type === "paragraph" && b.raw.includes("\n"));
      const p = paras[Math.floor(((i + 1) * paras.length) / 6)];
      tap((s.markdownRenderer.getBlockElement(p.id) as HTMLElement).firstElementChild as HTMLElement);
      const ta = s.preview.querySelector("textarea.md-block-editor") as HTMLTextAreaElement;
      ta.value = ta.value.replace(/\w+/, `Changed${i}`);
      ta.setSelectionRange(2, 2);
      const t0 = performance.now();
      s.bec.dispatch("blockInsertRequested", { kind: "insert", raw: CONFIG.edit.tableTemplate, opens: "cell" });
      await drawn(s);
      times.push(performance.now() - t0);
      expect(s.bec.cellState() !== null).toBe(true);
      s.bec.dispatch("escapePressed");
    }
    times.sort((a, b) => a - b);
    console.log(`AT-PERF-10 times (ms): ${times.map((t) => t.toFixed(1)).join(", ")}`);
    expect(times[2]).toBeLessThanOrEqual(CONFIG.edit.commitBudgetMs);
    s.teardown();
  }, PERF_TIMEOUT_MS);

  it("AT-PERF-09a (INV-51, INV-69) should take at most commitBudgetMs for one frame's button states (Format open: canFormat, Paste link, Remove link, inline math) in a 250 KB paragraph of 5,000 links in 1 MB", async () => {
    const lines = [];
    for (let i = 0; i < 5000; i++) lines.push(`l${i} see [a link ${i}](https://example.com/${i}) t`);
    const s = await setupEdit(`${lines.join("\n")}\n\n${makeOneMegabyteDoc()}`);
    tap(s.block((b) => b.raw.startsWith("l0 ")).el.firstElementChild as HTMLElement);
    const ta = s.editor();
    const frame = () => {
      const t0 = performance.now();
      s.bec.canFormatSelection();
      s.bec.canPasteLink();
      s.bec.canRemoveLink();
      expect(s.bec.canInsertInlineMath()).toBe(false); // Why: A huge block is not lexed, so the button is off (5.15.5).
      return performance.now() - t0;
    };
    const times = [];
    for (const at of [ta.value.length - 1, Math.floor(ta.value.length / 2), ta.value.indexOf("a link 9")]) {
      ta.setSelectionRange(at, at);
      times.push(frame()); // Why: At a new caret these checks have nothing kept from before.
    }
    console.log(`AT-PERF-09a one frame of button states (ms): ${times.map((t) => t.toFixed(1)).join(", ")}`);
    for (const ms of times) expect(ms).toBeLessThanOrEqual(CONFIG.edit.commitBudgetMs);
    s.teardown();
  }, PERF_TIMEOUT_MS);

  it("AT-PERF-09b should take at most commitBudgetMs for the same frame, inline math lexed too, in the largest paragraph that is lexed (just under invisibleMarkMaxChars, 1,000 links)", async () => {
    const lines = [];
    let length = 0;
    for (let i = 0; length < CONFIG.edit.invisibleMarkMaxChars - 100; i++) {
      lines.push(`l${i} see [a link ${i}](https://example.com/${i}) t`);
      length += lines[lines.length - 1].length + 1;
    }
    const s = await setupEdit(`${lines.join("\n")}\n\n${makeOneMegabyteDoc()}`);
    tap(s.block((b) => b.raw.startsWith("l0 ")).el.firstElementChild as HTMLElement);
    const ta = s.editor();
    expect(ta.value.length).toBeLessThanOrEqual(CONFIG.edit.invisibleMarkMaxChars); // Why: A longer paragraph would be a huge block, which is not lexed.
    const frame = () => {
      const t0 = performance.now();
      s.bec.canFormatSelection();
      s.bec.canPasteLink();
      s.bec.canRemoveLink();
      const canMath = s.bec.canInsertInlineMath();
      return { ms: performance.now() - t0, canMath };
    };
    const middle = ta.value.indexOf(" t\n", Math.floor(ta.value.length / 2)) + 2;
    const results = [];
    for (const at of [ta.value.length, middle, ta.value.indexOf("a link 9") + 2]) {
      ta.setSelectionRange(at, at);
      results.push(frame()); // Why: At a new caret these checks have nothing kept from before.
    }
    console.log(`AT-PERF-09b one frame of button states (ms): ${results.map((r) => r.ms.toFixed(1)).join(", ")}`);
    expect(results.map((r) => r.canMath)).toEqual([true, true, false]); // Why: The last caret is in a link's text.
    for (const r of results) expect(r.ms).toBeLessThanOrEqual(CONFIG.edit.commitBudgetMs);
    s.teardown();
  }, PERF_TIMEOUT_MS);
});

describe.runIf(PERF)("AT-PERF-11 the undo record on 1 MB (INV-48, GRSMD_PERF=1 only)", () => {
  // Why: The heap is what the models of RendererOrchestrator's record keep after 30 commits, and a record must not keep a whole body: not through a block's raw, the leading blank lines or a link's text.
  const RECORD_BUDGET_MIB = 4;
  const MEMORY_TIMEOUT_MS = 120000;
  const variants = () => {
    const doc = makeOneMegabyteDoc();
    const defs = Array.from({ length: 20 }, (_, i) => `[reference-${i}]: https://example.com/a/long/path/${i} "A title for reference ${i}"`).join("\n");
    return [
      ["a plain document", doc],
      ["20 reference definitions at the top", `${defs}\n\n${doc}`],
      ["40 leading blank lines", `${"\n".repeat(40)}${doc}`],
    ];
  };
  let gc: () => void;
  beforeAll(async () => {
    const v8 = await import("node:v8");
    const vm = await import("node:vm");
    v8.setFlagsFromString("--expose-gc");
    gc = vm.runInNewContext("gc");
  });
  const heap = () => {
    gc();
    gc();
    return process.memoryUsage().heapUsed;
  };

  it.each(variants())("should keep less than RECORD_BUDGET_MIB in 30 records of %s", (name, doc) => {
    const lexer = makeLexer();
    let model = MarkdownBlockModel.fromBody(doc, lexer, 1);
    const paragraphs = model.getBlocks().filter((b) => b.type === "paragraph").map((b) => b.raw);
    const record = [];
    for (let i = 0; i < CONFIG.edit.undoMaxSteps; i++) {
      const raw = paragraphs[(i * 97) % paragraphs.length];
      const target = (model.getBlocks().find((b) => b.raw === raw) ?? model.getBlocks().find((b) => b.type === "paragraph")) as Readonly<MarkdownBlock>;
      model.toBody(); // Why: The app has joined the body of the current model by then.
      const change = model.replaceBlock(target.id, `${target.raw.trimEnd()} edit${i}`, lexer, CONFIG.edit.diffMaxCells);
      record.push(model);
      model = change.model;
    }
    const withRecord = heap();
    record.length = 0;
    const kept = (withRecord - heap()) / (1024 * 1024);
    console.log(`AT-PERF-11 ${name}: 30 records keep ${kept.toFixed(2)} MiB`);
    expect(kept).toBeLessThan(RECORD_BUDGET_MIB);
  }, MEMORY_TIMEOUT_MS);
});

describe.runIf(PERF)("AT-PERF-12 / 13 a block range on 1 MB (INV-74, INV-51, INV-48; GRSMD_PERF=1 only)", () => {
  const PERF_TIMEOUT_MS = 120000;
  const RECORD_BUDGET_MIB = 4;

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("AT-PERF-12 should take at most commitBudgetMs (median of 5) from the call to the DOM swap for a delete of 100 blocks, and of every block, in 1 MB", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const stack = realStack();
    const doc = makeOneMegabyteDoc();
    const middle = [];
    const all = [];
    for (let i = 0; i < 5; i++) {
      await stack.orchestrator.loadMarkdown(doc, "light");
      let blocks = (stack.orchestrator.getModel() as MarkdownBlockModel).getBlocks();
      const at = Math.floor(((i + 1) * blocks.length) / 7);
      let t0 = performance.now();
      await stack.orchestrator.deleteBlocks(blocks[at].id, blocks[at + 99].id);
      middle.push(performance.now() - t0);
      blocks = (stack.orchestrator.getModel() as MarkdownBlockModel).getBlocks();
      t0 = performance.now();
      await stack.orchestrator.deleteBlocks(blocks[0].id, blocks[blocks.length - 1].id);
      all.push(performance.now() - t0);
      expect((stack.orchestrator.getModel() as MarkdownBlockModel).getBlocks()).toEqual([]);
    }
    middle.sort((a, b) => a - b);
    all.sort((a, b) => a - b);
    console.log(`AT-PERF-12 100 blocks (ms): ${middle.map((t) => t.toFixed(1)).join(", ")}; every block (ms): ${all.map((t) => t.toFixed(1)).join(", ")}`);
    expect(middle[2]).toBeLessThanOrEqual(CONFIG.edit.commitBudgetMs);
    expect(all[2]).toBeLessThanOrEqual(CONFIG.edit.commitBudgetMs);
    stack.preview.remove();
  }, PERF_TIMEOUT_MS);

  it("AT-PERF-13 should keep less than RECORD_BUDGET_MIB in the undo record of 30 range deletes, and of one delete of every block, in 1 MB", async () => {
    const v8 = await import("node:v8");
    const vm = await import("node:vm");
    v8.setFlagsFromString("--expose-gc");
    const gc = vm.runInNewContext("gc");
    const heap = () => {
      gc();
      gc();
      return process.memoryUsage().heapUsed;
    };
    const lexer = makeLexer();
    // Why: RendererOrchestrator records 30 steps, and each of these deletes takes 20 blocks.
    let model: MarkdownBlockModel | null = MarkdownBlockModel.fromBody(makeOneMegabyteDoc(), lexer, 1);
    const record = [];
    for (let i = 0; i < CONFIG.edit.undoMaxSteps; i++) {
      const blocks = model.getBlocks();
      const at = Math.floor(((i + 1) * blocks.length) / 32);
      model.toBody();
      const change = model.removeRange(blocks[at].id, blocks[at + 19].id, lexer, CONFIG.edit.diffMaxCells);
      record.push(model);
      model = change.model;
    }
    let withRecord = heap();
    record.length = 0;
    const thirty = (withRecord - heap()) / (1024 * 1024);
    // Why: This record is the only holder of the whole document: its blocks, and the body text that their raws may be cut from.
    model = MarkdownBlockModel.fromBody(makeOneMegabyteDoc(), lexer, 1);
    const ends = [model.getBlocks()[0].id, (model.getBlocks().at(-1) as Readonly<MarkdownBlock>).id]; // Why: A kept block would hold the document too, so only the IDs are kept.
    model.toBody();
    const empty = model.removeRange(ends[0], ends[1], lexer, CONFIG.edit.diffMaxCells).model;
    const one = [model];
    model = null;
    withRecord = heap();
    one.length = 0;
    const whole = (withRecord - heap()) / (1024 * 1024);
    console.log(`AT-PERF-13 30 range deletes keep ${thirty.toFixed(2)} MiB; one delete of every block keeps ${whole.toFixed(2)} MiB (the 1 MB document itself)`);
    expect(empty.getBlocks()).toEqual([]);
    expect(thirty).toBeLessThan(RECORD_BUDGET_MIB);
    expect(whole).toBeLessThan(RECORD_BUDGET_MIB);
  }, PERF_TIMEOUT_MS);
});
