// @vitest-environment node
import { describe, it, expect, beforeAll } from "vitest";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, linkSync, mkdirSync, readFileSync, readdirSync, renameSync, rmdirSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { copies, useSaveHelper, SCRIPT, REGISTER, PROGRAM_SOURCE, PROGRAM_NAME, MAX_BYTES, RUN_TIMEOUT, SHELLS, GRSMD, buildFolder, builtHelper, setUp, envOf, fingerprint, compileHelperChecks, runHelperCheck, LINKED_BUILD, helperProcesses, openLinkedCopy, replyFrom, writeThrough, malformedRequest, whileFileHeld, filesIn, installHelper, openLinkedFile, helperPidOf, openerPathOf } from "./helpers/launcherRuns.ts";

// Spec: 5.3.
// Why: The tests of the life of the helper have a file of their own (saveHelperLife.test.ts), because they wait for its times.

useSaveHelper();

const SAVE_TEMP_NAME = /^\.grsmd-[0-9a-f]{32}\.(?:tmp|new|old)$/;

describe("the source of the program (spec 5.3)", () => {
  it("AT-LAUNCH-84 should use one loopback listener, no network name, and the clock of the PC only where the opening side names and sweeps the copies", () => {
    const source = readFileSync(PROGRAM_SOURCE, "utf8");
    expect(source).not.toMatch(/[^\t\r\n\x20-\x7e]/);
    // Why: The clock of the PC can jump, so the times of the save helper come from a clock that only goes on. The names of the copies need the time of the day.
    const openingSide = source.indexOf("internal sealed class OpenFileInGrsmd");
    expect([...source.matchAll(/\bDateTime(?:Offset)?\.(?:Utc)?Now\b/g)].map(({ index }) => index > openingSide)).toEqual([true]);
    expect(source.match(/\bnew\s+TcpListener\b/g)).toEqual(["new TcpListener"]);
    expect(source).toContain("new TcpListener(IPAddress.Loopback, 0)");
    const opener = source.slice(source.indexOf("internal static class OpenWithOpener"), source.indexOf("internal static class Program\n"));
    expect(opener).not.toMatch(/\b(?:TcpListener|TcpClient|Socket|Process\.Start|PowerShell)\b/i);
    expect(opener).toMatch(/CreateProcess\(executable, command, IntPtr\.Zero, IntPtr\.Zero, false,/);
    for (const file of [SCRIPT, REGISTER, PROGRAM_SOURCE]) {
      expect(readFileSync(file, "utf8")).not.toMatch(/\b(?:Invoke-WebRequest|Invoke-RestMethod|Start-BitsTransfer|WebClient|HttpClient|curl|wget|iwr|irm)\b/i);
    }
  });

  it.skipIf(SHELLS.length === 0)("AT-LAUNCH-84a should compile the program with the Windows C# compiler without warnings", () => {
    expect(builtHelper()).toMatchObject({ status: 0, stdout: "", stderr: "" });
    expect(existsSync(builtHelper().path)).toBe(true);
    expect(basename(builtHelper().path)).toBe(PROGRAM_NAME);
    const dir = buildFolder();
    const opener = openerPathOf(dir);
    mkdirSync(dirname(opener));
    copyFileSync(builtHelper().path, opener);
    for (const executable of [builtHelper().path, opener]) {
      const result = spawnSync(executable, ["-SelfCheck"], { env: envOf(dir), encoding: "utf8", timeout: 20_000, windowsHide: true });
      expect(result).toMatchObject({ status: 0, stdout: "", stderr: "" });
    }
    expect(readdirSync(envOf(dir).TEMP)).toEqual([]);
  }, RUN_TIMEOUT);
});


type Row = { event: string; cells: string[] };
type Machine = { states: string[]; rows: Row[]; text: string };

/** Summary: The function shall return the state transition tables of a text by the headings before them. */
function tablesOf(text: string): Machine[] {
  return [...text.matchAll(/^\| Event \|.*\n\| ---.*\n(?:\|.*\n)+/gm)].map(([table]) => {
    const [states, , ...rows] = table.trimEnd().split("\n").map((line) => line.slice(1, -1).split("|").map((cell) => cell.trim()));
    return { states: states.slice(1), rows: rows.map(([event, ...cells]) => ({ event, cells })), text: table.trimEnd() };
  });
}

/** Summary: The function shall return what a cell does with one guard true (or none), in the words of HelperChecks.cs. */
function outcomeOf(source: string, cell: string, open: string): string {
  if (cell === "error") return "error";
  const chosen = cell.split(";").map((part) => /^\s*(?:\[(\w+)\]\s*)?(.*?)\s*$/.exec(part) as RegExpExecArray).find(([, guard]) => guard === undefined || guard === "else" || guard.toLowerCase() === open);
  const [target, effects = ""] = (chosen?.[2] ?? "no alternative").split(" / ");
  return target === "ignore" ? source : [target, ...effects.split(", ").filter(Boolean)].join(" ");
}

describe("the state machines and the replacement of the save helper (spec 5.3)", () => {
  const NAMES = ["Helper", "Copy", "Connection", "Timer"];
  const source = readFileSync(PROGRAM_SOURCE, "utf8").replaceAll("\r\n", "\n");
  const inCode = NAMES.map((name) => new RegExp(`public const string ${name} = @"\\n([\\s\\S]*?)\\n";`).exec(source)?.[1] ?? "");
  let checks: string;

  beforeAll(() => {
    if (SHELLS.length === 0) return;
    checks = compileHelperChecks();
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-75n should fail and not say that the document is gone when only the new file is gone", () => {
    const dir = buildFolder();
    const path = join(dir, "a.md");
    writeFileSync(path, "before");
    expect(runHelperCheck(checks, dir, ["swept", path, "0"])).toBe("IOException 1");
    expect(readFileSync(path, "utf8")).toBe("before");
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-74b should give no mix of two contents while another program rewrites the file", () => {
    const dir = buildFolder();
    expect(runHelperCheck(checks, dir, ["unsteady", join(dir, "a.md")], 40_000)).toBe("mixed 0");
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-84b should have the tables of the spec in the source, and each diagram of the spec with the transitions of its table", () => {
    const spec = readFileSync(join(process.cwd(), "spec/grsmd_launcher_spec_en.md"), "utf8").replaceAll("\r\n", "\n");
    const section = spec.slice(spec.indexOf("\n### 5.3 "), spec.indexOf("\n### 5.4 "));
    const inSpec = tablesOf(section);
    expect(inSpec.map(({ text }) => text)).toEqual(inCode);
    const diagrams = [...section.matchAll(/```mermaid\nstateDiagram-v2\n([\s\S]*?)\n```/g)].map(([, text]) => text.split("\n").map((line) => line.trim()));
    const drawn = (machine: Machine) => machine.rows.flatMap(({ event, cells }) => cells.flatMap((cell, at) => cell.split(";").flatMap((part) => {
      const [, guard, target] = /^\s*(?:\[(\w+)\]\s*)?(\w+)/.exec(part) as RegExpExecArray;
      return target === "error" || target === "ignore" ? [] : [`${machine.states[at]} --> ${target} : ${event}${guard === undefined ? "" : ` [${guard}]`}`];
    })));
    const starts = ["awaitingPage", "kept", "receiving", "stopped"];
    expect(diagrams.map((lines) => [...lines].sort())).toEqual(inSpec.map((machine, at) => [`[*] --> ${starts[at]}`, ...drawn(machine)].sort()));
  });

  it.skipIf(SHELLS.length === 0)("AT-LAUNCH-84c should go from each state on each event, with each guard, where the table of the spec says", () => {
    const output = runHelperCheck(checks, dirname(checks), ["steps"]);
    const taken = output.toLowerCase().split(/\r?\n/).filter((line) => !line.endsWith("> final"));
    const guards = ["none", "hasotherlink", "hasopenanswer", "haswholerequest"];
    const expected = inCode.flatMap((text, at) => tablesOf(`${text}\n`).flatMap(({ states, rows }) => states.flatMap((state, column) => rows.flatMap(({ event, cells }) =>
      guards.map((open) => `${NAMES[at]} ${state} ${event} ${open} > ${outcomeOf(state, cells[column], open)}`.toLowerCase())))));
    expect(expected).toHaveLength((5 * 6 + 4 * 4 + 10 * 6 + 3 * 2) * guards.length);
    expect([...taken].sort()).toEqual([...expected].sort());
  });

  /** Summary: The function shall save "after" over a file with "before", with a replacement that fails as HelperChecks.cs says, and return the answer and the files. */
  function saveWith(scenario: string, code: number) {
    const dir = buildFolder();
    const files = join(dir, "files");
    mkdirSync(files);
    writeFileSync(join(files, "a.md"), "before");
    const answer = runHelperCheck(checks, dir, [scenario, join(files, "a.md"), String(code | 0)]);
    // Why: Interrupted reversals can leave two backups with independently chosen names.
    const contents: Record<string, string | string[]> = {};
    for (const name of readdirSync(files)) {
      const key = SAVE_TEMP_NAME.test(name) ? name.replace(/^\.grsmd-[0-9a-f]{32}/, "save") : name;
      const previous = contents[key];
      const content = readFileSync(join(files, name), "utf8");
      contents[key] = previous === undefined ? content : [previous, content].flat().sort();
    }
    return { answer, files: contents };
  }
  const [NEW_FILE_NOT_MOVED, OLD_FILE_MOVED_AWAY, SHARING_VIOLATION] = [0x80070498, 0x80070499, 0x80070020];

  // Spec: AT-LAUNCH-125.
  it.skipIf(SHELLS.length === 0)("should allow delete access during both target comparisons and verification", () => {
    const saved = { answer: "200 1", files: { "a.md": "after" } };
    expect(saveWith("initialDelete", 0)).toEqual(saved);
    expect(saveWith("initialExclusive", 0)).toEqual(saved);
    expect(saveWith("publishedDelete", 0)).toEqual(saved);
  }, RUN_TIMEOUT);

  // Spec: AT-LAUNCH-125.
  it.skipIf(SHELLS.length === 0)("should report failure for unreadable targets and identity-only changes", () => {
    const uncertain = { answer: "500 1", files: { "a.md": "after", "save.old": "before" } };
    expect(saveWith("publishedExclusive", 0)).toEqual(uncertain);
    expect(saveWith("publishedSameBytes", 0)).toEqual(uncertain);
    expect(saveWith("unreadableReversal", 0)).toEqual({
      answer: "500 2",
      files: { "a.md": "theirs", "save.old": "after" },
    });
    expect(saveWith("unreadableOccupied", OLD_FILE_MOVED_AWAY)).toEqual({
      answer: "500 1",
      files: { "a.md": "other", "save.new": "after", "save.old": "before" },
    });
  }, RUN_TIMEOUT);

  // Spec: AT-LAUNCH-126.
  it.skipIf(SHELLS.length === 0)("should distinguish cloud tags from symbolic links and junctions", () => {
    const cloudTags = Array.from({ length: 16 }, (_, index) => (0x9000001a + index * 0x1000).toString(16));
    const tags = ["0", ...cloudTags, "a000000c", "a0000003"];
    const answers = runHelperCheck(checks, buildFolder(), ["linkTags", ...tags]).split(/\r?\n/);
    expect(answers).toEqual([...Array<string>(17).fill("False"), "True", "True"]);
    const changes = source.slice(source.indexOf("internal static class FileChange"), source.indexOf("internal sealed class TargetFile"));
    expect(changes).toContain("PathLinks.CheckIsLink(handle, identity)");
    expect(source).toContain("GetFileInformationByHandleEx(handle, FileAttributeTagInfo, out information");
    expect(source).toContain("return IsLinkTag(information.ReparseTag)");
  }, RUN_TIMEOUT);

  // Spec: AT-LAUNCH-127.
  it.skipIf(SHELLS.length === 0)("should retry the rename on the original handle within the save budget", () => {
    expect(saveWith("heldRename", 0)).toEqual({ answer: "200 2 1 1", files: { "a.md": "after" } });
    expect(saveWith("blockedRename", 0)).toEqual({ answer: "500 3 2 0", files: { "a.md": "before" } });
    expect(saveWith("lateRename", 0)).toEqual({ answer: "500 1 1 0", files: { "a.md": "before" } });
    expect(saveWith("sharedRetries", 0)).toEqual({ answer: "500 2 2 2", files: { "a.md": "before" } });
  }, RUN_TIMEOUT);

  // Spec: AT-LAUNCH-128.
  it.skipIf(SHELLS.length === 0)("should delete verified backups after a scanner releases the file", () => {
    expect(saveWith("briefBackup", 0)).toEqual({ answer: "200 1", files: { "a.md": "after" } });
    expect(saveWith("readableBackup", 0)).toEqual({ answer: "200 1", files: { "a.md": "after", "save.old": "before" } });
    expect(saveWith("changedBackup", 0)).toEqual({ answer: "409 2", files: { "a.md": "changed" } });
  }, RUN_TIMEOUT);

  // Spec: AT-LAUNCH-129.
  it("should reuse each handle query for identity, replacement and saved time", () => {
    const changes = source.slice(source.indexOf("internal static class FileChange"), source.indexOf("internal sealed class TargetFile"));
    const saves = source.slice(source.indexOf("private Answer Replace("), source.indexOf("private static string Fingerprint(Stream"));
    expect(changes.match(/OpenedPlace\.InformationOf\(/g)).toHaveLength(1);
    expect(changes).toContain("out FileInformation identity");
    expect(saves.match(/OpenedPlace\.InformationOf\(/g)).toHaveLength(2);
    expect(saves).toContain("CanBeReplaced(FileInformation information)");
    expect(saves).toContain("ReadVersion(FileStream file, FileInformation identity)");
    expect(saves).toContain("ReadVersion(source, identity)");
    expect(saves).toContain("SavedTimeMs(current.Identity)");
    expect(saves).not.toMatch(/CanBeReplaced\(target\)|ReadVersion\((?:source|file)\)|SavedTimeMs\(\)/);
  });

  // Spec: AT-LAUNCH-103.
  it.skipIf(SHELLS.length === 0)("should refuse success when the displaced file cannot be verified", () => {
    expect(saveWith("missingBackup", 0)).toEqual({ answer: "500 1", files: { "a.md": "after", "a.md.away": "theirs" } });
    expect(saveWith("unreadableBackup", 0)).toEqual({ answer: "500 1", files: { "a.md": "after", "save.old": "theirs" } });
  }, RUN_TIMEOUT);

  // Spec: AT-LAUNCH-104.
  it.skipIf(SHELLS.length === 0)("should recover a vacant target or retain both blocked reversal backups", () => {
    for (const code of [NEW_FILE_NOT_MOVED, OLD_FILE_MOVED_AWAY]) {
      expect(saveWith("rollback", code)).toEqual({ answer: "500 2", files: { "a.md": "after", "save.old": "theirs" } });
      expect(saveWith("rollbackBlocked", code)).toEqual({ answer: "500 2", files: { "save.old": ["after", "theirs"] } });
      expect(saveWith("lastRollback", code)).toEqual({ answer: "500 3", files: { "a.md": "theirs", "save.old": "newest" } });
    }
  }, RUN_TIMEOUT);

  // Spec: AT-LAUNCH-113.
  it.skipIf(SHELLS.length === 0)("should retain changed files during either reversal", () => {
    for (const code of [NEW_FILE_NOT_MOVED, OLD_FILE_MOVED_AWAY]) {
      expect(saveWith("rollbackChanged", code)).toEqual({ answer: "500 2", files: { "save.old": ["changed", "theirs"] } });
      expect(saveWith("lastRollbackChanged", code)).toEqual({ answer: "500 3", files: { "save.old": ["changed", "newest"] } });
    }
    expect(saveWith("changedReversal", 0)).toEqual({ answer: "409 2", files: { "a.md": "changed", "save.old": "after" } });
  }, RUN_TIMEOUT);

  // Spec: AT-LAUNCH-114.
  it.skipIf(SHELLS.length === 0)("should refuse a different recovery file even when the bytes match", () => {
    expect(saveWith("retryReplaced", OLD_FILE_MOVED_AWAY)).toEqual({
      answer: "500 1",
      files: { "a.md": "before", "a.md.submitted": "after", "save.new": "after" },
    });
    const saves = source.slice(source.indexOf("internal static class FileChange"), source.indexOf("internal sealed class LinkRefused"));
    expect(saves).toContain("replaceFile ?? File.Replace");
    expect(saves).not.toMatch(/\bFile\.(?:Move|Delete)\s*\(/);
    expect(saves).not.toMatch(/SaveMetadata|FindFirstStreamW|SetFileTime/);
    const recovery = saves.slice(saves.indexOf("private bool TryTakeFreeName"), saves.indexOf("private FileStream Open("));
    expect(recovery).toMatch(/FileChange\.Open\(otherPath, out identity\)[\s\S]*ReadVersion\(file, identity\)[\s\S]*FileChange\.Move\(file,/);
    expect(saves).toContain("SetFileInformationByHandle");
  }, RUN_TIMEOUT);

  // Spec: AT-LAUNCH-115.
  it.skipIf(SHELLS.length === 0)("should preserve a later owner's file during conflict cleanup and reversal", () => {
    expect(saveWith("cleanupReplaced", SHARING_VIOLATION)).toEqual({
      answer: "409 1",
      files: { "a.md": "other", "a.md.submitted": "after", "save.new": "after" },
    });
    expect(saveWith("reclaimed", 0)).toEqual({ answer: "409 2", files: { "a.md": "theirs", "save.new": "later owner" } });
  }, RUN_TIMEOUT);

  // Spec: AT-LAUNCH-105.
  it.skipIf(SHELLS.length === 0)("should restore the original when the recovery source changes between attempts", () => {
    expect(saveWith("retryChanged", OLD_FILE_MOVED_AWAY)).toEqual({ answer: "500 1", files: { "a.md": "before", "save.new": "half" } });
  }, RUN_TIMEOUT);

  // Spec: AT-LAUNCH-108.
  it.skipIf(SHELLS.length === 0)("should finish a queued whole write when the grace timer expires", () => {
    const dir = buildFolder();
    const path = join(dir, "a.md");
    writeFileSync(path, "before");
    expect(runHelperCheck(checks, dir, ["pendingWrite", path])).toBe("HTTP/1.1 200 OK");
    expect(readFileSync(path, "utf8")).toBe("after");
    expect(readdirSync(dir).filter((name) => SAVE_TEMP_NAME.test(name))).toEqual([]);
  }, RUN_TIMEOUT);

  // Spec: AT-LAUNCH-109.
  it.skipIf(SHELLS.length === 0)("should refuse a write delayed beyond 25 seconds in the dispatcher", () => {
    const dir = buildFolder();
    const path = join(dir, "a.md");
    writeFileSync(path, "before");
    expect(runHelperCheck(checks, dir, ["lateDispatch", path], 40_000)).toBe("HTTP/1.1 500 Internal Server Error");
    expect(readFileSync(path, "utf8")).toBe("before");
    expect(readdirSync(dir).filter((name) => SAVE_TEMP_NAME.test(name))).toEqual([]);
  }, RUN_TIMEOUT);

  // Spec: AT-LAUNCH-117.
  it.skipIf(SHELLS.length === 0)("should restore the former target when a recovery retry crosses 25 seconds", () => {
    expect(saveWith("lateRecovery", OLD_FILE_MOVED_AWAY)).toEqual({ answer: "500 1", files: { "a.md": "before" } });
  }, RUN_TIMEOUT);

  // Spec: AT-LAUNCH-119.
  it.skipIf(SHELLS.length === 0)("should process a whole write and close an incomplete write when reception expires", () => {
    const dir = buildFolder();
    const path = join(dir, "a.md");
    writeFileSync(path, "before");
    expect(runHelperCheck(checks, dir, ["partialTimeout", path])).toBe("Closed");
    expect(readFileSync(path, "utf8")).toBe("before");
    expect(runHelperCheck(checks, dir, ["wholeTimeout", path])).toBe("HTTP/1.1 200 OK");
    expect(readFileSync(path, "utf8")).toBe("after");
    expect(readdirSync(dir).filter((name) => SAVE_TEMP_NAME.test(name))).toEqual([]);
  }, RUN_TIMEOUT);

  // Spec: AT-LAUNCH-110.
  it.skipIf(SHELLS.length === 0)("should queue at most one admission and close the client on shutdown", () => {
    const dir = buildFolder();
    const path = join(dir, "a.md");
    writeFileSync(path, "before");
    expect(runHelperCheck(checks, dir, ["admissions", path])).toBe("1 closed");
  }, RUN_TIMEOUT);

  it.skipIf(SHELLS.length === 0)("AT-LAUNCH-75c should give the new file the name of the target when Windows stopped halfway (errors 1176 and 1177)", () => {
    for (const code of [NEW_FILE_NOT_MOVED, OLD_FILE_MOVED_AWAY]) {
      expect(saveWith("gone", code)).toEqual({ answer: "200 1", files: { "a.md": "after", "a.md.away": "before" } });
      expect(saveWith("taken", code)).toEqual({ answer: "409 1", files: { "a.md": "other", "a.md.away": "before" } });
    }
  });

  // Spec: AT-LAUNCH-75d.
  it.skipIf(SHELLS.length === 0)("should retry a held exchange and reject missing or changed files before retry", () => {
    expect(saveWith("gone", SHARING_VIOLATION)).toEqual({ answer: "FileNotFoundException 1", files: { "a.md.away": "before" } });
    expect(saveWith("held", SHARING_VIOLATION)).toEqual({ answer: "200 3", files: { "a.md": "after" } });
    expect(saveWith("changed", SHARING_VIOLATION)).toEqual({ answer: "InvalidDataException 1", files: { "a.md": "before", "save.new": "half" } });
  });

  it.skipIf(SHELLS.length === 0)("AT-LAUNCH-75k should give the place back to a file that another program put there after the comparison, and answer 409", () => {
    expect(saveWith("intruder", 0)).toEqual({ answer: "409 2", files: { "a.md": "theirs" } });
    expect(saveWith("intruders", 0)).toEqual({ answer: "409 3", files: { "a.md": "newest", "save.old": "theirs" } });
    expect(saveWith("overtaken", 0)).toEqual({ answer: "409 1", files: { "a.md": "theirs", "save.old": "before" } });
  });

  it.skipIf(SHELLS.length === 0)("AT-LAUNCH-75l should not count a save whose new file another program changed after its comparison, and keep the old file", () => {
    expect(saveWith("written", 0)).toEqual({ answer: "409 1", files: { "a.md": "half", "save.old": "before" } });
    expect(saveWith("goneWritten", NEW_FILE_NOT_MOVED)).toEqual({ answer: "500 1", files: { "save.new": "half", "a.md.away": "before" } });
  });

  it.skipIf(SHELLS.length === 0)("AT-LAUNCH-75m should give the old file its name back when the new file cannot take it, and keep both files when none can", () => {
    expect(saveWith("halfway", OLD_FILE_MOVED_AWAY)).toEqual({ answer: "500 1", files: { "a.md": "before", "save.new": "after" } });
    expect(saveWith("halfwayBlocked", OLD_FILE_MOVED_AWAY)).toEqual({ answer: "500 1 kept .new", files: { "save.old": "before", "save.new": "after" } });
  });
});

describe.skipIf(SHELLS.length === 0).each(SHELLS)("the requests of the save helper under %s (spec 5.3)", (shell) => {
  let unchanged: ReturnType<typeof openLinkedFile> | undefined;
  /** Summary: The function shall return the same opened file to each test that changes nothing. */
  const unchangedFile = () => (unchanged ??= openLinkedFile(shell, "a.md", Buffer.from("before"), 300));

  it("AT-LAUNCH-71 should listen only on the IPv4 loopback address", async () => {
    const file = unchangedFile();
    const [helper] = helperProcesses(shell, file.dir);
    const netstat = spawnSync("netstat.exe", ["-ano", "-p", "tcp"], { env: envOf(file.dir), encoding: "utf8", timeout: 10_000 });
    expect(netstat.status).toBe(0);
    const endpoints = netstat.stdout.split(/\r?\n/).flatMap((line) => {
      const [, local, pid] = /^\s*TCP\s+(\S+)\s+0\.0\.0\.0:0\s+\S+\s+(\d+)\s*$/.exec(line) ?? [];
      return Number(pid) === helper.ProcessId ? [local] : [];
    });
    expect(endpoints).toEqual([`127.0.0.1:${file.port}`]);
    expect(await replyFrom(file, "/read")).toMatchObject({ status: 200, body: file.bytes });
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-72 should deny requests outside the contract and answer preflights on all four routes", async () => {
    const file = unchangedFile();
    const wrongKey = (file.key[0] === "0" ? "1" : "0") + file.key.slice(1);
    const denied: [string, string, Record<string, string | undefined>][] = [
      ["/read", "GET", { "X-Grsmd-Key": undefined }],
      ["/read", "GET", { "X-Grsmd-Key": wrongKey }],
      ["/read", "GET", { Origin: "https://example.invalid" }],
      ["/read", "GET", { Origin: undefined }],
      ["/read", "GET", { Host: `localhost:${file.port}` }],
      ["/unknown", "GET", {}],
      ["/write", "GET", {}],
      ["/open", "GET", {}],
      ["/open", "POST", {}],
      ["/write", "POST", { "X-Grsmd-Base": "invalid" }],
    ];
    for (const [path, method, headers] of denied) {
      const reply = await replyFrom(file, path, method, headers);
      expect(reply, `${method} ${path}`).toMatchObject({ status: 403, body: Buffer.alloc(0) });
      // Why: A page of the web that has no key may not even read the status.
      expect(reply.headers, `${method} ${path}`).not.toHaveProperty("access-control-allow-origin");
    }
    // Why: A write that is right but for one condition shows that this condition alone keeps the file.
    const refusals: Record<string, string | undefined>[] = [
      { "X-Grsmd-Key": undefined }, { "X-Grsmd-Key": wrongKey }, { Origin: "https://example.invalid" }, { Origin: undefined }, { Host: `localhost:${file.port}` },
    ];
    for (const refusal of refusals) {
      const reply = await replyFrom(file, "/write", "POST", { "X-Grsmd-Base": fingerprint(file.bytes), ...refusal }, Buffer.from("refused"));
      expect(reply, JSON.stringify(Object.keys(refusal))).toMatchObject({ status: 403, body: Buffer.alloc(0) });
      expect(readFileSync(file.path)).toEqual(file.bytes);
      expect(await replyFrom(file, "/open", "POST", refusal, Buffer.from("a.md")), `open ${JSON.stringify(Object.keys(refusal))}`).toMatchObject({ status: 403, body: Buffer.alloc(0) });
      expect(copies(file.dir)).toHaveLength(1);
    }
    for (const [route, method] of [["/link", "GET"], ["/read", "GET"], ["/write", "POST"], ["/open", "POST"]]) {
      const reply = await replyFrom(file, route, "OPTIONS", {
        "X-Grsmd-Key": undefined, "Access-Control-Request-Method": method,
        "Access-Control-Request-Headers": method === "POST" ? "x-grsmd-base,x-grsmd-key" : "x-grsmd-key",
      });
      expect(reply.status).toBe(204);
      expect(reply.headers["access-control-allow-origin"]).toBe("null");
      expect(reply.headers["access-control-allow-methods"]).toBe("GET, POST");
      expect(reply.headers["access-control-allow-headers"]).toBe("X-Grsmd-Key, X-Grsmd-Base");
      expect(reply.body).toHaveLength(0);
    }
    expect(readFileSync(file.path)).toEqual(file.bytes);
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-73 should write only the opened file when another path is sent", async () => {
    const file = openLinkedFile(shell);
    const other = join(file.dir, "other.md");
    writeFileSync(other, file.bytes);
    const bytes = Buffer.from("new");
    const headers = { "X-Grsmd-Base": fingerprint(file.bytes), "X-Path": other, Destination: other };
    expect((await replyFrom(file, "/write?path=other.md", "POST", headers, bytes)).status).toBe(403);
    expect(readFileSync(file.path)).toEqual(file.bytes);
    expect((await replyFrom(file, "/write", "POST", headers, bytes)).status).toBe(200);
    expect(readFileSync(file.path)).toEqual(bytes);
    expect(readFileSync(other)).toEqual(file.bytes);
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-73a should leave both files alone when the folder of the file has become a link to another folder", async () => {
    const file = openLinkedFile(shell, "a.md", Buffer.from("before"), 30, "docs");
    const folder = dirname(file.path);
    const moved = join(file.dir, "moved");
    const other = join(file.dir, "other");
    mkdirSync(other);
    writeFileSync(join(other, "a.md"), file.bytes); // Why: The same content passes the comparison, so only the place tells the two files apart.
    renameSync(folder, moved);
    symlinkSync(other, folder, "junction");
    expect((await replyFrom(file, "/read")).status).toBe(500);
    expect((await writeThrough(file, file.bytes, Buffer.from("after"))).status).toBe(500);
    expect(readFileSync(join(other, "a.md"))).toEqual(file.bytes);
    expect(readFileSync(join(moved, "a.md"))).toEqual(file.bytes);
    rmdirSync(folder);
    renameSync(moved, folder);
    expect((await writeThrough(file, file.bytes, Buffer.from("after"))).status).toBe(200);
    expect(readFileSync(file.path, "utf8")).toBe("after");
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-73b should refuse to write a file that got a second name after the start, and still read it", async () => {
    const file = openLinkedFile(shell);
    const alias = join(file.dir, "alias.md");
    linkSync(file.path, alias);
    expect((await writeThrough(file, file.bytes, Buffer.from("after"))).status).toBe(500);
    expect(readdirSync(file.dir).filter((name) => SAVE_TEMP_NAME.test(name))).toEqual([]);
    expect(await replyFrom(file, "/read")).toMatchObject({ status: 200, body: file.bytes });
    unlinkSync(alias);
    expect((await writeThrough(file, file.bytes, Buffer.from("after"))).status).toBe(200);
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-74 should keep a changed file and return the disk time for a successful read and write", async () => {
    const file = openLinkedFile(shell);
    const changed = Buffer.from("changed outside GRSMD");
    writeFileSync(file.path, changed);
    const read = await replyFrom(file, "/read");
    expect(read).toMatchObject({ status: 200, body: changed });
    expect(read.headers["access-control-expose-headers"]).toBe("X-Grsmd-Last-Modified, X-Grsmd-Kept-In");
    expect(Number(read.headers["x-grsmd-last-modified"])).toBe(Math.trunc(statSync(file.path).mtimeMs));
    const next = Buffer.from("after");
    expect((await writeThrough(file, file.bytes, next)).status).toBe(409);
    expect(readFileSync(file.path)).toEqual(changed);
    const written = await writeThrough(file, read.body, next);
    expect(written.status).toBe(200);
    expect(Number(written.headers["x-grsmd-last-modified"])).toBe(Math.trunc(statSync(file.path).mtimeMs));
    expect(readFileSync(file.path)).toEqual(next);
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-75 should preserve file metadata and handle failed writes, empty files and 5 MiB files", async () => {
    const file = openLinkedFile(shell, "\u30e1\u30e2.md", Buffer.alloc(0));
    const stream = `${file.path}:grsmd-test`;
    writeFileSync(stream, "extra stream");
    const createdMs = statSync(file.path).birthtimeMs;
    const large = Buffer.alloc(MAX_BYTES, 0xa5);
    chmodSync(file.path, 0o444);
    try {
      expect((await writeThrough(file, file.bytes, large)).status).toBe(500);
      expect(readFileSync(file.path)).toEqual(file.bytes);
    } finally {
      chmodSync(file.path, 0o666);
    }
    await whileFileHeld(shell, file.dir, file.path, async () => {
      expect((await replyFrom(file, "/read")).status).toBe(500);
      expect((await writeThrough(file, file.bytes, large)).status).toBe(500);
    });
    expect(readFileSync(file.path)).toEqual(file.bytes);
    expect((await writeThrough(file, file.bytes, large)).status).toBe(200);
    expect((await replyFrom(file, "/read")).body.equals(large)).toBe(true);
    expect(statSync(file.path).birthtimeMs).toBe(createdMs);
    expect(readFileSync(stream, "utf8")).toBe("extra stream");
    expect((await writeThrough(file, large, file.bytes)).status).toBe(200);
    expect(readFileSync(file.path)).toEqual(file.bytes);
    unlinkSync(file.path); // Why: rmSync of Node 24 leaves a file with such a name and tells no error.
    expect((await replyFrom(file, "/read")).status).toBe(404);
    expect((await writeThrough(file, file.bytes, large)).status).toBe(404);
    expect(readdirSync(file.dir).filter((name) => SAVE_TEMP_NAME.test(name))).toEqual([]);
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-75a should let one of two saves at the same moment win and refuse the other", async () => {
    const dir = setUp(LINKED_BUILD);
    const path = join(dir, "a.md");
    let bytes = Buffer.from("before");
    writeFileSync(path, bytes);
    installHelper(dir);
    const first = openLinkedCopy(shell, dir, path);
    const other = setUp(LINKED_BUILD); // Why: The first program keeps its copy, so the second one gets a temporary folder of its own.
    installHelper(other);
    const second = openLinkedCopy(shell, other, path);
    for (let round = 0; round < 8; round++) {
      const texts = ["1", "2"].map((name) => Buffer.from(`${name}${round}`.repeat(200_000)));
      const replies = await Promise.all([writeThrough(first, bytes, texts[0]), writeThrough(second, bytes, texts[1])]);
      expect(replies.map(({ status }) => status).sort()).toEqual([200, 409]);
      bytes = texts[replies.findIndex(({ status }) => status === 200)];
      expect(readFileSync(path).equals(bytes)).toBe(true);
    }
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-75b should leave the old or the new content whole when the helper is ended during a save", async () => {
    let bytes = Buffer.alloc(MAX_BYTES, 0x61);
    // Why: The times count from the moment the temporary file has its whole size, so the end falls into the flush, the comparisons and the replacement on any PC. The first round ends the helper while the file is written.
    for (const [round, delayMs] of [null, 0, 25, 50, 75, 100].entries()) {
      const file = openLinkedFile(shell, "a.md", bytes);
      const pid = helperPidOf(file);
      const next = Buffer.alloc(MAX_BYTES, 0x62 + round);
      const answer = writeThrough(file, bytes, next).then(({ status }) => status, () => null);
      const sizeOfTemp = () => Math.max(-1, ...readdirSync(file.dir).filter((name) => SAVE_TEMP_NAME.test(name)).map((name) => statSync(join(file.dir, name), { throwIfNoEntry: false })?.size ?? -1));
      await expect.poll(sizeOfTemp, { timeout: 5000, interval: 1 }).toBeGreaterThanOrEqual(delayMs === null ? 0 : MAX_BYTES);
      if (delayMs !== null) await new Promise((resolve) => setTimeout(resolve, delayMs));
      process.kill(pid);
      const status = await answer;
      const onDisk = readFileSync(file.path);
      expect(onDisk.equals(next) || (status === null && onDisk.equals(bytes)), `ended after ${delayMs} ms`).toBe(true);
      bytes = next;
    }
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-76 should discard malformed writes and still answer the next request", async () => {
    const file = openLinkedFile(shell);
    const base = `X-Grsmd-Base: ${fingerprint(file.bytes)}`;
    for (const [headers, body] of [
      [[`Content-Length: ${MAX_BYTES + 1}`], "x".repeat(MAX_BYTES + 1)],
      [["Content-Length: 6"], "abc"],
      [["Content-Length: 3", "Content-Length: 3"], "abc"],
      [["Transfer-Encoding: chunked"], "3\r\nabc\r\n0\r\n\r\n"],
      [[], ""], // Why: Without a length the body can come later, and an empty one would empty the file.
    ] as const) {
      await malformedRequest(file, [base, ...headers], body);
      expect(readFileSync(file.path)).toEqual(file.bytes);
      expect(await replyFrom(file, "/read")).toMatchObject({ status: 200, body: file.bytes });
    }
    expect((await writeThrough(file, file.bytes, Buffer.from("good"))).status).toBe(200);
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-78 should keep the key out of the command line, output and other files", () => {
    const file = unchangedFile();
    const processes = helperProcesses(shell, file.dir);
    expect(processes).toHaveLength(1);
    expect(processes[0].CommandLine.includes(file.key)).toBe(false);
    expect((file.stdout + file.stderr).includes(file.key)).toBe(false);
    for (const path of filesIn(file.dir).filter((path) => path !== file.copyPath)) {
      expect(readFileSync(path).includes(Buffer.from(file.key)), path).toBe(false);
    }
  }, RUN_TIMEOUT);
});
