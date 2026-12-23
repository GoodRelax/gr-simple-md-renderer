// Spec: 11-b, AT-MRO-01, AT-MRO-02, AT-MRO-03, AT-MRO-04, AT-MRO-05, AT-MRO-06, AT-MRO-07, AT-MRO-08, AT-MRO-09.
// Why: The JSON originals (spec/data) are the source of the glossary, the ID registry and the state transition tables, and the help lives in one file per language; these tests keep them equal to the code, the spec diagrams and the spec tables until the spec takes its tables from tools/specTables.mjs.

import { describe, it, expect } from "vitest";
import { readFileSync, mkdtempSync, mkdirSync, copyFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import {
  SOURCES,
  STATE_TABLE_LEGEND,
  readOriginal,
  checkOriginals,
  glossaryProblems,
  idRegistryProblems,
  stateMachineProblems,
  glossaryTable,
  stateMachineTable,
  alternativesOf,
  triggersOf,
} from "../../tools/specTables.mjs";
import { HELP_LANGUAGES, HELP_PARTS, helpFileOf, helpPartsOf, expandHelp, readExpandedIndexHtml } from "../../tools/helpFiles.mjs";
import { specTableLines, parseTransitionTable, contentOf, diagramInitials } from "./helpers/transitionTableText.ts";
import { diagramTransitions } from "./helpers/specDiagram.ts";
import { blockEditStateMachine, renderWaitStateMachine } from "../js/classes/BlockEditController.ts";
import { paletteGestureStateMachine, paletteDisplayStateMachine } from "../js/classes/EditPalette.ts";
import { saveOperationStateMachine } from "../js/classes/RunOneSave.ts";
import { libraryStateMachine, pageStartupStateMachine } from "../js/classes/LibraryLoader.ts";
import { codeEditModeStateMachine } from "../js/classes/CodeEditController.ts";
import { backgroundTaskStateMachine } from "../js/classes/BackgroundTask.ts";
import { topEditorStateMachine } from "../js/classes/TopEditor.ts";
import { helpPressStateMachine } from "../js/classes/HelpPress.ts";
import { spellCheckStateMachine } from "../js/classes/SpellPanel.ts";
import { themeStateMachine, viewStateMachine } from "../js/classes/RendererOrchestrator.ts";
import type { TableEntry, Transition } from "../js/stateTable.ts";
import type { IdRegistry, MachineTransition, StateMachine } from "../../tools/specTables.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
// Why: The launcher spec keeps its own ID registry and glossary as tables (BOSS decision 2026-12-14, its OPI-2); the registry here holds only the launcher prefixes that these two specs cite.
const SPECS = ["spec/grsmd_gen2_spec_ja.md", "spec/gen2_prerelease_test_spec_ja.md"];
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
};

// Why: The code and the diagrams write the end of the gesture handling as "[*]", the originals as "final".
const codeTarget = (target: string) => (target === "final" ? "[*]" : target);

/** Summary: The type shall be a state machine as a JSON file may hold it, a wrong one included, because the checks are there to find those. */
type LooseMachine = { name: string; states: string[]; transitions: Record<string, unknown>[]; unhandled: Record<string, unknown>[]; xTriggers?: unknown };

/** Summary: The function shall return the section title and the table index of a state machine from its xSection, e.g. "11-g (2)". */
function sectionOf(xSection: string): { title: string; index: number } {
  const m = /^(\S+)(?: \((\d+)\))?$/.exec(xSection) as RegExpExecArray;
  return { title: m[1], index: m[2] ? Number(m[2]) - 1 : 0 };
}

