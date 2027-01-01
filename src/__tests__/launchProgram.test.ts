// @vitest-environment node
import { beforeAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, rmdirSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { LAUNCH_SLOT } from "../../vite.config.js";
import {
  COPY_NAME, CSP_RULE, GRSMD, INVALID_HELP_PATHS, LINKED_BUILD, MAX_BYTES, RANDOM, RUN_TIMEOUT, SHELLS, blockOf, compileHelperChecks, copies, copyName, envOf,
  helperProcesses, helpOf, helpText, holdLink, installHelper, installStandIn, linkOf, programPathOf, replyFrom, run, runHelperCheck, runProgram, setUp, tempOf, useOpenWithRegistration, useSaveHelper, whileFileHeld, writeThrough,
} from "./helpers/launcherRuns.ts";

// Spec: 5.1, 5.3.
// Why: The tests start the program itself with -NoStart, or in a way that a check refuses, so no browser and no window can open.

useSaveHelper();

const DAY_MS = 86_400_000;
const WINDOWS_POWERSHELL = "powershell.exe";
const openWithRegistration = useOpenWithRegistration();
const NOT_READY = "Grsmd: GRSMD is not ready for Open with. Run Register-Grsmd.ps1 again from your GRSMD folder.";

describe.skipIf(SHELLS.length === 0).each(SHELLS)("the installed opener under %s (5.3)", (shell) => {
  it("AT-LAUNCH-133 (5.3) should resolve the installed, explicit and adjacent invocations and refuse an invalid location", async () => {
    const fixture = openWithRegistration(shell);
    const { dir, opener } = fixture;
    const { page, program, location } = fixture.register();
    const target = join(dir, "a.md");
    writeFileSync(target, "before");
    const { text } = await fixture.takeCopy(target);
    expect(blockOf(text)[3]).toBe(pathToFileURL(page).href);
    const selfCheck = await runProgram(dir, ["-SelfCheck"], { program: opener, grsmdPath: null });
    expect([await selfCheck.ended, selfCheck.stdout, selfCheck.stderr]).toEqual([0, "", ""]);

    const second = setUp(LINKED_BUILD);
    const standalone = join(second, "GRSMD.exe");
    copyFileSync(opener, standalone);
    const adjacent = await runProgram(second, [target], { program: standalone, grsmdPath: null });
    expect(adjacent.stderr).toBe("");
    expect(blockOf(readFileSync(join(tempOf(second), copies(second)[0]), "utf8"))[3]).toBe(pathToFileURL(join(second, "GRSMD.html")).href);
    const explicit = await runProgram(second, [target, "-NoStart"], { program, grsmdPath: page });
    expect(explicit.stderr).toBe("");
    const decodedPages = copies(second).map((name) => blockOf(readFileSync(join(tempOf(second), name), "utf8"))[3]);
    expect(decodedPages).toContain(pathToFileURL(page).href);

    const forwarded = join(envOf(dir).TEMP, "forwarded.txt");
    const window = join(envOf(dir).TEMP, "window.txt");
    const stale = `${"0".repeat(64)}|${page}`;
    expect((await fixture.takeCopy(target, { GRSMD_TEST_STALE_PAIR: stale })).program).toBe(program);
    expect(readFileSync(forwarded, "utf8").trim().split(/\r?\n/)).toEqual([program, program]);

    const refused = async (message: string) => {
      rmSync(forwarded);
      const result = await runProgram(dir, [target], { program: opener, grsmdPath: null });
      expect([await result.ended, result.stderr]).toEqual([1, message]);
      expect(readFileSync(window, "utf8")).toBe(message.slice("Grsmd: ".length));
      expect(existsSync(forwarded)).toBe(false);
      writeFileSync(forwarded, "");
    };
    fixture.setLocation(null);
    await refused(NOT_READY);
    for (const value of ["0".repeat(64), `${"A".repeat(64)}|${page}`, `${"0".repeat(64)}|GRSMD.html`,
      `${"0".repeat(64)}|\\\\server\\share\\GRSMD.html`, `${"0".repeat(64)}|${page}`]) {
      fixture.setLocation(value);
      await refused(NOT_READY);
    }
    fixture.setLocation(location, "REG_EXPAND_SZ");
    await refused(NOT_READY);
    const redirect = join(dir, "redirect");
    symlinkSync(second, redirect, "junction");
    fixture.setLocation(location.slice(0, 65) + join(redirect, "GRSMD.html"));
    await refused(NOT_READY);
    fixture.setLocation(location);
    rmSync(page);
    await refused(`Grsmd: GRSMD.html not found: ${page}. Put it back, or run Register-Grsmd.ps1 again from its new folder.`);
  }, 2 * RUN_TIMEOUT);

  it("AT-LAUNCH-134 (5.3) should forward to the last registered folder and preserve literal file paths", async () => {
    const fixture = openWithRegistration(shell);
    const first = fixture.register();
    const folder = join(fixture.dir, "\u9053\u5177 & O'Brien (2) [b]");
    mkdirSync(folder);
    const second = fixture.register(folder, "\n");
    const longFolder = join(fixture.dir, "d".repeat(120), "e".repeat(120));
    mkdirSync(longFolder, { recursive: true });
    const target = join(longFolder, "\u8a08\u753b 100% & 'x' ^[1].json");
    const bytes = Buffer.from('{"n":1}');
    writeFileSync(target, bytes);
    const { text } = await fixture.takeCopy(target);
    const [name, content, path, pageUrl] = blockOf(text);
    // Why: Node and .NET write the brackets of one file URL in two ways.
    expect([name, content, path, fileURLToPath(pageUrl ?? "")]).toEqual([basename(target), bytes, target, second.page]);
    expect(existsSync(first.program)).toBe(false);
    expect(readFileSync(fixture.opener)).toEqual(readFileSync(second.program));

    // Why: Windows file names cannot contain quotes, so the child records the forwarded argument before validating it.
    const quotedTarget = `${target} \\"quoted"\\`;
    const log = join(fixture.dir, "arguments.txt");
    const forwarded = await runProgram(fixture.dir, [target], {
      program: fixture.opener, grsmdPath: null,
      env: { ...envOf(fixture.dir), GRSMD_TEST_ARGS_LOG: log, GRSMD_TEST_FORWARD_TARGET: quotedTarget },
    });
    expect([await forwarded.ended, forwarded.stderr]).toEqual([0, ""]);
    await expect.poll(() => existsSync(log) ? readFileSync(log, "utf8").split("\n") : []).toEqual([
      second.program, "-GrsmdPath", second.page, quotedTarget,
    ]);
  }, 2 * RUN_TIMEOUT);

  it("AT-LAUNCH-134a should keep the identical opener when registration moves only the page (FR-L84)", async () => {
    const fixture = openWithRegistration(shell);
    const first = fixture.register();
    const recordedTime = new Date("2020-01-01T00:00:00Z");
    utimesSync(fixture.opener, recordedTime, recordedTime);
    const folder = join(fixture.dir, "moved page");
    mkdirSync(folder);
    const second = fixture.register(folder);
    expect(second.program).toBe(first.program);
    expect(statSync(fixture.opener).mtimeMs).toBe(recordedTime.getTime());
    rmSync(first.page);
    const target = join(fixture.dir, "a.md");
    writeFileSync(target, "before");
    const { text, program } = await fixture.takeCopy(target);
    expect(program).toBe(first.program);
    expect(blockOf(text)[3]).toBe(pathToFileURL(second.page).href);
  }, 2 * RUN_TIMEOUT);

  it("AT-LAUNCH-135 (5.3) should use the named browser order for a GRSMD association and refuse elevated forwarding", async () => {
    const fixture = openWithRegistration(shell);
    const { dir, opener } = fixture;
    const { program, page } = fixture.register();
    const target = join(dir, "a.md");
    writeFileSync(target, "before");
    const names = ["msedge.exe", "chrome.exe", "firefox.exe"].map((name) => join(envOf(dir).TEMP, name));
    for (const name of names) writeFileSync(name, "");
    expect(basename((await fixture.takeCopy(target)).browser)).toMatch(COPY_NAME);
    const association = { GRSMD_TEST_HTML_APP: join(dir, "d".repeat(120), "e".repeat(120), basename(opener)) };
    for (const name of names) {
      expect((await fixture.takeCopy(target, association)).browser).toBe(name);
      rmSync(name);
    }

    const runElevated = { ...envOf(dir), GRSMD_TEST_ELEVATED: "1" };
    const refused = await runProgram(dir, [target], { program: opener, grsmdPath: null, env: runElevated });
    expect([await refused.ended, refused.stderr]).toEqual([1, NOT_READY]);

    const noBrowser = await runProgram(dir, [target], {
      program, grsmdPath: page, env: { ...envOf(dir), GRSMD_TEST_HTML_APP: program },
    });
    expect(await noBrowser.ended).toBe(1);
    expect(noBrowser.stderr).toBe("Grsmd: Could not start the browser: GRSMD is the default app for HTML and Edge, Chrome and Firefox were not found. Choose a default browser in the Windows Settings, then try again.");

    const prior = new Set(copies(dir));
    const direct = await runProgram(dir, [target, "-NoStart"], { program, grsmdPath: page, env: runElevated });
    expect(direct.stderr).toBe("");
    const [copy] = copies(dir).filter((name) => !prior.has(name));
    expect(linkOf(readFileSync(join(tempOf(dir), copy), "utf8"))).toBeNull();
  }, 2 * RUN_TIMEOUT);

  it("AT-LAUNCH-139 should use a named browser where the registered script opens HTML or the target is a temporary copy", async () => {
    const fixture = openWithRegistration(shell);
    const { dir } = fixture;
    fixture.register();
    const target = join(dir, "a.md");
    writeFileSync(target, "before");
    const edge = join(envOf(dir).TEMP, "msedge.exe");
    writeFileSync(edge, "");
    const host = join(process.env.SystemRoot ?? "", "System32", "conhost.exe");
    const commandOf = (script: string) => ({
      GRSMD_TEST_HTML_APP: host,
      GRSMD_TEST_HTML_COMMAND: `"${host}" --headless "powershell.exe" -NoProfile -File "${join(dir, "d".repeat(120), "e".repeat(120), script)}" "%1" -ErrorWindow`,
    });
    expect((await fixture.takeCopy(target, commandOf("Open-Grsmd.ps1"))).browser).toBe(edge);
    expect(basename((await fixture.takeCopy(target, commandOf("Other.ps1"))).browser)).toMatch(COPY_NAME);

    const copy = join(dir, copyName(new Date()));
    writeFileSync(copy, "before");
    const opened = await fixture.takeCopy(copy);
    expect([opened.browser, blockOf(opened.text)[2]]).toEqual([edge, copy]);
  }, 2 * RUN_TIMEOUT);
});

/** Summary: The function shall make a folder with GRSMD.html and one file. */
function folderWith(name: string, bytes: Buffer | string = "# A\n", build: string | null = LINKED_BUILD) {
  const dir = setUp(build);
  const path = join(dir, name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes);
  return { dir, path };
}

/** Summary: The function shall open the file with the program and return the copy, its text and its link. */
async function openFile(dir: string, args: string[], options: { cwd?: string; grsmdPath?: string; keepSeconds?: number } = {}) {
  const result = await runProgram(dir, [...args, "-NoStart", "-KeepSeconds", String(options.keepSeconds ?? 30)], options);
  expect(result.stderr).toBe("");
  const [name] = copies(dir);
  const copyPath = join(tempOf(dir), name);
  const text = readFileSync(copyPath).toString("latin1");
  return { ...result, name, copyPath, text, link: linkOf(text) };
}

/** Summary: The function shall return the lines that the program writes for a script that waits for them. */
async function reportOf(dir: string, args: string[], grsmdPath?: string) {
  const { stdout, stderr, ended } = await runProgram(dir, [...args, "-ReportId", RANDOM], { grsmdPath });
  return { stdout, stderr, status: await ended, report: readFileSync(join(dir, "tmp", `grsmd-report-${RANDOM}.txt`), "utf8") };
}

describe.skipIf(SHELLS.length === 0)("the program opens a file (FR-L66)", () => {
  it("AT-LAUNCH-94 should write the build with the block and one loopback address, and carry the name, the bytes, the path and the time of the file", async () => {
    const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("# A\r\n\r\n$x$ </script>\n"), Buffer.from([0, 255])]);
    const { dir, path } = folderWith("\u30e1\u30e2 1.md", bytes);
    const time = Date.UTC(2020, 0, 2, 3, 4, 5, 678);
    utimesSync(path, new Date(time), new Date(time));
    const before = Date.now();
    const { name, text, link, stdout, copyPath } = await openFile(dir, [path]);

    expect(name).toMatch(COPY_NAME);
    const [, day, clock] = /(\d{8})T(\d{6})Z/.exec(name) as RegExpExecArray;
    const deleteAt = Date.parse(`${day.replace(/(....)(..)(..)/, "$1-$2-$3")}T${clock.replace(/(..)(..)(..)/, "$1:$2:$3")}Z`);
    expect(deleteAt).toBeGreaterThan(before + 60_000); // Why: The wait of 30 s starts after the browser start, and another run must leave the copy alone until the wait has passed.
    expect(blockOf(text)).toEqual([basename(path), bytes, path, pathToFileURL(join(dir, "GRSMD.html")).href, time]);
    const { port } = link as NonNullable<typeof link>;
    expect(text).toContain(`${CSP_RULE} http://127.0.0.1:${port};`);
    const [head, tail] = LINKED_BUILD.split(LAUNCH_SLOT);
    expect(text.startsWith(head.replace(CSP_RULE, `${CSP_RULE} http://127.0.0.1:${port}`))).toBe(true);
    expect(text.endsWith(tail)).toBe(true);
    expect(stdout.split(/\r?\n/)).toEqual([`Temporary copy: ${copyPath}`, "The temporary copy is deleted in 30 s."]);
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-94a should close its output and leave the folder of the caller while it serves the page (FR-L60)", async () => {
    const { dir } = folderWith("caller/a.md");
    const cwd = join(dir, "caller");
    const { link } = await openFile(dir, ["..\\caller\\a.md"], { cwd }); // Why: The end of both streams has come by then.
    expect((await replyFrom(link as NonNullable<typeof link>, "/read")).body.toString()).toBe("# A\n");
    const empty = join(dir, "empty");
    mkdirSync(empty);
    writeFileSync(join(dir, "b.md"), "# B\n");
    const second = await runProgram(dir, ["..\\b.md", "-NoStart"], { cwd: empty });
    expect(second.stdout).toContain("Temporary copy: ");
    rmdirSync(empty);
    expect(existsSync(empty)).toBe(false);
  }, RUN_TIMEOUT);

  it.each([
    ["signs that a shell or a URL reads", "100%41 'x' #1 [1] & ^(a) ;!.md"],
    ["brackets", "a[1].md"],
    ["a name that starts with a hyphen", "-NoStart.md"],
  ])("AT-LAUNCH-94b should open and save a file whose name has %s, taken literally (FR-L02)", async (_name, name) => {
    const { dir, path } = folderWith(name, "before");
    writeFileSync(join(dir, "a1.md"), "wrong");
    const { text, link } = await openFile(dir, [path]);
    expect(blockOf(text).slice(0, 3)).toEqual([name, Buffer.from("before"), path]);
    expect((await writeThrough(link as NonNullable<typeof link>, Buffer.from("before"), Buffer.from("after"))).status).toBe(200);
    expect(readFileSync(path, "utf8")).toBe("after");
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-94c should open, read and save a file, and take the build, at paths over 260 characters (FR-L67)", async () => {
    const dir = setUp(null);
    const folder = join(dir, "d".repeat(120), "e".repeat(120));
    mkdirSync(folder, { recursive: true });
    const [path, grsmdPath] = [join(folder, "long name.md"), join(folder, "GRSMD.html")];
    writeFileSync(path, "before");
    writeFileSync(grsmdPath, LINKED_BUILD);
    expect(path.length).toBeGreaterThan(260);
    const { text, link } = await openFile(dir, [path], { grsmdPath });
    expect(blockOf(text).slice(0, 4)).toEqual(["long name.md", Buffer.from("before"), path, pathToFileURL(grsmdPath).href]);
    const save = link as NonNullable<typeof link>;
    expect((await replyFrom(save, "/read")).body.toString()).toBe("before");
    expect((await writeThrough(save, Buffer.from("before"), Buffer.from("after"))).status).toBe(200);
    expect(readFileSync(path, "utf8")).toBe("after");
    expect(readdirSync(folder).sort()).toEqual(["GRSMD.html", "long name.md"]);
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-94d should escape the URL of the build, and leave it out for a path that has none (FR-L33, FR-L34)", async () => {
    const { dir, path } = folderWith("a.md");
    const folder = join(dir, "\u30e1 #1 100%25");
    mkdirSync(folder);
    const grsmdPath = join(folder, "GRSMD.html");
    writeFileSync(grsmdPath, LINKED_BUILD);
    const { text, copyPath } = await openFile(dir, [path], { grsmdPath });
    expect(blockOf(text)[3]).toBe(pathToFileURL(grsmdPath).href);
    const other = folderWith("a.md");
    const plain = await openFile(other.dir, [other.path], { grsmdPath: `\\\\?\\${join(other.dir, "GRSMD.html")}` });
    expect(blockOf(plain.text)[3]).toBeNull();
    expect(copyPath).not.toBe(plain.copyPath);
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-94g should take the GRSMD.html of its own folder when the caller names none (FR-L05)", async () => {
    const { dir, path } = folderWith("a.md");
    installHelper(dir);
    const program = programPathOf(dir);
    const args = [path, "-NoStart", "-KeepSeconds", "0"];
    const own = join(dirname(program), "GRSMD.html");
    expect((await runProgram(dir, args, { grsmdPath: null, program })).stderr).toBe(`Grsmd: GRSMD.html not found: ${own}. Put it back, or run Register-Grsmd.ps1 again from its new folder.`);
    writeFileSync(own, LINKED_BUILD);
    expect((await runProgram(dir, args, { grsmdPath: null, program })).stdout).toContain("Temporary copy: ");
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-94e should open an empty file, a file of the largest size, a hidden file and a system file (FR-L17)", async () => {
    for (const [name, size, attributes] of [["empty.md", 0, []], ["max.md", MAX_BYTES, []], ["hidden.md", 4, ["+h"]], ["system.md", 4, ["+h", "+s"]]] as const) {
      const { dir, path } = folderWith(name, Buffer.alloc(size, 0x41));
      if (attributes.length > 0) spawnSync("attrib.exe", [...attributes, path]);
      expect(blockOf((await openFile(dir, [path])).text)[1], name).toHaveLength(size);
    }
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-94f should delete the copy and end when no page has linked in the time (FR-L15)", async () => {
    const { dir, path } = folderWith("a.md");
    const { ended } = await openFile(dir, [path], { keepSeconds: 1 });
    expect(await ended).toBe(0);
    expect(copies(dir)).toEqual([]);
  }, RUN_TIMEOUT);
});

