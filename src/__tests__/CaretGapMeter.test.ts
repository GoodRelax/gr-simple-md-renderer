import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import CaretGapMeter from "../js/classes/CaretGapMeter.ts";
import { linesOver } from "../js/longLineTokens.ts";
import { CONFIG } from "../js/config.ts";

// Spec: INV-130.
// Why: jsdom has no layout, so the tests fake what a browser reports: after offset characters, the caret stands gapAt(offset) px further than the layer's character

const WIDTH = 7;
const { snapLineChars: LONG, standOffLimitChars, standOffPlaces: PLACES } = CONFIG.codeEdit;
const LIMIT = WIDTH * standOffLimitChars;

let host: HTMLElement;
let browser: { gapAt: (offset: number) => number; insideGapAt: (offset: number) => number; divWider: number };
let measured: number[]; // Summary: The list shall hold the length of each start of a line that the textarea was given.

function offsetInLine(el: Element): number {
  let at = 0;
  for (let before = el.previousSibling; before; before = before.previousSibling) at += (before.textContent as string).length;
  return at;
}

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  browser = { gapAt: () => 0, insideGapAt: () => 0, divWider: 0 };
  measured = [];
  vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(function (this: HTMLElement) {
    return offsetInLine(this) * WIDTH;
  });
  vi.spyOn(Element.prototype, "scrollWidth", "get").mockImplementation(function (this: Element) {
    const { length } = (this as HTMLTextAreaElement).value;
    measured.push(length);
    return length * WIDTH + browser.gapAt(length);
  });
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
    const { length } = this.textContent;
    return length * WIDTH + (/^0+$/.test(this.textContent) ? 0 : browser.gapAt(length) + browser.divWider);
  });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return { width: this.textContent.length * WIDTH } as DOMRect;
  });
  Range.prototype.getBoundingClientRect = function (this: Range) {
    const parent = this.startContainer.parentElement as HTMLElement;
    const isChunk = parent.classList.contains("code-edit-chunk");
    const at = this.startOffset + (isChunk ? offsetInLine(parent) : 0);
    return { left: at * WIDTH + (isChunk ? 0 : browser.insideGapAt(at)) } as DOMRect;
  };
});

afterEach(() => {
  host.remove();
  delete (Range.prototype as Partial<Range>).getBoundingClientRect;
  vi.restoreAllMocks();
});

const line = (length: number) => "y".repeat(length);
const checkGapOverLimit = (text: string) => new CaretGapMeter(host).checkGapOverLimit(text);

