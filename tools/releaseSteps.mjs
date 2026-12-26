// Spec: 1.7.4, 1.8.2.
// Summary: This file shall hold the steps of a release around the build (tools/release.mjs): the commands that people run, the checks between them, and the merge of main into develop.
// Why: A step that fails must stop the next one, or main gets a tag without its version, or develop loses its records; so the commands go out as one chain for each person, and a check that git cannot say by its exit code is a command of the tool.

import { BETA_FILE, betaHtmlOf } from "./buildBeta.mjs";

export const TAG_PREFIX = "Release-";
export const RELEASE_FILE = "output/release/GRSMD.html";
export const PRODUCTION = "docs/index.html";
export const BETA = `docs/${BETA_FILE}`;
export const MAIN = "origin/main";
export const DEVELOP = "develop";
const REPOSITORY = "GoodRelax/gr-simple-md-renderer";
/** Why: The records of the work stay in develop and never go into main (owner ruling JGQA RG1 = a, 2026-12-22). */
export const PRIVATE_FOLDER = "records";
/** Summary: The constants shall name the test records of a release (1.8.2); the ones of Firefox may be missing. */
export const NEEDED_RECORDS = ["vitest-junit.xml", "e2e-junit.xml", "e2e-alone-junit.xml", "manual-test-record-ja.md"];
export const OTHER_RECORDS = ["e2e-firefox-junit.xml", "e2e-firefox-alone-junit.xml"];

/**
 * @typedef {{status: number, out: string}} GitAnswer
 * @typedef {(args: string[]) => GitAnswer} Git  runs git in one checkout and never throws
 */

/** @purity pure */
export const recordsFolderOf = (/** @type {string} */ version) => `test-records/${version}`;

/**
 * Summary: The function shall return the folder of the checkout that holds a branch, or null when none does.
 * @param {string} worktrees  what "git worktree list --porcelain" prints
 * @param {string} branch
 * @returns {string|null}
 * @purity pure
 */
export function checkoutOf(worktrees, branch) {
  const holder = worktrees
    .replace(/\r\n/g, "\n")
    .split("\n\n")
    .find((block) => block.split("\n").includes(`branch refs/heads/${branch}`));
  return /^worktree (.+)$/m.exec(holder ?? "")?.[1] ?? null;
}

/**
 * Summary: The function shall return what keeps a commit from being the release: another version, a file of PRIVATE_FOLDER, a missing test record, a page that is not the one to download, or a beta that is not made of that page.
 * Why: The line ends are left out of the comparison, because git may write the page with others than the build did.
 * Why: The beta stays public, so an old one would keep the faults that the release fixes (owner ruling JGQA BT1 = a).
 * @param {{version: string, packageText: string, files: string[], page: string, beta: string, download: string}} commit  files: the paths of PRIVATE_FOLDER and of the test records in it
 * @returns {string[]}
 * @throws {Error} the download is no page that a beta can be made of
 * @purity pure
 */
export function releaseProblems({ version, packageText, files, page, beta, download }) {
  const found = /** @type {{version?: string}} */ (JSON.parse(packageText)).version ?? "none";
  const kept = files.filter((file) => file.startsWith(`${PRIVATE_FOLDER}/`));
  const missing = NEEDED_RECORDS.map((name) => `${recordsFolderOf(version)}/${name}`).filter((file) => !files.includes(file));
  /** @purity pure */
  const plain = (/** @type {string} */ text) => text.replace(/\r\n/g, "\n");
  return [
    ...(found === version ? [] : [`package.json names the version ${found}, not ${version}`]),
    ...(kept.length === 0 ? [] : [`${kept.length} files of ${PRIVATE_FOLDER}/ are in it`]),
    ...missing.map((file) => `${file} is missing`),
    ...(plain(page) === plain(download) ? [] : [`${PRODUCTION} is not the same page as ${RELEASE_FILE}`]),
    ...(plain(beta) === betaHtmlOf(plain(download)) ? [] : [`${BETA} is not the beta of ${RELEASE_FILE}`]),
  ];
}

/**
 * Summary: The function shall return the time (ms) that a JUnit report began, and how many tests it holds; null and 0 when it says none.
 * @param {string} xml
 * @returns {{began: number|null, tests: number}}
 * @purity pure
 */
export function reportFacts(xml) {
  const times = [...xml.matchAll(/ timestamp="([^"]+)"/g)].map((found) => Date.parse(found[1])).filter((time) => !Number.isNaN(time));
  return { began: times.length === 0 ? null : times.reduce((first, time) => Math.min(first, time)), tests: (xml.match(/<testcase\b/g) ?? []).length };
}

/**
 * Spec: 1.7.4.
 * Summary: The function shall return the commands to run after the tool, in their order, under the person who runs them.
 * Why: Each command names its folder, because develop can be in another checkout, and a person can paste from any folder.
 * @param {{version: string, branch: string, root: string, developRoot: string|null, written: string[]}} release  version: compact form; root: this checkout; developRoot: the one that holds develop
 * @returns {{title: string, commands: string[], note?: string}[]}
 * @purity pure
 */
