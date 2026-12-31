import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import NearView from "../js/classes/NearView.ts";
import PdfOutput from "../js/classes/PdfOutput.ts";
import { deferred } from "./helpers/fakeFs.ts";

// Spec: INV-116, AT-PDF-01.

const LIMIT_MS = 5000;

let win: Window;
let preview: HTMLElement;
let papers: string[];
let steps: ReturnType<typeof fakeSteps>;
let output: PdfOutput;

/** Summary: The function shall return an application whose document is ready at once and has no open edit. */
function fakeSteps() {
  return {
    takeEditsIn: vi.fn(async () => true),
    shownDocument: vi.fn((): unknown => 1),
    rendered: vi.fn(async () => {}),
    drawAllDiagrams: vi.fn(async () => {}),
    showWaiting: vi.fn(),
    tellFailure: vi.fn(),
  };
}

/** Summary: The function shall return the text of the style element that the class put into the head. */
const paper = () => (document.head.lastElementChild as HTMLStyleElement).textContent;
const A3 = "@page { size: A3 landscape; }";

/** Summary: The function shall put an image that has not arrived into the preview. */
function imageToCome(loading: "eager" | "lazy" = "eager") {
  const img = document.createElement("img");
  const state = { img, complete: false };
  Object.defineProperty(img, "complete", { get: () => state.complete });
  Object.defineProperty(img, "loading", { get: () => img.getAttribute("loading") ?? "eager", set: (value) => img.setAttribute("loading", value) });
  if (loading === "lazy") img.loading = loading;
  preview.append(img);
  return state;
}

beforeEach(() => {
  vi.useFakeTimers();
  // Why: jsdom has no layout, so nothing would count as shown.
  vi.spyOn(NearView, "isRendered").mockImplementation((element) => !element.closest("details"));
  document.body.innerHTML = '<div id="preview"></div>';
  preview = document.getElementById("preview") as HTMLElement;
  papers = [];
  win = Object.assign(new EventTarget(), {
    document,
    print: () => {
      win.dispatchEvent(new Event("beforeprint"));
      papers.push(paper());
    },
  }) as unknown as Window;
  steps = fakeSteps();
  output = new PdfOutput(win, preview, LIMIT_MS, steps);
});

