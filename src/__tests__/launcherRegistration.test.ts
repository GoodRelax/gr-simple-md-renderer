// @vitest-environment node
import { describe, it, expect, beforeAll, afterEach } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { buildFolder, builtHelper, compileHelper, copyName, envOf, linkOf, LINKED_BUILD, copies, PROGRAM_ICON, PROGRAM_SOURCE, programPathOf, RANDOM, REGISTER, run, RUN_TIMEOUT, SCRIPT, SHELLS, tempOf, useSaveHelper } from "./helpers/launcherRuns.ts";

// Spec: SC-L12.

useSaveHelper();

const REFUSED = "Not built. PowerShell opens .md files, and Save will ask where to save, as before.";
const READY = "Ready: GRSMD opens .md files with the new program and saves without a dialog.";
const OFFERED = "Windows now offers GRSMD for .md and .markdown files. Choose GRSMD for .md in the Windows Settings.";
const REMOVED = "Windows no longer offers GRSMD for .md and .markdown files. To add GRSMD again, run the script without -Remove.";
const PLANNED = "Nothing was changed. To make the changes, run the command without -Plan.";
const FAILED_START = "Could not prepare the program: ";
const FAILED_END = ". PowerShell opens .md files, and Save will ask where to save.";
const ICON_VALUES = [
  "HKCU:\\Software\\Classes\\GRSMD.Markdown\\DefaultIcon []",
  "HKCU:\\Software\\Classes\\GRSMD.Markdown\\Application [ApplicationIcon]",
  "HKCU:\\Software\\GRSMD\\Capabilities [ApplicationIcon]",
];

const source = readFileSync(REGISTER, "utf8").replaceAll("\r\n", "\n");

/** Summary: The function shall replace one part of a script, and fail when the part is not there. */
function replaceOnce(text: string, part: string | RegExp, next: string) {
  const changed = text.replace(part, () => next);
  expect(changed).not.toBe(text);
  return changed;
}

/** Summary: The function shall make a folder with the registration script and the named files, which holds the temporary folder and the program folder of the run too. */
function registerIn(name: string, files: string[], script = replaceOnce(replaceOnce(source,
  /^function Set-RegistryValue\b[\s\S]*?^}/m, "function Set-RegistryValue { throw 'Unexpected registration' }"),
  /^function Remove-RegistryValue\b[\s\S]*?^}/m, "function Remove-RegistryValue { throw 'Unexpected removal' }")) {
  const dir = join(buildFolder(), name);
  for (const folder of [dir, join(dir, "tmp"), join(dir, "local")]) mkdirSync(folder);
  const originals: Record<string, string> = { "Open-Grsmd.ps1": SCRIPT, "Grsmd.cs": PROGRAM_SOURCE, "grsmd.ico": PROGRAM_ICON };
  for (const file of files) {
    if (file in originals) copyFileSync(originals[file], join(dir, file));
    else writeFileSync(join(dir, file), LINKED_BUILD);
  }
  // Why: Even a failure of the plan's early exit must run inside the fixture.
  writeFileSync(join(dir, "Register-Grsmd.ps1"), script);
  return dir;
}
const NEEDED = ["Open-Grsmd.ps1", "GRSMD.html"];
const WHOLE = [...NEEDED, "Grsmd.cs", "grsmd.ico"];

function runScript(shell: string, dir: string, args: string[] = [], input = "", extraEnv: Record<string, string> = {}) {
  const { status, stdout, stderr, error } = spawnSync(shell, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(dir, "Register-Grsmd.ps1"), ...args], {
    env: { ...envOf(dir), ...extraEnv }, input, encoding: "utf8", timeout: RUN_TIMEOUT,
  });
  expect(error).toBeUndefined();
  return { status, stderr, lines: stdout.trim().split(/\r?\n/).map((line) => line.trimEnd()) };
}
const plan = (shell: string, dir: string, args: string[] = []) => runScript(shell, dir, ["-Plan", ...args]);

function scriptCommandOf(dir: string) {
  const system = join(process.env.SystemRoot ?? "", "System32");
  return `"${system}\\conhost.exe" --headless "${system}\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "${join(dir, "Open-Grsmd.ps1")}" "%1" -ErrorWindow`;
}
const programCommandOf = (dir: string) => `"${programPathOf(dir)}" -GrsmdPath "${join(dir, "GRSMD.html")}" "%1"`;
const settingLines = (command: string, icon: string | null) => [
  "Set  HKCU:\\Software\\Classes\\GRSMD.Markdown [] = Markdown document (GRSMD)",
  "Set  HKCU:\\Software\\Classes\\GRSMD.Markdown\\Application [ApplicationName] = GRSMD",
  `Set  HKCU:\\Software\\Classes\\GRSMD.Markdown\\shell\\open\\command [] = ${command}`,
  "Set  HKCU:\\Software\\GRSMD\\Capabilities [ApplicationName] = GRSMD",
  "Set  HKCU:\\Software\\GRSMD\\Capabilities [ApplicationDescription] = GR Simple Markdown, the copy on this PC",
  "Set  HKCU:\\Software\\GRSMD\\Capabilities\\FileAssociations [.md] = GRSMD.Markdown",
  "Set  HKCU:\\Software\\GRSMD\\Capabilities\\FileAssociations [.markdown] = GRSMD.Markdown",
  ...(icon === null ? [] : ICON_VALUES.map((value) => `Set  ${value} = ${icon}`)),
  "Set  HKCU:\\Software\\RegisteredApplications [GRSMD] = Software\\GRSMD\\Capabilities",
  "Set  HKCU:\\Software\\Classes\\.md\\OpenWithProgids [GRSMD.Markdown] =",
  "Set  HKCU:\\Software\\Classes\\.markdown\\OpenWithProgids [GRSMD.Markdown] =",
];
const SETTINGS_LINE = "Open  ms-settings:defaultapps?registeredAppUser=GRSMD";
const lower = (lines: string[]) => lines.map((line) => line.toLowerCase());