describe.skipIf(SHELLS.length === 0)("the checks of the program (FR-L66, SC-L05)", () => {
  it.each([
    ["the file is missing", (dir: string) => [["nope.md", "-NoStart"], `File not found: ${join(dir, "nope.md")}. Check the name and the folder.`]],
    ["the path is a folder", (dir: string) => (mkdirSync(join(dir, "sub")), [["sub", "-NoStart"], `This is a folder: ${join(dir, "sub")}. Open a file in it.`])],
    ["the file is 1 byte over the limit", (dir: string) => (writeFileSync(join(dir, "big.md"), Buffer.alloc(MAX_BYTES + 1)), [["big.md", "-NoStart"], `The file is too large: ${join(dir, "big.md")}. GRSMD opens files up to 5 MB.`])],
    ["GRSMD.html has no slot", (dir: string) => (writeFileSync(join(dir, "GRSMD.html"), GRSMD.replace(LAUNCH_SLOT, "")), [["a.md", "-NoStart"], `This GRSMD.html is too old: ${join(dir, "GRSMD.html")}. Download the newest one.`])],
    ["the slot is after </head>", (dir: string) => (writeFileSync(join(dir, "GRSMD.html"), GRSMD.replace(LAUNCH_SLOT, "").replace("<body>", `<body>${LAUNCH_SLOT}`)), [["a.md", "-NoStart"], `This GRSMD.html is too old: ${join(dir, "GRSMD.html")}. Download the newest one.`])],
    ["the wait is over the limit", () => [["a.md", "-NoStart", "-KeepSeconds", "3601"], "Could not understand the command: -KeepSeconds 3601. Check the command, then try again."]],
    ["the browser is unknown", () => [["a.md", "-NoStart", "-Browser", "Opera"], "Could not understand the command: -Browser Opera. Check the command, then try again."]],
    ["a switch is unknown", () => [["a.md", "-NoStart", "-Other"], "Could not understand the command: -Other. Check the command, then try again."]],
    ["two files are named", () => [["a.md", "b.md", "-NoStart"], "Could not understand the command: b.md. Check the command, then try again."]],
    ["no file is named", () => [["-NoStart"], "Could not understand the command: -Path is missing. Check the command, then try again."]],
  ] as [string, (dir: string) => [string[], string]][])("AT-LAUNCH-95 should end with one error line and write nothing when %s", async (_name, arrange) => {
    const { dir } = folderWith("a.md");
    const [args, message] = arrange(dir);
    const { stdout, stderr, ended } = await runProgram(dir, args);
    expect({ stdout, stderr, status: await ended }).toEqual({ stdout: "", stderr: `Grsmd: ${message}`, status: 1 });
    expect(readdirSync(join(dir, "tmp"))).toEqual([]);
    expect(existsSync(helpOf(dir))).toBe(false);
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-95a should end with the error when GRSMD.html is missing, a file is held without sharing, or the copy cannot be written (FR-L13, FR-L19, FR-L35)", async () => {
    const { dir, path } = folderWith("a.md");
    const missing = join(dir, "none.html");
    expect((await runProgram(dir, [path, "-NoStart"], { grsmdPath: missing })).stderr).toBe(`Grsmd: GRSMD.html not found: ${missing}. Put it back, or run Register-Grsmd.ps1 again from its new folder.`);
    for (const held of [path, join(dir, "GRSMD.html")]) {
      await whileFileHeld(SHELLS[0], dir, held, async () => {
        const { stderr, ended } = await runProgram(dir, [path, "-NoStart"]);
        expect(stderr.startsWith(`Grsmd: Could not read ${held}: `), stderr).toBe(true);
        expect(stderr).toMatch(/[^.\u3002]\. Close other programs that use the file, then try again\.$/);
        expect(stderr).not.toContain("\\\\?\\");
        expect(await ended).toBe(1);
      });
    }
    expect(readdirSync(join(dir, "tmp"))).toEqual([]);
    writeFileSync(tempOf(dir), "a file where the temp folder should be");
    const { stderr, ended } = await runProgram(dir, [path, "-NoStart"]);
    expect(stderr.startsWith(`Grsmd: Could not write the temporary copy in ${tempOf(dir)}: `), stderr).toBe(true);
    expect(stderr).toMatch(/[^.\u3002]\. Check the folder and the free space, then try again\.$/);
    expect(await ended).toBe(1); // Why: A server that nobody can reach must not keep the program.
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-95e should refuse a path that Windows leads to another file, because a name in it ends with a dot or a space", async () => {
    const { dir } = folderWith("note.md");
    mkdirSync(join(dir, "sub"));
    writeFileSync(join(dir, "sub", "a.md"), "other");
    for (const wrong of [join(dir, "note.md."), "note.md ", ".\\note.md..", "sub./a.md"]) {
      const { stdout, stderr, ended } = await runProgram(dir, [wrong, "-NoStart", "-KeepSeconds", "0"]);
      expect({ stdout, stderr, status: await ended }).toEqual({
        stdout: "", stderr: `Grsmd: Could not read ${wrong}: a name in it ends with a dot or a space. Rename it, then try again.`, status: 1,
      });
    }
    expect((await runProgram(dir, [".\\sub\\..\\note.md", "-NoStart", "-KeepSeconds", "0"])).stdout).toContain("Temporary copy: ");
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-95b should give a script that waits one whole report, and nothing on its streams (FR-L69)", async () => {
    const { dir, path } = folderWith("a.md");
    // Why: The check refuses the browser start before anything opens, and a report takes the place of the window.
    expect(await reportOf(dir, [path, "-KeepSeconds", "4"])).toEqual({
      stdout: "", stderr: "", status: 1, report: "error -KeepSeconds is too small. Give 5 or more, or add -NoStart.\r\n",
    });
    const opened = folderWith("a.md");
    const { report, status } = await reportOf(opened.dir, [opened.path, "-NoStart", "-KeepSeconds", "1"]);
    expect(status).toBe(0);
    expect(report).toMatch(/^output Temporary copy: .*\.html\r\noutput The temporary copy is deleted in 1 s\.\r\n$/);
    expect(readdirSync(join(opened.dir, "tmp")).sort()).toEqual(["grsmd-launcher", `grsmd-report-${RANDOM}.txt`]);
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-95f should leave no unfinished report when the report cannot get its name", async () => {
    const { dir } = folderWith("a.md");
    mkdirSync(join(dir, "tmp", `grsmd-report-${RANDOM}.txt`));
    const { stderr, ended } = await runProgram(dir, [join(dir, "missing.md"), "-ReportId", RANDOM]);
    expect([stderr, await ended]).toEqual(["", 1]);
    expect(readdirSync(join(dir, "tmp"))).toEqual([`grsmd-report-${RANDOM}.txt`]);
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-95c should write no report to a place that the caller names by a path", async () => {
    const { dir, path } = folderWith("a.md");
    const { stdout } = await runProgram(dir, [path, "-NoStart", "-KeepSeconds", "0", "-ReportId", "..\\..\\x"]);
    expect(stdout).toContain("Temporary copy: ");
    expect(readdirSync(dir).sort()).toEqual(["GRSMD.html", "Open-Grsmd.ps1", "a.md", "grsmd-launcher-personal-help.md", "local", "tmp"]);
    expect(readdirSync(join(dir, "tmp"))).toEqual(["grsmd-launcher"]);
  }, RUN_TIMEOUT);

  // Why: A program that finds the browser would open it on the screen of the person at the PC.
  const hasFirefox = ["HKCU", "HKLM"].some((root) => spawnSync("reg.exe", ["query", `${root}\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\firefox.exe`], { stdio: "ignore" }).status === 0);
  it.skipIf(hasFirefox)("AT-LAUNCH-95d should end with the error when the chosen browser is not installed, and not look for it with -NoStart (FR-L16, SC-L06)", async () => {
    const { dir, path } = folderWith("a.md");
    expect(await reportOf(dir, [path, "-Browser", "firefox", "-KeepSeconds", "5"])).toMatchObject({ status: 1, report: "error Firefox was not found. Install it, or choose another browser with -Browser.\r\n" });
    expect(copies(dir)).toEqual([]);
    expect((await runProgram(dir, [path, "-Browser", "Firefox", "-NoStart", "-KeepSeconds", "0"])).stdout).toContain("Temporary copy: ");
  }, RUN_TIMEOUT);
});

