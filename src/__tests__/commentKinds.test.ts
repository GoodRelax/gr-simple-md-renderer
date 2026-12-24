// @vitest-environment node
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, relative, resolve } from "node:path";
import { parseAst } from "vite";
import { checkPuritySource } from "./helpers/purityCheck.ts";
import { listFiles } from "./helpers/listFiles.ts";
import {
  COMMENT_ITEMS,
  citedIds,
  collectSpecIds,
  filesOfOpenItems,
  commentLines,
  countByFile,
  countSentences,
  extractComments,
  judgeComment,
  judgeOpenItemMark,
  openItemMarksIn,
  literalRanges,
  lowerBaseline,
  maskRanges,
  planBaseline,
  ratchetFalls,
  ratchetRises,
  segmentsOf,
  specIdExists,
} from "./helpers/commentCheck.ts";

// Spec: 5.16.3, AT-CMT-01, AT-CMT-02, AT-CMT-03, AT-CMT-04, AT-CMT-05, AT-CMT-06, AT-CMT-07, AT-CMT-08, AT-CMT-09, AT-CMT-10, AT-CMT-11, AT-CMT-12.

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../..");
const BASELINE_PATH = resolve(here, "fixtures/commentBaseline.json");
const SPEC_FILES = ["grsmd_gen2_spec_ja.md", "gen2_prerelease_test_spec_ja.md", "grsmd_launcher_spec_en.md"];
const SCOPE_DIRS = ["src", "tools", "e2e"];
// Why: A generated file follows its generator, as in the R7 exclusion table.
const EXCLUDED = new Set(["src/js/fileTypes.ts", "src/js/uiTexts.ts"]);

/** @returns the comments of one source */
function commentsOf(src: string): { line: number; text: string }[] {
  return extractComments(maskRanges(src, literalRanges(parseAst(src, { lang: "ts" }))));
}

/**
 * Summary: The function shall return the comment violations of one source, with the
 * @purity violations of AT-PUR-01 when the file is product code.
 * @param isProduct - true for a file under src/js
 */
function scanSource(
  src: string,
  known: ReturnType<typeof collectSpecIds>,
  isProduct: boolean,
): { line: number; item: string; reason: string }[] {
  const out = [];
  for (const comment of commentsOf(src)) {
    for (const v of judgeComment(comment.text, known)) out.push({ line: comment.line, ...v });
  }
  if (isProduct) {
    for (const v of checkPuritySource(src).violations) out.push({ line: v.line, item: "purity", reason: `${v.name}: ${v.reason}` });
  }
  return out;
}

const known = collectSpecIds(SPEC_FILES.map((name) => readFileSync(resolve(repoRoot, "spec", name), "utf8")));
const KNOWN_FIXTURE = collectSpecIds([
  "| INV-78 | UTF-8 |\n### PRT-U07: y\n#### 5.14.3 z\n**11-c a**\n| AT-PUR | b | c | d | 01-04 |\n",
]);
const items = (text: string) => judgeComment(text, KNOWN_FIXTURE).map((v) => v.item);

