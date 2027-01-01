import { it, expect, beforeAll, afterAll } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import type { IncomingHttpHeaders, IncomingMessage } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { LAUNCH_SLOT } from "../../../vite.config.js";
import { CONFIG } from "../../js/config.ts";
import { LAUNCH_BLOCK_ID } from "../../js/earlyInput.ts";

// Why: Each run copies the script (launcher/Open-Grsmd.ps1) into its own temporary folder with a small GRSMD.html and runs it with -NoStart (no browser, no clipboard) under Windows PowerShell 5.1 and, when installed, PowerShell 7.
// Why: The launcher writes its copy under the user's temporary folder (PL-14), so each run gets TEMP and TMP of its own test folder and the real one is never touched.

export const SCRIPT = join(process.cwd(), "launcher", "Open-Grsmd.ps1");
export const REGISTER = join(dirname(SCRIPT), "Register-Grsmd.ps1");
export const PROGRAM_SOURCE = join(dirname(SCRIPT), "Grsmd.cs");
export const PROGRAM_ICON = join(dirname(SCRIPT), "grsmd.ico");
/** Why: The hoisted fingerprint gives the name that the launcher looks for. */
export const PROGRAM_NAME = `grsmd-${fingerprint(Buffer.concat([readFileSync(PROGRAM_SOURCE), readFileSync(PROGRAM_ICON)]))}.exe`;
export const CSP_RULE = "connect-src https://www.plantuml.com";
export const MAX_BYTES = CONFIG.fileDrop.maxBytes; // Why: The launcher's limit is GRSMD's (AT-LAUNCH-04).
export const RUN_TIMEOUT = 60_000;
export const COPY_NAME = /^grsmd-launch-\d{8}T\d{6}Z-[0-9a-f]{32}\.html$/;
export const RANDOM = "0123456789abcdef0123456789abcdef";

/** Summary: The function shall give the PowerShell programs on this machine (Windows only). */
export function shells() {
  if (process.platform !== "win32") return [];
  return ["powershell.exe", "pwsh.exe"].filter(
    (exe) => spawnSync(exe, ["-NoProfile", "-Command", "exit 0"], { stdio: "ignore" }).status === 0,
  );
}
export const SHELLS = shells();

/** Why: This small GRSMD build has the slot in <head> and "</head>" again in a script. */
export const GRSMD = `<!doctype html><html><head><meta charset="UTF-8">\n${LAUNCH_SLOT}\n</head><body><script>var s = "</head>";</script></body></html>`;

let root: string;
let compiledHelper: ReturnType<typeof compileHelper>;
let compiledStandIn: ReturnType<typeof compileHelper>;

/** Summary: The function shall make the folder of the test file before its tests, and remove it after them. */
export function useLauncherFolder() {
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "grsmd-launcher-"));
  });
  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });
}