describe.skipIf(SHELLS.length === 0)("the files that the program leaves and sweeps (FR-L08, FR-L27, FR-L57)", () => {
  it("AT-LAUNCH-96 should delete only the copies whose time has passed, and warn about one that is held", async () => {
    const { dir, path } = folderWith("a.md");
    mkdirSync(tempOf(dir));
    const [past, held, future] = [120_000, 180_000, -600_000].map((ageMs) => copyName(new Date(Date.now() - ageMs)));
    const others = ["notes.html", `grsmd-launch-${RANDOM}.html`, `grsmd-launch-20201301T000000Z-${RANDOM}.html`];
    for (const name of [past, held, future, ...others]) writeFileSync(join(tempOf(dir), name), "x");
    await whileFileHeld(SHELLS[0], dir, join(tempOf(dir), held), async () => {
      const { stdout, stderr, ended } = await runProgram(dir, [path, "-NoStart", "-KeepSeconds", "0"]);
      expect(stdout.split(/\r?\n/)[0]).toBe(`Deleted an old temporary copy: ${join(tempOf(dir), past)}`);
      expect(stderr).toBe(`warning Could not delete an old temporary copy: ${join(tempOf(dir), held)}. GRSMD tries again the next time you open a file.`);
      expect(await ended).toBe(0);
    });
    expect(copies(dir).sort()).toEqual([held, future, ...others].sort());
  }, RUN_TIMEOUT);

  // Spec: AT-LAUNCH-111.
  it("should preserve a later owner's file when the last link closes", async () => {
    const { dir, path } = folderWith("a.md");
    const { copyPath, link, ended } = await openFile(dir, [path], { keepSeconds: 3 });
    if (link === null) throw new Error("No save link");
    const page = await holdLink(link);
    try {
      await expect.poll(() => existsSync(copyPath), { timeout: 8000 }).toBe(false);
      writeFileSync(copyPath, "another file", { flag: "wx" });
    } finally {
      page.destroy();
    }
    expect(await ended).toBe(0);
    expect(readFileSync(copyPath, "utf8")).toBe("another file");
  }, RUN_TIMEOUT);

  // Spec: AT-LAUNCH-112.
  it("should sweep other expired save files when one candidate is held", async () => {
    const { dir, path } = folderWith("a.md");
    const past = new Date(Date.now() - 2 * DAY_MS);
    const candidates = ["1", "2", "3"].map((digit) => join(dir, `.grsmd-${digit.repeat(32)}.tmp`));
    for (const held of candidates) {
      for (const temp of candidates) {
        writeFileSync(temp, "expired");
        utimesSync(temp, past, past);
      }
      await whileFileHeld(SHELLS[0], dir, held, async () => {
        const result = await runProgram(dir, [path, "-NoStart", "-KeepSeconds", "0"]);
        expect(await result.ended).toBe(0);
        expect(candidates.filter((file) => existsSync(file))).toEqual([held]);
      }, "Read", "Read");
    }
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-96a should write the personal help only in the folder of the launcher, and leave the same text as it is", async () => {
    const { dir, path } = folderWith("a.md");
    const args = [path, "-NoStart", "-KeepSeconds", "0"];
    await runProgram(dir, args);
    expect(readFileSync(helpOf(dir), "utf8")).toBe(helpText(tempOf(dir)));
    const old = new Date(Date.now() - DAY_MS);
    utimesSync(helpOf(dir), old, old);
    await runProgram(dir, args);
    expect(Math.abs(old.getTime() - statSync(helpOf(dir)).mtimeMs)).toBeLessThan(2000);
    const elsewhere = join(dir, "build");
    mkdirSync(elsewhere);
    writeFileSync(join(elsewhere, "GRSMD.html"), LINKED_BUILD);
    await runProgram(dir, args, { grsmdPath: join(elsewhere, "GRSMD.html") });
    expect(readdirSync(elsewhere)).toEqual(["GRSMD.html"]);
  }, RUN_TIMEOUT);
});

