// @vitest-environment node
import { describe, it, expect } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { LAUNCH_SLOT } from "../../vite.config.js";
import { CONFIG } from "../js/config.ts";
import { LAUNCH_BLOCK_ID } from "../js/earlyInput.ts";
import { useLauncherFolder, SCRIPT, MAX_BYTES, RUN_TIMEOUT, COPY_NAME, RANDOM, SHELLS, GRSMD, INVALID_HELP_PATHS, LINKED_BUILD, setUp, envOf, tempOf, run, copies, helpOf, helpText, copyName, runAndTakeCopy, blockOf, linkOf, PROGRAM_SOURCE, PROGRAM_ICON, programPathOf, useOpenWithRegistration } from "./helpers/launcherRuns.ts";

// Spec: SC-L03 to SC-L06.
// Why: Each test copies the script (launcher/Open-Grsmd.ps1, spec grsmd_launcher_spec_en.md chapter 3) into its own temporary folder with a small GRSMD.html and runs it with -NoStart (no browser, no clipboard) under Windows PowerShell 5.1 and, when installed, PowerShell 7.
// Why: The execution policy is bypassed for that one process only (no setting changes), and the only runs without -NoStart are refused in the checks, before a browser could start.
// Why: The launcher writes its copy under the user's temporary folder (PL-14), so each run gets TEMP and TMP of its own test folder and the real one is never touched.

useLauncherFolder();

const openWithRegistration = useOpenWithRegistration();

it.skipIf(SHELLS.length === 0).each(SHELLS)("AT-LAUNCH-136 (5.3) should keep the copied script's own page under %s", { timeout: RUN_TIMEOUT }, async (shell) => {
  const fixture = openWithRegistration(shell);
  const registered = fixture.register();
  const copy = setUp(LINKED_BUILD);
  for (const path of [PROGRAM_SOURCE, PROGRAM_ICON]) copyFileSync(path, join(copy, basename(path)));
  const ownProgram = join(dirname(registered.program), basename(programPathOf(copy)));
  expect(ownProgram).not.toBe(registered.program);
  copyFileSync(registered.program, ownProgram);
  writeFileSync(join(copy, "a.md"), "before");
  const log = join(copy, "arguments.txt");
  const env = { ...envOf(copy), LOCALAPPDATA: envOf(fixture.dir).LOCALAPPDATA, GRSMD_TEST_ARGS_LOG: log };
  const result = run(shell, copy, ["a.md", "-NoStart", "-KeepSeconds", "5"], copy, RUN_TIMEOUT, env);
  expect([result.status, result.stderr]).toEqual([0, ""]);
  expect(readFileSync(log, "utf8").split("\n")[0]).toBe(ownProgram);
  const text = readFileSync(join(tempOf(copy), copies(copy)[0]), "utf8");
  expect(linkOf(text)).not.toBeNull();
  expect(blockOf(text)[3]).toBe(pathToFileURL(join(copy, "GRSMD.html")).href);
  await expect.poll(() => copies(copy), { timeout: 10_000 }).toEqual([]);
});

