import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync,
  unlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const WINDOWS = { skip: process.platform !== "win32" };
const INSTALLER = new URL("../plugins/gr-simple-md/scripts/Install-Grsmd.ps1", import.meta.url);
const STAND_IN = String.raw`param([switch]$Plan, [switch]$Remove)
$line = "$PSScriptRoot|$($Plan.IsPresent)|$($Remove.IsPresent)"
[IO.File]::AppendAllText($env:GRSMD_INSTALL_TEST_LOG, $line + [Environment]::NewLine)
if ($Plan) { "Registry plan for $PSScriptRoot" }
exit 0
`;

/** @purity non-pure */
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "grsmd install \u65e5-"));
  t.after(/** @purity non-pure */ () => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const plugin = join(root, "plugin version \u65e5");
  const launcher = join(plugin, "launcher");
  const scripts = join(plugin, "scripts");
  const localAppData = join(root, "local data \u65e5");
  const temp = join(root, "temporary files");
  const stable = join(localAppData, "Programs", "grsmd");
  const callLog = join(root, "registration calls.txt");
  for (const folder of [launcher, scripts, localAppData, temp]) mkdirSync(folder, { recursive: true });

  const installer = join(scripts, "Install-Grsmd.ps1");
  copyFileSync(INSTALLER, installer);
  const sources = {
    "GRSMD.html": join(plugin, "GRSMD.html"),
    "Open-Grsmd.ps1": join(launcher, "Open-Grsmd.ps1"),
    "Grsmd.cs": join(launcher, "Grsmd.cs"),
    "grsmd.ico": join(launcher, "grsmd.ico"),
    "Register-Grsmd.ps1": join(launcher, "Register-Grsmd.ps1"),
  };
  writeFileSync(sources["GRSMD.html"], "<html>First page</html>\r\n");
  writeFileSync(sources["Open-Grsmd.ps1"], "exit 0\r\n");
  writeFileSync(sources["Grsmd.cs"], "class Grsmd {}\r\n");
  writeFileSync(sources["grsmd.ico"], Buffer.from([0, 0, 1, 0, 255]));
  writeFileSync(sources["Register-Grsmd.ps1"], STAND_IN);
  const powershell = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const env = { ...process.env, LOCALAPPDATA: localAppData, TEMP: temp, TMP: temp, GRSMD_INSTALL_TEST_LOG: callLog };

  /** @purity non-pure */
  function run(...args) {
    const result = spawnSync(powershell, [
      "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", installer, ...args,
    ], { cwd: root, env, windowsHide: true, encoding: "utf8", timeout: 30_000 });
    if (result.error) throw result.error;
    return { code: result.status, out: result.stdout.trim(), err: result.stderr.trim() };
  }

  return { callLog, localAppData, run, sources, stable, temp };
}

/** @purity semi-pure-mutable */
function installedBytes({ sources, stable }) {
  return Object.fromEntries(Object.keys(sources).map((name) => [name, readFileSync(join(stable, name))]));
}

/** @purity non-pure */
function install({ run }) {
  assert.deepEqual(run("-SkipRegistrationWindow"), { code: 0, out: "GRSMD files are installed.", err: "" });
}

test("should copy all five files to a fixed folder on a fresh install", WINDOWS, /** @purity non-pure */ (t) => {
  const setup = fixture(t);
  install(setup);
  assert.deepEqual(readdirSync(setup.stable).sort(), Object.keys(setup.sources).sort());
  for (const [name, bytes] of Object.entries(installedBytes(setup))) {
    assert.deepEqual(bytes, readFileSync(setup.sources[name]));
  }
  assert.equal(existsSync(setup.callLog), false);
});

test("should report all three statuses by comparing bytes", WINDOWS, /** @purity non-pure */ (t) => {
  const setup = fixture(t);
  assert.deepEqual(setup.run("-Status"), { code: 0, out: "GRSMD is not installed.", err: "" });
  install(setup);
  assert.deepEqual(setup.run("-Status"), { code: 0, out: "GRSMD is up to date.", err: "" });
  writeFileSync(setup.sources["grsmd.ico"], Buffer.from([0, 0, 1, 0, 254]));
  assert.deepEqual(setup.run("-Status"), { code: 0, out: "A GRSMD update is ready.", err: "" });
});

