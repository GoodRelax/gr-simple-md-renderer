// @vitest-environment node
import { beforeAll, describe, it, expect } from "vitest";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, linkSync, mkdirSync, readFileSync, realpathSync, rmdirSync, utimesSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { LAUNCH_SLOT } from "../../vite.config.js";
import { LAUNCH_BLOCK_ID } from "../js/earlyInput.ts";
import { blockOf, compileHelperChecks, whileFileStalled, useOpenWithRegistration, useSaveHelper, whileFileHeld, envOf, CSP_RULE, MAX_BYTES, RUN_TIMEOUT, RANDOM, SHELLS, setUp, fingerprint, run, copies, tempOf, linkOf, helperProcesses, LINKED_BUILD, openLinkedCopy, replyFrom, writeThrough, holdLink, installHelper, openLinkedFile } from "./helpers/launcherRuns.ts";
import type { SaveLink } from "./helpers/launcherRuns.ts";

// Spec: 5.3.
// Why: These tests wait for the times of the helper, so the other tests of it have a file of their own (saveHelper.test.ts).

useSaveHelper();

let checks: string;
beforeAll(() => {
  if (SHELLS.length > 0) checks = compileHelperChecks();
}, RUN_TIMEOUT);

const isThere = (link: SaveLink) => replyFrom(link, "/unknown").then(() => true, () => false);
const openWithRegistration = useOpenWithRegistration();

