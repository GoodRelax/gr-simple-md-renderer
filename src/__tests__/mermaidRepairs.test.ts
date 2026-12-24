// Spec: 5.28.2 (2), INV-135 (2).

import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { keptLabel, shortId } from "../js/mermaidRepairs.ts";
import { REPAIRED_FILES, mermaidRepairs, repaired } from "../../tools/mermaidRepairs.mjs";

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

  it("AT-MRP-04 should lay a label out once for each width, but again when it holds a formula", () => {
    const labelOf = (kind?: string) => ({ text: { lines: [[{ kind }]] } });
    const [words, formula] = [{}, {}];
    const fit = vi.fn((source: object, _width: number) => labelOf(source === formula ? "box" : undefined));
    for (const width of [10, 10, 20]) keptLabel(fit, words, width);
    expect(fit).toHaveBeenCalledTimes(2);
    for (const width of [10, 10]) keptLabel(fit, formula, width);
    expect(fit).toHaveBeenCalledTimes(4);
  });

  it.each(REPAIRED_FILES)("AT-MRP-05 should find every text to change in the installed %s, and stop when one is gone", (file) => {
    const code = readPackage(file);
    const whole = repaired(code, `/node_modules/${file}`, "x");
    expect(whole).toMatch(/^import \{ (?:shortId|keptLabel) \} from "x"; /);
    expect(whole?.split("\n")).toHaveLength(code.split("\n").length);
    expect(() => repaired(whole as string, `/node_modules/${file}`, "x")).toThrow(/^mermaid-repairs: .* does not hold this text once/);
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
