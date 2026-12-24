import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import MermaidRenderer from "../js/classes/MermaidRenderer.ts";
import NearView from "../js/classes/NearView.ts";
import ScrollMemento from "../js/classes/ScrollMemento.ts";
import { CONFIG } from "../js/config.ts";
import { drawingOf } from "./helpers/fakeDrawer.ts";
import type { DiagramDrawer, Drawing } from "../js/libraryPorts.ts";

describe("AT-MMD-02 the boxes keep their heights while a full render draws them again (INV-120 (4))", () => {
  /** Summary: The function shall return a preview with count diagram sources and what each drawing saw of the boxes' heights. */
  function setup(count: number, draw: () => Drawing = drawingOf) {
    const preview = document.createElement("div");
    preview.innerHTML = '<pre><code class="language-mermaid">flowchart TD</code></pre>'.repeat(count);
    const minHeights = () => Array.from(preview.querySelectorAll<HTMLElement>(".mermaid"), (box) => box.style.minHeight);
    const seen: string[][] = [];
    const mermaid: DiagramDrawer = {
      draw: async () => {
        seen.push(minHeights());
        return draw();
      },
    };
    return { preview, minHeights, seen, renderer: new MermaidRenderer(preview, mermaid) };
  }

  it("(a) should give each box at least its height from before until all are drawn, and none afterwards", async () => {
    const t = setup(2);
    await t.renderer.render("dark", t.preview, [236.5, 80]);
    expect(t.seen).toEqual([["236.5px", "80px"], ["236.5px", "80px"]]);
    expect(t.minHeights()).toEqual(["", ""]);
  });

  it("(b) should take the fixed height for another number of boxes, or no heights (a partial render) (INV-132 (2))", async () => {
    const fixed = `${CONFIG.rendering.waitingDiagramHeightPx}px`;
    const t = setup(2);
    await t.renderer.render("dark", t.preview, [236]);
    expect(t.seen).toEqual([[fixed, fixed], [fixed, fixed]]);
    const partial = setup(1);
    await partial.renderer.render("dark", partial.preview);
    expect(partial.seen).toEqual([[fixed]]);
  });

  it("(c) should let go of the box of a drawing that fails too, which says so and shows the source (5.28 (6))", async () => {
    const t = setup(1, () => ({ content: null, error: new Error("boom") }));
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    await t.renderer.render("dark", t.preview, [100]);
    expect(t.minHeights()).toEqual([""]);
    expect(t.preview.querySelector(".mermaid")?.textContent).toBe(`${CONFIG.messages.diagram.drawFailed}\n\nflowchart TD`);
    expect(consoleError.mock.calls).toEqual([[expect.stringMatching(/^Mermaid [\w ]+:$/), "Error"]]);
    consoleError.mockRestore();
  });

  it("(d) should read the diagrams on screen in their order in diagramHeights", () => {
    const t = setup(0);
    t.preview.innerHTML = '<div class="mermaid"></div><p></p><div class="mermaid"></div>';
    [...t.preview.querySelectorAll(".mermaid")].forEach((box, i) => {
      box.getBoundingClientRect = () => ({ height: 100 + i }) as DOMRect;
    });
    expect(t.renderer.diagramHeights()).toEqual([100, 101]);
  });
});