/** Summary: The function shall do what useLauncherFolder does, compile the program once for the test file, and end every program of the file after the tests. */
export function useSaveHelper() {
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "grsmd-launcher-"));
    if (SHELLS.length === 0) return;
    const dir = buildFolder();
    compiledHelper = compileHelper(dir, [PROGRAM_SOURCE], PROGRAM_NAME, [`/win32icon:${PROGRAM_ICON}`]);
    const standIn = join(dir, "StandIn.cs");
    writeFileSync(standIn, [
      "static class StandIn { static void Main() { System.Threading.Thread.Sleep(60000); } }",
    ].join("\n"));
    compiledStandIn = compileHelper(dir, [standIn], "stand-in.exe");
  }, RUN_TIMEOUT);
  afterAll(() => {
    try {
      if (SHELLS.length > 0) endHelpers();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, RUN_TIMEOUT);
}

/** Summary: The function shall make a folder for a program that a test compiles. */
export function buildFolder() {
  const dir = mkdtempSync(join(root, "build-"));
  mkdirSync(join(dir, "tmp"));
  mkdirSync(join(dir, "local"));
  return dir;
}

export const builtHelper = () => compiledHelper;

/** Why: One question for all helpers of the file takes a second, and one after each test took a third of the time of the tests. */
function endHelpers() {
  const script = `
$ErrorActionPreference = 'Stop'
$filter = "Name LIKE 'grsmd-%.exe' OR Name = 'GRSMD.exe'"
$ours = { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($env:GRSMD_TEST_ROOT, [StringComparison]::OrdinalIgnoreCase) }
Get-CimInstance Win32_Process -Filter $filter | Where-Object $ours | ForEach-Object {
    $process = Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue
    if ($process) {
        try { $process.Kill() } catch { if (-not $process.HasExited) { throw } }
        if (-not $process.WaitForExit(5000)) { throw 'The test helper is still running' }
    }
}
@(Get-CimInstance Win32_Process -Filter $filter | Where-Object $ours).Count`;
  const { status, stdout, stderr, error } = spawnSync(SHELLS[0], ["-NoProfile", "-Command", script], {
    env: { ...envOf(dirname(compiledHelper.path)), GRSMD_TEST_ROOT: root + "\\\\".slice(0, 1) }, encoding: "utf8", timeout: 30_000,
  });
  expect({ status, stdout: stdout.trim(), stderr, error }).toEqual({ status: 0, stdout: "0", stderr: "", error: undefined });
}

/** Summary: The function shall make a folder with the launcher and (unless grsmd is null) GRSMD.html. */
export function setUp(grsmd: string | null = GRSMD) {
  const dir = mkdtempSync(join(root, "run-"));
  copyFileSync(SCRIPT, join(dir, "Open-Grsmd.ps1"));
  if (grsmd !== null) writeFileSync(join(dir, "GRSMD.html"), grsmd);
  mkdirSync(join(dir, "tmp"));
  mkdirSync(join(dir, "local"));
  return dir;
}

export function envOf(dir: string) {
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(TEMP|TMP|LOCALAPPDATA)$/i.test(name)));
  return { ...inherited, TEMP: join(dir, "tmp"), TMP: join(dir, "tmp"), LOCALAPPDATA: join(dir, "local") };
}

export function openerPathOf(dir: string) {
  return join(envOf(dir).LOCALAPPDATA, "grsmd-launcher", "GRSMD.exe");
}

export function isolatedRegistrationScript(source: string, name: string) {
  const prefix = `HKCU:\\Software\\${name}\\`;
  const script = source.replaceAll("HKCU:\\Software\\", prefix)
    .replace(/^function Test-Terminal\b[\s\S]*?^}/m, "function Test-Terminal { return $true }")
    .replace(/^ *Send-AssociationChange$/gm, "")
    .replace("    Start-Process $SettingsPage", "");
  expect(script).toContain("function Test-Terminal { return $true }");
  expect(script.split("HKCU:")).toHaveLength(source.split("HKCU:").length);
  expect(script.replaceAll(prefix, "")).not.toMatch(/HKCU:|HKEY_CURRENT_USER\\|^ *Send-AssociationChange|Start-Process/m);
  return script;
}