afterEach(() => {
  document.head.lastElementChild?.remove();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("PdfOutput (INV-116)", () => {
  it("AT-PDF-01 should open the print window on the chosen paper only after the edits, the render, the diagrams and the images", async () => {
    const render = deferred<void>();
    const diagrams = deferred<void>();
    steps.rendered.mockReturnValue(render.promise);
    steps.drawAllDiagrams.mockReturnValue(diagrams.promise);
    const image = imageToCome();
    const printed = output.print("A3 landscape");
    expect(steps.takeEditsIn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(100);
    expect(steps.drawAllDiagrams).not.toHaveBeenCalled();
    render.resolve();
    await vi.advanceTimersByTimeAsync(100);
    expect(steps.drawAllDiagrams).toHaveBeenCalledTimes(1);
    diagrams.resolve();
    await vi.advanceTimersByTimeAsync(LIMIT_MS / 2);
    expect(papers).toEqual([]);
    image.complete = true;
    await vi.advanceTimersByTimeAsync(100);
    await printed;
    expect(papers).toEqual([A3]);
  });

  it.each(["mermaid-loading", "plantuml-loading"])("AT-PDF-02 should wait for a box of the class %s, and open the window without it when the time is over", async (className) => {
    preview.innerHTML = `<div class="${className}"></div>`;
    if (className === "mermaid-loading") preview.firstElementChild?.setAttribute("data-waiting-source", "graph TD");
    void output.print("A3 landscape");
    await vi.advanceTimersByTimeAsync(LIMIT_MS - 100);
    expect(papers).toEqual([]);
    await vi.advanceTimersByTimeAsync(200);
    expect(papers).toEqual([A3]);
  });

  it("AT-PDF-22 should open the print window without delay for a failed Mermaid box", async () => {
    preview.innerHTML = '<div class="mermaid-loading"></div>';
    const printed = output.print("A3 landscape");
    await vi.advanceTimersByTimeAsync(0);
    expect(papers).toEqual([A3]);
    await printed;
  });

  it.each(["afterprint", "pointerdown", "keydown", "beforeprint"])("AT-PDF-03 should leave the paper to the user again at the next %s (PB-8)", async (type) => {
    await output.print("A3 landscape");
    expect(paper()).toBe(A3);
    win.dispatchEvent(new Event(type));
    expect(paper()).toBe("");
  });

  it("AT-PDF-04 should open one window, on the paper chosen last, when another one is chosen during the wait", async () => {
    const render = deferred<void>();
    steps.rendered.mockReturnValue(render.promise);
    void output.print("A4 portrait");
    void output.print("A3 landscape");
    render.resolve();
    await vi.advanceTimersByTimeAsync(100);
    expect(papers).toEqual([A3]);
  });

  it("AT-PDF-09 should open no window when another document came during the wait", async () => {
    const render = deferred<void>();
    steps.rendered.mockReturnValue(render.promise);
    void output.print("A3 landscape");
    await vi.advanceTimersByTimeAsync(100);
    steps.shownDocument.mockReturnValue(2);
    render.resolve();
    await vi.advanceTimersByTimeAsync(100);
    expect(papers).toEqual([]);
  });

  it("AT-PDF-10 should leave an editor that was opened during the wait alone, and wait for the drawing of a block that was closed during it", async () => {
    const image = imageToCome();
    const closing = deferred<void>();
    void output.print("A3 landscape");
    await vi.advanceTimersByTimeAsync(100);
    steps.rendered.mockReturnValue(closing.promise);
    image.complete = true;
    await vi.advanceTimersByTimeAsync(100);
    expect(papers).toEqual([]);
    closing.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(papers).toEqual([A3]);
    expect(steps.takeEditsIn).toHaveBeenCalledTimes(1);
  });

  it.each(["rendered", "drawAllDiagrams"] as const)("AT-PDF-19 should open the window once, 5 s after the press at the latest, when %s does not end", async (step) => {
    imageToCome();
    steps[step].mockReturnValue(new Promise(() => {}));
    void output.print("A3 landscape");
    await vi.advanceTimersByTimeAsync(LIMIT_MS - 1);
    expect(papers).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(papers).toEqual([A3]);
    await vi.advanceTimersByTimeAsync(LIMIT_MS * 3);
    expect(papers).toEqual([A3]);
  });

  it.each([
    ["the time limit", "rendered"],
    ["a document change", "rendered"],
    ["the time limit", "drawAllDiagrams"],
    ["a document change", "drawAllDiagrams"],
  ] as const)("AT-PDF-23 should skip the remaining preparation after %s while %s is pending", async (cause, step) => {
    const pending = deferred<void>();
    steps[step].mockReturnValueOnce(pending.promise);
    const lazy = imageToCome("lazy");
    const setLoading = vi.spyOn(lazy.img, "setAttribute");
    const printed = output.print("A3 landscape");
    await vi.advanceTimersByTimeAsync(0);
    expect(steps[step]).toHaveBeenCalledTimes(1);

    const isTimedOut = cause === "the time limit";
    if (isTimedOut) {
      await vi.advanceTimersByTimeAsync(LIMIT_MS);
      expect(papers).toEqual([A3]);
    } else {
      steps.shownDocument.mockReturnValue(2);
    }

    pending.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(steps.drawAllDiagrams).toHaveBeenCalledTimes(step === "rendered" ? 0 : 1);
    expect(setLoading).not.toHaveBeenCalled();
    expect(steps.rendered).toHaveBeenCalledTimes(1);
    await printed;
    expect(papers).toEqual(isTimedOut ? [A3] : []);
  });

  it("AT-PDF-24 should open no window when the document changes while taking in edits", async () => {
    const edits = deferred<boolean>();
    steps.takeEditsIn.mockReturnValueOnce(edits.promise);

    const printed = output.print("A3 landscape");
    expect(steps.takeEditsIn).toHaveBeenCalledTimes(1);
    steps.shownDocument.mockReturnValue(2);
    edits.resolve(true);
    await printed;

    expect(papers).toEqual([]);
  });

  it("AT-PDF-11 should open no window when an edit stays open, tell a failure to the user and its name only to the console, and take the next press (CON-03)", async () => {
    const told = vi.spyOn(console, "error").mockImplementation(() => {});
    steps.takeEditsIn.mockResolvedValueOnce(false).mockRejectedValueOnce(new TypeError("text of the document"));
    await output.print("A3 landscape");
    expect(told).not.toHaveBeenCalled();
    expect(steps.tellFailure).not.toHaveBeenCalled();
    await output.print("A3 landscape");
    expect(told.mock.calls).toEqual([["Preparing the print failed:", "TypeError"]]);
    expect(steps.tellFailure).toHaveBeenCalledTimes(1);
    expect(papers).toEqual([]);
    await output.print("A3 landscape");
    expect(papers).toEqual([A3]);
  });

  it("AT-PDF-12 should ask for a lazy image that the paper shows, and wait for none in a closed details", async () => {
    const lazy = imageToCome("lazy");
    const hidden = imageToCome("lazy");
    const details = document.createElement("details");
    details.append(hidden.img);
    preview.append(details);
    void output.print("A3 landscape");
    await vi.advanceTimersByTimeAsync(100);
    expect([lazy.img.loading, hidden.img.loading, papers]).toEqual(["eager", "lazy", []]);
    lazy.complete = true;
    await vi.advanceTimersByTimeAsync(100);
    expect([lazy.img.getAttribute("loading"), papers]).toEqual(["lazy", [A3]]);
  });

  it("AT-PDF-17 should know the width of the text on its own paper, and count another print's paper as A4 portrait (5.24.7)", async () => {
    const widths: number[] = [];
    win.addEventListener("beforeprint", () => widths.push(output.textWidthPx()));
    await output.print("A3 landscape");
    win.dispatchEvent(new Event("beforeprint"));
    expect(widths).toEqual([1511, 718]);
  });

  it("AT-PDF-13 should show the wait until the window opens", async () => {
    const image = imageToCome();
    void output.print("A3 landscape");
    await vi.advanceTimersByTimeAsync(100);
    expect(steps.showWaiting.mock.calls).toEqual([[true]]);
    image.complete = true;
    await vi.advanceTimersByTimeAsync(100);
    expect(steps.showWaiting.mock.calls).toEqual([[true], [false]]);
  });
});
