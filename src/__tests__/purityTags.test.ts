import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join, relative, resolve } from "node:path";
import { checkPuritySource, purePartsOf } from "./helpers/purityCheck.ts";
import { listFiles } from "./helpers/listFiles.ts";

const here = dirname(fileURLToPath(import.meta.url));
const srcJs = resolve(here, "../js");
const repoRoot = resolve(here, "../..");
const selfRel = relative(repoRoot, fileURLToPath(import.meta.url)).replace(/\\/g, "/");

// Spec: AT-PUR-03.
// Why: The renamed values pass, and the old values and near misses fail.
const AT_PUR_03_CASES = [
  ["semi-pure-immutable", true],
  ["semi-pure-mutable", true],
  ["semi-pure-a", false],
  ["semi-pure-b", false],
  ["semi-pure-ab", false],
  ["semi-pure-", false],
  ["semi-pure-immutable-x", false],
  ["pure", true],
  ["non-pure", true],
  ["impure", false],
];

// Why: An old value is "semi-pure-" + "a" or "b" as a whole token (AT-PUR-04).
const OLD_VALUE = /semi-pure-[ab](?![a-z-])/;

// Spec: AT-PUR-05.
// Why: The ledger tells for each of these why it stays (RVF-87, RVF-88).
const PURE_NEIGHBORS = {
  "brotli.ts": ["brotliDecode"],
  "classes/BlockEditController.ts": ["BlockEditController._createGuardEvaluator", "moveCellTransition"],
  "classes/KeyboardShortcuts.ts": ["KeyboardShortcuts._changePress"],
  "formulaLimits.ts": ["limitedMacros"],
  "formulaPath.ts": ["readPath"],
  "glyphFont.ts": ["readCharacters", "readDirectory", "readGlyphs", "readOutlines"],
  "lazy/diagramMath.ts": ["DiagramMath.plugin", "boxOfShapes", "fragmentsOf"],
};

// Summary: The text shall be a non-pure function that stands beside the others.
const NON_PURE = "/** @purity non-pure */\nfunction z() {}";

