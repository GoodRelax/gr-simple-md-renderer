// @vitest-environment node
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { COPY_NAME, PROGRAM_NAME, RUN_TIMEOUT, SHELLS, copies, copyName, envOf, run, setUp, tempOf, useLauncherFolder } from "./helpers/launcherRuns.ts";

type RegistryEntry = { key: string; name: string; text: string | string[] };
type BrowserStart = { filePath: string; arguments: string[]; copyPath: string };

const htmlUserChoice = (text: string): RegistryEntry => ({
  key: "User\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\.html\\UserChoice",
  name: "ProgId",
  text,
});
const htmlClass = (text: string): RegistryEntry => ({ key: "Classes\\.html", name: "", text });
const openCommand = (progId: string, text: string): RegistryEntry => ({
  key: `Classes\\${progId}\\shell\\open\\command`,
  name: "",
  text,
});
const appPath = (scope: "User" | "Machine", name: string, text: RegistryEntry["text"]): RegistryEntry => ({
  key: `${scope}\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${name}`,
  name: "",
  text,
});

useLauncherFolder();

function setUpLaunch() {
  const plainDir = setUp();
  const dir = `${plainDir} launch \u65e5\u672c`;
  renameSync(plainDir, dir);
  writeFileSync(join(dir, "a.md"), "# A\n");
  return dir;
}

function grsmdAssociations(dir: string) {
  const system = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
  const script = join(dir, "Open-Grsmd.ps1");
  const program = join(dir, PROGRAM_NAME);
  const opener = join(dir, "GRSMD.exe");
  return {
    script: [
      htmlUserChoice("GRSMD.Markdown"),
      openCommand("GRSMD.Markdown", `"${join(system, "conhost.exe")}" --headless "${join(system, "WindowsPowerShell", "v1.0", "powershell.exe")}" -NoProfile -ExecutionPolicy Bypass -File "${script}" "%1" -ErrorWindow`),
    ],
    program: [
      htmlClass("GRSMD.Markdown"),
      openCommand("GRSMD.Markdown", `"${program}" -GrsmdPath "${join(dir, "GRSMD.html")}" "%1"`),
    ],
    opener: [
      htmlUserChoice("Applications\\GRSMD.exe"),
      openCommand("Applications\\GRSMD.exe", `"${opener}" "%1"`),
    ],
  };
}

function runWithAssociation(shell: string, dir: string, entries: RegistryEntry[], unreadableKey = "", target = "a.md") {
  const scriptPath = join(dir, "Open-Grsmd.ps1");
  const log = join(dir, "browser-starts.jsonl");
  const registryRoot = `Software\\GRSMD-Test-${randomUUID()}`;
  const redirectedRoot = `HKCU:\\${registryRoot}\\`;
  const source = readFileSync(scriptPath, "utf8");
  const isolated = source.replaceAll("HKCU:", `${redirectedRoot}User`)
    .replaceAll("HKLM:", `${redirectedRoot}Machine`)
    .replaceAll("Registry::HKEY_CLASSES_ROOT", `${redirectedRoot}Classes`);
  expect(isolated.replaceAll(redirectedRoot, "")).not.toMatch(/HKCU:|HKLM:|HKEY_CLASSES_ROOT/);
  const launchFixture = String.raw`$ErrorActionPreference = 'Stop'
foreach ($entry in (ConvertFrom-Json -InputObject $env:GRSMD_TEST_REGISTRY).entries) {
    $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey("$env:GRSMD_TEST_REGISTRY_ROOT\$($entry.key)")
    try {
        if ($entry.text -is [string]) { $key.SetValue($entry.name, $entry.text) }
        else { $key.SetValue($entry.name, [string[]]$entry.text, [Microsoft.Win32.RegistryValueKind]::MultiString) }
    } finally { $key.Dispose() }
}
function Get-Item {
    [CmdletBinding()]
    param([string]$LiteralPath, [switch]$Force)
    if ($LiteralPath -eq $env:GRSMD_TEST_UNREADABLE_KEY) {
        throw [System.UnauthorizedAccessException]::new('The fixture denied this registry read.')
    }
    Microsoft.PowerShell.Management\Get-Item @PSBoundParameters
}
function Start-Process {
    param([string]$FilePath, [string[]]$ArgumentList = @())
    $folder = Join-Path $env:TEMP 'grsmd-launcher'
    $copy = Get-ChildItem -LiteralPath $folder -Filter '*.html' -File
    $start = @{ filePath = $FilePath; arguments = $ArgumentList; copyPath = $copy.FullName }
    [IO.File]::AppendAllText($env:GRSMD_TEST_BROWSER_LOG, (($start | ConvertTo-Json -Compress) + [Environment]::NewLine))
}
function Start-Sleep([int]$Seconds) { }
`;
  const instrumented = isolated.replace("$ErrorActionPreference = 'Stop'", () => launchFixture);
  expect(instrumented).not.toBe(isolated);
  writeFileSync(scriptPath, instrumented);
  const env = {
    ...envOf(dir),
    GRSMD_TEST_REGISTRY_ROOT: registryRoot,
    GRSMD_TEST_REGISTRY: JSON.stringify({ entries }),
    GRSMD_TEST_UNREADABLE_KEY: unreadableKey ? `${redirectedRoot}${unreadableKey}` : "",
    GRSMD_TEST_BROWSER_LOG: log,
  };
  try {
    const result = run(shell, dir, [target, "-KeepSeconds", "5"], dir, RUN_TIMEOUT, env);
    const starts: BrowserStart[] = existsSync(log)
      ? readFileSync(log, "utf8").trim().split(/\r?\n/).map((line) => JSON.parse(line))
      : [];
    return { result, starts };
  } finally {
    const key = `HKCU\\${registryRoot}`;
    spawnSync("reg.exe", ["delete", key, "/f"], { stdio: "ignore", windowsHide: true });
    expect(spawnSync("reg.exe", ["query", key], { stdio: "ignore", windowsHide: true }).status).toBe(1);
  }
}

