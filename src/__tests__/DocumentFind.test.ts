import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { Marked } from "marked";
import { mathExtension } from "./helpers/math.ts";
import EventTurn from "../js/classes/EventTurn.ts";
import type MarkdownRenderer from "../js/classes/MarkdownRenderer.ts";
import MarkedParser from "../js/classes/MarkedParser.ts";
import MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";
import ScrollMemento from "../js/classes/ScrollMemento.ts";
import DocumentFind, { TYPING_PAUSE_MS, REGEX_TYPING_PAUSE_MS } from "../js/classes/DocumentFind.ts";
import MatchHighlight from "../js/classes/MatchHighlight.ts";
import { CONFIG } from "../js/config.ts";
import { revealSideways } from "../js/domTextRanges.ts";
import { readExpandedIndexHtml } from "../../tools/helpFiles.mjs";
import { codeViewOf } from "./helpers/codeViewOf.ts";
import { fakeBackground, refusedBackground } from "./helpers/fakeWorker.ts";
import { markdownRendererOf } from "./helpers/markdownRendererOf.ts";
import type BackgroundTask from "../js/classes/BackgroundTask.ts";
import type { Mock } from "vitest";
import type { TokensList } from "marked";

// Spec: INV-80.
// Why: The renderer is the real one, and as jsdom has no CSS Custom Highlight API and no scrollIntoView, small stubs stand in for them (owner rulings S1 to S14, 2026-10-25).

const M = CONFIG.messages.find;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Why: The wait is longer than a frame, as nextFrame falls back to a 16 ms timer in jsdom. */
const frame = () => wait(40);

let preview: HTMLDivElement;
let renderer: MarkdownRenderer;
let lexer: (src: string) => TokensList;
let model: MarkdownBlockModel;
let search: DocumentFind;
let els: { button: HTMLElement; column: HTMLElement; panel: HTMLElement; input: HTMLElement; matchCase: HTMLElement; regex: HTMLElement; count: HTMLElement; prev: HTMLElement; next: HTMLElement; close: HTMLElement; replaceRow: HTMLElement; replaceInput: HTMLElement; replaceOne: HTMLElement; replaceAll: HTMLElement };
let host: { turn: EventTurn; beforeReplace: Mock<(then: () => void, failed?: () => void) => boolean>; toast: Mock };
let replaced: { body: string; offset: number; newOffset: number }[];
let memento: ScrollMemento;

class FakeHighlight {
  declare ranges: Range[];

  constructor(...ranges: Range[]) {
    this.ranges = ranges;
  }
}

function render(body: string) {
  model = MarkdownBlockModel.fromBody(body, lexer, 1);
  renderer.renderBlocks(model);
}

const SWITCH_PICTURE = "![][p]\n\n[p]: data:image/png;base64,AAAA\n\nAfter AAAA";

function renderSwitchPicture() {
  render(SWITCH_PICTURE);
  search.documents.pictureRanges = () => model.pictureRanges;
  search.documents.readShownCode = () => SWITCH_PICTURE;
}

function setup(regexTask: BackgroundTask = fakeBackground().task) {
  const make = (tag: string, id: string, attrs = {}) => Object.assign(document.createElement(tag), { id }, attrs);
  els = {
    button: make("button", "findBtn"),
    column: make("div", "sidePanels"),
    panel: make("div", "findPanel"),
    input: make("input", "findInput"),
    matchCase: make("button", "findCase"),
    regex: make("button", "findRegex"),
    count: make("span", "findCount"),
    prev: make("button", "findPrev"),
    next: make("button", "findNext"),
    close: make("button", "findClose"),
    replaceRow: make("div", "replaceRow"),
    replaceInput: make("input", "replaceInput"),
    replaceOne: make("button", "replaceOneBtn"),
    replaceAll: make("button", "replaceAllBtn"),
  };
  els.panel.hidden = true;
  els.matchCase.setAttribute("aria-pressed", "false");
  els.regex.setAttribute("aria-pressed", "false");
  els.replaceRow.append(els.replaceInput, els.replaceOne, els.replaceAll);
  els.panel.append(els.input, els.matchCase, els.regex, els.count, els.prev, els.next, els.close, els.replaceRow);
  els.column.append(els.panel);
  document.body.prepend(els.button);
  document.body.append(els.column);
  replaced = [];
  host = { turn: new EventTurn(), beforeReplace: vi.fn((then: () => void) => (then(), true)), toast: vi.fn() };
  const documents = {
    getBody: () => model?.toBody() ?? "",
    readShownCode: () => codeViewOf(preview).readDrawnLinesText(),
    offsetsToHold: vi.fn((offset: number) => [offset]),
    replaceBody: vi.fn((body, offset, newOffset) => {
      replaced.push({ body, offset, newOffset });
      render(body); // Why: The drawing does the same, and UIController.onModelChanged refreshes.
      search.refresh();
      return Promise.resolve();
    }),
  };
  memento = new ScrollMemento(preview);
  const matchHighlight = new MatchHighlight(memento, {
    getModel: () => model,
    blockElement: (id) => renderer.getBlockElement(id),
    readCodeLineElements: () => codeViewOf(preview).readCodeLineElements(),
  });
  search = new DocumentFind(els as unknown as ConstructorParameters<typeof DocumentFind>[0], memento, matchHighlight, documents, host, M, regexTask);
  search.documents = documents;
}

function type(value: string) {
  (els.input as HTMLInputElement).value = value;
  els.input.dispatchEvent(new Event("input", { bubbles: true }));
}

function key(name: string, target = els.input) {
  const e = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true });
  target.dispatchEvent(e);
  return e;
}

const marked = () => preview.querySelector(".find-hit") as Element;
/** Summary: The function shall return the fake highlight registered under a name. */
const highlight = (name: string) => CSS.highlights.get(name) as unknown as FakeHighlight;
const current = () => [...(highlight("grsmd-find-current")?.ranges ?? [])].map((r) => r.toString());

beforeEach(() => {
  preview = Object.assign(document.createElement("div"), { id: "preview" });
  document.body.append(preview);
  const markedLib = new Marked();
  markedLib.use(mathExtension());
  lexer = (src) => markedLib.lexer(src);
  renderer = markdownRendererOf(preview, new MarkedParser(markedLib));
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.stubGlobal("Highlight", FakeHighlight);
  vi.stubGlobal("CSS", { highlights: new Map() });
  Element.prototype.scrollIntoView = vi.fn();
  Range.prototype.getBoundingClientRect = () => ({ top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 }) as DOMRect;
  Range.prototype.getClientRects = () => [{}] as unknown as DOMRectList;
  setup();
  search.setMode("markdown");
  search.setReplaceEnabled(true);
});