// Spec: INV-132.
describe("AT-MMD-03 diagrams are drawn when they are near what is shown (INV-132)", () => {
  const VIEW_PX = 100;
  const FIXED_PX = CONFIG.rendering.waitingDiagramHeightPx;
  let told: IntersectionObserverCallback;
  let watched: Set<Element>;

  beforeEach(() => {
    watched = new Set();
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: IntersectionObserverCallback) {
          told = callback;
        }
        observe(element: Element) {
          watched.add(element);
        }
        unobserve(element: Element) {
          watched.delete(element);
        }
      },
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
  });

  const report = (element: Element, isIntersecting: boolean) =>
    told([{ target: element, isIntersecting } as IntersectionObserverEntry], {} as IntersectionObserver);

  /**
   * Summary: The function shall return a preview of VIEW_PX whose blocks each hold one diagram and are laid out under each other: a waiting box is as high as its min-height, and a drawn one drawnPx.
   */
  function setup(sources: string[], drawnPx = 60) {
    const preview = document.createElement("div");
    document.body.append(preview);
    const fill = () => {
      preview.innerHTML = sources.map((source) => `<div class="md-block"><pre><code class="language-mermaid">${source}</code></pre></div>`).join("");
    };
    const heightOf = (block: Element) => {
      const box = block.querySelector<HTMLElement>(".mermaid");
      if (box?.style.height) return parseFloat(box.style.height);
      return box?.querySelector("svg") ? Math.max(drawnPx, parseFloat(box.style.minHeight) || 0) : parseFloat(box?.style.minHeight ?? "") || 20;
    };
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      if (this === preview) return { top: 0, bottom: VIEW_PX, height: VIEW_PX } as DOMRect;
      const block = this.closest(".md-block") as Element;
      let top = -preview.scrollTop;
      for (let before = block.previousElementSibling; before; before = before.previousElementSibling) top += heightOf(before);
      return { top, bottom: top + heightOf(block), height: heightOf(block) } as DOMRect;
    });
    vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
    Object.defineProperty(preview, "clientHeight", { value: VIEW_PX });
    fill();
    const drawn: string[] = [];
    // Summary: The drawing of the diagram "slow" shall end with this promise.
    let slowEnds = () => {};
    const slow = new Promise<void>((resolve) => (slowEnds = resolve));
    const redraws: (() => void)[] = [];
    const mermaid: DiagramDrawer = {
      draw: (source) => {
        drawn.push(source);
        const drawing = drawingOf("<svg><style>s</style><g></g></svg>");
        if (source === "slow") return slow.then(() => drawing);
        if (source === "bad") return { ...drawing, error: new Error("syntax") };
        if (source !== "held") return drawing;
        const placeholder = document.createElement("span");
        placeholder.className = "held";
        return {
          ...drawing,
          held: (redraw) => {
            redraws.push(() => redraw(placeholder));
            return placeholder;
          },
        };
      },
    };
    const scroll = new ScrollMemento(preview);
    const near = NearView.create(scroll) as NearView;
    const renderer = new MermaidRenderer(preview, mermaid, near);
    const box = (i: number) => preview.children[i].querySelector(".mermaid") as HTMLElement;
    return { preview, fill, drawn, near, renderer, box, scroll, redraws, slowEnds: () => slowEnds() };
  }

  it("(a) should draw the diagrams on screen only on a render, and let the others say Loading, keep a height and be watched", async () => {
    const t = setup(["a", "b", "c", "d"]);
    await t.renderer.render("light", t.preview);
    // Why: a takes 60 of the 100 px when it is drawn, so b comes on screen.
    expect(t.drawn).toEqual(["a", "b"]);
    expect(t.box(2).textContent).toBe(CONFIG.messages.diagram.loading);
    expect(t.box(2).classList.contains("mermaid-loading")).toBe(true);
    expect(t.box(2).dataset.waitingSource).toBe("c");
    expect(t.box(0).dataset.waitingSource).toBeUndefined();
    expect(t.box(2).style.minHeight).toBe(`${FIXED_PX}px`);
    expect([...watched]).toEqual([t.box(2), t.box(3)]);
    expect(t.renderer.hasLoadingBoxes()).toBe(true);
  });

  it("(b) should draw one near diagram a call in drawNearest, the nearest first, and none that went by or left the page", async () => {
    const t = setup(["a", "b", "c", "d", "e", "f"]);
    const listener = vi.fn();
    t.near.setListener(listener);
    await t.renderer.render("light", t.preview);
    for (const i of [5, 3, 2, 4]) report(t.box(i), true);
    expect(listener).toHaveBeenCalledTimes(4);
    report(t.box(4), false);
    t.preview.children[5].remove();
    expect(await t.renderer.drawNearest("light")).toBe(true);
    expect(t.drawn.slice(2)).toEqual(["c"]);
    expect(await t.renderer.drawNearest("light")).toBe(true);
    expect(await t.renderer.drawNearest("light")).toBe(false);
    expect(t.drawn.slice(2)).toEqual(["c", "d"]);
  });

  it("should draw the near diagrams on screen in one go (b2)", async () => {
    const t = setup(["a", "b", "c", "d", "e"]);
    await t.renderer.render("light", t.preview);
    t.preview.scrollTop = 60 + 60 + FIXED_PX - 10;
    for (const i of [4, 2, 3]) report(t.box(i), true);
    await t.renderer.drawNearest("light");
    expect(t.drawn.slice(2).sort()).toEqual(["c", "d"]);
  });

  it("should draw nothing again on a report that comes after its diagram was drawn (b3)", async () => {
    const t = setup(["a", "b", "c"]);
    await t.renderer.render("light", t.preview);
    const listener = vi.fn();
    t.near.setListener(listener);
    report(t.box(0), true);
    expect(listener).not.toHaveBeenCalled();
    expect(await t.renderer.drawNearest("light")).toBe(false);
    expect(t.box(0).querySelector("svg")).not.toBeNull();
  });

  it("(c) should not move the block being read when a diagram above what is shown is drawn", async () => {
    const t = setup(["a", "b", "c", "d"]);
    await t.renderer.render("light", t.preview);
    t.preview.scrollTop = 60 + 60 + FIXED_PX - 10;
    expect(t.box(3).getBoundingClientRect().top).toBe(10);
    report(t.box(2), true);
    await t.renderer.drawNearest("light");
    expect(t.drawn.at(-1)).toBe("c");
    expect(t.box(3).getBoundingClientRect().top).toBe(10);
  });

  it.each([1, 2.5])("should not add up the misses of many drawings in a browser that scrolls by steps of %d px (c2)", async (step) => {
    const t = setup(["a", "b", "c", "d", "e", "f", "g", "h"], 60.4);
    await t.renderer.render("light", t.preview);
    let top = 0;
    Object.defineProperty(t.preview, "scrollTop", { get: () => top, set: (value: number) => (top = Math.floor(value / step) * step) });
    t.preview.scrollTop = 120.8 + 5 * FIXED_PX - 10;
    const start = t.box(7).getBoundingClientRect().top;
    for (const i of [2, 3, 4, 5, 6]) {
      report(t.box(i), true);
      await t.renderer.drawNearest("light");
    }
    expect(t.drawn).toHaveLength(7);
    expect(Math.abs(t.box(7).getBoundingClientRect().top - start)).toBeLessThanOrEqual(step);
  });

  it("should keep a scroll made while a diagram is being drawn (INV-78) (c3)", async () => {
    const t = setup(["a", "b", "slow", "d", "e", "f"]);
    await t.renderer.render("light", t.preview);
    t.preview.scrollTop = 120 + FIXED_PX - 10;
    report(t.box(2), true);
    const drawing = t.renderer.drawNearest("light");
    t.preview.scrollTop = 120 + 2 * FIXED_PX - 30;
    t.slowEnds();
    await drawing;
    await vi.waitFor(() => expect(t.box(2).querySelector("svg")).not.toBeNull());
    expect(t.box(4).getBoundingClientRect().top).toBe(30);
  });

  it("should reach a heading that a jump could not reach when a tall diagram below is drawn, but not after the user moved (INV-77 (3)) (c4)", async () => {
    const t = setup(["a", "b", "c", "d"], 900);
    await t.renderer.render("light", t.preview);
    const { preview } = t;
    let top = 0;
    const end = () => Math.max(0, t.box(3).getBoundingClientRect().bottom + top - VIEW_PX);
    Object.defineProperty(preview, "scrollTop", { get: () => top, set: (value: number) => (top = Math.max(0, Math.min(value, end()))) });
    const target = preview.children[3];
    // Summary: The target shall want to be 350 px above the top, which the waiting box of 400 px does not allow.
    t.scroll.scrollTargetTo(target, -350);
    expect(target.getBoundingClientRect().top).toBe(VIEW_PX - FIXED_PX);
    report(t.box(3), true);
    await t.renderer.drawNearest("light");
    expect(target.getBoundingClientRect().top).toBe(-350);
    t.scroll.scrollTargetTo(target, -350);
    preview.scrollTop -= 40;
    report(t.box(2), true);
    await t.renderer.drawNearest("light");
    expect(target.getBoundingClientRect().top).toBe(-310);
  });

  it.each(["wheel", "touchmove", "pointerdown", "click", "keydown", "input", "focusin", "resize"])("should let go of its target on %s after a jump (c5)", async (type) => {
    const t = setup(["a", "b", "c", "d", "e"], 60);
    await t.renderer.render("light", t.preview);
    // Summary: d shall be the target, 90 px down, so the end of c is on screen above it.
    t.preview.scrollTop = 120 + FIXED_PX;
    t.scroll.scrollTargetTo(t.preview.children[3], 90);
    window.dispatchEvent(new Event(type));
    // Summary: The box of c shall get 200 px higher, as after an edit, with its top held (INV-46).
    t.box(2).style.minHeight = `${FIXED_PX + 200}px`;
    const topOfTarget = t.box(3).getBoundingClientRect().top;
    expect(topOfTarget).toBe(290);
    report(t.box(4), true);
    await t.renderer.drawNearest("light");
    expect(t.box(3).getBoundingClientRect().top).toBe(topOfTarget);
  });

  it("should keep a jump to a text (a Range) by its block, also when the text is drawn again (c6)", async () => {
    const t = setup(["a", "b", "c", "d"]);
    await t.renderer.render("light", t.preview);
    t.preview.scrollTop = 200;
    const target = t.preview.children[3];
    const text = target.appendChild(document.createTextNode("needle"));
    const range = document.createRange();
    range.selectNodeContents(text);
    range.getBoundingClientRect = () => ({ top: target.getBoundingClientRect().top + 30 }) as DOMRect;
    range.getClientRects = () => [{}] as unknown as DOMRectList;
    t.scroll.scrollTargetTo(range, 50);
    expect(target.getBoundingClientRect().top).toBe(20);
    text.remove();
    report(t.box(2), true);
    await t.renderer.drawNearest("light");
    expect(t.drawn.at(-1)).toBe("c");
    expect(target.getBoundingClientRect().top).toBe(20);
  });

  it("should give a diagram with held images their placeholder under it, and after the consent let it wait with its height and draw it again (c8)", async () => {
    const t = setup(["held", "b", "c"]);
    await t.renderer.render("light", t.preview);
    expect(t.box(0).nextElementSibling?.className).toBe("held");
    t.preview.scrollTop = 10_000;
    t.redraws[0]();
    expect(t.box(0).nextElementSibling).toBeNull();
    expect(t.box(0).textContent).toBe(CONFIG.messages.diagram.loading);
    expect(t.box(0).style.minHeight).toBe("60px");
    t.preview.scrollTop = 0;
    report(t.box(0), true);
    expect(await t.renderer.drawNearest("light")).toBe(true);
    expect(t.drawn).toEqual(["held", "b", "held"]);
    expect(t.box(0).querySelector("svg")).not.toBeNull();
  });

  it("(d) should keep the height the source of a waiting diagram had after a reload of a changed document", async () => {
    const t = setup(["a", "b", "c"], 77);
    await t.renderer.render("light", t.preview);
    await t.renderer.drawIn("light", t.preview);
    t.fill();
    t.preview.children[1].querySelector("code")!.textContent = "changed";
    t.preview.scrollTop = 10_000;
    await t.renderer.render("light", t.preview);
    expect([0, 1, 2].map((i) => t.box(i).style.minHeight)).toEqual(["77px", `${FIXED_PX}px`, "77px"]);
  });

  it("(e) should draw the waiting diagrams of one block in drawIn and say whether there were any", async () => {
    const t = setup(["a", "b", "c", "d"]);
    await t.renderer.render("light", t.preview);
    expect(await t.renderer.drawIn("light", t.preview.children[3])).toBe(true);
    expect(await t.renderer.drawIn("light", t.preview.children[3])).toBe(false);
    expect(t.drawn).toEqual(["a", "b", "d"]);
  });

  it("should not draw a diagram in a closed details by drawIn and drawAll (e2)", async () => {
    const t = setup(["a", "b", "c"]);
    await t.renderer.render("light", t.preview);
    const closed = t.box(2);
    (closed as { checkVisibility: () => boolean }).checkVisibility = () => false;
    expect(await t.renderer.drawIn("light", t.preview)).toBe(false);
    await t.renderer.drawAll("light");
    expect(t.drawn).toEqual(["a", "b"]);
    expect(closed.classList.contains("mermaid-loading")).toBe(true);
  });

  // Why: Firefox lays out the paper without running the promise jobs of the events before a print.
  it("(f) should draw every waiting diagram before drawAll returns, and keep the source for the paper in no box", async () => {
    const t = setup(["a", "b", "c", "d", "e"]);
    await t.renderer.render("light", t.preview);
    void t.renderer.drawAll("light");
    expect([0, 1, 2, 3, 4].map((i) => t.box(i).dataset.waitingSource ?? t.box(i).querySelectorAll("svg").length)).toEqual([1, 1, 1, 1, 1]);
    expect(t.drawn).toEqual(["a", "b", "c", "d", "e"]);
    expect(t.box(3).dataset.waitingSource).toBeUndefined();
    expect(t.box(3).style.minHeight).toBe("");
  });

  it("should not draw a box that left the preview but still has a place on screen, and end the drawing (f4)", async () => {
    const t = setup(["a", "b", "c"]);
    const outside = document.createElement("section");
    document.body.append(outside);
    await t.renderer.render("light", t.preview, [], () => outside.append(t.box(0).parentElement as Element));
    expect(t.drawn).not.toContain("a");
  });

  it("should not show a drawing whose box left the page before it was there, and let the box wait again for when it comes back (f3)", async () => {
    const t = setup(["a", "b", "slow", "d"]);
    await t.renderer.render("light", t.preview);
    const [box, block] = [t.box(2), t.preview.children[2]];
    const all = t.renderer.drawAll("light");
    block.remove();
    t.slowEnds();
    await all;
    expect(t.drawn).toEqual(["a", "b", "slow", "d"]);
    expect(box.querySelector("svg")).toBeNull();
    t.preview.append(block);
    expect(watched.has(box)).toBe(true);
    await t.renderer.drawIn("light", block);
    expect(t.drawn).toEqual(["a", "b", "slow", "d", "slow"]);
    expect(box.querySelector("svg")).not.toBeNull();
  });

  it("(g) should draw a diagram with an error once and not stop the others", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const t = setup(["bad", "b", "c", "bad", "e"]);
    await t.renderer.render("light", t.preview);
    expect(t.drawn).toEqual(["bad", "b"]);
    await t.renderer.drawAll("light");
    expect(t.drawn).toEqual(["bad", "b", "c", "bad", "e"]);
    expect(t.renderer.hasLoadingBoxes()).toBe(false);
    consoleError.mockRestore();
  });

  it("(h) should let every diagram wait before mermaid has run, and say so in each, without the kept height, for a mermaid that cannot run", async () => {
    const t = setup(["a", "b"]);
    t.renderer.mermaid = null;
    await t.renderer.render("light", t.preview);
    expect(t.renderer.takeMissingLibraries()).toEqual(["mermaid"]);
    report(t.box(0), true);
    expect(await t.renderer.drawNearest("light")).toBe(false);
    t.renderer.showLoadFailed();
    expect([0, 1].map((i) => t.box(i).textContent)).toEqual(["a", "b"].map((source) => `${CONFIG.messages.diagram.loadFailed}\n\n${source}`));
    expect(t.box(0).style.minHeight).toBe("");
    expect(t.box(0).dataset.waitingSource).toBeUndefined();
  });
});