function powershell(dir: string, script: string, extraEnv: Record<string, string> = {}) {
  const { status, stdout, stderr, error } = spawnSync(SHELLS[0], [
    "-NoProfile", "-NonInteractive", "-Command", `$ErrorActionPreference = 'Stop'\n${script}`,
  ], { cwd: dir, env: { ...envOf(dir), ...extraEnv }, encoding: "utf8", timeout: 30_000, windowsHide: true });
  expect({ status, stderr, error }).toEqual({ status: 0, stderr: "", error: undefined });
  return stdout.trim();
}

/** Summary: The function shall return the constants and the named functions of the registration script. */
function partsOf(...names: string[]) {
  const constants = source.match(/^\$ProgramSources = .*$|^\$CheckTimeoutMs = .*$/gm) ?? [];
  return [...constants, ...names.map((name) => {
    const match = new RegExp(`^function ${name}\\b[\\s\\S]*?^}`, "m").exec(source);
    if (!match) throw new Error(`Missing registration function ${name}`);
    return match[0];
  })].join("\n");
}

describe("the registration of the double-click (Register-Grsmd.ps1)", () => {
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
    it.each(SHELLS)("AT-LAUNCH-62 should list the values without the program where its sources are missing, and change nothing, in %s (FR-L39, FR-L41, FR-L45)", { timeout: RUN_TIMEOUT }, (shell) => {
      const dir = registerIn("tools", NEEDED);
      const { status, stderr, lines } = plan(shell, dir);
      expect([status, stderr]).toEqual([0, ""]);
      expect(lower(lines)).toEqual(lower([
        ...settingLines(scriptCommandOf(dir), null), ...ICON_VALUES.map((value) => `Delete the value  ${value}`), SETTINGS_LINE, PLANNED,
      ]));
      // Why: PowerShell keeps files of its own in this folder.
      expect(readdirSync(join(dir, "local"))).not.toContain("grsmd-launcher");
    });

    it.each(SHELLS)("AT-LAUNCH-62a should list the question, the values with and without the program, and the programs to delete, in %s (FR-L39, FR-L41, FR-L59)", { timeout: RUN_TIMEOUT }, (shell) => {
      const dir = registerIn("my tools", WHOLE);
      const program = programPathOf(dir);
      const withProgram = settingLines(programCommandOf(dir), `${program},0`);
      const without = settingLines(scriptCommandOf(dir), join(dir, "grsmd.ico")).filter((line) => !withProgram.includes(line)).map((line) => `Without the program: ${line}`);
      expect(without).toHaveLength(4);
      expect(lower(plan(shell, dir).lines)).toEqual(lower([`Ask, then build  ${program}`, ...withProgram, ...without, SETTINGS_LINE, PLANNED]));
      expect(existsSync(dirname(program))).toBe(false);

      mkdirSync(dirname(program));
      const old = join(dirname(program), `grsmd-save-helper-${"0".repeat(64)}.exe`);
      for (const path of [program, old]) writeFileSync(path, "");
      expect(lower(plan(shell, dir).lines)).toEqual(lower([...withProgram, `Delete the program  ${old}`, ...without, SETTINGS_LINE, PLANNED]));
      expect(readdirSync(dirname(program)).sort()).toEqual([basename(program), basename(old)].sort());
    });

    it.each(SHELLS)("AT-LAUNCH-123 should plan only script registration when the program path contains a percent sign in %s", { timeout: RUN_TIMEOUT }, (shell) => {
      const dir = registerIn("tools", WHOLE);
      const localAppData = join(dir, "50% local");
      const folder = join(localAppData, "grsmd-launcher");
      const old = `grsmd-${"0".repeat(64)}.exe`;
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, old), "");
      const result = runScript(shell, dir, ["-Plan"], "", { LOCALAPPDATA: localAppData });
      expect([result.status, result.stderr]).toEqual([0, ""]);
      expect(lower(result.lines)).toEqual(lower([
        ...settingLines(scriptCommandOf(dir), join(dir, "grsmd.ico")), SETTINGS_LINE, PLANNED,
      ]));
      expect(readdirSync(folder)).toEqual([old]);
    });

    // Why: Windows puts the path of the file in the place of %1, and the command then runs without a shell, so this test does the same with a stand-in for the launcher.
    it.each([
      ["spaces", "my tools", "my plan.md"],
      ["signs that a shell reads", "R&D it's (1) $x `n;", "50% %1 & it's $home `t [a-b]^!.md"],
      ["Japanese", "\u9053\u5177 \u56f3", "\u8a08\u753b\u3000\u8868.md"],
      ["long names", `${"d".repeat(60)} ${"e".repeat(20)}`, `${"f".repeat(80)}.md`],
    ])("AT-LAUNCH-66 should register a command that hands the whole path to the launcher (%s) (FR-L39)", { timeout: RUN_TIMEOUT }, async (_name, folder, file) => {
      const dir = registerIn(folder, ["GRSMD.html"]);
      writeFileSync(join(dir, "Open-Grsmd.ps1"), "param([string]$Path, [switch]$ErrorWindow)\r\n[IO.File]::WriteAllText((Join-Path $PSScriptRoot 'got.txt'), \"$Path|$ErrorWindow\")\r\n");
      // Why: Windows PowerShell writes to a pipe in the code page of the PC, so the plan goes through a file with all letters.
      const read = "[IO.File]::WriteAllLines($env:PLAN_FILE, [string[]](& $env:REGISTER -Plan))";
      const planFile = join(dir, "plan.txt");
      spawnSync(SHELLS[0], ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", read], { env: { ...envOf(dir), PLAN_FILE: planFile, REGISTER: join(dir, "Register-Grsmd.ps1") } });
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
        ["no launcher", [BUILD], /^Register-Grsmd: File not found: .*Open-Grsmd\.ps1\. Put .*, then try again\./],
        ["no build", [LAUNCHER], /^Register-Grsmd: File not found: .*GRSMD\.html\. Put .*, then try again\./],
        ["50% off", [LAUNCHER, BUILD], /^Register-Grsmd: The path of the folder has a % sign: .*50% off\. Copy the files to another folder, then try again\./],
      ];
      for (const [name, files, message] of wrong) {
        const dir = registerIn(name, files);
        const { status, stderr, lines } = plan(shell, dir);
        expect([status, lines], name).toEqual([1, [""]]);
        expect(stderr, name).toMatch(message);
        expect(plan(shell, dir, ["-Remove"]).status, name).toBe(0);
      }
    });

    it.each(SHELLS)("AT-LAUNCH-67a should stop before the first change where another person can change the folder or a file, and go on where only the user, Windows, an app of the user and no account can, in %s (FR-L79)", { timeout: 2 * RUN_TIMEOUT }, (shell) => {
      const users = "*S-1-5-32-545";
      const change = (path: string, ...args: string[]) => expect(spawnSync("icacls.exe", [path, ...args], { stdio: "ignore", windowsHide: true }).status, args.join(" ")).toBe(0);
      const outcome = (rights: string[], file = "") => {
        const dir = registerIn("my tools", WHOLE);
        // Why: icacls takes no identifier that belongs to no account.
        powershell(dir, `
$rights = [IO.Directory]::GetAccessControl($env:FOLDER)
$nobody = [Security.Principal.SecurityIdentifier]'S-1-5-21-1-2-3-4000000000'
$rights.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($nobody, 'FullControl', 'ContainerInherit, ObjectInherit', 'None', 'Allow'))
[IO.Directory]::SetAccessControl($env:FOLDER, $rights)`, { FOLDER: dir });
        change(join(dir, file), ...rights);
        const { status, stderr, lines } = plan(shell, dir);
        if (status === 0) return stderr === "" && lines.at(-1) === PLANNED ? "goes on" : stderr;
        expect([status, lines]).toEqual([1, [""]]);
        expect(stderr.trim()).toBe(`Register-Grsmd: Other people may be able to change the files in ${dir}. Copy the folder into your user folder, then run the script there.`);
        expect(runScript(shell, dir)).toEqual({ status: 1, stderr, lines: [""] });
        expect(plan(shell, dir, ["-Remove"]).status).toBe(0);
        return "stops";
      };
      expect(outcome(["/grant", `${users}:(OI)(CI)M`])).toBe("stops");
      expect(outcome(["/grant", `${users}:M`])).toBe("stops"); // Why: The files do not get this right, but the folder lets a person put other files there.
      for (const file of WHOLE) expect(outcome(["/grant", `${users}:(W)`], file), file).toBe("stops");
      expect(outcome(["/grant", `${users}:(WDAC)`], "Register-Grsmd.ps1")).toBe("stops");
      expect(outcome(["/grant", `${users}:(OI)(CI)RX`, "/grant", `${users}:(CI)(IO)F`, "/grant", "*S-1-15-3-1:(OI)(CI)F"])).toBe("goes on");
    });

    // Why: The function runs alone here, without the rest of the script, because a registration would change this PC.
    it.each(SHELLS)("AT-LAUNCH-68 should warn and go on when it cannot tell the Explorer, in %s (FR-L48)", { timeout: RUN_TIMEOUT }, (shell) => {
      const tell = /^function Send-AssociationChange \{[\s\S]*?^\}/m.exec(source.replaceAll("\r\n", "\n"))?.[0] ?? "";
      const run = `$ErrorActionPreference = 'Stop'\n${partsOf("Get-Reason")}\nfunction Add-Type { throw 'no compiler' }\n${tell}\nSend-AssociationChange\nWrite-Output 'went on'`;
      const { status, stdout } = spawnSync(shell, ["-NoProfile", "-Command", run], { encoding: "utf8" });
      expect(tell).not.toBe("");
      expect(status).toBe(0);
      expect(stdout).toMatch(/Could not tell the Explorer about the change: no compiler\. Sign out of Windows and sign in again\.\S*\s+went on/);
    });

    it.each(SHELLS)("AT-LAUNCH-63 should list for -Remove the two keys of GRSMD, its values alone in the shared keys, and the files that GRSMD left, in %s (FR-L41, FR-L42)", { timeout: RUN_TIMEOUT }, (shell) => {
      const dir = registerIn("tools", []);
      const keyLines = [
        "Delete the key    HKCU:\\Software\\Classes\\GRSMD.Markdown",
        "Delete the key    HKCU:\\Software\\GRSMD",
        "Delete the value  HKCU:\\Software\\RegisteredApplications [GRSMD]",
        "Delete the value  HKCU:\\Software\\Classes\\.md\\OpenWithProgids [GRSMD.Markdown]",
        "Delete the value  HKCU:\\Software\\Classes\\.markdown\\OpenWithProgids [GRSMD.Markdown]",
      ];
      expect(plan(shell, dir, ["-Remove"])).toEqual({ status: 0, stderr: "", lines: [...keyLines, PLANNED] });
      const report = join(dir, "tmp", `grsmd-report-${RANDOM}.txt`);
      const copy = join(tempOf(dir), copyName(new Date()));
      for (const path of [programPathOf(dir), copy]) mkdirSync(dirname(path));
      for (const path of [programPathOf(dir), report, copy]) writeFileSync(path, "");
      expect(plan(shell, dir, ["-Remove"]).lines).toEqual([...keyLines, `Delete the program  ${programPathOf(dir)}`, `Delete the report  ${report}`, `Delete the temporary copy  ${copy}`, PLANNED]);
      expect([programPathOf(dir), report, copy].every((path) => existsSync(path))).toBe(true);
    });
  });
});

