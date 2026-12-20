// Spec: 1.8.1, INV-74, INV-51.
// Why: GRSMD_PERF=1 on the whole unit suite puts the timed tests beside the heavy files that vitest runs at the same time, and AT-PERF-12 then went past its limit; here only the files that time something run, one after the other.
// Why: The report gets a name of its own, so it never replaces the one of the full run.
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";

const TEST_DIR = "src/__tests__";
const READS_PERF_FLAG = /process\.env\.GRSMD_PERF === "1"/;

// Section: semi-pure-mutable

/**
 * @purity semi-pure-mutable
 * @returns {string[]}
 */
function timedTestFiles() {
  return readdirSync(TEST_DIR)
    .filter((name) => name.endsWith(".test.ts") && READS_PERF_FLAG.test(readFileSync(`${TEST_DIR}/${name}`, "utf8")))
    .map((name) => `${TEST_DIR}/${name}`)
    .sort();
}

// Section: non-pure

/**
 * @purity non-pure
 * @returns {number} the exit code
 */
function runTimedTests() {
  const files = timedTestFiles();
  // Why: vitest without a file name would run the whole suite.
  if (files.length === 0) {
    console.error(`unitPerf: no timed test in ${TEST_DIR}`);
    return 1;
  }
  const testArguments = ["node_modules/vitest/vitest.mjs", "run", ...files, "--no-file-parallelism", "--outputFile.junit=output/test-results/vitest-perf-junit.xml"];
  const { status } = spawnSync(process.execPath, testArguments, { stdio: "inherit", env: { ...process.env, GRSMD_PERF: "1" } });
  return status ?? 1;
}

process.exit(runTimedTests());