/** Summary: The function shall return a code table entry (a cell, a choice or null) as plain alternatives. */
function codeAlternatives(
  entry: TableEntry | null,
): { guard: string | null; to: string; actions: string[] }[] {
  if (!entry) return [];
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

/**
 * Summary: The function shall return the trimmed cells of the body rows of a two-column Markdown table.
 * @param lines - the head row, the rule row and the rows
 */
function tableRows(lines: string[]): string[][] {
  return lines.slice(2).map((l) => {
    const inner = l.slice(1, -1);
    const at = inner.indexOf(" | ");
    return [inner.slice(0, at).trim(), inner.slice(at + 3).trim()];
  });
}

/** Summary: The function shall return the rows (term cell, definition cell) of the glossary table of the main spec. */
function specGlossaryRows(): string[][] {
  const lines = readText(SPECS[0]).split("\n");
  // Why: The heading reads "Glossary"; the test files stay ASCII (AT-STA-20).
  const head = lines.indexOf("## \u7528\u8a9e\u96c6");
  const first = lines.findIndex((l, i) => i > head && l.startsWith("|"));
  const end = lines.findIndex((l, i) => i > first && !l.startsWith("|"));
  return tableRows(lines.slice(first, end));
}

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
        }
      }
    }
  });

  it("AT-MRO-04 should give each state machine of the originals exactly the transitions of its spec diagram, the initial ones included", () => {
    for (const m of machines()) {
      const { title, index } = sectionOf(m.xSection as string);
      const label = (t: MachineTransition) => {
        if (!t.guard) return "";
        return t.guard === "else" ? " else" : ` if ${t.guard.split("&&").join(" and ")}`;
      };
      const moves = m.transitions.filter((t: MachineTransition) => t.source !== "initial").map((t: MachineTransition) => `${t.source} --> ${codeTarget(t.target)} : ${t.trigger}${label(t)}`);
      expect(moves.sort(), m.name).toEqual(diagramTransitions(title, index));
      const initials = m.transitions.filter((t: MachineTransition) => t.source === "initial").map((t: MachineTransition) => `[*] --> ${t.target} : ${t.trigger}${label(t)}`);
      expect(initials, m.name).toEqual(diagramInitials(title, index));
    }
  });

  it("AT-MRO-05a should make with the tool each state transition table with the content of the spec table (next states, guards, effects, notes)", () => {
    for (const m of machines()) {
      const { title, index } = sectionOf(m.xSection as string);
      const made = contentOf(parseTransitionTable(stateMachineTable(m)));
      expect(made, m.name).toEqual(contentOf(parseTransitionTable(specTableLines(title, index))));
    }
  });

  it("AT-MRO-05b should write in the made table an unhandled pair as ignore or error and the end as the spec's end mark, and join guards in order", () => {
    const m = {
      name: "doorStateMachine",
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
      "| opened (INV-1) | [isUnlocked \u304b\u3064 isDry] \u2192 open / swing, creak\u30fb[else] ignore | error |",
      "| closed | ignore | \u2192 (\u7d42\u4e86) |",
    ]);
    expect(STATE_TABLE_LEGEND.join("\n")).toMatch(/`ignore`[^`]+`error`/);
  });

  it("AT-MRO-05c should give a final state no column, and not let it be a source", () => {
    const m = {
      name: "lampStateMachine",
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

  it("AT-MRO-06 should make with the tool the glossary table with the rows of the spec glossary (term and definition, in order)", () => {
    const { doc } = readOriginal(root, "glossary");
    expect(tableRows(glossaryTable(doc))).toEqual(specGlossaryRows());
  });

  it("AT-MRO-07a should find every ID prefix of the main spec and the test spec in the ID registry, a record tag or a word the registry lists as no ID", () => {
    const { doc } = readOriginal(root, "ids");
    const known = new Set([...doc.prefixes.map((r) => r.prefix), ...doc.xRecordTags.map((r) => r.tag), ...doc.xNotIds]);
    const unknown = new Set();
    for (const path of SPECS) {
      const text = readText(path);
      for (const m of text.matchAll(/(?<![\w-])([A-Z][A-Z0-9]*(?:-[A-Z][A-Z0-9]*)*)-\d+[a-z]?(?!\w)/g)) {
        if (!known.has(m[1])) unknown.add(m[1]);
      }
      // Why: PRT-A01 puts section letters before the number (prefix PRT), and FR-L10 carries them in its prefix (FR-L).
      for (const m of text.matchAll(/(?<![\w-])([A-Z][A-Z0-9]*)-([A-Z]{1,2})\d+(?!\w)/g)) {
        if (!known.has(`${m[1]}-${m[2]}`) && m[1] !== "PRT") unknown.add(`${m[1]}-${m[2]}`);
      }
    }
    expect([...unknown]).toEqual([]);
  });

  it("AT-MRO-07b should find every prefix and record tag of the registry used in a spec or in the findings ledger", () => {
    const { doc } = readOriginal(root, "ids");
    const text = [...SPECS, "spec/review_findings_ja.md"].map(readText).join("\n");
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

  it("AT-MRO-08 should exit 0 on --check of the originals and 1 on a broken one, print its table for a table kind and exit 2 for a wrong kind or name", () => {
    const run = (script: string, ...args: string[]) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
    const script = resolve(root, "tools/specTables.mjs");
    expect(run(script, "--check")).toMatchObject({ status: 0, stderr: "" });
    const states = run(script, "states", "saveOperationStateMachine");
    expect(states.status).toBe(0);
    expect(states.stdout.split("\n").slice(2, 4)).toEqual(stateMachineTable(machine("saveOperationStateMachine")).slice(0, 2));
    expect(states.stdout).toContain(STATE_TABLE_LEGEND[0]);
    expect(run(script, "toString").status).toBe(2);
    expect(run(script, "states", "noSuchStateMachine").status).toBe(2);
    expect(run(script, "--check", "extra").status).toBe(2);
    expect(run(script, "states", "saveOperationStateMachine", "extra").status).toBe(2);
    const copy = mkdtempSync(join(tmpdir(), "grsmd-mro-"));
    try {
      mkdirSync(join(copy, "tools"));
      mkdirSync(join(copy, "spec/data"), { recursive: true });
      copyFileSync(script, join(copy, "tools/specTables.mjs"));
      for (const path of Object.values(SOURCES)) copyFileSync(resolve(root, path), join(copy, path));
      writeFileSync(join(copy, SOURCES.ids), "{ not json");
      const broken = run(join(copy, "tools/specTables.mjs"), "--check");
      expect(broken.status).toBe(1);
      expect(broken.stderr).toMatch(/^spec\/data\/id-registry\.json: cannot read the JSON/);
    } finally {
      rmSync(copy, { recursive: true, force: true });
    }
  });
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
      expect(help.split((parts.get(lang) as Map<string, string>).get("modal") as string), `${lang} modal`).toHaveLength(2);
      expect(guide.split((parts.get(lang) as Map<string, string>).get("guide") as string), `${lang} guide`).toHaveLength(2);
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