export function useOpenWithRegistration() {
  const keys: string[] = [];
  afterAll(() => {
    for (const key of keys) {
      spawnSync("reg.exe", ["delete", key, "/f"], { stdio: "ignore", windowsHide: true });
      expect(spawnSync("reg.exe", ["query", key], { stdio: "ignore", windowsHide: true }).status).toBe(1);
    }
  });

  return (shell: string) => {
    const dir = setUp(LINKED_BUILD);
    const name = `GRSMD-Test-${randomUUID()}`;
    const rootKey = `Software\\${name}`;
    const appKey = `HKCU\\${rootKey}\\GRSMD`;
    keys.push(`HKCU\\${rootKey}`);
    const script = isolatedRegistrationScript(readFileSync(REGISTER, "utf8").replaceAll("\r\n", "\n"), name);
    const source = readFileSync(PROGRAM_SOURCE, "utf8").replaceAll("\r\n", "\n");
    const replacements: [string | RegExp, string][] = [
      ['@"Software\\GRSMD"', `@"${rootKey}\\GRSMD"`],
      ['NativeMethods.MessageBox(IntPtr.Zero, message, "GRSMD", ErrorIconInFront);',
        '{ GC.KeepAlive(ErrorIconInFront); File.WriteAllText(Path.Combine(Path.GetTempPath(), "window.txt"), message); }'],
      ["try { using (Process.Start(start)) { } }", `try
        {
            string record = Path.Combine(Path.GetTempPath(), "browser.txt");
            File.WriteAllLines(record + ".part", new[] { start.FileName, Assembly.GetExecutingAssembly().Location });
            File.Move(record + ".part", record);
        }`],
      [/\[DllImport\("shlwapi.dll", CharSet = CharSet.Unicode\)\]\n    internal static extern int AssocQueryString\([\s\S]*?\);/,
        `internal static int AssocQueryString(uint flags, uint field, string association, string verb, StringBuilder value, ref uint length)
    {
        string told = Environment.GetEnvironmentVariable(field == 1 ? "GRSMD_TEST_HTML_COMMAND" : "GRSMD_TEST_HTML_APP");
        if (verb != null || association != ".html" || (field != 1 && field != 2) || told == null) return 1;
        uint required = (uint)told.Length + 1;
        if (length < required) { length = required; return unchecked((int)0x80004003); }
        value.Append(told);
        return 0;
    }`],
      ["string location = ReadLocation();", 'string location = Environment.GetEnvironmentVariable("GRSMD_TEST_STALE_PAIR") ?? ReadLocation();'],
      ["NativeMethods.CloseHandle(child.Process);",
        'NativeMethods.CloseHandle(child.Process);\n        File.AppendAllLines(Path.Combine(Path.GetTempPath(), "forwarded.txt"), new[] { executable });'],
      ["OpenWithOpener.ForwardFile(order.TargetPath, isElevated);",
        'OpenWithOpener.ForwardFile(Environment.GetEnvironmentVariable("GRSMD_TEST_FORWARD_TARGET") ?? order.TargetPath, isElevated);'],
      ["if (LaunchOrder.IsSelfCheck(args)) return CheckSelf();", `if (LaunchOrder.IsSelfCheck(args)) return CheckSelf();
        string argsLog = Environment.GetEnvironmentVariable("GRSMD_TEST_ARGS_LOG");
        if (argsLog != null && args.Length > 1)
        {
            File.WriteAllText(argsLog, Assembly.GetExecutingAssembly().Location + "\\n" + string.Join("\\n", args));
            if (Environment.GetEnvironmentVariable("GRSMD_TEST_FORWARD_TARGET") != null) return 0;
        }`],
      [/private static string ReadNamedBrowserPath\(string program\)\n    \{[\s\S]*?\n    }/,
        'private static string ReadNamedBrowserPath(string program) { string path = Path.Combine(Path.GetTempPath(), program); return File.Exists(path) ? path : null; }'],
      ["bool isElevated = CheckIsElevated();", 'bool isElevated = CheckIsElevated() || Environment.GetEnvironmentVariable("GRSMD_TEST_ELEVATED") == "1";'],
      ["private const int DefaultKeepSeconds = 30;", "private const int DefaultKeepSeconds = 5;"],
    ];
    const testSource = replacements.reduce((text, [part, replacement]) => {
      const next = text.replace(part, () => replacement);
      expect(next, String(part)).not.toBe(text);
      return next;
    }, source);
    const opener = openerPathOf(dir);
    const register = (folder = dir, revision = "") => {
      const version = testSource + revision;
      const page = join(folder, "GRSMD.html");
      writeFileSync(page, LINKED_BUILD);
      writeFileSync(join(folder, "Grsmd.cs"), version);
      writeFileSync(join(folder, "Register-Grsmd.ps1"), script);
      copyFileSync(PROGRAM_ICON, join(folder, "grsmd.ico"));
      copyFileSync(SCRIPT, join(folder, "Open-Grsmd.ps1"));
      const result = spawnSync(shell, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(folder, "Register-Grsmd.ps1")], {
        env: envOf(dir), input: "y\n", encoding: "utf8", timeout: RUN_TIMEOUT, windowsHide: true,
      });
      expect(result).toMatchObject({ status: 0, stderr: "" });
      expect(result.stdout).toContain("For other file types, choose ");
      const id = fingerprint(Buffer.concat([Buffer.from(version), readFileSync(PROGRAM_ICON)]));
      return { page, program: join(dirname(opener), `grsmd-${id}.exe`), location: `${id}|${page}` };
    };
    const setLocation = (value: string | null, kind = "REG_SZ") => {
      const args = value === null ? ["delete", appKey, "/v", "OpenWithLaunch", "/f"]
        : ["add", appKey, "/v", "OpenWithLaunch", "/t", kind, "/d", value, "/f"];
      expect(spawnSync("reg.exe", args, { windowsHide: true }).status).toBe(0);
    };
    const takeCopy = async (target: string, extraEnv: Record<string, string> = {}) => {
      const before = new Set(copies(dir));
      const browser = join(envOf(dir).TEMP, "browser.txt");
      rmSync(browser, { force: true });
      const result = await runProgram(dir, [target], { grsmdPath: null, program: opener, env: { ...envOf(dir), ...extraEnv } });
      expect(result.stderr).toBe("");
      expect(await result.ended).toBe(0);
      await expect.poll(() => existsSync(browser), { timeout: 10_000 }).toBe(true);
      const [copy] = copies(dir).filter((name) => !before.has(name));
      const [browserPath, program] = readFileSync(browser, "utf8").trimEnd().split(/\r?\n/);
      return { text: readFileSync(join(tempOf(dir), copy), "utf8"), browser: browserPath, program };
    };
    return { dir, opener, register, setLocation, takeCopy };
  };
}

