// Spec: 1.7.
// Summary: node tools/release.mjs shall write the version (now, UTC, whole seconds) into the files of WRITTEN_FILES, build docs/index.html, make the beta of the same build, copy the build to RELEASE_FILE and print the commands of the rest (M3).
// Why: Nothing is committed, tagged, pushed or uploaded, because people run those commands; the tool prints them.
// Why: main takes a pull request only, so the version is written on the branch of that pull request, and the owner tags main after the merge.

import { execFileSync, execSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { BETA_FILE, writeBeta } from "./buildBeta.mjs";
import { compactOf, isCompact, separatedOf, separatedOfEpochSeconds } from "./version.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
export const TAG_PREFIX = "Release-";
export const RELEASE_FILE = "output/release/GRSMD.html";

// Why: The Japanese README version line is written with escapes so this
// file stays ASCII: "\u30d0\u30fc\u30b8\u30e7\u30f3" is the word for version,
// "\u30bf\u30b0" for tag, and \uff08 \uff09 are full-width parentheses.
export const README_POINTER_EN = /^Version rule: .*grsmd_gen2_spec_ja\.md.*1\.7.*$/m;
export const README_POINTER_JA = /^\u30d0\u30fc\u30b8\u30e7\u30f3\u306e\u898f\u5247: .*grsmd_gen2_spec_ja\.md.*1\.7.*$/m;
export const README_VERSION_EN = /^Version `(\d{8}T\d{6}Z)` \(tag `Release-(\d{8}T\d{6}Z)`\)$/m;
export const README_VERSION_JA = /^\u30d0\u30fc\u30b8\u30e7\u30f3 `(\d{8}T\d{6}Z)`\uff08\u30bf\u30b0 `Release-(\d{8}T\d{6}Z)`\uff09$/m;
export const CHANGELOG_VERSION = /^## \[(\d{8}T\d{6}Z)\] - (\d{4}-\d{2}-\d{2})$/m;
export const CHANGELOG_UNRELEASED = /^## \[Unreleased\]$/m;
/** Why: .github/workflows/pr-source-branch.yml lets a pull request into main from develop, hotfix/* and beta/* only, and develop holds PRIVATE_FOLDER. */
const RELEASE_BRANCHES = /^(?:beta\/release-|hotfix\/)[\w.-]+$/;
const MAIN = "origin/main";
/** Why: The records of the work stay in develop and never go into main (owner ruling JGQA RG1 = a, 2026-12-22). */
export const PRIVATE_FOLDER = "records";
const PRODUCTION = "docs/index.html";
const BETA = `docs/${BETA_FILE}`;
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
 * Spec: 1.7.4.
 * Summary: The function shall return the commands to run after the tool, in their order, under the person who runs them.
 * Why: The merge of main back into develop would take PRIVATE_FOLDER away there too, so that merge puts back the one develop has before it is committed.
 * @param {{version: string, branch: string}} release  version: compact form
 * @returns {{title: string, commands: string[]}[]}
 * @purity pure
 */
export function commandsAfter({ version, branch }) {
  const tag = `${TAG_PREFIX}${version}`;
  return [
    {
      title: "The coordinator opens the pull request, with the owner's OK (spec 1.7.4, step 4; test-records/ is spec 1.8.2):",
      commands: [
        `git rm -r --quiet --ignore-unmatch ${PRIVATE_FOLDER}`,
        `git add ${WRITTEN_FILES.join(" ")} test-records/${version}`,
        `git commit -m "Release ${version}"`,
        `git ls-tree -r --name-only HEAD ${PRIVATE_FOLDER}  # must print nothing`,
        `git push origin ${branch}`,
        `gh pr create --base main --head ${branch} --title "Release ${version}" --body "See CHANGELOG.md"`,
      ],
    },
    {
      title: "The owner merges the pull request with a merge commit, and then runs (step 5):",
      commands: [
        "git fetch origin",
        `git diff --stat origin/${branch} ${MAIN}  # must print nothing: main holds what was built`,
        `git tag ${tag} ${MAIN}`,
        `git push origin ${tag}`,
        `gh release create ${tag} ${RELEASE_FILE} --title "${tag}" --notes "See CHANGELOG.md"`,
      ],
    },
    {
      title: `The coordinator brings main into develop, and keeps ${PRIVATE_FOLDER}/ there (step 6; a conflict in ${PRIVATE_FOLDER}/ goes with the third line):`,
      commands: [
        "git switch develop",
        `git merge --no-ff --no-commit ${MAIN}`,
        `git checkout HEAD -- ${PRIVATE_FOLDER}`,
        `git commit -m "Merge main (${tag}) into develop"`,
        `git diff --stat HEAD^1 HEAD -- ${PRIVATE_FOLDER}  # must print nothing`,
        "git push origin develop",
      ],
    },
  ];
}

/**
 * Spec: 1.7.4.
 * Why: main could hold a commit (a hotfix, a beta) that the branch does not, and then main would not be what was built and tested.
 * @purity non-pure
 */
function isMainInBranch() {
  try {
    execFileSync("git", ["merge-base", "--is-ancestor", MAIN, "HEAD"], { cwd: ROOT, stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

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

/** @purity non-pure */
function main() {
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
  if (!isMainInBranch()) {
    process.stderr.write(`release: this branch does not hold ${MAIN}; run "git fetch origin", merge main into develop, and make the branch again\n`);
    return 1;
  }
  const version = compactOf(separatedOfEpochSeconds(Math.floor(Date.now() / 1000)));
  if (!isCompact(version)) throw new Error(`bad version ${version}`);
  const newest = newestChangelogVersion(readFileSync(join(ROOT, "CHANGELOG.md"), "utf8"));
  if (newest !== null && newest.version >= version) {
    process.stderr.write(`release: CHANGELOG.md already names ${newest.version}, not older than ${version}\n`);
    return 1;
  }

  try {
    rewrite("CHANGELOG.md", (text) => withChangelogRelease(text, version));
    rewrite("README.md", (text) => withReadmeVersion(text, version));
    rewrite("package.json", (text) => withPackageVersion(text, version, { lock: false }));
    rewrite("package-lock.json", (text) => withPackageVersion(text, version, { lock: true }));
    execSync("npm run build:release", { cwd: ROOT, stdio: "inherit" });
    // Spec: 5.18.
    // Why: The beta page stays public after a release, so it is made of the same build; an old one would keep the faults that this release fixes.
    writeBeta(join(ROOT, PRODUCTION), join(ROOT, BETA));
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
      ...commandsAfter({ version, branch }).flatMap(({ title, commands }) => ["", title, ...commands.map((command) => `  ${command}`)]),
      "",
    ].join("\n"),
  );
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(main());
