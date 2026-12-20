import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { Marked } from "marked";
import markedKatex from "marked-katex-extension";
import hljs from "highlight.js/lib/common";
import DOMPurify from "dompurify";
import MarkdownRenderer from "../js/classes/MarkdownRenderer.ts";
import MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";
import ScrollMemento from "../js/classes/ScrollMemento.ts";
import DocumentSearch, { TYPING_PAUSE_MS, REGEX_TYPING_PAUSE_MS } from "../js/classes/DocumentSearch.ts";
import { CONFIG } from "../js/config.ts";
import { fakeBackground, refusedBackground } from "./helpers/fakeWorker.ts";
import type BackgroundTask from "../js/classes/BackgroundTask.ts";
import type { Mock } from "vitest";
import type { TokensList } from "marked";

// INV-80: Search (owner rulings S1 to S14, 2026-10-25) on the real renderer.
// jsdom has no CSS Custom Highlight API and no scrollIntoView: small stubs
// stand in for them.

const M = CONFIG.messages.search;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Longer than a frame (nextFrame falls back to a 16 ms timer in jsdom). */
const frame = () => wait(40);

let preview: HTMLDivElement;
let renderer: MarkdownRenderer;
let lexer: (src: string) => TokensList;
let model: MarkdownBlockModel;
let search: DocumentSearch;
let els: { button: HTMLElement; column: HTMLElement; panel: HTMLElement; preview: HTMLDivElement; input: HTMLElement; matchCase: HTMLElement; regex: HTMLElement; count: HTMLElement; prev: HTMLElement; next: HTMLElement; close: HTMLElement; replaceRow: HTMLElement; replaceInput: HTMLElement; replaceOne: HTMLElement; replaceAll: HTMLElement };
let host: { beforeReplace: Mock<() => boolean>; toast: Mock };
let replaced: { body: string; offset: number }[];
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

