// @vitest-environment jsdom
// Spec: INV-144, INV-77, INV-91.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { currentHeadingAt, DOCUMENT_TOP, nextHeading, previousHeading } from "../js/headingPager.ts";
import DocumentIndex from "../js/classes/DocumentIndex.ts";
import ScrollMemento from "../js/classes/ScrollMemento.ts";
import { scrollTopUpTo } from "./helpers/scrollLimit.ts";

describe("INV-144 heading destinations", () => {
  it("AT-IPG-01 should find the last heading within one pixel of the line using logarithmically many positions", () => {
    const count = 255;
    const topAt = vi.fn((index: number) => index * 10);
    expect(currentHeadingAt(count, 999, topAt, false, false)).toBe(100);
    expect(topAt.mock.calls.length).toBeLessThanOrEqual(Math.ceil(Math.log2(count + 1)));
    expect(currentHeadingAt(count, 998, topAt, false, false)).toBe(99);
    expect(currentHeadingAt(count, -2, topAt, false, false)).toBe(DOCUMENT_TOP);
  });

  it("AT-IPG-02 should distinguish a title at the start, Top, and reading past the head of a section", () => {
    const topAt = () => 8;
    expect(currentHeadingAt(2, 8, topAt, true, true)).toBe(0);
    expect(currentHeadingAt(2, 8, topAt, true, false)).toBe(DOCUMENT_TOP);
    expect(currentHeadingAt(0, 8, topAt, true, false)).toBe(DOCUMENT_TOP);
    expect(nextHeading(DOCUMENT_TOP, 2)).toBe(0);
    expect(nextHeading(DOCUMENT_TOP, 0)).toBeNull();
    expect(nextHeading(1, 2)).toBeNull();
    expect(previousHeading(DOCUMENT_TOP, 8, 8, false)).toBeNull();
    expect(previousHeading(0, 8, 8, true)).toBeNull();
    expect(previousHeading(0, 8, 8, false)).toBe(DOCUMENT_TOP);
    expect(previousHeading(1, 7, 8, false)).toBe(0);
    expect(previousHeading(1, 6, 8, false)).toBe(1);
  });
});