describe("AT-CSO (INV-130) CaretGapMeter: one decision from the text, the browser and the zoom", () => {
  it("AT-CSO-01 should never stand off in a browser that lays both out alike, however long the line", () => {
    expect(checkGapOverLimit(line(160000))).toBe(false);
    expect(measured).toHaveLength(PLACES);
  });

  it("AT-CSO-02 should decide by the gap measured on the line itself and stand off only over half a half-width character (standOffLimitChars), to either side", () => {
    browser.gapAt = () => LIMIT;
    expect(checkGapOverLimit(line(LONG * 4))).toBe(false);
    browser.gapAt = () => LIMIT + 0.5;
    expect(checkGapOverLimit(line(LONG * 4))).toBe(true);
    browser.gapAt = () => -LIMIT - 0.5;
    expect(checkGapOverLimit(line(LONG * 4))).toBe(true);
  });

  it("AT-CSO-03 should count a gap along the line though it is 0 at the end, read from the end and stop at the first gap over the limit", () => {
    const length = LONG * 10;
    browser.gapAt = (offset) => (offset > length * 0.4 && offset < length * 0.6 ? 5 : 0);
    expect(checkGapOverLimit(line(length))).toBe(true);
    measured = [];
    browser.gapAt = () => 5;
    expect(checkGapOverLimit(line(length))).toBe(true);
    expect(measured).toHaveLength(1);
    expect(measured[0]).toBeGreaterThan(length - CONFIG.codeEdit.lineChunkChars * 2);
  });

  it("AT-CSO-04 should count any long line of the text and not lay out lines up to snapLineChars", () => {
    browser.gapAt = (offset) => (offset > LONG * 2 ? 5 : 0);
    expect(checkGapOverLimit(`ab\n${line(LONG * 2)}\n${line(LONG * 3)}\ncd`)).toBe(true);
    expect(checkGapOverLimit(`ab\n${line(LONG * 2)}\ncd`)).toBe(false);
    measured = [];
    expect(checkGapOverLimit(`${line(LONG)}\n`.repeat(50))).toBe(false);
    expect(measured).toEqual([]);
  });

  it("AT-CSO-05 should have a lower limit for the way back, so that a key at the limit does not turn the colors on and off, and start anew after a text with no long line", () => {
    const check = new CaretGapMeter(host);
    let length = LONG * 2;
    const at = (px: number) => {
      browser.gapAt = () => px;
      return check.checkGapOverLimit(line(length++)); // Why: another line each time, or the gap kept would answer
    };
    expect([at(3), at(4), at(3), at(2), at(1), at(3)]).toEqual([false, true, true, true, false, false]);
    expect(at(4)).toBe(true);
    expect(check.checkGapOverLimit("short")).toBe(false);
    expect(at(3)).toBe(false);
  });

  it("AT-CSO-06 should measure a long line once while it stays the same, and again after forgetMeasures (a zoom)", () => {
    const check = new CaretGapMeter(host);
    const long = line(LONG * 2);
    expect(check.checkGapOverLimit(long)).toBe(false);
    measured = [];
    expect(check.checkGapOverLimit(`a key elsewhere\n${long}`)).toBe(false);
    expect(measured).toEqual([]);
    browser.gapAt = () => 5;
    check.forgetMeasures();
    expect(check.checkGapOverLimit(long)).toBe(true);
  });

  it("AT-CSO-07 should put the line in escaped and whole and leave no sample in the page (INV-19)", () => {
    const text = '<img src=x onerror="alert(1)">&'.repeat(200);
    const seen = new Set<string>();
    browser.gapAt = () => {
      seen.add((host.firstElementChild as Element).textContent as string).add(String(host.querySelectorAll("img").length));
      return 0;
    };
    checkGapOverLimit(text);
    expect([...seen]).toEqual([text, "0"]);
    expect(host.childElementCount).toBe(0);
  });

  it("AT-CSO-08 should not tell a text as standing off with no layout (every width 0)", () => {
    vi.restoreAllMocks();
    expect(checkGapOverLimit(line(LONG * 4))).toBe(false); // Why: jsdom itself reports 0 for every width
  });

  it("AT-CSO-09 should count a gap only inside the whole line (WebKit at a zoom) where a div is as wide as the textarea, and not where it is not (Chromium)", () => {
    browser.insideGapAt = () => 100;
    expect(checkGapOverLimit(line(LONG * 4))).toBe(true);
    browser.divWider = 8;
    expect(checkGapOverLimit(line(LONG * 4))).toBe(false);
  });

  it("AT-CSO-11 (INV-86 (2)) should give caretPlacePx as the character's place inside a div as wide as the textarea, at any zoom, else the textarea's own width, lay out no other div once one differed and leave no sample", () => {
    const zoom = 1.5;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return { left: 30, width: this.offsetWidth * zoom } as DOMRect;
    });
    Range.prototype.getBoundingClientRect = function (this: Range) {
      return { left: 30 + (this.startOffset * WIDTH + 40) * zoom } as DOMRect;
    };
    const before = line(5000);
    const check = new CaretGapMeter(host);
    expect(check.caretPlacePx(before)).toBeCloseTo(5000 * WIDTH + 40, 6);
    expect(measured).toEqual([5001]);
    measured = [];
    browser.divWider = 8;
    expect(check.caretPlacePx(before)).toBe(5000 * WIDTH);
    browser.divWider = 0;
    expect(check.caretPlacePx(before)).toBe(5000 * WIDTH);
    expect([measured, host.childElementCount]).toEqual([[5001, 5000, 5000], 0]);
  });

  it("AT-JWC-52 should keep using the textarea after forgetting measurements in the existing editor", () => {
    const before = line(5000);
    const check = new CaretGapMeter(host);
    browser.divWider = 8;
    expect(check.caretPlacePx(before)).toBe(5000 * WIDTH);

    measured = [];
    browser.divWider = 0;
    check.forgetMeasures();
    expect(check.caretPlacePx(before)).toBe(5000 * WIDTH);
    expect(measured).toEqual([5000]);
  });

  it("AT-CSO-10 should give from linesOver the lines longer than the length, in order, the last one without a line feed too", () => {
    expect(linesOver("abc\nab\n\nabcd", 2)).toEqual(["abc", "abcd"]);
    expect(linesOver("", 0)).toEqual([]);
  });
});