describe.skipIf(SHELLS.length === 0).each(SHELLS)("the life of the save helper under %s (spec 5.3)", (shell) => {
  it("AT-LAUNCH-137 (5.3) should keep the old tab saving while the new version opens and saves JSON", async () => {
    const fixture = openWithRegistration(shell);
    const old = fixture.register();
    const markdown = join(fixture.dir, "old.md");
    const json = join(fixture.dir, "new.json");
    const oldBytes = Buffer.from("before");
    const jsonBytes = Buffer.from('{"value":1}');
    writeFileSync(markdown, oldBytes);
    writeFileSync(json, jsonBytes);

    const oldCopy = await fixture.takeCopy(markdown);
    const oldLink = linkOf(oldCopy.text);
    if (!oldLink) throw new Error("The old copy has no Save link");
    const connection = await holdLink(oldLink);
    try {
      const folder = join(fixture.dir, "updated");
      mkdirSync(folder);
      const updated = fixture.register(folder, "\n");
      expect(updated.program).not.toBe(old.program);
      expect(existsSync(old.program)).toBe(true);
      const jsonCopy = await fixture.takeCopy(json);
      expect(jsonCopy.program).toBe(updated.program);
      expect(blockOf(jsonCopy.text)[3]).toBe(pathToFileURL(updated.page).href);
      const newLink = linkOf(jsonCopy.text);
      if (!newLink) throw new Error("The JSON copy has no Save link");
      expect((await writeThrough(oldLink, oldBytes, Buffer.from("after"))).status).toBe(200);
      expect((await writeThrough(newLink, jsonBytes, Buffer.from('{"value":2}'))).status).toBe(200);
      expect(readFileSync(markdown, "utf8")).toBe("after");
      expect(readFileSync(json, "utf8")).toBe('{"value":2}');
    } finally {
      connection.destroy();
    }
  }, 2 * RUN_TIMEOUT);

  it("AT-LAUNCH-77 should change only the launch slot and the single connect-src rule, and open without a link where the build has no single rule", async () => {
    const file = openLinkedFile(shell);
    const block = new RegExp(`<script type="text/plain" id="${LAUNCH_BLOCK_ID}"[^>]*>[^<]*</script>`);
    expect(file.copy).toContain(`${CSP_RULE} http://127.0.0.1:${file.port};`);
    expect(file.copy.replace(block, LAUNCH_SLOT).replace(` http://127.0.0.1:${file.port}`, "")).toBe(LINKED_BUILD);
    for (const rule of ["", `${CSP_RULE}; ${CSP_RULE}`]) {
      const build = LINKED_BUILD.replace(CSP_RULE, rule);
      const dir = setUp(build);
      installHelper(dir);
      writeFileSync(join(dir, "a.md"), "before");
      const result = run(shell, dir, ["a.md", "-NoStart", "-KeepSeconds", "3"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("The temporary copy is deleted in 3 s.");
      expect(result.stdout).not.toContain("Could not connect Save");
      const [name] = copies(dir);
      const copy = readFileSync(join(tempOf(dir), name), "latin1");
      expect(copy).not.toMatch(/\bdata-link-(?:port|key|proof|folder)=/);
      expect(copy.replace(block, LAUNCH_SLOT)).toBe(build);
      await expect.poll(() => copies(dir), { timeout: 6000 }).toEqual([]);
    }
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-79 should delete the copy on time, keep an open link and exit after the last link closes", async () => {
    const file = openLinkedFile(shell, "a.md", Buffer.from("before"), 3);
    const first = await holdLink(file);
    try {
      const last = await holdLink(file);
      try {
        first.destroy();
        await expect.poll(() => existsSync(file.copyPath), { timeout: 8000 }).toBe(false);
        expect(last.destroyed).toBe(false);
        expect((await writeThrough(file, file.bytes, Buffer.from("after"))).status).toBe(200);
      } finally {
        last.destroy();
      }
    } finally {
      first.destroy();
    }
    const closedAt = Date.now();
    await expect.poll(async () => replyFrom(file, "/read").then(() => true, () => false), { timeout: 9000 }).toBe(false);
    expect(Date.now() - closedAt).toBeGreaterThanOrEqual(4700);

    const unlinked = openLinkedFile(shell, "a.md", Buffer.from("unlinked"), 2);
    expect((await replyFrom(unlinked, "/read")).status).toBe(200);
    await expect.poll(() => existsSync(unlinked.copyPath), { timeout: 6000 }).toBe(false);
    await expect.poll(async () => replyFrom(unlinked, "/read").then(() => true, () => false), { timeout: 3000 }).toBe(false);
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-79a should save on time while another page takes no byte of its answer, and delete a copy that another program holds when it lets go", async () => {
    const large = Buffer.alloc(MAX_BYTES, 0x61);
    const file = openLinkedFile(shell, "a.md", large, 8);
    const openedAt = Date.now();
    const slow = connect(file.port, "127.0.0.1").pause();
    slow.on("error", () => {});
    const link = await holdLink(file);
    try {
      slow.write(`GET /read HTTP/1.1\r\nHost: 127.0.0.1:${file.port}\r\nOrigin: null\r\nX-Grsmd-Key: ${file.key}\r\n\r\n`);
      await new Promise((resolve) => setTimeout(resolve, 300)); // Why: The helper fills the buffers of the connection first.
      await whileFileHeld(shell, file.dir, file.copyPath, async () => {
        expect((await writeThrough(file, large, Buffer.from("after"))).status).toBe(200);
        expect(readFileSync(file.path, "utf8")).toBe("after");
        await new Promise((resolve) => setTimeout(resolve, openedAt + 8500 - Date.now())); // Why: The time of the copy passes while it is held.
        expect(existsSync(file.copyPath)).toBe(true);
      }, "Read", "Read"); // Why: The program reads the copy too.
      await expect.poll(() => existsSync(file.copyPath), { timeout: 7000 }).toBe(false);
      expect(slow.destroyed).toBe(false);
    } finally {
      link.destroy();
      slow.destroy();
    }
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-79b should finish a save and its answer before the helper ends", async () => {
    const file = openLinkedFile(shell, "a.md", Buffer.from("before"), 1);
    const link = await holdLink(file);
    // Why: The test holds the turn of the file, so the save waits past the grace time of the closed link.
    // Why: Another session of Windows sees the turn under this name only.
    const turn = `Global\\grsmd-save-${fingerprint(Buffer.from(`\\\\?\\${realpathSync.native(file.path)}`.toUpperCase()))}`;
    const holder = spawn(shell, ["-NoProfile", "-Command",
      "$turn = [Threading.Mutex]::new($false, $env:GRSMD_TEST_TURN); [void]$turn.WaitOne(); 'held'; Start-Sleep -Seconds 7; $turn.ReleaseMutex()",
    ], { env: { ...envOf(file.dir), GRSMD_TEST_TURN: turn } });
    const closed = once(holder, "close");
    await once(holder.stdout, "data");
    let isAnswered = false;
    const answer = writeThrough(file, file.bytes, Buffer.from("after"), 12_000).finally(() => (isAnswered = true));
    await new Promise((resolve) => setTimeout(resolve, 200));
    link.destroy();
    await new Promise((resolve) => setTimeout(resolve, 5500));
    expect(isAnswered).toBe(false);
    expect((await answer).status).toBe(200);
    expect(readFileSync(file.path, "utf8")).toBe("after");
    await closed;
    await expect.poll(async () => replyFrom(file, "/read").then(() => true, () => false), { timeout: 3000 }).toBe(false);
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-81 should end the launcher and close its piped output while the helper stays running", async () => {
    const dir = setUp(LINKED_BUILD);
    const cwd = join(dir, "caller");
    mkdirSync(cwd);
    const target = join(dir, "a.md");
    writeFileSync(target, "before");
    installHelper(dir);
    // Why: run waits for the process and the output pipes, with a timeout shorter than KeepSeconds.
    const file = openLinkedCopy(shell, dir, target, 30, cwd);
    expect(file.stdout.split(/\r?\n/)).toEqual([
      `Temporary copy: ${file.copyPath}`,
      "The temporary copy is deleted in 30 s.",
    ]);
    rmdirSync(cwd);
    expect(existsSync(cwd)).toBe(false);
    expect((await replyFrom(file, "/read")).status).toBe(200);
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-79c should end after the last link has closed although a read never ends", async () => {
    const file = openLinkedFile(shell, "a.md", Buffer.from("before"), 2);
    const link = await holdLink(file);
    await whileFileStalled(checks, file.dir, file.path, async () => {
      const read = replyFrom(file, "/read", "GET", {}, undefined, 20_000).then(() => "answered", () => "cut");
      await new Promise((resolve) => setTimeout(resolve, 500)); // Why: The helper has begun the reading then.
      link.destroy();
      await expect.poll(() => isThere(file), { timeout: 12_000 }).toBe(false);
      expect(await read).toBe("cut");
    });
    expect(readFileSync(file.path, "utf8")).toBe("before");
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-79d should answer and save while the deletion of the copy waits", async () => {
    const file = openLinkedFile(shell, "a.md", Buffer.from("before"), 2);
    const link = await holdLink(file);
    await whileFileStalled(checks, file.dir, file.copyPath, async () => {
      await new Promise((resolve) => setTimeout(resolve, 3000)); // Why: The time of the copy has passed then.
      expect((await writeThrough(file, file.bytes, Buffer.from("after"))).status).toBe(200);
      expect(existsSync(file.copyPath)).toBe(true);
    }, "deletion");
    await expect.poll(() => existsSync(file.copyPath), { timeout: 12_000 }).toBe(false);
    link.destroy();
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-79e should delete a copy without a link when the program that held it lets go", async () => {
    const dir = setUp(LINKED_BUILD);
    const target = join(dir, "a.md");
    writeFileSync(target, "before");
    linkSync(target, join(dir, "alias.md"));
    installHelper(dir);
    expect(run(shell, dir, [target, "-NoStart", "-KeepSeconds", "3"]).status).toBe(0);
    const [name] = copies(dir);
    await whileFileHeld(shell, dir, join(tempOf(dir), name), async () => {
      await new Promise((resolve) => setTimeout(resolve, 4000)); // Why: The time of the copy has passed then.
      expect(copies(dir)).toEqual([name]);
    }, "Read", "Read");
    await expect.poll(() => copies(dir), { timeout: 12_000 }).toEqual([]);
  }, RUN_TIMEOUT);

  it.each(["script", "program"])("AT-LAUNCH-82a should keep an opened file that has the name of an old temporary file (%s)", (opener) => {
    const dir = setUp(LINKED_BUILD);
    if (opener === "program") installHelper(dir);
    const target = join(dir, `.grsmd-${"b".repeat(32)}.tmp`);
    writeFileSync(target, "left by a stopped save");
    const past = new Date(Date.now() - 172_800_000);
    utimesSync(target, past, past);
    const { status, stdout } = run(shell, dir, [target, "-NoStart", "-KeepSeconds", "0"]);
    expect(status).toBe(0);
    expect(stdout.includes("(Ctrl+C deletes it now)")).toBe(opener === "script");
    expect(readFileSync(target, "utf8")).toBe("left by a stopped save");
  }, RUN_TIMEOUT);

  /** Summary: The function shall make a folder with a file, an old and a new temporary file of a save, and a file with a like name. */
  function folderWithSaveTemps() {
    const dir = setUp(LINKED_BUILD);
    const target = join(dir, "a.md");
    writeFileSync(target, "before");
    const [stale, recent, other] = [`.grsmd-${RANDOM}.tmp`, `.grsmd-${"a".repeat(32)}.tmp`, ".grsmd-other.tmp"].map((name) => join(dir, name));
    for (const path of [stale, recent, other]) writeFileSync(path, "");
    const past = new Date(Date.now() - 172_800_000);
    utimesSync(stale, past, past);
    utimesSync(other, past, past);
    return { dir, target, saveTemps: () => [existsSync(stale), existsSync(recent), existsSync(other)] };
  }

  it("AT-LAUNCH-82 should open the file by the script without a program, and warn only when the program gives no report", () => {
    for (const kind of ["missing", "stalled"]) {
      const { dir } = folderWithSaveTemps();
      if (kind === "stalled") {
        installHelper(dir, true);
        const script = join(dir, "Open-Grsmd.ps1");
        const source = readFileSync(script, "utf8");
        const impatient = source.replace("$ReportTimeoutMs = 30000", "$ReportTimeoutMs = 3000");
        expect(impatient).not.toBe(source);
        writeFileSync(script, impatient);
      }
      const result = run(shell, dir, ["a.md", "-NoStart", "-KeepSeconds", "1"], dir, 30_000);
      expect(result.status, kind).toBe(0);
      expect(result.stdout).toContain("The temporary copy is deleted in 1 s (Ctrl+C deletes it now).");
      expect(result.stdout).toContain("Deleted the temporary copy: ");
      expect((result.stdout + result.stderr).includes("Could not connect Save to the file: the program did not answer. Save will ask where to save."), kind).toBe(kind === "stalled");
      expect(copies(dir)).toEqual([]);
      expect(helperProcesses(shell, dir), kind).toEqual([]);
    }
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-82b should open the file by the program without a link when the wait is zero or the file has a second name, and sweep only the old temporary files of a save", async () => {
    for (const kind of ["zero", "hard link"]) {
      const { dir, target, saveTemps } = folderWithSaveTemps();
      installHelper(dir);
      if (kind === "hard link") linkSync(target, join(dir, "alias.md"));
      const keep = kind === "zero" ? "0" : "2";
      const result = run(shell, dir, ["a.md", "-NoStart", "-KeepSeconds", keep], dir, 30_000);
      expect(result, kind).toMatchObject({ status: 0, stderr: "" });
      expect(result.stdout.split(/\r?\n/).at(-1)).toBe(`The temporary copy is deleted in ${keep} s.`);
      expect(result.stdout).not.toContain("Could not connect Save");
      if (kind === "hard link") expect(linkOf(readFileSync(join(tempOf(dir), copies(dir)[0]), "utf8"))).toBeNull();
      await expect.poll(() => copies(dir), { timeout: 6000 }).toEqual([]);
      expect(saveTemps()).toEqual([false, true, true]);
    }
  }, RUN_TIMEOUT);
});
