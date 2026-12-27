// @vitest-environment node
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, relative, resolve } from "node:path";
import { exportsOf, OUTSIDE, partRows, surfaceOf, withSurfaces } from "../../tools/partSurfaces.mjs";
import { BEFORE_RELEASE, keptParts, overdueExceptions, ruleExceptions } from "../../tools/ruleExceptions.mjs";
import { listFiles } from "./helpers/listFiles.ts";
import { browserDialogs, codeLineCount, fileApiCalls, hostNamesInside, madeUseCases, nameShapeGaps, nothingFromOutside, outerStateTables, sizesOverLimit, useCaseWithoutVerb, wordsNotUsed } from "./helpers/partRules.ts";
import type { Part } from "./helpers/partRules.ts";

// Spec: 5.16.13, AT-ARC.
// Summary: The tests shall hold the names and the places of the parts of src/js.
// Why: The rules allow what the two tables of 5.16.13 name and nothing else, and a row that allows nothing any more fails too, so an exception goes away with the work that ends it.

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const jsDir = resolve(root, "src/js");
const textOf = (path: string) => readFileSync(resolve(root, path), "utf8").replaceAll("\r\n", "\n");
const SPEC = textOf("spec/grsmd_gen2_spec_ja.md");
const LEDGER = textOf("spec/review_findings_ja.md");
const ROWS = partRows(SPEC);
const layerOf = new Map(ROWS.map(({ path, layer }) => [path, layer]));
const PARTS: Part[] = listFiles(jsDir, /\.[cm]?[jt]sx?$/).map((file) => {
  const path = relative(jsDir, file).replaceAll("\\", "/");
  return { path, layer: layerOf.get(path) ?? "", source: readFileSync(file, "utf8") };
});
const USE_CASES = PARTS.filter(({ layer }) => layer === "Use Case").map(({ path }) => path);
const EXCEPTIONS = ruleExceptions(SPEC);
const KEPT = keptParts(SPEC);

