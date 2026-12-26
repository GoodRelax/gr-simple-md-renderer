// Spec: 5.28.2 (2), INV-135 (2).

import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isMonotoneMeasurer } from "@mermaid-js/core/text";
import { countingMeasurer } from "../js/countingMeasurer.ts";
import { LONGEST_LABEL, MOST_TEXT, countText, resetText, shortId } from "../js/mermaidRepairs.ts";
import { fontSearchCost } from "../js/rareScripts.ts";
import { REPAIRED_FILES, mermaidRepairs, repaired } from "../../tools/mermaidRepairs.mjs";

const TOO_MUCH_TEXT = "This diagram has too much text to draw.";
const TOO_LONG_LABEL = `A label of this diagram, or the path to one of its values, is longer than the limit of ${LONGEST_LABEL} characters.`;
const FONT = { family: "a", size: 10, weight: 400 };
const PLAIN_MEASURER = { id: "x", width: (text: string) => text.length, metrics: () => ({ ascent: 1, descent: 1, lineHeight: 2 }) };
const PACKAGES = resolve(import.meta.dirname, "../../node_modules");
const readPackage = (file: string) => readFileSync(`${PACKAGES}/${file}`, "utf8");
type Hook = (...args: unknown[]) => unknown;
/** Summary: The function shall return the hooks of the plugin of the build, called as Vite calls them. */
function hooksOf() {
  const { buildStart, transform, buildEnd } = mermaidRepairs() as unknown as Record<string, Hook>;
  const context = { error: (message: string) => expect.fail(message) };
  return { start: () => buildStart.call(context), transform: (code: string, id: string) => transform.call(context, code, id), end: () => buildEnd.call(context) };
}

