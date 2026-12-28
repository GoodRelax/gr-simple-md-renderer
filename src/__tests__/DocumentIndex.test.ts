import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Marked } from "marked";
import { mathExtension } from "./helpers/math.ts";
import type MarkdownRenderer from "../js/classes/MarkdownRenderer.ts";
import MarkedParser from "../js/classes/MarkedParser.ts";
import MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";
import ScrollMemento from "../js/classes/ScrollMemento.ts";
import DocumentIndex from "../js/classes/DocumentIndex.ts";
import { CONFIG } from "../js/config.ts";
import { markdownRendererOf } from "./helpers/markdownRendererOf.ts";
import { codeViewOf } from "./helpers/codeViewOf.ts";
import type { TokensList } from "marked";

// Spec: INV-77.

const EMPTY = CONFIG.messages.index.empty;
/** Why: The wait is longer than a frame, as nextFrame falls back to a 16 ms timer in jsdom. */
const frame = () => new Promise((r) => setTimeout(r, 40));

let preview: HTMLDivElement;
let renderer: MarkdownRenderer;
let lexer: (src: string) => TokensList;
let index: DocumentIndex;
let memento: ScrollMemento;
let els: { button: HTMLElement; column: HTMLElement; panel: HTMLElement; preview: HTMLDivElement };

function setup() {
  const make = (tag: string, id: string) => Object.assign(document.createElement(tag), { id });
  els = {
    button: make("button", "indexBtn"),
    column: make("div", "sidePanels"),
    panel: make("nav", "indexPanel"),
    preview,
  };
  els.panel.hidden = true;
  els.column.append(els.panel);
  document.body.prepend(els.button);
  document.body.append(els.column);
  memento = new ScrollMemento(preview);
  index = new DocumentIndex(els as unknown as ConstructorParameters<typeof DocumentIndex>[0], memento, { emptyText: EMPTY }, () => codeViewOf(preview).readCodeLineElements());
  index.setAvailable(true);
}

function render(body: string) {
  renderer.renderBlocks(MarkdownBlockModel.fromBody(body, lexer, 1));
}

/** Summary: The function shall make a block as the renderer makes it, with one heading of the given level. */
function blockWith(level: number, text: string) {
  const block = document.createElement("div");
  block.className = "md-block";
  block.innerHTML = `<h${level}>${text}</h${level}>`;
  return block;
}

const entries = () => [...els.panel.querySelectorAll(".index-entry")];
const texts = () => entries().map((e) => e.textContent);

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  preview = Object.assign(document.createElement("div"), { id: "preview" });
  document.body.append(preview);
  const marked = new Marked();
  marked.use(mathExtension());
  lexer = (src) => marked.lexer(src);
  renderer = markdownRendererOf(preview, new MarkedParser(marked));
  setup();
});