afterEach(() => {
  search.hide();
  preview.remove();
  els.button.remove();
  els.column.remove();
  delete (Element.prototype as Partial<Element>).scrollIntoView;
  delete (Range.prototype as Partial<Range>).getBoundingClientRect;
  delete (Range.prototype as Partial<Range>).getClientRects;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const DOC = "# Alpha\n\nThe cat sat.\n\n## Beta\n\nA cat and a cat.\n\n```js\nconst cat = 1;\n```\n";

describe("DocumentFind (INV-80)", () => {
  it("AT-PIC-11e (INV-151) should preserve the picture on replace all after switching from code to Markdown with Find open", async () => {
    renderSwitchPicture();
    search.setMode("code");
    search.open();
    type("AAAA");
    expect(els.count.textContent).toBe("2");

    search.setMode("markdown");
    expect(els.count.textContent).toBe("1");
    search.el.replaceInput.value = "BBBB";
    els.replaceAll.click();
    await frame();
    expect(replaced[0]?.body).toBe(SWITCH_PICTURE.replace("After AAAA", "After BBBB"));
  });

  it("AT-PIC-11f (INV-151) should count the picture payload after switching from Markdown to code with Find open", () => {
    renderSwitchPicture();
    search.open();
    type("AAAA");
    expect(els.count.textContent).toBe("1");

    search.setMode("code");
    expect(els.count.textContent).toBe("2");
  });

  async function replaceBesidePicture(body: string) {
    render(body);
    search.documents.pictureRanges = () => model.pictureRanges;
    search.open();
    type("AAAA");
    expect(els.count.textContent).toBe("1");
    search.el.replaceInput.value = "BBBB";
    els.replaceAll.click();
    await frame();
    expect(replaced[0]?.body).toBe(body.replace("Ordinary AAAA", "Ordinary BBBB"));
  }

  it("AT-PIC-11h (INV-151) should preserve a quoted picture definition after duplicate labels", async () => {
    await replaceBesidePicture("> [a]: /first\n> [a]: /second\n> [a]: /third\n> [p]: data:image/png;base64,AAAA\n>\n> Ordinary AAAA");
  });

  it("AT-PIC-11i (INV-151) should preserve a list picture definition after duplicate labels", async () => {
    await replaceBesidePicture("- [a]: /first\n  [a]: /second\n  [a]: /third\n  [p]: data:image/png;base64,AAAA\n\n  Ordinary AAAA");
  });

  it("AT-PIC-11d (INV-151) should replace ordinary plain text on both sides of a nested picture definition", async () => {
    const definition = "> [p]: <data:image/png;base64,AAAA>";
    render(`![][p]\n\n> Before base64\n>\n${definition}\n>\n> After base64`);
    search.documents.pictureRanges = () => model.pictureRanges;
    search.setReplaceEnabled(true);
    search.open();
    type("base64");
    expect(els.count.textContent).toBe("2");
    search.el.replaceInput.value = "broken";
    els.replaceAll.click();
    await frame();
    expect(replaced[0]?.body).toBe(`![][p]\n\n> Before broken\n>\n${definition}\n>\n> After broken`);
  });

  it("AT-SRCH-06 should search a plain query at each key and move the view when typing stops, search a regular expression only then, and say so for an invalid one (S13)", async () => {
    render(DOC);
    search.open();
    expect(document.activeElement).toBe(els.input);
    type("cat");
    expect(els.count.textContent).toBe("4"); // Why: The code block's source counts too (S3).
    expect(marked()).toBeNull();
    await wait(TYPING_PAUSE_MS + 50);
    expect(els.count.textContent).toBe(M.count(1, "4"));
    expect(marked().textContent).toContain("The cat sat.");

    els.regex.click(); // Why: A toggle searches again at once.
    expect(els.count.textContent).toBe(""); // Why: The worker has not answered yet (INV-128).
    await frame();
    expect(els.count.textContent).toBe(M.count(1, "4"));
    type("^## (\\w+)$");
    expect(els.count.textContent).toBe("");
    await wait(REGEX_TYPING_PAUSE_MS - 100);
    expect(els.count.textContent).toBe("");
    await wait(200);
    expect(els.count.textContent).toBe(M.count(1, "1"));
    expect(marked().textContent.trim()).toBe("Beta");

    type("(");
    await wait(REGEX_TYPING_PAUSE_MS + 50);
    expect(els.count.textContent).toBe(M.invalid);
    expect(marked()).toBeNull();
    type("zzz");
    await wait(REGEX_TYPING_PAUSE_MS + 50);
    expect(els.count.textContent).toBe(M.none);
  });

  it("AT-SRCH-07 should go next / previous round the ends with Down / Up and the buttons, go to the last on Up with none chosen, move once a frame for held keys and do nothing on Enter (S7)", async () => {
    render(DOC);
    search.open();
    type("cat");
    key("ArrowUp");
    await frame();
    expect(els.count.textContent).toBe(M.count(4, "4"));
    key("ArrowDown");
    await frame();
    expect(els.count.textContent).toBe(M.count(1, "4"));

    const go = vi.spyOn(search, "_go");
    key("ArrowDown");
    key("ArrowDown");
    key("ArrowDown");
    expect(go).not.toHaveBeenCalled();
    await frame();
    expect(go).toHaveBeenCalledTimes(1);
    expect(els.count.textContent).toBe(M.count(4, "4"));
    els.next.click();
    await frame();
    expect(els.count.textContent).toBe(M.count(1, "4"));
    els.prev.click();
    await frame();
    expect(els.count.textContent).toBe(M.count(4, "4"));

    const enter = key("Enter");
    const enterInReplace = key("Enter", els.replaceInput);
    await frame();
    expect(els.count.textContent).toBe(M.count(4, "4"));
    expect(enter.defaultPrevented).toBe(false);
    expect(enterInReplace.defaultPrevented).toBe(false);
    expect(host.beforeReplace).not.toHaveBeenCalled(); // Why: Enter does not replace (S12).
  });

  it("AT-SRCH-08 should mark the block of the match and make the n-th place of the text in it the current one, also in a big table, and go to its row for a match across cells", async () => {
    const rows = Array.from({ length: 30 }, (_, i) => `| r${i} | value ${i % 10} |`).join("\n");
    render(`# T\n\n| No | Value |\n| --- | --- |\n${rows}\n`);
    const scrollTargetTo = vi.spyOn(memento, "scrollTargetTo");
    search.open();
    type("value 7");
    await wait(TYPING_PAUSE_MS + 50);
    for (let i = 0; i < 2; i++) key("ArrowDown");
    await frame();
    expect(els.count.textContent).toBe(M.count(3, "3"));
    expect(marked().querySelector("table")).not.toBeNull();
    const hl = highlight("grsmd-find-current").ranges[0];
    expect(hl.toString()).toBe("value 7");
    expect(((hl.startContainer.parentElement as Element).closest("tr") as HTMLTableRowElement).cells[0].textContent).toBe("r27");
    expect(highlight("grsmd-find").ranges).toHaveLength(2); // Why: These are the other places of the block.
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
    // Why: The target is a quarter of what is shown down (jsdom: #preview at 0, the window 768 px high).
    expect(scrollTargetTo).toHaveBeenLastCalledWith(hl, 0.25 * window.innerHeight);

    // Why: The rendered text does not read "r12 | value" (two cells), so the search goes to its row instead.
    type("r12 | value");
    await wait(TYPING_PAUSE_MS + 50);
    expect(current()).toEqual([]);
    const row = (scrollTargetTo.mock.lastCall as [target: Element | Range, offsetPx: number])[0] as HTMLTableRowElement;
    expect(row.tagName).toBe("TR");
    expect(row.cells[0].textContent).toBe("r12");
  });

  // Why: U+0130 in lower case is two characters, so a place in the text in lower case is another one in the text.
  it("AT-SRCH-55 (INV-80 (4-v)) should mark the match itself and count it, in the Markdown view and in the code view, after characters that are longer in lower case", async () => {
    const dotted = "\u0130";
    const paragraphs = [`${dotted.repeat(3)} abc`, `${dotted} x ABC def abc`, "\u03a3\u03c2 abc"];
    render(paragraphs.join("\n\n"));
    search.open();
    /** Summary: The function shall press Down through all matches and return what is marked at each. */
    const visited = async (total: number) => {
      const seen: unknown[] = [];
      for (let i = 0; i < total; i++) {
        seen.push([els.count.textContent, current(), highlight("grsmd-find-current").ranges[0].startOffset]);
        key("ArrowDown");
        await frame();
      }
      return seen;
    };
    const expected = [[M.count(1, "4"), ["abc"], 4], [M.count(2, "4"), ["ABC"], 4], [M.count(3, "4"), ["abc"], 12], [M.count(4, "4"), ["abc"], 3]];
    type("abc");
    await wait(TYPING_PAUSE_MS + 50);
    expect(await visited(4)).toEqual(expected);

    const body = Object.assign(document.createElement("div"), { id: "codeViewBody" });
    body.append(...paragraphs.map((text) => Object.assign(document.createElement("div"), { textContent: text })));
    preview.replaceChildren(body);
    search.setMode("code");
    type("abc");
    await wait(TYPING_PAUSE_MS + 50);
    expect(await visited(4)).toEqual(expected);
  });

  it("AT-SRCH-56 (INV-140 (2)) should search the lines of the code view, not an element of a document that has its id", () => {
    preview.innerHTML = '<div class="md-block"><div id="codeViewBody"><p>cat</p><p>cat</p><p>cat</p></div></div><div id="codeViewBody"><span class="code-line">a cat</span></div>';
    search.setMode("code");
    type("cat");
    expect(els.count.textContent).toBe("1");
  });

  it("AT-SRCH-09 should replace in edit mode only, with the open edits first (beforeReplace), move on past the new text with Replace, count All in a toast and take a plain template as literal (S4)", async () => {
    render(DOC);
    search.open();
    type("cat");
    await wait(TYPING_PAUSE_MS + 50);
    (els.replaceInput as HTMLInputElement).value = "dogs $&";

    search.setReplaceEnabled(false);
    els.replaceOne.click();
    expect(host.beforeReplace).not.toHaveBeenCalled();
    expect((els.replaceInput as HTMLButtonElement).disabled && (els.replaceOne as HTMLButtonElement).disabled && (els.replaceAll as HTMLButtonElement).disabled).toBe(true);
    search.setReplaceEnabled(true);

    host.beforeReplace.mockReturnValueOnce(false); // Why: This is a canceled INV-56 confirm.
    els.replaceOne.click();
    expect(replaced).toEqual([]);

    els.replaceOne.click(); // Why: This replaces the 1st of 4, "The cat sat.".
    await frame();
    expect(replaced[0].body).toContain("The dogs $& sat.");
    expect(replaced[0].offset).toBe(DOC.indexOf("cat"));
    expect(els.count.textContent).toBe(M.count(1, "3")); // Why: The current match is the next one, not the new text.
    expect(marked().textContent).toContain("A cat and a cat.");

    const afterOne = replaced[0].body;
    els.replaceAll.click();
    expect(replaced[1].body).toBe(afterOne.replace(/cat/gi, () => "dogs $&"));
    expect(host.toast).toHaveBeenLastCalledWith(M.replaced(3));
    expect(M.replaced(3)).toBe("Replaced 3.");
    expect(els.count.textContent).toBe(M.none);

    // Why: With a replacement that matches again, Replace goes on past it, not into it.
    render("cat cat\n");
    type("cat");
    await wait(TYPING_PAUSE_MS + 50);
    (els.replaceInput as HTMLInputElement).value = "cats";
    els.replaceOne.click();
    await frame();
    expect(replaced[2].body).toBe("cats cat\n");
    expect(els.count.textContent).toBe(M.count(2, "2"));
  });

  it.each(["query", "template", "case", "regex", "close"])("AT-NF7-03 (11-x) should discard the old commit after a change of %s and accept the new press", async (change) => {
    render("cat sat\n");
    search.open();
    type("cat");
    search.el.replaceInput.value = "dog";
    const commits: (() => void)[] = [];
    host.beforeReplace.mockImplementation((then) => {
      commits.push(then);
      return true;
    });
    els.replaceAll.click();
    expect(search._replacement._currentFindReplaceState).toBe("awaitingCommit");
    els.replaceAll.click();
    expect(commits).toHaveLength(1);
    if (change === "query") type("sat");
    if (change === "template") {
      search.el.replaceInput.value = "fox";
      els.replaceInput.dispatchEvent(new Event("input", { bubbles: true }));
    }
    if (change === "case") els.matchCase.click();
    if (change === "regex") {
      els.regex.click();
      els.regex.click();
    }
    if (change === "close") {
      search.hide();
      search.open();
    }
    expect(search._replacement._currentFindReplaceState).toBe("idle");
    expect(search._replacement._press).toBeNull();
    els.replaceAll.click();
    expect(commits).toHaveLength(2);
    commits[0]();
    expect(replaced).toEqual([]);
    expect(search._replacement._currentFindReplaceState).toBe("awaitingCommit");
    commits[1]();
    expect(replaced.map(({ body }) => body)).toEqual([change === "query" ? "cat dog\n" : change === "template" ? "fox sat\n" : "dog sat\n"]);
    await Promise.resolve();
    expect(search._replacement._currentFindReplaceState).toBe("idle");
    expect(search._replacement._press).toBeNull();
  });

  it("AT-NF7-04 (11-x) should write twice and move once when a second plain Replace precedes the first redraw", async () => {
    render("cat cat cat\n");
    search.open();
    search.el.input.value = "cat";
    search._search();
    search.el.replaceInput.value = "dog";
    const draws: (() => void)[] = [];
    const bodies: string[] = [];
    search.documents.replaceBody = (body) => {
      bodies.push(body);
      render(body);
      search.refresh();
      return new Promise<void>((resolve) => draws.push(resolve));
    };
    const go = vi.spyOn(search, "_go");
    els.replaceOne.click();
    expect(search._replacement._currentFindReplaceState).toBe("awaitingRedraw");
    els.replaceOne.click();
    expect(bodies).toEqual(["dog cat cat\n", "dog dog cat\n"]);
    draws[0]();
    await Promise.resolve();
    expect(go).not.toHaveBeenCalled();
    expect(search._replacement._currentFindReplaceState).toBe("awaitingRedraw");
    draws[1]();
    await Promise.resolve();
    expect(go).toHaveBeenCalledTimes(1);
    expect(go.mock.calls[0][0].index).toBe(8);
    expect(search._replacement._press).toBeNull();
  });

  it("AT-NF7-06 (11-x) should reject a late commit in another document with identical text", () => {
    let documentId = 1;
    search.host.documentId = () => documentId;
    render("cat\n");
    search.open();
    type("cat");
    search.el.replaceInput.value = "dog";
    let committed!: () => void;
    host.beforeReplace.mockImplementationOnce((then) => {
      committed = then;
      return true;
    });
    els.replaceAll.click();
    documentId++;
    search.refresh();
    committed();
    expect(replaced).toEqual([]);
    expect(search._replacement._currentFindReplaceState).toBe("idle");
    expect(search._replacement._press).toBeNull();
    expect(els.count.textContent).toBe("1");
  });

  it("AT-NF7-08 (11-x) should release a failed commit and accept another press", () => {
    render("cat\n");
    search.open();
    type("cat");
    search.el.replaceInput.value = "dog";
    let refuse!: () => void;
    host.beforeReplace.mockImplementationOnce((_then, failed) => {
      refuse = failed!;
      return true;
    });
    els.replaceAll.click();
    refuse();
    expect(search._replacement._currentFindReplaceState).toBe("idle");
    expect(replaced).toEqual([]);
    els.replaceAll.click();
    expect(replaced.map(({ body }) => body)).toEqual(["dog\n"]);
  });

  it("AT-NF7-11 (11-x) should release a failed write and keep handling queued work", () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    search.host.documentId = () => 17;
    render("cat\n");
    search.open();
    type("cat");
    search.el.replaceInput.value = "dog";
    vi.spyOn(search.documents, "replaceBody").mockImplementationOnce(() => {
      throw new RangeError("private text");
    });
    const later = vi.fn();
    host.turn.run(() => {
      search._replacement.start(true);
      host.turn.add(later);
    });
    expect(later).toHaveBeenCalledOnce();
    expect(search._replacement._currentFindReplaceState).toBe("idle");
    expect(search._replacement._press).toBeNull();
    expect(logged.mock.calls).toEqual([["Find replacement of document 17 failed:", "RangeError"]]);
    els.replaceAll.click();
    expect(replaced.map(({ body }) => body)).toEqual(["dog\n"]);
  });

  it("AT-SRCH-10 should be off and closed in the initial state and have no replace row in the code view, which searches its lines, with Esc in the panel closing it and nothing stored (setMode) (S11)", async () => {
    const stored = localStorage.length;
    render(DOC);
    search.open();
    type("cat");
    await wait(TYPING_PAUSE_MS + 50);
    expect(marked()).not.toBeNull();
    const esc = key("Escape");
    expect(esc.defaultPrevented).toBe(true);
    expect(search.isShown()).toBe(false);
    expect(marked()).toBeNull();
    expect(CSS.highlights.size).toBe(0);
    expect(els.button.getAttribute("aria-expanded")).toBe("false");

    preview.innerHTML = '<div id="codeViewBody"><span class="code-line">let a = 1;</span><span class="code-line">let cat = 2;</span><span class="code-line">cat++;</span></div>';
    search.setMode("code");
    expect(els.replaceRow.hidden).toBe(true);
    search.open();
    type("cat");
    await wait(TYPING_PAUSE_MS + 50);
    expect(els.count.textContent).toBe(M.count(1, "2"));
    expect(marked().textContent).toBe("let cat = 2;");
    key("ArrowDown");
    await frame();
    expect(marked().textContent).toBe("cat++;");

    search.setMode("unrendered");
    expect(search.isShown()).toBe(false);
    expect((els.button as HTMLButtonElement).disabled).toBe(true);
    search.open();
    expect(search.isShown()).toBe(false);
    expect(localStorage.length).toBe(stored);
  });

  it("AT-SRCH-14 (INV-80 (3)) should not run a regular expression again by itself when the text changes, say in the count that Down searches again and search with Down, and search a plain query again (review M2)", async () => {
    render(DOC);
    search.open();
    els.regex.click();
    type("c.t");
    await wait(REGEX_TYPING_PAUSE_MS + 50);
    expect(els.count.textContent).toBe(M.count(1, "4"));
    const run = vi.spyOn(search, "_searchDocument");

    render(`${DOC}\nOne more cat.\n`); // Why: This stands for a commit.
    search.refresh();
    expect(run).not.toHaveBeenCalled();
    expect(els.count.textContent).toBe(M.stale);
    expect(M.stale).toBe("Down: search again");
    expect(marked()).toBeNull();
    search.refresh();
    expect(els.count.textContent).toBe(M.stale);
    key("ArrowDown");
    await frame();
    expect(run).toHaveBeenCalledTimes(1);
    expect(els.count.textContent).toBe(M.count(1, "5"));

    els.regex.click(); // Why: Only a plain query is searched again by itself (INV-80 (3)).
    type("cat");
    run.mockClear();
    render(`${DOC}\nTwo more cat cat.\n`);
    search.refresh();
    expect(run).toHaveBeenCalledTimes(1);
    expect(els.count.textContent).toBe(M.count(0, "6")); // Why: None is chosen yet, so the count is the total.
    run.mockClear();
    search.refresh(); // Why: With the same text there is nothing to search.
    expect(run).not.toHaveBeenCalled();
  });

  it("AT-SRCH-19 (INV-80 (5)) should search the new text itself and move on for a regular expression replace after a commit (review M2)", async () => {
    render(DOC);
    search.open();
    els.regex.click();
    type("c(a)t");
    await wait(REGEX_TYPING_PAUSE_MS + 50);
    (els.replaceInput as HTMLInputElement).value = "[$1]";
    host.beforeReplace.mockImplementationOnce((then) => {
      render(DOC.replace("The cat sat.", "The cat sat. A cat ran.")); // Why: This stands for the open block committed.
      search.refresh();
      then();
      return true;
    });
    els.replaceOne.click();
    await frame();
    expect(replaced[0].body).toContain("The [a] sat. A cat ran.");
    expect(els.count.textContent).toBe(M.count(1, "4")); // Why: The next one is "A cat ran.".
    expect(marked().textContent).toContain("A cat ran.");
  });

  it("AT-SRCH-15 (INV-80 (2)) should keep an invalid expression invalid after the text changes and after a replace press (review L5)", async () => {
    render(DOC);
    search.open();
    els.regex.click();
    type("(");
    await wait(REGEX_TYPING_PAUSE_MS + 50);
    expect(els.count.textContent).toBe(M.invalid);
    render(`${DOC}\nMore.\n`);
    search.refresh();
    expect(els.count.textContent).toBe(M.invalid);
    els.replaceAll.click();
    expect(replaced).toEqual([]);
    expect(els.count.textContent).toBe(M.invalid);
    key("ArrowDown");
    await frame();
    expect(els.count.textContent).toBe(M.invalid);
  });

  it("AT-SRCH-16 (INV-80 (4)(6)) should leave Down / Up and Esc to the IME while it composes, so that nothing moves and the panel stays (review L3)", async () => {
    render(DOC);
    search.open();
    type("cat");
    await wait(TYPING_PAUSE_MS + 50);
    const go = vi.spyOn(search, "_go");
    for (const name of ["ArrowDown", "ArrowUp", "Escape"]) {
      const e = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, isComposing: true });
      els.input.dispatchEvent(e);
      expect(e.defaultPrevented, name).toBe(false);
    }
    await frame();
    expect(go).not.toHaveBeenCalled();
    expect(search.isShown()).toBe(true);
  });

  it("AT-SRCH-17 (INV-80 (5)(6)) should not move or mark when the panel is closed or another query comes before the render ends after Replace (review L8)", async () => {
    render(DOC);
    search.open();
    type("cat");
    await wait(TYPING_PAUSE_MS + 50);
    (els.replaceInput as HTMLInputElement).value = "dog";
    let settle!: () => void;
    search.documents.replaceBody = vi.fn((body: string) => {
      render(body);
      return new Promise<void>((r) => (settle = r));
    });
    const go = vi.spyOn(search, "_go");
    els.replaceOne.click();
    search.hide();
    settle();
    await frame();
    expect(go).not.toHaveBeenCalled();
    expect(marked()).toBeNull();
    expect(CSS.highlights.size).toBe(0);

    search.open(); // Why: Searched again, the place of the current match is kept.
    els.replaceOne.click();
    type("sat"); // Why: Another query comes before the render ends.
    settle();
    await frame();
    expect(go).not.toHaveBeenCalled();
  });
  it("AT-SRCH-18 (INV-80 (4), 5.1) should give the buttons of src/index.html Up / Down in the titles (Enter does nothing) and their labels (review L2)", () => {
    const html = readExpandedIndexHtml(resolve(dirname(fileURLToPath(import.meta.url)), "../.."));
    const doc = new DOMParser().parseFromString(html, "text/html");
    const look = (id: string) => [(doc.getElementById(id) as HTMLElement).title, (doc.getElementById(id) as HTMLElement).getAttribute("aria-label")];
    expect(look("findPrev")).toEqual(["Previous (Up)", "Previous"]);
    expect(look("findNext")).toEqual(["Next (Down)", "Next"]);
    expect(look("findClose")).toEqual(["Close (Esc)", "Close"]);
    expect((doc.getElementById("replaceInput") as HTMLElement).getAttribute("aria-label")).toBe("Replace");
    expect(html).not.toMatch(/title="[^"]*Enter/);
  });
});