describe.skipIf(SHELLS.length === 0)("a file of the user with the name of the personal help (FR-L28)", () => {
  // Spec: AT-LAUNCH-107.
  it("should preserve notes and update an absolute former temporary folder", async () => {
    const { dir, path } = folderWith("a.md");
    const args = [path, "-NoStart", "-KeepSeconds", "0"];
    for (const note of ["remember this", "", "old\\grsmd-launcher", "C:old\\grsmd-launcher", "C:\\old\\notes", "C:\\a*\\grsmd-launcher", "\\\\server\\grsmd-launcher", ...INVALID_HELP_PATHS]) {
      const own = helpText(note);
      writeFileSync(helpOf(dir), own);
      expect((await runProgram(dir, args)).stderr).toBe("");
      expect(readFileSync(helpOf(dir), "utf8"), note).toBe(own);
    }
    for (const folder of ["C:\\old\\grsmd-launcher", "\\\\server\\share\\old\\grsmd-launcher"]) {
      writeFileSync(helpOf(dir), helpText(folder));
      expect((await runProgram(dir, args)).stderr).toBe("");
      expect(readFileSync(helpOf(dir), "utf8")).toBe(helpText(tempOf(dir)));
    }
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-96b should stay as it is, also when it is the opened document", async () => {
    const { dir } = folderWith("a.md");
    const generated = helpText("C:\\old\\grsmd-launcher");
    const args = [helpOf(dir), "-NoStart", "-KeepSeconds", "0"];
    for (const own of ["# My notes\n", `${generated}My line\n`, `My line\n${generated}`, generated.replace("\n\n", "\nMy line\n\n")]) {
      writeFileSync(helpOf(dir), own);
      expect((await runProgram(dir, args)).stderr).toBe("");
      expect(readFileSync(helpOf(dir), "utf8")).toBe(own);
    }
    writeFileSync(helpOf(dir), generated);
    await runProgram(dir, args);
    expect(readFileSync(helpOf(dir), "utf8")).toBe(helpText(tempOf(dir)));
  }, RUN_TIMEOUT);
});

