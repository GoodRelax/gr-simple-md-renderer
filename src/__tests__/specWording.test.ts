// @vitest-environment node
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { countByFile, planBaseline, ratchetFalls, ratchetRises } from "./helpers/commentCheck.ts";
import { WORDING_ITEMS, blankFences, glossaryTerms, judgeSpecText, maskSpecText, maskTerms } from "./helpers/specWordingCheck.ts";

// Spec: 5.16.4, AT-SNT-01, AT-SNT-02, AT-SNT-03, AT-SNT-04, AT-SNT-05, AT-SNT-06.

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../..");
const BASELINE_PATH = resolve(here, "fixtures/specWordingBaseline.json");
const BASELINE_ENV = "GRSMD_SPEC_WORDING_BASELINE";
const SPEC_FILES = ["spec/grsmd_gen2_spec_ja.md", "spec/gen2_prerelease_test_spec_ja.md", "spec/grsmd_launcher_spec_en.md"];

// Why: The test file stays ASCII (AT-STA-20), so the Japanese words are escapes.
const NADO = "\u306a\u3069";
const TOU = "\u7b49";
const TOU_MONOSPACE = "\u7b49\u5e45";
const TOU_EQUAL = "\u540c\u7b49";
const TOU_SAME = "\u7b49\u3057\u3044";
const TE_WA_NARANAI = "\u3066\u306f\u306a\u3089\u306a\u3044";
const DE_WA_NARANAI = "\u3067\u306f\u306a\u3089\u306a\u3044";
const QUOTE = (text: string) => `\u300c${text}\u300d`;
const TERM_HEADER_JA = "\u7528\u8a9e";

const items = (text: string) => judgeSpecText(text).map((finding) => finding.item);

