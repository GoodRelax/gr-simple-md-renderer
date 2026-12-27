// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { LAUNCH_SLOT } from "../../vite.config.js";
import { CONFIG } from "../js/config.ts";
import { LAUNCH_BLOCK_ID } from "../js/earlyInput.ts";

// Spec: SC-L03 to SC-L06.
// Why: Each test copies the script (launcher/Open-Grsmd.ps1, spec grsmd_launcher_spec_en.md chapter 3) into its own temporary folder with a small GRSMD.html and runs it with -NoStart (no browser, no clipboard) under Windows PowerShell 5.1 and, when installed, PowerShell 7.
// Why: The execution policy is bypassed for that one process only (no setting changes), and the only runs without -NoStart are refused in the checks, before a browser could start.
// Why: The launcher writes its copy under the user's temporary folder (PL-14), so each run gets TEMP and TMP of its own test folder and the real one is never touched.

const SCRIPT = join(process.cwd(), "launcher", "Open-Grsmd.ps1");
const MAX_BYTES = CONFIG.fileDrop.maxBytes; // Why: The launcher's limit is GRSMD's (AT-LAUNCH-04).
const RUN_TIMEOUT = 60_000;
const COPY_NAME = /^grsmd-launch-\d{8}T\d{6}Z-[0-9a-f]{32}\.html$/;
const RANDOM = "0123456789abcdef0123456789abcdef";

/** Summary: The function shall give the PowerShell programs on this machine (Windows only). */
function shells() {
  if (process.platform !== "win32") return [];
  return ["powershell.exe", "pwsh.exe"].filter(
    (exe) => spawnSync(exe, ["-NoProfile", "-Command", "exit 0"], { stdio: "ignore" }).status === 0,
  );
}
const SHELLS = shells();

/** Why: This small GRSMD build has the slot in <head> and "</head>" again in a script. */
const GRSMD = `<!doctype html><html><head><meta charset="UTF-8">\n${LAUNCH_SLOT}\n</head><body><script>var s = "</head>";</script></body></html>`;

let root: string;
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "grsmd-launcher-"));
});
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

/** Summary: The function shall make a folder with the launcher and (unless grsmd is null) GRSMD.html. */
function setUp(grsmd: string | null = GRSMD) {
  const dir = mkdtempSync(join(root, "run-"));
  copyFileSync(SCRIPT, join(dir, "Open-Grsmd.ps1"));
  if (grsmd !== null) writeFileSync(join(dir, "GRSMD.html"), grsmd);
  mkdirSync(join(dir, "tmp"));
  return dir;
}

/** Summary: The function shall give the environment of a run, with TEMP and TMP pointing into the test folder. */
function envOf(dir: string) {
  return { ...process.env, TEMP: join(dir, "tmp"), TMP: join(dir, "tmp") };
}

/** Summary: The function shall give the launcher's folder for its copies, under that TEMP. */
function tempOf(dir: string) {
  return join(dir, "tmp", "grsmd-launcher");
}

/** Summary: The function shall run the launcher to its end. */
function run(shell: string, dir: string, args: string[], cwd = dir) {
  const result = spawnSync(shell, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(dir, "Open-Grsmd.ps1"), ...args], {
    cwd,
    env: envOf(dir),
    encoding: "utf8",
  });
  return { status: result.status, stdout: result.stdout.trim(), stderr: result.stderr.trim() };
}

/** Summary: The function shall give the files in the launcher's temp folder. */
function copies(dir: string) {
  const temp = tempOf(dir);
  return existsSync(temp) ? readdirSync(temp).filter((n) => n.endsWith(".html")) : [];
}

/** Summary: The function shall give the path of the personal help the launcher writes next to itself (PL-16 to PL-18). */
function helpOf(dir: string) {
  return join(dir, "grsmd-launcher-personal-help.md");
}

/** Summary: The function shall give the exact text of the personal help for a temp folder (spec 4.4). */
function helpText(tempFolder: string) {
  return [
    `Temporary folder of Open-Grsmd.ps1: \`${tempFolder}\``,
    "",
    "To open it, paste the path into the address bar of File Explorer.",
    "",
    "How to use the launcher: `Get-Help .\\Open-Grsmd.ps1 -Full`",
    "",
  ].join("\n");
}

/** Summary: The function shall give a copy's name for a delete time (UTC). */
function copyName(date: Date) {
  const stamp = date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  return `grsmd-launch-${stamp}-${RANDOM}.html`;
}

