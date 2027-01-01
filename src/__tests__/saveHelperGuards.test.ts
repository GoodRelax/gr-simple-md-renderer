// @vitest-environment node
import { beforeAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, linkSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import type { Socket } from "node:net";
import { dirname, join } from "node:path";
import { LINKED_BUILD, RUN_TIMEOUT, SHELLS, buildFolder, compileHelperChecks, copies, envOf, holdLink, installHelper, linkOf, openLinkedCopy, openLinkedFile, replyFrom, run, runHelperCheck, setUp, tempOf, useSaveHelper, whileFileHeld, writeThrough } from "./helpers/launcherRuns.ts";

// Spec: 5.3.

const WINDOWS_POWERSHELL = "powershell.exe";
const USERS_SID = "S-1-5-32-545";
const SYSTEM_SID = "S-1-5-18";
const NEW_FILE_NOT_MOVED = 0x80070498 | 0;
const SHARING_VIOLATION = 0x80070020 | 0;
const CURRENT_USER_SID = "[Security.Principal.WindowsIdentity]::GetCurrent().User.Value";
const ACCESS_RULES = `
$acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]) |
    ForEach-Object { "$($_.AccessControlType) $($_.IdentityReference.Value)" }`;

useSaveHelper();

function powershell(dir: string, script: string, extraEnv: Record<string, string> = {}) {
  const { status, stdout, stderr, error } = spawnSync(WINDOWS_POWERSHELL, [
    "-NoProfile", "-NonInteractive", "-Command", `$ErrorActionPreference = 'Stop'\n${script}`,
  ], { cwd: dir, env: { ...envOf(dir), ...extraEnv }, encoding: "utf8", timeout: 15_000, windowsHide: true });
  expect({ status, stderr, error }).toEqual({ status: 0, stderr: "", error: undefined });
  return stdout.trim();
}

function changeFolderAccess(dir: string, folder: string, operation: string, rule: string) {
  const { status, stderr, error } = spawnSync("icacls.exe", [folder, operation, rule], {
    cwd: dir, env: envOf(dir), encoding: "utf8", timeout: 10_000, windowsHide: true,
  });
  expect({ status, stderr, error }).toEqual({ status: 0, stderr: "", error: undefined });
}

function fileAccess(dir: string, path: string) {
  const [protection, userSid, ...rules] = powershell(dir, `
$acl = [IO.File]::GetAccessControl($env:GRSMD_TEST_FILE, [Security.AccessControl.AccessControlSections]::Access)
$acl.AreAccessRulesProtected
${CURRENT_USER_SID}
${ACCESS_RULES}
`, { GRSMD_TEST_FILE: path }).split(/\r?\n/);
  return { isProtected: protection === "True", userSid, rules: rules.sort() };
}

describe.skipIf(SHELLS.length === 0)("save helper requests (spec 5.3)", () => {
  const shell = SHELLS[0];

  it("AT-LAUNCH-72a should refuse preflights for a foreign origin or a different host", async () => {
    const file = openLinkedFile(shell);
    const foreign = await replyFrom(file, "/write", "OPTIONS", {
      Origin: "https://example.invalid",
      "Access-Control-Request-Method": "POST",
      "X-Grsmd-Key": undefined,
    });
    expect(foreign.status).toBe(403);
    expect(foreign.headers).not.toHaveProperty("access-control-allow-origin");
    const otherHost = await replyFrom(file, "/write", "OPTIONS", {
      Host: `localhost:${file.port}`,
      "Access-Control-Request-Method": "POST",
      "X-Grsmd-Key": undefined,
    });
    expect(otherHost.status).toBe(403);
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-72b should name each status with its standard reason phrase", async () => {
    const file = openLinkedFile(shell);
    expect(await replyFrom(file, "/read")).toMatchObject({ status: 200, reason: "OK" });
    expect(await replyFrom(file, "/read", "OPTIONS", { "X-Grsmd-Key": undefined })).toMatchObject({ status: 204, reason: "No Content" });
    expect(await replyFrom(file, "/unknown")).toMatchObject({ status: 403, reason: "Forbidden" });
    expect(await writeThrough(file, Buffer.from("other"), Buffer.from("after"))).toMatchObject({ status: 409, reason: "Conflict" });
    await whileFileHeld(shell, file.dir, file.path, async () => {
      expect(await replyFrom(file, "/read")).toMatchObject({ status: 500, reason: "Internal Server Error" });
    });
    unlinkSync(file.path);
    expect(await replyFrom(file, "/read")).toMatchObject({ status: 404, reason: "Not Found" });
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-74a should read through a shared writer and refuse access through an exclusive handle", async () => {
    const file = openLinkedFile(shell);
    await whileFileHeld(shell, file.dir, file.path, async () => {
      expect(await replyFrom(file, "/read")).toMatchObject({ status: 200, body: file.bytes });
      expect((await writeThrough(file, file.bytes, Buffer.from("after"))).status).toBe(500);
    }, "Write", "Read");
    await whileFileHeld(shell, file.dir, file.path, async () => {
      expect((await replyFrom(file, "/read")).status).toBe(500);
    });
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-75j should leave the target and its folder intact when file creation is denied", async () => {
    const file = openLinkedFile(shell, "a.md", Buffer.from("before"), 60, "docs");
    const folder = dirname(file.path);
    const sid = powershell(file.dir, CURRENT_USER_SID);
    expect(sid).toMatch(/^S-1-(?:\d+-)*\d+$/);
    try {
      changeFolderAccess(file.dir, folder, "/deny", `*${sid}:(WD)`);
      expect((await writeThrough(file, file.bytes, Buffer.from("after"))).status).toBe(500);
      expect(readFileSync(file.path)).toEqual(file.bytes);
      expect(readdirSync(folder)).toEqual(["a.md"]);
    } finally {
      changeFolderAccess(file.dir, folder, "/remove:d", `*${sid}`);
    }
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-76a should answer a page beside 32 silent connections, and close the oldest of them for each new one", async () => {
    const file = openLinkedFile(shell, "a.md", Buffer.from("before"), 60);
    const idle: Socket[] = [];
    try {
      for (let count = 0; count < 32; count++) {
        const socket = connect(file.port, "127.0.0.1").resume();
        idle.push(socket);
        socket.on("error", () => {});
        await once(socket, "connect");
      }
      expect((await writeThrough(file, file.bytes, Buffer.from("after"))).status).toBe(200);
      expect(readFileSync(file.path, "utf8")).toBe("after");
      const open = () => idle.map((socket) => !socket.destroyed);
      await expect.poll(open, { timeout: 3000 }).toEqual(idle.map((_socket, at) => at > 0));
      expect((await replyFrom(file, "/read")).status).toBe(200); // Why: The answer to the save gave its own place back, so this request takes it.
      expect(open().filter(Boolean)).toHaveLength(31);
    } finally {
      for (const socket of idle) socket.destroy();
    }
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-76b should close the next connection when a page holds all 32 as links, and keep the links", async () => {
    const file = openLinkedFile(shell, "a.md", Buffer.from("before"), 60);
    const links = [];
    try {
      for (let count = 0; count < 32; count++) links.push(await holdLink(file));
      await expect(replyFrom(file, "/read")).rejects.toThrow();
      expect(links.every((link) => !link.destroyed)).toBe(true);
    } finally {
      for (const link of links) link.destroy();
    }
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-78b should issue different keys for two launches of the same file", () => {
    const dir = setUp(LINKED_BUILD);
    const path = join(dir, "a.md");
    writeFileSync(path, "before");
    installHelper(dir);
    const first = openLinkedCopy(shell, dir, path);
    const other = setUp(LINKED_BUILD);
    installHelper(other);
    const second = openLinkedCopy(shell, other, path);
    expect(new Set([first.key, first.proof, second.key, second.proof]).size).toBe(4);
  }, RUN_TIMEOUT);
});

describe.skipIf(SHELLS.length === 0)("target replacement (spec 5.3)", () => {
  let checks: string;

  beforeAll(() => {
    checks = compileHelperChecks();
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-75e should preserve a complete new file across a later launch when recovery cannot rename it", () => {
    const dir = setUp();
    const folder = join(dir, "docs");
    mkdirSync(folder);
    const path = join(folder, "a.md");
    writeFileSync(path, "before");
    expect(runHelperCheck(checks, dir, ["nameBlocked", path, String(NEW_FILE_NOT_MOVED)])).toBe("500 1 kept .new");
    expect(existsSync(path)).toBe(false);
    expect(readFileSync(`${path}.away`, "utf8")).toBe("before");
    const names = readdirSync(folder).filter((name) => /^\.grsmd-[0-9a-f]{32}\.(?:tmp|new)$/.test(name));
    expect(names).toHaveLength(1);
    const saved = join(folder, names[0]);
    expect(readFileSync(saved, "utf8")).toBe("after");

    const old = new Date(Date.now() - 172_800_000);
    utimesSync(saved, old, old);
    const other = join(folder, "other.md");
    writeFileSync(other, "other");
    installHelper(dir);
    expect(run(SHELLS[0], dir, [other, "-NoStart", "-KeepSeconds", "0"]).status).toBe(0);
    expect(readFileSync(saved, "utf8")).toBe("after");
    expect(names[0]).toMatch(/\.new$/);
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-75f should return 500 without replacing the target after the 25 second save limit", () => {
    const dir = buildFolder();
    const path = join(dir, "a.md");
    writeFileSync(path, "before");
    expect(runHelperCheck(checks, dir, ["late", path, String(SHARING_VIOLATION)], 35_000)).toBe("500 1");
    expect(readFileSync(path, "utf8")).toBe("before");
  }, 40_000);

  it("AT-LAUNCH-75p should not write a request that waited longer than the save limit before its turn", () => {
    const dir = buildFolder();
    const path = join(dir, "a.md");
    writeFileSync(path, "before");
    expect(runHelperCheck(checks, dir, ["queued", path, "0"])).toBe("500 0");
    expect(readFileSync(path, "utf8")).toBe("before");
    expect(readdirSync(dir).filter((name) => name.startsWith(".grsmd-"))).toEqual([]);
  });

  it.each(["held", "event", "closed"])("AT-LAUNCH-75q should save, and still refuse a changed file, when another program keeps the turn of the saves (%s)", (scenario) => {
    const dir = buildFolder();
    const path = join(dir, "a.md");
    writeFileSync(path, "before");
    expect(runHelperCheck(checks, dir, ["turn", scenario, path], 30_000)).toBe("200 409");
    expect(readFileSync(path, "utf8")).toBe("after");
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-75g should keep the conflict answer when the temporary file cannot be deleted", () => {
    const dir = buildFolder();
    const path = join(dir, "a.md");
    writeFileSync(path, "before");
    expect(runHelperCheck(checks, dir, ["cleanupBlocked", path, String(SHARING_VIOLATION)])).toBe("409 1");
    expect(readFileSync(path, "utf8")).toBe("other");
  });

  function protectedDocument() {
    const dir = buildFolder();
    const folder = join(dir, "docs");
    mkdirSync(folder);
    changeFolderAccess(dir, folder, "/grant", `*${USERS_SID}:(OI)(CI)RX`);
    const path = join(folder, "a.md");
    writeFileSync(path, "before");
    powershell(dir, `
$access = [Security.AccessControl.FileSecurity]::new()
$access.SetAccessRuleProtection($true, $false)
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
$access.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid, 'FullControl', 'Allow'))
[IO.File]::SetAccessControl($env:GRSMD_TEST_FILE, $access)
`, { GRSMD_TEST_FILE: path });
    return { dir, folder, path };
  }

  // Spec: AT-LAUNCH-124.
  it("should preserve document metadata and the document name across twenty saves", () => {
    const { dir, folder, path } = protectedDocument();
    const stream = `${path}:grsmd-test`;
    writeFileSync(stream, "extra stream");
    const env = { GRSMD_TEST_FILE: path };
    powershell(dir, `
$p = $env:GRSMD_TEST_FILE
[IO.File]::SetCreationTimeUtc($p, [datetime]::UtcNow.AddDays(-7))
[IO.File]::SetAttributes($p, [IO.FileAttributes]::Hidden)
`, env);
    const metadata = () => powershell(dir, `
$p = $env:GRSMD_TEST_FILE
[IO.File]::GetAccessControl($p).GetSecurityDescriptorSddlForm('Access')
[IO.File]::GetCreationTimeUtc($p).Ticks
[IO.File]::GetAttributes($p).HasFlag([IO.FileAttributes]::Hidden)
`, env);
    const before = metadata();
    expect(before).toMatch(/True$/);
    const observation = runHelperCheck(checks, dir, ["watchSaves", path], 30_000);
    expect(readFileSync(path, "utf8")).toBe("save 20");
    expect(metadata()).toBe(before);
    expect(readFileSync(stream, "utf8")).toBe("extra stream");
    expect(readdirSync(folder)).toEqual(["a.md"]);
    // Why: Some Windows file systems expose the interval inside ReplaceFile itself.
    if (observation === "gap") {
      expect(runHelperCheck(checks, dir, ["watchWindows", path], 30_000)).toBe("gap");
    } else {
      expect(observation).toBe("present");
    }
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-75h should retain the target's access rules when the new file takes its name after a partial replacement", () => {
    const { dir, path } = protectedDocument();
    expect(runHelperCheck(checks, dir, ["gone", path, String(NEW_FILE_NOT_MOVED)])).toBe("200 1");
    expect(readFileSync(path, "utf8")).toBe("after");
    const { isProtected, userSid, rules } = fileAccess(dir, path);
    expect(isProtected).toBe(true);
    expect(rules).toEqual([`Allow ${userSid}`]);
  }, RUN_TIMEOUT);

  it.each([["an exchange", "held", SHARING_VIOLATION, "200 3"], ["a partial replacement", "gone", NEW_FILE_NOT_MOVED, "200 1"]] as const)("AT-LAUNCH-143 should keep the rules that the document has from its folder as rules of the folder after %s (FR-L52)", (_name, scenario, code, answer) => {
    const dir = buildFolder();
    const folder = join(dir, "docs");
    mkdirSync(folder);
    changeFolderAccess(dir, folder, "/grant", `*${USERS_SID}:(OI)(CI)RX`);
    const path = join(folder, "a.md");
    writeFileSync(path, "before");
    const access = () => powershell(dir, `
$acl = [IO.File]::GetAccessControl($env:GRSMD_TEST_FILE, [Security.AccessControl.AccessControlSections]::Access)
"protected $($acl.AreAccessRulesProtected)"
$acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]) |
    ForEach-Object { "$($_.AccessControlType) $($_.IdentityReference.Value) $([int]$_.FileSystemRights) inherited $($_.IsInherited)" }
`, { GRSMD_TEST_FILE: path }).split(/\r?\n/);
    const before = access();
    expect(before[0]).toBe("protected False");
    expect(before.some((rule) => rule.includes(USERS_SID) && rule.endsWith("inherited True"))).toBe(true);
    expect(runHelperCheck(checks, dir, [scenario, path, String(code)])).toBe(answer);
    expect(readFileSync(path, "utf8")).toBe("after");
    expect(access()).toEqual(before);
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-75i should serialize saves through the long and short names of one file", ({ skip }) => {
    const dir = buildFolder();
    const path = join(dir, "a long document name.md");
    writeFileSync(path, "before");
    const result = runHelperCheck(checks, dir, ["aliases", path]);
    if (result === "no short name") {
      skip();
      return;
    }
    expect(result).toBe("False 200 409");
    expect(readFileSync(path, "utf8")).toBe("after");
  }, 15_000);
});

describe.skipIf(SHELLS.length === 0).each(SHELLS)("linked copies under %s (spec 5.3)", (shell) => {
  it.each([["with", 6], ["without", 6]])("AT-LAUNCH-78c should keep the copy in its place until its deletion, and let a browser read it (%s a link)", async (kind, keepSeconds) => {
    const dir = setUp(LINKED_BUILD);
    const path = join(dir, "a.md");
    writeFileSync(path, "before");
    if (kind === "without") linkSync(path, join(dir, "second.md"));
    installHelper(dir);
    expect(run(shell, dir, [path, "-NoStart", "-KeepSeconds", String(keepSeconds)]).status).toBe(0);
    const copyPath = join(tempOf(dir), copies(dir)[0]);
    const whole = readFileSync(copyPath);
    expect(linkOf(whole.toString("latin1")) !== null).toBe(kind === "with");
    const other = join(dir, "other.html");
    writeFileSync(other, "other");
    for (const change of [() => unlinkSync(copyPath), () => renameSync(copyPath, `${copyPath}.moved`), () => renameSync(other, copyPath), () => renameSync(tempOf(dir), `${tempOf(dir)}.moved`)]) {
      expect(change, String(change)).toThrow(/EPERM|EBUSY|EACCES/);
    }
    expect(readFileSync(copyPath).equals(whole)).toBe(true);
    await expect.poll(() => copies(dir), { timeout: 15_000 }).toEqual([]);
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-78a should grant only the current user and SYSTEM access to the linked copy", () => {
    const dir = setUp(LINKED_BUILD);
    changeFolderAccess(dir, join(dir, "tmp"), "/grant", `*${USERS_SID}:(OI)(CI)RX`);
    const path = join(dir, "a.md");
    writeFileSync(path, "before");
    installHelper(dir);

    const { copyPath } = openLinkedCopy(shell, dir, path);
    const { isProtected, userSid, rules } = fileAccess(dir, copyPath);
    expect(isProtected).toBe(true);
    expect(rules).toEqual([...new Set([`Allow ${userSid}`, `Allow ${SYSTEM_SID}`])].sort());
    // Why: The label keeps the content from a program of the user that runs with fewer rights than usual.
    expect(spawnSync("icacls.exe", [copyPath], { encoding: "latin1", windowsHide: true }).stdout).toMatch(/:\(NW,NR\)|:\(NR,NW\)/);
  }, RUN_TIMEOUT);
});
