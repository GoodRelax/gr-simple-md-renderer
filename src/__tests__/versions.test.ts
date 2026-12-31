import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import {
  compactOf,
  isCompact,
  separatedOf,
  separatedOfEpochSeconds,
  stampBuildVersion,
} from "../../tools/version.mjs";
import {
  checkReleaseBranch,
  RESTORE_HINT,
  WRITTEN_FILES,
  newestChangelogVersion,
  withChangelogRelease,
  withPackageVersion,
  withReadmeVersion,
  README_VERSION_EN,
  README_VERSION_JA,
} from "../../tools/release.mjs";
import { asOnePaste, checkoutOf, commandsAfter, mergeMainKeepingRecords, NEEDED_RECORDS, releaseProblems, reportFacts, waitingMerge } from "../../tools/releaseSteps.mjs";
import { BETA_ROBOTS, PRODUCTION_ROBOTS } from "../../tools/buildBeta.mjs";
import { buildVersionOf } from "../../vite.config.js";
import { readExpandedIndexHtml } from "../../tools/helpFiles.mjs";

// Spec: 1.7.
// Why: Machines keep the version rule (M1, M2, M3).

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

// Why: These numbers were written on more than one note before the check came (2026-12-24), and a number once given is not used for something else.
const NOTES_OF_ONE_NUMBER: Record<string, number> = { "2.2": 2, "2.6": 3, "2.23": 3, "2.94": 3 };

/** Summary: The function shall give what is wrong with the version at the head of the test spec and with those of its change notes: the head names the newest note, no number goes back, and none is used again. */
function noteProblems(testSpec: string): string[] {
  const head = /^\*\*[^\n*]+:\*\* 2\.(\d+)$/m.exec(testSpec)?.[1];
  const notes = [...testSpec.matchAll(/^> v2\.(\d+) /gm)].map((m) => Number(m[1]));
  const problems = head === String(Math.max(...notes)) ? [] : [`the head says 2.${head}, the newest note 2.${Math.max(...notes)}`];
  for (const [i, number] of notes.entries()) if (number < (notes[i - 1] ?? 0)) problems.push(`2.${number} comes behind 2.${notes[i - 1]}`);
  for (const number of new Set(notes)) {
    const count = notes.filter((n) => n === number).length;
    if (count !== (NOTES_OF_ONE_NUMBER[`2.${number}`] ?? 1)) problems.push(`2.${number} stands on ${count} notes`);
  }
  return problems;
}

/** Summary: The function shall return the date at the head of a spec and the newest date of its notes, each as YYYY-MM-DD. */
function datesOf(spec: string, notes: RegExp): { head: string | undefined; newest: string | undefined } {
  const lines = spec.split("\n");
  const DATE = /\d{4}-\d{2}-\d{2}/;
  const head = lines.find((line) => /^\*\*[^*]+:\*\* \d{4}-/.test(line)); // Why: The line with the date stands before the first note.
  const all = lines.filter((line) => notes.test(line)).map((line) => DATE.exec(line)?.[0] ?? "");
  return { head: DATE.exec(head ?? "")?.[0], newest: all.sort().at(-1) };
}
const read = (file: string) => readFileSync(resolve(root, file), "utf8").replace(/\r\n/g, "\n");