describe("DocumentFind in the code editor (SC-27, INV-80, INV-88)", () => {
  /** Summary: The function shall make an editor as CodeEditor shows itself to Search, whose setText changes its text (one undo step there). */
  function fakeEditor(text: string) {
    const target = document.createElement("textarea");
    const editor = {
      value: text,
      text: () => editor.value,
      select: vi.fn(),
      rangeOf: vi.fn((_start: number, _end: number): Range | null => null),
      placeOf: vi.fn((offset) => ({ element: target, offset: 100 + offset })),
      setText: vi.fn((next) => {
        editor.value = next;
      }),
    };
    return editor;
  }

  beforeEach(() => {
    preview.innerHTML = '<div id="codeViewBody"><span class="code-line">view text</span></div>';
    search.setMode("code");
    search.setReplaceEnabled(false);
  });

  it("AT-SRCH-20 should show the replace row after setCodeEditor, search the editor's text (not the view's), select a match in it and scroll to its line", async () => {
    const editor = fakeEditor("a cat\nthe cat\n");
    expect(els.replaceRow.hidden).toBe(true);
    search.setCodeEditor(editor);
    search.setReplaceEnabled(true);
    expect([els.replaceRow.hidden, (els.replaceOne as HTMLButtonElement).disabled]).toEqual([false, false]);
    const scrollTargetTo = vi.spyOn(memento, "scrollTargetTo").mockImplementation(() => {});
    vi.spyOn(memento, "shownTopEdge").mockReturnValue(0);
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(400);
    search.open();
    type("cat");
    await wait(TYPING_PAUSE_MS + 50);
    expect(els.count.textContent).toBe(M.count(1, "2"));
    expect(editor.select.mock.calls).toEqual([[2, 5]]);
    expect(scrollTargetTo).toHaveBeenLastCalledWith(editor.placeOf.mock.results[0].value.element, 100 - 102);
    expect(marked()).toBeNull();
    search.setCodeEditor(null);
    expect(els.replaceRow.hidden).toBe(true);
    expect(els.count.textContent).toBe(M.none);
  });

  it("AT-SRCH-21 should color the match on the editor's layer when the layer holds the text", async () => {
    const layer = document.createElement("code");
    layer.innerHTML = '<span class="k">a cat</span>';
    preview.append(layer);
    const editor = fakeEditor("a cat");
    editor.rangeOf.mockImplementation((start: number, end: number) => {
      const range = document.createRange();
      range.setStart((layer.firstChild as ChildNode).firstChild as ChildNode, start);
      range.setEnd((layer.firstChild as ChildNode).firstChild as ChildNode, end);
      return range;
    });
    search.setCodeEditor(editor);
    search.open();
    type("cat");
    await wait(TYPING_PAUSE_MS + 50);
    expect(current()).toEqual(["cat"]);
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it("AT-SRCH-22 should change the editor's text through setText (one undo step each), not the Markdown body, with Replace / Replace all, and move on after Replace", async () => {
    const editor = fakeEditor("cat cat cat");
    search.setCodeEditor(editor);
    search.setReplaceEnabled(true);
    search.open();
    type("cat");
    await wait(TYPING_PAUSE_MS + 50);
    (els.replaceInput as HTMLInputElement).value = "dog";
    els.replaceOne.click();
    await wait(0);
    expect(editor.setText.mock.calls).toEqual([["dog cat cat", 0, 0]]);
    expect(editor.select).toHaveBeenLastCalledWith(4, 7);
    expect(els.count.textContent).toBe(M.count(1, "2"));
    els.replaceAll.click();
    expect(editor.setText.mock.calls[1]).toEqual(["dog dog dog", 4, 4]);
    expect(host.toast).toHaveBeenCalledWith(M.replaced(2));
    expect(host.beforeReplace).not.toHaveBeenCalled();
    expect(search.documents.replaceBody).not.toHaveBeenCalled();
  });

  it("AT-NF7-05 (11-x, INV-88) should write in the same turn and give history the next selection after moving", async () => {
    const editor = fakeEditor("cat cat");
    const finish = vi.fn();
    search.host.selectionForOperation = vi.fn(() => finish);
    search.setCodeEditor(editor);
    search.setReplaceEnabled(true);
    search.open();
    search.el.input.value = "cat";
    search._search();
    search.el.replaceInput.value = "dogs";
    editor.select.mockClear();
    els.replaceOne.click();
    expect(editor.setText.mock.calls).toEqual([["dogs cat", 0, 0]]);
    expect(search.host.selectionForOperation).toHaveBeenCalledTimes(1);
    expect(finish).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(editor.select.mock.calls).toEqual([[5, 8]]);
    expect(finish.mock.calls).toEqual([[5, 8]]);
    expect(finish.mock.invocationCallOrder[0]).toBeGreaterThan(editor.select.mock.invocationCallOrder[0]);
    expect(search._replacement._currentFindReplaceState).toBe("idle");
  });

  it("AT-SRCH-23 should search the code view's lines in the view (no editor) and do nothing on Replace", async () => {
    search.setReplaceEnabled(true);
    search.open();
    type("view");
    await wait(TYPING_PAUSE_MS + 50);
    expect(marked().textContent).toBe("view text");
    els.replaceOne.click();
    expect(search.documents.replaceBody).not.toHaveBeenCalled();
  });
});

// Spec: INV-128, AT-SRCH-24, AT-SRCH-25, AT-SRCH-26, AT-SRCH-27, AT-SRCH-28, AT-SRCH-29, AT-SRCH-30, AT-SRCH-31, AT-SRCH-32, AT-SRCH-33, AT-SRCH-34, AT-SRCH-35, AT-SRCH-36, AT-SRCH-37.
describe("DocumentFind: regular expressions in the background (INV-128)", () => {
  let workers: ReturnType<typeof fakeBackground>["workers"];

  /** Summary: The function shall put the search together again over this background. */
  function over(background: { task: BackgroundTask; workers: typeof workers }) {
    search.hide();
    els.button.remove();
    els.column.remove();
    setup(background.task);
    workers = background.workers;
    search.setMode("markdown");
    search.setReplaceEnabled(true);
    search.open();
  }

  /** Summary: The function shall type a regular expression and let its worker start. */
  async function typeRegex(query: string) {
    if (els.regex.getAttribute("aria-pressed") !== "true") els.regex.click();
    type(query);
    await wait(REGEX_TYPING_PAUSE_MS + 30);
    workers.at(-1)?.send({ kind: "started" });
  }

  const answer = async () => {
    (workers.at(-1) as (typeof workers)[number]).answer();
    await frame();
  };

  it("AT-SRCH-24 should run no regular expression of the user on the page's own thread, and still search a plain query at once, starting no worker", async () => {
    render(DOC);
    over(fakeBackground("waits"));
    const exec = vi.spyOn(RegExp.prototype, "exec");
    type("cat");
    expect(els.count.textContent).toBe("4");
    expect(workers).toHaveLength(0);
    type(""); // Why: Pressing [.*] with a query would search it at once and start a worker of its own.
    exec.mockClear();
    await typeRegex("c.t");
    expect(workers).toHaveLength(1);
    expect(exec.mock.contexts.filter((re) => (re as RegExp).source === "c.t")).toEqual([]);
    expect(els.count.textContent).toBe("");
    await answer();
    expect(els.count.textContent).toBe(M.count(1, "4"));
    expect(workers[0].isEnded).toBe(true);
  });

  it("AT-SRCH-25 should end the worker after the time limit, say so in the count and never No results or a part of the matches, and ask to search again on a change of the text", async () => {
    render(DOC);
    over(fakeBackground("waits"));
    els.regex.click();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      type("(a+)+$");
      await vi.advanceTimersByTimeAsync(REGEX_TYPING_PAUSE_MS);
      workers[0].send({ kind: "started" });
      await vi.advanceTimersByTimeAsync(CONFIG.find.regexLimitMs - 1);
      expect([els.count.textContent, workers[0].isEnded]).toEqual(["", false]);
      await vi.advanceTimersByTimeAsync(2);
      expect([els.count.textContent, workers[0].isEnded]).toEqual([M.tooSlow, true]);
      key("ArrowDown");
      els.replaceAll.click();
      await vi.advanceTimersByTimeAsync(50);
      expect([els.count.textContent, workers.length, replaced]).toEqual([M.tooSlow, 1, []]);
      render(`${DOC}\nMore.\n`);
      search.refresh();
      expect(els.count.textContent).toBe(M.stale);
    } finally {
      vi.useRealTimers();
    }
  });

  it("AT-SRCH-26 should say so in the count with no worker in this browser, and still search a plain query", async () => {
    render(DOC);
    over({ task: refusedBackground(), workers: [] });
    await typeRegex("c.t");
    expect(els.count.textContent).toBe(M.unavailable);
    els.replaceAll.click();
    await frame();
    expect(replaced).toEqual([]);
    els.regex.click();
    type("cat");
    expect(els.count.textContent).toBe("4");
  });

  it("AT-SRCH-27 should end the search at work on another query, closing the box and a change of the text, and show nothing for its late answer", async () => {
    render(DOC);
    over(fakeBackground("waits"));
    await typeRegex("c.t");
    type("c.");
    expect([workers[0].isEnded, els.count.textContent]).toEqual([true, ""]);
    workers[0].answer();
    await wait(REGEX_TYPING_PAUSE_MS + 30);
    expect(els.count.textContent).toBe("");
    expect(workers).toHaveLength(2);
    workers[1].send({ kind: "started" });
    render(`${DOC}\nMore.\n`);
    search.refresh();
    expect([workers[1].isEnded, els.count.textContent]).toEqual([true, M.stale]);
    key("ArrowDown");
    await frame();
    workers[2].send({ kind: "started" });
    search.hide();
    expect(workers[2].isEnded).toBe(true);
    workers[2].answer();
    await frame();
    expect(marked()).toBeNull();
  });

  it("AT-SRCH-28 should move as far when the matches come as Down was pressed while it searches", async () => {
    render(DOC);
    over(fakeBackground("waits"));
    await typeRegex("c.t");
    key("ArrowDown");
    await frame();
    key("ArrowDown");
    await frame();
    expect(workers).toHaveLength(1);
    await answer();
    expect(els.count.textContent).toBe(M.count(3, "4"));
  });

  it("AT-SRCH-29 should count in the toast of All the number replaced, and over the time limit replace nothing, say so in a toast and keep the matches", async () => {
    render(DOC);
    over(fakeBackground("waits"));
    await typeRegex("c(a)t");
    await answer();
    (els.replaceInput as HTMLInputElement).value = "[$1]";
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      els.replaceAll.click();
      await vi.advanceTimersByTimeAsync(0);
      workers[1].send({ kind: "started" });
      await vi.advanceTimersByTimeAsync(CONFIG.find.regexLimitMs + 1);
    } finally {
      vi.useRealTimers();
    }
    expect(replaced).toEqual([]);
    expect(host.toast.mock.calls).toEqual([[M.replaceStopped]]);
    expect(els.count.textContent).toBe(M.count(1, "4"));
    els.replaceAll.click();
    await frame();
    workers[2].send({ kind: "started" });
    await answer();
    expect(replaced[0].body).toBe(DOC.replace(/c(a)t/gi, "[$1]"));
    expect(host.toast).toHaveBeenLastCalledWith(M.replaced(4));
  });

  it("AT-PIC-11g (INV-151) should discard a code search result delivered after switching to Markdown", async () => {
    over(fakeBackground("waits"));
    renderSwitchPicture();
    search.setMode("code");
    await typeRegex("A{4}");
    expect(workers).toHaveLength(1);

    search.setMode("markdown");
    await answer();
    expect(els.count.textContent).toBe(M.stale);
  });

  it("AT-PIC-11 (INV-151) should exclude a multiline picture definition from regular expressions and preserve it on replace all", async () => {
    const tail = "\n\n   [image-1]:\n  <data:image/png;base64,Y2F0Y2F0>\n";
    render("Y2F0\n\nY2F0" + tail);
    over(fakeBackground("waits"));
    search.documents.pictureRanges = () => model.pictureRanges;
    await typeRegex("Y2F[0]");
    await answer();
    expect(els.count.textContent).toBe(M.count(1, "2"));
    (els.replaceInput as HTMLInputElement).value = "dog";
    els.replaceAll.click();
    await frame();
    workers[1].send({ kind: "started" });
    await answer();
    expect(replaced[0]?.body).toBe("dog\n\ndog" + tail);
    expect(host.toast).toHaveBeenLastCalledWith(M.replaced(2));
  });

  it("AT-PIC-11a (INV-151) should refuse a pending replacement when only the protected tail changed", async () => {
    let revision = 1;
    const tail = "\n\n[image-1]: data:image/png;base64,Y2F0\n";
    render("cat" + tail);
    over(fakeBackground("waits"));
    search.documents.pictureRanges = () => model.pictureRanges;
    search.documents.getBodyRevision = () => revision;
    await typeRegex("c.t");
    await answer();
    (els.replaceInput as HTMLInputElement).value = "dog";
    els.replaceAll.click();
    await frame();
    workers[1].send({ kind: "started" });
    const edited = "cat" + tail.replace("Y2F0", "ZG9n");
    render(edited);
    revision++;
    await answer();
    expect(replaced).toEqual([]);
    expect(search.documents.getBody()).toBe(edited);
  });

  it("AT-PIC-11b (INV-151) should refuse replace all when the picture tail changes during its initial regex search", async () => {
    let revision = 1;
    const tail = "\n\n[image-1]: data:image/png;base64,Y2F0\n";
    render("cat" + tail);
    over(fakeBackground("waits"));
    search.documents.pictureRanges = () => model.pictureRanges;
    search.documents.getBodyRevision = () => revision;
    els.regex.click();
    type("c.t");
    (els.replaceInput as HTMLInputElement).value = "dog";
    els.replaceAll.click();
    await frame();
    expect(workers).toHaveLength(1);
    workers[0].send({ kind: "started" });

    const edited = "cat" + tail.replace("Y2F0", "ZG9n");
    render(edited);
    revision++;
    await answer();
    expect(workers).toHaveLength(2);
    workers[1].send({ kind: "started" });
    await answer();
    expect(replaced).toEqual([]);
    expect(search.documents.getBody()).toBe(edited);
  });

  it.each([
    ["a quote", '> [p]: <data:image/png;base64,AAAA> "Title"\n>\n> Ordinary base64'],
    ["a list", "- [p]:\n  <data:image/png;base64,AAAA>"],
    ["grouped HTML", "<div>\nopen\n\n[p]: <data:image/png;base64,AAAA>"],
    ["an escaped destination", '[p]: <data\\:image\\/png;base64,AAAA> "Title"'],
  ])("AT-PIC-11c (INV-151) should preserve %s during regex replacement", async (_name, definition) => {
    const body = `![][p]\n\n${definition}\n\nAfter base64`;
    render(body);
    over(fakeBackground("waits"));
    search.documents.pictureRanges = () => model.pictureRanges;
    await typeRegex("base(64)");
    await answer();
    const count = definition.includes("Ordinary") ? 2 : 1;
    expect(els.count.textContent).toBe(M.count(1, String(count)));
    search.el.replaceInput.value = "broken$1";
    els.replaceAll.click();
    await frame();
    workers[1].send({ kind: "started" });
    await answer();
    const expected = body.replace("Ordinary base64", "Ordinary broken64").replace("After base64", "After broken64");
    expect(replaced[0]?.body).toBe(expected);
    expect(host.toast).toHaveBeenLastCalledWith(M.replaced(count));
  });

  it("AT-SRCH-30 should write nothing over the text when it changed, or edit mode ended, while it replaces", async () => {
    render(DOC);
    over(fakeBackground("waits"));
    await typeRegex("c.t");
    await answer();
    els.replaceAll.click();
    await frame();
    workers[1].send({ kind: "started" });
    render(`${DOC}\nTyped since.\n`); // Why: The code editor tells a change only at the typing pause, so no refresh comes here.
    await answer();
    expect([replaced, host.toast.mock.calls, els.count.textContent]).toEqual([[], [], M.stale]);
    key("ArrowDown");
    await frame();
    workers[2].send({ kind: "started" });
    await answer();
    els.replaceOne.click();
    await frame();
    workers[3].send({ kind: "started" });
    search.setReplaceEnabled(false);
    await answer();
    expect([replaced, host.toast.mock.calls, els.count.textContent]).toEqual([[], [], M.stale]);
  });

  it("AT-SRCH-31 should not cancel the first Replace on a second press while the first one works", async () => {
    render(DOC);
    over(fakeBackground("waits"));
    await typeRegex("c.t");
    await answer();
    (els.replaceInput as HTMLInputElement).value = "dog";
    els.replaceOne.click();
    await frame();
    els.replaceOne.click();
    await frame();
    expect(workers).toHaveLength(2);
    workers[1].send({ kind: "started" });
    await answer();
    workers[2].send({ kind: "started" });
    await answer();
    expect(replaced).toHaveLength(1);
    expect(replaced[0].body).toContain("The dog sat.");
    expect(els.count.textContent).toBe(M.count(1, "3"));
  });

  /** Summary: The function shall return the code editor as Search sees it, with a real text box in the page. */
  function codeEditor(text: string) {
    const box = document.createElement("textarea");
    box.value = text;
    document.body.append(box);
    const layer = document.createElement("code");
    preview.append(layer);
    const draw = () => (layer.textContent = box.value);
    draw();
    const editor = {
      text: () => box.value,
      select: vi.fn((start: number, end: number) => box.setSelectionRange(start, end)),
      rangeOf: (start: number, end: number) => {
        const range = document.createRange();
        range.setStart(layer.firstChild as ChildNode, start);
        range.setEnd(layer.firstChild as ChildNode, end);
        return range;
      },
      placeOf: () => ({ element: box, offset: 0 }),
      setText: vi.fn((next: string) => void (box.value = next)),
    };
    search.setMode("code");
    search.setCodeEditor(editor);
    search.setReplaceEnabled(true);
    return { box, editor, draw };
  }

  it("AT-NF7-09 (11-x) should leave the view and history alone when the editor closes during the next match search", async () => {
    over(fakeBackground("waits"));
    const { box, editor } = codeEditor("cat cat");
    const finish = vi.fn();
    search.host.documentId = () => 17;
    search.host.selectionForOperation = () => finish;
    vi.spyOn(search.documents, "readShownCode").mockImplementation(() => editor.text());
    await typeRegex("c.t");
    await answer();
    search.el.replaceInput.value = "dog";
    els.replaceOne.click();
    workers.at(-1)?.send({ kind: "started" });
    await answer();
    expect(search._replacement._currentFindReplaceState).toBe("findingNextMatch");
    expect(editor.setText).toHaveBeenCalledWith("dog cat", 0, 0);
    const go = vi.spyOn(search, "_go");
    const nextSearch = workers.at(-1)!;
    nextSearch.send({ kind: "started" });
    search.setCodeEditor(null);
    nextSearch.answer();
    await frame();
    expect(go).not.toHaveBeenCalled();
    expect(finish).not.toHaveBeenCalled();
    expect(search._replacement._currentFindReplaceState).toBe("idle");
    box.remove();
  });

  it("AT-NF7-10 (11-x) should end the press silently when refreshed text cancels replacement", async () => {
    render(DOC);
    over(fakeBackground("waits"));
    await typeRegex("c.t");
    await answer();
    els.replaceAll.click();
    workers.at(-1)?.send({ kind: "started" });
    expect(search._replacement._currentFindReplaceState).toBe("computing");
    render(`${DOC}\nEdited.\n`);
    search.refresh();
    await frame();
    expect(search._replacement._currentFindReplaceState).toBe("idle");
    expect(host.toast).not.toHaveBeenCalled();
    expect(replaced).toEqual([]);
  });

  it("AT-NF7-12 (11-x) should match only the changed-place guard for a stale Markdown regex replacement", async () => {
    render("cat");
    over(fakeBackground("waits"));
    await typeRegex("c.t");
    await answer();
    els.replaceAll.click();
    expect(search._replacement._currentFindReplaceState).toBe("computing");
    render("edited cat");
    const write = { original: "cat", offset: 0, after: 3, replaced: { text: "dog", count: 1, moved: 0 } };
    const guards = ["isPlaceChanged", "isPlaceCurrent&&isCommitDue"];
    expect(guards.filter((guard) => search._replacement._isGuardTrue(guard, { event: "editsCommitted", press: search._replacement._readPress(), current: 0, write }))).toEqual(["isPlaceChanged"]);
  });

  it("AT-SRCH-32 (INV-128 (4)) should select nothing on the answer after typing in the code editor while it searches, so that the next key deletes nothing, and ask in the count to search again", async () => {
    over(fakeBackground("waits"));
    const { box, editor } = codeEditor("KEEPME cat");
    await typeRegex("KEEPME");
    box.focus();
    box.value += "x"; // Why: The editor tells Search only at the typing pause.
    box.setSelectionRange(box.value.length, box.value.length);
    await answer();
    expect(editor.select).not.toHaveBeenCalled();
    expect([box.selectionStart, box.selectionEnd]).toEqual([11, 11]);
    expect(els.count.textContent).toBe(M.stale);
    box.remove();
  });

  it("AT-SRCH-33 (INV-80 (4), INV-128 (4)) should show the count and keep the selection and the view when gone to another text box before the search ends with no key typed yet, for a regular expression and for the pause of a plain query, and go on with Down back in the box", async () => {
    over(fakeBackground("waits"));
    const { box, editor } = codeEditor("a cat, a cat");
    const scroll = vi.spyOn(memento, "scrollTargetTo");
    await typeRegex("c.t");
    box.focus();
    await answer();
    expect([editor.select.mock.calls.length, scroll.mock.calls.length, els.count.textContent]).toEqual([0, 0, "2"]);
    els.regex.click();
    els.input.focus();
    type("cat");
    box.focus();
    await wait(TYPING_PAUSE_MS + 50);
    expect([editor.select.mock.calls.length, scroll.mock.calls.length, els.count.textContent]).toEqual([0, 0, "2"]);
    els.input.focus();
    key("ArrowDown");
    await frame();
    expect(editor.select).toHaveBeenCalledWith(2, 5);
    box.remove();
  });

  it("AT-SRCH-34 (INV-128 (3)) should replace nothing and not close the open editor under the keys when someone types in a block editor as the replace is ready", async () => {
    render(DOC);
    over(fakeBackground("waits"));
    await typeRegex("c.t");
    await answer();
    els.replaceAll.click();
    await frame();
    workers[1].send({ kind: "started" });
    const block = document.body.appendChild(document.createElement("textarea"));
    block.focus();
    host.beforeReplace.mockClear();
    await answer();
    expect([replaced, host.beforeReplace.mock.calls.length, host.toast.mock.calls.length, els.count.textContent]).toEqual([[], 0, 0, M.stale]);
    block.remove();
  });

  it("AT-SRCH-57 (INV-80 (5)) should replace plain text at a press that left the focus in another text field", async () => {
    render("A cat and a cat.\n");
    search.open();
    type("cat");
    (els.replaceInput as HTMLInputElement).value = "dog";
    const block = document.body.appendChild(document.createElement("textarea"));
    try {
      key("ArrowDown");
      await frame();
      block.focus();
      els.replaceOne.click();
      await frame();
      expect(replaced.map(({ body }) => body)).toEqual(["A dog and a cat.\n"]);
      els.replaceAll.click();
      await frame();
      expect(replaced.map(({ body }) => body)).toEqual(["A dog and a cat.\n", "A dog and a dog.\n"]);
      expect(document.activeElement).toBe(block);
    } finally {
      block.remove();
    }
  });

  it("AT-SRCH-35 (INV-80 (4)) should mark the current match again on refresh when the same text is drawn again (late colors, a layer that came back), and neither scroll nor select", async () => {
    over(fakeBackground("waits"));
    const lines = '<div id="codeViewBody"><span class="code-line">a cat</span><span class="code-line">cat</span></div>';
    preview.innerHTML = lines;
    search.setMode("code");
    type("cat");
    key("ArrowDown");
    key("ArrowDown");
    await frame();
    const scroll = vi.spyOn(memento, "scrollTargetTo");
    preview.innerHTML = lines;
    search.refresh();
    expect([marked().textContent, marked().isConnected, current(), els.count.textContent]).toEqual(["cat", true, ["cat"], M.count(2, "2")]);
    const { box, editor, draw } = codeEditor("a cat\ncat");
    type("cat");
    key("ArrowDown");
    await frame();
    editor.select.mockClear();
    scroll.mockClear();
    CSS.highlights.clear();
    draw();
    search.refresh();
    expect(current()).toEqual(["cat"]);
    expect([editor.select.mock.calls.length, scroll.mock.calls.length]).toEqual([0, 0]);
    box.remove();
  });

  it("AT-SRCH-36 (INV-128 (1)(3)) should not keep a Down pressed while it replaces, so that after a stopped replace the next Down moves by one", async () => {
    render(DOC);
    over(fakeBackground("waits"));
    await typeRegex("c.t");
    await answer();
    els.replaceOne.click();
    await frame();
    key("ArrowDown");
    key("ArrowDown");
    await frame();
    workers[1].send({ kind: "started" });
    workers[1].send({ kind: "failed" });
    await frame();
    expect([els.count.textContent, host.toast.mock.calls]).toEqual([M.count(1, "4"), [[M.replaceStopped]]]);
    key("ArrowDown");
    await frame();
    expect(els.count.textContent).toBe(M.count(2, "4"));
  });

  it.each(["Next", "ArrowDown"])("AT-NF7-14 (11-x) should advance only once when replacement finishes before the frame for %s", async (input) => {
    render(DOC);
    over(fakeBackground("waits"));
    vi.useFakeTimers();
    const answerWorker = async () => {
      const worker = workers.at(-1)!;
      worker.send({ kind: "started" });
      worker.answer();
      await vi.advanceTimersByTimeAsync(0);
    };
    try {
      els.regex.click();
      type("c.t");
      await vi.advanceTimersByTimeAsync(REGEX_TYPING_PAUSE_MS);
      await answerWorker();
      expect(els.count.textContent).toBe(M.count(1, "4"));

      search.el.replaceInput.value = "dog";
      els.replaceOne.click();
      expect(search._replacement._currentFindReplaceState).toBe("computing");
      if (input === "Next") els.next.click();
      else key("ArrowDown");
      await answerWorker();
      expect(search._replacement._currentFindReplaceState).toBe("findingNextMatch");
      await answerWorker();
      expect(search._replacement._currentFindReplaceState).toBe("idle");
      expect(els.count.textContent).toBe(M.count(1, "3"));

      await vi.advanceTimersByTimeAsync(40);
      expect(els.count.textContent).toBe(M.count(1, "3"));
      els.next.click();
      await vi.advanceTimersByTimeAsync(40);
      expect(els.count.textContent).toBe(M.count(2, "3"));
    } finally {
      vi.useRealTimers();
    }
  });

  it("AT-SRCH-37 (INV-128 (3)) should give the replace the places of the matches, and none when the search stopped at its limit", async () => {
    render(DOC);
    over(fakeBackground("waits"));
    await typeRegex("c.t");
    await answer();
    els.replaceAll.click();
    await frame();
    workers[1].send({ kind: "started" });
    const places = [...DOC.matchAll(/cat/gi)].map((m) => m.index);
    expect(workers[1].tasks[0]).toMatchObject({ kind: "replace", starts: places });
    render("x ".repeat(10050));
    await typeRegex("x");
    await answer();
    els.replaceAll.click();
    await frame();
    workers.at(-1)?.send({ kind: "started" });
    expect(workers.at(-1)?.tasks[0]).toMatchObject({ kind: "replace", starts: null });
  });

  it("AT-SRCH-41 (INV-128 (3-m)) should replace nothing and ask in the count to search again when the code editor is another one, or gone, with the same text as the replace is ready", async () => {
    for (const next of ["another", "none"]) {
      over(fakeBackground("waits"));
      const { box, editor } = codeEditor("a cat");
      await typeRegex("c.t");
      await answer();
      els.replaceAll.click();
      await frame();
      workers[1].send({ kind: "started" });
      const other = { ...editor };
      if (next === "another") search.setCodeEditor(other);
      else {
        preview.innerHTML = '<div id="codeViewBody"><span class="code-line">a cat</span></div>';
        search.setCodeEditor(null);
        search.setReplaceEnabled(false);
      }
      expect(els.count.textContent, next).toBe(M.stale);
      await answer();
      expect([editor.setText.mock.calls.length, host.toast.mock.calls, els.count.textContent], next).toEqual([0, [], M.stale]);
      box.remove();
    }
  });

  it.each(["text", "query", "disabled"])("AT-NF7-07 (11-x) should skip the write when %s changes during the second commit", async (change) => {
    render(DOC);
    over(fakeBackground("waits"));
    await typeRegex("c.t");
    await answer();
    let committed!: () => void;
    host.beforeReplace.mockImplementationOnce((then) => (then(), true)).mockImplementationOnce((then) => {
      committed = then;
      return true;
    });
    els.replaceAll.click();
    workers[1].send({ kind: "started" });
    await answer();
    expect(search._replacement._currentFindReplaceState).toBe("awaitingWriteCommit");
    if (change === "text") render(`${DOC}\nEdited.\n`);
    if (change === "query") type("sat");
    if (change === "disabled") search.setReplaceEnabled(false);
    committed();
    expect(replaced).toEqual([]);
    expect(host.toast).not.toHaveBeenCalled();
    expect(search._replacement._currentFindReplaceState).toBe("idle");
    expect(search._replacement._press).toBeNull();
    if (change !== "query") expect(els.count.textContent).toBe(M.stale);
  });

  it("AT-SRCH-42 (INV-80 (5-v)) should replace nothing and keep the count when the user refuses the question of INV-56 after the search or the replace of a press", async () => {
    render(DOC);
    over(fakeBackground("waits"));
    await typeRegex("c.t");
    await answer();
    render(`${DOC}\nOne more cat.\n`);
    search.refresh();
    expect(els.count.textContent).toBe(M.stale);
    host.beforeReplace.mockImplementationOnce((then) => (then(), true)).mockReturnValueOnce(false);
    els.replaceAll.click();
    workers[1].send({ kind: "started" });
    await answer();
    expect(els.count.textContent).toBe("");
    workers[2].send({ kind: "started" });
    await answer();
    expect([replaced, host.beforeReplace.mock.calls.length, els.count.textContent]).toEqual([[], 2, "5"]);
  });

  it("AT-SRCH-45 (INV-80 (5-x)) should ask in the count to search again, and search with Down, when the user refuses the question of INV-56 while or before a regular expression is searched, and say nothing without a query", async () => {
    render(DOC);
    for (const isSearching of [true, false]) {
      over(fakeBackground("waits"));
      if (isSearching) await typeRegex("c.t");
      else {
        els.regex.click();
        type("c.t");
      }
      expect(workers).toHaveLength(isSearching ? 1 : 0);
      host.beforeReplace.mockReturnValueOnce(false);
      els.replaceAll.click();
      expect(els.count.textContent, `${isSearching}`).toBe(M.stale);
      await wait(REGEX_TYPING_PAUSE_MS + 30);
      expect(workers).toHaveLength(isSearching ? 1 : 0);
      key("ArrowDown");
      await frame();
      workers.at(-1)?.send({ kind: "started" });
      await answer();
      expect(els.count.textContent, `${isSearching}`).toBe(M.count(1, "4"));
    }
    type("");
    host.beforeReplace.mockReturnValueOnce(false);
    els.replaceAll.click();
    expect(els.count.textContent).toBe("");
  });

  it("AT-SRCH-46 (INV-46 (20)) should hold on All the block the document names, counting the places before its start, also with none after it, and hold the current match past the last match counted", async () => {
    const text = "cat\n\ncat\n\nEnd.\n";
    render(text);
    for (const isRegex of [false, true])
      for (const [held, newOffset] of [[0, 0], [5, 8], [10, 16]]) {
        over(fakeBackground());
        (search.documents.offsetsToHold as Mock).mockReturnValue([held]);
        if (isRegex) els.regex.click();
        type(isRegex ? "c.t" : "cat");
        await wait(REGEX_TYPING_PAUSE_MS);
        await frame();
        (els.replaceInput as HTMLInputElement).value = "badger";
        els.replaceAll.click();
        await frame();
        expect(replaced, `${isRegex} ${held}`).toEqual([{ body: text.replaceAll("cat", "badger"), offset: held, newOffset }]);
        render(text);
      }
    render("x ".repeat(10050));
    over(fakeBackground());
    (search.documents.offsetsToHold as Mock).mockReturnValue([20020]);
    type("x");
    await wait(TYPING_PAUSE_MS + 50);
    (els.replaceInput as HTMLInputElement).value = "yy";
    els.replaceAll.click();
    expect(replaced.map((r) => [r.offset, r.newOffset])).toEqual([[0, 0]]);
  });

  it("AT-SRCH-43 (INV-80 (5), INV-46, INV-88) should tell the document and the code editor where the third, current, match was and where its replacement is on All, for a plain query and a regular expression", async () => {
    const text = "cat cat cat cat\n";
    for (const isRegex of [false, true])
      for (const template of ["", "ox", "elephant"]) {
        render(text);
        over(fakeBackground());
        if (isRegex) els.regex.click();
        type(isRegex ? "c.t" : "cat");
        for (let i = 0; i < 3; i++) key("ArrowDown");
        await wait(isRegex ? REGEX_TYPING_PAUSE_MS : 40);
        await frame();
        expect(els.count.textContent).toBe(M.count(3, "4"));
        (els.replaceInput as HTMLInputElement).value = template;
        els.replaceAll.click();
        await frame();
        const newOffset = 8 + 2 * (template.length - 3);
        expect(replaced, `${isRegex} ${template}`).toEqual([{ body: text.replaceAll("cat", template), offset: 8, newOffset }]);

        const { box, editor } = codeEditor(text);
        type(isRegex ? "c.t" : "cat");
        for (let i = 0; i < 3; i++) key("ArrowDown");
        await wait(isRegex ? REGEX_TYPING_PAUSE_MS : 40);
        await frame();
        els.replaceAll.click();
        await frame();
        expect(editor.setText.mock.calls, `${isRegex} ${template}`).toEqual([[text.replaceAll("cat", template), newOffset, newOffset]]);
        box.remove();
      }
  });
});