describe("AT-MRP the repairs of mermaid (5.28.2 (2), INV-135 (2))", () => {
  it("AT-MRP-01 should keep an id of 1,000 characters, and shorten a longer one to about that length, always in the same way", () => {
    const kept = "a".repeat(1000);
    expect(shortId(kept)).toBe(kept);
    const long = `${"a".repeat(30_000)}/b`;
    expect(shortId(long).length).toBeLessThan(1000);
    expect([shortId(long), shortId(`${long}c`), shortId(long)]).toEqual([shortId(long), expect.not.stringMatching(shortId(long)), shortId(long)]);
  });

  it("AT-MRP-02 should give 10,000 ids that differ only behind the part that is kept, or only between its two ends, 10,000 short ids", () => {
    const [head, tail] = ["a".repeat(900), "b".repeat(200)];
    const numbers = Array.from({ length: 10_000 }, (_, i) => String(i).padStart(5, "0"));
    expect(new Set(numbers.map((n) => shortId(`${head}${n}${tail}`))).size).toBe(10_000);
    expect(new Set(numbers.map((n) => shortId(`${head}${tail}${n}`))).size).toBe(10_000);
  });

  it("AT-MRP-03 should not cut a character of two units in two", () => {
    for (const [start, end] of [["", ""], ["a", ""], ["", "a"]]) expect(() => encodeURIComponent(shortId(start + "\u{1f600}".repeat(1000) + end))).not.toThrow(); // Why: It throws for a half of such a character.
  });

  it("AT-MRP-04 should count a text that is measured as half of one that is laid out, and refuse a drawing above the limit and a text above that of one label", () => {
    const width = vi.fn((text: string) => text.length);
    const plain = { ...PLAIN_MEASURER, width };
    const measurer = countingMeasurer(plain);
    expect(countingMeasurer(plain)).toBe(measurer);
    expect([measurer.id, measurer.metrics(FONT).lineHeight, measurer.width("abc", FONT, 0), isMonotoneMeasurer(measurer)]).toEqual(["x", 2, 3, true]);
    resetText();
    for (const _ of Array((MOST_TEXT - 1000) / 1000)) countText("a".repeat(1000));
    countText("a".repeat(990));
    measurer.width("a".repeat(19), FONT, 0);
    expect(() => measurer.width("a".repeat(4), FONT, 0)).toThrow(TOO_MUCH_TEXT);
    resetText();
    expect(() => countText("a".repeat(LONGEST_LABEL))).not.toThrow();
    expect(() => countText("a".repeat(LONGEST_LABEL + 1))).toThrow(TOO_LONG_LABEL);
    expect(() => measurer.width("a".repeat(LONGEST_LABEL + 1), FONT, 0)).toThrow(TOO_LONG_LABEL);
  });

  it("AT-MRP-08 should measure large letters as 100 px, and count each rare part of a measured text", () => {
    const sizes: number[] = [];
    const measurer = countingMeasurer({ ...PLAIN_MEASURER, width: (text, { size }) => sizes.push(size) && text.length, metrics: ({ size }) => ({ ascent: size, descent: 1, lineHeight: 2 }) });
    resetText();
    measurer.width("abc", { ...FONT, size: 500 }, 0);
    expect([...sizes, measurer.metrics({ ...FONT, size: 500 }).ascent]).toEqual([100, 100]);
    const most = Math.floor(MOST_TEXT / (fontSearchCost("\u1b05") + 0.5));
    for (const letter of Array(most).fill("\u1b05")) measurer.width(letter, FONT, 0);
    expect(() => measurer.width("\u1b05", FONT, 0)).toThrow(TOO_MUCH_TEXT);
    resetText();
  });

  it.each([
    ["words", "abc ", 1],
    ["Hebrew letters", "\u05d0 ", 1],
    ["one word", "d", 1],
    ["letters with marks", "e\u0301\u0323", 3],
    ["emoji of two units", "\u{1f600}", 2],
    ["families of emoji", "\u{1f468}\u200d\u{1f467}", 5],
  ])("AT-MRP-07 should measure a text of more than 500 characters in parts, and cut none of these: %s", (_name, piece, length) => {
    const measured: string[] = [];
    const measurer = countingMeasurer({ ...PLAIN_MEASURER, width: (text) => measured.push(text) && text.length });
    resetText();
    const [short, long] = [piece.repeat(500).slice(0, 500), piece.repeat(Math.floor(LONGEST_LABEL / piece.length))];
    expect(measurer.width(short, FONT, 0)).toBe(500);
    expect(measured).toEqual([short]);
    expect(measurer.width(long, FONT, 0)).toBe(long.length);
    const parts = measured.slice(1);
    expect(parts.join("")).toBe(long);
    expect(Math.max(...parts.map((part) => [...part].length))).toBeLessThanOrEqual(500);
    expect(parts.map((part) => part.length % length)).toEqual(parts.map(() => 0));
    if (piece.endsWith(" ")) expect(parts.slice(1).map((part) => part[0])).toEqual(parts.slice(1).map(() => " "));
  });

  it.each(REPAIRED_FILES)("AT-MRP-05 should find every text to change in the installed %s, and stop when one is gone", (file) => {
    const code = readPackage(file);
    const whole = repaired(code, `/node_modules/${file}`, () => "x");
    expect(whole).toMatch(/^import \{ (?:shortId|countText, startLabel|countingMeasurer) \} from "x"; /);
    expect(whole?.split("\n")).toHaveLength(code.split("\n").length);
    expect(() => repaired(whole as string, `/node_modules/${file}`, () => "x")).toThrow(/^mermaid-repairs: .* does not hold this text once/);
  });

  it("AT-MRP-06 should stop the build and the dev server when a text or a file of mermaid is gone, and leave the other files alone", () => {
    const { start, transform, end } = hooksOf();
    start();
    expect(transform("a", "/node_modules/marked/a.js")).toBeNull();
    expect(() => transform("a", `C:\\p\\node_modules\\${REPAIRED_FILES[0].replaceAll("/", "\\")}`)).toThrow(/^mermaid-repairs:/);
    for (const file of REPAIRED_FILES.slice(1)) transform(readPackage(file), `/node_modules/${file}`);
    expect(end).toThrow(`mermaid has no file ${REPAIRED_FILES[0]} any more`);
    transform(readPackage(REPAIRED_FILES[0]), `/node_modules/${REPAIRED_FILES[0]}`);
    expect(end).not.toThrow();
  });
});
