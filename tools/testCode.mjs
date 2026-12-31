// Spec: 5.16.8, 5.16.3.
// Why: A list per file shows what a conversion has left, and the two baselines only hold the counts.
//
//   node tools/testCode.mjs                 print the counts of every test file and helper file that has something left
//   node tools/testCode.mjs <file> ...      print each finding of the files, with its line
//
import { readFileSync, readdirSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { collectSpecIds, countByFile } from "../src/__tests__/helpers/commentCheck.ts";
import { judgeComments, judgeTestCode } from "../src/__tests__/helpers/testCodeCheck.ts";
import { TEST_DIRS } from "./testIds.mjs";

export const SPEC_FILES = Object.freeze(["spec/grsmd_gen2_spec_ja.md", "spec/gen2_prerelease_test_spec_ja.md", "spec/grsmd_launcher_spec_en.md"]);

/**
 * Summary: The function shall return the test files and their helper files under the root, sorted by path.
 * @purity semi-pure-mutable
 * @param {string} root
 * @returns {string[]} paths relative to the root, with forward slashes
 */
export function listTestCode(root) {
  return TEST_DIRS.flatMap((dir) =>
    readdirSync(resolve(root, dir), { recursive: true, encoding: "utf8" })
      .filter((name) => /\.js$|(?<!\.d)\.ts$/.test(name))
      .map((name) => `${dir}/${name.replace(/\\/g, "/")}`),
  ).sort();
}

/**
 * Summary: The function shall return the spec IDs that the three specs hold.
 * @purity semi-pure-mutable
 * @param {string} root
 */
export function knownSpecIds(root) {
  return collectSpecIds(SPEC_FILES.map((file) => readFileSync(resolve(root, file), "utf8")));
}

/**
 * Summary: The function shall return the findings of one file: the test code rules, and the comment lint too when isWithComments is true.
 * @purity semi-pure-mutable
 * @param {string} root
 * @param {string} file relative to the root
 * @param {ReturnType<typeof knownSpecIds>} known
 * @param {boolean} isWithComments
 * @returns {{file: string, line: number, item: string, reason: string}[]}
 */
export function findingsOfFile(root, file, known, isWithComments) {
  const src = readFileSync(resolve(root, file), "utf8");
  const found = [...judgeTestCode(src, known, file.startsWith("e2e/")), ...(isWithComments ? judgeComments(src, known) : [])];
  return found.map((finding) => ({ file, ...finding })).sort((a, b) => a.line - b.line);
}

/**
 * @purity non-pure
 * @param {string[]} named the files of the command line
 * @returns {number} the exit code: 1 when something is left
 */
function run(named) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const files = named.length > 0 ? named.map((file) => relative(root, resolve(file)).replace(/\\/g, "/")) : listTestCode(root);
  const known = knownSpecIds(root);
  const found = files.flatMap((file) => findingsOfFile(root, file, known, true));
  if (named.length > 0) for (const { file, line, item, reason } of found) console.log(`${file}:${line} ${item}: ${reason}`);
  const counts = countByFile(found);
  for (const [file, items] of Object.entries(counts)) console.log(`${file}  ${Object.entries(items).map(([item, n]) => `${item} ${n}`).join(", ")}`);
  const totals = countByFile(found.map(({ item }) => ({ file: "all", item })));
  console.log(`files ${files.length}, with something left ${Object.keys(counts).length}: ${JSON.stringify(totals.all ?? {})}`);
  return found.length > 0 ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = run(process.argv.slice(2));
