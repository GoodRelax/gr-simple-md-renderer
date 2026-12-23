import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const TOOL = resolve(dirname(fileURLToPath(import.meta.url)), "../../tools/unitPerf.mjs");
// Why: In two parts, so that the tool does not take this file for a timed one.
const TIMED = ["const PERF = process.env.GRSMD_PERF", '=== "1";\n'].join(" ");

/** Summary: The function shall run the tool in a folder that holds these test files and a fake vitest, which prints what it was given and ends with 7. */
function runTool(tests: Record<string, string>) {
  const place = mkdtempSync(join(tmpdir(), "unitperf-"));
  try {
    mkdirSync(join(place, "src/__tests__"), { recursive: true });
    for (const [name, text] of Object.entries(tests)) writeFileSync(join(place, "src/__tests__", name), text);
    mkdirSync(join(place, "node_modules/vitest"), { recursive: true });
    writeFileSync(join(place, "node_modules/vitest/vitest.mjs"), 'console.log("FAKE " + JSON.stringify({ args: process.argv.slice(2), perf: process.env.GRSMD_PERF })); process.exit(7);');
    return spawnSync(process.execPath, [TOOL], { cwd: place, encoding: "utf8", env: { ...process.env, GRSMD_PERF: undefined } });
  } finally {
    rmSync(place, { recursive: true, force: true });
  }
}

// Spec: 1.8.1, INV-74.
describe("AT-UPERF (1.8.1, INV-74 (performance)) tools/unitPerf.mjs: the timed unit tests run alone", () => {
  const TOOL_TIMEOUT_MS = 60000;

  it("AT-UPERF-01 should run only the files that time something, one after the other, with GRSMD_PERF=1 and a report of its own, and return their exit code", () => {
    const { status, stdout } = runTool({ "b.test.ts": TIMED, "a.test.ts": TIMED, "plain.test.ts": "const x = 1;\n", "helper.ts": TIMED });
    expect(status).toBe(7);
    expect(JSON.parse((stdout.match(/^FAKE (.*)$/m) as RegExpMatchArray)[1])).toEqual({
      args: ["run", "src/__tests__/a.test.ts", "src/__tests__/b.test.ts", "--no-file-parallelism", "--outputFile.junit=output/test-results/vitest-perf-junit.xml"],
      perf: "1",
    });
  }, TOOL_TIMEOUT_MS);

  it("AT-UPERF-02 should fail and start nothing with no timed test, as vitest without a file name would run the whole suite", () => {
    const { status, stdout, stderr } = runTool({ "plain.test.ts": "const x = 1;\n" });
    expect(status).toBe(1);
    expect(stdout).not.toContain("FAKE");
    expect(stderr).toContain("no timed test");
  }, TOOL_TIMEOUT_MS);
});