/** Summary: The function shall return the words of the list that 5.16.13 gives after the ID of a rule. */
function wordList(rule: string): string[] {
  const line = SPEC.split("\n").find((text) => text.startsWith("**") && text.includes(`(${rule}):**`));
  return [...(line ?? "").matchAll(/`([^`]+)`/g)].map(([, word]) => word);
}
const UNUSED_WORDS = wordList("AT-ARC-01");
const VERBS = wordList("AT-ARC-02");
const WAYS_OF_WORK = wordList("AT-ARC-12 way");
const NOT_NOUNS = wordList("AT-ARC-12 noun");

// Why: Each work that ends an exception lowers the number, or as many new ones could come unseen; only a new ruling of the owner may raise it.
const MOST_EXCEPTIONS = 82;

const linesOf = (rule: string, allowed: readonly { rule: string; path: string; names: string[] }[]) => allowed.filter((row) => row.rule === rule).flatMap(({ path, names }) => names.map((name) => `${path}: ${name}`));
const allowedBy = (rule: string) => [...linesOf(rule, EXCEPTIONS), ...linesOf(rule, KEPT)].sort();
const found = (check: (part: Part) => string[]) => PARTS.flatMap((part) => check(part).map((name) => `${part.path}: ${name}`)).sort();
const part = (path: string, layer: string, source = ""): Part => ({ path, layer, source });

describe("AT-ARC the names and the places of the parts (5.16.13)", () => {
  it.each([
    ["a class with a word for anything", part("classes/PageController.ts", "Framework"), ["Controller"]],
    ["the word in small letters", part("textUtils.ts", "Entity"), ["utils"]],
    ["a class that its file does not name", part("page.ts", "Framework", "export default class SaveManager {}"), ["Manager"]],
    ["nothing in a word that only holds one", part("engineeringUnits.ts", "Entity", "class Opsin {}"), []],
  ])("AT-ARC-01a should find %s", (_name, planted, words) => {
    expect(wordsNotUsed(planted, UNUSED_WORDS)).toEqual(words);
  });

  it("AT-ARC-01b should find no name of a file or a class with a word for anything but the exceptions", () => {
    expect(found((each) => wordsNotUsed(each, UNUSED_WORDS))).toEqual(allowedBy("AT-ARC-01"));
  });

  it.each([
    ["a use case with the name of a thing", part("classes/DocumentStore.ts", "Use Case"), ["Document"]],
    ["a use case that holds something", part("classes/HoldPlace.ts", "Use Case"), ["Hold"]],
    ["ports that hold a value", part("savePorts.ts", "Use Case", "export const LIMIT = 1;"), ["save"]],
    ["tables beside a function", part("viewTransitions.ts", "Use Case", "export const viewTable = {}; export function nextView() {}"), ["view"]],
    ["nothing in ports of types", part("savePorts.ts", "Use Case", "export type A = string; export interface B { a: A }"), []],
    ["nothing in tables", part("viewTransitions.ts", "Use Case", 'import { row } from "./stateTable.ts"; export const viewTable = { a: row([], []) };'), []],
    ["a use case of functions alone", part("drawingLog.ts", "Use Case", "export function logDrawing() {}"), ["drawing"]],
    ["nothing in another layer", part("classes/DocumentStore.ts", "Entity"), []],
    ["nothing in functions alone of another layer", part("insertBlock.ts", "Entity", "export function insertBlock() {}"), []],
    ["nothing in a use case with a verb", part("classes/AskToSendDiagrams.ts", "Use Case"), []],
  ])("AT-ARC-02a should find %s", (_name, planted, words) => {
    // Why: The word of the ports is checked against a list without "save", which is a verb of the real one.
    expect(useCaseWithoutVerb(planted, VERBS.filter((verb) => verb !== "save"))).toEqual(words);
  });

  it("AT-ARC-02b should find no use case whose name does not begin with a verb of the list but the exceptions", () => {
    expect(found((each) => useCaseWithoutVerb(each, VERBS))).toEqual(allowedBy("AT-ARC-02"));
  });

  it("AT-ARC-03a should read a row of the lists, and write the public methods, the exports and the types of its file", () => {
    const source = "export type Size = number; export const LIMIT = 1; const own = 2; export { own as shown }; class Hidden {} export default class Box { static of() {} get size() { return 1; } set size(a) {} open() {} _close() {} constructor() {} }";
    const spec = "| `Box` | Entity | It holds. | x | SC-01 |\n| `a.ts` | Adapter | It reads. |  | 5.1 |\n| `b` | c | d |";
    expect(surfaceOf(source)).toEqual(["of", "size", "open", "LIMIT", "shown", "Size"]);
    const written = withSurfaces(spec, (path) => (path === "a.ts" ? "const a = 1;" : source));
    expect(partRows(written)).toEqual([
      { name: "Box", path: "classes/Box.ts", layer: "Entity", responsibility: "It holds.", surface: "`of`\u30fb`size`\u30fb`open`\u30fb`LIMIT`\u30fb`shown`\u30fb`Size`", parents: "SC-01" },
      { name: "a.ts", path: "a.ts", layer: "Adapter", responsibility: "It reads.", surface: "\u7121\u3044", parents: "5.1" },
    ]);
  });

  it("AT-ARC-03b should give each file of src/js one row with its layer, its responsibility, what it offers and the IDs of its parents", () => {
    expect(ROWS.map(({ path }) => path).sort()).toEqual(PARTS.map(({ path }) => path).sort());
    expect(ROWS.filter(({ responsibility }) => responsibility.trim() === "").map(({ path }) => path)).toEqual([]);
    expect(withSurfaces(SPEC, (path) => readFileSync(resolve(jsDir, path), "utf8")) === SPEC).toBe(true);
    const isKnown = (id: string) => (/^[A-Z]+-\d+$/.test(id) ? SPEC.includes(`\n| ${id} | `) || SPEC.includes(`\n| **${id}** | `) || SPEC.includes(`\n### ${id}: `) : new RegExp(`\\n(?:#+ |\\*\\*)${id.replaceAll(".", "\\.")}[ .:]`).test(SPEC));
    expect(ROWS.flatMap(({ path, parents }) => parents.split(", ").filter((id) => !isKnown(id)).map((id) => `${path}: ${id}`))).toEqual([]);
  });

  it.each([
    ["401 lines of code", `${"a();\n".repeat(401)}// one\n\n/* two\nthree */`, ["lines"]],
    ["21 public methods", `export default class A { ${Array.from({ length: 21 }, (_, i) => `m${i}() {}`).join(" ")} }`, ["methods"]],
    ["21 fields", `export default class A { ${Array.from({ length: 21 }, (_, i) => `_f${i} = 1;`).join(" ")} }`, ["fields"]],
    ["16 exports", Array.from({ length: 16 }, (_, i) => `export const c${i} = 1;`).join("\n"), ["exports"]],
    ["nothing at the limits", `${"a();\n".repeat(382)}export default class A {\n${Array.from({ length: 20 }, (_, i) => `m${i}() {} f${i} = "//"; _p${i}() {}`).join(" ")} }\n${Array.from({ length: 15 }, (_, i) => `export const c${i} = 1;`).join("\n")}\nexport type T = 1;\n// a comment`, []],
  ])("AT-ARC-04a should find %s", (_name, source, sizes) => {
    expect(sizesOverLimit(part("a.ts", "Entity", source))).toEqual(sizes);
  });

  it("AT-ARC-04b should find no part over the limits of its size but the exceptions", () => {
    expect(codeLineCount("a();\n\n// b\nc(); // d\n/* e\nf(); */\ng(`\n//\n`);")).toBe(5);
    expect(found(sizesOverLimit)).toEqual(allowedBy("AT-ARC-04"));
  });

  it.each([
    ["a table by its name", "Framework", "export const openStateMachine = Object.freeze({});", ["openStateMachine"]],
    ["a table by its rows", "Adapter", 'import { cell, row } from "../stateTable.ts"; const moves = { go: row(["a"], [cell("a", [])]) };', ["moves"]],
    ["the table alone beside a function that makes its rows", "Framework", 'import { cell, row } from "../stateTable.ts"; const go = (to: string) => row(["a"], [cell(to, [])]); const moves = { go: go("a"), stop: row(["a"], []) };', ["moves"]],
    ["nothing in a use case", "Use Case", "export const openStateMachine = Object.freeze({});", []],
    ["nothing in another call of row()", "Framework", "const line = row(1);", []],
  ])("AT-ARC-05a should find %s", (_name, layer, source, tables) => {
    expect(outerStateTables(part("classes/A.ts", layer, source))).toEqual(tables);
  });

  it("AT-ARC-05b should find no table of a state machine in Adapter and Framework but the ones of the page alone and the exceptions", () => {
    expect(found(outerStateTables)).toEqual(allowedBy("AT-ARC-05"));
  });

  it.each([
    ["a question in Adapter", "Adapter", 'if (window.confirm("x")) f();', ["confirm"]],
    ["a message without the window", "Framework", 'alert("x");', ["alert"]],
    ["a dialog that is handed on", "Framework", "f(globalThis.confirm, alert);", ["confirm", "alert"]],
    ["nothing in a method of the same name", "Framework", "this.dialog.confirm(); const { alert } = this; alert();", []],
  ])("AT-ARC-06a should find %s", (_name, layer, source, dialogs) => {
    expect(browserDialogs(part("classes/A.ts", layer, source))).toEqual(dialogs);
  });

  it("AT-ARC-06b should find no dialog of the browser but in the parts that answer the port of a question and the exceptions", () => {
    expect(found(browserDialogs)).toEqual(allowedBy("AT-ARC-06"));
    expect(KEPT.filter(({ rule, path }) => rule === "AT-ARC-06" && layerOf.get(path) !== "Framework")).toEqual([]);
  });

  it("AT-ARC-07a should find a use case that Framework makes and a call of the browser's file API, and pass the port", () => {
    const source = 'import Write, { type Way } from "../classes/WriteDocumentFile.ts"; import Other from "./Other.ts"; new Write(); new Other(); handle.getFile(); this.port.getFile(handle); window.showSaveFilePicker({}); handle.createWritable();';
    expect(madeUseCases(part("classes/A.ts", "Framework", source), ["classes/WriteDocumentFile.ts"])).toEqual(["Write"]);
    expect(madeUseCases(part("classes/A.ts", "Use Case", source), ["classes/WriteDocumentFile.ts"])).toEqual([]);
    expect(fileApiCalls(part("classes/A.ts", "Adapter", source))).toEqual(["createWritable", "getFile", "showSaveFilePicker"]);
    expect(fileApiCalls(part("classes/A.ts", "Adapter", "this.port.getFile(handle);"))).toEqual([]);
  });

  it("AT-ARC-07b should find no use case made in Adapter and Framework, and no call of the file API but in LocalFileAccess, but the exceptions", () => {
    expect(found((each) => [...madeUseCases(each, USE_CASES), ...fileApiCalls(each)])).toEqual(allowedBy("AT-ARC-07"));
  });

  it.each([
    ["the types of a file", "type A = { handle: FileSystemFileHandle; file: File };", ["File", "FileSystemFileHandle"]],
    ["the clock", "const now = performance.now();", ["performance"]],
    ["the name of an error of the browser", 'if (error.name === "NotFoundError") f();', ["NotFoundError"]],
    ["an error of the browser", "if (error instanceof DOMException) f();", ["DOMException"]],
    ["nothing in the errors of the language", 'throw new RangeError("a"); f("TypeError");', []],
  ])("AT-ARC-08a should find %s in an inner layer", (_name, source, names) => {
    expect(hostNamesInside(part("a.ts", "Use Case", source))).toEqual(names);
    expect(hostNamesInside(part("a.ts", "Adapter", source))).toEqual([]);
  });

  it("AT-ARC-08b should find no name of the browser for files, the clock and errors in the inner layers but the exceptions", () => {
    expect(found(hostNamesInside)).toEqual(allowedBy("AT-ARC-08"));
  });

  it.each([
    ["a calculation", "export const half = (a: number) => Math.floor(a / 2);", ["none"]],
    ["nothing with a name of the page", "export const width = () => window.innerWidth;", []],
    ["nothing with a type of the page", "export const width = (a: Element) => a.clientWidth;", []],
    ["nothing with a library", 'import { marked } from "marked"; marked("a");', []],
  ])("AT-ARC-09a should find %s in an outer layer", (_name, source, names) => {
    expect(nothingFromOutside(part("a.ts", "Adapter", source))).toEqual(names);
    expect(nothingFromOutside(part("a.ts", "Entity", source))).toEqual([]);
  });

  it("AT-ARC-09b should find a reason for each file of Adapter and Framework that uses nothing from outside", () => {
    expect(found(nothingFromOutside)).toEqual(allowedBy("AT-ARC-09"));
  });

  /** Summary: The function shall return what an exception lacks: an open row of the ledger that names the same work, a ruling of the owner, and an end. */
  function gapsOf({ finding, bundle, ruling, end }: (typeof EXCEPTIONS)[number], ledger: string): string[] {
    const row = ledger.split("\n").find((line) => line.startsWith(`| ${finding} | `)) ?? "";
    const isOpen = row.split(" | ").at(-2) === "\u958b\u3044\u3066\u3044\u308b"; // Why: This is the word of the ledger for a row that is open.
    const gaps = { open: isOpen, bundle: bundle !== "" && row.includes(`\u675f ${bundle}\u300c`), ruling: /^JGQA \u554f [A-Z]+\d+/.test(ruling), end: end === BEFORE_RELEASE || /^\d{4}-\d{2}-\d{2}$/.test(end) };
    return Object.entries(gaps).filter(([, isThere]) => !isThere).map(([gap]) => gap);
  }

  it("AT-ARC-10a should find an exception whose row in the ledger is closed or of other work, without a ruling, or without an end", () => {
    const row = "| AT-ARC-01 | `classes/A.ts` | `Controller`\u30fb`Ops` | RVF-9 (K1) | JGQA \u554f SW1 | 2027-01-31 |";
    const [exception] = ruleExceptions(row);
    expect(exception).toEqual({ rule: "AT-ARC-01", path: "classes/A.ts", names: ["Controller", "Ops"], finding: "RVF-9", bundle: "K1", ruling: "JGQA \u554f SW1", end: "2027-01-31" });
    const ledger = "| RVF-9 | High | a | b | c | d | \u958b\u3044\u3066\u3044\u308b | \u675f K1\u300cx\u300d |";
    expect(gapsOf(exception, ledger)).toEqual([]);
    expect(gapsOf(exception, ledger.replace("\u958b\u3044\u3066\u3044\u308b", "\u9589\u3058\u305f"))).toEqual(["open"]);
    expect(gapsOf(exception, ledger.replace("K1", "K10"))).toEqual(["bundle"]);
    expect(gapsOf({ ...exception, ruling: "-", end: "later" }, ledger)).toEqual(["ruling", "end"]);
    expect(gapsOf(ruleExceptions(row.replace(" (K1)", ""))[0], ledger)).toEqual(["open", "bundle"]);
  });

  it("AT-ARC-10b should give each exception an open row of the ledger, a ruling and an end, and each kept part a reason", () => {
    expect(EXCEPTIONS.flatMap((exception) => gapsOf(exception, LEDGER).map((gap) => `${exception.rule} ${exception.path}: ${gap}`))).toEqual([]);
    expect(KEPT.filter(({ reason }) => reason.trim().length < 10)).toEqual([]);
    const isTable = (rule: string) => EXCEPTIONS.some((row) => row.rule === rule) || KEPT.some((row) => row.rule === rule);
    const tableRows = SPEC.split("\n").filter((line) => line.startsWith("| AT-ARC-") && isTable(line.slice(2, 11)) && /^\| AT-ARC-\d+ \| `[\w./]+\.ts` \|/.test(line));
    expect(tableRows.length).toBe(EXCEPTIONS.length + KEPT.length);
  });

  it("AT-ARC-10c should keep a release from carrying an exception of before the release, or of a day that has passed", () => {
    const ends = [BEFORE_RELEASE, "2027-01-30", "2027-01-31", "2027-02-01"];
    const rows = ruleExceptions(ends.map((end) => `| AT-ARC-04 | \`a.ts\` | \`lines\` | RVF-9 (N1) | JGQA \u554f SW1 | ${end} |`).join("\n"));
    expect(overdueExceptions(rows, "2027-01-31").map(({ end }) => end)).toEqual([BEFORE_RELEASE, "2027-01-30"]);
    expect(textOf("tools/release.mjs")).toMatch(/overdueExceptions\(ruleExceptions\(/);
  });

  it.each([
    ["a way of work without a part", part("brotli.ts", "Adapter"), ["role"]],
    ["a part without a way of work", part("formulaSize.ts", "Adapter"), ["way"]],
    ["a verb in Adapter", part("lazy/openMermaid.ts", "Adapter"), ["noun"]],
    ["a verb in Entity", part("clamp.ts", "Entity"), ["noun"]],
    ["nothing in a way of work and a part", part("katexFonts.ts", "Adapter"), []],
    ["nothing in a noun phrase", part("lineEndings.ts", "Entity"), []],
    ["nothing in a file of a class", part("classes/NearView.ts", "Adapter", "export default class NearView {}"), []],
  ])("AT-ARC-12a should find %s in the name of a file of functions alone", (_name, planted, gaps) => {
    expect(nameShapeGaps(planted, WAYS_OF_WORK, NOT_NOUNS)).toEqual(gaps);
  });

  it("AT-ARC-12b should find no name of a file of functions alone that lacks the shape of its layer but the exceptions", () => {
    expect(found((each) => nameShapeGaps(each, WAYS_OF_WORK, NOT_NOUNS))).toEqual(allowedBy("AT-ARC-12"));
  });

  it("AT-ARC-13 should keep the exceptions from growing, and allow for good and outside of the layers only what 5.16.13 says", () => {
    expect(EXCEPTIONS).toHaveLength(MOST_EXCEPTIONS);
    expect(EXCEPTIONS.filter(({ ruling, end }) => ruling !== "JGQA \u554f SW1" || end !== BEFORE_RELEASE)).toEqual([]);
    expect(KEPT.filter(({ rule }) => !["AT-ARC-05", "AT-ARC-06", "AT-ARC-07", "AT-ARC-09"].includes(rule))).toEqual([]);
    expect(ROWS.filter(({ path, layer }) => layer === OUTSIDE && path !== "main.ts" && !path.endsWith("Wiring.ts"))).toEqual([]);
  });

  it("AT-ARC-11 should find a class that is exported in each file of src/js/classes", () => {
    const classes = PARTS.filter(({ path }) => path.startsWith("classes/"));
    expect(classes.filter(({ source }) => exportsOf(source).classes.length === 0).map(({ path }) => path)).toEqual([]);
  });
});
