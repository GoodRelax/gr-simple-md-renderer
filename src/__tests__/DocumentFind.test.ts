import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { Marked } from "marked";
import markedKatex from "marked-katex-extension";
import hljs from "highlight.js/lib/common";
import DOMPurify from "dompurify";
import EventTurn from "../js/classes/EventTurn.ts";
import MarkdownRenderer from "../js/classes/MarkdownRenderer.ts";
import MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";
import ScrollMemento from "../js/classes/ScrollMemento.ts";
import DocumentFind, { TYPING_PAUSE_MS, REGEX_TYPING_PAUSE_MS, revealSideways } from "../js/classes/DocumentFind.ts";
import { CONFIG } from "../js/config.ts";
import { fakeBackground, refusedBackground } from "./helpers/fakeWorker.ts";
import type BackgroundTask from "../js/classes/BackgroundTask.ts";
import type { Mock } from "vitest";
import type { TokensList } from "marked";

// INV-80: Search (owner rulings S1 to S14, 2026-10-25) on the real renderer.
// jsdom has no CSS Custom Highlight API and no scrollIntoView: small stubs
// stand in for them.

const M = CONFIG.messages.find;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Longer than a frame (nextFrame falls back to a 16 ms timer in jsdom). */
const frame = () => wait(40);

let preview: HTMLDivElement;
let renderer: MarkdownRenderer;
let lexer: (src: string) => TokensList;
let model: MarkdownBlockModel;
let search: DocumentFind;
let els: { button: HTMLElement; column: HTMLElement; panel: HTMLElement; preview: HTMLDivElement; input: HTMLElement; matchCase: HTMLElement; regex: HTMLElement; count: HTMLElement; prev: HTMLElement; next: HTMLElement; close: HTMLElement; replaceRow: HTMLElement; replaceInput: HTMLElement; replaceOne: HTMLElement; replaceAll: HTMLElement };
let host: { turn: EventTurn; beforeReplace: Mock<() => boolean>; toast: Mock };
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

function setup(regexTask: BackgroundTask = fakeBackground().task) {
  const make = (tag: string, id: string, attrs = {}) => Object.assign(document.createElement(tag), { id }, attrs);
  els = {
    button: make("button", "findBtn"),
    column: make("div", "sidePanels"),
    panel: make("div", "findPanel"),
    preview,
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
  host = { turn: new EventTurn(), beforeReplace: vi.fn(() => true), toast: vi.fn() };
  const documents = {
    getModel: () => model,
    getBody: () => model?.toBody() ?? "",
    blockElement: (id: number) => renderer.getBlockElement(id),
    offsetsToHold: vi.fn((offset: number) => [offset]),
    replaceBody: vi.fn((body, offset, newOffset) => {
      replaced.push({ body, offset, newOffset });
      render(body); // as the orchestrator does; UIController.onModelChanged refreshes
      search.refresh();
      return Promise.resolve();
    }),
  };
  memento = new ScrollMemento(preview);
  search = new DocumentFind(els as unknown as ConstructorParameters<typeof DocumentFind>[0], memento, documents, host, M, regexTask);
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

describe("DocumentFind (INV-80)", () => {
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
    const hl = highlight("grsmd-find-current").ranges[0];
    expect(hl.toString()).toBe("value 7");
    expect(((hl.startContainer.parentElement as Element).closest("tr") as HTMLTableRowElement).cells[0].textContent).toBe("r27");
    expect(highlight("grsmd-find").ranges).toHaveLength(2); // the other places of the block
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
    expect(look("findPrev")).toEqual(["Previous (Up)", "Previous"]);
    expect(look("findNext")).toEqual(["Next (Down)", "Next"]);
    expect(look("findClose")).toEqual(["Close (Esc)", "Close"]);
    expect((doc.getElementById("replaceInput") as HTMLElement).getAttribute("aria-label")).toBe("Replace");
    expect(html).not.toMatch(/title="[^"]*Enter/);
  });
});