describe.skipIf(SHELLS.length === 0)("a launch without direct saving (FR-L56, FR-L68)", () => {
  let checks: string;
  beforeAll(() => {
    checks = compileHelperChecks();
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-97 should open the file without a link, and still delete the copy, when the program runs as an administrator", () => {
    const { dir, path } = folderWith("a.md");
    const output = runHelperCheck(checks, dir, ["elevated", path, join(dir, "GRSMD.html")]);
    expect(blockOf(output)[2]).toBe(path);
    expect(linkOf(output)).toBeNull();
    expect(output).not.toContain("127.0.0.1");
    expect(output.split(/\r?\n/).at(-1)).toBe("left 0");
  }, RUN_TIMEOUT);

  it.each(SHELLS)("AT-LAUNCH-97a should open the file by the script, and leave the program alone, when %s runs as an administrator", (shell) => {
    const { dir } = folderWith("a.md");
    installHelper(dir);
    const script = join(dir, "Open-Grsmd.ps1");
    const source = readFileSync(script, "utf8");
    const changed = source.replace(/^function Test-Elevated\b[\s\S]*?^}/m, "function Test-Elevated { return $true }");
    expect(changed).not.toBe(source);
    writeFileSync(script, changed);
    const { status, stdout, stderr } = run(shell, dir, ["a.md", "-NoStart", "-KeepSeconds", "0"]);
    expect({ status, stderr }).toEqual({ status: 0, stderr: "" });
    expect(stdout).toContain("The temporary copy is deleted in 0 s (Ctrl+C deletes it now).");
  }, RUN_TIMEOUT);

  // Spec: AT-LAUNCH-116.
  it("should protect the file actually read when a symbolic link target changes", ({ skip }) => {
    const { dir, path } = folderWith(`.grsmd-${"b".repeat(32)}.tmp`, "before");
    const alias = join(dir, "notes.md");
    try {
      symlinkSync(path, alias, "file");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EPERM") throw error;
      skip("this account may not make a symbolic link");
    }
    expect(runHelperCheck(checks, dir, ["changedBeforeRead", alias, path, join(dir, "GRSMD.html")])).toBe("only copy");
    expect(readFileSync(alias, "utf8")).toBe("only copy");
  }, RUN_TIMEOUT);

  // Spec: AT-LAUNCH-118.
  it("should preserve a later owner's file after the first copy deletion fails", () => {
    const { dir, path } = folderWith("a.md");
    const copy = `${path}.html`;
    expect(runHelperCheck(checks, dir, ["copyRetry", copy])).toBe("False True True");
    expect(readFileSync(copy, "utf8")).toBe("another file");
  }, RUN_TIMEOUT);

  // Spec: AT-LAUNCH-106.
  it("should preserve an expired recovery file opened through a symbolic link", async ({ skip }) => {
    const { dir, path } = folderWith(`.grsmd-${"a".repeat(32)}.tmp`, "only copy");
    const past = new Date(Date.now() - 2 * DAY_MS);
    utimesSync(path, past, past);
    const alias = join(dir, "notes.md");
    try {
      symlinkSync(path, alias, "file");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EPERM") throw error;
      skip("this account may not make a symbolic link");
    }
    const opened = await openFile(dir, [alias], { keepSeconds: 3 });
    expect(opened.link).toBeNull();
    expect(readFileSync(path, "utf8")).toBe("only copy");
    expect(readFileSync(alias, "utf8")).toBe("only copy");
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-97b should open a symbolic link without a link to the save helper", async ({ skip }) => {
    const { dir, path } = folderWith("a.md");
    const alias = join(dir, "alias.md");
    try {
      symlinkSync(path, alias, "file");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EPERM") throw error;
      skip("this account may not make a symbolic link");
    }
    expect((await openFile(dir, [alias])).link).toBeNull();
  }, RUN_TIMEOUT);
});