/** Summary: The function shall check every place that names the version and give the problems found: all name the same compact version, or, before the first release, none names one. */
function checkVersions({ pkg, lock, changelog, readme }: Record<"pkg" | "lock" | "changelog" | "readme", string>) {
  const pkgJson = JSON.parse(pkg);
  const lockJson = JSON.parse(lock);
  const heading = newestChangelogVersion(changelog);
  const places = {
    "package.json": pkgJson.version,
    "package-lock.json version": lockJson.version,
    'package-lock.json packages[""].version': lockJson.packages[""].version,
    "CHANGELOG.md newest heading": heading?.version,
    "README.md (en)": README_VERSION_EN.exec(readme)?.[1],
    "README.md (en) tag": README_VERSION_EN.exec(readme)?.[2],
    "README.md (ja)": README_VERSION_JA.exec(readme)?.[1],
    "README.md (ja) tag": README_VERSION_JA.exec(readme)?.[2],
  };
  const named = Object.entries(places).filter(([, v]) => v !== undefined);
  if (named.length === 0) return { version: null, problems: [] }; // Why: Before the first release no place names a version.
  const problems = [];
  const version = places["package.json"];
  for (const [place, value] of Object.entries(places)) {
    if (value !== version) problems.push(`${place}: ${value} (package.json: ${version})`);
  }
  if (version !== undefined && !isCompact(version)) problems.push(`not the compact form: ${version}`);
  if (heading && isCompact(heading.version) && heading.date !== separatedOf(heading.version).slice(0, 10)) {
    problems.push(`CHANGELOG.md heading date ${heading.date} is not the UTC day of ${heading.version}`);
  }
  return { version, problems };
}

const current = () => ({
  pkg: read("package.json"),
  lock: read("package-lock.json"),
  changelog: read("CHANGELOG.md"),
  readme: read("README.md"),
});