describe("AT-MMD-04 the drawn diagrams on paper (INV-139)", () => {
  beforeEach(() => vi.restoreAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it("should show the drawn diagrams in the other theme at once, leave a waiting one, and bring the same pictures back", async () => {
    vi.spyOn(NearView, "isRendered").mockReturnValue(true); // Why: jsdom has no layout, so nothing would count as shown.
    const preview = document.createElement("div");
    preview.innerHTML = '<pre><code class="language-mermaid">flowchart TD</code></pre><p>text</p>';
    const draw = vi.fn<DiagramDrawer["draw"]>((source, _box, _width, theme) => drawingOf(`<svg><text>${source} ${theme}</text></svg>`));
    const renderer = new MermaidRenderer(preview, { draw });
    await renderer.render("dark", preview);
    const box = preview.querySelector(".mermaid") as HTMLElement;
    const picture = box.firstElementChild;
    const waiting = document.createElement("div");
    waiting.className = "mermaid mermaid-loading";
    preview.append(waiting);

    box.scrollLeft = 300;
    const back = renderer.showOnPaper(true, 700);
    box.scrollLeft = 0; // Why: The browser does so, because the picture of the paper is not zoomed.
    expect(box.textContent).toBe("flowchart TD light");
    expect([draw.mock.calls.length, waiting.childNodes.length]).toEqual([2, 0]);
    back();
    expect(box.scrollLeft).toBe(300);
    expect(box.firstElementChild).toBe(picture);
    expect(box.textContent).toBe("flowchart TD dark");
  });

  it("should draw only a Gantt chart again on a light screen, as wide as the paper's text less its indent, and bring it back (5.24.7)", async () => {
    vi.spyOn(NearView, "isRendered").mockReturnValue(true);
    const preview = document.createElement("div");
    preview.style.width = "1240px";
    preview.innerHTML = '<pre><code class="language-mermaid">gantt</code></pre><pre><code class="language-mermaid">pie</code></pre>';
    document.body.append(preview);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ width: 1200, height: 100, top: 0, bottom: 100 } as DOMRect);
    const draw = vi.fn<DiagramDrawer["draw"]>((source) => drawingOf(`<svg aria-roledescription="${source}"></svg>`));
    const renderer = new MermaidRenderer(preview, { draw });
    await renderer.render("light", preview);
    const screen = [...preview.querySelectorAll("svg")];
    draw.mockClear();

    const back = renderer.showOnPaper(false, 718);
    expect(draw.mock.calls.map(([source, , width, theme]) => [source, width, theme])).toEqual([["gantt", 678, "light"]]);
    expect([...preview.querySelectorAll("svg")].map((svg) => screen.includes(svg))).toEqual([false, true]);
    back();
    expect([...preview.querySelectorAll("svg")]).toEqual(screen);
    preview.remove();
  });

  it("should leave a diagram as it is when its other picture cannot be drawn", async () => {
    vi.spyOn(NearView, "isRendered").mockReturnValue(true);
    const preview = document.createElement("div");
    preview.innerHTML = '<pre><code class="language-mermaid">flowchart TD</code></pre>';
    const draw = vi.fn<DiagramDrawer["draw"]>(() => drawingOf("<svg><text>dark</text></svg>"));
    const renderer = new MermaidRenderer(preview, { draw });
    await renderer.render("dark", preview);
    draw.mockReturnValue({ content: null, error: new Error("boom") });
    renderer.showOnPaper(true, 700)();
    expect(preview.querySelector(".mermaid")?.textContent).toBe("dark");
  });
});