describe("Comment lint (R3 Comments, spec 5.16.3)", () => {
  describe("AT-CMT-01 R3 Comments (Kinds): a comment starts with a kind on its first content line", () => {
    it.each([
      ["Why", "// Why: The API allows 10 calls per second."],
      ["Spec", "// Spec: INV-78."],
      ["Section", "// Section: rendering"],
      ["Consistency", "// Consistency: the document"],
      ["Unimplemented", "// Unimplemented: OPI-1"],
      ["Provisional", "// Provisional: OPI-1"],
      ["kind on the line after the JSDoc opener, continuation without a kind", "/**\n * Why: The first line\n * goes on here.\n */"],
      ["JSDoc with tags only", "/**\n * Spec: INV-78.\n * @param {number} pos\n * @purity non-pure\n */"],
      ["JSDoc that starts with a tag", "/** @type {number} */"],
      ["JSDoc typedef", "/** @typedef {object} Foo */"],
      ["JSDoc template", "/**\n * @template T\n * @param {T} value\n */"],
      ["continuation lines", "// Why: The first line\n// goes on here."],
      ["tool directive", "// @vitest-environment node"],
      ["tool directive and a kind on the next line", "// @vitest-environment node\n// Why: The test reads files."],
      ["empty line comment", "//"],
      ["empty block comment", "/**/"],
      ["empty JSDoc", "/** */"],
    ])("should pass %s", (_name, text) => {
      expect(items(text)).not.toContain("kind");
    });

    it.each([
      ["plain sentence", "// add tax"],
      ["lower-case kind", "// why: no reason"],
      ["kind without colon", "// Spec INV-78"],
      ["JSDoc description first", "/**\n * Doc.\n * @purity pure\n */"],
      ["unlisted JSDoc tag", "/** @see Foo */"],
      ["tag-like prefix of a kind", "/** @types {number} */"],
      ["hyphen after a tag", "// @type-ish thing"],
      ["hyphen after @purity", "/** @purity-x pure */"],
      ["hyphen after a tool directive", "// @vitest-environment-x node"],
      ["tool directive and plain words on the next line", "// @vitest-environment node\n// plain words"],
      ["section rule", "// ---- regular expressions ----"],
      ["kind only on a later line of a // comment", "// The first line\n// Why: goes on here."],
      ["kind only on a later line of a JSDoc", "/**\n * The first line.\n * Why: goes on here.\n */"],
    ])("should report %s", (_name, text) => {
      expect(items(text)).toContain("kind");
    });
  });

  describe("AT-CMT-02 R3 Comments (Kinds): a comment is English, read as ASCII", () => {
    // Why: The test file stays ASCII (AT-STA-20), so the code builds the e-acute character.
    const eAcute = String.fromCharCode(0xe9);

    it("should pass an ASCII comment", () => {
      expect(items("// Why: plain ASCII text.")).not.toContain("english");
    });

    it("should report a character outside ASCII", () => {
      expect(items(`// Why: caf${eAcute} text.`)).toContain("english");
    });

    it("should report a character outside ASCII on the line after a tool directive", () => {
      expect(items(`// @vitest-environment node\n// Why: caf${eAcute}.`)).toContain("english");
    });
  });

  describe("AT-CMT-03 R3 Comments (Spec): every cited ID exists in the three spec files", () => {
    it("should collect spec IDs, section numbers and AT families, and no other hyphenated words", () => {
      expect([...KNOWN_FIXTURE.ids].sort()).toEqual(["AT-PUR", "INV-78", "PRT-U07"]);
      expect([...KNOWN_FIXTURE.sections].sort()).toEqual(["11-c", "5.14.3"]);
      expect([...KNOWN_FIXTURE.atFamilies]).toEqual(["AT-PUR"]);
    });

    it("should read spec IDs and section numbers but not versions, code spans or other hyphenated words", () => {
      expect(citedIds("INV-78, 5.14.3 and 11-c; v2.51 `FS-99` UTF-8 SHA-256 XINV-1.")).toEqual(["INV-78", "5.14.3", "11-c"]);
    });

    it("should accept an AT ID whose family the AT table lists", () => {
      expect(specIdExists("AT-PUR-03", KNOWN_FIXTURE)).toBe(true);
      expect(specIdExists("AT-XYZ-03", KNOWN_FIXTURE)).toBe(false);
    });

    it.each([
      ["requirement ID", "// Spec: INV-78."],
      ["test spec ID", "// Spec: PRT-U07."],
      ["section numbers", "// Spec: 5.14.3 and 11-c."],
      ["AT ID by family", "// Spec: AT-PUR-04."],
    ])("should pass %s", (_name, text) => {
      expect(items(text)).not.toContain("spec-id");
    });

    it.each([
      ["unknown ID", "// Spec: INV-9999."],
      ["unknown section", "// Spec: 9.99.9."],
      ["no ID", "// Spec: the search panel."],
      ["a word the spec holds but no spec ID", "// Spec: UTF-8."],
      ["other hyphenated words", "// Spec: SHA-256, BSD-3-Clause."],
      ["a ruling mark", "// Spec: D40."],
    ])("should report %s", (_name, text) => {
      expect(items(text)).toContain("spec-id");
    });

    it("should find in the real spec files the IDs that the comments cite today", () => {
      expect(specIdExists("INV-78", known)).toBe(true);
      expect(specIdExists("PRT-U07", known)).toBe(true);
      expect(specIdExists("AT-PUR-01", known)).toBe(true);
      expect(specIdExists("5.16.2", known)).toBe(true);
      expect(specIdExists("11-c", known)).toBe(true);
      expect(specIdExists("UTF-8", known)).toBe(false);
    });
  });

  describe("AT-CMT-04 R3 Comments (Summary): at most 3 sentences, and 2 or more need Temporary", () => {
    it("should count sentences without breaking at dots inside words, numbers, code, quotes or e.g.", () => {
      expect(countSentences("When x is 1.5, f shall read main.ts, e.g. a file.")).toBe(1);
      expect(countSentences("When a, f shall b. If c, then f shall d! Is e?")).toBe(3);
      expect(countSentences("f shall return `a. b. c.` here")).toBe(1);
      expect(countSentences('f shall accept nested marks ("- > $$", "1. - $$").')).toBe(1);
    });

    it.each([
      ["one sentence", "// Summary: When the file exists, f shall return it."],
      ["three sentences with Temporary", "// Summary: When a, f shall b.\n// If c, then f shall d.\n// If e, then f shall g.\n// Temporary: The summary is long. Until: The spec holds it."],
    ])("should pass %s", (_name, text) => {
      expect(items(text)).not.toContain("summary");
    });

    it.each([
      ["two sentences without Temporary", "// Summary: When a, f shall b. If c, then f shall d."],
      ["four sentences", "// Summary: A. B. C. D.\n// Temporary: Long. Until: Split."],
    ])("should report %s", (_name, text) => {
      expect(items(text)).toContain("summary");
    });
  });

  describe("AT-CMT-05 R3 Comments (Temporary): Temporary holds Until:", () => {
    it("should pass a Temporary with Until:", () => {
      expect(items("// Temporary: The cache is off. Until: The spec defines it.")).not.toContain("temporary");
    });

    it.each([
      ["no Until", "// Temporary: The cache is off."],
      ["empty Until", "// Temporary: The cache is off. Until:"],
    ])("should report %s", (_name, text) => {
      expect(items(text)).toContain("temporary");
    });
  });

  describe("AT-CMT-06 R7 `@purity` Tag: the lint reuses the AT-PUR-01 checker for src/js", () => {
    it("should pass a tagged function in product code", () => {
      const src = "/**\n * Spec: INV-78.\n * @purity pure\n */\nexport function f() { return 1; }\n";
      expect(scanSource(src, KNOWN_FIXTURE, true)).toEqual([]);
    });

    it("should report a function without a tag in product code, and not in test code", () => {
      const src = "/** Spec: INV-78. */\nexport function f() { return 1; }\n";
      expect(scanSource(src, KNOWN_FIXTURE, true).map((v) => v.item)).toEqual(["purity"]);
      expect(scanSource(src, KNOWN_FIXTURE, false)).toEqual([]);
    });
  });

  describe("AT-CMT-07 the extractor masks literals and joins adjacent // lines", () => {
    it("should skip // and /* inside strings, templates and regex literals", () => {
      const src = 'const a = "x // y";\nconst b = `p /* q ${a} r`;\nconst c = /\\/\\/*/g;\n';
      expect(commentsOf(src)).toEqual([]);
    });

    it("should keep a comment inside a template expression", () => {
      const src = "const a = `p ${/* Why: here */ 1} q`;\n";
      expect(commentsOf(src)).toEqual([{ line: 1, text: "/* Why: here */" }]);
    });

    it("should skip the hashbang line, also when it holds //", () => {
      const src = "#!/usr/bin/env -S node --x=//y\n// Why: here\nexport const a = 1;\n";
      expect(commentsOf(src)).toEqual([{ line: 2, text: "// Why: here" }]);
      expect(extractComments("#!/usr/bin/env node //x")).toEqual([]);
    });

    it("should join own-line // comments on adjacent lines and keep line numbers", () => {
      const src = "/**\n * Spec: INV-78.\n */\nconst a = 1; // Why: trailing\n// Why: one\n//   two\n\n// Why: three\n";
      expect(commentsOf(src)).toEqual([
        { line: 1, text: "/**\n * Spec: INV-78.\n */" },
        { line: 4, text: "// Why: trailing" },
        { line: 5, text: "// Why: one\n//   two" },
        { line: 8, text: "// Why: three" },
      ]);
    });

    it("should read the body lines and kind segments of a comment", () => {
      expect(commentLines("/**\n * Spec: INV-78.\n * @purity pure\n */")).toEqual(["Spec: INV-78.", "@purity pure"]);
      expect(commentLines("/**/")).toEqual([]);
      expect(segmentsOf(["Lead text", "Why: a", "b"])).toEqual({ lead: "Lead text", segments: [{ kind: "Why", text: "a b" }] });
      expect(segmentsOf(["Spec: INV-78. @purity pure"]).segments.map((s) => s.kind)).toEqual(["Spec", "@purity"]);
    });
  });

  describe("AT-CMT-08 the ratchet fails a rise and a fall, and its update only lowers", () => {
    const baseline = { "a.js": { kind: 3 }, "b.js": { "spec-id": 1 } };

    it("should pass equal counts", () => {
      expect(ratchetRises(baseline, { "a.js": { kind: 3 }, "b.js": { "spec-id": 1 } })).toEqual([]);
      expect(ratchetFalls(baseline, { "a.js": { kind: 3 }, "b.js": { "spec-id": 1 } })).toEqual([]);
    });

    it("should report a rise, a new item in a known file, and any violation in a new file", () => {
      expect(ratchetRises(baseline, { "a.js": { kind: 4, summary: 1 }, "new.js": { kind: 1 } })).toEqual([
        { file: "a.js", item: "kind", base: 3, now: 4 },
        { file: "a.js", item: "summary", base: 0, now: 1 },
        { file: "new.js", item: "kind", base: 0, now: 1 },
      ]);
    });

    it("should report a fall, also for a file with no violations left or a file that is gone", () => {
      expect(ratchetFalls(baseline, { "a.js": { kind: 2 } })).toEqual([
        { file: "a.js", item: "kind", base: 3, now: 2 },
        { file: "b.js", item: "spec-id", base: 1, now: 0 },
      ]);
    });

    it("should lower the counts and never raise them", () => {
      expect(lowerBaseline(baseline, { "a.js": { kind: 5 }, "b.js": { "spec-id": 0 }, "new.js": { kind: 2 } })).toEqual({ "a.js": { kind: 3 } });
      expect(lowerBaseline(baseline, { "a.js": { kind: 1 } })).toEqual({ "a.js": { kind: 1 } });
    });

    it("should lower an existing JSON on update and refuse to run without one", () => {
      expect(planBaseline("update", baseline, { "a.js": { kind: 1 } })).toEqual({ write: { "a.js": { kind: 1 } }, error: null });
      expect(planBaseline("update", null, { "a.js": { kind: 1 } }).write).toBeNull();
      expect(planBaseline("update", null, { "a.js": { kind: 1 } }).error).toMatch(/create/);
    });

    it("should name in the errors the environment variable that the caller gives", () => {
      expect(planBaseline("update", null, {}, "GRSMD_X").error).toMatch(/GRSMD_X=create/);
      expect(planBaseline("create", baseline, {}, "GRSMD_X").error).toMatch(/GRSMD_X=update/);
      expect(planBaseline("update", null, {}).error).toMatch(/GRSMD_COMMENT_BASELINE=create/);
    });

    it("should write the current counts on create only when no JSON exists", () => {
      expect(planBaseline("create", null, { "b.js": { kind: 2 }, "a.js": { kind: 1, summary: 0 } })).toEqual({ write: { "a.js": { kind: 1 }, "b.js": { kind: 2 } }, error: null });
      expect(planBaseline("create", baseline, { "a.js": { kind: 9 } }).write).toBeNull();
      expect(planBaseline("create", baseline, { "a.js": { kind: 9 } }).error).toMatch(/update/);
    });

    it("should write nothing without a mode", () => {
      expect(planBaseline(undefined, baseline, { "a.js": { kind: 9 } })).toEqual({ write: null, error: null });
      expect(planBaseline("", baseline, { "a.js": { kind: 9 } })).toEqual({ write: null, error: null });
    });

    it("should refuse a mode that is misspelled, and name the right ones", () => {
      expect(planBaseline("updte", baseline, {}, "GRSMD_X")).toEqual({ write: null, error: 'GRSMD_X takes update or create, not "updte"' });
    });

    it("should count violations per file and item", () => {
      expect(countByFile([{ file: "a.js", item: "kind" }, { file: "a.js", item: "kind" }, { file: "b.js", item: "english" }])).toEqual({
        "a.js": { kind: 2 },
        "b.js": { english: 1 },
      });
    });
  });

  describe("AT-CMT-10 R3 Comments (Unimplemented and Provisional): one open item ID that the open item list holds", () => {
    const LIST_FIXTURE = collectSpecIds([
      "| ID | Undecided point | Places searched |\n| --- | --- | --- |\n| OPI-1 | a | b |\n| OPI-2 | c | d |\n\nBasis: OPI-3 closed.\n| OPI-9 | not a list row |\n",
      // Why: The Japanese header of the upstream template, escaped to keep the file ASCII (AT-STA-20).
      "| ID | \u6c7a\u307e\u3063\u3066\u3044\u306a\u3044\u3053\u3068 | x |\n|:---|:---|:---|\n| OPI-4 | e | f |\n",
      "| **ID** | **Undecided point** | x |\n| --- | --- | --- |\n| **OPI-5** | g | h |\n",
      "```text\n| ID | Undecided point | x |\n| --- | --- | --- |\n| OPI-6 | an example in a code block | i |\n```\n",
    ]);
    const marks = (text: string) => judgeComment(text, LIST_FIXTURE).map((v) => v.item);

    it("should collect the IDs of the open item lists and every mentioned open item ID", () => {
      expect([...LIST_FIXTURE.openItems].sort()).toEqual(["OPI-1", "OPI-2", "OPI-4", "OPI-5"]);
      expect([...LIST_FIXTURE.openItemMentions].sort()).toEqual(["OPI-1", "OPI-2", "OPI-3", "OPI-4", "OPI-5", "OPI-6", "OPI-9"]);
    });

    it.each([
      ["Unimplemented", "// Unimplemented: OPI-1"],
      ["Provisional with a period", "// Provisional: OPI-4."],
      ["JSDoc", "/**\n * Provisional: OPI-2\n */"],
    ])("should pass %s", (_name, text) => {
      expect(marks(text)).toEqual([]);
    });

    it.each([
      ["no ID", "// Provisional: the order is by name", "open-item"],
      ["two IDs", "// Unimplemented: OPI-1, OPI-2", "open-item"],
      ["words beside the ID", "// Provisional: OPI-1 sorts by name", "open-item"],
      ["a period before the ID", "// Unimplemented: .OPI-1", "open-item"],
      ["periods after the ID", "// Unimplemented: OPI-1 . .", "open-item"],
      ["an ID that no spec mentions", "// Provisional: OPI-77", "open-item"],
      ["an ID gone from the list", "// Unimplemented: OPI-3", "closed-open-item"],
      ["an ID outside a list table", "// Provisional: OPI-9", "closed-open-item"],
    ])("should report %s", (_name, text, item) => {
      expect(marks(text)).toEqual([item]);
    });

    it("should fail any mark while the list is empty", () => {
      expect(judgeOpenItemMark("OPI-1", { openItems: new Set(), openItemMentions: new Set() }).map((v) => v.item)).toEqual(["open-item"]);
      expect(judgeOpenItemMark("OPI-1", {}).map((v) => v.item)).toEqual(["open-item"]);
    });

    it("should find the marks of files that are no JavaScript, and read only the kind at the start of a comment", () => {
      const text = ["/* Provisional: OPI-7 */", "  <!-- Unimplemented: OPI-1 -->", "# Provisional: OPI-2 by name", "/*", " * Provisional: OPI-4", " */", "a Provisional: OPI-5", "/* the size is Provisional: OPI-5 */"].join("\n");
      expect(openItemMarksIn(text)).toEqual([
        { line: 1, text: "OPI-7" },
        { line: 2, text: "OPI-1" },
        { line: 3, text: "OPI-2 by name" },
        { line: 5, text: "OPI-4" },
      ]);
    });

    it("should find a mark behind code and the mark of a provisional sentence, and judge both by the same rule", () => {
      const judged = (text: string, isMarkdown = false) => openItemMarksIn(text, { isMarkdown }).map((mark) => [mark.line, mark.text, judgeOpenItemMark(mark.text, LIST_FIXTURE).map((v) => v.item)]);
      // Why: The planted marks are in CSS behind a value, two in one line, and in HTML and PowerShell behind code.
      expect(judged(".a {\n  width: 28px; /* Provisional: OPI-99 */\n  height: 28px; /* Provisional: OPI-1 */\n}")).toEqual([[2, "OPI-99", ["open-item"]], [3, "OPI-1", []]]);
      expect(judged("a { b: 1; /* Provisional: OPI-1 */ c: 2; /* Unimplemented: OPI-3 */ }")).toEqual([[1, "OPI-1", []], [1, "OPI-3", ["closed-open-item"]]]);
      expect(judged("<p>a</p> <!-- Provisional: by name -->\n$a = 1 # Provisional: OPI-77\r\nconst a = 8; // Provisional: OPI-2 as b")).toEqual([
        [1, "by name", ["open-item"]],
        [2, "OPI-77", ["open-item"]],
        [3, "OPI-2 as b", ["open-item"]],
      ]);
      // Why: The Japanese mark is escaped to keep the file ASCII (AT-STA-20).
      const spec = ["| G-1 | A goal\uff08\u4eee: OPI-4\uff09 |", "A goal\uff08\u4eee: OPI-99\uff09", "A goal (provisional: JGQA KD18).", "A goal (provisional: OPI-1, OPI-2).", "The form is `\uff08\u4eee: OPI-n\uff09` or `// Provisional: OPI-n`.", "**\u6539\u8a02:** 2026-12-22 (provisional: OPI-3)"].join("\n");
      expect(judged(spec, true)).toEqual([[1, "OPI-4", []], [2, "OPI-99", ["open-item"]], [3, "JGQA KD18", ["open-item"]], [4, "OPI-1, OPI-2", ["open-item"]]]);
    });

    it("should find that the marks of the CSS, the HTML, the help, the launcher and the three specs each name one open item of the list", () => {
      const files = [...listFiles(resolve(repoRoot, "src"), /\.(?:css|html|md)$/), ...listFiles(resolve(repoRoot, "launcher"), /\.(?:ps1|psm1|md)$/), ...SPEC_FILES.map((name) => resolve(repoRoot, "spec", name))];
      expect(files.length).toBeGreaterThan(3);
      const wrong = files.flatMap((full) =>
        openItemMarksIn(readFileSync(full, "utf8"), { isMarkdown: full.endsWith(".md") }).flatMap(({ line, text }) => judgeOpenItemMark(text, known).map((v) => `${relative(repoRoot, full)}:${line} ${v.reason}`)),
      );
      expect(wrong).toEqual([]);
    });

    it("should find in each file of src that a row of the open item list names the mark of that row", () => {
      const named = filesOfOpenItems(SPEC_FILES.map((name) => readFileSync(resolve(repoRoot, "spec", name), "utf8")));
      expect(named.length).toBeGreaterThan(0);
      const unmarked = named.filter(({ id, file }) => !openItemMarksIn(readFileSync(resolve(repoRoot, file), "utf8")).some(({ text }) => text.replace(/\.$/, "") === id));
      expect(unmarked).toEqual([]);
    });
  });

  describe("AT-CMT-11 R3 Comments (Spec): Spec holds IDs, section numbers and clause marks only", () => {
    it.each([
      ["one ID", "// Spec: INV-78."],
      ["IDs, sections and clause marks", "// Spec: INV-78 (1)(2), INV-78 (a), INV-78 (iii) and 11-c, 5.14.3 (step 6)."],
      ["a range", "// Spec: AT-PUR-01 to AT-PUR-04."],
      ["a range of clause marks", "// Spec: INV-78 (1)-(5)."],
      ["the word in quotes in another kind", '// Why: The lint reads "Spec: " as a kind.'],
      ["text under its own kind", "// Spec: INV-78.\n// Why: The owner ruled so."],
    ])("should pass %s", (_name, text) => {
      expect(items(text)).not.toContain("spec-text");
    });

    it.each([
      ["a sentence after the ID", "// Spec: INV-78. One check at a time."],
      ["words after a colon", "// Spec: INV-78 (3): one check at a time"],
      ["a word as a clause mark", "// Spec: INV-78 (performance)."],
      ["an ID of something else", "// Spec: INV-78, R5."],
      ["another kind on the same line", "// Spec: INV-78. Why: The owner ruled so."],
      ["Spec inside a tag", "/**\n * @param {number} a - Spec: INV-78. a: the place\n */"],
      ["Spec inside a Why", "// Why: It is fast. Spec: INV-78."],
    ])("should report %s", (_name, text) => {
      expect(items(text)).toContain("spec-text");
    });
  });

  describe("AT-CMT-12 R3 Comments (Summary): each sentence is in an EARS form", () => {
    it.each([
      ["ubiquitous", "// Summary: The function shall return the sum."],
      ["event", "// Summary: When the file exists, f() shall return it."],
      ["state", "// Summary: While a cell is open, the class shall keep its place."],
      ["unwanted behavior", "// Summary: If the file is missing, then f shall return null."],
      ["not and only", "// Summary: A cell shall not move, and it stays open."],
      ["a quoted subject", '// Summary: A "-" cell shall change nothing.'],
      ["three sentences with Temporary", "// Summary: When a, f shall b.\n// If c, then f shall d.\n// If e, then f shall g.\n// Temporary: The summary is long. Until: The spec holds it."],
    ])("should pass %s", (_name, text) => {
      expect(items(text)).not.toContain("summary-form");
    });

    it.each([
      ["a noun phrase", "// Summary: The index of the match gone to, or -1: none yet."],
      ["a list of keys", "// Summary: {start, end}: the marked text."],
      ["a sentence without shall", "// Summary: The result is null without a session."],
      ["two shall", "// Summary: f shall read the file and shall return it."],
      ["shall in quotes only", '// Summary: The word "shall" counts.'],
      ["no subject", "// Summary: shall return the sum."],
      ["no verb", "// Summary: The function shall."],
      ["the condition after shall", "// Summary: The method shall, when the file exists, return it."],
      ["If without then", "// Summary: If the file is missing, f shall return null."],
      ["a later sentence that is a noun phrase", "// Summary: f shall return the sum. The sum of a and b.\n// Temporary: Long. Until: Split."],
    ])("should report %s", (_name, text) => {
      expect(items(text)).toContain("summary-form");
    });
  });

  it("AT-CMT-09 should keep every file in src, tools and e2e at exactly the ratchet counts of the baseline JSON", () => {
    const files = SCOPE_DIRS.flatMap((dir) => listFiles(resolve(repoRoot, dir), /\.m?js$|(?<!\.d)\.ts$/))
      .map((full) => relative(repoRoot, full).replace(/\\/g, "/"))
      .filter((file) => !EXCLUDED.has(file));
    expect(files.length).toBeGreaterThan(200);
    const violations: { line: number; item: string; reason: string; file: string }[] = [];
    for (const file of files) {
      const src = readFileSync(resolve(repoRoot, file), "utf8");
      for (const v of scanSource(src, known, file.startsWith("src/js/"))) violations.push({ file, ...v });
    }
    const current = countByFile(violations);
    let baseline = existsSync(BASELINE_PATH) ? JSON.parse(readFileSync(BASELINE_PATH, "utf8")) : null;
    const plan = planBaseline(process.env.GRSMD_COMMENT_BASELINE, baseline, current);
    expect(plan.error).toBeNull();
    if (plan.write) {
      writeFileSync(BASELINE_PATH, `${JSON.stringify(plan.write, null, 2)}\n`);
      baseline = plan.write;
    }
    const totals = Object.fromEntries(COMMENT_ITEMS.map(({ key }) => [key, violations.filter((v) => v.item === key).length]));
    console.log(`comment_violations ${JSON.stringify(totals)} files=${files.length}`);
    expect(baseline, "the baseline JSON exists; create it with GRSMD_COMMENT_BASELINE=create").not.toBeNull();
    const rises = ratchetRises(baseline, current).map(({ file, item, base, now }) => {
      const where = violations.filter((v) => v.file === file && v.item === item).map((v) => `${v.line} ${v.reason}`);
      return `${file} ${item}: ${base} -> ${now} (${where.join("; ")})`;
    });
    expect(rises, "a count rose above the baseline JSON; fix the new comments").toEqual([]);
    const falls = ratchetFalls(baseline, current).map(({ file, item, base, now }) => `${file} ${item}: ${base} -> ${now}`);
    expect(falls, "a count fell below the baseline JSON; run this test with GRSMD_COMMENT_BASELINE=update").toEqual([]);
  }, 30000); // Why: It parses every file of the project, which passes 5 s when the other test files share the PC.
});