afterEach(() => {
  index.hide();
  preview.remove();
  els.button.remove();
  els.column.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("DocumentIndex (INV-77)", () => {
  it("AT-IDX-01 (INV-77 (1)) should list h1 to h6 of the top-level blocks in order, with the level as a class", () => {
    render(
      "# One\n\n## Two\n\n### Three\n\n#### Four\n\n##### Five\n\n###### Six\n\n" +
        "> ## In a quote\n\n- item\n\n  ## In a list\n\n```\n# not a heading\n```\n\n" +
        '<div class="md-block"><h2>User block</h2></div>\n\nText\n\n## Last\n',
    );
    index.show();
    expect(texts()).toEqual(["One", "Two", "Three", "Four", "Five", "Six", "Last"]);
    expect(entries().map((e) => e.className)).toEqual([
      "index-entry index-h1",
      "index-entry index-h2",
      "index-entry index-h3",
      "index-entry index-h4",
      "index-entry index-h5",
      "index-entry index-h6",
      "index-entry index-h2",
    ]);
    expect(entries().every((e) => e.tagName === "BUTTON" && (e as HTMLButtonElement).type === "button")).toBe(true);
  });

  it("AT-IDX-02 (INV-77 (1)) should read the heading's text into an entry with math as TeX, no markup and spaces joined, and leave out an empty heading", () => {
    render("## Heading with math $E = mc^2$ and **bold**\n\n##\n\n## Spaced   `code`  text\n");
    index.show();
    expect(texts()).toEqual(["Heading with math E = mc^2 and bold", "Spaced code text"]);
  });

  it("AT-IDX-03 (INV-77 (1)) should show the empty text for a document with no heading, and only while there is none", async () => {
    render("Just a paragraph.\n");
    index.show();
    expect(entries()).toHaveLength(0);
    expect((els.panel.querySelector(".index-empty") as Element).textContent).toBe(EMPTY);
    expect(EMPTY).toBe("This document has no headings.");
    preview.append(blockWith(2, "Now one"));
    await frame();
    expect(texts()).toEqual(["Now one"]);
    expect(els.panel.querySelector(".index-empty")).toBeNull();
    (preview.lastElementChild as Element).remove();
    await frame();
    expect((els.panel.querySelector(".index-empty") as Element).textContent).toBe(EMPTY);
  });

  it("AT-IDX-04 (INV-77 (4)(7), INV-144 (1)) should cycle through Full, Current and off, update aria-expanded and drop the Full list", () => {
    render("# A\n");
    index.cycle();
    expect(index.isShown()).toBe(true);
    expect(els.panel.hidden).toBe(false);
    expect(els.button.getAttribute("aria-expanded")).toBe("true");
    expect(els.button.dataset.stage).toBe("full");
    index.cycle();
    expect(els.button.dataset.stage).toBe("current");
    expect(els.button.getAttribute("aria-expanded")).toBe("true");
    expect(els.panel.hidden).toBe(false);
    expect(entries()).toHaveLength(0);
    index.cycle();
    expect(index.isShown()).toBe(false);
    expect(els.panel.hidden).toBe(true);
    expect(els.button.getAttribute("aria-expanded")).toBe("false");
    expect(els.button.dataset.stage).toBeUndefined();
    expect(entries()).toHaveLength(0);
    els.button.click();
    expect(els.button.dataset.stage).toBe("full");
  });

  it("AT-IDX-05 (INV-77 (5)) should turn the button off and hide the panel on setAvailable(false), and not show a disabled index", () => {
    render("# A\n");
    index.show();
    index.setAvailable(false);
    expect((els.button as HTMLButtonElement).disabled).toBe(true);
    expect(index.isShown()).toBe(false);
    index.show();
    expect(index.isShown()).toBe(false);
    index.setAvailable(true);
    expect((els.button as HTMLButtonElement).disabled).toBe(false);
    index.show();
    expect(index.isShown()).toBe(true);
  });

  it("AT-IDX-06 (INV-77 (2)) should give new entries only to the changed blocks while shown, once a frame, in order, keep the others and the panel's scroll, and build nothing when hidden", async () => {
    render("# A\n\n## B\n\n## C\n\n## D\n");
    // Why: A list built again from nothing scrolls back to the top, so the kept scroll must be put back.
    const replaceChildren = els.panel.replaceChildren.bind(els.panel);
    let scroll = 0;
    Object.defineProperty(els.panel, "scrollTop", { configurable: true, get: () => scroll, set: (v) => (scroll = v) });
    els.panel.replaceChildren = (...nodes) => {
      replaceChildren(...nodes);
      scroll = 0;
    };
    index.show();
    const before = entries();
    els.panel.scrollTop = 5;

    // Why: A commit replaces the block of "C" by "C2" and adds a new block after "D".
    const blocks = [...preview.children];
    const makeElement = vi.spyOn(document, "createElement");
    const madeEntries = () => makeElement.mock.calls.filter(([name]) => name === "button");
    blocks[2].replaceWith(blockWith(2, "C2"));
    preview.append(blockWith(3, "E"));
    blocks[0].before(blockWith(1, "Top"));
    await frame();
    expect(texts()).toEqual(["Top", "A", "B", "C2", "D", "E"]);
    expect(madeEntries()).toHaveLength(3); // Why: Making the entries of every block again would cost time that grows with the document.
    const after = entries();
    expect(after[1]).toBe(before[0]);
    expect(after[2]).toBe(before[1]);
    expect(after[4]).toBe(before[3]);
    expect(els.panel.scrollTop).toBe(5);

    // Why: A full render builds all again and keeps the scroll too.
    render("# X\n\n## Y\n");
    await frame();
    expect(texts()).toEqual(["X", "Y"]);
    expect(els.panel.scrollTop).toBe(5);

    index.hide();
    makeElement.mockClear();
    render("# Other\n");
    await frame();
    expect(madeEntries()).toEqual([]);
    makeElement.mockRestore();
  });

  it.each([0, 25.5])("AT-IDX-15 (INV-77 (2)) should keep a visible entry through insertion and removal with %d px of browser anchoring", async (anchored) => {
    render("# A\n\n## B\n\n## C\n\n## D\n\n## E\n\n## F\n");
    index.show();
    const panel = els.panel;
    const original = entries();
    const count = panel.childElementCount;
    const height = 25.5;
    let scroll = 2 * height;

    // Why: jsdom has no layout. The simulated browser can compensate for a change in row count before the application measures the result.
    const automatic = () => (panel.childElementCount - count) * anchored;
    Object.defineProperty(panel, "scrollTop", {
      configurable: true,
      get: () => scroll + automatic(),
      set: (value: number) => { scroll = value - automatic(); },
    });
    Object.defineProperty(panel, "clientHeight", { configurable: true, value: 80 });
    panel.getBoundingClientRect = () => ({ top: 100, bottom: 180 }) as DOMRect;
    const pager = panel.firstElementChild as HTMLElement;
    pager.getBoundingClientRect = () => ({ top: 100, bottom: 120 }) as DOMRect;
    for (const entry of original) {
      entry.getBoundingClientRect = () => {
        const top = 120 + entries().indexOf(entry) * height - panel.scrollTop;
        return { top, bottom: top + height } as DOMRect;
      };
    }

    const shown = original[2];
    const inserted = blockWith(2, "Before A");
    preview.prepend(inserted);
    await frame();
    expect(entries()[3]).toBe(shown);
    expect(panel.scrollTop).toBe(3 * height);
    expect(shown.getBoundingClientRect().top).toBe(120);

    inserted.remove();
    await frame();
    expect(entries()[2]).toBe(shown);
    expect(panel.scrollTop).toBe(2 * height);
    expect(shown.getBoundingClientRect().top).toBe(120);
  });

  it("AT-IDX-16 (INV-77 (2)) should anchor the next visible entry when the first visible entry is removed", async () => {
    render("# A\n\n## B\n\n## C\n\n## D\n\n## E\n\n## F\n");
    index.show();
    const panel = els.panel;
    panel.scrollTop = 40;
    Object.defineProperty(panel, "clientHeight", { configurable: true, value: 80 });
    panel.getBoundingClientRect = () => ({ top: 100, bottom: 180 }) as DOMRect;
    const pager = panel.firstElementChild as HTMLElement;
    pager.getBoundingClientRect = () => ({ top: 100, bottom: 120 }) as DOMRect;
    const original = entries();
    for (const entry of original) {
      entry.getBoundingClientRect = () => {
        const top = 120 + entries().indexOf(entry) * 20 - panel.scrollTop;
        return { top, bottom: top + 20 } as DOMRect;
      };
    }

    const next = original[3];
    const before = next.getBoundingClientRect().top;
    preview.children[2].remove();
    await frame();
    expect(entries()[2]).toBe(next);
    expect(panel.scrollTop).toBe(20);
    expect(next.getBoundingClientRect().top).toBe(before);
  });

  it("AT-IDX-07 (INV-77 (3)) should ask ScrollMemento to put a pressed entry's heading 8 px below the top of what is shown", () => {
    render("# A\n\n## B\n");
    index.show();
    const scrollTargetTo = vi.spyOn(memento, "scrollTargetTo").mockImplementation(() => {});
    (entries()[1] as HTMLElement).click();
    expect(scrollTargetTo).toHaveBeenCalledWith(preview.querySelector("h2"), 8);
  });

  it("AT-IDX-08 (INV-77 (3)) should build the list first and use the same entry when the pressed entry's heading has left the document (rendered again)", () => {
    render("# A\n\n## B\n");
    index.show();
    const pressed = entries()[1] as HTMLElement;
    render("# A\n\n## B\n\n## C\n"); // Why: The observer would build in the next frame.
    const scrollTargetTo = vi.spyOn(memento, "scrollTargetTo").mockImplementation(() => {});
    pressed.click();
    expect(scrollTargetTo).toHaveBeenCalledWith(preview.querySelectorAll("h2")[0], 8);
    expect(texts()).toEqual(["A", "B", "C"]);
  });

  it("AT-IDX-09 (INV-77 (6)) should put the column under the top of what is shown at its right edge, down to the window's bottom, and again on a resize", () => {
    render("# A\n");
    const top = vi.spyOn(memento, "shownTopEdge").mockReturnValue(50);
    vi.spyOn(memento, "shownRightEdge").mockReturnValue(985);
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(1000);
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(750);
    index.show();
    expect(els.column.style.top).toBe("54px");
    expect(els.column.style.right).toBe(`${1000 - 985 + 8}px`);
    expect(els.column.style.maxHeight).toBe(`${750 - 54 - 8}px`);
    top.mockReturnValue(70);
    window.dispatchEvent(new Event("resize"));
    expect(els.column.style.top).toBe("74px");
    index.hide();
    top.mockReturnValue(90);
    window.dispatchEvent(new Event("resize"));
    expect(els.column.style.top).toBe("74px"); // Why: A hidden column no longer listens.
  });
});

describe("DocumentIndex code outline (INV-91)", () => {
  const OUTLINE = [
    { line: 0, level: 1, label: "import (2)" },
    { line: 2, level: 1, label: "class A" },
    { line: 3, level: 2, label: "run" },
  ];

  function viewLines(count: number) {
    preview.innerHTML = `<div id="codeViewBody">${'<span class="code-line">x</span>'.repeat(count)}</div>`;
  }

  it("AT-IDX-11 should list a code outline as h1 / h2 entries, show the code empty text for none and the headings again for null", () => {
    index = new DocumentIndex(els as unknown as ConstructorParameters<typeof DocumentIndex>[0], memento, { emptyText: EMPTY, emptyCodeText: CONFIG.messages.index.emptyCode }, () => []);
    index.setAvailable(true);
    const outline = { entries: vi.fn(() => OUTLINE), place: () => null };
    index.setCodeOutline(outline);
    index.show();
    expect(entries().map((e) => [e.className, e.textContent])).toEqual([
      ["index-entry index-h1", "import (2)"],
      ["index-entry index-h1", "class A"],
      ["index-entry index-h2", "run"],
    ]);
    outline.entries.mockReturnValue([]);
    index.refresh();
    expect([entries().length, els.panel.querySelector(".index-empty")?.textContent]).toEqual([0, CONFIG.messages.index.emptyCode]);
    render("# Head\n");
    index.setCodeOutline(null);
    expect(texts()).toEqual(["Head"]);
  });

  it("AT-IDX-17 (INV-77, INV-91) should release the cached code text and buttons on a switch to Markdown", () => {
    const source = "class A:\n    pass\n";
    index.setCodeOutline({ entries: () => OUTLINE, place: () => null, sourceText: () => source });
    index.show();
    expect(index._paging.headings._codeText).toBe(source);
    expect(index._codeButtons).toHaveLength(OUTLINE.length);

    render("# Head\n");
    index.setCodeOutline(null);

    expect(texts()).toEqual(["Head"]);
    expect(index._paging.headings._codeText).toBeNull();
    expect(index._codeButtons).toEqual([]);
  });

  it("AT-IDX-12 should build a shown code list again on refresh (and only then), not on the preview's changes", async () => {
    viewLines(3);
    const outline = { entries: vi.fn(() => OUTLINE), place: () => null };
    index.setCodeOutline(outline);
    index.refresh();
    expect(outline.entries).not.toHaveBeenCalled();
    index.show();
    viewLines(5);
    await frame();
    expect(outline.entries).toHaveBeenCalledTimes(1);
    outline.entries.mockReturnValue(OUTLINE.slice(1));
    index.refresh();
    expect(texts()).toEqual(["class A", "run"]);
  });

  it("AT-IDX-13 should put a pressed entry's code line 8 px below the top in the view, and in the editor the outline's place (its offset kept), and pick it", () => {
    viewLines(4);
    const textarea = document.createElement("textarea");
    let editing = false;
    const outline = {
      entries: () => OUTLINE,
      place: (line: number) => (editing ? { element: textarea, offset: 8 + line * 20 } : null),
      picked: vi.fn(),
    };
    index.setCodeOutline(outline);
    index.show();
    const scrollTargetTo = vi.spyOn(memento, "scrollTargetTo").mockImplementation(() => {});
    (entries()[1] as HTMLElement).click();
    expect(scrollTargetTo).toHaveBeenLastCalledWith(preview.querySelectorAll(".code-line")[2], 8);
    editing = true;
    (entries()[2] as HTMLElement).click();
    expect(scrollTargetTo).toHaveBeenLastCalledWith(textarea, 8 - (8 + 3 * 20));
    expect(outline.picked.mock.calls).toEqual([[2], [3]]);
  });

  it("AT-IDX-14 (INV-91) should keep on a refresh the entries that did not change (the same nodes), make only the others and let the kept ones follow their new lines (N2)", () => {
    viewLines(12);
    let list = [
      { line: 0, level: 1, label: "import (2)" },
      { line: 2, level: 1, label: "class A" },
      { line: 3, level: 2, label: "run" },
      { line: 5, level: 2, label: "stop" },
      { line: 8, level: 1, label: "function f()" },
    ];
    const outline = { entries: () => list, place: () => null, picked: vi.fn() };
    index.setCodeOutline(outline);
    index.show();
    const before = entries();
    // Why: A line typed before "run" renamed it; the entries around it stay and all lines after it move by one.
    list = [list[0], list[1], { line: 3, level: 2, label: "runs" }, { line: 6, level: 2, label: "stop" }, { line: 9, level: 1, label: "function f()" }];
    index.refresh();
    const after = entries();
    expect(after.map((e) => e.textContent)).toEqual(["import (2)", "class A", "runs", "stop", "function f()"]);
    expect(after.map((e, i) => e === before[i])).toEqual([true, true, false, true, true]);
    vi.spyOn(memento, "scrollTargetTo").mockImplementation(() => {});
    (after[4] as HTMLElement).click();
    expect(outline.picked).toHaveBeenLastCalledWith(9);
    // Why: The first entry is removed, then one is added at the end.
    list = list.slice(1);
    index.refresh();
    expect(entries()).toEqual(after.slice(1));
    list = [...list, { line: 11, level: 1, label: "function g()" }];
    index.refresh();
    expect(entries().map((e) => e.textContent)).toEqual(["class A", "runs", "stop", "function f()", "function g()"]);
    expect(entries().slice(0, 4).every((e, i) => e === after[i + 1])).toBe(true);
    // Why: Hidden and shown again, all entries are made anew.
    index.hide();
    index.show();
    expect(entries()[0]).not.toBe(after[1]);
    expect(entries()).toHaveLength(5);
  });
});
