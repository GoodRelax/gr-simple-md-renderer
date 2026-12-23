// Why: The upstream review standard (NDD bulk rename, appendix A.2) asks for a tool that replaces the names of the glossary at once, tried with a shared head, a cycle and a compound identifier.

import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { renamePairs, renameText, dangersOf, run } from "../../tools/rename.mjs";

type Term = { key: string; renames?: { from: string; xTo?: string; xIsDone?: boolean }[] };

const rowsOf = (...keys: string[]) => new Set(keys);
const inCode = (text: string, pairs: { from: string; to: string }[], rows = rowsOf()) =>
  renameText(text, { isMarkdown: false, pairs, rows }).text;
const inMarkdown = (text: string, pairs: { from: string; to: string }[]) =>
  renameText(text, { isMarkdown: true, pairs, rows: rowsOf() });

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Summary: The function shall return a small repository with the glossary and the files given. */
function repository(terms: Term[], files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), "grsmd-rename-"));
  made.push(root);
  for (const [path, text] of Object.entries({ "spec/data/glossary.json": JSON.stringify({ terms }), ...files })) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

describe("AT-RNM-01 the names are replaced as whole identifiers (A.2)", () => {
  const pairs = [{ from: "abc", to: "xyz" }];

  it("should keep a name with a row of its own that starts with the same letters", () => {
    expect(inCode("abc(abcd, abcCount);", pairs, rowsOf("abcd"))).toBe("xyz(abcd, xyzCount);");
  });

  it("should apply a cycle at once, so that it does not chain", () => {
    const cycle = [{ from: "abc", to: "bca" }, { from: "bca", to: "cab" }, { from: "cab", to: "abc" }];
    expect(inCode("abc bca cab", cycle)).toBe("bca cab abc");
  });

  it("should make a compound identifier with no row follow the new word, in its letter case", () => {
    const task = [{ from: "task", to: "job" }];
    expect(inCode("task taskCount currentTaskState MAX_TASK_COUNT _task multitask", task))
      .toBe("job jobCount currentJobState MAX_JOB_COUNT _job multitask");
    expect(inCode("taskList", task, rowsOf("task list"))).toBe("taskList");
  });
});

describe("AT-RNM-02 a Markdown text changes only the enclosed names, whole table cells and fenced code (A.2)", () => {
  const pairs = [{ from: "idleTurn", to: "idleTurnGranted" }];

  it("should list a bare name for a person and leave a revision history line", () => {
    const history = "**\u6539\u8a02:** `idleTurn`";
    const text = [history, "send `idleTurn` and idleTurn", "| idleTurn | idleTurn here |", "```", "a --> b : idleTurn", "```"].join("\n");
    const result = inMarkdown(text, pairs);
    expect(result.text.split("\n")).toEqual([
      history,
      "send `idleTurnGranted` and idleTurn",
      "| idleTurnGranted | idleTurn here |",
      "```",
      "a --> b : idleTurnGranted",
      "```",
    ]);
    expect(result.manual).toEqual([{ line: 2, name: "idleTurn" }, { line: 3, name: "idleTurn" }]);
    expect(inMarkdown(result.text, pairs).changes).toEqual([]);
  });
});

describe("AT-RNM-03 the tool reads the renames of the glossary and writes only when told", () => {
  const terms = [{ key: "job", renames: [{ from: "task" }] }, { key: "state", renames: [{ from: "old", xTo: "fresh" }] }];
  const source = "const taskCount = old;\r\n";
  const read = (root: string) => readFileSync(join(root, "src/a.ts"), "utf8");

  it("should take the new name from xTo, or else from the term's key", () => {
    expect(renamePairs({ terms })).toEqual([{ from: "task", to: "job" }, { from: "old", to: "fresh" }]);
  });

  it("should run dry by default and write nothing, and write with --write the renames of --from, keeping the line ends", () => {
    const root = repository(terms, { "src/a.ts": source });
    const dry = run(root, []);
    expect(dry.lines).toContain("src/a.ts:1: taskCount -> jobCount");
    expect(read(root)).toBe(source);
    expect(run(root, ["--write"]).code).toBe(1);
    expect(read(root)).toBe(source);
    expect(run(root, ["--from", "task", "--write"]).code).toBe(0);
    expect(read(root)).toBe("const jobCount = old;\r\n");
  });

  it("should refuse, before it writes, a pair that sends one old name to two names or takes another term's name", () => {
    const two = [{ key: "job", renames: [{ from: "task" }] }, { key: "work", renames: [{ from: "task" }] }];
    const root = repository(two, { "src/a.ts": source });
    expect(run(root, ["--from", "task", "--write"]).code).toBe(1);
    expect(read(root)).toBe(source);
    const taken = { terms: [{ key: "job" }, { key: "state", renames: [{ from: "task", xTo: "job" }] }] };
    expect(dangersOf(renamePairs(taken), taken)).toEqual(['"job" already names another term, so "task" cannot take it']);
  });
});

