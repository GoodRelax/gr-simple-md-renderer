// @vitest-environment node
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SPEC_FILES, findingsOfFile, knownSpecIds, listTestCode } from "../../tools/testCode.mjs";
import { collectSpecIds, countByFile, planBaseline, ratchetFalls, ratchetRises } from "./helpers/commentCheck.ts";
import { TEST_CODE_ITEMS, judgeTestCode, nameFault, quotedTestNames, saysCodeAgain, testAndGroupNames } from "./helpers/testCodeCheck.ts";

// Spec: 5.16.8, AT-TCD-01, AT-TCD-02, AT-TCD-03, AT-TCD-04, AT-TCD-05, AT-TCD-06, AT-TCD-07, AT-TCD-08.

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const BASELINE_PATH = resolve(repoRoot, "src/__tests__/fixtures/testCodeBaseline.json");
const BASELINE_ENV = "GRSMD_TEST_CODE_BASELINE";

const known = collectSpecIds(["INV-1 INV-80 FS-1\n### 5.8.2 Fonts\n| AT-X | row |\n"]);
const NAME = "INV-1 should keep the text";
const inTest = (body: string) => `test("${NAME}", async ({ page }) => {\n${body}\n});\n`;
const itemsOf = (src: string, isInBrowser = true) => judgeTestCode(src, known, isInBrowser).map(({ line, item }) => [line, item]);