describe("AT-MMD-05 a diagram that waits for KaTeX does not hold the others back (5.28.6)", () => {
  function setup() {
    const preview = document.createElement("div");
    preview.innerHTML = ["with a formula", "without one"].map((source) => `<pre><code class="language-mermaid">${source}</code></pre>`).join("");
    let end = () => {};
    const waited = new Promise<void>((resolve) => (end = resolve));
    const mermaid: DiagramDrawer = { draw: (source) => (source === "with a formula" ? waited.then(() => drawingOf()) : drawingOf()) };
    const renderer = new MermaidRenderer(preview, mermaid);
    const areShown = () => [...preview.querySelectorAll(".mermaid")].map((box) => !box.classList.contains("mermaid-loading"));
    return { preview, renderer, areShown, end: () => end() };
  }

  it("(a) should show the diagram without a formula while the other one waits, and then the other one", async () => {
    const t = setup();
    const rendered = t.renderer.render("dark");
    await Promise.resolve();
    await Promise.resolve();
    expect(t.areShown()).toEqual([false, true]);
    t.end();
    await rendered;
    expect(t.areShown()).toEqual([true, true]);
  });

  it("(b) should let a box wait again that is out of the preview when its drawing is there, and draw it when it is back", async () => {
    const t = setup();
    const rendered = t.renderer.render("dark");
    await Promise.resolve();
    const [box] = t.preview.querySelectorAll(".mermaid");
    box.remove();
    t.end();
    await rendered;
    expect(box.classList.contains("mermaid-loading")).toBe(true);
    t.preview.prepend(box);
    await t.renderer.renderLoading("dark");
    expect(t.areShown()).toEqual([true, true]);
  });
});