// Spec: INV-132 (5).
describe("a match in a diagram that still waits (INV-132 (5))", () => {
  const WAITING = "Text.\n\n```mermaid\nflowchart TD\n  A[Harbor] --> B\n```\n";

  /** Summary: The function shall show the waiting box, and give what draws it and the places gone to. */
  function waiting() {
    render(WAITING);
    search.open();
    const block = preview.querySelector("pre")?.closest(".md-block") as Element;
    block.innerHTML = '<div class="mermaid mermaid-loading">Loading diagram...</div>';
    const went: string[] = [];
    vi.spyOn(memento, "scrollTargetTo").mockImplementation((target) => {
      went.push(target instanceof Range ? target.toString() : "block");
    });
    const draw = () => (block.innerHTML = '<div class="mermaid"><svg><text>Harbor</text></svg></div>');
    return { went, draw };
  }

  it("AT-SRCH-39 should draw a waiting diagram first, then go to the text in it and color it", async () => {
    const { went, draw } = waiting();
    search.documents.drawDiagramsIn = vi.fn().mockImplementationOnce(async () => Boolean(draw())).mockResolvedValue(false);
    type("Harbor");
    key("Enter");
    await vi.waitFor(() => expect(went.at(-1)).toBe("Harbor"));
    expect(went[0]).toBe("block");
    expect(current()).toEqual(["Harbor"]);
  });

  it("AT-SRCH-40 should not move the view again when the search was closed meanwhile", async () => {
    const { went, draw } = waiting();
    let drawn: (isDrawn: boolean) => void = () => {};
    search.documents.drawDiagramsIn = vi.fn(() => new Promise<boolean>((resolve) => (drawn = resolve)));
    type("Harbor");
    key("Enter");
    await vi.waitFor(() => expect(went).toEqual(["block"]));
    search.hide();
    draw();
    drawn(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(went).toEqual(["block"]);
  });

  it("AT-EVQ-23 (INV-132 (5)) should go to the match in a turn of the queue after its diagram was drawn", async () => {
    waiting();
    const places: string[] = [];
    vi.spyOn(memento, "scrollTargetTo").mockImplementation(() => host.turn.add(() => places.push("queued work")));
    search.documents.drawDiagramsIn = vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false);
    type("Harbor");
    key("Enter");
    await vi.waitFor(() => expect(places).toHaveLength(2));
  });
});