/**
 * Summary: The function shall run with -NoStart and a wait and read the copy while it exists.
 * Why: The process is ended once the copy is read, as kill does not run "finally".
 */
async function runAndTakeCopy(shell: string, dir: string, args: string[], cwd = dir) {
  const child = spawn(shell, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(dir, "Open-Grsmd.ps1"), ...args, "-NoStart", "-KeepSeconds", "30"], { cwd, env: envOf(dir) });
  let stdout = "";
  child.stdout.on("data", (d) => (stdout += d));
  const ended = new Promise((resolve) => child.on("exit", resolve));
  let names: string[] = [];
  for (let i = 0; i < 300 && names.length === 0; i++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    names = copies(dir);
  }
  await new Promise((resolve) => setTimeout(resolve, 300)); // Why: The wait lets the file be closed.
  const copy = readFileSync(join(tempOf(dir), names[0]));
  child.kill();
  await ended;
  return { name: names[0], copy, stdout };
}

/** Summary: The function shall give the launch block of a copy as [name, bytes, full path, URL of GRSMD.html, time of the file]. */
function blockOf(copyText: string) {
  const m = new RegExp(`<script type="text/plain" id="${LAUNCH_BLOCK_ID}" data-name="([A-Za-z0-9+/=]*)" data-path="([A-Za-z0-9+/=]*)" data-last-modified="(\\d+)"(?: data-grsmd-url="([A-Za-z0-9+/=]*)")?>([A-Za-z0-9+/=]*)</script>`).exec(copyText) as RegExpExecArray;
  return [Buffer.from(m[1], "base64").toString("utf8"), Buffer.from(m[5], "base64"), Buffer.from(m[2], "base64").toString("utf8"), m[4] === undefined ? null : Buffer.from(m[4], "base64").toString("utf8"), Number(m[3])] as const;
}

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
      expect(`${result.stdout}${result.stderr}`.replace(/\r?\n/g, "")).toContain(`Could not delete an old temporary copy: ${locked}`);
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
    ["the file is missing", (dir: string) => [["nope.md", "-NoStart"], `Open-Grsmd: File not found: ${join(dir, "nope.md")}`]],
    ["the path is a folder", (dir: string) => (mkdirSync(join(dir, "sub")), [["sub", "-NoStart"], `Open-Grsmd: Not a file: ${join(dir, "sub")}`])],
    [
      "the file is 1 byte over the limit",
      (dir: string) => (
        writeFileSync(join(dir, "big.md"), Buffer.alloc(MAX_BYTES + 1, 0x41)),
        [["big.md", "-NoStart"], `Open-Grsmd: The file is larger than 5 MB (${MAX_BYTES + 1} bytes): ${join(dir, "big.md")}`]
      ),
    ],
    [
      "-GrsmdPath names no file",
      (dir: string) => [["a.md", "-GrsmdPath", "none.html", "-NoStart"], `Open-Grsmd: GRSMD.html not found: ${join(dir, "none.html")}. Put GRSMD.html next to this script or pass -GrsmdPath.`],
    ],
    [
      "GRSMD.html has no slot",
      (dir: string) => (writeFileSync(join(dir, "GRSMD.html"), GRSMD.replace(LAUNCH_SLOT, "")), [["a.md", "-NoStart"], `Open-Grsmd: ${join(dir, "GRSMD.html")} has no launch slot. Use a newer GRSMD.html.`]),
    ],
    [
      "the slot is after </head>",
      (dir: string) => (
        writeFileSync(join(dir, "GRSMD.html"), GRSMD.replace(LAUNCH_SLOT, "").replace("<body>", `<body>${LAUNCH_SLOT}`)),
        [["a.md", "-NoStart"], `Open-Grsmd: ${join(dir, "GRSMD.html")} has no launch slot. Use a newer GRSMD.html.`]
      ),
    ],
    [
      "a browser would start with KeepSeconds under 5",
      () => [["a.md"], "Open-Grsmd: -KeepSeconds must be 5 or more when a browser is started (0 to 4 only with -NoStart)."],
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
      expect(result.stderr).toContain(`Open-Grsmd: Cannot read ${locked}: `); // Why: The reason after it is in the language of Windows.
      expect([existsSync(tempOf(dir)), existsSync(helpOf(dir))]).toEqual([false, false]);
    } finally {
      holder.kill();
      await ended;
    }
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-12 should stop when GRSMD.html is not next to the script (FR-L05)", () => {
    const dir = setUp(null);
    writeFileSync(join(dir, "a.md"), "# A\n");
    const result = run(shell, dir, ["a.md", "-NoStart", "-KeepSeconds", "0"]);
    expect(result.status).toBe(1);
    expect(result.stderr).toBe(`Open-Grsmd: GRSMD.html not found: ${join(dir, "GRSMD.html")}. Put GRSMD.html next to this script or pass -GrsmdPath.`);
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-15 should stop with exit 1 and leave no copy when the copy cannot be written (FR-L13)", () => {
    const dir = setUp();
    writeFileSync(join(dir, "a.md"), "# A\n");
    writeFileSync(tempOf(dir), "a file where the temp folder should be");
    const result = run(shell, dir, ["a.md", "-NoStart", "-KeepSeconds", "0"]);
    expect(result.status).toBe(1);
    // Why: The reason after the folder is Windows' own text, in its language (spec 4.3).
    expect(result.stderr.startsWith(`Open-Grsmd: Cannot write the temporary copy in ${tempOf(dir)}: `)).toBe(true);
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
    writeFileSync(helpOf(dir), "old text");
    expect(run(shell, dir, ["a.md", "-NoStart", "-KeepSeconds", "0"]).status).toBe(0);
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

  const firefoxRegistered = ["HKCU", "HKLM"].some(
    (hive) => spawnSync("reg", ["query", `${hive}\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\firefox.exe`], { stdio: "ignore" }).status === 0,
  );
  it.skipIf(firefoxRegistered)("AT-LAUNCH-13 should stop when the chosen browser is not installed (FR-L09, FR-L16, SC-L06)", () => {
    const dir = setUp();
    writeFileSync(join(dir, "a.md"), "# A\n");
    const result = run(shell, dir, ["a.md", "-Browser", "Firefox", "-KeepSeconds", "5"]);
    expect(result.status).toBe(1);
    expect(result.stderr).toBe("Open-Grsmd: Firefox was not found.");
    expect(existsSync(tempOf(dir))).toBe(false);
  }, RUN_TIMEOUT);

  it.skipIf(firefoxRegistered)("AT-LAUNCH-16 should not look the browser up with -NoStart (FR-L16)", () => {
    const dir = setUp();
    writeFileSync(join(dir, "a.md"), "# A\n");
    const result = run(shell, dir, ["a.md", "-Browser", "Firefox", "-NoStart", "-KeepSeconds", "0"]);
    expect(result.status).toBe(0);
    expect(result.stderr).toBe("");
  }, RUN_TIMEOUT);
});

