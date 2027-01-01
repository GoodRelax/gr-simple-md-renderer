// @vitest-environment node
import { beforeAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { closeSync, existsSync, linkSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmdirSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  CSP_RULE, LINKED_BUILD, RUN_TIMEOUT, SHELLS, blockOf, compileHelperChecks, copies, holdLink, linkOf, replyFrom, runHelperCheck, runProgram, setUp, tempOf, useSaveHelper, whileFileStalled, writeThrough,
} from "./helpers/launcherRuns.ts";
import type { SaveLink } from "./helpers/launcherRuns.ts";

// Spec: 5.3.
// Why: The tests start the program itself with -NoStart, and the page that opens the tab is not here, so no browser and no window can open.

useSaveHelper();

/** Summary: The function shall make files below a folder of its own, each with its name as the content, and open the first one with the program. */
async function openFirst(files: string[], keepSeconds = 30) {
  const dir = setUp(LINKED_BUILD);
  for (const file of files) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), `# ${basename(file)}\n`);
  }
  const { stderr, ended } = await runProgram(dir, [join(dir, files[0]), "-NoStart", "-KeepSeconds", String(keepSeconds)]);
  expect(stderr).toBe("");
  const text = readFileSync(join(tempOf(dir), copies(dir)[0]), "latin1");
  return { dir, ended, text, link: linkOf(text) as SaveLink };
}

const folderOf = (copy: string) => {
  const value = / data-link-folder="([A-Za-z0-9+/=]*)"/.exec(copy)?.[1];
  return value === undefined ? null : Buffer.from(value, "base64").toString("utf8");
};

const askFor = (link: SaveLink, names: string | Buffer) => replyFrom(link, "/open", "POST", {}, Buffer.from(names));

/** Summary: The function shall open a linked file through the page of another one, and return its copy and its own link. */
async function openLinked(link: SaveLink, names: string) {
  const { status, body } = await askFor(link, names);
  expect(status, names).toBe(200);
  const copyPath = fileURLToPath(body.toString("ascii"));
  const text = readFileSync(copyPath, "latin1");
  return { copyPath, text, link: linkOf(text) as SaveLink };
}

