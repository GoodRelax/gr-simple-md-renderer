// Spec: CON-18, 5.2.1, AT-UIT-01, AT-UIT-02, AT-UIT-03, AT-UIT-04, AT-UIT-05, AT-UIT-06, AT-UIT-07, AT-UIT-08, AT-UIT-09, AT-UIT-11.
// Why: One original (spec/data/ui-texts.json) holds every name and text of the screen; these tests fail when the code, the page, the help, the spec or the glossary says something else.

import { describe, it, expect } from "vitest";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CODE_OUTPUT,
  MARKED_FILES,
  PROSE_FILES,
  SOURCE,
  SPEC_OUTPUT,
  checkOutputs,
  codeModuleOf,
  englishOf,
  htmlOf,
  oldNamesIn,
  outputsOf,
  placeInHtml,
  readOriginals,
  run,
  specTableOf,
  uiTextProblems,
  withNewNames,
  withUiTexts,
} from "../../tools/uiTexts.mjs";
import type { Glossary, Originals, UiText } from "../../tools/uiTexts.mjs";
import { expandMarks, markedIds, readMarks, refreshMarks } from "../../tools/textMarks.mjs";
import { readExpandedIndexHtml } from "../../tools/helpFiles.mjs";
import { listFiles } from "./helpers/listFiles.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const readText = (path: string) => readFileSync(resolve(root, path), "utf8").replace(/\r\n/g, "\n");
const withoutMarks = (text: string) => expandMarks(text, () => "");
const real = () => readOriginals(root);

/** Summary: The function shall return small originals with the given rows, where a row without a codeKey is shown by src/index.html. */
function originalsOf(texts: object[], page = ""): Originals {
  const label = { en: "Gap", ja: "x" };
  const rows = texts.map((row) => ({ roles: ["label"], shownIn: ["topBar"], specs: ["INV-1"], ...row })) as UiText[];
  const html = rows.filter((row) => !row.codeKey).map((row) => `{{${row.id}}}`).join("");
  return {
    doc: { roles: [{ key: "label", label }], places: [{ key: "topBar", term: "TRM-1" }], texts: rows },
    glossary: { terms: [{ key: "gap", id: "TRM-1", label }] } as Glossary,
    read: (path: string) => (path === SPEC_OUTPUT ? "| INV-1 | x |\n### FS-2: y\n#### 5.3.1 z\n" : path === "src/index.html" ? page || html : ""),
  };
}