export function fingerprint(bytes: Buffer) {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Summary: The function shall give the place where the launcher looks for the program. */
export function programPathOf(dir: string) {
  return join(dir, "local", "grsmd-launcher", PROGRAM_NAME);
}

export function compileHelper(dir: string, sources: string[], name: string, options: string[] = []) {
  const framework = ["Framework64", "Framework"]
    .map((platform) => join(process.env.WINDIR ?? "", "Microsoft.NET", platform, "v4.0.30319"))
    .find((folder) => existsSync(join(folder, "csc.exe")));
  if (framework === undefined) throw new Error("Windows C# compiler was not found");
  const path = join(dir, name);
  const references = ["mscorlib.dll", "System.dll", "System.Core.dll"].map((dll) => `/reference:${join(framework, dll)}`);
  const { status, stdout, stderr, error } = spawnSync(join(framework, "csc.exe"), [
    "/nologo", "/noconfig", "/nostdlib+", "/target:winexe", "/optimize+", "/debug-", "/warn:4", "/platform:anycpu",
    ...references, ...options, `/out:${path}`, ...sources,
  ], { cwd: dir, env: envOf(dir), encoding: "utf8", timeout: RUN_TIMEOUT });
  return { path, status, stdout, stderr, error };
}

export function compileHelperChecks() {
  const build = compileHelper(buildFolder(), [PROGRAM_SOURCE, join(process.cwd(), "src/__tests__/helpers/HelperChecks.cs")], "checks.exe", ["/main:HelperChecks"]);
  expect(build).toMatchObject({ status: 0, stdout: "", stderr: "" });
  return build.path;
}

export function runHelperCheck(checks: string, dir: string, args: string[], timeoutMs = 10_000) {
  const { status, stdout, stderr, error } = spawnSync(checks, args, {
    cwd: dir, env: envOf(dir), encoding: "utf8", timeout: timeoutMs, windowsHide: true,
  });
  expect({ status, stderr, error }).toEqual({ status: 0, stderr: "", error: undefined });
  return stdout.trim();
}

/** Summary: The function shall give the launcher's folder for its copies, under that TEMP. */
export function tempOf(dir: string) {
  return join(dir, "tmp", "grsmd-launcher");
}

/** Summary: The function shall run the launcher to its end. */
export function run(shell: string, dir: string, args: string[], cwd = dir, timeout = RUN_TIMEOUT, env = envOf(dir)) {
  const result = spawnSync(shell, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(dir, "Open-Grsmd.ps1"), ...args], {
    cwd,
    env,
    encoding: "utf8",
    timeout,
  });
  if (result.error) throw result.error;
  return { status: result.status, stdout: result.stdout.trim(), stderr: result.stderr.trim() };
}

/** Summary: The function shall give the files in the launcher's temp folder. */
export function copies(dir: string) {
  const temp = tempOf(dir);
  return existsSync(temp) ? readdirSync(temp).filter((n) => n.endsWith(".html")) : [];
}

/** Summary: The function shall give the path of the personal help the launcher writes next to itself (PL-16 to PL-18). */
export function helpOf(dir: string) {
  return join(dir, "grsmd-launcher-personal-help.md");
}