describe.skipIf(SHELLS.length === 0)("linked files through the program (FR-L75)", () => {
  it("AT-LAUNCH-99 should give each linked file a page, a key and a check of its own, and go on after the first page has closed", async () => {
    const name = "\u8cc7\u6599 1.markdown";
    const first = await openFirst(["docs/a.md", `docs/sub/deep/${name}`, "docs/sub/c.md"], 2);
    expect(folderOf(first.text)).toBe("");
    const linkedPath = join(first.dir, "docs", "sub", "deep", name);
    const page = await holdLink(first.link);
    const linked = await openLinked(first.link, `sub/deep/${name}`);
    expect(dirname(linked.copyPath)).toBe(tempOf(first.dir));
    expect(blockOf(linked.text).slice(0, 4)).toEqual([name, Buffer.from(`# ${name}\n`), linkedPath, pathToFileURL(join(first.dir, "GRSMD.html")).href]);
    expect(folderOf(linked.text)).toBe("sub/deep");
    expect(linked.text).toContain(`${CSP_RULE} http://127.0.0.1:${linked.link.port};`);
    expect(linked.link.port).not.toBe(first.link.port);
    expect(linked.link.key).not.toBe(first.link.key);
    expect((await replyFrom({ ...linked.link, key: first.link.key }, "/read")).status).toBe(403);

    const linkedPage = await holdLink(linked.link);
    page.destroy();
    await expect.poll(async () => replyFrom(first.link, "/read").then(() => true, () => false), { timeout: 12_000 }).toBe(false);
    const before = readFileSync(linkedPath);
    expect((await writeThrough(linked.link, before, Buffer.from("saved"))).status).toBe(200);
    expect(readFileSync(linkedPath, "utf8")).toBe("saved");
    writeFileSync(linkedPath, "changed outside");
    expect((await writeThrough(linked.link, Buffer.from("saved"), Buffer.from("lost"))).status).toBe(409);
    expect(readFileSync(linkedPath, "utf8")).toBe("changed outside");
    expect(readFileSync(join(first.dir, "docs", "a.md"), "utf8")).toBe("# a.md\n");

    // Why: The folder of the links is the one of the file that the user opened, so a linked file can lead back up to it.
    expect(folderOf((await openLinked(linked.link, "a.md")).text)).toBe("");
    linkedPage.destroy();
    await expect.poll(() => copies(first.dir), { timeout: 12_000 }).toEqual([]);
    expect(await first.ended).toBe(0);
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-99a should refuse every way of writing a name that is not a plain one, and make no file", async () => {
    const { dir, link } = await openFirst(["docs/a.md", "docs/sub/b.md", "docs/b.txt", "secret.md"]);
    mkdirSync(join(dir, "docs", "folder.md"));
    const refused = [
      "../secret.md", "sub/../../secret.md", "sub/../a.md", "./a.md", "sub//b.md", "/sub/b.md", "sub\\b.md", `${dir}\\secret.md`, `${dir.replaceAll("\\", "/")}/secret.md`,
      "//?/C:/secret.md", "a.md:x.md", "a.md::$DATA", "CON.md", "nul .md", "COM\u00b9.md", "sub/LPT1/b.md", "a.md.", "a.md ", "sub /b.md", "sub./b.md", "b.txt", "sub", "a.*", "?.md", "a.md\0", "a\n.md", "",
    ];
    for (const names of refused) expect((await askFor(link, names)).status, JSON.stringify(names)).toBe(403);
    expect((await askFor(link, Buffer.from([0x61, 0xff, 0x2e, 0x6d, 0x64]))).status).toBe(403);
    expect((await askFor(link, `${"a/".repeat(49_150)}b.md`)).status).toBe(403);
    expect((await askFor(link, "missing.md")).status).toBe(404);
    expect((await askFor(link, "missing/b.md")).status).toBe(404);
    expect((await askFor(link, "folder.md")).status).toBe(500);
    expect(existsSync(join(dir, "docs", "missing.md"))).toBe(false);
    expect(copies(dir)).toHaveLength(1);
    await openLinked(link, "SUB/B.MD"); // Why: Windows takes a name in any case, and the place stays the same.
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-99b should refuse a short name", async ({ skip }) => {
    const { dir, link } = await openFirst(["docs/a.md", "docs/a long folder name/b.md"]);
    const listing = spawnSync("cmd.exe", ["/d", "/c", "dir", "/x", "/ad"], { cwd: join(dir, "docs"), encoding: "latin1", windowsHide: true }).stdout;
    const short = /(\S+~\d)\s+a long folder name/i.exec(listing)?.[1];
    if (short === undefined) return skip("this drive makes no short names");
    expect(existsSync(join(dir, "docs", short, "b.md"))).toBe(true);
    expect((await askFor(link, `${short}/b.md`)).status).toBe(403);
    await openLinked(link, "a long folder name/b.md");
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-99c should refuse a file behind a folder that is a link, also to a folder whose name starts the same, and open a file with a second name without a save link", async () => {
    const { dir, link } = await openFirst(["docs/a.md", "docs/sub/b.md", "docs2/b.md"]);
    const docs = join(dir, "docs");
    symlinkSync(join(dir, "docs2"), join(docs, "out"), "junction");
    symlinkSync(join(docs, "sub"), join(docs, "in"), "junction");
    expect((await askFor(link, "out/b.md")).status).toBe(403);
    expect((await askFor(link, "in/b.md")).status).toBe(403);
    expect(copies(dir)).toHaveLength(1);
    linkSync(join(dir, "docs2", "b.md"), join(docs, "second.md"));
    const second = await openLinked(link, "second.md");
    expect([second.link, folderOf(second.text)]).toEqual([null, null]);
    expect(blockOf(second.text)[2]).toBe(join(docs, "second.md"));
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-99d should refuse files of another folder that took the name of the folder, and open them again when the folder is back", async () => {
    const { dir, link } = await openFirst(["docs/a.md", "docs/b.md"]);
    const docs = join(dir, "docs");
    renameSync(docs, join(dir, "moved"));
    mkdirSync(docs);
    writeFileSync(join(docs, "b.md"), "another folder");
    expect((await askFor(link, "b.md")).status).toBe(403);
    renameSync(docs, join(dir, "other"));
    symlinkSync(join(dir, "moved"), docs, "junction"); // Why: The folder is the right one, and its place is another.
    expect((await askFor(link, "b.md")).status).toBe(403);
    rmdirSync(docs);
    renameSync(join(dir, "moved"), docs);
    await openLinked(link, "b.md");
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-99e should keep at most 32 linked files at once, and open more after some have ended", async () => {
    const { dir, link } = await openFirst(["a.md", "b.md"], 6);
    const page = await holdLink(link);
    try {
      expect((await askFor(link, "missing.md")).status).toBe(404);
      for (let count = 0; count < 32; count++) await openLinked(link, "b.md");
      expect((await askFor(link, "missing.md")).status).toBe(403);
      expect((await askFor(link, "b.md")).status).toBe(403);
      expect(copies(dir)).toHaveLength(33);
      await expect.poll(() => askFor(link, "b.md").then(({ status }) => status), { timeout: 15_000, interval: 500 }).toBe(200);
    } finally {
      page.destroy();
    }
  }, RUN_TIMEOUT);
});