/** Summary: The function shall list the paths git tracks, relative to the repository root, with "/" separators. */
function listTracked() {
  const out = execFileSync("git", ["ls-files", "-z"], { cwd: repoRoot, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  return out.split("\0").filter(Boolean);
}

/**
 * Summary: The function shall blank the AT-PUR-03 table in this file's text, so that its old values do not count.
 * Why: The table's newlines stay, so later line numbers stay true.
 */
function withoutAtPur03Table(text: string) {
  const begin = text.indexOf("const AT_PUR_03_CASES = [");
  const end = text.indexOf("];", begin);
  if (begin < 0 || end < 0) return text;
  const table = text.slice(begin, end + 2).replace(/[^\n]/g, "");
  return text.slice(0, begin) + table + text.slice(end + 2);
}

/**
 * Summary: The function shall return the 1-based line numbers that hold an old value.
 * @param isSelf - true for this file (its AT-PUR-03 table does not count)
 */
function oldValueLines(text: string, isSelf: boolean) {
  const body = isSelf ? withoutAtPur03Table(text) : text;
  const lines: number[] = [];
  body.split("\n").forEach((line, i) => {
    if (OLD_VALUE.test(line)) lines.push(i + 1);
  });
  return lines;
}

describe("@purity tags (CON-15, R7 `@purity` Tag, spec 5.16.2)", () => {
  it("AT-PUR-01 should find exactly one valid @purity tag on every function and method in src/js, tools and vite.config.js", () => {
    let total = 0;
    let tagged = 0;
    const violations = [];
    const product = [...listFiles(srcJs, /\.ts$/), ...listFiles(resolve(repoRoot, "tools"), /\.mjs$/), resolve(repoRoot, "vite.config.js")];
    for (const file of product) {
      const r = checkPuritySource(readFileSync(file, "utf8"));
      total += r.total;
      tagged += r.tagged;
      const rel = relative(repoRoot, file).replace(/\\/g, "/");
      for (const v of r.violations) violations.push(`${rel}:${v.line} ${v.name}: ${v.reason}`);
    }
    const pct = total === 0 ? 100 : (tagged / total) * 100;
    console.log(`purity_tag_coverage_pct=${pct.toFixed(1)} (${tagged}/${total})`);
    expect(violations).toEqual([]);
    expect(total).toBeGreaterThan(0);
  });

  describe("AT-PUR-02 checker self-test", () => {
    const tag = (v: string) => `/**\n * Doc.\n * @purity ${v}\n */\n`;

    it.each([
      ["function declaration", `${tag("pure")}function f() { return 1; }`],
      ["exported function", `${tag("pure")}export function f() { return 1; }`],
      ["block arrow in const", `${tag("non-pure")}const f = () => { g(); };`],
      ["inline callback, comment on the line before", `${tag("non-pure")}el.on("x", (e) => { g(e); });`],
      ["inline callback, comment right before", `el.on("x", /** @purity non-pure */ (e) => { g(e); });`],
      ["class members", `class A {\n${tag("non-pure")}constructor() { this.a = 1; }\n${tag("semi-pure-mutable")}get v() { return this.a; }\n${tag("non-pure")}set v(x) { this.a = x; }\n${tag("pure")}static s() { return 1; }\n}`],
      ["object method", `const o = {\n${tag("pure")}m() { return 1; },\n};`],
    ])("should pass %s", (_name, src) => {
      const r = checkPuritySource(src);
      expect(r.violations).toEqual([]);
      expect(r.tagged).toBe(r.total);
      expect(r.total).toBeGreaterThan(0);
    });

    it("should not count single-expression arrows", () => {
      expect(checkPuritySource("const f = (x) => x + 1;").total).toBe(0);
    });

    it("should count block arrows, getters, setters and constructors", () => {
      const src = "class A { constructor() {} get a() { return 1; } set a(v) {} }\nconst f = () => {};";
      const r = checkPuritySource(src);
      expect(r.total).toBe(4);
      expect(r.violations).toHaveLength(4);
    });

    it.each([
      ["missing tag", "/** Doc only. */\nfunction f() {}", "0 @purity tags"],
      ["two tags", "/**\n * @purity pure\n * @purity non-pure\n */\nfunction f() {}", "2 @purity tags"],
      ["invalid value", "/** @purity semi-pure */\nfunction f() {}", 'invalid value "semi-pure"'],
      ["no JSDoc", "function f() {}", "no JSDoc"],
      ["plain block comment", "/* @purity pure */\nfunction f() {}", "no JSDoc"],
      ["comment belongs to an earlier statement", "/** @purity pure */\nconst a = 1;\nfunction f() {}", "no JSDoc"],
      ["outer method tag does not cover an inner callback", `${tag("non-pure")}function f() { el.on("x", () => { g(); }); }`, "no JSDoc"],
    ])("should report %s", (_name, src, reason) => {
      const r = checkPuritySource(src);
      expect(r.violations.map((v) => v.reason)).toContain(reason);
    });
  });

  it.each(AT_PUR_03_CASES)("AT-PUR-03 should compare the value as a whole token: %s -> %s", (value, ok) => {
    const r = checkPuritySource(`/** @purity ${value} */\nfunction f() {}`);
    expect(r.violations.length === 0).toBe(ok);
  });

  it("AT-PUR-05a should find no pure part beside a non-pure one in src/js but the small arrows and the parts of the table (5.16.2)", () => {
    const all = listFiles(srcJs, /\.ts$/).flatMap((path) => {
      const file = relative(srcJs, path).replace(/\\/g, "/");
      return purePartsOf(readFileSync(path, "utf8").replace(/\r\n/g, "\n")).map((part) => ({ ...part, file }));
    });
    const [arrows, others] = [true, false].map((isSmall) => all.filter((part) => part.isBesideNonPure && part.isSmallArrow === isSmall));
    const files = [...new Set(others.map(({ file }) => file))];
    expect(Object.fromEntries(files.map((file) => [file, others.filter((part) => part.file === file).map(({ name }) => name).sort()]))).toEqual(PURE_NEIGHBORS);
    console.log(`small_pure_arrows=${arrows.length} files=${new Set(arrows.map(({ file }) => file)).size}`);
    expect(arrows.filter((arrow) => all.some((part) => part !== arrow && part.code === arrow.code)).map(({ file, name }) => `${file} ${name}`)).toEqual([]);
  });

  it.each([
    ["nothing non-pure", "/** @purity pure */\nfunction a() {}\nconst b = () => 1;", []],
    ["a function", `/** @purity pure */\nexport function a() {}\n${NON_PURE}`, [["a", false]]],
    ["a small arrow", `const a = () => 1;\n${NON_PURE}`, [["a", true]]],
    ["an arrow with a type", `const a = ((n) => n) as unknown as (n: number) => number;\n${NON_PURE}`, [["a", true]]],
    ["an exported arrow", `export const a = () => 1;\n${NON_PURE}`, [["a", false]]],
    ["an arrow in an export list", `const a = () => 1;\nexport { a };\n${NON_PURE}`, [["a", false]]],
    ["an arrow that is the default export by its name", `const a = () => 1;\nexport default a;\n${NON_PURE}`, [["a", false]]],
    ["an arrow that is the default export", `export default () => 1;\n${NON_PURE}`, [["default", false]]],
    ["a long arrow", `/** @purity pure */\nconst a = () => {\n  1;\n  2;\n  3;\n  return 4;\n};\n${NON_PURE}`, [["a", false]]],
    ["the functions of a table", `const T = Object.freeze({ a: () => 1, /** @purity pure */\nb() { return 1; }, /** @purity non-pure */\nc() {} });`, [["T.a", true], ["T.b", false]]],
    ["the functions of an exported table", `export const T = [() => 1];\n${NON_PURE}`, [["T.0", false]]],
    ["a non-pure function in a table", "const a = () => 1;\nconst T = {\n  /** @purity non-pure */\n  z: () => {},\n};", [["a", true]]],
    ["a method of a class with a non-pure method", "class A {\n  /** @purity pure */\n  a() {}\n  /** @purity non-pure */\n  z() {}\n}", [["A.a", false]]],
    ["a method of a class with a non-pure constructor", "class A {\n  /** @purity non-pure */\n  constructor() {}\n  /** @purity pure */\n  a() {}\n}", [["A.a", false]]],
    ["a function in a static field", "class A {\n  static a = () => 1;\n  /** @purity non-pure */\n  z() {}\n}", [["A.a", false]]],
    ["a method of a class with nothing non-pure", `class A {\n  /** @purity pure */\n  a() {}\n}\n${NON_PURE}`, []],
  ])("AT-PUR-05b should find what stands beside a non-pure part: %s", (_name, src, found) => {
    const parts = purePartsOf(src).filter((part) => part.isBesideNonPure);
    expect(parts.map(({ name, isSmallArrow }) => [name, isSmallArrow])).toEqual(found);
  });

  it("AT-PUR-05c should give a function and an arrow with the same work the same code", () => {
    const [a, b, c] = purePartsOf("/** @purity pure */\nfunction a(n: number) {\n  return n + 1;\n}\nconst b = (n: number) => n + 1;\nconst c = (n: number) => n + 2;");
    expect([a.code === b.code, a.code === c.code]).toEqual([true, false]);
  });

  it("AT-PUR-04a should find no old purity value in any tracked text file", () => {
    const hits = [];
    for (const rel of listTracked()) {
      const bytes = readFileSync(join(repoRoot, rel));
      if (bytes.includes(0)) continue;
      for (const line of oldValueLines(bytes.toString("latin1"), rel === selfRel)) hits.push(`${rel}:${line}`);
    }
    expect(hits).toEqual([]);
  });

  it("AT-PUR-04b should report an old value after the AT-PUR-03 table at its real line", () => {
    const old = "semi-pure-" + "a";
    const text = [
      "// line 1",
      "const AT_PUR_03_CASES = [",
      `  ["${old}", false],`,
      '  ["pure", true],',
      "];",
      `/** @purity ${old} */`,
    ].join("\r\n");
    expect(oldValueLines(text, true)).toEqual([6]);
    expect(oldValueLines(text, false)).toEqual([3, 6]);
  });
});
