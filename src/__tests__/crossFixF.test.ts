// Spec: INV-47, INV-48, INV-52, INV-65, INV-73, INV-147.
// Summary: The tests shall cover delayed table and editor actions, table source edits, and full-path notices.

import { Marked } from "marked";
import type { Tokens } from "marked";
import { afterEach, expect, it, vi } from "vitest";
import MarkdownTextOps from "../js/classes/MarkdownTextOps.ts";
import MarkedParser from "../js/classes/MarkedParser.ts";
import TellFullPathLinks from "../js/classes/TellFullPathLinks.ts";
import { CONFIG } from "../js/config.ts";
import { findFullPathLinks } from "../js/fullPathLinks.ts";
import { keydown, tap } from "./helpers/editDom.ts";
import { drawn, setupEdit } from "./helpers/editStack.ts";
import type { EditStack } from "./helpers/editStack.ts";
import { deferred } from "./helpers/fakeFs.ts";

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return { ...actual, applyTheme: vi.fn(), waitForDOMStability: vi.fn().mockResolvedValue(true) };
});

const INSERT_TABLE = { kind: "insert", raw: CONFIG.edit.tableTemplate, opens: "cell" } as const;

let stack: EditStack | undefined;

afterEach(() => {
  stack?.teardown();
  stack = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Why: jsdom does not perform native text editing in response to synthetic keys. */
function typeIn(element: HTMLElement, text: string) {
  if (element instanceof HTMLTextAreaElement) element.value = text;
  else element.textContent = text;
  element.dispatchEvent(new Event("input", { bubbles: true }));
}

it("AT-XFF-01 should keep focus in Find when a pending table insertion finishes drawing", async () => {
  const s = stack = await setupEdit("Paragraph.");
  const findInput = document.createElement("input");
  s.host.palette.append(findInput);
  s.host.openFind.mockImplementation(() => findInput.focus());
  const slowRender = deferred();
  void s.drawing.queue.enqueue("pending render", () => slowRender.promise);
  try {
    s.bec.dispatch("blockInsertRequested", INSERT_TABLE);
    s.bec.take("findKeyPressed");
  } finally {
    slowRender.resolve();
  }
  await drawn(s);

  const { block } = s.block((candidate) => candidate.type === "table");
  expect(s.markdownRenderer.getTableElement(block.id)?.rows[0].cells[0].textContent).toBe("Col1");
  expect(document.activeElement).toBe(findInput);
  expect(s.bec.cellState()).toBeNull();
});

it("AT-XFF-02 should show the undone cell after another cell is edited before the redraw", async () => {
  const s = stack = await setupEdit("| A | B |\n| --- | --- |\n| old | other |");
  const { block } = s.block((candidate) => candidate.type === "table");
  const table = () => s.markdownRenderer.getTableElement(block.id) as HTMLTableElement;
  const slowRender = deferred();
  void s.drawing.queue.enqueue("pending render", () => slowRender.promise);
  try {
    const first = table().rows[1].cells[0];
    tap(first);
    typeIn(first, "new");
    keydown(first, "Tab");
    s.bec.take("undoRequested");
    tap(table().rows[1].cells[1]);
    typeIn(table().rows[1].cells[1], "changed");
    s.bec.dispatch("commitRequested");
  } finally {
    slowRender.resolve();
  }
  await drawn(s);

  expect(s.drawing.body.getBody()).toMatch(/\| old +\| changed +\|/);
  expect([...table().rows[1].cells].map((cell) => cell.textContent)).toEqual(["old", "changed"]);
});

it("AT-XFF-03 should keep a table valid when an empty last column is inserted in its source", () => {
  const source = "A | B\n---|---\n1 | 2";
  const edit = MarkdownTextOps.insertTableColumn(source, source.indexOf("B"));
  const table = new Marked().lexer(edit.text).find((token): token is Tokens.Table => token.type === "table");

  expect(table?.header.map((cell) => cell.text)).toEqual(["A", "B", ""]);
  expect(table?.align).toEqual([null, null, null]);
  expect(table?.rows[0].map((cell) => cell.text)).toEqual(["1", "2", ""]);
  expect(edit.text[edit.selStart]).toBe("|");
});

it("AT-XFF-04 should keep the last gap at the end when the preceding block is split", async () => {
  const s = stack = await setupEdit("Alpha");
  const { block, el } = s.block((candidate) => candidate.raw === "Alpha");
  tap(el.firstElementChild as HTMLElement);
  typeIn(s.editor(), "Alpha\n\nBeta");
  s.bec.dispatch("gapInsertRequested", { kind: "gap", afterBlockId: block.id, beforeBlockId: null });
  typeIn(s.editor(), "Gamma");
  keydown(s.editor(), "Escape");
  await drawn(s);

  expect(s.drawing.body.getBody()).toBe("Alpha\n\nBeta\n\nGamma");
});

it("AT-XFF-05 should ignore raw-text contents across Markdown blocks and warn for a genuine image", () => {
  const parser = new MarkedParser(new Marked());
  const notice = new TellFullPathLinks((text) => parser.lexFull(text));
  const example = [
    "<div><textarea>",
    '<img src="C:/Users/alice/private.png">',
    "[literal link](C:/Users/alice/example.md)",
    "</textarea></div>",
  ].join("\n\n");
  const path = "C:/Users/alice/photo.png";
  const image = `![photo](${path})`;

  expect(notice.makeNoticeOfSave(1, example)).toBeNull();
  expect(notice.makeNoticeOfSave(1, image)).toEqual({ documentId: 1, count: 1, path });
  expect(findFullPathLinks(parser.lexFull(`${example}\n\n${image}`))).toEqual({ count: 1, path });
});

it("AT-XFF-06 should keep the inserted editor closed after an intervening focus transfer ends", async () => {
  const s = stack = await setupEdit("Paragraph.");
  const input = document.createElement("input");
  s.host.palette.append(input);
  const slowRender = deferred();
  void s.drawing.queue.enqueue("pending render", () => slowRender.promise);
  try {
    s.bec.dispatch("blockInsertRequested", INSERT_TABLE);
    input.focus();
    input.blur();
  } finally {
    slowRender.resolve();
  }
  await drawn(s);

  expect(s.bec.cellState()).toBeNull();
});

/** Spec: INV-47, INV-48, INV-62. @purity non-pure */
it("AT-XFF-07 should open an existing cell after Undo restores the table dimensions", async () => {
  const s = stack = await setupEdit("| A | B |\n| --- | --- |\n| old | other |");
  const { block } = s.block(/** @purity pure */ (candidate) => candidate.type === "table");
  /** @purity semi-pure-mutable */
  const table = () => s.markdownRenderer.getTableElement(block.id)!;
  const slowRender = deferred();
  /** @purity non-pure */
  void s.drawing.queue.enqueue("pending render", () => slowRender.promise);
  try {
    tap(table().rows[1].cells[0]);
    s.bec.dispatch("tableOperationRequested", { op: { kind: "insertColumn" } });
    expect(table().rows[1].cells).toHaveLength(3);
    s.bec.take("undoRequested");
    expect(table().rows[1].cells).toHaveLength(3);
    tap(table().rows[1].cells[0]);
    expect(s.bec.cellState()).toMatchObject({ row: 1, col: 0, columns: 2 });
    expect(table().rows[1].cells[0].textContent).toBe("old");
  } finally {
    slowRender.resolve();
  }
  await drawn(s);
});

/** Spec: INV-52, INV-65. @purity non-pure */
it("AT-XFF-08 should keep the trailing backslash when inserting the last column", () => {
  const source = "A | B\\\n---|---\n1 | 2";
  const edit = MarkdownTextOps.insertTableColumn(source, source.indexOf("B"));
  const table = new Marked().lexer(edit.text).find(/** @purity pure */ (token): token is Tokens.Table => token.type === "table");
  expect(table?.header.map(/** @purity pure */ (cell) => cell.text)).toEqual(["A", "B\\", ""]);
  expect(table?.align).toEqual([null, null, null]);
  expect(edit.text[edit.selStart]).toBe("|");
});

/** Spec: INV-147. @purity non-pure */
it("AT-XFF-09 should count a visible link after a self-closing SVG title", () => {
  const parser = new MarkedParser(new Marked());
  const path = "/home/alice/notes.md";
  expect(findFullPathLinks(parser.lexFull(`<div><svg><title/></svg></div>\n\n[visible](${path})`))).toEqual({ count: 1, path });
});