describe.skipIf(SHELLS.length === 0)("the command of a double-click with the program (FR-L39)", () => {
  let recorder: string;

  beforeAll(() => {
    const dir = buildFolder();
    const code = join(dir, "Recorder.cs");
    writeFileSync(code, "static class Recorder { static void Main(string[] args) { System.IO.File.WriteAllLines(System.Reflection.Assembly.GetExecutingAssembly().Location + \".txt\", args); } }");
    const build = compileHelper(dir, [code], "recorder.exe");
    expect(build).toMatchObject({ status: 0, stdout: "" });
    recorder = build.path;
  }, RUN_TIMEOUT);

  // Why: Windows puts the path of the file in the place of %1 and starts the command without a shell, so this test does the same with a program that only writes down what it got.
  it.each([
    ["spaces", "my tools", "my plan.md"],
    ["signs that a shell reads", "R&D it's (1) $x `n;", "50% %1 & it's $home `t [a-b]^!.md"],
    ["Japanese", "\u9053\u5177 \u56f3", "\u8a08\u753b\u3000\u8868.md"],
  ])("AT-LAUNCH-66a should hand the whole path of the page and of the file to the program (%s)", { timeout: RUN_TIMEOUT }, (_name, folder, file) => {
    const dir = registerIn(folder, WHOLE);
    mkdirSync(dirname(programPathOf(dir)));
    copyFileSync(recorder, programPathOf(dir));
    // Why: Windows PowerShell writes to a pipe in the code page of the PC, so the plan goes through a file with all letters.
    const planFile = join(dir, "plan.txt");
    powershell(dir, "[IO.File]::WriteAllLines($env:PLAN_FILE, [string[]](& $env:REGISTER -Plan))", { PLAN_FILE: planFile, REGISTER: join(dir, "Register-Grsmd.ps1"), PSExecutionPolicyPreference: "Bypass" });
    const command = /\\command \[\] = "([^"]+)" (.*)$/m.exec(readFileSync(planFile, "utf8").replaceAll("\r\n", "\n")) ?? [];
    expect(command[1]).toBe(programPathOf(dir));
    expect(spawnSync(command[1], [command[2].replace("%1", () => join(dir, file))], { windowsVerbatimArguments: true, argv0: `"${command[1]}"` }).status).toBe(0);
    expect(readFileSync(`${programPathOf(dir)}.txt`, "utf8").trimEnd().split("\r\n")).toEqual(["-GrsmdPath", join(dir, "GRSMD.html"), join(dir, file)]);
  });
});