describe("versions (AT-VER)", () => {
  it("AT-VER-01a should name the same version in package.json, package-lock.json (2), CHANGELOG.md's newest version and README.md (2), or none yet", () => {
    const { problems } = checkVersions(current());
    expect(problems).toEqual([]);
  });

  it("AT-VER-01b should pass a release written by tools/release.mjs in the check itself, and fail one place left behind", () => {
    const v = "20261022T013000Z";
    const texts = current();
    // Why: Just after a release the change log has no open heading until the next change, and this test runs in that state too.
    const open = /^## \[Unreleased\]$/m.test(texts.changelog) ? texts.changelog : texts.changelog.replace(/^## \[/m, () => "## [Unreleased]\n\n## [");
    const released = {
      pkg: withPackageVersion(texts.pkg, v, { lock: false }),
      lock: withPackageVersion(texts.lock, v, { lock: true }),
      changelog: withChangelogRelease(open, v),
      readme: withReadmeVersion(texts.readme, v),
    };
    expect(checkVersions(released)).toEqual({ version: v, problems: [] });
    expect(released.changelog).toContain(`## [${v}] - 2026-10-22`);
    // Why: The next release replaces the README lines instead of adding more.
    const next = "20261101T000000Z";
    const again = withReadmeVersion(released.readme, next);
    expect(again.match(/^Version `/gm)).toHaveLength(1);
    expect(checkVersions({ ...released, readme: again }).problems).toHaveLength(4);
    expect(checkVersions({ ...released, lock: texts.lock }).problems).toHaveLength(2);
    const wrongDay = released.changelog.replace(`## [${v}] - 2026-10-22`, `## [${v}] - 2026-10-21`);
    expect(checkVersions({ ...released, changelog: wrongDay }).problems).toEqual([
      `CHANGELOG.md heading date 2026-10-21 is not the UTC day of ${v}`,
    ]);
  });

  it("AT-VER-01c should keep the files' shape with tools/release.mjs: name first, then version, and the lock's packages in their order", () => {
    const v = "20261022T013000Z";
    const pkg = JSON.parse(withPackageVersion(read("package.json"), v, { lock: false }));
    expect(Object.keys(pkg).slice(0, 2)).toEqual(["name", "version"]);
    const lockBefore = JSON.parse(read("package-lock.json"));
    const lock = JSON.parse(withPackageVersion(read("package-lock.json"), v, { lock: true }));
    expect(Object.keys(lock).slice(0, 2)).toEqual(["name", "version"]);
    expect(Object.keys(lock.packages)).toEqual(Object.keys(lockBefore.packages));
    expect(lock.packages[""]).toEqual({ ...lockBefore.packages[""], version: v });
    expect(() => withChangelogRelease("# Changelog\n\n## [Unreleased] - 2026-10-10\n", v)).toThrow(/Unreleased/);
  });

  it("AT-VER-02a should write the version into the help's two slots in the build and fail on a wrong help", () => {
    const html = readExpandedIndexHtml(root);
    const dev = stampBuildVersion(html, { kind: "dev", instant: "2026-10-23T04:00:00Z" });
    expect(dev).toContain('<span data-build-kind="dev">Development build</span>');
    expect(dev).not.toContain('data-build-kind="release"');
    expect(dev.match(/<time datetime="2026-10-23T04:00:00Z">2026-10-23T04:00:00Z<\/time>/g)).toHaveLength(2);
    const rel = stampBuildVersion(html, { kind: "release", instant: "2026-10-22T01:30:00Z" });
    expect(rel).toContain('<span data-build-kind="release">Version</span>');
    expect(rel).not.toContain("Development build");
    expect(rel).not.toContain('data-build-kind="dev"');
    expect(rel.replace(/<p class="help-version"[\s\S]*?<\/p>/g, "")).toBe(html.replace(/<p class="help-version"[\s\S]*?<\/p>/g, ""));

    const slot = '<p data-build-version><span data-build-kind="release">V</span><span data-build-kind="dev">D</span> <time></time></p>';
    const build = { kind: "dev" as const, instant: "2026-10-23T04:00:00Z" };
    expect(() => stampBuildVersion(slot, build)).toThrow(/2 version slots/);
    expect(() => stampBuildVersion(slot + slot + slot, build)).toThrow(/2 version slots/);
    expect(() => stampBuildVersion("<p>none</p>", build)).toThrow(/found 0/);
    expect(() => stampBuildVersion(slot + slot.replace('<span data-build-kind="dev">D</span>', ""), build)).toThrow(/data-build-kind="dev"/);
    expect(() => stampBuildVersion(slot + slot.replace("<time></time>", "<time>x</time>"), build)).toThrow(/empty <time>/);
    expect(() => stampBuildVersion(slot + slot, { kind: "beta" as "dev", instant: build.instant })).toThrow(/kind/);
    expect(() => stampBuildVersion(slot + slot, { kind: "dev", instant: "20261023T040000Z" })).toThrow(/separated/);
  });

  it("AT-VER-02b should take package.json's version in a release build, and the HEAD commit's time in any other build", () => {
    const deps = (version: string | undefined, seconds: number) => ({ readPackage: () => ({ version }), headEpochSeconds: () => seconds });
    expect(buildVersionOf("release", deps("20261022T013000Z", 0))).toEqual({ kind: "release", instant: "2026-10-22T01:30:00Z" });
    expect(buildVersionOf("production", deps(undefined, 1792728000))).toEqual({ kind: "dev", instant: "2026-10-23T04:00:00Z" });
    expect(buildVersionOf("development", deps("20261022T013000Z", 1792728000)).kind).toBe("dev");
    expect(() => buildVersionOf("release", deps(undefined, 0))).toThrow(/no version/);
    expect(() => buildVersionOf("release", deps("2026.1022.13000", 0))).toThrow(/compact/);
    expect(() => buildVersionOf("production", deps(undefined, NaN))).toThrow(/seconds/);
  });

  it.each([
    ["20261022T013000Z", "2026-10-22T01:30:00Z"],
    ["20240229T235959Z", "2024-02-29T23:59:59Z"],
    ["20270101T000000Z", "2027-01-01T00:00:00Z"],
  ])("AT-VER-03a should convert %s <-> %s", (compact, separated) => {
    expect(separatedOf(compact)).toBe(separated);
    expect(compactOf(separated)).toBe(compact);
    expect(isCompact(compact)).toBe(true);
  });

  it.each(["20261322T013000Z", "20230229T000000Z", "20261022T246000Z", "20261022T013000", "2026-10-22T01:30:00Z", "", "Release-20261022T013000Z"])(
    "AT-VER-03b should not take %j as a compact version",
    (text) => {
      expect(isCompact(text)).toBe(false);
      expect(() => separatedOf(text)).toThrow();
    },
  );

  it("AT-VER-03c should turn a time in seconds into the separated form without a fraction", () => {
    expect(separatedOfEpochSeconds(0)).toBe("1970-01-01T00:00:00Z");
    expect(separatedOfEpochSeconds(1792728000)).toBe("2026-10-23T04:00:00Z");
    expect(() => separatedOfEpochSeconds(1.5)).toThrow();
    expect(() => compactOf("2026-10-22 01:30:00Z")).toThrow();
  });

  it("AT-VER-04 should keep the rule in spec 1.7 only, with README.md, CHANGELOG.md and the test spec pointing to it and not restating the forms", () => {
    const POINTER = /grsmd_gen2_spec_ja\.md[^\n]*1\.7/g;
    const files = {
      "README.md": 2, // Why: The two are English and Japanese.
      "CHANGELOG.md": 1,
      "spec/gen2_prerelease_test_spec_ja.md": 1,
    };
    for (const [file, count] of Object.entries(files)) {
      const text = read(file);
      expect((text.match(POINTER) ?? []).length, `${file}: pointers to spec 1.7`).toBe(count);
      for (const form of ["YYYYMMDDTHHMMSSZ", "YYYY-MM-DDTHH:MM:SSZ"]) {
        expect(text.includes(form), `${file} restates ${form}`).toBe(false);
      }
    }
    const spec = read("spec/grsmd_gen2_spec_ja.md");
    const section = /^### 1\.7 [^\n]*\n([\s\S]*?)(?=^## |^### )/m.exec(spec) as RegExpExecArray;
    expect(section, "spec 1.7 exists").not.toBeNull();
    for (const form of ["YYYYMMDDTHHMMSSZ", "YYYY-MM-DDTHH:MM:SSZ", "Release-", "build:release", "tools/release.mjs"]) {
      expect(section[1], `spec 1.7 names ${form}`).toContain(form);
    }
    const outside = spec.replace(section[0], "");
    for (const form of ["YYYYMMDDTHHMMSSZ", "YYYY-MM-DDTHH:MM:SSZ"]) {
      expect(outside.includes(form), `spec outside 1.7 restates ${form}`).toBe(false);
    }
  });

  it("AT-VER-06a should name the newest change note at the head of the test spec, with no number that goes back or comes twice", () => {
    expect(noteProblems(`${read("spec/gen2_prerelease_test_spec_ja.md")}\n${read("spec/gen2_prerelease_test_spec_changelog_ja.md")}`)).toEqual([]);
  });

  it.each([
    ["2.5", ["2.3", "2.4"], ["the head says 2.5, the newest note 2.4"]],
    ["2.4", ["2.1", "2.4", "2.3"], ["2.3 comes behind 2.4"]],
    ["2.10", ["2.9", "2.10", "2.10"], ["2.10 stands on 2 notes"]],
    ["2.10", ["2.9", "2.10"], []],
  ])("AT-VER-06b should find in the check what is wrong with the head %s and the notes %j", (head, notes, problems) => {
    expect(noteProblems([`**Version:** ${head}`, ...notes.map((n) => `> v${n} change`)].join("\n"))).toEqual(problems);
  });

  it.each([
    ["spec/gen2_prerelease_test_spec_ja.md", "spec/gen2_prerelease_test_spec_changelog_ja.md", /^> v2\.\d+ [^\n]*?\d{4}-/],
    ["spec/grsmd_gen2_spec_ja.md", "spec/grsmd_gen2_spec_changelog_ja.md", /^\*\*[^*]+:\*\* \d{4}-\d{2}-\d{2} \u2014/],
  ])("AT-VER-06c should date the head of %s with the newest change note of %s, and keep no note in the spec", (file, changelog, notes) => {
    const { head, newest: noteInSpec } = datesOf(read(file), notes);
    expect(noteInSpec).toBeUndefined();
    const { newest } = datesOf(read(changelog), notes);
    expect(newest).toBeDefined();
    expect(head).toBe(newest);
  });

  it("AT-VER-05a should make npm run build:release a release-mode build", () => {
    const pkg = JSON.parse(read("package.json"));
    expect(pkg.scripts["build:release"]).toBe("vite build --mode release");
    expect(pkg.scripts.build).toBe("vite build");
  });

  it.each([
    ["beta/release-20261225", null],
    ["hotfix/image-policy", null],
    ["main", /pull request into main .*not on branch "main"/],
    ["develop", /not on branch "develop"/],
    ["beta/9", /not on branch "beta\/9"/],
    ["feature/help-improve", /not on branch "feature\/help-improve"/],
    ["beta/release-1; rm -r .", /not on branch/],
    ["", /not on a detached HEAD/],
  ])("AT-VER-05b should run tools/release.mjs on the branch of the pull request only for %j", (branch, refusal) => {
    const why = checkReleaseBranch(branch);
    if (refusal === null) expect(why).toBeNull();
    else expect(why).toMatch(refusal);
  });

  it("AT-VER-05c should say how to restore every file that tools/release.mjs writes when it stops after writing", () => {
    expect(WRITTEN_FILES).toEqual(["package.json", "package-lock.json", "CHANGELOG.md", "README.md", "docs/index.html", "docs/grsmd-beta.html"]);
    expect(RESTORE_HINT).toBe(
      "restore with: git checkout -- package.json package-lock.json CHANGELOG.md README.md docs/index.html docs/grsmd-beta.html  (then run the tool again)",
    );
    const source = read("tools/release.mjs");
    // Why: Both stops after the files are written print the hint.
    expect(source.match(/\$\{RESTORE_HINT\}/g)).toHaveLength(2);
  });

  const version = "20261225T010203Z";
  const branch = "beta/release-20261225";
  const release = { version, branch, root: "C:/r", developRoot: "C:/d", written: WRITTEN_FILES };
  const tool = 'node "C:/r/tools/release.mjs"';

  it("AT-VER-07a should give commands that reach main by a pull request only, and tag main after the check of main", () => {
    const [copy, open, merged, back] = commandsAfter(release).map(({ commands }) => commands);
    expect(copy).toEqual([`${tool} copy-records ${version} "C:/d/output/test-results"`]);
    expect(open.map((command) => command.split(" ").slice(0, 5).join(" "))).toEqual([
      'git -C "C:/r" rm -r',
      'git -C "C:/r" add package.json',
      'git -C "C:/r" commit -m',
      `${tool} check-commit ${version}`,
      'git -C "C:/r" push origin',
      "gh pr create --repo GoodRelax/gr-simple-md-renderer",
    ]);
    expect(open[1]).toBe(`git -C "C:/r" add ${WRITTEN_FILES.join(" ")} test-records/${version}`);
    expect(open.at(-1)).toContain(`--base main --head ${branch} `);
    expect(merged.slice(0, 4)).toEqual([
      'git -C "C:/r" fetch origin',
      `${tool} check-main ${version}`,
      `git -C "C:/r" tag Release-${version} origin/main`,
      `git -C "C:/r" push origin Release-${version}`,
    ]);
    expect(merged[4]).toContain(`gh release create Release-${version} "C:/r/output/release/GRSMD.html" `);
    expect(commandsAfter(release).map(({ note }) => note !== undefined)).toEqual([false, false, true, false]);
    const pushes = [...open, ...merged, ...back].filter((command) => command.includes(" push "));
    expect(pushes.map((command) => command.split(" ").at(-1))).toEqual([branch, `Release-${version}`, "develop"]);
  });

  it("AT-VER-07b should merge main in the checkout that holds develop, and take develop into this one only when none does", () => {
    const worktrees = "worktree C:/r\nHEAD 1\nbranch refs/heads/beta/x\n\nworktree C:/a develop\nHEAD 2\nbranch refs/heads/develop\n\nworktree C:/e\nHEAD 3\ndetached\n";
    expect(checkoutOf(worktrees, "develop")).toBe("C:/a develop");
    expect(checkoutOf(worktrees.replaceAll("\n", "\r\n"), "develop")).toBe("C:/a develop");
    expect(checkoutOf(worktrees.replace("heads/develop", "heads/develop-2"), "develop")).toBeNull();
    const backOf = (developRoot: string | null) => commandsAfter({ ...release, developRoot }).at(-1)?.commands;
    expect(backOf("C:/d")).toEqual([`${tool} merge-main`, `git -C "C:/d" commit -m "Merge main (Release-${version}) into develop"`, 'git -C "C:/d" push origin develop']);
    expect(backOf(null)?.slice(0, 2)).toEqual(['git -C "C:/r" switch develop', `${tool} merge-main`]);
  });

  it("AT-VER-07c should name a release branch that the check of the pull request lets into main", () => {
    const allowed = /^ +([\w*/|]+)\)$/m.exec(read(".github/workflows/pr-source-branch.yml"))?.[1].split("|") as string[];
    const patterns = allowed.map((glob) => new RegExp(`^${glob.replace("*", ".*")}$`));
    for (const branch of ["beta/release-20261225", "hotfix/image-policy"]) {
      expect(checkReleaseBranch(branch)).toBeNull();
      expect(patterns.some((pattern) => pattern.test(branch))).toBe(true);
    }
  });

  it("AT-VER-07d should join the commands so that a paste stops at the first one that fails", () => {
    expect(asOnePaste(["a", "b", "c"])).toBe("a &&\n  b &&\n  c");
  });

  const records = NEEDED_RECORDS.map((name) => `test-records/${version}/${name}`);
  const pageOf = (robots: string) => `<head>\n${robots}\n</head>\n<p>\n`;
  const right = { version, packageText: `{"version": "${version}"}`, files: records, page: pageOf(PRODUCTION_ROBOTS), beta: pageOf(BETA_ROBOTS), download: pageOf(PRODUCTION_ROBOTS).replaceAll("\n", "\r\n") };

  it.each([
    ["the release, with other line ends in the page", {}, []],
    ["another version", { packageText: '{"version": "20260101T000000Z"}' }, [`package.json names the version 20260101T000000Z, not ${version}`]],
    ["no version", { packageText: "{}" }, [`package.json names the version none, not ${version}`]],
    ["the records of the work", { files: [...records, "records/plan/a.json"] }, ["1 files of records/ are in it"]],
    ["a missing test record", { files: records.slice(1) }, [`${records[0]} is missing`]],
    ["another page", { page: "<b>\n" }, ["docs/index.html is not the same page as output/release/GRSMD.html"]],
    ["the beta of another build", { beta: pageOf(BETA_ROBOTS).replace("<p>", "<b>") }, ["docs/grsmd-beta.html is not the beta of output/release/GRSMD.html"]],
    ["the page itself in the place of the beta", { beta: pageOf(PRODUCTION_ROBOTS) }, ["docs/grsmd-beta.html is not the beta of output/release/GRSMD.html"]],
  ])("AT-VER-08a should tell a commit that is the release from one that is not: %s", (_case, change, problems) => {
    expect(releaseProblems({ ...right, ...change })).toEqual(problems);
  });

  /** Summary: The function shall return a git that writes down its commands and answers each with 0 and no text, save those named by their start. */
  function fakeGit(answers: Record<string, { status?: number; out?: string }>) {
    const calls: string[] = [];
    const known: typeof answers = { "branch --show-current": { out: "develop\n" }, "merge-base": { status: 1 }, ...answers };
    let isMerging = answers["MERGE_HEAD"] !== undefined;
    const git = (args: string[]) => {
      const call = args.join(" ");
      calls.push(call);
      if (call.startsWith("merge ")) isMerging = known["merge does not start"] === undefined;
      if (call.endsWith("MERGE_HEAD")) return isMerging ? { status: 0, out: "1a2b\n" } : { status: 1, out: "" };
      const start = Object.keys(known).find((key) => call.startsWith(key));
      return { status: 0, out: "", ...(start === undefined ? {} : known[start]) };
    };
    return { git, calls };
  }

  it("AT-VER-08b should merge main up to the commit and put the records of develop back, also when git calls them a conflict", () => {
    const { git, calls } = fakeGit({ "merge --no-ff": { status: 1, out: "CONFLICT (modify/delete): records/plan/a.json" } });
    expect(mergeMainKeepingRecords(git)).toBeNull();
    const merge = calls.indexOf("merge --no-ff --no-commit origin/main");
    expect(calls.indexOf("fetch --quiet origin")).toBeLessThan(merge);
    expect(calls.indexOf("checkout HEAD -- records")).toBeGreaterThan(merge);
    expect(calls.some((call) => /^(commit|push|tag|reset)/.test(call))).toBe(false);
  });

  it.each([
    ["another branch", { "branch --show-current": { out: "beta/x\n" } }, /not on develop/, false],
    ["a merge that waits already", { MERGE_HEAD: {} }, /a merge is under way/, false],
    ["changes in the checkout", { "status --porcelain": { out: " M a\n" } }, /has changes/, false],
    ["no network", { fetch: { status: 1 } }, /fetch origin failed/, false],
    ["main in develop already", { "merge-base": { status: 0 } }, /nothing to merge/, false],
    ["a merge that does not start", { "merge does not start": {} }, /did not start/, true],
    ["records that stay away", { "checkout HEAD": { status: 1 } }, /could not be put back/, true],
    ["a conflict in another file", { "diff --name-only": { out: "README.md\r\nsrc/a.ts\n" } }, /need a person before the commit: README\.md, src\/a\.ts$/, true],
    ["other records than those of develop", { "diff --cached": { status: 1 } }, /not as develop has it/, true],
  ])("AT-VER-08c should say what stopped the merge of main: %s", (_case, answers, problem, isMerged) => {
    const { git, calls } = fakeGit(answers);
    expect(mergeMainKeepingRecords(git)).toMatch(problem);
    expect(calls.some((call) => call.startsWith("merge --no-ff"))).toBe(isMerged);
  });

  it("AT-VER-08d should name the files that a waiting merge still holds, and let nobody commit another merge, or one without the records of develop", () => {
    expect(waitingMerge(fakeGit({}).git)).toBeNull();
    const left = { MERGE_HEAD: {}, "diff --name-only": { out: "README.md\r\nsrc/a.ts\n" } };
    expect(waitingMerge(fakeGit({ ...left, "rev-parse origin/main": { out: "1a2b\n" } }).git)).toEqual({ canFinish: true, left: ["README.md", "src/a.ts"] });
    expect(waitingMerge(fakeGit({ ...left, "rev-parse origin/main": { out: "1a2b\n" }, "diff --cached": { status: 1 } }).git)?.canFinish).toBe(false);
    expect(waitingMerge(fakeGit({ MERGE_HEAD: {}, "rev-parse origin/main": { out: "9f9f\n" } }).git)).toEqual({ canFinish: false, left: [] });
  });

  it("AT-VER-08e should read when a report began and how many tests it holds, and say when it names no time", () => {
    const xml = '<testsuites><testsuite timestamp="2026-12-24T04:40:40.283Z"><testcase name="a"/><testcase name="b"></testcase></testsuite><testsuite timestamp="2026-12-24T04:40:39.000Z"/></testsuites>';
    expect(reportFacts(xml)).toEqual({ began: Date.parse("2026-12-24T04:40:39.000Z"), tests: 2 });
    expect(reportFacts('<testsuites timestamp="soon"/>')).toEqual({ began: null, tests: 0 });
  });
});
