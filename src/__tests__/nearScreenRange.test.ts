import { describe, expect, it, vi } from "vitest";
import { changedLineStarts, jsonSpacingPx, lineAt, lineEnd, lineStarts, nearScreenRange, recordedLinePositions } from "../js/nearScreenRange.ts";
import { textChange } from "../js/textChanges.ts";
import { CONFIG } from "../js/config.ts";

// Spec: INV-148, AT-JWC.

describe("AT-JWC recorded positions (INV-148)", () => {
  it("AT-JWC-47 should include an empty final line and distinguish a feed from the start after it", () => {
    const text = "a\n\nbc\n";
    const starts = lineStarts(text);
    expect(starts).toEqual([0, 2, 3, 6]);
    expect([0, 1, 2, 3, 4, 5, 6].map((at) => lineAt(starts, at))).toEqual([0, 0, 1, 2, 2, 2, 3]);
    expect(starts.map((start, line) => text.slice(start, lineEnd(starts, line, text.length)))).toEqual(["a", "", "bc", ""]);
  });

  it("AT-JWC-48 should update the line index across edits at both ends and across multiple lines", () => {
    let text = "first\nsecond\nthird\n";
    let starts = lineStarts(text);
    for (const next of ["\n" + text, "a\nb\nc", "a\nx\n\ny\nc", "a\nx\n\ny", "a\n", "", "\n\n", "word"]) {
      starts = changedLineStarts(starts, textChange(text, next));
      expect(starts).toEqual(lineStarts(next));
      text = next;
    }
  });

  it("AT-JWC-49 should update an index with more inserted lines than a function call can take as arguments", () => {
    const inserted = "x\n".repeat(100000);
    const next = changedLineStarts([0, 2], { at: 2, removed: "", inserted });
    expect(next).toHaveLength(100002);
    expect(next.at(-1)).toBe(200002);
  });

  it.each([
    [-100, -1, 0, 0],
    [-1, 10, 0, 1],
    [10, 30, 1, 3],
    [11, 29, 1, 3],
    [30, 100, 3, 4],
    [40, 100, 4, 4],
  ])("AT-JWC-50 should find the half-open interval from %i to %i", (low, high, start, end) => {
    expect(nearScreenRange(4, (index) => index * 10, low, high)).toEqual({ start, end });
  });

  it("AT-JWC-17 should search recorded piece positions without reading every piece", () => {
    const at = vi.fn((index: number) => index * 4096);
    expect(nearScreenRange(100000, at, 4096 * 70000 + 1, 4096 * 70003)).toEqual({ start: 70000, end: 70003 });
    expect(at.mock.calls.length).toBeLessThan(40);
  });

  it.each([0.75, 1, 1.1, 1.15, 1.25, 1.5, 1.75, 2])("AT-JWC-18 should fit changing rounding steps at scale %s through line 100000", (scale) => {
    const measured = (line: number) => line * 20.75 + Math.max(0, line - 13000) * -0.02 + Math.max(0, line - 55000) * 0.03125;
    const read = vi.fn(measured);
    const positions = recordedLinePositions(100000, 20.7506, scale, read);
    for (const line of [0, 1, 63, 64, 12999, 13000, 13001, 25000, 54999, 55000, 55001, 90000, 99998, 99999]) {
      expect(Math.abs(positions.top(line) - measured(line)) * scale).toBeLessThanOrEqual(2);
    }
    const before = read.mock.calls.length;
    positions.top(99998);
    positions.top(13001);
    expect(read.mock.calls.length).toBe(before);
    expect(before).toBeLessThan(1000);
  });

  it("AT-JWC-19 should find the last line by measured height even with a large accumulated difference", () => {
    const positions = recordedLinePositions(100000, 20.7506, 1, (line) => line * 20.733);
    const last = 99999 * 20.733;
    expect(positions.near(last + 1, last + 200)).toEqual({ start: 99999, end: 100000 });
    expect(positions.top(99999)).toBeCloseTo(last, 6);
  });

  it("AT-JWC-20 should bound a correction by the configured share and choose a representable step", () => {
    const { charWidthStepPx, jsonMaxWidthChange } = CONFIG.codeEdit;
    for (const length of [130000, 131072, 160000, 350000]) {
      for (const scale of [0.75, 1, 1.1, 1.5, 2]) {
        const width = 7.83;
        const correction = jsonSpacingPx(width, scale, length, charWidthStepPx, jsonMaxWidthChange);
        if (correction === null) continue;
        const step = Math.max(charWidthStepPx, 2 ** Math.ceil(Math.log2(width * scale * length / 2 ** 24)));
        expect(Math.abs(correction)).toBeLessThanOrEqual(width * 0.025);
        const steps = (width + correction) * scale / step;
        expect(steps).toBeCloseTo(Math.round(steps), 8);
      }
    }
    expect(jsonSpacingPx(7.83, 1, 160000, charWidthStepPx, jsonMaxWidthChange)).not.toBeNull();
    expect(jsonSpacingPx(7.4, 1, 5242880, charWidthStepPx, jsonMaxWidthChange)).toBeNull();
    expect(jsonSpacingPx(0, 1, 130000, charWidthStepPx, jsonMaxWidthChange)).toBeNull();
  });
});