describe.skipIf(SHELLS.length === 0).each(SHELLS)("the script browser selection under %s", (shell) => {
  it.each(["browser", "missing", "unknown"] as const)("AT-LAUNCH-138 should use the shell's HTML action for the %s association", { timeout: RUN_TIMEOUT }, (association) => {
    const dir = setUpLaunch();
    const browserId = "Applications\\browser.exe";
    const legacy = grsmdAssociations(dir).program;
    const entries = {
      browser: [...legacy, htmlUserChoice(browserId), openCommand(browserId, `"${join(dir, "browser.exe")}" "%1"`)],
      missing: [],
      unknown: [...legacy, htmlUserChoice("Unknown.HTML")],
    };
    const { result, starts } = runWithAssociation(shell, dir, entries[association]);
    expect(result).toMatchObject({ status: 0, stderr: "" });
    expect(starts).toHaveLength(1);
    const [start] = starts;
    expect(start.filePath).toBe(start.copyPath);
    expect(start.arguments).toEqual([]);
    expect(dirname(start.copyPath)).toBe(tempOf(dir));
    expect(basename(start.copyPath)).toMatch(COPY_NAME);
    expect(copies(dir)).toEqual([]);
  });

  it.each([
    { form: "script", browser: "msedge.exe" },
    { form: "program", browser: "chrome.exe" },
    { form: "opener", browser: "firefox.exe" },
  ] as const)("AT-LAUNCH-138a should start the first installed browser for the $form association", { timeout: RUN_TIMEOUT }, ({ form, browser }) => {
    const dir = setUpLaunch();
    const names = ["msedge.exe", "chrome.exe", "firefox.exe"];
    const entries = grsmdAssociations(dir)[form];
    for (const name of names.slice(names.indexOf(browser))) {
      const path = join(dir, name);
      writeFileSync(path, "");
      entries.push(appPath(name === "chrome.exe" ? "Machine" : "User", name, `"${path}"`));
    }
    const { result, starts } = runWithAssociation(shell, dir, entries);
    expect(result).toMatchObject({ status: 0, stderr: "" });
    expect(starts).toHaveLength(1);
    const [start] = starts;
    expect(start.filePath).toBe(join(dir, browser));
    expect(start.arguments).toHaveLength(1);
    const [argument] = start.arguments;
    expect(argument).toMatch(/^"file:\/\/[^"]+"$/);
    expect(argument).toContain("%20launch%20%E6%97%A5%E6%9C%AC");
    expect(fileURLToPath(argument.slice(1, -1))).toBe(start.copyPath);
    expect(copies(dir)).toEqual([]);
  });

  it.each([
    { scope: "Machine", browser: "msedge.exe", entryType: "unreadable" },
    { scope: "User", browser: "chrome.exe", entryType: "unreadable" },
    { scope: "User", browser: "chrome.exe", entryType: "multi-string" },
  ] as const)("AT-LAUNCH-138b should use $browser from the $scope registry when the first Edge entry is $entryType", { timeout: RUN_TIMEOUT }, ({ scope, browser, entryType }) => {
    const dir = setUpLaunch();
    const userEdge = join(dir, "edge-user.exe");
    const browserPath = join(dir, browser);
    writeFileSync(userEdge, "");
    writeFileSync(browserPath, "");
    const edgeEntry = appPath("User", "msedge.exe", entryType === "multi-string" ? [userEdge] : userEdge);
    const entries = [...grsmdAssociations(dir).opener, edgeEntry, appPath(scope, browser, browserPath)];
    const unreadableKey = entryType === "unreadable" ? edgeEntry.key : "";
    const { result, starts } = runWithAssociation(shell, dir, entries, unreadableKey);
    expect(result).toMatchObject({ status: 0, stderr: "" });
    expect(starts).toHaveLength(1);
    expect(starts[0].filePath).toBe(browserPath);
  });

  it("AT-LAUNCH-139a should start a named browser when the target is a temporary copy", { timeout: RUN_TIMEOUT }, () => {
    const dir = setUpLaunch();
    const target = copyName(new Date());
    writeFileSync(join(dir, target), "# A\n");
    const edge = join(dir, "msedge.exe");
    writeFileSync(edge, "");
    const { result, starts } = runWithAssociation(shell, dir, [appPath("User", "msedge.exe", edge)], "", target);
    expect(result).toMatchObject({ status: 0, stderr: "" });
    expect(starts.map(({ filePath }) => filePath)).toEqual([edge]);
  });

  it("AT-LAUNCH-138c should report LMSG-19 without starting a process when the only readable browser entry points to GRSMD", { timeout: RUN_TIMEOUT }, () => {
    const dir = setUpLaunch();
    const opener = join(dir, "GRSMD.exe");
    writeFileSync(opener, "");
    const userEdge = appPath("User", "msedge.exe", join(dir, "edge-user.exe"));
    const entries = [...grsmdAssociations(dir).opener, userEdge, appPath("Machine", "msedge.exe", opener)];
    const { result, starts } = runWithAssociation(shell, dir, entries, userEdge.key);
    expect(result).toEqual({
      status: 1,
      stdout: "",
      stderr: "Open-Grsmd: Could not start the browser: GRSMD is the default app for HTML and Edge, Chrome and Firefox were not found. Choose a default browser in the Windows Settings, then try again.",
    });
    expect(starts).toEqual([]);
    expect(existsSync(tempOf(dir))).toBe(false);
  });
});