describe("DocumentFind in the code editor (SC-27, INV-80, INV-88)", () => {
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
    expect([replaced, host.toast.mock.calls, els.count.textContent]).toEqual([[], [], M.stale]);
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

  it("AT-SRCH-32 (INV-128 (4)) typed in the code editor while it searches: the answer selects nothing, so the next key deletes nothing, and the count asks to search again", async () => {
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

  it("AT-SRCH-33 (INV-80 (4), INV-128 (4)) gone to another text box before the search ends, no key typed yet: the count comes, the selection and the view stay, for a regular expression and for the pause of a plain query; back in the box Down goes on", async () => {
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

  it("AT-SRCH-34 (INV-128 (3)) someone types in a block editor when the replace is ready: nothing is replaced, and the open editor is not closed under the keys", async () => {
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

  it("AT-SRCH-35 (INV-80 (4)) the same text drawn again (late colors, a layer that came back): refresh marks the current match again, and neither scrolls nor selects", async () => {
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

  it("AT-SRCH-36 (INV-128 (1)(3)) Down pressed while it replaces is not kept: after a replace that was stopped the next Down moves by one", async () => {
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

  it("AT-SRCH-37 (INV-128 (3)) the replace gets the places of the matches, and none when the search stopped at its limit", async () => {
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

  it("AT-SRCH-41 (INV-128 (3-m)) the code editor is another one, or gone, when the replace is ready, with the same text: nothing is replaced, and the count asks to search again", async () => {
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
      expect(els.count.textContent, next).toBe("");
      await answer();
      expect([editor.setText.mock.calls.length, host.toast.mock.calls, els.count.textContent], next).toEqual([0, [], M.stale]);
      box.remove();
    }
  });

  it("AT-SRCH-42 (INV-80 (5-v)) the user refuses the question of INV-56 after the search or the replace of a press: nothing is replaced, and the count is there", async () => {
    render(DOC);
    over(fakeBackground("waits"));
    await typeRegex("c.t");
    await answer();
    render(`${DOC}\nOne more cat.\n`);
    search.refresh();
    expect(els.count.textContent).toBe(M.stale);
    host.beforeReplace.mockReturnValueOnce(true).mockReturnValueOnce(false);
    els.replaceAll.click();
    workers[1].send({ kind: "started" });
    await answer();
    expect(els.count.textContent).toBe("");
    workers[2].send({ kind: "started" });
    await answer();
    expect([replaced, host.beforeReplace.mock.calls.length, els.count.textContent]).toEqual([[], 2, "5"]);
  });

  it("AT-SRCH-45 (INV-80 (5-x)) the user refuses the question of INV-56 while a regular expression is searched, or before its search began: the count asks to search again, and Down does; without a query nothing is said", async () => {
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

  it("AT-SRCH-46 (INV-46 (20)) All holds the block the document names: the places before its start are counted, also with none after it, and past the last match counted the current match is held", async () => {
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

  it("AT-SRCH-43 (INV-80 (5), INV-46, INV-88) All with the third match as the current one: the document and the code editor are told where that match was and where its replacement is, for a plain query and a regular expression", async () => {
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

  it("AT-SRCH-39 it is drawn first, then the view goes to the text in it, which gets the color", async () => {
    const { went, draw } = waiting();
    search.documents.drawDiagramsIn = vi.fn().mockImplementationOnce(async () => Boolean(draw())).mockResolvedValue(false);
    type("Harbor");
    key("Enter");
    await vi.waitFor(() => expect(went.at(-1)).toBe("Harbor"));
    expect(went[0]).toBe("block");
    expect(current()).toEqual(["Harbor"]);
  });

  it("AT-SRCH-40 when the search was closed meanwhile, the view does not move again", async () => {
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
  it("AT-SRCH-38 the match itself comes into sight, not the wide element that holds it: in sight nothing moves; out of sight to the middle; wider than the view its start; a box that scrolls by itself moves before the window", () => {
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