describe("INV-144 Index pager bar", () => {
  let index: DocumentIndex;
  let panel: HTMLElement;
  let preview: HTMLElement;
  let memento: ScrollMemento;

  beforeEach(() => {
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    const button = document.createElement("button");
    panel = document.createElement("nav");
    panel.hidden = true;
    const column = document.createElement("div");
    column.append(panel);
    preview = document.createElement("div");
    document.body.append(button, column, preview);
    memento = new ScrollMemento(preview);
    index = new DocumentIndex({ button, panel, column, preview }, memento, { emptyText: "No headings" }, () => []);
    index.setAvailable(true);
  });

  afterEach(() => {
    index.setAvailable(false);
    document.body.replaceChildren();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function control(id: string): HTMLButtonElement {
    return panel.querySelector<HTMLButtonElement>(`#${id}`) as HTMLButtonElement;
  }

  it("AT-IPG-19 should show ordered and named edge controls that jump even while dimmed", async () => {
    Object.defineProperties(preview, {
      scrollHeight: { value: 900 },
      clientHeight: { value: 200 },
      scrollTop: scrollTopUpTo(700),
    });
    index.show();
    const top = control("indexTopBtn");
    const bottom = control("indexBottomBtn");
    const buttons = panel.querySelectorAll("#indexPager > button:not(#indexCurrentBtn)");
    expect([...buttons].map((button) => button.id)).toEqual(["indexTopBtn", "indexPrevBtn", "indexNextBtn", "indexBottomBtn"]);
    for (const [button, label] of [[top, "Top of document"], [bottom, "Bottom of document"]] as const) {
      expect(button.getAttribute("aria-label")).toBe(label);
      expect(button.title).toBe(label);
      expect(button.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
      expect(button.textContent).toBe("");
      expect(button.hasAttribute("aria-disabled")).toBe(false);
    }

    expect(top.classList.contains("index-edge-dimmed")).toBe(true);
    preview.scrollTop = 250;
    top.click();
    expect(preview.scrollTop).toBe(0);

    index.cycle();
    bottom.click();
    expect(preview.scrollTop).toBe(700);
    await vi.waitFor(() => expect(bottom.classList.contains("index-edge-dimmed")).toBe(true));
    expect(top.classList.contains("index-edge-dimmed")).toBe(false);
    preview.scrollTop = 500;
    bottom.click();
    expect(preview.scrollTop).toBe(700);

    preview.scrollTop = 300;
    preview.dispatchEvent(new Event("scroll"));
    await vi.waitFor(() => expect(bottom.classList.contains("index-edge-dimmed")).toBe(false));
  });

  function deferredCode() {
    Object.defineProperties(preview, {
      scrollHeight: { value: 900 },
      clientHeight: { value: 200 },
      scrollTop: scrollTopUpTo(700),
    });
    let documentId = 1;
    const setOutline = () => index.setCodeOutline({ entries: () => [], place: () => null, readDocumentId: () => documentId });
    setOutline();
    index.show();
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => frames.push(run));
    const runFrame = () => {
      for (const run of frames.splice(0)) run(0);
    };
    const showCode = () => {
      preview.innerHTML = '<div id="codeViewBody" class="code-view-with-blocks"><div class="code-line-block"><span class="code-line">Last</span></div><div class="code-width-probe"></div></div>';
      const reveal = vi.fn(() => { preview.scrollTop = 660; });
      Object.defineProperty(preview.querySelector(".code-line")!, "scrollIntoView", { value: reveal });
      return reveal;
    };
    const openAnotherDocument = () => {
      documentId++;
      setOutline();
      return showCode();
    };
    return { runFrame, setOutline, showCode, openAnotherDocument };
  }

  it("AT-IPG-20 should finish the deferred code jump only for the same document and scroll position", () => {
    const { runFrame, showCode, openAnotherDocument } = deferredCode();
    const reveal = showCode();
    const bottom = control("indexBottomBtn");
    bottom.click();
    expect(reveal).toHaveBeenCalledExactlyOnceWith({ block: "nearest", inline: "nearest", behavior: "instant" });
    expect(preview.scrollTop).toBe(660);
    runFrame();
    expect(preview.scrollTop).toBe(700);

    bottom.click();
    preview.scrollTop = 300;
    runFrame();
    expect(preview.scrollTop).toBe(300);

    bottom.click();
    const replacement = openAnotherDocument();
    runFrame();
    expect(preview.scrollTop).toBe(660);
    expect(replacement).not.toHaveBeenCalled();
  });

  it("AT-IPG-20a should reach the code bottom after a redraw of the same document", () => {
    const { runFrame, setOutline, showCode } = deferredCode();
    showCode();
    control("indexBottomBtn").click();
    expect(preview.scrollTop).toBe(660);
    const redrawn = showCode();
    setOutline();
    runFrame();
    expect(preview.scrollTop).toBe(700);
    expect(redrawn).not.toHaveBeenCalled();
    preview.scrollTop = 680;
    runFrame();
    expect(preview.scrollTop).toBe(680);
  });

  it("AT-IPG-03 should track clamped jumps in Current until the view moves and keep end buttons focusable", async () => {
    preview.innerHTML = '<div class="md-block"><h1>Title</h1></div><div class="md-block"><h2>Second</h2></div><div class="md-block"><h2>Third</h2></div>';
    const [first, second, third] = preview.querySelectorAll("h1, h2");
    vi.spyOn(first, "getBoundingClientRect").mockReturnValue(new DOMRect(0, -10, 50, 16));
    vi.spyOn(second, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 50, 50, 16));
    vi.spyOn(third, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 80, 50, 16));
    const scroll = vi.spyOn(memento, "scrollTargetTo").mockImplementation(() => {});
    preview.scrollTop = 30;
    index.cycle();
    index.cycle();
    const line = control("indexCurrentBtn");
    const next = control("indexNextBtn");
    expect(panel.firstElementChild?.id).toBe("indexPager");
    expect(line.getAttribute("aria-live")).toBe("polite");
    expect(line.textContent).toBe("Title");
    expect(next.getAttribute("aria-label")).toBe("Next heading");
    expect(next.title).toBe("Next heading (PgDn)");

    next.focus();
    next.click();
    next.click();
    await vi.waitFor(() => expect(line.textContent).toBe("Third"));
    expect(next.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(next);
    next.click();
    expect(scroll.mock.calls).toEqual([[second, 8], [third, 8]]);
    expect(preview.scrollTop).toBe(30);

    preview.scrollTop = 31;
    preview.dispatchEvent(new Event("scroll"));
    await vi.waitFor(() => expect(line.textContent).toBe("Title"));
    expect(next.hasAttribute("aria-disabled")).toBe(false);
  });

  it("AT-IPG-04 should page from an introduction to the first heading and back through the scroll anchor", async () => {
    preview.innerHTML = '<div class="md-block"><p>Introduction</p></div><div class="md-block"><h1>Section</h1></div>';
    const intro = preview.firstElementChild as HTMLElement;
    const heading = preview.querySelector("h1") as HTMLElement;
    vi.spyOn(intro, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, 20 - preview.scrollTop));
    vi.spyOn(heading, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, 90 - preview.scrollTop));
    const scroll = vi.spyOn(memento, "scrollTargetTo").mockImplementation((target, offset) => {
      preview.scrollTop += target.getBoundingClientRect().top - offset;
    });

    index.cycle();
    index.cycle();
    const line = control("indexCurrentBtn");
    const previous = control("indexPrevBtn");
    expect(line.textContent).toBe("(Top)");
    expect(previous.getAttribute("aria-disabled")).toBe("true");
    previous.click();
    expect(scroll).not.toHaveBeenCalled();

    control("indexNextBtn").click();
    await vi.waitFor(() => expect(line.textContent).toBe("Section"));
    line.click();
    previous.click();
    await vi.waitFor(() => expect(line.textContent).toBe("(Top)"));
    expect(scroll.mock.calls).toEqual([[heading, 8], [heading, 8], [intro, 20]]);
    expect(preview.scrollTop).toBe(0);

    preview.replaceChildren();
    await vi.waitFor(() => expect(line.textContent).toBe("No headings"));
    control("indexNextBtn").click();
    expect(scroll).toHaveBeenCalledTimes(3);
  });

  it("AT-IPG-05 should page to code editor lines, move the caret and mark the current Full entry", async () => {
    const textarea = document.createElement("textarea");
    preview.append(textarea);
    const picked = vi.fn();
    index.setCodeOutline({
      entries: () => [{ line: 0, level: 1, label: "class A" }, { line: 2, level: 2, label: "def f()" }],
      place: (line) => ({ element: textarea, offset: 4 + line * 20 }),
      picked,
    });
    const scroll = vi.spyOn(memento, "scrollTargetTo").mockImplementation(() => {});
    index.show();
    expect(panel.querySelector('[aria-current="true"]')?.textContent).toBe("class A");

    control("indexNextBtn").click();
    expect(scroll).toHaveBeenCalledExactlyOnceWith(textarea, -36);
    expect(picked).toHaveBeenCalledExactlyOnceWith(2);
    await vi.waitFor(() => expect(panel.querySelector('[aria-current="true"]')?.textContent).toBe("def f()"));
  });

  it("AT-IPG-10 should reveal a paged-to Full entry in the panel and leave the panel's scroll alone during manual reading", async () => {
    preview.innerHTML = '<div class="md-block"><h1>Title</h1></div><div class="md-block"><h2>Section</h2></div>';
    const heading = preview.querySelector("h2") as HTMLElement;
    vi.spyOn(heading, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, 80 - preview.scrollTop));
    vi.spyOn(memento, "scrollTargetTo").mockImplementation(() => {});
    Object.defineProperty(panel, "clientHeight", { value: 80 });
    index.show();
    const bar = panel.firstElementChild as HTMLElement;
    const entry = panel.querySelector(".index-h2") as HTMLElement;
    vi.spyOn(bar, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 20));
    vi.spyOn(entry, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 110, 100, 20));

    control("indexNextBtn").click();
    await vi.waitFor(() => expect(panel.scrollTop).toBe(50));
    expect(preview.scrollTop).toBe(0);
    expect(entry.getAttribute("aria-current")).toBe("true");

    preview.scrollTop = 25;
    preview.dispatchEvent(new Event("scroll"));
    await vi.waitFor(() => expect(entry.hasAttribute("aria-current")).toBe(false));
    expect(panel.scrollTop).toBe(50);
  });
});
