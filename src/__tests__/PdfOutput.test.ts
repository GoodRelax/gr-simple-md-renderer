import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import PdfOutput from "../js/classes/PdfOutput.ts";
import { deferred } from "./helpers/fakeFs.ts";

// Spec: INV-116, AT-PDF-01.

const LIMIT_MS = 5000;

let win: Window;
let preview: HTMLElement;
let print: ReturnType<typeof vi.fn>;
let papers: string[];

/** Summary: The function shall return the text of the style element that the class put into the head. */
const paper = () => (document.head.lastElementChild as HTMLStyleElement).textContent;

/** Summary: The function shall put an image that has not arrived into the preview. */
function imageToCome() {
  const img = document.createElement("img");
  const state = { complete: false };
  Object.defineProperty(img, "complete", { get: () => state.complete });
  preview.append(img);
  return state;
}

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '<div id="preview"></div>';
  preview = document.getElementById("preview") as HTMLElement;
  papers = [];
  print = vi.fn(() => papers.push(paper()));
  win = Object.assign(new EventTarget(), { document, print }) as unknown as Window;
});

afterEach(() => {
  document.head.lastElementChild?.remove();
  document.body.replaceChildren();
  vi.useRealTimers();
});

describe("PdfOutput (INV-116)", () => {
  it("AT-PDF-01 should open the print window on the chosen paper only after the render, the diagrams and the images", async () => {
    const steps: string[] = [];
    const render = deferred<void>();
    const diagrams = deferred<void>();
    const image = imageToCome();
    const output = new PdfOutput(win, preview, LIMIT_MS, {
      rendered: () => (steps.push("rendered"), render.promise),
      drawAllDiagrams: () => (steps.push("diagrams"), diagrams.promise),
    });
    const printed = output.print("A4 landscape");
    expect(steps).toEqual(["rendered"]);
    render.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(steps).toEqual(["rendered", "diagrams"]);
    diagrams.resolve();
    await vi.advanceTimersByTimeAsync(LIMIT_MS / 2);
    expect(print).not.toHaveBeenCalled();
    image.complete = true;
    await vi.advanceTimersByTimeAsync(LIMIT_MS / 10);
    await printed;
    expect(papers).toEqual(["@page { size: A4 landscape; }"]);
  });

  it("AT-PDF-02 should open the print window without an image that does not come in time", async () => {
    imageToCome();
    const output = new PdfOutput(win, preview, LIMIT_MS, { rendered: async () => {}, drawAllDiagrams: async () => {} });
    void output.print("A4 portrait");
    await vi.advanceTimersByTimeAsync(LIMIT_MS - 100);
    expect(print).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(print).toHaveBeenCalledTimes(1);
  });

  it("AT-PDF-03 should leave the paper to the user again after the print (PB-8)", async () => {
    const output = new PdfOutput(win, preview, LIMIT_MS, { rendered: async () => {}, drawAllDiagrams: async () => {} });
    await output.print("A3 portrait");
    expect(paper()).toContain("A3 portrait");
    win.dispatchEvent(new Event("afterprint"));
    expect(paper()).toBe("");
  });

  it("AT-PDF-04 should ignore a second press while it waits, and take the next one after a step failed", async () => {
    const render = deferred<void>();
    const rendered = vi.fn(async () => {}).mockReturnValueOnce(render.promise);
    const output = new PdfOutput(win, preview, LIMIT_MS, { rendered, drawAllDiagrams: async () => {} });
    const first = output.print("A4 portrait");
    await output.print("A3 portrait");
    render.reject(new Error("no render"));
    await expect(first).rejects.toThrow("no render");
    expect(print).not.toHaveBeenCalled();
    await output.print("A3 portrait");
    expect(papers).toEqual(["@page { size: A3 portrait; }"]);
  });
});