describe("AT-RNM-04 a second run changes nothing (A.2)", () => {
  const second = (text: string, pairs: { from: string; to: string }[], isMarkdown = false) => {
    const once = renameText(text, { isMarkdown, pairs, rows: rowsOf() });
    return { once: once.text, twice: renameText(once.text, { isMarkdown, pairs, rows: rowsOf() }) };
  };

  it("should leave a compound name that already holds the new name", () => {
    const ran = second("requestIdleTurn idleTurn IDLE_TURN", [{ from: "idleTurn", to: "idleTurnGranted" }]);
    expect(ran.once).toBe("requestIdleTurnGranted idleTurnGranted IDLE_TURN_GRANTED");
    expect(ran.twice.text).toBe(ran.once);
    expect(second("subTaskList taskList", [{ from: "task", to: "subTask" }]).twice.text).toBe("subTaskList subTaskList");
  });

  it("should leave a new name with spaces or in Japanese that holds the old one", () => {
    const spaced = second("`Render Light`", [{ from: "Render Light", to: "Render Light Theme" }], true);
    expect(spaced.twice.text).toBe("`Render Light Theme`");
    const kanji = "\u72b6\u614b\u6a5f\u68b0";
    const japanese = second(`\u300c${kanji}\u300d`, [{ from: kanji, to: `${kanji}\u56f3` }], true);
    expect(japanese.twice.text).toBe(`\u300c${kanji}\u56f3\u300d`);
  });
});

describe("AT-RNM-05 names that are not identifiers are replaced in one pass, as whole words (A.2)", () => {
  it("should swap two names with spaces without losing the difference", () => {
    const swap = [{ from: "A b", to: "B c" }, { from: "B c", to: "A b" }];
    expect(inMarkdown("`A b` `B c` `XA b` `A bc`", swap).text).toBe("`B c` `A b` `XA b` `A bc`");
  });

  it("should leave a Japanese name inside a longer run of kanji or katakana", () => {
    const machine = "\u72b6\u614b\u6a5f\u68b0";
    const longer = `\u6709\u9650${machine}`;
    const view = "\u30d3\u30e5\u30fc";
    const pairs = [{ from: machine, to: "StateMachine" }, { from: view, to: "View" }];
    expect(inMarkdown(`\u300c${longer}\u300d\u300c\u30d7\u30ec${view}\u300d\u300c${machine}\u306e${view}\u300d`, pairs).text)
      .toBe(`\u300c${longer}\u300d\u300c\u30d7\u30ec${view}\u300d\u300cStateMachine\u306eView\u300d`);
  });
});

describe("AT-RNM-06 a done rename is not written again, and the files can be limited", () => {
  const terms = [{ key: "job", renames: [{ from: "task" }] }, { key: "state", renames: [{ from: "old", xTo: "fresh", xIsDone: true }] }];
  const files = { "src/a.ts": "task old\n", "tools/b.mjs": "task\n", "src/js/fileTypes.ts": "task\n", "src/js/uiTexts.ts": "task\n", "tools/third-party-licenses/c.json": "task\n" };
  const read = (root: string, path: string) => readFileSync(join(root, path), "utf8");

  it("should refuse --write for a rename with xIsDone, which the dry run marks", () => {
    const root = repository(terms, files);
    expect(run(root, []).lines).toContain('rename "old" -> "fresh" (done)');
    expect(run(root, ["--from", "old", "--write"]).code).toBe(1);
    expect(read(root, "src/a.ts")).toBe("task old\n");
  });

  it("should limit the files with --path and never read the generated files", () => {
    const root = repository(terms, files);
    expect(run(root, ["--from", "task", "--path", "tools/", "--write"]).code).toBe(0);
    expect([read(root, "tools/b.mjs"), read(root, "src/a.ts")]).toEqual(["job\n", "task old\n"]);
    expect(run(root, ["--from", "task", "--write"]).code).toBe(0);
    for (const path of ["src/js/fileTypes.ts", "src/js/uiTexts.ts", "tools/third-party-licenses/c.json"]) expect(read(root, path)).toBe("task\n");
    expect(run(root, ["--path", "nowhere"]).code).toBe(1);
  });
});

describe("AT-RNM-07 a name inside a longer word is listed, and names that would damage the text are refused or kept", () => {
  it("should list for a person an old name inside a longer run, in code and in Markdown", () => {
    const machine = "\u72b6\u614b\u6a5f\u68b0";
    const pairs = [{ from: machine, to: "StateMachine" }, { from: "Render Light", to: "Light" }];
    const runs = [`${machine}\u56f3`, `\u5404${machine}`, `\u6709\u9650${machine}`, "Render Lights"];
    for (const isMarkdown of [true, false]) {
      const result = renameText(runs.join("\n"), { isMarkdown, pairs, rows: rowsOf() });
      expect(result.text).toBe(runs.join("\n"));
      expect(result.manual).toEqual([
        { line: 1, name: machine }, { line: 2, name: machine }, { line: 3, name: machine }, { line: 4, name: "Render Light" },
      ]);
    }
    expect(inMarkdown(`\u300c${machine}\u300d`, pairs).manual).toEqual([]);
  });

  it("should refuse an identifier that would become a name with a space or in Japanese", () => {
    for (const to of ["my task", "\u72b6\u614b\u6a5f\u68b0"]) {
      expect(dangersOf([{ from: "task", to }], { terms: [] })).toEqual([`"task" is an identifier and "${to}" is not one`]);
    }
  });

  it("should keep on a second run the new name of another pair", () => {
    const pairs = [{ from: "worker", to: "taskRunner" }, { from: "task", to: "job" }];
    const once = inCode("workerCount task", pairs);
    expect(once).toBe("taskRunnerCount job");
    expect(inCode(once, pairs)).toBe(once);
  });
});