describe.skipIf(SHELLS.length === 0).each(SHELLS)("the script hands the file over to the program under %s (FR-L69)", (shell) => {
  it("AT-LAUNCH-98 should pass each parameter on and give the lines and the errors of the program as its own", () => {
    const { dir } = folderWith("a[1] 'x' &.md");
    installHelper(dir);
    const { status, stdout, stderr } = run(shell, dir, ["a[1] 'x' &.md", "-NoStart", "-KeepSeconds", "17"]);
    expect({ status, stderr }).toEqual({ status: 0, stderr: "" });
    const text = readFileSync(join(tempOf(dir), copies(dir)[0]), "utf8");
    expect(blockOf(text)[0]).toBe("a[1] 'x' &.md");
    expect(linkOf(text)).not.toBeNull();
    expect(stdout.split(/\r?\n/)).toEqual([`Temporary copy: ${join(tempOf(dir), copies(dir)[0])}`, "The temporary copy is deleted in 17 s."]);
    expect(readFileSync(helpOf(dir), "utf8")).toBe(helpText(tempOf(dir)));
    expect(readdirSync(join(dir, "tmp")).filter((name) => name.startsWith("grsmd-report-"))).toEqual([]);

    expect(run(shell, dir, ["nope.md", "-NoStart"])).toEqual({ status: 1, stdout: "", stderr: `Open-Grsmd: File not found: ${join(dir, "nope.md")}. Check the name and the folder.` });
    expect(run(shell, dir, ["sub\\", "-NoStart"]).stderr).toMatch(/^Open-Grsmd: File not found: .*sub\\?\. Check the name/); // Why: A backslash at the end must not swallow the next argument.
    expect(run(shell, dir, ["a[1] 'x' &.md", "-KeepSeconds", "4"]).stderr).toBe("Open-Grsmd: -KeepSeconds is too small. Give 5 or more, or add -NoStart.");
  }, RUN_TIMEOUT);
});