// Spec: SC-L12.
// Why: A real registration would change the PC of whoever runs the tests, so only -Plan runs here; the owner checks the rest by hand (SC-L12).
describe("the registration of the double-click (Register-Grsmd.ps1)", () => {
  const REGISTER = join(process.cwd(), "launcher", "Register-Grsmd.ps1");
  const source = readFileSync(REGISTER, "utf8");
  const plan = (shell: string, args: string[], script = REGISTER) => {
    const { status, stdout, stderr } = spawnSync(shell, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, "-Plan", ...args], { encoding: "utf8" });
    return { status, stderr, lines: stdout.trim().split(/\r?\n/).map((line) => line.trimEnd()) };
  };
  /** Summary: The function shall make a folder with the script and these files next to it, and return the path of the script. */
  const registerIn = (name: string, files: string[]) => {
    const dir = join(mkdtempSync(join(root, "r-")), name);
    mkdirSync(dir);
    for (const file of files) writeFileSync(join(dir, file), "");
    copyFileSync(REGISTER, join(dir, "Register-Grsmd.ps1"));
    return join(dir, "Register-Grsmd.ps1");
  };
  const registered = () => ["HKCU\\Software\\GRSMD", "HKCU\\Software\\Classes\\GRSMD.Markdown"].map((key) => spawnSync("reg.exe", ["query", key, "/s"], { encoding: "utf8" }).stdout);

  it("AT-LAUNCH-60 should be ASCII only, use no network, and name no key outside the current user (FR-L40, CON-L1)", () => {
    expect(source).not.toMatch(/[^\t\r\n\x20-\x7e]/);
    expect(source).not.toMatch(/Invoke-WebRequest|Invoke-RestMethod|Start-BitsTransfer|WebClient|HttpClient|curl|wget/i);
    expect(source).not.toMatch(/HKLM|HKEY_LOCAL_MACHINE|HKCR|HKEY_CLASSES_ROOT|UserChoice|RunAs/i);
  });

  it("AT-LAUNCH-64 should have a help that names each parameter and the choice in the Windows Settings (FR-L46)", () => {
    for (const part of [".SYNOPSIS", ".DESCRIPTION", ".PARAMETER Remove", ".PARAMETER Plan", ".EXAMPLE", "Windows Settings", "Exit code"]) expect(source.includes(part), part).toBe(true);
  });

  it("AT-LAUNCH-61 should show an error window only when -ErrorWindow asks for it (FR-L38)", () => {
    const launcher = readFileSync(SCRIPT, "utf8");
    expect(launcher).toMatch(/if \(\$ErrorWindow\) \{\s+Add-Type -AssemblyName PresentationFramework\s+\[System\.Windows\.MessageBox\]::Show\(\$Message,/);
    expect(launcher.split("MessageBox").length - 1).toBe(1);
  });

  describe.skipIf(SHELLS.length === 0)("with -Plan", () => {
    it.each(SHELLS)("AT-LAUNCH-62 should list the values it would set, and change nothing, in %s (FR-L39, FR-L41, FR-L45)", { timeout: RUN_TIMEOUT }, (shell) => {
      const before = registered();
      const script = registerIn("tools", ["Open-Grsmd.ps1", "GRSMD.html"]);
      const { status, stderr, lines } = plan(shell, [], script);
      const system = join(process.env.SystemRoot ?? "", "System32");
      const command = `"${system}\\conhost.exe" --headless "${system}\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "${join(dirname(script), "Open-Grsmd.ps1")}" "%1" -ErrorWindow`;
      expect([status, stderr]).toEqual([0, ""]);
      expect(lines.map((line) => line.toLowerCase())).toEqual([
        "Set  HKCU:\\Software\\Classes\\GRSMD.Markdown [] = Markdown document (GRSMD)",
        "Set  HKCU:\\Software\\Classes\\GRSMD.Markdown\\Application [ApplicationName] = GRSMD",
        `Set  HKCU:\\Software\\Classes\\GRSMD.Markdown\\shell\\open\\command [] = ${command}`,
        "Set  HKCU:\\Software\\GRSMD\\Capabilities [ApplicationName] = GRSMD",
        "Set  HKCU:\\Software\\GRSMD\\Capabilities [ApplicationDescription] = GR Simple Markdown, the copy on this PC",
        "Set  HKCU:\\Software\\GRSMD\\Capabilities\\FileAssociations [.md] = GRSMD.Markdown",
        "Set  HKCU:\\Software\\GRSMD\\Capabilities\\FileAssociations [.markdown] = GRSMD.Markdown",
        "Set  HKCU:\\Software\\RegisteredApplications [GRSMD] = Software\\GRSMD\\Capabilities",
        "Set  HKCU:\\Software\\Classes\\.md\\OpenWithProgids [GRSMD.Markdown] =",
        "Set  HKCU:\\Software\\Classes\\.markdown\\OpenWithProgids [GRSMD.Markdown] =",
        "Open  ms-settings:defaultapps?registeredAppUser=GRSMD",
        "Nothing was changed.",
      ].map((line) => line.toLowerCase()));
      expect(registered()).toEqual(before);
    });

    // Why: Windows puts the path of the file in the place of %1, and the command then runs without a shell, so this test does the same with a stand-in for the launcher.
    it.each([
      ["spaces", "my tools", "my plan.md"],
      ["signs that a shell reads", "R&D it's (1) $x `n;", "50% %1 & it's $home `t [a-b]^!.md"],
      ["Japanese", "\u9053\u5177 \u56f3", "\u8a08\u753b\u3000\u8868.md"],
      ["long names", `${"d".repeat(60)} ${"e".repeat(20)}`, `${"f".repeat(80)}.md`],
    ])("AT-LAUNCH-66 should register a command that hands the whole path to the launcher (%s) (FR-L39)", { timeout: RUN_TIMEOUT }, async (_name, folder, file) => {
      const dir = dirname(registerIn(folder, ["GRSMD.html"]));
      writeFileSync(join(dir, "Open-Grsmd.ps1"), "param([string]$Path, [switch]$ErrorWindow)\r\n[IO.File]::WriteAllText((Join-Path $PSScriptRoot 'got.txt'), \"$Path|$ErrorWindow\")\r\n");
      // Why: Windows PowerShell writes to a pipe in the code page of the PC, so the plan goes through a file with all letters.
      const read = "[IO.File]::WriteAllLines($env:PLAN_FILE, [string[]](& $env:REGISTER -Plan))";
      const planFile = join(dir, "plan.txt");
      spawnSync(SHELLS[0], ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", read], { env: { ...process.env, PLAN_FILE: planFile, REGISTER: join(dir, "Register-Grsmd.ps1") } });
      const command = /\\command \[\] = "([^"]+)" (.*)$/m.exec(readFileSync(planFile, "utf8").replaceAll("\r\n", "\n"));
      const [program, args] = [command?.[1] ?? "", command?.[2] ?? ""];
      // Why: The console host ends the run at the end of its input, so the input stays open, as it does for a double-click.
      const child = spawn(program, [args.replace("%1", () => join(dir, file))], { windowsVerbatimArguments: true });
      child.stdout.resume();
      expect(await new Promise((resolve) => void child.on("close", resolve))).toBe(0);
      expect(readFileSync(join(dir, "got.txt"), "utf8")).toBe(`${join(dir, file)}|True`);
    });

    it.each(SHELLS)("AT-LAUNCH-67 should end with the error of a registration, and list nothing, where a registration would end so, in %s (FR-L41, FR-L43, FR-L44)", { timeout: RUN_TIMEOUT }, (shell) => {
      const [LAUNCHER, BUILD] = ["Open-Grsmd.ps1", "GRSMD.html"];
      const wrong: [string, string[], RegExp][] = [
        ["no launcher", [BUILD], /^Register-Grsmd: Not found: .*Open-Grsmd\.ps1\. Put /],
        ["no build", [LAUNCHER], /^Register-Grsmd: Not found: .*GRSMD\.html\. Put /],
        ["50% off", [LAUNCHER, BUILD], /^Register-Grsmd: The path of the folder has a % sign: .*50% off\. Use another folder\./],
      ];
      for (const [name, files, message] of wrong) {
        const script = registerIn(name, files);
        const { status, stderr, lines } = plan(shell, [], script);
        expect([status, lines], name).toEqual([1, [""]]);
        expect(stderr, name).toMatch(message);
        expect(plan(shell, ["-Remove"], script).status, name).toBe(0);
      }
    });

    // Why: The function runs alone here, without the rest of the script, because a registration would change this PC.
    it.each(SHELLS)("AT-LAUNCH-68 should warn and go on when it cannot tell the Explorer, in %s (FR-L48)", { timeout: RUN_TIMEOUT }, (shell) => {
      const tell = /^function Send-AssociationChange \{[\s\S]*?^\}/m.exec(source.replaceAll("\r\n", "\n"))?.[0] ?? "";
      const run = `$ErrorActionPreference = 'Stop'\nfunction Add-Type { throw 'no compiler' }\n${tell}\nSend-AssociationChange\nWrite-Output 'went on'`;
      const { status, stdout } = spawnSync(shell, ["-NoProfile", "-Command", run], { encoding: "utf8" });
      expect(tell).not.toBe("");
      expect(status).toBe(0);
      expect(stdout).toMatch(/Could not tell the Explorer about the change: no compiler\S*\s+went on/);
    });

    it.each(SHELLS)("AT-LAUNCH-63 should list for -Remove the two keys of GRSMD and its values alone in the shared keys, in %s (FR-L41, FR-L42)", { timeout: RUN_TIMEOUT }, (shell) => {
      expect(plan(shell, ["-Remove"])).toEqual({
        status: 0,
        stderr: "",
        lines: [
          "Delete the key    HKCU:\\Software\\Classes\\GRSMD.Markdown",
          "Delete the key    HKCU:\\Software\\GRSMD",
          "Delete the value  HKCU:\\Software\\RegisteredApplications [GRSMD]",
          "Delete the value  HKCU:\\Software\\Classes\\.md\\OpenWithProgids [GRSMD.Markdown]",
          "Delete the value  HKCU:\\Software\\Classes\\.markdown\\OpenWithProgids [GRSMD.Markdown]",
          "Nothing was changed.",
        ],
      });
    });
  });
});