export function commandsAfter({ version, branch, root, developRoot, written }) {
  const tag = `${TAG_PREFIX}${version}`;
  const here = `git -C "${root}"`;
  const tool = `node "${root}/tools/release.mjs"`;
  const developed = developRoot ?? root;
  const onto = developRoot === null ? [`${here} switch ${DEVELOP}`] : [];
  return [
    {
      title: `Step 4, the coordinator: copy the test records, then count the personal information in ${recordsFolderOf(version)}/ and find 0 (spec 1.8.2)`,
      commands: [`${tool} copy-records ${version} "${developed}/output/test-results"`],
    },
    {
      title: "Step 4, the coordinator, with the owner's OK: open the pull request",
      commands: [
        `${here} rm -r --quiet --ignore-unmatch ${PRIVATE_FOLDER}`,
        `${here} add ${written.join(" ")} ${recordsFolderOf(version)}`,
        `${here} commit -m "Release ${version}"`,
        `${tool} check-commit ${version}`,
        `${here} push origin ${branch}`,
        `gh pr create --repo ${REPOSITORY} --base main --head ${branch} --title "Release ${version}" --body "See CHANGELOG.md"`,
      ],
    },
    {
      title: "Step 5, the owner: merge the pull request with a merge commit on GitHub, then",
      commands: [
        `${here} fetch origin`,
        `${tool} check-main ${version}`,
        `${here} tag ${tag} ${MAIN}`,
        `${here} push origin ${tag}`,
        `gh release create ${tag} "${root}/${RELEASE_FILE}" --repo ${REPOSITORY} --verify-tag --title "${tag}" --notes "See CHANGELOG.md"`,
      ],
      note: "When only gh release create fails, run that last line alone, because the tag is there already",
    },
    {
      title: `Step 6, the coordinator: bring main into develop, and keep ${PRIVATE_FOLDER}/ there`,
      commands: [...onto, `${tool} merge-main`, ...commitOfMerge(developed, `Merge main (${tag}) into ${DEVELOP}`)],
    },
  ];
}

/**
 * @param {string} folder  the checkout that holds develop
 * @param {string} message
 * @returns {string[]}
 * @purity pure
 */
export function commitOfMerge(folder, message) {
  return [`git -C "${folder}" commit -m "${message}"`, `git -C "${folder}" push origin ${DEVELOP}`];
}

/**
 * Summary: The function shall return commands as one text to paste, where each runs only when the one before it went well.
 * Why: PowerShell 7 and Bash both go on with the next line behind "&&", so a paste is one chain and not many commands.
 * @param {string[]} commands
 * @returns {string}
 * @purity pure
 */
export function asOnePaste(commands) {
  return commands.join(" &&\n  ");
}

/** @purity non-pure */
const holdsRecords = (/** @type {Git} */ git) => git(["diff", "--cached", "--quiet", "HEAD", "--", PRIVATE_FOLDER]).status === 0;

/**
 * Summary: The function shall tell of a merge that waits for its commit: the files that git could not merge, and whether a person may commit it once these are repaired; null: none waits.
 * Why: Only the merge of main with PRIVATE_FOLDER as develop has it may be committed; one that was begun by hand takes the folder away.
 * @param {Git} git
 * @returns {{canFinish: boolean, left: string[]}|null}
 * @purity non-pure
 */
export function waitingMerge(git) {
  const merged = git(["rev-parse", "--quiet", "--verify", "MERGE_HEAD"]);
  if (merged.status !== 0) return null;
  const left = git(["diff", "--name-only", "--diff-filter=U"]).out.trim();
  const isMain = git(["rev-parse", MAIN]).out.trim() === merged.out.trim();
  return { canFinish: isMain && holdsRecords(git), left: left === "" ? [] : left.split(/\r?\n/) };
}

/**
 * Spec: 1.7.4.
 * Summary: The function shall merge main into the develop of a checkout up to the commit, with PRIVATE_FOLDER as develop has it, and return what stopped it, or null when only the commit is left.
 * Why: main has no PRIVATE_FOLDER, so a plain merge takes the folder away from develop: without a word for a file that did not change, and as a conflict for one that did.
 * Why: git ends the merge with an error for such a conflict too, so the merge is judged by what is left of it.
 * @param {Git} git  in the checkout that holds develop
 * @returns {string|null}
 * @purity non-pure
 */
export function mergeMainKeepingRecords(git) {
  if (git(["branch", "--show-current"]).out.trim() !== DEVELOP) return `this checkout is not on ${DEVELOP}`;
  if (waitingMerge(git) !== null) return "a merge is under way here; finish it, or undo it with: git merge --abort";
  if (git(["status", "--porcelain", "--untracked-files=no"]).out.trim() !== "") return "the checkout has changes; commit or remove them first";
  if (git(["fetch", "--quiet", "origin"]).status !== 0) return "git fetch origin failed";
  if (git(["merge-base", "--is-ancestor", MAIN, "HEAD"]).status === 0) return `${DEVELOP} holds ${MAIN} already, so there is nothing to merge`;
  const merge = git(["merge", "--no-ff", "--no-commit", MAIN]);
  if (waitingMerge(git) === null) return `the merge did not start: ${merge.out.trim()}`;
  if (git(["checkout", "HEAD", "--", PRIVATE_FOLDER]).status !== 0) return `${PRIVATE_FOLDER}/ could not be put back; undo with: git merge --abort`;
  if (!holdsRecords(git)) return `${PRIVATE_FOLDER}/ is not as ${DEVELOP} has it; undo with: git merge --abort`;
  const left = waitingMerge(git)?.left ?? [];
  return left.length === 0 ? null : `these files need a person before the commit: ${left.join(", ")}`;
}