function setup(regexTask: BackgroundTask = fakeBackground().task) {
  const make = (tag: string, id: string, attrs = {}) => Object.assign(document.createElement(tag), { id }, attrs);
  els = {
    button: make("button", "searchBtn"),
    column: make("div", "sidePanels"),
    panel: make("div", "searchPanel"),
    preview,
    input: make("input", "searchInput"),
    matchCase: make("button", "searchCase"),
    regex: make("button", "searchRegex"),
    count: make("span", "searchCount"),
    prev: make("button", "searchPrev"),
    next: make("button", "searchNext"),
    close: make("button", "searchClose"),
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
  host = { beforeReplace: vi.fn(() => true), toast: vi.fn() };
  const documents = {
    getModel: () => model,
    blockElement: (id: number) => renderer.getBlockElement(id),
    replaceBody: vi.fn((body, offset) => {
      replaced.push({ body, offset });
      render(body); // as the orchestrator does; UIController.onModelChanged refreshes
      search.refresh();
      return Promise.resolve();
    }),
  };
  memento = new ScrollMemento(preview);
  search = new DocumentSearch(els as unknown as ConstructorParameters<typeof DocumentSearch>[0], memento, documents, host, M, regexTask);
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

const marked = () => preview.querySelector(".search-hit") as Element;
/** Summary: The function shall return the fake highlight registered under a name. */
const highlight = (name: string) => CSS.highlights.get(name) as unknown as FakeHighlight;
const current = () => [...(highlight("grsmd-search-current")?.ranges ?? [])].map((r) => r.toString());

beforeEach(() => {
  preview = Object.assign(document.createElement("div"), { id: "preview" });
  document.body.append(preview);
  const markedLib = new Marked();
  markedLib.use(markedKatex({ throwOnError: false }));
  lexer = (src) => markedLib.lexer(src);
  renderer = new MarkdownRenderer(preview, markedLib, hljs, DOMPurify);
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

describe("DocumentSearch (INV-80)", () => {
  it("AT-SRCH-06 a plain query is searched at each key and the view moves when typing stops; a regular expression is searched only then (S13); an invalid one says so", async () => {
    render(DOC);
    search.open();
    expect(document.activeElement).toBe(els.input);
    type("cat");
    expect(els.count.textContent).toBe("4"); // the code block's source counts too (S3)
    expect(marked()).toBeNull();
    await wait(TYPING_PAUSE_MS + 50);
    expect(els.count.textContent).toBe(M.count(1, "4"));
    expect(marked().textContent).toContain("The cat sat.");

    els.regex.click(); // a toggle searches again at once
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

  it("AT-SRCH-07 Down / Up and the buttons go next / previous round the ends; Up with none chosen goes to the last; held keys move once a frame; Enter does nothing (S7)", async () => {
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
    expect(host.beforeReplace).not.toHaveBeenCalled(); // S12
  });

  it("AT-SRCH-08 the block of the match is marked and the n-th place of the text in it is the current one, also in a big table; a match across cells goes to its row", async () => {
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
    const hl = highlight("grsmd-search-current").ranges[0];
    expect(hl.toString()).toBe("value 7");
    expect(((hl.startContainer.parentElement as Element).closest("tr") as HTMLTableRowElement).cells[0].textContent).toBe("r27");
    expect(highlight("grsmd-search").ranges).toHaveLength(2); // the other places of the block
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
    // a quarter of what is shown down (jsdom: #preview at 0, the window 768 px high)
    expect(scrollTargetTo).toHaveBeenLastCalledWith(hl, 0.25 * window.innerHeight);

    // the rendered text does not read "r12 | value" (two cells): its row instead
    type("r12 | value");
    await wait(TYPING_PAUSE_MS + 50);
    expect(current()).toEqual([]);
    const row = (scrollTargetTo.mock.lastCall as [target: Element | Range, offsetPx: number])[0] as HTMLTableRowElement;
    expect(row.tagName).toBe("TR");
    expect(row.cells[0].textContent).toBe("r12");
  });

  it("AT-SRCH-09 replacing: edit mode only (S4), the open edits first (beforeReplace), Replace moves on past the new text, All counts in a toast; a plain template is literal", async () => {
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

    host.beforeReplace.mockReturnValueOnce(false); // INV-56 canceled
    els.replaceOne.click();
    expect(replaced).toEqual([]);

    els.replaceOne.click(); // the 1st of 4: "The cat sat."
    await frame();
    expect(replaced[0].body).toContain("The dogs $& sat.");
    expect(replaced[0].offset).toBe(DOC.indexOf("cat"));
    expect(els.count.textContent).toBe(M.count(1, "3")); // the next one, not the new text
    expect(marked().textContent).toContain("A cat and a cat.");

    const afterOne = replaced[0].body;
    els.replaceAll.click();
    expect(replaced[1].body).toBe(afterOne.replace(/cat/gi, () => "dogs $&"));
    expect(host.toast).toHaveBeenLastCalledWith(M.replaced(3));
    expect(M.replaced(3)).toBe("Replaced 3.");
    expect(els.count.textContent).toBe(M.none);

    // a replacement that matches again: Replace goes on past it, not into it
    render("cat cat\n");
    type("cat");
    await wait(TYPING_PAUSE_MS + 50);
    (els.replaceInput as HTMLInputElement).value = "cats";
    els.replaceOne.click();
    await frame();
    expect(replaced[2].body).toBe("cats cat\n");
    expect(els.count.textContent).toBe(M.count(2, "2"));
  });

  it("AT-SRCH-10 setMode: off and closed in the initial state, no replace row in the code view, which searches its lines; Esc in the panel closes it (S11); nothing is stored", async () => {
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

  it("AT-SRCH-14 (INV-80 (3), review M2) a regular expression is not run again by itself when the text changes: the count says Down searches again, and Down does; a plain query is searched again", async () => {
    render(DOC);
    search.open();
    els.regex.click();
    type("c.t");
    await wait(REGEX_TYPING_PAUSE_MS + 50);
    expect(els.count.textContent).toBe(M.count(1, "4"));
    const run = vi.spyOn(search, "_run");

    render(`${DOC}\nOne more cat.\n`); // a commit
    search.refresh();
    expect(run).not.toHaveBeenCalled();
    expect(els.count.textContent).toBe(M.stale);
    expect(M.stale).toBe("Down: search again");
    expect(marked()).toBeNull();
    search.refresh(); // the same text again: still waiting for Down
    expect(els.count.textContent).toBe(M.stale);
    key("ArrowDown");
    await frame();
    expect(run).toHaveBeenCalledTimes(1);
    expect(els.count.textContent).toBe(M.count(1, "5"));

    els.regex.click(); // plain
    type("cat");
    run.mockClear();
    render(`${DOC}\nTwo more cat cat.\n`);
    search.refresh();
    expect(run).toHaveBeenCalledTimes(1);
    expect(els.count.textContent).toBe(M.count(0, "6")); // none chosen yet: the total
    run.mockClear();
    search.refresh(); // the same text: nothing to search
    expect(run).not.toHaveBeenCalled();
  });

  it("AT-SRCH-19 (INV-80 (5), review M2) a regular expression replace after a commit searches the new text itself and moves on", async () => {
    render(DOC);
    search.open();
    els.regex.click();
    type("c(a)t");
    await wait(REGEX_TYPING_PAUSE_MS + 50);
    (els.replaceInput as HTMLInputElement).value = "[$1]";
    host.beforeReplace.mockImplementationOnce(() => {
      render(DOC.replace("The cat sat.", "The cat sat. A cat ran.")); // the open block committed
      search.refresh();
      return true;
    });
    els.replaceOne.click();
    await frame();
    expect(replaced[0].body).toContain("The [a] sat. A cat ran.");
    expect(els.count.textContent).toBe(M.count(1, "4")); // the next one: "A cat ran."
    expect(marked().textContent).toContain("A cat ran.");
  });

  it("AT-SRCH-15 (INV-80 (2), review L5) an invalid expression stays invalid after the text changes and after a replace press", async () => {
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

  it("AT-SRCH-16 (INV-80 (4)(6), review L3) while the IME composes, Down / Up and Esc are its own: nothing moves and the panel stays", async () => {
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

  it("AT-SRCH-17 (INV-80 (5)(6), review L8) after Replace, closing the panel or another query before the render ends: no move, no mark", async () => {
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

    search.open(); // searched again: the place of the current match is kept
    els.replaceOne.click();
    type("sat"); // another query before the render ends
    settle();
    await frame();
    expect(go).not.toHaveBeenCalled();
  });
  it("AT-SRCH-18 (INV-80 (4), 5.1, review L2) the buttons of src/index.html: Up / Down in the titles (Enter does nothing), and their labels", () => {
    const html = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../index.html"), "utf8");
    const doc = new DOMParser().parseFromString(html, "text/html");
    const look = (id: string) => [(doc.getElementById(id) as HTMLElement).title, (doc.getElementById(id) as HTMLElement).getAttribute("aria-label")];
    expect(look("searchPrev")).toEqual(["Previous (Up)", "Previous"]);
    expect(look("searchNext")).toEqual(["Next (Down)", "Next"]);
    expect(look("searchClose")).toEqual(["Close (Esc)", "Close"]);
    expect((doc.getElementById("replaceInput") as HTMLElement).getAttribute("aria-label")).toBe("Replace");
    expect(html).not.toMatch(/title="[^"]*Enter/);
  });
});

describe("DocumentSearch in the code editor (SC-27, INV-80, INV-88)", () => {
  /** An editor as CodeEditor shows itself to Search; setText changes its text (one undo step there). */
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

  it("AT-SRCH-20 setCodeEditor: the replace row is there; the editor's text is searched (not the view's); a match is selected in it and its line scrolled to", async () => {
    const editor = fakeEditor("a cat\nthe cat\n");
    expect(els.replaceRow.hidden).toBe(true);
    search.setCodeEditor(editor);
    search.setReplaceEnabled(true);
    expect([els.replaceRow.hidden, (els.replaceOne as HTMLButtonElement).disabled]).toEqual([false, false]);
    const scrollTargetTo = vi.spyOn(memento, "scrollTargetTo").mockImplementation(() => {});
    vi.spyOn(memento, "shownTop").mockReturnValue(0);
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

  it("AT-SRCH-21 the match is colored on the editor's layer when it holds the text", async () => {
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

  it("AT-SRCH-22 Replace / Replace all change the editor's text through setText (one undo step each), not the Markdown body; Replace moves on", async () => {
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

  it("AT-SRCH-23 in the view (no editor): the code view's lines; Replace does nothing", async () => {
    search.setReplaceEnabled(true);
    search.open();
    type("view");
    await wait(TYPING_PAUSE_MS + 50);
    expect(marked().textContent).toBe("view text");
    els.replaceOne.click();
    expect(search.documents.replaceBody).not.toHaveBeenCalled();
  });
});

// Spec: INV-128, AT-SRCH-24, AT-SRCH-25, AT-SRCH-26, AT-SRCH-27, AT-SRCH-28, AT-SRCH-29, AT-SRCH-30, AT-SRCH-31.
describe("DocumentSearch: regular expressions in the background (INV-128)", () => {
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

  it("AT-SRCH-24 the page's own thread runs no regular expression of the user; a plain query is still searched at once and starts no worker", async () => {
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

  it("AT-SRCH-25 after the time limit: the worker ends, the count says so and never No results or a part of the matches; a change of the text asks to search again", async () => {
    render(DOC);
    over(fakeBackground("waits"));
    els.regex.click();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      type("(a+)+$");
      await vi.advanceTimersByTimeAsync(REGEX_TYPING_PAUSE_MS);
      workers[0].send({ kind: "started" });
      await vi.advanceTimersByTimeAsync(CONFIG.search.regexLimitMs - 1);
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

  it("AT-SRCH-26 no worker in this browser: the count says so, and a plain query still works", async () => {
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

  it("AT-SRCH-27 another query, closing the box and a change of the text end the search at work, and its late answer shows nothing", async () => {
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

  it("AT-SRCH-28 Down pressed while it searches moves as far when the matches come", async () => {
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

  it("AT-SRCH-29 All: the toast's count is the number replaced; over the time limit nothing is replaced and a toast says so, with the matches still there", async () => {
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
      await vi.advanceTimersByTimeAsync(CONFIG.search.regexLimitMs + 1);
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

  it("AT-SRCH-30 the text changed, or edit mode ended, while it replaces: nothing is written over it", async () => {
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
    expect(replaced).toEqual([]);
  });

  it("AT-SRCH-31 a second press of Replace while the first one works does not cancel it", async () => {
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
});