describe.skipIf(SHELLS.length === 0)("folders that hold too much to open files by links (FR-L77)", () => {
  let checks: string;
  beforeAll(() => {
    checks = compileHelperChecks();
  }, RUN_TIMEOUT);

  // Why: An opened link can lead to another PC, so the refusal must come before the opening. The stalled file would keep an opening waiting.
  it("AT-LAUNCH-99h should refuse what is behind a link without opening it, whether the file is there or not", async () => {
    const { dir, link } = await openFirst(["docs/a.md", "docs/sub/b.md", "out/b.md"]);
    symlinkSync(join(dir, "out"), join(dir, "docs", "in"), "junction");
    await whileFileStalled(checks, dir, join(dir, "out", "b.md"), async () => {
      for (const name of ["in/b.md", "in/missing.md", "in/sub/missing.md"]) expect((await askFor(link, name)).status, name).toBe(403);
    });
    await openLinked(link, "sub/b.md");
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-99i should refuse a file that is a link without opening it", async ({ skip }) => {
    const { dir, link } = await openFirst(["docs/a.md", "out/b.md"]);
    const outside = join(dir, "out", "b.md");
    try { symlinkSync(outside, join(dir, "docs", "link.md"), "file"); } catch { return skip("this account may not make a link to a file"); }
    await whileFileStalled(checks, dir, outside, async () => {
      expect((await askFor(link, "link.md")).status).toBe(403);
    });
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-73c should neither read nor open the file behind a folder that became a link after the start", async () => {
    const { dir, link } = await openFirst(["docs/a.md", "out/a.md", "out/b.md"]);
    renameSync(join(dir, "docs"), join(dir, "moved"));
    symlinkSync(join(dir, "out"), join(dir, "docs"), "junction");
    await whileFileStalled(checks, dir, join(dir, "out", "a.md"), async () => {
      expect((await replyFrom(link, "/read")).status).toBe(500);
      expect((await writeThrough(link, Buffer.from("# a.md\n"), Buffer.from("x"))).status).toBe(500);
    });
    expect((await askFor(link, "missing.md")).status).toBe(403);
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-73d should open, read and save a file that the user opens through a folder that is a link, and its linked files", async () => {
    const dir = setUp(LINKED_BUILD);
    mkdirSync(join(dir, "real"));
    for (const name of ["a.md", "b.md"]) writeFileSync(join(dir, "real", name), name);
    symlinkSync(join(dir, "real"), join(dir, "docs"), "junction");
    expect((await runProgram(dir, [join(dir, "docs", "a.md"), "-NoStart"])).stderr).toBe("");
    const link = linkOf(readFileSync(join(tempOf(dir), copies(dir)[0]), "latin1")) as SaveLink;
    expect((await writeThrough(link, Buffer.from("a.md"), Buffer.from("saved"))).status).toBe(200);
    expect((await replyFrom(link, "/read")).body.toString()).toBe("saved");
    await openLinked(link, "b.md");
  }, RUN_TIMEOUT);

  /** Summary: The function shall make a home folder and a system folder of a PC in a test folder. */
  function folders() {
    const dir = setUp();
    for (const folder of ["users/me/docs", "system/sub", "system2"]) {
      mkdirSync(join(dir, folder), { recursive: true });
      for (const name of ["a.md", "b.md"]) writeFileSync(join(dir, folder, name), "x");
    }
    for (const folder of ["users/me", "users", "system"]) writeFileSync(join(dir, folder, "a.md"), "x");
    writeFileSync(join(dir, "users/me/b.md"), "x");
    const outcome = (opened: string, names: string) => runHelperCheck(checks, dir, ["linked", join(dir, opened), names, join(dir, "users", "me"), join(dir, "system")]);
    return { dir, outcome };
  }

  it("AT-LAUNCH-99f should refuse links in the home folder and above it, and in and below a folder of the system, and take them in every other folder", () => {
    const { dir, outcome } = folders();
    expect(outcome("users/me/a.md", "b.md")).toBe("LinkRefused");
    expect(outcome("users/a.md", "me/b.md")).toBe("LinkRefused");
    expect(outcome("system/a.md", "sub/b.md")).toBe("LinkRefused");
    expect(outcome("system/sub/a.md", "b.md")).toBe("LinkRefused");
    expect(outcome("users/me/docs/a.md", "b.md")).toBe("found");
    expect(outcome("system2/a.md", "b.md")).toBe("found");
    // Why: The folder is the home folder under another name, so only its identity tells.
    symlinkSync(join(dir, "users", "me"), join(dir, "alias"), "junction");
    expect(outcome("alias/a.md", "b.md")).toBe("LinkRefused");
    expect(outcome("alias/docs/a.md", "b.md")).toBe("found");
  }, RUN_TIMEOUT);

  it("AT-LAUNCH-99g should know the folders of this PC and the start of a drive", ({ skip }) => {
    const dir = setUp();
    const real = (opened: string) => runHelperCheck(checks, dir, ["linked", opened, "grsmd-test-that-is-not-there.md"]);
    writeFileSync(join(dir, "a.md"), "x");
    expect(real(join(dir, "a.md"))).toBe("FileNotFoundException");
    const windows = process.env.SystemRoot as string;
    expect(real(join(windows, "win.ini"))).toBe("LinkRefused");
    expect(real(join(windows, "System32", "drivers", "etc", "hosts"))).toBe("LinkRefused");
    const readable = (folder: string) => readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => join(folder, entry.name))
      .find((path) => { try { closeSync(openSync(path, "r")); return true; } catch { return false; } });
    const tops = [process.env.ProgramFiles, process.env.USERPROFILE, `${process.env.SystemDrive}\\`].map((folder) => readable(folder as string));
    for (const path of tops) if (path !== undefined) expect(real(path), basename(dirname(path)).slice(0, 3)).toBe("LinkRefused");
    if (tops.includes(undefined)) skip("a folder of this PC has no file to open");
  }, RUN_TIMEOUT);
});
