// Spec: 11-b, AT-MRO-01, AT-MRO-02, AT-MRO-03, AT-MRO-04, AT-MRO-05, AT-MRO-06, AT-MRO-07, AT-MRO-08, AT-MRO-09, AT-MRO-11, AT-MRO-12, AT-MRO-13.
// Why: The JSON originals (spec/data) are the source of the glossary, the ID tables, the state diagrams and the state transition tables of the spec, and the help lives in one file per language; these tests keep the code and the spec equal to them.

import { describe, it, expect } from "vitest";
import { readFileSync, mkdtempSync, mkdirSync, copyFileSync, cpSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import {
  SOURCES,
  SPEC_OUTPUT,
  readOriginal,
  checkOriginals,
  glossaryProblems,
  idRegistryProblems,
  stateMachineProblems,
  glossaryTable,
  idRegistryTables,
  run,
  specOutputOf,
  specWithOriginals,
  stateMachineDiagram,
  stateMachineTable,
  alternativesOf,
  triggersOf,
} from "../../tools/specTables.mjs";
import { HELP_LANGUAGES, HELP_PARTS, helpFileOf, helpFiles, helpPartsOf, expandHelp, readExpandedIndexHtml } from "../../tools/helpFiles.mjs";
import { withUiTexts } from "../../tools/uiTexts.mjs";
import { LAUNCHER_SPEC, launcherGlossaryTable, launcherIdTable, launcherProblems, launcherSpecOf, readLauncherOriginals, run as runLauncherTables } from "../../tools/launcherTables.mjs";
import { blockEditStateMachine } from "../js/blockEditTransitions.ts";
import { renderWaitStateMachine } from "../js/classes/BlockEditController.ts";
import { paletteGestureStateMachine, paletteDisplayStateMachine } from "../js/classes/EditPalette.ts";
import { saveOperationStateMachine } from "../js/classes/RunOneSave.ts";
import { libraryStateMachine } from "../js/classes/LibraryLoader.ts";
import { pageStartupStateMachine } from "../js/pageStartupTransitions.ts";
import { codeEditModeStateMachine } from "../js/codeEditTransitions.ts";
import { backgroundTaskStateMachine } from "../js/classes/BackgroundTask.ts";
import { documentDrawingStateMachine } from "../js/documentDrawingTransitions.ts";
import { imageZoomStateMachine } from "../js/imageZoomTransitions.ts";
import { panGestureStateMachine } from "../js/panGestureTransitions.ts";
import { linkedOpeningStateMachine, linkedDeliveryStateMachine, linkedReceiptStateMachine } from "../js/runLinkedTransitions.ts";
import { launcherLinkStateMachine } from "../js/launcherLinkTransitions.ts";
import { jsonLayerStateMachine } from "../js/nearScreenRange.ts";
import { findReplaceStateMachine } from "../js/findReplaceTransitions.ts";
import { eventTimerStateMachine } from "../js/classes/EventTimer.ts";
import { indexStageStateMachine } from "../js/indexStageTransitions.ts";
import { topEditorStateMachine } from "../js/classes/TopEditor.ts";
import { helpPressStateMachine } from "../js/classes/HelpPress.ts";
import { spellCheckStateMachine } from "../js/classes/SpellPanel.ts";
import { themeStateMachine } from "../js/classes/ChangeTheme.ts";
import { viewStateMachine } from "../js/viewKindTransitions.ts";
import { UNEXPECTED } from "../js/stateTable.ts";
import type { TableEntry, Transition } from "../js/stateTable.ts";
import type { IdRegistry, MachineTransition, StateMachine } from "../../tools/specTables.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
// Why: The launcher spec keeps its own ID registry and glossary as tables (BOSS decision 2026-12-14, its OPI-2); the registry here holds only the launcher prefixes that these two specs cite.
const SPECS = ["spec/grsmd_gen2_spec_ja.md", "spec/gen2_prerelease_test_spec_ja.md"];
const CHANGELOGS = ["spec/grsmd_gen2_spec_changelog_ja.md", "spec/gen2_prerelease_test_spec_changelog_ja.md"];
const readText = (path: string) => readFileSync(resolve(root, path), "utf8").replace(/\r\n/g, "\n");
const machines = (): StateMachine[] => readOriginal(root, "states").doc.stateMachines;
const machine = (name: string) => machines().find((m) => m.name === name) as StateMachine;

const CODE_TABLES: Record<string, Readonly<Record<string, Readonly<Record<string, TableEntry | null>>>>> = {
  blockEditStateMachine,
  paletteGestureStateMachine,
  saveOperationStateMachine,
  paletteDisplayStateMachine,
  libraryStateMachine,
  pageStartupStateMachine,
  codeEditModeStateMachine,
  backgroundTaskStateMachine,
  renderWaitStateMachine,
  topEditorStateMachine,
  viewStateMachine,
  themeStateMachine,
  helpPressStateMachine,
  spellCheckStateMachine,
  documentDrawingStateMachine,
  indexStageStateMachine,
  imageZoomStateMachine,
  panGestureStateMachine,
  linkedOpeningStateMachine,
  linkedDeliveryStateMachine,
  linkedReceiptStateMachine,
  launcherLinkStateMachine,
  jsonLayerStateMachine,
  findReplaceStateMachine,
  eventTimerStateMachine,
};

// Why: The code and the diagrams write the end of the gesture handling as "[*]", the originals as "final".
const codeTarget = (target: string) => (target === "final" ? "[*]" : target);

/** Summary: The type shall be a state machine as a JSON file may hold it, a wrong one included, because the checks are there to find those. */
type LooseMachine = { name: string; xSection?: string; states: string[]; transitions: Record<string, unknown>[]; unhandled: Record<string, unknown>[]; xTriggers?: unknown };

/** Summary: The function shall return a code table entry (a cell, a choice or null) as plain alternatives. */
function codeAlternatives(
  entry: TableEntry | null,
): { guard: string | null; to: string; actions: string[] }[] {
  if (!entry || entry === UNEXPECTED) return [];
  return ((Array.isArray(entry) ? entry : [entry]) as Transition[]).map((c) => ({ guard: c.guard ?? null, to: c.to, actions: [...c.actions] }));
}

/** Summary: The function shall return the transitions of one pair of an original in the form of codeAlternatives (the "else" guard is no guard in the code). */
function originalAlternatives(
  m: StateMachine,
  source: string,
  trigger: string,
): { guard: string | null; to: string; actions: string[] }[] {
  return alternativesOf(m, source, trigger)
    .filter((a): a is MachineTransition => "target" in a)
    .map((a) => ({ guard: a.guard && a.guard !== "else" ? a.guard : null, to: codeTarget(a.target), actions: a.effect ?? [] }));
}

/** Summary: The function shall return the spec as it is and as the originals make it, as lines. */
function specLines(): { actual: string[]; expected: string[] } {
  const { actual, expected } = specOutputOf(root);
  return { actual: actual.split(/\r?\n/), expected: expected.split(/\r?\n/) };
}

/** Summary: The function shall return how many times the lines stand in a text one after the other. */
const timesIn = (text: string[], lines: string[]) => text.join("\n").split(`\n${lines.join("\n")}\n`).length - 1;

/** Summary: The function shall return the section names (data-help-section or data-guide-section) of a help part, in order. */
function sectionsOf(part: string): string[] {
  return [...part.matchAll(/data-(?:help|guide)-section="([^"]+)"/g)].map((m) => m[1]);
}

describe("AT-MRO the JSON originals and tools/specTables.mjs (NDD machine-readable sources, A.6)", () => {
  it("AT-MRO-01 should pass the checks of the tool with the glossary, the ID registry and the state transition tables", () => {
    expect(checkOriginals(root)).toEqual([]);
    expect(machines().map((m) => m.name).sort()).toEqual(Object.keys(CODE_TABLES).sort());
  });

  it("AT-MRO-02a should find by the glossary checks a missing or unknown key, a bad key, a missing language, a bad rename and a duplicate key", () => {
    const term = (key: string) => ({ key, label: { en: "Gap", ja: "x" }, definition: { en: "A place.", ja: "y" } });
    const rename = { from: "hole", version: "unreleased", reason: { en: "r", ja: "r" }, basis: "B1" };
    expect(glossaryProblems({ terms: [term("gap")] })).toEqual([]);
    expect(glossaryProblems({ terms: [{ ...term("gap"), xSpecTerm: "x (Gap)", renames: [rename], avoid: ["hole"], checkedBasis: "V6" }] })).toEqual([]);
    expect(glossaryProblems({ terms: [{ ...term("gap"), label: { en: "Gap", "en-US": "Gap", ja: "x" } }] })).toEqual([]);
    expect(glossaryProblems({ terms: [term("gap"), term("gap")] })).toEqual(["glossary: duplicate key gap"]);
    expect(glossaryProblems({ terms: [term("Gap")] })).toEqual(['terms[0]: key "Gap" is not camelCase']);
    expect(glossaryProblems({ terms: [term("gap2")] })).toEqual(["terms[0]: key gap2 ends with a number"]);
    expect(glossaryProblems({ terms: [{ ...term("gap"), label: { ja: "x" } }] })).toEqual(['terms[0].label: no "en" text']);
    expect(glossaryProblems({ terms: [{ ...term("gap"), definition: { en: "A place." } }] })).toEqual(['terms[0].definition: no "ja" text']);
    expect(glossaryProblems({ terms: [{ ...term("gap"), label: { en: "Gap", ja: "x", EN: "Gap" } }] })).toEqual(['terms[0].label: bad language tag "EN"']);
    expect(glossaryProblems({ terms: [{ ...term("gap"), owner: "a" }] })).toEqual(['terms[0]: unknown key "owner"']);
    expect(glossaryProblems({ terms: [{ ...term("gap"), renames: [{ ...rename, version: "v1" }] }] })).toEqual([
      "terms[0].renames[0]: version is neither YYYYMMDDTHHMMSSZ nor unreleased",
    ]);
    expect(glossaryProblems({ terms: [{ ...term("gap"), avoid: "hole" }] })).toEqual(["terms[0]: avoid is not an array of words"]);
    expect(glossaryProblems({ terms: [{ key: "gap", label: { en: "a|b", ja: "x" } }] })).toEqual([
      'terms[0]: missing key "definition"',
      'terms[0].label.en: holds "|" or a line break, which a table cell cannot',
    ]);
    expect(glossaryProblems({ terms: [null] })).toEqual(["terms[0]: not an object"]);
    expect(glossaryProblems({ terms: {} })).toEqual(["glossary: terms is not an array"]);
  });

  it("AT-MRO-02b should find by the registry checks a bad prefix, a word listed twice, an optional key and a missing language", () => {
    const row = (prefix: string) => ({ prefix, standsFor: "Invariant", meaning: { en: "a", ja: "b" }, section: "2" });
    const tag = (word: string) => ({ tag: word, meaning: { en: "a", ja: "b" }, source: "records" });
    expect(idRegistryProblems({ prefixes: [row("INV"), row("AT-BEC-TS")], xRecordTags: [tag("NE")], xNotIds: ["UTF"] })).toEqual([]);
    expect(idRegistryProblems({ prefixes: [row("INV"), row("INV")] })).toEqual(["registry: INV is there twice (prefixes, xRecordTags and xNotIds together)"]);
    expect(idRegistryProblems({ prefixes: [row("INV")], xNotIds: ["INV"] })).toEqual(["registry: INV is there twice (prefixes, xRecordTags and xNotIds together)"]);
    expect(idRegistryProblems({ prefixes: [row("inv")] })).toEqual(['prefixes[0]: bad prefix "inv"']);
    expect(idRegistryProblems({ prefixes: [{ ...row("INV"), note: "x" }] })).toEqual(['prefixes[0]: unknown key "note"']);
    expect(idRegistryProblems({ prefixes: [{ ...row("INV"), meaning: { en: "a" } }] })).toEqual(['prefixes[0].meaning: no "ja" text']);
    expect(idRegistryProblems({ prefixes: [], xRecordTags: [{ ...tag("NE"), source: "" }] })).toEqual(["xRecordTags[0].source: empty or not a string"]);
    expect(idRegistryProblems({ prefixes: [], xNotIds: "UTF" })).toEqual(["registry: xNotIds is not an array"]);
  });

  it("AT-MRO-02c should find by the state machine checks an uncovered pair, a bad guard order, an unknown state, a pseudo state name, a bad handling and a bad note", () => {
    const good = (): LooseMachine => ({
      name: "doorStateMachine",
      xSection: "11-x",
      states: ["closed", "open"],
      transitions: [
        { source: "initial", target: "closed", trigger: "appStarted" },
        { source: "closed", target: "open", trigger: "opened", guard: "isUnlocked", effect: ["swing"] },
        { source: "open", target: "closed", trigger: "closed" },
      ],
      unhandled: [
        { source: "closed", trigger: "opened", handling: "ignore", guard: "else" },
        { source: "closed", trigger: "closed", handling: "ignore" },
        { source: "open", trigger: "opened", handling: "error" },
      ],
    });
    const problems = (change: (m: LooseMachine) => void) => {
      const m = good();
      change(m);
      return stateMachineProblems({ stateMachines: [m] }).map((p) => p.replace(/^stateMachines\[0\] \w+/, "m"));
    };
    expect(problems(() => {})).toEqual([]);
    expect(problems((m) => m.unhandled.splice(2, 1))).toEqual(["m opened x open: neither a transition nor an unhandled entry"]);
    expect(problems((m) => m.unhandled.splice(0, 1))).toEqual(['m opened x closed: the guarded alternatives do not end with "else"']);
    expect(problems((m) => delete m.transitions[1].guard)).toEqual(["m opened x closed: an alternative without a guard among guarded ones"]);
    expect(problems((m) => (m.unhandled[1].guard = "else"))).toEqual(['m closed x closed: "else" without a guard before it']);
    expect(problems((m) => m.transitions.splice(2, 0, { source: "closed", target: "closed", trigger: "opened", guard: "isUnlocked" }))).toEqual([
      "m opened x closed: guard isUnlocked twice",
    ]);
    expect(problems((m) => (m.transitions[2].target = "ajar"))).toEqual(["m.transitions[2]: unknown target ajar"]);
    expect(problems((m) => (m.unhandled[2].handling = "warn"))).toEqual(['m.unhandled[2]: handling "warn" is neither ignore nor error']);
    expect(problems((m) => (m.unhandled[0].guard = "isLocked"))).toEqual([
      'm.unhandled[0]: the guard of an unhandled entry is not "else"',
      'm opened x closed: the guarded alternatives do not end with "else"',
    ]);
    expect(problems((m) => (m.transitions[1].guard = "is unlocked"))).toEqual(['m.transitions[1]: bad guard "is unlocked"']);
    expect(problems((m) => (m.transitions[1].effect = []))).toEqual(["m.transitions[1]: effect is not a non-empty array of names"]);
    expect(problems((m) => (m.transitions[1].xNote = { ja: "a | b" }))).toEqual(['m.transitions[1].xNote.ja: holds "|" or a line break, which a table cell cannot']);
    expect(problems((m) => (m.name = "Door"))).toEqual(['m: name "Door" is not a value name ending in StateMachine']);
    expect(problems((m) => m.transitions.splice(0, 1))).toEqual(["m: no initial transition"]);
    expect(problems((m) => delete m.xSection)).toEqual(['m: missing key "xSection"']);
    const twin = (name: string, xSection: string) => ({ ...good(), name, xSection });
    expect(stateMachineProblems({ stateMachines: [twin("oneStateMachine", "11-g"), twin("twoStateMachine", "11-g (2)")] })).toEqual([]);
    expect(stateMachineProblems({ stateMachines: [twin("oneStateMachine", "11-g"), twin("twoStateMachine", "11-g (1)")] })).toEqual([
      "stateMachines: oneStateMachine and twoStateMachine have the same xSection 11-g",
    ]);
    expect(problems((m) => (m.xTriggers = [{ trigger: "opened" }]))).toEqual([
      "m.transitions[2]: trigger closed is not in xTriggers",
      "m.unhandled[1]: trigger closed is not in xTriggers",
    ]);
    expect(problems((m) => (m.xTriggers = [null]))).toEqual(["m.xTriggers[0]: not an object with a camelCase trigger"]);
    expect(problems((m) => (m.unhandled = {} as []))).toEqual(["m: unhandled is not an array"]);
    expect(problems((m) => m.transitions.push(null as unknown as Record<string, unknown>))).toEqual(["m.transitions[3]: not an object"]);
    expect(problems((m) => (m.states[0] = "initial"))).toContain('m: state "initial" takes a name that A.6 or this tool keeps for a pseudo state');
    expect(problems((m) => (m.states[1] = "final"))).toContain('m: state "final" takes a name that A.6 or this tool keeps for a pseudo state');
  });

  it("AT-MRO-03 should give each state machine of the originals the states, the triggers and the cells of the code table", () => {
    for (const [name, table] of Object.entries(CODE_TABLES)) {
      const m = machine(name);
      const triggers = Object.keys(table);
      expect([...triggersOf(m)].sort(), name).toEqual([...triggers].sort());
      for (const trigger of triggers) {
        expect(Object.keys(table[trigger]), `${name} ${trigger}: the states of the code row`).toEqual(m.states);
        for (const state of m.states) {
          expect(originalAlternatives(m, state, trigger), `${name} ${trigger} x ${state}`).toEqual(codeAlternatives(table[trigger][state]));
          const isError = m.unhandled?.some((entry) => entry.source === state && entry.trigger === trigger && entry.handling === "error") === true;
          expect(table[trigger][state] === UNEXPECTED, `${name} ${trigger} x ${state}: unexpected`).toBe(isError);
        }
      }
    }
  });

  it("AT-MRO-04 should find in the spec the diagram of each state machine as the tool makes it, once", () => {
    const { actual } = specLines();
    for (const m of machines()) expect(timesIn(actual, ["```mermaid", ...stateMachineDiagram(m), "```"]), m.name).toBe(1);
  });

  it("AT-MRO-05a should find in the spec the state transition table of each state machine as the tool makes it, once", () => {
    const { actual } = specLines();
    for (const m of machines()) expect(timesIn(actual, stateMachineTable(m)), m.name).toBe(1);
  });

  it("AT-MRO-05b should write in the made table an unhandled pair with the mark of ignore or error (the legend of 11-b) and the end with its mark, join guards in order, and write every transition in the diagram", () => {
    const m = {
      name: "doorStateMachine",
      xSection: "11-x",
      states: ["closed", "open"],
      xTriggers: [{ trigger: "opened", note: { ja: "INV-1" } }, { trigger: "closed" }],
      transitions: [
        { source: "initial", target: "closed", trigger: "appStarted" },
        { source: "closed", target: "open", trigger: "opened", guard: "isUnlocked&&isDry", effect: ["swing", "creak"] },
        { source: "open", target: "final", trigger: "closed" },
      ],
      unhandled: [
        { source: "closed", trigger: "opened", handling: "ignore", guard: "else" },
        { source: "closed", trigger: "closed", handling: "ignore" },
        { source: "open", trigger: "opened", handling: "error" },
      ],
    };
    expect(stateMachineProblems({ stateMachines: [m] })).toEqual([]);
    expect(stateMachineTable(m)).toEqual([
      "| \u51fa\u6765\u4e8b \\ \u4eca\u306e\u72b6\u614b | closed | open |",
      "| --- | --- | --- |",
      "| opened (INV-1) | [isUnlocked \u304b\u3064 isDry] \u2192 open / swing, creak\u30fb[else] \u2014 | \u7570\u5e38 |",
      "| closed | \u2014 | \u2192 (\u7d42\u4e86) |",
    ]);
    expect(stateMachineDiagram(m)).toEqual(["stateDiagram-v2", "    [*] --> closed : appStarted", "    closed --> open : opened if isUnlocked and isDry", "    open --> [*] : closed"]);
  });

  it("AT-MRO-05c should give a final state no column, and not let it be a source", () => {
    const m = {
      name: "lampStateMachine",
      xSection: "11-x",
      states: ["on", "broken"],
      finalStates: ["broken"],
      transitions: [
        { source: "initial", target: "on", trigger: "appStarted" },
        { source: "on", target: "broken", trigger: "dropped" },
      ],
    };
    expect(stateMachineProblems({ stateMachines: [m] })).toEqual([]);
    expect(stateMachineTable(m)).toEqual(["| \u51fa\u6765\u4e8b \\ \u4eca\u306e\u72b6\u614b | on |", "| --- | --- |", "| dropped | \u2192 broken |"]);
    m.transitions.push({ source: "broken", target: "on", trigger: "dropped" });
    expect(stateMachineProblems({ stateMachines: [m] })).toEqual(["stateMachines[0] lampStateMachine.transitions[2]: a final state is a source"]);
  });

  it("AT-MRO-06 should find in the spec the glossary table as the tool makes it, once", () => {
    expect(timesIn(specLines().actual, glossaryTable(readOriginal(root, "glossary").doc))).toBe(1);
  });

  it("AT-MRO-07a should find every ID prefix of the main spec and the test spec in the ID registry, a record tag or a word the registry lists as no ID", () => {
    const { doc } = readOriginal(root, "ids");
    const known = new Set([...doc.prefixes.map((r) => r.prefix), ...doc.xRecordTags.map((r) => r.tag), ...doc.xNotIds]);
    const unknown = new Set();
    for (const path of [...SPECS, ...CHANGELOGS]) {
      const text = readText(path);
      for (const m of text.matchAll(/(?<![\w-])([A-Z][A-Z0-9]*(?:-[A-Z][A-Z0-9]*)*)-\d+[a-z]?(?!\w)/g)) {
        if (!known.has(m[1])) unknown.add(m[1]);
      }
      // Why: PRT-A01 puts section letters before the number (prefix PRT), and FR-L10 carries them in its prefix (FR-L).
      for (const m of text.matchAll(/(?<![\w-])([A-Z][A-Z0-9]*)-([A-Z]{1,2})\d+(?!\w)/g)) {
        if (known.has(m[0])) continue;
        if (!known.has(`${m[1]}-${m[2]}`) && m[1] !== "PRT") unknown.add(`${m[1]}-${m[2]}`);
      }
    }
    expect([...unknown]).toEqual([]);
  });

  it("AT-MRO-07b should find every prefix and record tag of the registry used in a spec or in the findings ledger", () => {
    const { doc } = readOriginal(root, "ids");
    // Why: The generated tables of the registry itself (B.2) name every prefix, so they are no use of one.
    const text = [...SPECS, ...CHANGELOGS, "spec/review_findings_ja.md"].map(readText).join("\n").replace(idRegistryTables(doc).join("\n"), "");
    const cited = (word: string) => new RegExp(`(?<![\\w-])${word}-?[A-Z]{0,2}\\d`).test(text);
    // Why: An AT family is used by its AT.2 row (the next test), and a prefix with no ID yet is used by the file its section names (e.g. RVF and its ledger).
    const named = (row: IdRegistry["prefixes"][number]) => row.prefix.startsWith("AT-") || (/^spec\/[\w.]+\.md$/.test(row.section) && readText(row.section).includes(row.prefix));
    const unused = [...doc.prefixes.filter((r) => !cited(r.prefix) && !named(r)).map((r) => r.prefix), ...doc.xRecordTags.filter((r) => !cited(r.tag)).map((r) => r.tag)];
    expect(unused).toEqual([]);
  });

  it("AT-MRO-07c should keep the AT families of the registry for AT.2 exactly the families of the test spec AT.2", () => {
    const { doc } = readOriginal(root, "ids");
    const text = readText(SPECS[1]);
    const families = text
      .slice(text.indexOf("\n### AT.2 "), text.indexOf("\n### AT.3 "))
      .split("\n")
      .flatMap((l) => {
        const m = /^\| (AT-[A-Z0-9]+(?:-[A-Z][A-Z0-9]*)*) \| /.exec(l);
        return m ? [m[1]] : [];
      });
    const registered = doc.prefixes.filter((r) => r.prefix.startsWith("AT-") && r.section.endsWith(" AT.2")).map((r) => r.prefix);
    expect([...registered].sort()).toEqual([...families].sort());
  });

  it("AT-MRO-08 should exit 0 for --check on the originals and 1 on a broken one, write the spec with no option, print its table for a table kind and exit 2 for a wrong kind or name", () => {
    const spawn = (script: string, ...args: string[]) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
    const script = resolve(root, "tools/specTables.mjs");
    expect(spawn(script, "--check")).toMatchObject({ status: 0, stdout: "", stderr: "" });
    const states = spawn(script, "states", "saveOperationStateMachine");
    expect(states.status).toBe(0);
    expect(states.stdout).toContain(stateMachineTable(machine("saveOperationStateMachine")).join("\n"));
    expect(states.stdout).toContain(stateMachineDiagram(machine("saveOperationStateMachine")).join("\n"));
    expect(run(root, ["toString"]).code).toBe(2);
    expect(run(root, ["states", "noSuchStateMachine"]).code).toBe(2);
    expect(run(root, ["--check", "extra"]).code).toBe(2);
    expect(run(root, ["states", "saveOperationStateMachine", "extra"]).code).toBe(2);
    const copy = mkdtempSync(join(tmpdir(), "grsmd-mro-"));
    try {
      mkdirSync(join(copy, "spec/data"), { recursive: true });
      for (const path of [...Object.values(SOURCES), SPEC_OUTPUT]) copyFileSync(resolve(root, path), join(copy, path));
      const spec = readFileSync(join(copy, SPEC_OUTPUT), "utf8");
      expect(spec).toContain(" --> preparing : saveRequested");
      writeFileSync(join(copy, SPEC_OUTPUT), spec.replace(" --> preparing : saveRequested", " --> idle : saveRequested"));
      expect(run(copy, ["--check"])).toMatchObject({ code: 1, lines: [expect.stringContaining(`${SPEC_OUTPUT}: differs from the originals`)] });
      expect(run(copy, [])).toEqual({ code: 0, lines: [`written: ${SPEC_OUTPUT}`] });
      expect(readFileSync(join(copy, SPEC_OUTPUT), "utf8")).toBe(spec);
      writeFileSync(join(copy, SOURCES.ids), "{ not json");
      const broken = run(copy, ["--check"]);
      expect(broken.code).toBe(1);
      expect(broken.lines[0]).toMatch(/^spec\/data\/id-registry\.json: cannot read the JSON/);
    } finally {
      rmSync(copy, { recursive: true, force: true });
    }
  }, 30_000); // Why: It starts node twice and reads the whole spec several times, which passes 5 s on a busy PC.

  it("AT-MRO-11 should replace only the tables and the diagrams of their sections, and refuse a missing place and a table without an original", () => {
    const glossary = { terms: [{ key: "gap", label: { en: "Gap", ja: "G" }, definition: { en: "d", ja: "D {{TXT-1 Edit}}" } }] };
    const ids = { prefixes: [{ prefix: "INV", standsFor: "Invariant", meaning: { en: "m", ja: "M" }, section: "2" }], xRecordTags: [{ tag: "NE", meaning: { en: "m", ja: "N" }, source: "records" }], xNotIds: [] };
    const lamp = (name: string, xSection: string, state: string) => ({ name, xSection, states: [state], transitions: [{ source: "initial", target: state, trigger: "started" }, { source: state, target: "final", trigger: "ended" }] });
    const states = { stateMachines: [lamp("oneStateMachine", "11-g", "on"), lamp("twoStateMachine", "11-g (2)", "off")] };
    // Why: The escapes are the headings and the head cells of the spec, which is Japanese, so this file stays ASCII.
    const head = "| \u51fa\u6765\u4e8b \\ \u4eca\u306e\u72b6\u614b |";
    const section = (diagram: string[], table: string[]) => ["```mermaid", ...diagram, "```", "between", ...table, "after"];
    const spec = (machineTables: string[][], glossaryRows: string[], idRows: string[]) =>
      ["## \u7528\u8a9e\u96c6", "", "intro", "", ...glossaryRows, "", "**more**", "", "| a | b |", "", "**11-g two**", "", ...machineTables.flat(), "**11-h next**", "", "```mermaid", "flowchart TD", "```", "", "### B.2 ids", "", ...idRows].join("\r\n");
    const old = spec([section(["old"], [`${head} x |`, "| old |"]), section([], [`${head} y |`])], ["| old |", "| old |"], ["| old |"]);
    const made = specWithOriginals(old, { glossary, ids, states } as never);
    const [one, two] = states.stateMachines;
    expect(made).toBe(
      spec(
        [section(stateMachineDiagram(one), stateMachineTable(one)), section(stateMachineDiagram(two), stateMachineTable(two))],
        ["| \u7528\u8a9e | \u5b9a\u7fa9 |", "| --- | --- |", "| G | D Edit |"],
        idRegistryTables(ids),
      ),
    );
    expect(specWithOriginals(made, { glossary, ids, states } as never)).toBe(made);
    expect(() => specWithOriginals(old, { glossary, ids, states: { stateMachines: [one] } } as never)).toThrow("2 state transition tables, and spec/data/state-machines.json has 1 state machines");
    expect(() => specWithOriginals(old, { glossary, ids, states: { stateMachines: [one, lamp("twoStateMachine", "11-x", "off")] } } as never)).toThrow("no section");
    expect(() => specWithOriginals(old, { glossary, ids, states: { stateMachines: [one, lamp("twoStateMachine", "11-g (3)", "off")] } } as never)).toThrow("twoStateMachine: no diagram or no table at 11-g (3)");
    expect(() => specWithOriginals(old.replace("### B.2 ids", ""), { glossary, ids, states } as never)).toThrow("no section");
  });
});

describe("AT-MRO-12 the glossary and the ID registry of the launcher spec (tools/launcherTables.mjs, owner ruling JGQA LO4)", () => {
  it("AT-MRO-12a should pass the checks with the originals, find in the launcher spec what the tool makes, and find in the registry every prefix the launcher spec uses", () => {
    expect(runLauncherTables(root, ["--check"])).toEqual({ code: 0, lines: [] });
    expect(runLauncherTables(root, ["--all"]).code).toBe(2);
    const { ids } = readLauncherOriginals(root);
    const known = new Set([...ids.prefixes.map((row) => ("xMainPrefix" in row ? row.xMainPrefix : row.prefix)), ...ids.xRecordTags.map((row) => row.tag)]);
    // Why: An ID is a prefix, a hyphen and a number, or a prefix that ends with a letter right before the number (SC-L1, FR-L07).
    const used = [...readText(LAUNCHER_SPEC).matchAll(/(?<![\w-])(?:([A-Z]+(?:-[A-Z]+)*)-\d+|([A-Z]+-[A-Z])\d+)(?![\w-])/g)].map((m) => m[1] ?? m[2]).filter((prefix) => !/^PRT-/.test(prefix)); // Why: PRT-A01 puts section letters before the number (prefix PRT).
    const notIds = ["UTF", "RFC", "SHA", "ADR"]; // Why: ADR-0 stands only in the copied checklist of ANMS.
    expect([...new Set(used)].filter((prefix) => !known.has(prefix) && !notIds.includes(prefix))).toEqual([]);
  });

  it("AT-MRO-12b should show the words of the main original in a shared row, and find a wrong reference, a term written twice and a bad row", () => {
    const main = { key: "gap", id: "TRM-1", label: { en: "Gap", ja: "x" }, definition: { en: "the place of {{TXT-1 Edit}}", ja: "y" } };
    const own = { key: "slot", id: "TRM-2", label: { en: "Slot", ja: "z" }, definition: { en: "a comment", ja: "w" }, provisional: "OPI-3" };
    const mainIds = { prefixes: [{ prefix: "INV", standsFor: "Invariant", meaning: { en: "A rule" }, section: "2" }], xRecordTags: [{ tag: "PL", meaning: { en: "A ruling" }, source: "records" }] };
    const originals = (terms: object[], prefixes: object[] = []) => ({ glossary: { terms }, ids: { prefixes, xRecordTags: [] }, mainGlossary: { terms: [main] }, mainIds }) as unknown as ReturnType<typeof readLauncherOriginals>;
    const good = originals([own, { xMainTerm: "TRM-1" }], [{ xMainPrefix: "INV", section: "A" }, { xMainPrefix: "PL", section: "B", xNote: { en: "Old" } }]);
    expect(launcherProblems(good)).toEqual([]);
    expect(launcherGlossaryTable(good).slice(2)).toEqual(["| slot | Slot | a comment | \u2014 | \u2014 | (provisional: OPI-3) |", "| gap | Gap | the place of Edit | \u2014 | \u2014 | \u2014 |"]);
    expect(launcherIdTable(good).slice(2)).toEqual(["| INV | Invariant | A rule | A |", "| PL | \u2014 | A ruling. Old | B |"]);
    const file = "spec/data/launcher-glossary.json";
    expect(launcherProblems(originals([{ xMainTerm: "TRM-9" }]))).toEqual([`${file}: spec/data/glossary.json has no TRM-9`]);
    expect(launcherProblems(originals([{ ...main, id: "TRM-3" }]))).toEqual([`${file}: duplicate key gap (name a main term by xMainTerm)`]);
    expect(launcherProblems(originals([{ ...own, id: "TRM-1" }]))).toEqual([`${file}: duplicate id TRM-1`]);
    expect(launcherProblems(originals([], [{ xMainPrefix: "ZZ", section: "A" }, { prefix: "bg", standsFor: "s", meaning: { en: "m" }, section: "1" }]))).toEqual([
      "spec/data/launcher-id-registry.json: row 1: spec/data/id-registry.json has no ZZ",
      'spec/data/launcher-id-registry.json: row 2: bad prefix "bg"',
    ]);
    expect(() => launcherSpecOf("# nothing", good)).toThrow(`${LAUNCHER_SPEC}: no section`);
  });
});

describe("AT-MRO-13 the build step stops on a broken original and on an old output (tools/originals.mjs)", () => {
  it("AT-MRO-13 should throw from the plugin help-files for each original of spec/data that is broken or changed without npm run generate", () => {
    const copy = mkdtempSync(join(tmpdir(), "grsmd-build-"));
    try {
      for (const folder of ["spec", "src/js", "src/help"]) mkdirSync(join(copy, folder), { recursive: true });
      cpSync(resolve(root, "spec/data"), join(copy, "spec/data"), { recursive: true });
      cpSync(resolve(root, "src/help"), join(copy, "src/help"), { recursive: true });
      const documents = [...SPECS, "spec/grsmd_launcher_spec_en.md", "src/index.html", "src/js/fileTypes.ts", "src/js/uiTexts.ts"];
      for (const path of documents) copyFileSync(resolve(root, path), join(copy, path));
      const hook = helpFiles(copy).transformIndexHtml as unknown as { handler: (html: string) => string };
      const build = () => hook.handler(readFileSync(join(copy, "src/index.html"), "utf8"));
      expect(build()).toContain('<button id="editBtn">Edit</button>');
      const changes = [
        [SOURCES.states, '"trigger": "saveRequested"', '"trigger": "saveAsked"'],
        [SOURCES.states, '"xSection": "11-e"', '"xSection": "11-f"'],
        [SOURCES.glossary, '"en": "Index"', '"en": "Contents"'],
        [SOURCES.glossary, '"key": "toast"', '"key": "Toast!"'],
        [SOURCES.ids, '"standsFor": "Purpose"', '"standsFor": "Aim"'],
        ["spec/data/launcher-glossary.json", '"en": "Launch slot"', '"en": "Slot"'],
        ["spec/data/launcher-id-registry.json", '"standsFor": "Background"', '"standsFor": "Ground"'],
        ["spec/data/file-types.json", '"hljs": "python"', '"hljs": "ruby"'],
        ["spec/data/ui-texts.json", '"text":{"en":"Cancel"}', '"text":{"en":"Stop"}'],
      ];
      for (const [path, from, to] of changes) {
        const text = readFileSync(join(copy, path), "utf8");
        expect(text, `${path} ${from}`).toContain(from);
        writeFileSync(join(copy, path), text.replace(from, to));
        expect(build, `${path} ${to}`).toThrow(/^help-files: /);
        writeFileSync(join(copy, path), text);
      }
      expect(build()).toContain('<button id="editBtn">Edit</button>');
    } finally {
      rmSync(copy, { recursive: true, force: true });
    }
  }, 30_000); // Why: Each of the eleven builds reads the whole spec, which passes 5 s on a busy PC.
});

describe("AT-MRO-09 the help in one file per language (src/help, English the original; tools/helpFiles.mjs)", () => {
  const files = () => new Map(HELP_LANGUAGES.map((lang) => [lang, helpPartsOf(readText(helpFileOf(lang)), helpFileOf(lang))]));

  it("should give each language file the parts modal and guide, and both languages the same sections in the same order", () => {
    const parts = files();
    for (const part of HELP_PARTS) {
      const en = sectionsOf((parts.get("en") as Map<string, string>).get(part) as string);
      expect(en.length, part).toBeGreaterThan(2);
      expect(sectionsOf((parts.get("ja") as Map<string, string>).get(part) as string), part).toEqual(en);
    }
    expect(sectionsOf((parts.get("en") as Map<string, string>).get("modal") as string)).toEqual(["download", "about", "usage", "details", "privacy", "samples", "licenses"]);
  });

  it("should keep only the marks in src/index.html, and each part once at its place in the page as the build sees it", () => {
    const html = readText("src/index.html");
    expect(html).not.toContain('class="help-body"');
    expect(html.match(/<!-- help: [a-z]{2} [a-z]+ -->/g)).toEqual(["<!-- help: en modal -->", "<!-- help: ja modal -->", "<!-- help: en guide -->", "<!-- help: ja guide -->"]);
    const page = readExpandedIndexHtml(root).replace(/\r\n/g, "\n");
    const help = page.slice(page.indexOf('<div id="helpModal"'), page.indexOf('<div id="guideModal"'));
    const guide = page.slice(page.indexOf('<div id="guideModal"'));
    const parts = files();
    for (const lang of HELP_LANGUAGES) {
      expect(help.split(withUiTexts(root, (parts.get(lang) as Map<string, string>).get("modal") as string)), `${lang} modal`).toHaveLength(2);
      expect(guide.split(withUiTexts(root, (parts.get(lang) as Map<string, string>).get("guide") as string)), `${lang} guide`).toHaveLength(2);
    }
    expect(page).not.toMatch(/<!-- help(?:-part)?: /);
  });

  it("should keep the English file ASCII, and keep the line endings of the page", () => {
    expect(readText(helpFileOf("en"))).not.toMatch(/[^\x00-\x7f]/);
    const parts = { en: "<!-- help-part: modal -->\n  <p>m</p>\n<!-- help-part: guide -->\n  <p>g</p>\n", ja: "<!-- help-part: modal -->\nM\n<!-- help-part: guide -->\nG\n" };
    const page = ["<body>", "    <!-- help: en modal -->", "    <!-- help: ja modal -->", "    <!-- help: en guide -->", "    <!-- help: ja guide -->", "</body>"].join("\r\n");
    expect(expandHelp(page, (lang) => parts[lang as keyof typeof parts])).toBe(["<body>", "  <p>m</p>", "M", "  <p>g</p>", "G", "</body>"].join("\r\n"));
  });

  it("should stop the build with its name for a missing, repeated or unknown part or mark", () => {
    const part = (name: string, body = "x") => `<!-- help-part: ${name} -->\n${body}\n`;
    const good = part("modal") + part("guide");
    const marks = ["<!-- help: en modal -->", "<!-- help: ja modal -->", "<!-- help: en guide -->", "<!-- help: ja guide -->"];
    const page = marks.join("\n");
    expect(() => helpPartsOf(part("modal"), "f")).toThrow('f: no part "guide"');
    expect(() => helpPartsOf(good + part("modal"), "f")).toThrow('f: part "modal" twice');
    expect(() => helpPartsOf(good + part("intro"), "f")).toThrow('f: unknown part "intro"');
    expect(() => expandHelp(marks.slice(1).join("\n"), () => good)).toThrow('no help mark "en modal"');
    expect(() => expandHelp(`${page}\n${marks[0]}`, () => good)).toThrow('help mark "en modal" twice');
    expect(() => expandHelp(`${page}\n<!-- help: fr modal -->`, () => good)).toThrow('unknown help mark "fr modal"');
  });
});