export const INVALID_HELP_PATHS = [
  "C:\\NUL\\grsmd-launcher",
  "C:\\con.txt\\grsmd-launcher",
  "C:\\COM\u00b9\\grsmd-launcher",
  "C:\\notes.\\grsmd-launcher",
  "C:\\notes \\grsmd-launcher",
  "C:\\..\\grsmd-launcher",
  "C:\\\\grsmd-launcher",
  "C:/notes/grsmd-launcher",
  "C:\\notes\\GRSMD-LAUNCHER",
  "\\\\?\\C:\\notes\\grsmd-launcher",
  "\\\\?\\UNC\\server\\share\\grsmd-launcher",
  "\\\\.\\C:\\notes\\grsmd-launcher",
  "\\\\server\\NUL\\grsmd-launcher",
  "\\\\server\\share.\\grsmd-launcher",
];

/** Summary: The function shall give the exact text of the personal help for a temp folder (spec 4.4). */
export function helpText(tempFolder: string) {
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
export function copyName(date: Date) {
  const stamp = date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  return `grsmd-launch-${stamp}-${RANDOM}.html`;
}

/**
 * Summary: The function shall run with -NoStart and a wait and read the copy while it exists.
 * Why: The process is ended once the copy is read, as kill does not run "finally".
 */
export async function runAndTakeCopy(shell: string, dir: string, args: string[], cwd = dir) {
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
export function blockOf(copyText: string) {
  const m = new RegExp(`<script type="text/plain" id="${LAUNCH_BLOCK_ID}" data-name="([A-Za-z0-9+/=]*)" data-path="([A-Za-z0-9+/=]*)" data-last-modified="(\\d+)"(?: data-grsmd-url="([A-Za-z0-9+/=]*)")?(?: data-link-port="\\d+" data-link-key="[0-9a-f]+" data-link-proof="[0-9a-f]+"(?: data-link-folder="[A-Za-z0-9+/=]*")?)?>([A-Za-z0-9+/=]*)</script>`).exec(copyText) as RegExpExecArray;
  return [Buffer.from(m[1], "base64").toString("utf8"), Buffer.from(m[5], "base64"), Buffer.from(m[2], "base64").toString("utf8"), m[4] === undefined ? null : Buffer.from(m[4], "base64").toString("utf8"), Number(m[3])] as const;
}


export const LINKED_BUILD = GRSMD.replace("<head>", `<head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; ${CSP_RULE}; worker-src blob:" />`);

export type SaveLink = { port: number; key: string; proof: string };
const LINK_ATTRIBUTES = / data-link-port="([1-9]\d{0,4})" data-link-key="([0-9a-f]{64})" data-link-proof="([0-9a-f]{64})"/;
export type SaveReply = { status: number | undefined; reason: string | undefined; headers: IncomingHttpHeaders; body: Buffer };

export function helperProcesses(shell: string, dir: string): { ProcessId: number; CommandLine: string }[] {
  const script = `
$filter = "Name = '$([IO.Path]::GetFileName($env:GRSMD_TEST_EXE))'"
$rows = @(Get-CimInstance Win32_Process -Filter $filter -ErrorAction Stop |
    Where-Object { $_.ExecutablePath -eq $env:GRSMD_TEST_EXE } |
    Select-Object ProcessId, CommandLine)
ConvertTo-Json -Compress -InputObject $rows`;
  const result = spawnSync(shell, ["-NoProfile", "-Command", script], {
    env: { ...envOf(dir), GRSMD_TEST_EXE: programPathOf(dir) }, encoding: "utf8", timeout: 10_000,
  });
  if (result.status !== 0) throw new Error(result.error?.message ?? result.stderr);
  return JSON.parse(result.stdout);
}

export function openLinkedCopy(shell: string, dir: string, target: string, keepSeconds = 30, cwd = dir) {
  const result = run(shell, dir, [target, "-NoStart", "-KeepSeconds", String(keepSeconds)], cwd, 25_000); // Why: The limit is shorter than the usual wait of 30 s, and long enough for a busy PC.
  expect(result.status).toBe(0);
  expect(result.stderr).toBe("");
  const names = copies(dir);
  expect(names).toHaveLength(1);
  const copyPath = join(tempOf(dir), names[0]);
  const copy = readFileSync(copyPath, "utf8");
  const [, port, key, proof] = LINK_ATTRIBUTES.exec(copy) ?? [];
  expect(Number(port)).toBeGreaterThan(0);
  expect(Number(port)).toBeLessThanOrEqual(65535);
  expect(key !== undefined).toBe(true);
  return { ...result, copy, copyPath, port: Number(port), key, proof };
}

export function replyFrom(link: SaveLink, path: string, method = "GET", headers: Record<string, string | undefined> = {}, body?: Buffer, timeoutMs = 3000) {
  const fields = {
    Origin: "null", "X-Grsmd-Key": link.key,
    ...(body === undefined ? {} : { "Content-Length": String(body.length) }),
    ...headers,
  };
  const sent = Object.fromEntries(Object.entries(fields).filter((entry): entry is [string, string] => entry[1] !== undefined));
  return new Promise<SaveReply>((resolve, reject) => {
    const outgoing = request({ host: "127.0.0.1", port: link.port, path, method, headers: sent, agent: false }, (incoming) => {
      const chunks: Buffer[] = [];
      incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
      incoming.on("error", reject);
      incoming.on("end", () => resolve({ status: incoming.statusCode, reason: incoming.statusMessage, headers: incoming.headers, body: Buffer.concat(chunks) }));
    });
    outgoing.on("error", reject);
    outgoing.setTimeout(timeoutMs, () => outgoing.destroy(new Error("Save helper request timed out")));
    outgoing.end(body);
  });
}

export function writeThrough(link: SaveLink, previous: Buffer, next: Buffer, timeoutMs?: number) {
  return replyFrom(link, "/write", "POST", { "X-Grsmd-Base": fingerprint(previous) }, next, timeoutMs);
}

export async function holdLink(link: SaveLink) {
  let response: IncomingMessage | undefined;
  const outgoing = request({
    host: "127.0.0.1", port: link.port, path: "/link", headers: { Origin: "null", "X-Grsmd-Key": link.key }, agent: false,
  });
  try {
    const arrived = once(outgoing, "response");
    outgoing.setTimeout(3000, () => outgoing.destroy(new Error("Save helper link timed out")));
    outgoing.end();
    [response] = await arrived as [IncomingMessage];
    const [bytes] = await once(response, "data");
    outgoing.setTimeout(0);
    expect(response.statusCode).toBe(200);
    expect(bytes.toString("latin1")).toBe(link.proof);
    return response;
  } catch (error) {
    outgoing.destroy();
    throw error;
  }
}

export function malformedRequest(link: SaveLink, headers: string[], body = "") {
  // Why: A raw socket preserves duplicate headers and closes the sending half mid-body.
  return new Promise<void>((resolve, reject) => {
    const socket = connect(link.port, "127.0.0.1");
    socket.setTimeout(3000, () => socket.destroy(new Error("Malformed request was not closed")));
    socket.once("connect", () => socket.end([
      "POST /write HTTP/1.1", `Host: 127.0.0.1:${link.port}`, "Origin: null",
      `X-Grsmd-Key: ${link.key}`, ...headers, "", body,
    ].join("\r\n")));
    socket.on("data", () => {});
    socket.on("error", (error: NodeJS.ErrnoException) => {
      if (!["ECONNRESET", "ECONNABORTED", "EPIPE"].includes(error.code ?? "")) reject(error);
    });
    socket.once("close", () => resolve());
  });
}

export async function whileFileHeld(
  shell: string, dir: string, file: string, check: () => Promise<void>,
  access: "Read" | "Write" = "Read", sharing: "None" | "Read" = "None",
) {
  const holder = spawn(shell, ["-NoProfile", "-Command", `
$ErrorActionPreference = 'Stop'
$file = [IO.File]::Open($env:GRSMD_TEST_TARGET, 'Open', $env:GRSMD_TEST_ACCESS, $env:GRSMD_TEST_SHARE)
try { 'held'; [void][Console]::ReadLine() } finally { $file.Dispose() }
`], { env: { ...envOf(dir), GRSMD_TEST_TARGET: file, GRSMD_TEST_ACCESS: access, GRSMD_TEST_SHARE: sharing }, windowsHide: true });
  const closed = once(holder, "close");
  try {
    const ready = await Promise.race([once(holder.stdout, "data").then(([output]) => String(output)), closed.then(() => "")]);
    expect(ready).toContain("held");
    await check();
  } finally {
    holder.stdin.end();
    await closed;
  }
}

/** Summary: The function shall keep each opening of a file, or its deletion alone, waiting while check runs. */
export async function whileFileStalled(checks: string, dir: string, file: string, check: () => Promise<void>, kind: "opening" | "deletion" = "opening") {
  const holder = spawn(checks, ["stalled", file, kind], { env: envOf(dir), windowsHide: true });
  const closed = once(holder, "close");
  try {
    const ready = await Promise.race([once(holder.stdout, "data").then(([output]) => String(output)), closed.then(() => "")]);
    expect(ready).toContain("held");
    await check();
  } finally {
    holder.stdin.end();
    await closed;
  }
}

/** Summary: The function shall put a program that a test wrote in the place of the program, compiled from its C# lines. */
export function installStandIn(dir: string, lines: string[]) {
  const folder = buildFolder();
  const source = join(folder, "StandIn.cs");
  writeFileSync(source, lines.join("\n"));
  const build = compileHelper(folder, [source], "stand-in.exe");
  expect(build).toMatchObject({ status: 0, stdout: "", stderr: "" });
  installHelper(dir, true);
  copyFileSync(build.path, programPathOf(dir));
}

export function filesIn(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? filesIn(path) : [path];
  });
}