// Spec: INV-80 (4), AT-SRCH-38.
describe("revealSideways (INV-80 (4))", () => {
  it("AT-SRCH-38 should bring the match itself into sight, not the wide element that holds it: nothing moves when in sight, to the middle when out of sight, to its start when wider than the view, and a box that scrolls by itself moves before the window", () => {
    const line = document.createElement("span");
    line.textContent = "long line";
    const box = document.createElement("div");
    box.append(line);
    preview.append(box);
    const range = document.createRange();
    range.selectNodeContents(line.firstChild as ChildNode);
    Object.defineProperty(document.documentElement, "clientWidth", { value: 1000, configurable: true });
    const scrollBy = vi.spyOn(window, "scrollBy").mockImplementation(() => {});
    let at: [left: number, width: number] = [0, 0];
    Range.prototype.getBoundingClientRect = () => ({ left: at[0] - box.scrollLeft, right: at[0] + at[1] - box.scrollLeft }) as DOMRect;
    const moved = (left: number, width: number) => {
      at = [left, width];
      scrollBy.mockClear();
      revealSideways(range);
      return scrollBy.mock.calls.map(([x, y]) => [x, y]);
    };
    expect(moved(900, 100)).toEqual([]);
    expect(moved(3000, 100)).toEqual([[2550, 0]]);
    expect(moved(-500, 100)).toEqual([[-950, 0]]);
    expect(moved(2000, 5000)).toEqual([[2000, 0]]);

    box.style.overflowX = "auto";
    box.getBoundingClientRect = () => ({ left: 100 }) as DOMRect;
    Object.defineProperties(box, { clientWidth: { value: 600 }, scrollWidth: { value: 9000 }, clientLeft: { value: 0 } });
    expect(moved(3000, 100)).toEqual([]);
    expect(box.scrollLeft).toBe(2650);
    delete (document.documentElement as { clientWidth?: number }).clientWidth;
  });
});