describe("the launcher file (NFR-L02, NFR-L05, FR-L14, FR-L37, spec 4.4)", () => {
  const text = readFileSync(SCRIPT);

  it("AT-LAUNCH-01 should be ASCII only", () => {
    const outside = [...text].filter((b) => b > 0x7e || (b < 0x20 && b !== 0x0a && b !== 0x0d && b !== 0x09));
    expect(outside).toEqual([]);
  });

  it("AT-LAUNCH-02 should use no network command or class (CON-L1)", () => {
    const source = text.toString("ascii");
    for (const name of ["Invoke-WebRequest", "Invoke-RestMethod", "Start-BitsTransfer", "WebClient", "HttpClient", "curl", "wget", "iwr", "irm"]) {
      expect(new RegExp(`\\b${name}\\b`, "i").test(source), name).toBe(false);
    }
  });

  it("AT-LAUNCH-43 should leave the clipboard alone and point to [Save] (PL-22, FR-L10)", () => {
    const source = text.toString("ascii");
    for (const name of ["Set-Clipboard", "Clipboard]::", "clip.exe", "System.Windows.Forms"]) {
      expect(source.toLowerCase().includes(name.toLowerCase()), name).toBe(false);
    }
    expect(source).toContain("Write-Output 'To save over the file, press [Save] in GRSMD and paste the path with Ctrl+V as the file name.'");
  });

  it("AT-LAUNCH-03 should have the help of FR-L14", () => {
    const source = text.toString("ascii");
    for (const part of [".SYNOPSIS", ".DESCRIPTION", ".PARAMETER Path", ".PARAMETER GrsmdPath", ".PARAMETER Browser", ".PARAMETER KeepSeconds", ".PARAMETER NoStart", ".PARAMETER ErrorWindow", ".EXAMPLE", ".NOTES", "[Save]", "Ctrl+V", "Unblock-File", "ExecutionPolicy Bypass", "shortcut"]) {
      expect(source.includes(part), part).toBe(true);
    }
  });

  it("AT-LAUNCH-04 should name the same slot, block id and size limit as the build, the receiver and CONFIG", () => {
    const source = text.toString("ascii");
    expect(source).toContain(`$LaunchSlot = '${LAUNCH_SLOT}'`);
    expect(source).toContain(`$LaunchBlockId = '${LAUNCH_BLOCK_ID}'`);
    expect(source).toContain(`$MaxBytes = ${CONFIG.fileDrop.maxBytes}`);
  });

  // Why: Other tools start the launcher with these parameters, so a new version keeps each of them (a further form may stand beside them).
  it("AT-LAUNCH-59 should keep the name, the type, the range and the default of each parameter that other tools use (FR-L37)", () => {
    const params = (/^param\(\r?\n([\s\S]*?)\r?\n\)/m.exec(text.toString("ascii"))?.[1] ?? "").trim().replace(/\s+/g, " ").split(/, (?=\[)/);
    const declared = [
      "[Parameter(Mandatory = $true, Position = 0)] [string]$Path",
      "[string]$GrsmdPath",
      "[ValidateSet('Default', 'Edge', 'Chrome', 'Firefox')] [string]$Browser = 'Default'",
      "[ValidateRange(0, 3600)] [int]$KeepSeconds = 30",
      "[switch]$NoStart",
    ];
    expect(declared.filter((one) => !params.includes(one))).toEqual([]);
  });

  it("AT-LAUNCH-35 should write the copy prefix once, with the name pattern of the sweep made from it (R2 DRY, review 2 N5)", () => {
    const source = text.toString("ascii");
    expect(source.split("'grsmd-launch-'").length - 1).toBe(1);
    expect(source).toContain("$CopyNamePattern = '^' + [regex]::Escape($CopyPrefix) + ");
  });

  // Why: The personal help holds the user's temp path (with the user's name), and GRSMD.html is the user's own copy, so git never shows them (spec L-7).
  it.each(["launcher/grsmd-launcher-personal-help.md", "launcher/GRSMD.html"])("AT-LAUNCH-34 should have git ignore %s", (path) => {
    expect(spawnSync("git", ["check-ignore", "-q", path], { cwd: process.cwd() }).status).toBe(0);
  });
});

describe.skipIf(SHELLS.length === 0).each(SHELLS)("the launcher under %s", (shell) => {
  it("AT-LAUNCH-05 should write the build with the slot replaced by the block (FR-L07)", async () => {
    const dir = setUp();
    const name = `${String.fromCharCode(0x30e1, 0x30e2)} 1.md`; // Why: The name holds non-ASCII characters and a space.
    const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("# A\r\n\r\n$x$ </script>\n"), Buffer.from([0, 255])]);
    writeFileSync(join(dir, name), bytes);
    const before = Date.now();
    const taken = await runAndTakeCopy(shell, dir, [join(dir, name)]);
    expect(taken.name).toMatch(COPY_NAME);
    // Why: The name's delete time is about now + KeepSeconds (30).
    const stamp = /grsmd-launch-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z/.exec(taken.name) as RegExpExecArray;
    const deleteAt = Date.UTC(+stamp[1], +stamp[2] - 1, +stamp[3], +stamp[4], +stamp[5], +stamp[6]);
    expect(deleteAt).toBeGreaterThanOrEqual(Math.floor(before / 1000) * 1000 + 29_000);
    expect(deleteAt).toBeLessThanOrEqual(Date.now() + 31_000);
    const text = taken.copy.toString("latin1");
    const [head, tail] = GRSMD.split(LAUNCH_SLOT);
    expect(text.startsWith(head)).toBe(true);
    expect(text.endsWith(tail)).toBe(true);
    const [decodedName, decodedBytes, decodedPath] = blockOf(text);
    expect(decodedName).toBe(name);
    expect(decodedBytes.equals(bytes)).toBe(true);
    expect(decodedPath).toBe(join(dir, name)); // Why: GRSMD's [Save] takes the full path (INV-105).
    expect(text).not.toContain(LAUNCH_SLOT);
    expect(taken.stdout).toContain(`Temporary copy: ${join(tempOf(dir), taken.name)}`);
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-06 should end with exit 0 and leave no copy (KeepSeconds 0) (SC-L03)", () => {
    const dir = setUp();
    writeFileSync(join(dir, "a.md"), "# A\n");
    const result = run(shell, dir, ["a.md", "-NoStart", "-KeepSeconds", "0"]);
    expect(result.status).toBe(0);
    const copy = (/^Temporary copy: (.*grsmd-launch-\d{8}T\d{6}Z-[0-9a-f]{32}\.html)\r?\n/.exec(result.stdout) as RegExpExecArray)[1];
    expect(result.stdout.split(/\r?\n/)).toEqual([
      `Temporary copy: ${copy}`,
      "The temporary copy is deleted in 0 s (Ctrl+C deletes it now).",
      `Deleted the temporary copy: ${copy}`, // Why: The owner asked for this line (2026-10-30, FR-L30).
    ]);
    expect(result.stderr).toBe("");
    expect(copies(dir)).toEqual([]);
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-14 should keep the copy for KeepSeconds and then delete it (FR-L11, SC-L03)", async () => {
    const dir = setUp();
    writeFileSync(join(dir, "a.md"), "# A\n");
    const started = Date.now();
    const child = spawn(shell, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(dir, "Open-Grsmd.ps1"), "a.md", "-NoStart", "-KeepSeconds", "3"], { cwd: dir, env: envOf(dir) });
    let stdout = "";
    child.stdout.on("data", (d) => (stdout += d));
    const ended = new Promise((resolve) => child.on("exit", resolve));
    let seen: string[] = [];
    for (let i = 0; i < 300 && seen.length === 0; i++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      seen = copies(dir);
    }
    expect(seen).toHaveLength(1);
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect(copies(dir)).toEqual(seen);
    expect(stdout).not.toContain("Deleted the temporary copy");
    expect(await ended).toBe(0);
    expect(Date.now() - started).toBeGreaterThanOrEqual(3000);
    expect(copies(dir)).toEqual([]);
    expect(stdout.trim().split(/\r?\n/).at(-1)).toBe(`Deleted the temporary copy: ${join(tempOf(dir), seen[0])}`); // Why: The last line tells the deletion (FR-L30).
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-07 should delete only copies whose delete time has passed, before writing (FR-L08, SC-L04)", () => {
    const dir = setUp();
    writeFileSync(join(dir, "a.md"), "# A\n");
    mkdirSync(tempOf(dir));
    const past = copyName(new Date(Date.now() - 120_000));
    const future = copyName(new Date(Date.now() + 600_000)); // Why: This stands for another run that still waits.
    const others = ["notes.html", `grsmd-launch-${RANDOM}.html`, "grsmd-launch-20201301T000000Z-bad.html"];
    for (const f of [past, future, ...others]) writeFileSync(join(tempOf(dir), f), "x");
    const result = run(shell, dir, ["a.md", "-NoStart", "-KeepSeconds", "0"]);
    expect(result.status).toBe(0);
    expect(copies(dir).sort()).toEqual([future, ...others].sort());
    // Why: The swept copy is told, and only that one (FR-L31); a sweep after the write would take this run's own copy too, which is kept for 0 s.
    expect(result.stdout.split(/\r?\n/).filter((l) => l.startsWith("Deleted an old temporary copy: "))).toEqual([`Deleted an old temporary copy: ${join(tempOf(dir), past)}`]);
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-17 should warn and go on when an old copy cannot be deleted (FR-L08)", async () => {
    const dir = setUp();
    writeFileSync(join(dir, "a.md"), "# A\n");
    mkdirSync(tempOf(dir));
    const locked = join(tempOf(dir), copyName(new Date(Date.now() - 120_000)));
    writeFileSync(locked, "x");
    // Why: Another process holds the file open with no sharing, so it cannot be deleted.
    const holder = spawn(shell, ["-NoProfile", "-Command", `$f = [IO.File]::Open('${locked}', 'Open', 'Read', 'None'); 'held'; Start-Sleep 20; $f.Close()`]);
    const ended = new Promise((resolve) => holder.on("exit", resolve));
    await new Promise<void>((resolve) => holder.stdout.on("data", (d) => String(d).includes("held") && resolve()));
    try {
      const result = run(shell, dir, ["a.md", "-NoStart", "-KeepSeconds", "0"]);
      expect(result.status).toBe(0);
      // Why: The host wraps a long warning, and its "WARNING:" word is in the language of Windows.
      expect(`${result.stdout}${result.stderr}`.replace(/\r?\n/g, "")).toContain(`Could not delete an old temporary copy: ${locked}. GRSMD tries again the next time you open a file.`);
      expect(existsSync(locked)).toBe(true);
    } finally {
      holder.kill();
      await ended;
    }
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-08 should take a relative path literally, so that brackets are not wildcards (FR-L02)", async () => {
    const dir = setUp();
    writeFileSync(join(dir, "a[1].md"), "# A\n");
    writeFileSync(join(dir, "a1.md"), "# wrong\n");
    const taken = await runAndTakeCopy(shell, dir, ["a[1].md"]);
    const [decodedName, decodedBytes, decodedPath] = blockOf(taken.copy.toString("latin1"));
    expect(decodedName).toBe("a[1].md");
    expect(decodedBytes.toString("utf8")).toBe("# A\n");
    expect(decodedPath).toBe(join(dir, "a[1].md"));
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-69 should open a hidden file and a system file (FR-L01)", () => {
    const dir = setUp();
    for (const [name, attributes] of [["hidden.md", ["+h"]], ["system.md", ["+h", "+s"]]] as const) {
      writeFileSync(join(dir, name), "# A\n");
      spawnSync("attrib.exe", [...attributes, join(dir, name)]);
      expect(run(shell, dir, [name, "-NoStart", "-KeepSeconds", "0"]), name).toMatchObject({ status: 0, stderr: "" });
    }
  }, RUN_TIMEOUT);

  // Why: A window would stop the test, so a line on the output stands in for it.
  it("AT-LAUNCH-70 should end with one line, and a window where -ErrorWindow asks for it, on an error that has no message of its own (FR-L38, FR-L49)", () => {
    const dir = setUp();
    const script = join(dir, "Open-Grsmd.ps1");
    const windowed = readFileSync(script, "utf8").replace("Add-Type -AssemblyName PresentationFramework", "").replace(/\[System\.Windows\.MessageBox\]::Show\((\$Message), .*$/m, "[Console]::Out.WriteLine(\"WINDOW $1\")");
    expect(windowed).not.toContain("MessageBox");
    writeFileSync(script, windowed);
    const args = ["nodrive:\\a.md", "-NoStart", "-KeepSeconds", "0"];
    const plain = run(shell, dir, args);
    expect(plain).toMatchObject({ status: 1, stdout: "" });
    expect(plain.stderr).toMatch(/^Open-Grsmd: [^\r\n]*nodrive[^\r\n]*$/);
    expect(run(shell, dir, [...args, "-ErrorWindow"])).toEqual({ ...plain, stdout: `WINDOW ${plain.stderr.replace("Open-Grsmd: ", "")}` });
    expect(copies(dir)).toEqual([]);
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-58 should write the last write time of the file in milliseconds (FR-L36)", async () => {
    const dir = setUp();
    writeFileSync(join(dir, "a.md"), "# A\n");
    const time = Date.UTC(2020, 0, 2, 3, 4, 5, 678);
    utimesSync(join(dir, "a.md"), new Date(time), new Date(time));
    const taken = await runAndTakeCopy(shell, dir, ["a.md"]);
    expect(blockOf(taken.copy.toString("latin1"))[4]).toBe(time);
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-52 should write the file: URL of the GRSMD.html it copied, also from -GrsmdPath, and nothing of it elsewhere (FR-L33)", async () => {
    const dir = setUp();
    writeFileSync(join(dir, "a.md"), "# A\n");
    const folder = join(dir, `${String.fromCharCode(0x30e1)} #1 100%25`);
    mkdirSync(folder);
    writeFileSync(join(folder, "GRSMD.html"), GRSMD);
    const taken = await runAndTakeCopy(shell, dir, ["a.md", "-GrsmdPath", join(folder, "GRSMD.html")]);
    const text = taken.copy.toString("latin1");
    const url = blockOf(text)[3] as string;
    expect(url).toMatch(/^file:\/\/\/[A-Z]:\/[\x21-\x7e]+$/i);
    expect(new URL(url).href).toBe(pathToFileURL(join(folder, "GRSMD.html")).href);
    expect(text).not.toContain("file:");
    expect(taken.stdout).not.toContain("100%25");
    expect(readFileSync(helpOf(dir), "utf8")).toBe(helpText(tempOf(dir)));
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-53 should open the file without the URL when the path has none (FR-L34)", async () => {
    const dir = setUp();
    writeFileSync(join(dir, "a.md"), "# A\n");
    const taken = await runAndTakeCopy(shell, dir, ["a.md", "-GrsmdPath", `\\\\?\\${join(dir, "GRSMD.html")}`]);
    const [name, , , url] = blockOf(taken.copy.toString("latin1"));
    expect(name).toBe("a.md");
    expect(url).toBeNull();
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-09 should accept exactly the size limit and an empty file (FR-L04)", () => {
    const dir = setUp();
    writeFileSync(join(dir, "max.md"), Buffer.alloc(MAX_BYTES, 0x41));
    writeFileSync(join(dir, "empty.md"), "");
    expect(run(shell, dir, ["max.md", "-NoStart", "-KeepSeconds", "0"]).status).toBe(0);
    expect(run(shell, dir, ["empty.md", "-NoStart", "-KeepSeconds", "0"]).status).toBe(0);
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-10 should take GRSMD.html from -GrsmdPath (FR-L05)", () => {
    const dir = setUp(null);
    writeFileSync(join(dir, "a.md"), "# A\n");
    writeFileSync(join(dir, "build.html"), GRSMD);
    const result = run(shell, dir, ["a.md", "-GrsmdPath", "build.html", "-NoStart", "-KeepSeconds", "0"]);
    expect(result.status).toBe(0);
  }, RUN_TIMEOUT);

  it.each([
    ["the file is missing", (dir: string) => [["nope.md", "-NoStart"], `Open-Grsmd: File not found: ${join(dir, "nope.md")}. Check the name and the folder.`]],
    ["the path is a folder", (dir: string) => (mkdirSync(join(dir, "sub")), [["sub", "-NoStart"], `Open-Grsmd: This is a folder: ${join(dir, "sub")}. Open a file in it.`])],
    [
      "the file is 1 byte over the limit",
      (dir: string) => (
        writeFileSync(join(dir, "big.md"), Buffer.alloc(MAX_BYTES + 1, 0x41)),
        [["big.md", "-NoStart"], `Open-Grsmd: The file is too large: ${join(dir, "big.md")}. GRSMD opens files up to 5 MB.`]
      ),
    ],
    [
      "-GrsmdPath names no file",
      (dir: string) => [["a.md", "-GrsmdPath", "none.html", "-NoStart"], `Open-Grsmd: GRSMD.html not found: ${join(dir, "none.html")}. Put it back, or run Register-Grsmd.ps1 again from its new folder.`],
    ],
    [
      "GRSMD.html has no slot",
      (dir: string) => (writeFileSync(join(dir, "GRSMD.html"), GRSMD.replace(LAUNCH_SLOT, "")), [["a.md", "-NoStart"], `Open-Grsmd: This GRSMD.html is too old: ${join(dir, "GRSMD.html")}. Download the newest one.`]),
    ],
    [
      "the slot is after </head>",
      (dir: string) => (
        writeFileSync(join(dir, "GRSMD.html"), GRSMD.replace(LAUNCH_SLOT, "").replace("<body>", `<body>${LAUNCH_SLOT}`)),
        [["a.md", "-NoStart"], `Open-Grsmd: This GRSMD.html is too old: ${join(dir, "GRSMD.html")}. Download the newest one.`]
      ),
    ],
    [
      "a browser would start with KeepSeconds under 5",
      () => [["a.md"], "Open-Grsmd: -KeepSeconds is too small. Give 5 or more, or add -NoStart."],
    ],
  ])("AT-LAUNCH-11 should stop with exit 1 before writing anything when %s (FR-L03 to FR-L06, FR-L18, SC-L05)", (_label, arrange) => {
    const dir = setUp();
    writeFileSync(join(dir, "a.md"), "# A\n");
    const [args, message] = arrange(dir);
    const result = run(shell, dir, [...args, "-KeepSeconds", "0"]);
    expect(result.status).toBe(1);
    expect(result.stderr).toBe(message);
    expect(result.stdout).toBe("");
    expect(existsSync(tempOf(dir))).toBe(false);
    expect(existsSync(helpOf(dir))).toBe(false);
  }, RUN_TIMEOUT);

  it.each(["a.md", "GRSMD.html"])("AT-LAUNCH-56 should stop with exit 1 before writing anything when another program holds %s open without sharing (FR-L35)", async (name) => {
    const dir = setUp();
    writeFileSync(join(dir, "a.md"), "# A\n");
    const locked = join(dir, name);
    const holder = spawn(shell, ["-NoProfile", "-Command", `$f = [IO.File]::Open('${locked}', 'Open', 'Read', 'None'); 'held'; Start-Sleep 20; $f.Close()`]);
    const ended = new Promise((resolve) => holder.on("exit", resolve));
    await new Promise<void>((resolve) => holder.stdout.on("data", (d) => String(d).includes("held") && resolve()));
    try {
      const result = run(shell, dir, ["a.md", "-NoStart", "-KeepSeconds", "0"]);
      expect([result.status, result.stdout]).toEqual([1, ""]);
      expect(result.stderr).toContain(`Open-Grsmd: Could not read ${locked}: `); // Why: The reason after it is in the language of Windows.
      expect([existsSync(tempOf(dir)), existsSync(helpOf(dir))]).toEqual([false, false]);
    } finally {
      holder.kill();
      await ended;
    }
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-11a should refuse a path that Windows leads to another file, because a name in it ends with a dot or a space", () => {
    const dir = setUp();
    mkdirSync(join(dir, "sub"));
    for (const path of ["note.md", join("sub", "a.md")]) writeFileSync(join(dir, path), "other");
    for (const path of [join(dir, "note.md."), "note.md ", ".\\note.md..", "sub.\\a.md"]) {
      expect(run(shell, dir, [path, "-NoStart", "-KeepSeconds", "0"])).toEqual({
        status: 1, stdout: "", stderr: `Open-Grsmd: Could not read ${path}: a name in it ends with a dot or a space. Rename it, then try again.`,
      });
    }
    expect(existsSync(tempOf(dir))).toBe(false);
    expect(run(shell, dir, [".\\sub\\..\\note.md", "-NoStart", "-KeepSeconds", "0"]).status).toBe(0);
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-12 should stop when GRSMD.html is not next to the script (FR-L05)", () => {
    const dir = setUp(null);
    writeFileSync(join(dir, "a.md"), "# A\n");
    const result = run(shell, dir, ["a.md", "-NoStart", "-KeepSeconds", "0"]);
    expect(result.status).toBe(1);
    expect(result.stderr).toBe(`Open-Grsmd: GRSMD.html not found: ${join(dir, "GRSMD.html")}. Put it back, or run Register-Grsmd.ps1 again from its new folder.`);
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-15 should stop with exit 1 and leave no copy when the copy cannot be written (FR-L13)", () => {
    const dir = setUp();
    writeFileSync(join(dir, "a.md"), "# A\n");
    writeFileSync(tempOf(dir), "a file where the temp folder should be");
    const result = run(shell, dir, ["a.md", "-NoStart", "-KeepSeconds", "0"]);
    expect(result.status).toBe(1);
    // Why: The reason after the folder is Windows' own text, in its language (spec 4.3).
    expect(result.stderr.startsWith(`Open-Grsmd: Could not write the temporary copy in ${tempOf(dir)}: `)).toBe(true);
    expect(result.stderr).toMatch(/[^.\u3002]\. Check the folder and the free space, then try again\.$/);
    expect(result.stderr.split(/\r?\n/)).toHaveLength(1);
    expect(result.stdout).toBe("");
    expect(readFileSync(tempOf(dir), "utf8")).toBe("a file where the temp folder should be");
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-18 should write the personal help next to itself, with the temp folder's full path, how to open it and Get-Help (FR-L27, PL-16 to PL-18)", () => {
    const dir = setUp();
    writeFileSync(join(dir, "secret-name.md"), "# secret content\n");
    const result = run(shell, dir, ["secret-name.md", "-NoStart", "-KeepSeconds", "0"]);
    expect(result.status).toBe(0);
    const text = readFileSync(helpOf(dir), "utf8");
    expect(text).toBe(helpText(tempOf(dir)));
    expect(text).not.toContain("secret");
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-19 should leave the personal help as it is when its text is the same (FR-L28)", () => {
    const dir = setUp();
    writeFileSync(join(dir, "a.md"), "# A\n");
    writeFileSync(helpOf(dir), helpText(tempOf(dir)));
    const old = new Date(Date.now() - 3_600_000);
    utimesSync(helpOf(dir), old, old);
    expect(run(shell, dir, ["a.md", "-NoStart", "-KeepSeconds", "0"]).status).toBe(0);
    expect(Math.abs(statSync(helpOf(dir)).mtimeMs - old.getTime())).toBeLessThan(2000);
    writeFileSync(helpOf(dir), helpText("C:\\old\\grsmd-launcher"));
    expect(run(shell, dir, ["a.md", "-NoStart", "-KeepSeconds", "0"]).status).toBe(0);
    expect(readFileSync(helpOf(dir), "utf8")).toBe(helpText(tempOf(dir)));
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-19a should leave a file of the user that has the name of the personal help, also when it is the opened document (FR-L28)", () => {
    const dir = setUp();
    const notes = helpText("C:\\old\\grsmd-launcher");
    for (const own of ["# My notes\n", `${notes}My line\n`, `My line\n${notes}`, notes.replace("\n\n", "\nMy line\n\n")]) {
      writeFileSync(helpOf(dir), own);
      expect(run(shell, dir, [helpOf(dir), "-NoStart", "-KeepSeconds", "0"])).toMatchObject({ status: 0, stderr: "" });
      expect(readFileSync(helpOf(dir), "utf8")).toBe(own);
    }
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-120 should keep personal help when its path has been replaced with a note or an invalid path", () => {
    const dir = setUp();
    writeFileSync(join(dir, "a.md"), "# A\n");
    const args = ["a.md", "-NoStart", "-KeepSeconds", "0"];
    for (const replacement of [
      "Back up the archive before Friday",
      "notes\\grsmd-launcher",
      "C:notes\\grsmd-launcher",
      "\\notes\\grsmd-launcher",
      "C:\\notes?\\grsmd-launcher",
      "C:\\notes\\another-folder",
      ...INVALID_HELP_PATHS,
    ]) {
      const notes = helpText(replacement);
      writeFileSync(helpOf(dir), notes);
      expect(run(shell, dir, args)).toMatchObject({ status: 0, stderr: "" });
      expect(readFileSync(helpOf(dir), "utf8"), replacement).toBe(notes);
    }
    writeFileSync(helpOf(dir), helpText("\\\\server\\share\\old temp\\grsmd-launcher"));
    expect(run(shell, dir, args)).toMatchObject({ status: 0, stderr: "" });
    expect(readFileSync(helpOf(dir), "utf8")).toBe(helpText(tempOf(dir)));
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-33 should warn and go on when the personal help cannot be written (FR-L29)", () => {
    const dir = setUp();
    writeFileSync(join(dir, "a.md"), "# A\n");
    mkdirSync(helpOf(dir)); // Why: A folder stands where the file should be.
    const result = run(shell, dir, ["a.md", "-NoStart", "-KeepSeconds", "0"]);
    expect(result.status).toBe(0);
    expect(`${result.stdout}${result.stderr}`.replace(/\r?\n/g, "")).toContain(`Could not write ${helpOf(dir)}: `);
    expect(result.stdout).toContain("Temporary copy: ");
  }, RUN_TIMEOUT);

  function standInForBrowserLookup(dir: string, body: string) {
    const path = join(dir, "Open-Grsmd.ps1");
    const source = readFileSync(path, "utf8");
    const changed = source.replace(/^function Get-BrowserPath\b[\s\S]*?^}/m, () => `function Get-BrowserPath { ${body} }`);
    expect(changed).not.toBe(source);
    writeFileSync(path, changed);
  }

  it("AT-LAUNCH-13 should stop when the chosen browser is not installed (FR-L09, FR-L16, SC-L06)", () => {
    const dir = setUp();
    standInForBrowserLookup(dir, "return $null");
    writeFileSync(join(dir, "a.md"), "# A\n");
    const result = run(shell, dir, ["a.md", "-Browser", "Firefox", "-KeepSeconds", "5"]);
    expect(result.status).toBe(1);
    expect(result.stderr).toBe("Open-Grsmd: Firefox was not found. Install it, or choose another browser with -Browser.");
    expect(existsSync(tempOf(dir))).toBe(false);
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-16 should not look the browser up with -NoStart (FR-L16)", () => {
    const dir = setUp();
    standInForBrowserLookup(dir, "throw 'Unexpected browser lookup'");
    writeFileSync(join(dir, "a.md"), "# A\n");
    const result = run(shell, dir, ["a.md", "-Browser", "Firefox", "-NoStart", "-KeepSeconds", "0"]);
    expect(result.status).toBe(0);
    expect(result.stderr).toBe("");
  }, RUN_TIMEOUT);
});