/** Summary: The function shall return a program that writes its arguments into the report, and holds the report for a time. */
const recorder = (holdMs: number) => [
  "using System; using System.IO; using System.Threading;",
  "static class StandIn { static void Main(string[] args) {",
  "  string path = Path.Combine(Path.GetTempPath(), \"grsmd-report-\" + args[Array.IndexOf(args, \"-ReportId\") + 1] + \".txt\");",
  "  var report = new FileStream(path + \".part\", FileMode.CreateNew, FileAccess.Write, FileShare.Read | FileShare.Delete);",
  "  using (var writer = new StreamWriter(report)) { foreach (string arg in args) writer.WriteLine(\"output \" + arg); }",
  "  using (File.Open(path + \".part\", FileMode.Open, FileAccess.Read, FileShare.Delete)) { File.Move(path + \".part\", path); Thread.Sleep(" + holdMs + "); }",
  "  Thread.Sleep(60000);",
  "} }",
];

describe.skipIf(SHELLS.length === 0).each(SHELLS)("the script and a program that takes the report over late under %s (FR-L70)", (shell) => {
  it("AT-LAUNCH-98c should pass the value of each parameter that the caller gave", () => {
    const { dir } = folderWith("a.md");
    installStandIn(dir, recorder(0));
    const build = join(dir, "other build", "G.html");
    const { status, stdout, stderr } = run(shell, dir, ["a.md", "-GrsmdPath", build, "-Browser", "Firefox", "-KeepSeconds", "77", "-NoStart"]);
    expect({ status, stderr }).toEqual({ status: 0, stderr: "" });
    expect(stdout.split(/\r?\n/)).toEqual([
      "-Path", join(dir, "a.md"), "-GrsmdPath", build, "-Browser", "Firefox", "-KeepSeconds", "77", "-ReportId", expect.stringMatching(/^[0-9a-f]{32}$/), "-NoStart",
    ]);
    expect(readdirSync(join(dir, "tmp"))).toEqual([]);
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-98d should wait for a report that another program holds, and open the file once", () => {
    const { dir } = folderWith("a.md");
    installStandIn(dir, recorder(2500));
    const { status, stdout } = run(shell, dir, ["a.md", "-NoStart", "-KeepSeconds", "1"]);
    expect(status).toBe(0);
    expect(stdout).toContain(join(dir, "a.md"));
    expect(stdout).not.toContain("Temporary copy: ");
    expect(stdout).not.toContain("Could not connect Save");
    expect(helperProcesses(shell, dir)).toHaveLength(1);
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-98e should end the program before the script opens the file when the report stays closed", () => {
    const { dir } = folderWith("a.md");
    installStandIn(dir, recorder(50_000));
    const script = join(dir, "Open-Grsmd.ps1");
    writeFileSync(script, readFileSync(script, "utf8").replace("$ReportTimeoutMs = 30000", "$ReportTimeoutMs = 3000"));
    const { status, stdout } = run(shell, dir, ["a.md", "-NoStart", "-KeepSeconds", "1"]);
    expect(status).toBe(0);
    expect(stdout).toContain("(Ctrl+C deletes it now)");
    expect(helperProcesses(shell, dir)).toEqual([]);
    expect(readdirSync(join(dir, "tmp")).filter((name) => name.startsWith("grsmd-report-"))).toEqual([]);
  }, RUN_TIMEOUT);
});