/** Summary: The function shall run the work on a copy of the files that the tool reads and writes, and remove the copy. */
function onCopy(work: (copy: string) => void): void {
  const copy = mkdtempSync(join(tmpdir(), "grsmd-uit-"));
  try {
    const prompts = real().doc.texts.flatMap((row) => (row.file ? [row.file.en] : []));
    for (const path of new Set([CODE_OUTPUT, SPEC_OUTPUT, ...MARKED_FILES, ...PROSE_FILES, ...prompts])) {
      mkdirSync(dirname(join(copy, path)), { recursive: true });
      copyFileSync(resolve(root, path), join(copy, path));
    }
    work(copy);
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
}

describe("AT-UIT CON-18: the original of the screen texts (spec/data/ui-texts.json, tools/uiTexts.mjs)", () => {
  it("AT-UIT-01 (CON-18 (1)) should pass the checks of the tool with the original: a wording ID of its own for each row, and one for each glossary term", () => {
    const originals = real();
    expect(uiTextProblems(originals)).toEqual([]);
    expect(originals.doc.texts.length).toBeGreaterThan(200);
    expect(new Set(originals.doc.texts.map((row) => row.id)).size).toBe(originals.doc.texts.length);
    expect(originals.glossary.terms.every((term) => /^TRM-\d+$/.test(term.id))).toBe(true);
  });

  it("AT-UIT-02a should find a row that breaks a rule on its own", () => {
    const problems = (...texts: object[]) => uiTextProblems(originalsOf(texts));
    const good = { id: "TXT-1", text: { en: "Edit" } };
    expect(problems(good)).toEqual([]);
    expect(problems({ ...good, specs: ["FS-2", "5.3.1"] })).toEqual([]);
    expect(problems({ ...good, id: "T-1" })).toEqual(['texts[0]: bad id "T-1"']);
    expect(problems({ ...good, color: "red" })).toEqual(['texts[0]: unknown key "color"']);
    expect(problems({ ...good, term: "TRM-1" })).toEqual(["TXT-1: not exactly one of text, variants, term, file"]);
    expect(problems({ ...good, text: { ja: "x" } })).toEqual(['TXT-1: text has no "en"']);
    expect(problems({ ...good, text: { en: "" } })).toEqual(["TXT-1: an empty text"]);
    expect(problems({ ...good, roles: ["sound"] })).toEqual(['TXT-1: unknown word "sound" in roles']);
    expect(problems({ ...good, shownIn: [] })).toEqual(["TXT-1: shownIn is empty"]);
    expect(problems({ ...good, specs: ["INV-9"] })).toEqual(["TXT-1: the spec has no INV-9"]);
    expect(problems({ ...good, text: { en: "{count} lines" } })).toEqual(["TXT-1: {count} is not in parameters"]);
    expect(problems({ ...good, parameters: { count: "number" } })).toEqual(["TXT-1: parameter count is not used"]);
    const rename = { from: "Change", version: "unreleased", reason: { en: "r", ja: "r" }, basis: "b" };
    expect(problems({ id: "TXT-1", codeKey: "a", parameters: { n: "number" }, variants: [{ when: { n: "one" }, text: { en: "a" } }, { text: { en: "{n}" } }], renames: [rename] })[0]).toMatch(/^TXT-1: renames needs a row of one text/);
    expect(problems({ ...good, renames: [{ from: "Change" }] })).toEqual(["version", "reason", "basis"].map((key) => `TXT-1.renames[0]: missing key "${key}"`).concat("TXT-1.renames[0]: version is neither YYYYMMDDTHHMMSSZ nor unreleased", "TXT-1.renames[0]: basis is not a non-empty string"));
  });

  it("AT-UIT-02b should find a variant without a condition, one with an unknown condition, and a last one with a condition", () => {
    const problems = (...variants: object[]) => uiTextProblems(originalsOf([{ id: "TXT-1", codeKey: "a", parameters: { count: "number" }, variants }]));
    const one = { when: { count: "one" }, text: { en: "1 place" } };
    const many = { text: { en: "{count} places" } };
    expect(problems(one, many)).toEqual([]);
    expect(problems(many)).toEqual(["TXT-1: variants is not an array of two or more"]);
    expect(problems(many, many)).toEqual(["TXT-1: variant 1 has not exactly one condition"]);
    expect(problems({ ...one, when: { count: "seven" } }, many)).toEqual(["TXT-1: unknown condition count: seven"]);
    expect(problems(one, { ...many, when: { count: "one" } })).toEqual(["TXT-1: the last variant has a condition"]);
  });

  it("AT-UIT-02c should find an ID or a code key twice, a reference to nothing, a circle, a broken name, a text that nothing shows and an old name in use", () => {
    const problems = (...texts: object[]) => uiTextProblems(originalsOf(texts));
    const row = (n: number, en: string, more: object = {}) => ({ id: `TXT-${n}`, text: { en }, codeKey: `k${n}`, ...more });
    expect(problems(row(1, "Save"), row(2, "{{TXT-1 Save}} as"))).toEqual([]);
    expect(problems(row(1, "a"), row(1, "b", { codeKey: "k2" }))).toEqual(["duplicate id TXT-1"]);
    expect(problems(row(1, "a"), row(2, "b", { codeKey: "k1" }))).toEqual(["duplicate codeKey k1"]);
    expect(problems(row(1, "{{TXT-7 a}}"))[0]).toBe(`${SOURCE}: no text TXT-7`);
    expect(problems(row(1, "a", { relatedTerm: "TRM-9" }))).toEqual(["TXT-1: no term TRM-9"]);
    expect(problems(row(1, "{{TXT-2 b}}"), row(2, "{{TXT-1 a}}"))[0]).toMatch(/is a circle$/);
    expect(problems(row(1, "Reload"), row(2, "Re-\nload", { brokenFrom: "TXT-1" }))).toEqual([]);
    expect(problems(row(1, "New Tab"), row(2, "New\nTab", { brokenFrom: "TXT-1" }))).toEqual([]);
    expect(problems(row(1, "Refresh"), row(2, "Re-\nload", { brokenFrom: "TXT-1" }))).toEqual(['TXT-2: "Re-\\nload" is not "Refresh" on two lines']);
    const rename = { from: "Save", version: "unreleased", reason: { en: "r", ja: "r" }, basis: "b" };
    expect(problems(row(1, "Save"), row(2, "Keep", { renames: [rename] }))).toEqual(['TXT-2: the old name "Save" is the text of TXT-1 now']);
    expect(uiTextProblems(originalsOf([{ id: "TXT-1", text: { en: "a" } }], "<p></p>"))[0]).toMatch(/^TXT-1: nothing shows it/);
  });

  it("AT-UIT-03 (CON-18 (3)) should find in the module of the app, the table of spec 5.2.1 and the words inside the marks what the tool makes from the original (as --check)", () => {
    expect(checkOutputs(root)).toEqual([]);
    expect(outputsOf(root).map((output) => output.path)).toEqual([CODE_OUTPUT, SPEC_OUTPUT, ...MARKED_FILES]);
  });

  it("AT-UIT-04 (CON-18 (2)) should find in src/index.html no visible text and no title, aria-label, placeholder or alt without a mark", () => {
    const html = readText("src/index.html");
    const doc = new DOMParser().parseFromString(withoutMarks(html), "text/html");
    const left: string[] = [];
    for (const element of doc.querySelectorAll("title, body, body *")) {
      if (element.tagName === "SCRIPT") continue;
      for (const node of element.childNodes) if (node.nodeType === Node.TEXT_NODE && (node.textContent as string).trim() !== "") left.push((node.textContent as string).trim());
      for (const name of ["title", "aria-label", "placeholder", "alt"]) if (element.getAttribute(name)?.trim()) left.push(`${name}=${element.getAttribute(name)}`);
    }
    expect(left).toEqual([]);
    expect(markedIds(html).length).toBeGreaterThan(80);
    expect(withoutMarks(html)).not.toContain("GR Simple Markdown");
    expect(markedIds(readExpandedIndexHtml(root))).toEqual([]);
  });

  it("AT-UIT-05 (CON-18 (2)) should name the screen parts and the product by marks in the help", () => {
    const originals = real();
    const names = originals.doc.texts.filter((row) => (row.text || row.term) && !row.parameters).map((row) => htmlOf(originals, row.id));
    const controls = [
      "TXT-5", "TXT-6", "TXT-7", "TXT-10", "TXT-11", "TXT-12", "TXT-16", "TXT-17", "TXT-19", "TXT-20",
      "TXT-26", "TXT-29", "TXT-35", "TXT-37", "TXT-56", "TXT-84", "TXT-85", "TXT-177",
      "TXT-241", "TXT-242", "TXT-245", "TXT-272", "TXT-273",
    ];
    for (const lang of ["en", "ja"]) {
      const path = `src/help/help-${lang}.html`;
      const source = readText(path);
      const rest = withoutMarks(source);
      expect(names.filter((name) => rest.includes(`[${name}]`)), path).toEqual([]);
      expect(names.filter((name) => /^[A-Za-z]/.test(name) && rest.includes(`<code>${name}</code>`)), path).toEqual([]);
      expect(rest, path).not.toContain("GR Simple Markdown");
      const expected = lang === "en" ? [...controls, "TXT-41"] : controls;
      expect([...new Set(markedIds(source))].sort(), path).toEqual([...expected].sort());
      expect(() => withUiTexts(root, source), path).not.toThrow();
    }
  });

  it("AT-UIT-06a should find and replace an old name in quotes or brackets in a document, and keep its history", () => {
    const rename = { from: "Render Light", version: "unreleased", reason: { en: "r", ja: "r" }, basis: "b" };
    const originals = originalsOf([{ id: "TXT-1", text: { en: "Light" }, renames: [rename] }]);
    // Why: The escapes are the word for "revision" and the corner brackets, so this file stays ASCII.
    const history = "**\u6539\u8a02:** 2026 [Render Light]";
    const text = `Press [Render Light].\n${history}\nRender Light mode, \`Render Light\`, \u300cRender Light\u300d`;
    expect(oldNamesIn("> v2.94 \u306e\u8ffd\u52a0 [Render Light]\n> v2.95 \u306e\u5909\u66f4 [Render Light]", originals)).toEqual([]);
    expect(oldNamesIn(text, originals).map(({ line, from, to }) => [line, from, to])).toEqual([
      [1, "[Render Light]", "[Light]"],
      [3, "`Render Light`", "`Light`"],
      [3, "\u300cRender Light\u300d", "\u300cLight\u300d"],
    ]);
    expect(withNewNames(text, originals)).toBe(`Press [Light].\n${history}\nRender Light mode, \`Light\`, \u300cLight\u300d`);
  });

  it("AT-UIT-06b should leave an old name of one word where it reads like a code name, and list the place with --spread", () => {
    const rename = { from: "save", version: "unreleased", reason: { en: "r", ja: "r" }, basis: "b" };
    const originals = originalsOf([{ id: "TXT-1", text: { en: "keep" }, renames: [rename] }]);
    const code = ['<b class="save">', "the command `save`", '`run("save")` and items[save]', "```js", 'run("save", [save]);', "```"].join("\n");
    expect(withNewNames(code, originals)).toBe(code);
    expect(oldNamesIn(code, originals).map(({ line, isCode }) => [line, isCode])).toEqual([1, 2, 3, 3, 5, 5].map((line) => [line, true]));
    expect(withNewNames('Press [save] or "save".\n```gherkin\nWhen "save"\n```\n```\n[save]\n```', originals)).toBe('Press [keep] or "keep".\n```gherkin\nWhen "keep"\n```\n```\n[keep]\n```');
  });

  it("AT-UIT-07 (CON-18) should bring a new name from one changed row to the code, the page, the help, the spec table, the glossary and the documents", () => {
    onCopy((copy) => {
      const read = (path: string) => readFileSync(join(copy, path), "utf8");
      const source = JSON.parse(read(SOURCE)) as Originals["doc"];
      const row = source.texts.find((each) => each.text?.en === "Edit") as UiText;
      Object.assign(row, { text: { en: "Modify" }, renames: [{ from: "Edit", version: "unreleased", reason: { en: "r", ja: "r" }, basis: "test" }] });
      writeFileSync(join(copy, SOURCE), JSON.stringify(source));
      const found = checkOutputs(copy);
      expect(found).toEqual(expect.arrayContaining([CODE_OUTPUT, SPEC_OUTPUT, ...MARKED_FILES].map((path) => `${path}: differs from ${SOURCE} (run node tools/uiTexts.mjs)`)));
      expect(found.some((line) => line.startsWith("README.md:") && line.includes("[Edit] is [Modify] now"))).toBe(true);

      expect(run(copy, ["--spread"]).code).toBe(0);
      expect(run(copy, ["--check"])).toEqual({ code: 0, lines: [] });
      expect(read(CODE_OUTPUT)).toContain("[E] Modify;");
      expect(read(CODE_OUTPUT)).toContain("Press Modify to replace words.");
      const page = readExpandedIndexHtml(copy);
      expect(page).toContain('<button id="editBtn">Modify</button>');
      expect(page).not.toContain("[Edit]");
      expect(page.match(/\[Modify\]/g)?.length).toBeGreaterThan(5);
      expect(read("spec/data/glossary.json")).toContain(`[{{${row.id} Modify}}]`);
      expect(read(SPEC_OUTPUT)).toContain(`| ${row.id} | \`Modify\` |`);
      for (const path of PROSE_FILES) expect(oldNamesIn(read(path), readOriginals(copy)), path).toEqual([]);
      expect(read("README.md")).toContain("[Modify]");
      expect(run(copy, []).lines).toEqual([]);
    });
  });

  it("AT-UIT-08a should hold a text as a string, one with parameters as a function, and the IDs only in comments, in the module", () => {
    const code = codeModuleOf(
      originalsOf([
        { id: "TXT-1", codeKey: "a.plain", text: { en: 'It\'s "1"\n`x`' } },
        { id: "TXT-2", codeKey: "a.b.size", parameters: { kb: "number" }, text: { en: "`$` \\ {kb} KB" } },
        { id: "TXT-3", codeKey: "a.end.\r\n", term: "TRM-1" },
        { id: "TXT-4", codeKey: "found", parameters: { count: "number", bom: "boolean" }, variants: [{ when: { count: "one" }, text: { en: "1 {{TXT-1}}" } }, { when: { bom: "true" }, text: { en: "BOM" } }, { text: { en: "{count}" } }] },
      ]),
    );
    expect(code.slice(code.indexOf("export"))).toBe(
      [
        "export const UI_TEXTS = {",
        "  a: {",
        '    plain: "It\'s \\"1\\"\\n`x`", // TXT-1, INV-1',
        "    b: {",
        "      size: (kb: number) => `\\`$\\` \\\\ ${kb} KB`, // TXT-2, INV-1",
        "    },",
        "    end: {",
        '      "\\r\\n": "Gap", // TXT-3, INV-1',
        "    },",
        "  },",
        '  found: (count: number, bom: boolean) => (count === 1 ? "1 It\'s \\"1\\"\\n`x`" : bom ? "BOM" : `${count}`), // TXT-4, INV-1',
        "};",
        "",
      ].join("\n"),
    );
    expect(() => codeModuleOf(originalsOf([{ id: "TXT-1", codeKey: "a", text: { en: "x" } }, { id: "TXT-2", codeKey: "a.b", text: { en: "y" } }]))).toThrow("a of a.b is a text");
  });

  it("AT-UIT-08b should write a text into HTML with its entities, and into a table cell with its line breaks and bars escaped", () => {
    const originals = originalsOf([{ id: "TXT-1", text: { en: 'A & <b> "c"\n\u00d7 | d' } }, { id: "TXT-2", text: { en: "\u3042" } }]);
    expect(htmlOf(originals, "TXT-1")).toBe("A &amp; &lt;b&gt; &quot;c&quot;<br />&times; | d");
    expect(() => htmlOf(originals, "TXT-1", "attribute")).toThrow("TXT-1 has a line break, which an attribute cannot show");
    expect(htmlOf(originals, "TXT-1", "json")).toBe('A & \\u003cb> \\"c\\"\\n\\u00d7 | d');
    expect(JSON.parse(`"${htmlOf(originals, "TXT-1", "json")}"`)).toBe(englishOf(originals, "TXT-1"));
    const page = '<script type="application/ld+json">{"name": "@"}</script><b title="@">@</b>';
    expect([...page.matchAll(/@/g)].map((match) => placeInHtml(page, match.index))).toEqual(["json", "attribute", "text"]);
    expect(() => htmlOf(originals, "TXT-2")).toThrow(/^spec\/data\/ui-texts\.json: TXT-2 holds /);
    expect(specTableOf(originals).split("\n")[4]).toBe('| TXT-1 | `A & <b> "c"\\n\u00d7 \\| d` | x | x | \u2014 | INV-1 |');
    expect(englishOf(originals, "TRM-1")).toBe("Gap");
  });

  it("AT-UIT-08c should read a mark with and without its copy, and refresh it from its ID", () => {
    const nameOf = (id: string) => ({ "TXT-1": "Edit", "TRM-2": "Code View" })[id] as string;
    const text = "[{{TXT-1 Old}}] in {{TRM-2}}, {count}, {{TXT-0 no}}";
    expect(markedIds(text)).toEqual(["TXT-1", "TRM-2"]);
    expect(expandMarks(text, nameOf)).toBe("[Edit] in Code View, {count}, {{TXT-0 no}}");
    expect(refreshMarks(text, nameOf)).toBe("[{{TXT-1 Edit}}] in {{TRM-2 Code View}}, {count}, {{TXT-0 no}}");
    expect(readMarks(text)).toBe("[Old] in , {count}, {{TXT-0 no}}");
  });

  it("AT-UIT-08d should exit 0 for --check on the repository, 1 on a broken original and 2 on a wrong option", () => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [resolve(root, "tools/uiTexts.mjs"), "--check"], { encoding: "utf8" });
    expect({ status, stdout, stderr }).toEqual({ status: 0, stdout: "", stderr: "" });
    expect(run(root, ["--list"]).code).toBe(2);
    onCopy((copy) => {
      writeFileSync(join(copy, SOURCE), readFileSync(join(copy, SOURCE), "utf8").replace('"id":"TXT-2"', '"id":"TXT-1"'));
      expect(run(copy, ["--check"])).toMatchObject({ code: 1, lines: expect.arrayContaining(["duplicate id TXT-1"]) });
      expect(run(copy, []).code).toBe(1);
      expect(readFileSync(join(copy, CODE_OUTPUT), "utf8")).toBe(readFileSync(resolve(root, CODE_OUTPUT), "utf8"));
    });
  }, 30_000); // Why: It starts node and checks the texts of the repository and of a copy, which passes 5 s on a busy PC.

  it("AT-UIT-11 (CON-18 (3)) should stop the build when the original changed and the outputs did not, and when a malformed mark would reach the page", () => {
    for (const mark of ["{{TXT-16Edit}}", "{{ TXT-16 Edit }}", "{{Edit}}"]) expect(() => withUiTexts(root, `<b>${mark}</b>`)).toThrow(`a malformed mark is left: ${mark}`);
    expect(() => withUiTexts(root, "<b>{{TXT-99999 x}}</b>")).toThrow("no text TXT-99999");
    expect(() => withUiTexts(root, "<b>{{ICON-unknown}}</b>")).toThrow("unknown help icon {{ICON-unknown}}");
    onCopy((copy) => {
      expect(withUiTexts(copy, "<b>{{TXT-16 Edit}}</b>")).toBe("<b>Edit</b>");
      writeFileSync(join(copy, SOURCE), readFileSync(join(copy, SOURCE), "utf8").replace('"text":{"en":"Edit"}', '"text":{"en":"Modify"}'));
      expect(() => readExpandedIndexHtml(copy)).toThrow(`${CODE_OUTPUT}: differs from ${SOURCE}`);
    });
  });

  it("AT-UIT-09 should let only config.ts read the generated module", () => {
    const readers = listFiles(resolve(root, "src/js"), /\.ts$/).filter((file) => /from "[./]*uiTexts\.ts"/.test(readFileSync(file, "utf8")));
    expect(readers.map((file) => relative(root, file).replace(/\\/g, "/"))).toEqual(["src/js/config.ts"]);
  });
});