test("should replace installed bytes during an update", WINDOWS, /** @purity non-pure */ (t) => {
  const setup = fixture(t);
  install(setup);
  writeFileSync(setup.sources["GRSMD.html"], "<html>Second page</html>\n");
  writeFileSync(setup.sources["Grsmd.cs"], "class GrsmdUpdated {}\n");
  install(setup);
  for (const [name, bytes] of Object.entries(installedBytes(setup))) {
    assert.deepEqual(bytes, readFileSync(setup.sources[name]));
  }
  assert.deepEqual(readdirSync(setup.stable).sort(), Object.keys(setup.sources).sort());
});

test("should keep the previous set when staging a copy fails", WINDOWS, /** @purity non-pure */ (t) => {
  const setup = fixture(t);
  install(setup);
  const previous = installedBytes(setup);
  writeFileSync(setup.sources["GRSMD.html"], "<html>Unpublished page</html>\n");
  unlinkSync(setup.sources["grsmd.ico"]);
  const failed = setup.run("-SkipRegistrationWindow");
  assert.equal(failed.code, 1);
  assert.equal(failed.out, "");
  assert.match(failed.err, /^Install-Grsmd: [^\r\n]*grsmd\.ico[^\r\n]*$/i);
  assert.deepEqual(installedBytes(setup), previous);
  assert.deepEqual(readdirSync(setup.stable).sort(), Object.keys(previous).sort());
});

test("should remove only the installed files after running removal in the fixed folder", WINDOWS, /** @purity non-pure */ (t) => {
  const setup = fixture(t);
  install(setup);
  const foreign = join(setup.stable, "my notes \u65e5.txt");
  writeFileSync(foreign, "Keep this.");
  assert.deepEqual(setup.run("-Remove"), { code: 0, out: "GRSMD was removed.", err: "" });
  assert.deepEqual(readdirSync(setup.stable), ["my notes \u65e5.txt"]);
  assert.equal(readFileSync(foreign, "utf8"), "Keep this.");
  assert.equal(readFileSync(setup.callLog, "utf8").trim(), `${setup.stable}|False|True`);
  install(setup);
  unlinkSync(foreign);
  assert.equal(setup.run("-Remove").code, 0);
  assert.equal(existsSync(setup.stable), false);
});

test("should print the copy and registration plan without leaving installed or staged files", WINDOWS, /** @purity non-pure */ (t) => {
  const setup = fixture(t);
  const plan = setup.run("-Plan");
  assert.equal(plan.code, 0, plan.err);
  assert.equal(plan.err, "");
  for (const [name, source] of Object.entries(setup.sources)) {
    assert.ok(plan.out.split(/\r?\n/).includes(`Copy ${source} to ${join(setup.stable, name)}`));
  }
  assert.ok(plan.out.split(/\r?\n/).includes(`Registry plan for ${setup.stable}`));
  const [folder, isPlan, isRemove] = readFileSync(setup.callLog, "utf8").trim().split("|");
  assert.equal(isPlan, "True");
  assert.equal(isRemove, "False");
  assert.equal(existsSync(folder), false);
  assert.deepEqual(readdirSync(setup.localAppData), []);
  assert.deepEqual(readdirSync(setup.temp), []);

  install(setup);
  const previous = installedBytes(setup);
  const removalPlan = setup.run("-Plan", "-Remove");
  assert.equal(removalPlan.code, 0, removalPlan.err);
  assert.ok(removalPlan.out.split(/\r?\n/).includes(`Registry plan for ${setup.stable}`));
  assert.equal(readFileSync(setup.callLog, "utf8").trim().split(/\r?\n/).at(-1), `${setup.stable}|True|True`);
  assert.deepEqual(installedBytes(setup), previous);
});