describe.skipIf(SHELLS.length === 0)("the script finds the program (5.3)", () => {
  // Why: A program of PowerShell 7 hands its module path to Windows PowerShell, which then lacks the commands that are scripts, such as Get-FileHash.
  it.skipIf(SHELLS.length < 2)("AT-LAUNCH-98a should use the program in Windows PowerShell with the module path of PowerShell 7", () => {
    const modulePath = join(spawnSync(SHELLS[1], ["-NoProfile", "-Command", "$PSHOME"], { encoding: "utf8" }).stdout.trim(), "Modules");
    expect(existsSync(modulePath)).toBe(true);
    const { dir } = folderWith("a.md");
    installHelper(dir);
    const { status, stdout, stderr } = spawnSync(WINDOWS_POWERSHELL, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(dir, "Open-Grsmd.ps1"), "a.md", "-NoStart"], {
      cwd: dir, env: { ...Object.fromEntries(Object.entries(envOf(dir)).filter(([name]) => !/^PSModulePath$/i.test(name))), PSModulePath: modulePath }, encoding: "utf8", timeout: RUN_TIMEOUT,
    });
    expect({ status, stderr }).toEqual({ status: 0, stderr: "" });
    expect(stdout).not.toContain("Could not connect Save");
    expect(linkOf(readFileSync(join(tempOf(dir), copies(dir)[0]), "utf8"))).not.toBeNull();
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-98b should open the file by the script when a source of the program has changed", () => {
    for (const source of ["Grsmd.cs", "grsmd.ico"]) {
      const { dir } = folderWith("a.md");
      installHelper(dir);
      writeFileSync(join(dir, source), "another version");
      const { status, stdout } = run(SHELLS[0], dir, ["a.md", "-NoStart", "-KeepSeconds", "0"]);
      expect(status, source).toBe(0);
      expect(stdout, source).toContain("(Ctrl+C deletes it now)");
    }
  }, RUN_TIMEOUT);
});