describe("Spec sentence lint (R1 Sentence rules, spec 5.16.4)", () => {
  describe("AT-SNT-01 R1 Sentence rules: the lint counts the word nado", () => {
    it("should count each nado in the text", () => {
      expect(items(`A ${NADO} B ${NADO}.`)).toEqual(["nado", "nado"]);
    });

    it("should skip nado in code, in a quote and in a link target", () => {
      expect(items(`\`${NADO}\` ${QUOTE(NADO)} [a](${NADO}.md)`)).toEqual([]);
    });
  });

  describe("AT-SNT-02 R1 Sentence rules: the lint counts the kanji tou alone and skips its compounds", () => {
    it("should count tou after a word", () => {
      expect(items(`PDF ${TOU}`)).toEqual(["tou"]);
    });

    it.each([
      ["monospace", TOU_MONOSPACE],
      ["equal", TOU_EQUAL],
      ["same", TOU_SAME],
    ])("should skip the compound for %s", (_name, word) => {
      expect(items(`A ${word} B`)).toEqual([]);
    });
  });

  describe("AT-SNT-03 R1 Sentence rules: the lint counts the English demonstratives of the upstream list", () => {
    it.each(["it", "its", "this", "these", "they", "them", "their", "itself", "It", "THIS", "IT", "it's"])("should count %s", (word) => {
      expect(items(`The launcher reads ${word} now.`)).toEqual(["demonstrative-en"]);
    });

    it.each([
      ["that and those", "The file that the user names, and those rules."],
      ["words that hold the letters", "Items, iterate, thistle, theme, edit."],
      ["code", "Call `this.state` and `it()`."],
      ["a quote of the screen", 'The toast shows "Save it now".'],
      ["an identifier with a dot, a slash or a hyphen", "Read this.x, a/it, it-1 and #this."],
    ])("should skip %s", (_name, text) => {
      expect(items(text)).toEqual([]);
    });

    it("should skip a glossary term that holds a counted word", () => {
      const text = "| Term | Definition |\n| --- | --- |\n| Make it so | A command |\n\nThe user runs Make it so.";
      expect(glossaryTerms(text)).toEqual(["Make it so"]);
      expect(items(text)).toEqual([]);
    });

    it("should read the Japanese glossary header too, and a term with an escaped bar", () => {
      expect(glossaryTerms(`| ${TERM_HEADER_JA} | x |\n|:---|:---|\n| **A b** | c |\n| \`D\` | e |\n| a \\| b | f |\nend`)).toEqual(["A b", "D", "a | b"]);
    });

    it("should skip a glossary table inside a code block", () => {
      expect(glossaryTerms("```text\n| Term | Definition |\n| --- | --- |\n| Make it so | x |\n```\n")).toEqual([]);
    });

    it("should mask only terms of 3 or more characters that hold a counted word, as whole words", () => {
      expect(maskTerms("Make it so; Make it sooner", ["Make it so"])).toBe("          ; Make it sooner");
      expect(maskTerms("it and this", ["it", "Launcher"])).toBe("it and this");
      expect(maskTerms(`x ${NADO}A y`, [`${NADO}A`])).toBe("x     y");
    });
  });

  describe("AT-SNT-04 R1 Requirements notation (EARS): the lint counts te-wa-naranai and de-wa-naranai", () => {
    it("should count both endings", () => {
      expect(items(`A${TE_WA_NARANAI}. B${DE_WA_NARANAI}.`)).toEqual(["shite-wa-naranai", "shite-wa-naranai"]);
    });
  });

  describe("AT-SNT-05 the mask blanks code blocks but reads gherkin, and keeps line numbers", () => {
    it("should blank a code block and an indented tilde fence of mermaid, and read a gherkin block", () => {
      const text = [
        "```javascript",
        `// ${NADO} it`,
        "```",
        "```gherkin",
        `  Given ${NADO}`,
        "```",
        "  ~~~mermaid",
        `  A[${NADO}]`,
        "  ~~~",
        `${NADO}`,
      ].join("\n");
      expect(judgeSpecText(text)).toEqual([
        { line: 5, item: "nado", word: NADO },
        { line: 10, item: "nado", word: NADO },
      ]);
    });

    it("should read the lines of a fence that never closes, so that an open fence hides no words", () => {
      expect(judgeSpecText(`${NADO}\n\`\`\`javascript\n${NADO}\n`).map((finding) => finding.line)).toEqual([1, 3]);
      expect(blankFences("```\na\n```\nb")).toBe("   \n \n   \nb");
    });

    it("should keep the length and the line breaks", () => {
      const text = `a \`b\`\n${QUOTE("c")} "d"\n`;
      const masked = maskSpecText(text);
      expect(masked.length).toBe(text.length);
      expect(masked.split("\n").length).toBe(text.split("\n").length);
    });

    it("should report the findings in line order", () => {
      expect(judgeSpecText(`it\n${NADO}\nPDF ${TOU}`).map((finding) => finding.line)).toEqual([1, 2, 3]);
    });
  });

  it("AT-SNT-06 should find in every spec file exactly the ratchet counts of the baseline JSON", () => {
    const findings = SPEC_FILES.flatMap((file) => judgeSpecText(readFileSync(resolve(repoRoot, file), "utf8")).map((finding) => ({ file, ...finding })));
    const current = countByFile(findings);
    let baseline = existsSync(BASELINE_PATH) ? JSON.parse(readFileSync(BASELINE_PATH, "utf8")) : null;
    const plan = planBaseline(process.env[BASELINE_ENV], baseline, current, BASELINE_ENV);
    expect(plan.error).toBeNull();
    if (plan.write) {
      writeFileSync(BASELINE_PATH, `${JSON.stringify(plan.write, null, 2)}\n`);
      baseline = plan.write;
    }
    const totals = Object.fromEntries(WORDING_ITEMS.map(({ key }) => [key, findings.filter((f) => f.item === key).length]));
    console.log(`spec_wording ${JSON.stringify(totals)} files=${SPEC_FILES.length}`);
    expect(baseline, `the baseline JSON exists; create it with ${BASELINE_ENV}=create`).not.toBeNull();
    const rises = ratchetRises(baseline, current).map(({ file, item, base, now }) => {
      const where = findings.filter((f) => f.file === file && f.item === item).map((f) => `${f.line} ${f.word}`);
      return `${file} ${item}: ${base} -> ${now} (lines ${where.join("; ")})`;
    });
    expect(rises, "a count rose above the baseline JSON; write the new sentences without the word").toEqual([]);
    const falls = ratchetFalls(baseline, current).map(({ file, item, base, now }) => `${file} ${item}: ${base} -> ${now}`);
    expect(falls, `a count fell below the baseline JSON; run this test with ${BASELINE_ENV}=update`).toEqual([]);
  });
});