/** Summary: The function shall put the compiled program where the launcher looks for it, and its sources next to the launcher. */
export function installHelper(dir: string, isStandIn = false) {
  const build = isStandIn ? compiledStandIn : compiledHelper;
  expect(build).toMatchObject({ status: 0, stdout: "", stderr: "" });
  const programPath = programPathOf(dir);
  mkdirSync(dirname(programPath));
  for (const source of [PROGRAM_SOURCE, PROGRAM_ICON]) copyFileSync(source, join(dir, basename(source)));
  copyFileSync(build.path, programPath);
}

/** Summary: The function shall open a new file with the launcher, and return the link of its copy. */
export function openLinkedFile(shell: string, leaf = "a.md", bytes = Buffer.from("before"), keepSeconds = 30, folder = ".") {
  const dir = setUp(LINKED_BUILD);
  const path = join(dir, folder, leaf);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes);
  installHelper(dir);
  return { ...openLinkedCopy(shell, dir, path, keepSeconds), dir, path, bytes };
}

/** Why: The question to the ports is much faster than one to the processes. */
export function helperPidOf(link: SaveLink) {
  const { stdout } = spawnSync("netstat.exe", ["-ano", "-p", "tcp"], { encoding: "utf8", timeout: 10_000 });
  const pid = new RegExp(`^\\s*TCP\\s+127\\.0\\.0\\.1:${link.port}\\s+0\\.0\\.0\\.0:0\\s+\\S+\\s+(\\d+)\\s*$`, "m").exec(stdout)?.[1];
  expect(pid).toBeDefined();
  return Number(pid);
}

/**
 * Summary: The function shall start the program itself, and return its output when the program has closed its streams, and the end of the program.
 * Why: The program goes on without its streams while a page can be linked, so nobody waits for its end here.
 */
export async function runProgram(dir: string, args: string[], {
  cwd = dir, grsmdPath = join(dir, "GRSMD.html"), program = builtHelper().path, env = envOf(dir),
}: { cwd?: string; grsmdPath?: string | null; program?: string; env?: NodeJS.ProcessEnv } = {}) {
  const child = spawn(program, [...args, ...(grsmdPath === null ? [] : ["-GrsmdPath", grsmdPath])], { cwd, env, windowsHide: true });
  const ended = once(child, "exit").then(([status]) => status as number | null);
  const textOf = async (stream: NodeJS.ReadableStream) => {
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks).toString("utf8").trim();
  };
  const [stdout, stderr] = await Promise.all([textOf(child.stdout), textOf(child.stderr)]);
  return { stdout, stderr, ended };
}

/** Summary: The function shall return the link that a copy carries, or null for a copy without one. */
export function linkOf(copy: string): SaveLink | null {
  const [, port, key, proof] = LINK_ATTRIBUTES.exec(copy) ?? [];
  return port === undefined ? null : { port: Number(port), key, proof };
}