describe("AT-TCD the rules of the test code (5.16.8, R6 Test names, R6 Coverage, R6 Independence, R3 Comments)", () => {
  describe("AT-TCD-01 the form of a test name", () => {
    it.each([
      "should keep the text",
      "AT-X-01a should keep the text when the file is empty",
      "AT-X-03..06a (INV-80 (5), INV-86 (2)) should not write",
      "INV-86 (performance) should take at most 4 ms a key",
      "(a) should still show the mark",
      "5.8.2, 11-c: should also close the editor",
      "INV-1, PRT-AJ19 steps 1 to 3 should show each letter",
      "should be one block",
      "should focus the cell",
    ])("should accept: %s", (name) => {
      expect(nameFault(name)).toBeNull();
    });

    it.each([
      ["a name with no should", "AT-X-01 keeps the text"],
      ["the old form of a condition and a result", "INV-1: an empty file: nothing is written"],
      ["words before should", "AT-X-01 an empty file should stay empty"],
      ["a verb with its s", "should keeps the text"],
      ["no verb", "should the text"],
      ["a filled place as the verb", "should %s"],
      ["a verb alone", "AT-X-01 should work"],
    ])("should refuse %s", (_case, name) => {
      expect(nameFault(name)).not.toBeNull();
    });

    it("should read the names of it, test, their modifiers and templates, and leave out describe and test.skip(condition)", () => {
      const src = [
        "// Spec: INV-1.",
        'describe("a group", () => {});',
        'it("one", () => {});',
        'it.each([1])("two %s", () => {});',
        "test(`three ${1}`, () => {});",
        'it.skipIf(true)("four", () => {});',
        "test(title, () => {});",
        'test.skip(true, "a reason");',
        "it(`should keep ${1}`, () => {});",
      ].join("\n");
      expect(itemsOf(src)).toEqual([3, 4, 5, 6, 7].map((line) => [line, "name"]));
    });
  });

  describe("AT-TCD-02 the parent ID of a test", () => {
    it.each([
      ["its name", 'it("INV-1 should keep a", () => {});'],
      ["its name, as a catalogued test", 'it("AT-X-01b should keep a", () => {});'],
      ["the name of a describe around it", 'describe("FS-1 b", () => { describe("c", () => {\n it("should keep a", () => {});\n}); });'],
      ["a section in the name of a describe", 'describe("fonts (spec 5.8.2)", () => {\n it("should keep a", () => {});\n});'],
      ["a Spec comment above it", 'describe("b", () => {\n // Spec: INV-80.\n it("should keep a", () => {});\n});'],
      ["a Spec comment at the head of the file", 'import x from "x";\n// Spec: 5.8.2.\nconst y = 1;\nit("should keep a", () => {});'],
    ])("should find the ID in %s", (_place, src) => {
      expect(itemsOf(src)).toEqual([]);
    });

    it.each([
      ["there is none", 'it("should keep a", () => {});'],
      ["the specs do not hold the ID", 'it("INV-999 should keep a", () => {});'],
      ["the Spec comment belongs to the test before it", 'it("should keep a INV-1", () => {});\n// Spec: INV-1.\nit("INV-1 should keep b", () => {});\nit("should keep c", () => {});'],
      ["a number is no section", 'it("should keep a line height of 5.8.2", () => {});'],
    ])("should report a test when %s", (_case, src) => {
      expect(itemsOf(src).map(([, item]) => item)).toEqual(["parent"]);
    });
  });

  describe("AT-TCD-03 checks that always pass", () => {
    it.each([
      ["a number that is never negative", "expect(el.scrollTop).toBeGreaterThanOrEqual(0);", "always-true"],
      ["a length above -1", "expect(list.length).toBeGreaterThan(-1);", "always-true"],
      ["a constant", "expect(true).toBe(true);", "always-true"],
      ["expect without a check", "expect(list.length === 3);", "always-true"],
      ["a page check without await", "expect(page.locator('a')).toBeVisible();", "not-awaited"],
    ])("should report %s", (_case, line, item) => {
      expect(itemsOf(inTest(line))).toEqual([[2, item]]);
    });

    it.each(["expect(box.left).toBeGreaterThanOrEqual(0);", "expect(text.indexOf('a')).toBeGreaterThanOrEqual(0);", "await expect(page.locator('a')).toBeVisible();", "expect(list.length).toBeGreaterThan(0);"])(
      "should pass a check that can fail: %s",
      (line) => {
        expect(itemsOf(inTest(line))).toEqual([]);
      },
    );
  });

  describe("AT-TCD-04 a page read once", () => {
    it("should report expect(await ...) with no reason in e2e, and pass it in a unit test", () => {
      const src = inTest("expect(await count(page)).toBe(0);");
      expect(itemsOf(src)).toEqual([[2, "one-read"]]);
      expect(itemsOf(src, false)).toEqual([]);
    });

    it.each([
      ["a Why above it", "// Why: The key itself draws.\nexpect(await count(page)).toBe(0);"],
      ["a Why behind it", "expect(await count(page)).toBe(0); // Why: The key itself draws."],
      ["the Why of the read right above it", "// Why: The key itself draws.\nexpect(await count(page)).toBe(0);\nexpect(await text(page)).toBe('a');"],
      ["the Why of the wait right above it", "await page.waitForTimeout(9); // Why: Nothing tells the end.\nexpect(await count(page)).toBe(0);"],
      ["the Why of a wait that the file names", "await pausePassed(page);\nexpect(await count(page)).toBe(0);\n});\n// Why: Nothing tells the end.\nconst pausePassed = (page) => page.waitForTimeout(9);\nit('INV-1 should keep b', () => {"],
      ["a check that reads again", "await expect(async () => {\n  expect(await count(page)).toBe(0);\n}).toPass();"],
    ])("should pass a read with %s", (_case, body) => {
      expect(itemsOf(inTest(body))).toEqual([]);
    });

    it("should report a read that an empty line or another statement parts from the Why", () => {
      const why = "// Why: The key itself draws.\nexpect(await count(page)).toBe(0);";
      expect(itemsOf(inTest(`${why}\n\nexpect(await count(page)).toBe(0);`))).toEqual([[5, "one-read"]]);
      expect(itemsOf(inTest(`${why}\nawait press(page);\nexpect(await count(page)).toBe(0);`))).toEqual([[5, "one-read"]]);
    });
  });

  it("AT-TCD-05 should report a fixed wait without a Why of its own, also in a helper and in a loop", () => {
    const why = "// Why: Nothing tells the end.\n";
    expect(itemsOf(inTest("await page.waitForTimeout(9);"))).toEqual([[2, "fixed-wait"]]);
    expect(itemsOf("const rest = (page) => page.waitForTimeout(9);")).toEqual([[1, "fixed-wait"]]);
    expect(itemsOf(inTest("for (const key of keys) {\n  await page.waitForTimeout(9);\n}"))).toEqual([[3, "fixed-wait"]]);
    expect(itemsOf(inTest(`${why}expect(await count(page)).toBe(0);\nawait page.waitForTimeout(9);`))).toEqual([[4, "fixed-wait"]]);
    expect(itemsOf(inTest(`${why}await page.waitForTimeout(9);`))).toEqual([]);
    expect(itemsOf(`${why}const rest = (page) => page.waitForTimeout(9);`)).toEqual([]);
  });

  it("AT-TCD-06 should report a comment whose words all stand in the code below it, and pass a reason", () => {
    expect(saysCodeAgain("Click the edit button and wait for the palette.", 'await editButton.click();\nawait waitForPalette("wait");')).toBe(true);
    expect(saysCodeAgain("The palette covers the button on a phone, so the press comes first.", "await editButton.click();\nawait waitForPalette();")).toBe(false);
    expect(itemsOf(inTest("// Why: The preview renders the text.\nawait renderText(preview);"))).toEqual([[2, "restated"]]);
  });

  it("AT-TCD-07 should find exactly the counts of the baseline JSON in the files of src/__tests__ and e2e", () => {
    const files = listTestCode(repoRoot);
    expect(files.length).toBeGreaterThan(200);
    const specs = knownSpecIds(repoRoot);
    const found = files.flatMap((file) => findingsOfFile(repoRoot, file, specs, false));
    const current = countByFile(found);
    let baseline = existsSync(BASELINE_PATH) ? JSON.parse(readFileSync(BASELINE_PATH, "utf8")) : null;
    const plan = planBaseline(process.env[BASELINE_ENV], baseline, current, BASELINE_ENV);
    expect(plan.error).toBeNull();
    if (plan.write) {
      writeFileSync(BASELINE_PATH, `${JSON.stringify(plan.write, null, 2)}\n`);
      baseline = plan.write;
    }
    console.log(`test_code_findings ${JSON.stringify(Object.fromEntries(TEST_CODE_ITEMS.map((item) => [item, found.filter((f) => f.item === item).length])))} files=${files.length}`);
    expect(baseline, `the baseline JSON exists; create it with ${BASELINE_ENV}=create`).not.toBeNull();
    const rises = ratchetRises(baseline, current).map(({ file, item, base, now }) => {
      const where = found.filter((f) => f.file === file && f.item === item).map((f) => `${f.line} ${f.reason}`);
      return `${file} ${item}: ${base} -> ${now} (${where.join("; ")})`;
    });
    expect(rises, "a count rose above the baseline JSON; fix the new test code (spec 5.16.8)").toEqual([]);
    const falls = ratchetFalls(baseline, current).map(({ file, item, base, now }) => `${file} ${item}: ${base} -> ${now}`);
    expect(falls, `a count fell below the baseline JSON; run this test with ${BASELINE_ENV}=update`).toEqual([]);
  }, 30000); // Why: It parses every test file, which passes 5 s when the other test files share the PC.

  it("AT-TCD-08 should find each test name that a spec quotes in its file, and a timed test for the filter of tools/e2ePerf.mjs", () => {
    const read = (file: string) => readFileSync(resolve(repoRoot, file), "utf8");
    const quotes = SPEC_FILES.flatMap((file) => quotedTestNames(read(file)));
    expect(quotes.length).toBeGreaterThan(5);
    const missing = quotes.filter(({ file, quote }) => !testAndGroupNames(read(`${file.endsWith(".e2e.js") ? "e2e" : "src/__tests__"}/${file}`)).some((name) => name.includes(quote)));
    expect(missing).toEqual([]);

    const [, file, filter] = /"(e2e\/[\w.]+)", "-g", "([^"]+)"/.exec(read("tools/e2ePerf.mjs")) ?? [];
    expect(testAndGroupNames(read(file)).filter((name) => new RegExp(filter, "i").test(name))).toHaveLength(1);
  });
});