// Why: These runs write and delete for real, but below a key of their own that no program reads. The Explorer and the Settings hear nothing.
describe.skipIf(SHELLS.length === 0)("a whole registration and its removal below a test key (FR-L39 to FR-L42, FR-L59, FR-L61, FR-L62, FR-L71)", () => {
  let testKeys: string[] = [];
  afterEach(() => {
    for (const key of testKeys) spawnSync("reg.exe", ["delete", key, "/f"], { stdio: "ignore" });
    expect(testKeys.map((key) => spawnSync("reg.exe", ["query", key], { stdio: "ignore" }).status)).toEqual(testKeys.map(() => 1));
    testKeys = [];
  });

  /** Summary: The function shall make a folder whose registration writes below a test key, with an answer that comes through a pipe. */
  function registration(files = WHOLE, change = (script: string) => script) {
    const name = `GRSMD-Test-${randomUUID()}`;
    let script = source.replaceAll("HKCU:\\Software\\", `HKCU:\\Software\\${name}\\`);
    script = replaceOnce(script, /^function Test-Terminal\b[\s\S]*?^}/m, "function Test-Terminal { return $true }");
    script = replaceOnce(script, /^ *Send-AssociationChange$/gm, "");
    script = replaceOnce(script, "    Start-Process $SettingsPage", "");
    script = change(script);
    // Why: A replacement that no longer matches would change the settings of whoever runs the tests.
    expect(script.split("HKCU:").length).toBe(source.split("HKCU:").length);
    expect(script.replaceAll(`HKCU:\\Software\\${name}\\`, "")).not.toMatch(/HKCU:|HKEY_CURRENT_USER\\|^ *Send-AssociationChange|Start-Process/m);
    testKeys.push(`HKCU\\Software\\${name}`);
    const dir = registerIn("my tools", files, script);
    const valueOf = (key: string, value: string) => {
      const { status, stdout } = spawnSync("reg.exe", ["query", `HKCU\\Software\\${name}\\${key}`, ...(value ? ["/v", value] : ["/ve"])], { encoding: "utf8" });
      return status === 0 ? (/REG_SZ *(.*?)\r?\n/.exec(stdout)?.[1] ?? "").trimStart() : null;
    };
    const lastKeys = () => spawnSync("reg.exe", ["query", `HKCU\\Software\\${name}`, "/s"], { encoding: "utf8" }).stdout;
    return { dir, valueOf, lastKeys, program: programPathOf(dir), command: () => valueOf("Classes\\GRSMD.Markdown\\shell\\open\\command", "") };
  }

  it.each(SHELLS)("AT-LAUNCH-83b should build and register the program after a yes only, ask once for one source, and use the program from the script too, in %s", { timeout: 2 * RUN_TIMEOUT }, async (shell) => {
    const { dir, valueOf, command, program } = registration();
    const folder = dirname(program);
    const [old, oldHelper, kept] = [`grsmd-${"0".repeat(64)}.exe`, `grsmd-save-helper-${"0".repeat(64)}.exe`, "grsmd-backup.exe"].map((name) => join(folder, name));
    mkdirSync(folder);
    for (const path of [old, oldHelper, kept]) writeFileSync(path, "");
    const question = `Build a small program on this PC? It opens .md files faster and lets Save write to your file without a dialog. It is made from Grsmd.cs by the C# compiler of Windows and is kept in ${folder}. Nothing is downloaded. [y/N] `;
    for (const input of ["n\n", "\n", ""]) {
      const refused = runScript(shell, dir, [], input);
      expect(refused).toMatchObject({ status: 0, stderr: "" });
      expect(refused.lines.join("\n")).toBe(`${question}${OFFERED}\n${REFUSED}`);
      expect(command()).toBe(scriptCommandOf(dir).replace(/system32/gi, "System32"));
      expect(valueOf("Classes\\GRSMD.Markdown\\DefaultIcon", "")).toBe(join(dir, "grsmd.ico"));
      expect([program, old, oldHelper, kept].map((path) => existsSync(path))).toEqual([false, true, true, true]);
    }
    const built = runScript(shell, dir, [], "y\n");
    expect(built).toMatchObject({ status: 0, stderr: "" });
    expect(built.lines.at(-1)).toBe(READY);
    expect(command()).toBe(programCommandOf(dir));
    for (const [key, value] of [["Classes\\GRSMD.Markdown\\DefaultIcon", ""], ["Classes\\GRSMD.Markdown\\Application", "ApplicationIcon"], ["GRSMD\\Capabilities", "ApplicationIcon"]]) expect(valueOf(key, value)).toBe(`${program},0`);
    expect(readdirSync(folder).sort()).toEqual([basename(program), basename(kept)].sort());

    const again = runScript(shell, dir);
    expect(again.lines.join("\n")).not.toContain("Build a small program");
    expect(again.lines.at(-1)).toBe(READY);
    writeFileSync(join(dir, "a.md"), "before");
    expect(run(shell, dir, ["a.md", "-NoStart", "-KeepSeconds", "1"])).toMatchObject({ status: 0, stderr: "" });
    expect(linkOf(readFileSync(join(tempOf(dir), copies(dir)[0]), "utf8"))).not.toBeNull();
    await expect.poll(() => copies(dir), { timeout: 10_000 }).toEqual([]);
  });

  it.each(SHELLS)("AT-LAUNCH-121 should hold the same account mutex through publication, registry changes and cleanup in %s", { timeout: 2 * RUN_TIMEOUT }, (shell) => {
    const checkTurn = `
& $env:GRSMD_TEST_SHELL -NoProfile -ExecutionPolicy Bypass -File $env:GRSMD_TEST_PROBE
if ($LASTEXITCODE -ne 0) { throw 'Another process could take the registration turn' }
`;
    const { dir, command, program } = registration(WHOLE, (script) => {
      for (const checkpoint of [
        "[System.IO.File]::Move($stage, $ProgramPath)",
        "foreach ($old in Get-BuiltFiles $program.Path) {",
        "foreach ($value in $sharedValues) { Remove-RegistryValue $value }",
        "\n        Remove-MadeFiles",
      ]) {
        script = replaceOnce(script, checkpoint, checkTurn + checkpoint);
      }
      return script;
    });
    const probe = join(dir, "Probe.ps1");
    writeFileSync(probe, `
$ErrorActionPreference = 'Stop'
$identity = [System.Security.Principal.WindowsIdentity]::GetCurrent()
try { $sid = $identity.User.Value } finally { $identity.Dispose() }
$turn = [System.Threading.Mutex]::new($false, "Global\\grsmd-registration-$sid")
try {
    if ($turn.WaitOne(0)) {
        $turn.ReleaseMutex()
        exit 1
    }
    exit 0
} finally {
    $turn.Dispose()
}
`);
    const env = { GRSMD_TEST_SHELL: shell, GRSMD_TEST_PROBE: probe };
    const old = join(dirname(program), `grsmd-${"0".repeat(64)}.exe`);
    mkdirSync(dirname(program));
    writeFileSync(old, "");
    expect(runScript(shell, dir, [], "y\n", env).lines.at(-1)).toBe(READY);
    expect(command()).toBe(programCommandOf(dir));
    expect([existsSync(program), existsSync(old)]).toEqual([true, false]);
    expect(runScript(shell, dir, ["-Remove"], "", env)).toEqual({ status: 0, stderr: "", lines: [REMOVED] });
    expect(command()).toBeNull();
    expect(existsSync(program)).toBe(false);
  });

  it.each(SHELLS)("AT-LAUNCH-83f should register the script and tell the reason when the program cannot be built, does not pass its check, or has a path that Windows changes, in %s", { timeout: 2 * RUN_TIMEOUT }, (shell) => {
    const cases: [string, (dir: string) => void, RegExp, string?][] = [
      ["compiler", (dir) => appendFileSync(join(dir, "Grsmd.cs"), "\r\n#error Test compiler rejection\r\n"), /^the C# compiler failed$/],
      ["check", (dir) => writeFileSync(join(dir, "Grsmd.cs"), "static class Bad { static int Main() { System.Console.Error.WriteLine(\"Grsmd: no port\"); return 1; } }"), /^no port$/],
      ["silent check", (dir) => writeFileSync(join(dir, "Grsmd.cs"), "static class Bad { static int Main() { return 3; } }"), /^the program did not pass its check$/],
      ["percent in program path", () => undefined, /^the path of the program has a % sign: .*50% local.*\.exe$/, "50% local"],
    ];
    for (const [name, arrange, reason, local = "local"] of cases) {
      const { dir, command } = registration();
      const localAppData = join(dir, local);
      const folder = join(localAppData, "grsmd-launcher");
      if (local !== "local") mkdirSync(folder, { recursive: true });
      arrange(dir);
      const failed = runScript(shell, dir, [], "y\n", { LOCALAPPDATA: localAppData });
      expect([failed.status, failed.stderr], name).toEqual([0, ""]);
      const line = failed.lines.join(" ").replace(/\u001b\[[\d;]*m/g, "").replace(/ +/g, " ");
      const told = line.slice(line.indexOf(FAILED_START) + FAILED_START.length, line.indexOf(FAILED_END));
      expect(told, name).toMatch(reason);
      expect(command(), name).toMatch(/Open-Grsmd\.ps1" "%1" -ErrorWindow$/);
      expect(readdirSync(folder), name).toEqual([]);
    }
  });

  it.each(SHELLS)("AT-LAUNCH-83h should delete a program that no longer passes its check, and ask again, in %s", { timeout: RUN_TIMEOUT }, (shell) => {
    const { dir, command, program } = registration();
    mkdirSync(dirname(program));
    writeFileSync(program, "not a program");
    expect(runScript(shell, dir, [], "n\n").lines.at(-1)).toBe(REFUSED);
    expect(existsSync(program)).toBe(false);
    expect(command()).toMatch(/Open-Grsmd\.ps1" "%1" -ErrorWindow$/);
  });

  it.each(SHELLS)("AT-LAUNCH-83i should neither ask nor run a program with administrator rights, and tell so, in %s", { timeout: RUN_TIMEOUT }, (shell) => {
    const { dir, command, program } = registration(WHOLE, (script) => replaceOnce(script, /^function Test-Elevated\b[\s\S]*?^}/m, "function Test-Elevated { return $true }"));
    mkdirSync(dirname(program));
    writeFileSync(program, "not a program");
    const { lines } = runScript(shell, dir, [], "y\n");
    expect(lines.join(" ").replace(/\u001b\[[\d;]*m/g, "")).toContain(`${FAILED_START}this window has administrator rights${FAILED_END}`);
    expect(lines.join(" ")).not.toContain("Build a small program");
    expect(readFileSync(program, "utf8")).toBe("not a program");
    expect(command()).toMatch(/Open-Grsmd\.ps1" "%1" -ErrorWindow$/);
  });

  it.each(SHELLS)("AT-LAUNCH-83g should take away all that this version and the earlier one registered and built, keep what is not ours, and tell what to do about a program in use, in %s", { timeout: 2 * RUN_TIMEOUT }, async (shell) => {
    const { dir, valueOf, lastKeys, program } = registration();
    expect(runScript(shell, dir, [], "y\n").lines.at(-1)).toBe(READY);
    const root = testKeys[0];
    for (const [key, name] of [["RegisteredApplications", "Other"], ["Classes\\.md\\OpenWithProgids", "Other.Markdown"]]) {
      expect(spawnSync("reg.exe", ["add", `${root}\\${key}`, "/v", name, "/d", "x", "/f"]).status).toBe(0);
    }
    const helper = join(dirname(program), `grsmd-save-helper-${"0".repeat(64)}.exe`);
    const unfinished = join(dirname(program), `.grsmd-build-${RANDOM}.exe`);
    const reports = [`grsmd-report-${RANDOM}.txt`, `grsmd-report-${RANDOM}.txt.part`].map((name) => join(dir, "tmp", name));
    const left = join(tempOf(dir), copyName(new Date(Date.now() + 600_000)));
    const others = ["grsmd-launch-notes.html", `${basename(left)}.bak`].map((name) => join(tempOf(dir), name));
    mkdirSync(tempOf(dir));
    for (const path of [helper, unfinished, ...reports, left, ...others]) writeFileSync(path, "");
    writeFileSync(join(dir, "a.md"), "before");
    const running = spawn(program, [join(dir, "a.md"), "-NoStart", "-KeepSeconds", "300", "-GrsmdPath", join(dir, "GRSMD.html")], { env: envOf(dir), windowsHide: true });
    const ended = once(running, "exit");
    try {
      await expect.poll(() => copies(dir).length, { timeout: 10_000 }).toBe(3);
      const first = runScript(shell, dir, ["-Remove"]);
      expect(first.status).toBe(0);
      expect(first.lines.join(" ").replace(/\u001b\[[\d;]*m/g, "").replace(/ +/g, " ")).toContain(". Close all GRSMD tabs, then run this command again.");
      expect(first.lines.at(-1)).toBe(REMOVED);
      expect([program, helper, unfinished, ...reports, left, ...others].map((path) => existsSync(path))).toEqual([true, false, false, false, false, false, true, true]);
    } finally {
      running.kill();
      await ended;
    }
    for (const path of others) rmSync(path);
    expect(copies(dir)).toHaveLength(1); // Why: The program that was ended could not delete its copy.
    expect(lastKeys()).not.toMatch(/GRSMD\.Markdown|\\GRSMD\\|Capabilities/);
    expect([valueOf("RegisteredApplications", "Other"), valueOf("Classes\\.md\\OpenWithProgids", "Other.Markdown")]).toEqual(["x", "x"]);
    expect(runScript(shell, dir, ["-Remove"])).toEqual({ status: 0, stderr: "", lines: [REMOVED] });
    expect([dirname(program), tempOf(dir)].map((path) => existsSync(path))).toEqual([false, false]);
  });

  it.each(SHELLS)("AT-LAUNCH-122 should keep the active report during removal and its plan in %s", { timeout: RUN_TIMEOUT }, (shell) => {
    const { dir } = registration(NEEDED);
    const launcher = join(dir, "Open-Grsmd.ps1");
    const tmp = join(dir, "tmp");
    const leftReports = [".txt", ".txt.part"].map((suffix) => join(tmp, `grsmd-report-${RANDOM}${suffix}`));
    for (const path of leftReports) writeFileSync(path, "");
    writeFileSync(join(dir, "a.md"), "before");

    let script = readFileSync(launcher, "utf8").replaceAll("\r\n", "\n");
    script = replaceOnce(script, /^function Test-Elevated\b[\s\S]*?^}/m, "function Test-Elevated { return $false }");
    script = replaceOnce(script, /^function Get-ProgramPath\b[\s\S]*?^}/m, "function Get-ProgramPath { return 'stand-in.exe' }");
    // Why: The stand-in lets the removal run after publication and before the launcher can read the report.
    script = replaceOnce(script, /^ *\$program = Start-Process -FilePath \$ProgramPath .*$/m, `
    [IO.File]::WriteAllLines($reportPath, [string[]]@('output Program report'))
    [IO.File]::WriteAllText("$reportPath.part", 'unfinished report')
    [IO.File]::WriteAllText((Join-Path $PSScriptRoot 'report-id.txt'), $reportId)
    $register = Join-Path $PSScriptRoot 'Register-Grsmd.ps1'
    [string[]]$removalPlan = & $register -Remove -Plan
    [IO.File]::WriteAllLines((Join-Path $PSScriptRoot 'plan.txt'), $removalPlan)
    & $register -Remove | Out-Null
    $program = [pscustomobject]@{ HasExited = $true }
    $program | Add-Member -MemberType ScriptMethod -Name Dispose -Value {}
`);
    writeFileSync(launcher, script);

    expect(run(shell, dir, ["a.md", "-NoStart", "-KeepSeconds", "0"])).toEqual({ status: 0, stdout: "Program report", stderr: "" });
    const plannedReports = readFileSync(join(dir, "plan.txt"), "utf8").split(/\r?\n/).filter((line) => line.startsWith("Delete the report"));
    expect(plannedReports.sort()).toEqual(leftReports.map((path) => `Delete the report  ${path}`).sort());
    expect(leftReports.map((path) => existsSync(path))).toEqual([false, false]);
    const reportId = readFileSync(join(dir, "report-id.txt"), "utf8");
    const active = join(tmp, `grsmd-report-${reportId}.txt`);
    expect(existsSync(active)).toBe(false);
    expect(readFileSync(`${active}.part`, "utf8")).toBe("unfinished report");
    expect(runScript(shell, dir, ["-Remove"])).toEqual({ status: 0, stderr: "", lines: [REMOVED] });
    expect(existsSync(`${active}.part`)).toBe(false);
  });

  it.each(SHELLS)("AT-LAUNCH-83j should take the logo of an earlier registration away where there is no logo now, in %s", { timeout: RUN_TIMEOUT }, (shell) => {
    const { dir, valueOf } = registration(NEEDED);
    writeFileSync(join(dir, "grsmd.ico"), "");
    const icon = () => valueOf("Classes\\GRSMD.Markdown\\DefaultIcon", "");
    expect(runScript(shell, dir).lines).toEqual([OFFERED]);
    expect(icon()).toBe(join(dir, "grsmd.ico"));
    rmSync(join(dir, "grsmd.ico"));
    expect(runScript(shell, dir).status).toBe(0);
    expect(icon()).not.toBe(join(dir, "grsmd.ico"));
    expect(valueOf("GRSMD\\Capabilities", "ApplicationIcon")).toBeNull();
    expect(valueOf("GRSMD\\Capabilities", "ApplicationName")).toBe("GRSMD");
  });
});

describe.skipIf(SHELLS.length === 0)("the parts of the registration (spec 5.3)", () => {
  it.each(SHELLS)("AT-LAUNCH-83 should build nothing when the input is redirected, in %s (FR-L62)", { timeout: RUN_TIMEOUT }, (shell) => {
    const dir = registerIn("tools", WHOLE);
    const { status, stdout } = spawnSync(shell, ["-NoProfile", "-Command", `${partsOf("Test-Terminal")}\nTest-Terminal`], { env: envOf(dir), input: "y\n", encoding: "utf8", timeout: 20_000 });
    expect([status, stdout.trim()]).toEqual([0, "False"]);
    const asked = replaceOnce(source, /^function Initialize-Program\b[\s\S]*?^}/m, `${partsOf("Initialize-Program")}\n$answer = Initialize-Program $PSScriptRoot\nWrite-Output "path=$($answer.Path) line=$($answer.Line)"\nexit 0`);
    // Why: The functions after Initialize-Program are not there yet at this line, so they come first.
    writeFileSync(join(dir, "Register-Grsmd.ps1"), asked.replace(/^function Initialize-Program\b/m, `${partsOf("Test-InstalledProgram", "Test-Elevated")}\nfunction Initialize-Program`));
    expect(runScript(shell, dir, [], "y\n").lines).toEqual(["path= line="]);
    expect(readdirSync(join(dir, "local"))).not.toContain("grsmd-launcher");
  });

  it.each(SHELLS)("AT-LAUNCH-83a should accept only y or yes as consent in %s", { timeout: RUN_TIMEOUT }, (shell) => {
    const dir = registerIn("consent", []);
    const { status, stdout, stderr } = spawnSync(shell, ["-NoProfile", "-Command",
      `${partsOf("Test-Consent")}\nforeach ($answer in 'y', 'Y', 'yes', 'YeS', '', 'n', 'yep', ' y') { Test-Consent $answer }`,
    ], { env: envOf(dir), encoding: "utf8", timeout: 20_000 });
    expect([status, stderr]).toEqual([0, ""]);
    expect(stdout.trim().split(/\r?\n/)).toEqual(["True", "True", "True", "True", "False", "False", "False", "False"]);
  });

  it("AT-LAUNCH-83c should find the Windows compiler after WINDIR is changed", () => {
    const dir = buildFolder();
    const find = partsOf("Find-FrameworkCompiler");
    const [windows, compiler] = powershell(dir, `
${find}
$env:WINDIR = $env:TEMP
[Environment]::GetFolderPath('Windows')
Find-FrameworkCompiler
`).split(/\r?\n/);
    const frameworks = ["Framework64", "Framework"].map((name) => join(windows, "Microsoft.NET", name, "v4.0.30319", "csc.exe"));
    expect(compiler).toBe(frameworks.find((path) => existsSync(path)));
    expect(compiler).toBeDefined();
  }, 20_000);

  it("AT-LAUNCH-83e should leave no build files when the source changes after the consent", () => {
    const dir = registerIn("tools", WHOLE);
    const message = powershell(dir, `
${partsOf("Find-FrameworkCompiler", "Get-ProgramPath", "Assert-ProgramWorks", "Build-Program")}
$path = Get-ProgramPath $env:GRSMD_TEST_FOLDER
[IO.File]::AppendAllText((Join-Path $env:GRSMD_TEST_FOLDER 'Grsmd.cs'), ' ')
try { Build-Program $env:GRSMD_TEST_FOLDER $path } catch { $_.Exception.GetBaseException().Message; return }
throw 'Build-Program returned after the expected failure'
`, { GRSMD_TEST_FOLDER: dir });
    expect(message).toBe("the source of the program changed");
    expect(readdirSync(join(dir, "local", "grsmd-launcher"))).toEqual([]);
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-83d should pass its own check without a word, a copy or a window (FR-L71)", () => {
    const dir = buildFolder();
    const { status, stdout, stderr } = spawnSync(builtHelper().path, ["-SelfCheck"], { env: envOf(dir), encoding: "utf8", timeout: 20_000, windowsHide: true });
    expect([status, stdout, stderr]).toEqual([0, "", ""]);
    expect(readdirSync(join(dir, "tmp"))).toEqual([]);
  }, RUN_TIMEOUT);
});
