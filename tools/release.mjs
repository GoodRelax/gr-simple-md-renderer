// Spec: 1.7.
// Summary: node tools/release.mjs shall write the version (now, UTC, whole seconds) into the files of WRITTEN_FILES, build docs/index.html, make the beta of the same build, copy the build to RELEASE_FILE and print the commands of the rest (M3).
// Summary: With the name of a step (STEPS), the tool shall run that step only: copy the test records, check the commit or main, or merge main into develop up to the commit.
// Why: Nothing is committed, tagged, pushed or uploaded, because people run those commands; the tool prints them.
// Why: main takes a pull request only, so the version is written on the branch of that pull request, and the owner tags main after the merge.

import { execFileSync, execSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { writeBeta } from "./buildBeta.mjs";
import {
  asOnePaste,
  BETA,
  checkoutOf,
  commandsAfter,
  commitOfMerge,
  DEVELOP,
  MAIN,
  mergeMainKeepingRecords,
  NEEDED_RECORDS,
  OTHER_RECORDS,
  PRIVATE_FOLDER,
  PRODUCTION,
  recordsFolderOf,
  RELEASE_FILE,
  releaseProblems,
  reportFacts,
  TAG_PREFIX,
  waitingMerge,
} from "./releaseSteps.mjs";
import { overdueExceptions, ruleExceptions } from "./ruleExceptions.mjs";
import { compactOf, isCompact, separatedOf, separatedOfEpochSeconds } from "./version.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

// Why: The Japanese README version line is written with escapes so this
// file stays ASCII: "\u30d0\u30fc\u30b8\u30e7\u30f3" is the word for version,
// "\u30bf\u30b0" for tag, and \uff08 \uff09 are full-width parentheses.
export const README_POINTER_EN = /^Version rule: .*grsmd_gen2_spec_ja\.md.*1\.7.*$/m;
export const README_POINTER_JA = /^\u30d0\u30fc\u30b8\u30e7\u30f3\u306e\u898f\u5247: .*grsmd_gen2_spec_ja\.md.*1\.7.*$/m;
export const README_VERSION_EN = /^Version `(\d{8}T\d{6}Z)` \(tag `Release-(\d{8}T\d{6}Z)`\)$/m;
export const README_VERSION_JA = /^\u30d0\u30fc\u30b8\u30e7\u30f3 `(\d{8}T\d{6}Z)`\uff08\u30bf\u30b0 `Release-(\d{8}T\d{6}Z)`\uff09$/m;
export const CHANGELOG_VERSION = /^## \[(\d{8}T\d{6}Z)\] - (\d{4}-\d{2}-\d{2})$/m;
export const CHANGELOG_UNRELEASED = /^## \[Unreleased\]$/m;
/** Why: .github/workflows/pr-source-branch.yml lets a pull request into main from develop, hotfix/* and beta/* only, and develop holds the records of the work. */
const RELEASE_BRANCHES = /^(?:beta\/release-|hotfix\/)[\w.-]+$/;
export const WRITTEN_FILES = ["package.json", "package-lock.json", "CHANGELOG.md", "README.md", PRODUCTION, BETA];
/** Summary: The text shall say what to run when the tool stopped after writing (it never undoes files itself). */
export const RESTORE_HINT = `restore with: git checkout -- ${WRITTEN_FILES.join(" ")}  (then run the tool again)`;

/**
 * Spec: 1.7.4.
 * @param {string} branch the current branch ("" when detached)
 * @returns {string|null} why not, or null when the branch is right
 * @purity pure
 */
export function checkReleaseBranch(branch) {
  if (RELEASE_BRANCHES.test(branch)) return null;
  const name = branch === "" ? "a detached HEAD" : `branch "${branch}"`;
  return `release: run this on the branch of the pull request into main (beta/release-<date> made from develop, or hotfix/<name> made from main), not on ${name}`;
}

/**
 * Summary: The function shall run git in a checkout and return its exit code and what it wrote.
 * @param {string} folder
 * @returns {import("./releaseSteps.mjs").Git}
 * @purity non-pure
 */
function gitIn(folder) {
  return /** @purity non-pure */ (args) => {
    const { status, stdout, stderr } = spawnSync("git", args, { cwd: folder, encoding: "utf8", maxBuffer: 1 << 28 });
    return { status: status ?? 1, out: `${stdout ?? ""}${status === 0 ? "" : (stderr ?? "")}` };
  };
}
const git = gitIn(ROOT);
const HERE = ROOT.replaceAll("\\", "/");

/**
 * Spec: 1.7.4.
 * Why: main could hold a commit (a hotfix, a beta) that the branch does not, and then main would not be what was built and tested.
 * @purity non-pure
 */
function isMainInBranch() {
  return git(["merge-base", "--is-ancestor", MAIN, "HEAD"]).status === 0;
}

/** @purity non-pure */
const developRootNow = () => checkoutOf(git(["worktree", "list", "--porcelain"]).out, DEVELOP);

/**
 * @param {string} message
 * @returns {number}  the exit code
 * @purity non-pure
 */
function stop(message) {
  process.stderr.write(`release: ${message}\n`);
  return 1;
}

/**
 * Spec: 1.8.2.
 * Why: git add stops at a missing folder, so the records are there before the commit is made.
 * Why: The tests run before the release gets its version (1.8.2), so a report is old when it began before the last commit of the code, not before the version; the records of the work are no code.
 * @param {string} version
 * @param {string} from  the folder of the reports, with the record of the tests by hand
 * @returns {number}
 * @purity non-pure
 */
function copyRecords(version, from) {
  const missing = NEEDED_RECORDS.filter((name) => !existsSync(join(from, name)));
  if (missing.length > 0) return stop(`${from} has no ${missing.join(", ")}`);
  const reports = [...NEEDED_RECORDS, ...OTHER_RECORDS].filter((name) => name.endsWith(".xml") && existsSync(join(from, name)));
  const codeTime = Date.parse(git(["log", "-1", "--format=%cI", "HEAD", "--", ".", `:(exclude)${PRIVATE_FOLDER}`]).out.trim());
  process.stdout.write(`the code is of ${new Date(codeTime).toISOString()}\n`);
  /** @purity non-pure */
  const old = reports.filter((name) => {
    const { began, tests } = reportFacts(readFileSync(join(from, name), "utf8"));
    process.stdout.write(`${name}: ${tests} tests, begun ${began === null ? "at no time that it names" : new Date(began).toISOString()}\n`);
    return began === null || began < codeTime;
  });
  if (old.length > 0) return stop(`${old.join(", ")} did not test this code; run the tests of 1.8.2 again`);
  const to = join(ROOT, recordsFolderOf(version));
  mkdirSync(to, { recursive: true });
  const copied = [...NEEDED_RECORDS, ...OTHER_RECORDS].filter((name) => existsSync(join(from, name)));
  for (const name of copied) copyFileSync(join(from, name), join(to, name));
  process.stdout.write(`copied ${copied.join(", ")} into ${recordsFolderOf(version)}/\n`);
  return 0;
}

/**
 * Summary: The function shall check that a commit is the release.
 * @param {string} version
 * @param {string} commit  HEAD, or MAIN after the merge
 * @returns {number}
 * @purity non-pure
 */
function checkRelease(version, commit) {
  const changes = commit === "HEAD" ? git(["status", "--porcelain"]).out.trim() : "";
  if (changes !== "") return stop(`the commit left changes behind:\n${changes}`);
  if (!existsSync(join(ROOT, RELEASE_FILE))) return stop(`this checkout has no ${RELEASE_FILE}; run the step where the release was built`);
  const shown = ["package.json", PRODUCTION, BETA].map((file) => git(["show", `${commit}:${file}`]));
  if (shown.some(({ status }) => status !== 0)) return stop(`git cannot read package.json, ${PRODUCTION} and ${BETA} of ${commit}`);
  const [packageText, page, beta] = shown.map(({ out }) => out);
  const files = git(["ls-tree", "-r", "--name-only", commit, PRIVATE_FOLDER, recordsFolderOf(version)]).out.split(/\r?\n/);
  const problems = releaseProblems({ version, packageText, files, page, beta, download: readFileSync(join(ROOT, RELEASE_FILE), "utf8") });
  if (problems.length > 0) return stop(`${commit} is not the release ${version}:\n  ${problems.join("\n  ")}`);
  process.stdout.write(`${commit} is the release ${version}\n`);
  return 0;
}

/** @purity non-pure */
function mergeMain() {
  const folder = developRootNow();
  if (folder === null) return stop(`no checkout holds ${DEVELOP}; run "git switch ${DEVELOP}" in one`);
  const problem = mergeMainKeepingRecords(gitIn(folder));
  const waiting = waitingMerge(gitIn(folder));
  const add = waiting === null || waiting.left.length === 0 ? [] : [`git -C "${folder}" add ${waiting.left.map((file) => `"${file}"`).join(" ")}`];
  const rest = asOnePaste([...add, ...commitOfMerge(folder, `Merge main into ${DEVELOP}`)]);
  if (problem !== null) return stop(`${folder}: ${problem}${waiting?.canFinish ? `\nthe commands after that:\n  ${rest}` : ""}`);
  process.stdout.write(`${folder}: main is merged and ${PRIVATE_FOLDER}/ is as before. Only the commit is left:\n  ${rest}\n`);
  return 0;
}

/** Summary: The table shall give each step that runs on its own, by its name. */
const STEPS = Object.freeze({
  "copy-records": (/** @type {string[]} */ [version, from]) => copyRecords(version, from),
  "check-commit": (/** @type {string[]} */ [version]) => checkRelease(version, "HEAD"),
  "check-main": (/** @type {string[]} */ [version]) => checkRelease(version, MAIN),
  "merge-main": mergeMain,
});

/**
 * @param {string} version compact form
 * @returns {{en: string, ja: string}}
 * @purity pure
 */
export function readmeVersionLines(version) {
  return {
    en: `Version \`${version}\` (tag \`${TAG_PREFIX}${version}\`)`,
    ja: `\u30d0\u30fc\u30b8\u30e7\u30f3 \`${version}\`\uff08\u30bf\u30b0 \`${TAG_PREFIX}${version}\`\uff09`,
  };
}

/**
 * @param {string} text
 * @returns {{version: string, date: string}|null}
 * @purity pure
 */
export function newestChangelogVersion(text) {
  const m = CHANGELOG_VERSION.exec(text.replace(/\r\n/g, "\n"));
  return m === null ? null : { version: m[1], date: m[2] };
}

/**
 * Summary: The function shall return package.json or package-lock.json with the package's own version set (after "name"; in the lock also in packages[""]).
 * @param {string} text
 * @param {string} version
 * @param {{lock: boolean}} options
 * @returns {string}
 * @purity pure
 */
export function withPackageVersion(text, version, { lock }) {
  /**
   * @param {Record<string, unknown>} obj
   * @purity pure
   */
  const withName = (obj) => {
    const { name, version: _old, ...rest } = obj;
    return { name, version, ...rest };
  };
  const json = /** @type {Record<string, unknown> & {packages?: Record<string, Record<string, unknown>>}} */ (withName(JSON.parse(text)));
  // Why: The spread keeps "" as the first key, and the later "" replaces its value.
  if (lock) json.packages = { ...json.packages, "": withName(/** @type {Record<string, Record<string, unknown>>} */ (json.packages)[""]) };
  return JSON.stringify(json, null, 2) + "\n";
}

/**
 * Summary: The function shall return CHANGELOG.md with its "## [Unreleased]" heading (no date) turned into the release's heading, and the older "[Unreleased] - date" headings stay.
 * @param {string} text
 * @param {string} version
 * @returns {string}
 * @purity pure
 */
export function withChangelogRelease(text, version) {
  if (!CHANGELOG_UNRELEASED.test(text)) {
    throw new Error('CHANGELOG.md has no "## [Unreleased]" heading (without a date) to release');
  }
  const date = separatedOf(version).slice(0, 10);
  return text.replace(CHANGELOG_UNRELEASED, `## [${version}] - ${date}`);
}

/**
 * @param {string} text
 * @param {string} version
 * @returns {string}
 * @purity pure
 */
export function withReadmeVersion(text, version) {
  const lines = readmeVersionLines(version);
  let out = text;
  /** @type {[line: string, current: RegExp, pointer: RegExp][]} */
  const languages = [
    [lines.en, README_VERSION_EN, README_POINTER_EN],
    [lines.ja, README_VERSION_JA, README_POINTER_JA],
  ];
  for (const [line, current, pointer] of languages) {
    if (current.test(out)) out = out.replace(current, () => line);
    else if (pointer.test(out)) out = out.replace(pointer, (found) => `${found}\n\n${line}`);
    else throw new Error(`README.md has no version line and no pointer for ${pointer}`);
  }
  return out;
}

/**
 * Why: The file keeps its own line ends, because the working copy may use CR LF.
 * @param {string} file
 * @param {(text: string) => string} change
 * @purity non-pure
 */
function rewrite(file, change) {
  const path = join(ROOT, file);
  const raw = readFileSync(path, "utf8");
  const crlf = raw.includes("\r\n");
  const next = change(raw.replace(/\r\n/g, "\n"));
  writeFileSync(path, crlf ? next.replace(/\n/g, "\r\n") : next);
}

/**
 * Why: The version is in five places, and a commit with four of them could not be taken back from main.
 * Why: The reporter is named, because the one of the settings would write over the report of the whole run, which is a test record.
 * @purity non-pure
 */
function testVersions() {
  execFileSync(process.execPath, [join(ROOT, "node_modules/vitest/vitest.mjs"), "run", "src/__tests__/versions.test.ts", "--reporter=default"], { cwd: ROOT, stdio: "inherit" });
}

/**
 * Spec: 5.16.13.
 * @param {string} version
 * @returns {string[]} a line for each exception from the rules of the parts that this release may not carry any more
 * @purity non-pure
 */
function overdueLines(version) {
  const spec = readFileSync(join(ROOT, "spec/grsmd_gen2_spec_ja.md"), "utf8");
  return overdueExceptions(ruleExceptions(spec), separatedOf(version).slice(0, 10)).map(({ rule, path, names, finding }) => `${rule} ${path}: ${names.join(", ")} (${finding})`);
}

/** @purity non-pure */
function makeRelease() {
  const branch = execFileSync("git", ["branch", "--show-current"], { cwd: ROOT, encoding: "utf8" }).trim();
  const wrongBranch = checkReleaseBranch(branch);
  if (wrongBranch !== null) {
    process.stderr.write(`${wrongBranch}\n`);
    return 1;
  }
  const dirty = execFileSync("git", ["status", "--porcelain"], { cwd: ROOT, encoding: "utf8" }).trim();
  if (dirty !== "") {
    process.stderr.write("release: the working tree has changes; commit or remove them first\n");
    return 1;
  }
  if (git(["fetch", "--quiet", "origin"]).status !== 0) return stop("git fetch origin failed");
  if (!isMainInBranch()) return stop(`this branch does not hold ${MAIN}; run "node tools/release.mjs merge-main", commit it, and make the branch again`);
  const version = compactOf(separatedOfEpochSeconds(Math.floor(Date.now() / 1000)));
  if (!isCompact(version)) throw new Error(`bad version ${version}`);
  const newest = newestChangelogVersion(readFileSync(join(ROOT, "CHANGELOG.md"), "utf8"));
  if (newest !== null && newest.version >= version) {
    process.stderr.write(`release: CHANGELOG.md already names ${newest.version}, not older than ${version}\n`);
    return 1;
  }
  const overdue = overdueLines(version);
  if (overdue.length > 0) return stop(`${overdue.length} exceptions of 5.16.13 have come to their end; do their work, or get a new ruling:\n  ${overdue.join("\n  ")}`);

  try {
    rewrite("CHANGELOG.md", (text) => withChangelogRelease(text, version));
    rewrite("README.md", (text) => withReadmeVersion(text, version));
    rewrite("package.json", (text) => withPackageVersion(text, version, { lock: false }));
    rewrite("package-lock.json", (text) => withPackageVersion(text, version, { lock: true }));
    execSync("npm run build:release", { cwd: ROOT, stdio: "inherit" });
    // Spec: 5.18.
    // Why: Owner ruling JGQA BT1 = a: the beta page stays public after a release, so it is made of the same build; an old one would keep the faults that this release fixes.
    writeBeta(join(ROOT, PRODUCTION), join(ROOT, BETA));
    testVersions();
  } catch (error) {
    process.stderr.write(`release: ${/** @type {Error} */ (error).message}\n${RESTORE_HINT}\n`);
    return 1;
  }
  const built = readFileSync(join(ROOT, PRODUCTION), "utf8");
  if (built.includes("Development build") || !built.includes(`>${separatedOf(version)}</time>`)) {
    process.stderr.write(`release: ${PRODUCTION} does not carry the release version\n${RESTORE_HINT}\n`);
    return 1;
  }
  mkdirSync(join(ROOT, dirname(RELEASE_FILE)), { recursive: true });
  copyFileSync(join(ROOT, PRODUCTION), join(ROOT, RELEASE_FILE));

  process.stdout.write(
    [
      "",
      `version   ${version} (${separatedOf(version)})`,
      `tag       ${TAG_PREFIX}${version}`,
      `file      ${RELEASE_FILE}`,
      `written   ${WRITTEN_FILES.join(", ")}`,
      "Paste each block as one: it stops at the first command that fails (PowerShell 7 or Bash). After the repair, paste from that command on.",
      ...commandsAfter({ version, branch, root: HERE, developRoot: developRootNow(), written: WRITTEN_FILES }).flatMap(({ title, commands, note }) => ["", `# ${title}:`, `  ${asOnePaste(commands)}`, ...(note ? [`# ${note}.`] : [])]),
      "",
    ].join("\n"),
  );
  return 0;
}

/**
 * @param {string[]} args  none for a release, else the name of a step and what it needs
 * @returns {number}  the exit code
 * @purity non-pure
 */
function main([name, ...rest]) {
  if (name === undefined) return makeRelease();
  if (name === "merge-main") return mergeMain();
  const step = Object.hasOwn(STEPS, name) ? STEPS[/** @type {keyof typeof STEPS} */ (name)] : null;
  if (step === null) return stop(`no step ${name}; the steps are ${Object.keys(STEPS).join(", ")}`);
  if (!isCompact(rest[0] ?? "") || (name === "copy-records" && rest.length < 2)) return stop(`${name} needs the version${name === "copy-records" ? " and the folder of the reports" : ""}`);
  return step(rest);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(main(process.argv.slice(2)));
