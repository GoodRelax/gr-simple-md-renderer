// Section: Command line
//
//   node tools/buildPlugin.mjs [--beta] [--source <repo>] [--ref <git ref>] [--launcher-ref <git ref>] [--revision <n>]
//   node tools/buildPlugin.mjs --check [the same options]     writes nothing
//
// --beta          take docs/grsmd-beta.html instead of docs/index.html (accepts a development build),
//                 and name the repository of the beta (REPOSITORY below) in the manifest, the READMEs and the tool
// --source        the GRSMD repository (default: the folder above tools/)
// --ref           the git ref to read the page, LICENSE and mcbsmd from (default: origin/main; --beta: required)
// --launcher-ref  the git ref to read launcher/ from (default: the value of --ref; --beta: required)
// Every copy comes from a git ref. --beta also stops when the page at --ref is not the page in the working folder,
// is older than the last change of the launcher, or is not newer than the beta of origin/main.
// --revision      the plugin changes and the page does not: version <page>-r<n>, so that users get the change
// Exit code: 0 done, 1 something differs or is missing, 2 usage.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const PLUGIN = join(ROOT, "plugins", "gr-simple-md");
const OWNER = "GoodRelax";
const REPOSITORY = { beta: "gr-simple-md-renderer", release: "gr-simple-md" };
const NAMED_FILES = [".claude-plugin/plugin.json", "README.md", "README-ja.md", "references/grsmd.md", "scripts/gqa.py"];
const LAUNCHER_FILES = ["Open-Grsmd.ps1", "Register-Grsmd.ps1", "Grsmd.cs", "grsmd.ico"].map((name) => `launcher/${name}`);
const LAUNCH_SLOT = "<!--grsmd-launch-slot-->";
const PAGE_VERSION = /data-build-version>\s*<span data-build-kind="(release|dev)">[^<]*<\/span>\s*<time datetime="(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ)">/g;
const PRIVATE = [/\bBOSS/, /\bSUB\b/, /\bPMO\b/, /JGQA/, /Sandbox/, /goodrelax-qa-/, /[A-Za-z]:[\\/]Users[\\/]/, /local_[0-9a-f]{8}/, /[\w.+-]+@[\w-]+\.[a-z]{2,}/i];

class Stop extends Error {}

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const exact = (bytes) => bytes;
const lf = (bytes) => Buffer.from(bytes.toString("utf8").replace(/\r\n/g, "\n"));
const MCBSMD_CHANGES = [
  ["allowed-tools: Write, Bash\n", ""],
  ["and opening the folder in Explorer.", "and opening its folder."],
  ["open the folder containing the file in Windows Explorer using `start <folder-path>`.",
    "open the folder that holds the file: `start <folder-path>` on Windows, `open <folder-path>` on Mac, `xdg-open <folder-path>` on Linux."],
];

/** @purity pure */
function portable(bytes) {
  let text = lf(bytes).toString("utf8").replace(/\u2014/g, "-");
  for (const [from, to] of MCBSMD_CHANGES) {
    if (!text.includes(from)) throw new Stop(`skills/mcbsmd/SKILL.md changed, so this text is gone: ${from.trim()}`);
    text = text.replace(from, () => to);
  }
  return Buffer.from(text);
}

/** @purity semi-pure-mutable */
function readSource(source, ref, file) {
  try {
    return execFileSync("git", ["show", `${ref}:${file}`], { cwd: source, maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
  } catch {
    throw new Stop(`cannot read ${file} of ${source} at ${ref}`);
  }
}

/** @purity pure */
function pageVersion(html, page, isBeta) {
  const found = [...html.matchAll(PAGE_VERSION)];
  const times = new Set(found.map((m) => m[2]));
  if (times.size !== 1) throw new Stop(`${page} shows no version, or more than one: ${[...times].join(", ") || "none"}`);
  if (!isBeta && found.some((m) => m[1] !== "release")) throw new Stop(`${page} is a development build, not a release`);
  return found[0][2].replace(/[-:]/g, "");
}

/** @purity semi-pure-mutable */
function checkBetaPage(source, page, ref, launcherRef, bytes, version, isSameAllowed) {
  const onDisk = join(source, page);
  if (existsSync(onDisk) && !lf(readFileSync(onDisk)).equals(lf(bytes))) {
    throw new Stop(`${page} in the working folder is not the one at ${ref}; commit the new page first`);
  }
  // Why: The beta page version marks its source commit, which must include the launcher's page changes.
  const seconds = Number(execFileSync("git", ["log", "-1", "--format=%ct", launcherRef, "--", ...LAUNCHER_FILES], { cwd: source }).toString());
  const changed = new Date(seconds * 1000).toISOString().replace(/\.\d+Z$/, "Z").replace(/[-:]/g, "");
  if (version < changed) throw new Stop(`${page} (${version}) is older than the launcher at ${launcherRef} (${changed}); build the beta again`);
  const published = pageVersion(readSource(source, "origin/main", page).toString("utf8"), `origin/main:${page}`, true);
  if (version < published || (version === published && !isSameAllowed)) {
    throw new Stop(`${page} at ${ref} (${version}) is not newer than the beta of origin/main (${published})`);
  }
}

/** @purity pure */
function withRepository(text, name) {
  return text
    .replace(/GoodRelax\/gr-simple-md(-renderer)?(?![\w-])/g, `${OWNER}/${name}`)
    .replace(/goodrelax\.github\.io\/gr-simple-md(-renderer)?(?=\/)/g, `${OWNER.toLowerCase()}.github.io/${name}`);
}

/** @purity semi-pure-mutable */
function filesOf(folder) {
  return readdirSync(folder, { withFileTypes: true }).flatMap(/** @purity semi-pure-mutable */ (entry) => {
    const path = join(folder, entry.name);
    if (entry.name === "__pycache__" || entry.name === "grsmd-launcher-personal-help.md") return [];
    return entry.isDirectory() ? filesOf(path) : [path];
  });
}

/** @purity semi-pure-mutable */
function problems(copies, version, name) {
  const bad = [];
  for (const file of NAMED_FILES) {
    const text = readFileSync(join(PLUGIN, file), "utf8");
    if (text !== withRepository(text, name)) bad.push(`${file} names another repository than ${OWNER}/${name}`);
  }
  for (const { from, to, bytes } of copies) {
    const path = join(PLUGIN, to);
    const compareBytes = to === "GRSMD.html" || LAUNCHER_FILES.includes(to) ? exact : lf;
    const have = existsSync(path) ? sha256(compareBytes(readFileSync(path))) : "missing";
    const want = sha256(compareBytes(bytes));
    if (have !== want) bad.push(`${to} is not ${from}: sha256 ${have}, expected ${want}`);
  }
  const manifest = JSON.parse(readFileSync(join(PLUGIN, ".claude-plugin", "plugin.json"), "utf8"));
  if (version && manifest.version.replace(/-r\d+$/, "") !== version) bad.push(`plugin.json has version ${manifest.version}, the page has ${version}`);
  const market = JSON.parse(readFileSync(join(ROOT, ".claude-plugin", "marketplace.json"), "utf8"));
  // Why: A one-entry catalogue lets the repository install command select the plugin immediately.
  if (market.plugins.length !== 1 || market.plugins[0].name !== manifest.name) bad.push("marketplace.json must list this one plugin and no other");
  if ("version" in market.plugins[0]) bad.push("marketplace.json must hold no version; plugin.json has it");
  for (const path of filesOf(PLUGIN)) {
    const file = relative(PLUGIN, path).replace(/\\/g, "/");
    if (/\.exe$/i.test(file)) {
      bad.push(`${file} is an executable; Windows builds the program after installation`);
      continue;
    }
    if (file === "GRSMD.html" || file === "launcher/grsmd.ico") continue;
    let text = readFileSync(path, "utf8");
    // Why: The original launcher help uses a sample account path.
    if (file === "launcher/Open-Grsmd.ps1" || file === "launcher/Register-Grsmd.ps1") {
      text = text.replace(/C:\\Users\\you\\AppData\\Local\\Programs\\grsmd(?=\\|[",\s])/g, "");
    }
    for (const pattern of PRIVATE) {
      const hit = pattern.exec(text);
      if (hit) bad.push(`${file} holds "${hit[0]}"`);
    }
  }
  return bad;
}

/** @purity non-pure */
function main() {
  let values;
  try {
    values = parseArgs({ options: { source: { type: "string", default: ROOT }, ref: { type: "string" },
      "launcher-ref": { type: "string" }, revision: { type: "string" }, beta: { type: "boolean", default: false },
      check: { type: "boolean", default: false } } }).values;
    if (values.revision !== undefined && !/^[1-9]\d*$/.test(values.revision)) throw new Error("--revision takes a number from 1");
    if (values.beta && !(values.ref && values["launcher-ref"])) throw new Error("--beta needs --ref and --launcher-ref");
    values.ref ??= "origin/main";
  } catch (error) {
    process.stderr.write(`buildPlugin: ${error.message}\n`);
    return 2;
  }
  try {
    const source = resolve(values.source);
    const page = values.beta ? "docs/grsmd-beta.html" : "docs/index.html";
    const name = values.beta ? REPOSITORY.beta : REPOSITORY.release;
    const launcherRef = values["launcher-ref"] ?? values.ref;
    const item = (ref, from, to, convert) => ({ from: `${ref}:${from}`, to, bytes: convert(readSource(source, ref, from)) });
    const copies = [
      item(values.ref, page, "GRSMD.html", exact),
      ...LAUNCHER_FILES.map((file) => item(launcherRef, file, file, exact)),
      item(values.ref, "LICENSE", "LICENSE", exact),
      item(values.ref, "skills/mcbsmd/SKILL.md", "skills/mcbsmd/SKILL.md", portable),
    ];
    const html = copies[0].bytes.toString("utf8");
    if (!html.includes(LAUNCH_SLOT)) throw new Stop(`${page} at ${values.ref} has no launch slot, so the launcher cannot open a file with it`);
    const version = pageVersion(html, page, values.beta);
    if (values.beta) checkBetaPage(source, page, values.ref, launcherRef, copies[0].bytes, version, values.check || values.revision !== undefined);
    if (!values.check) {
      for (const { to, bytes } of copies) {
        mkdirSync(dirname(join(PLUGIN, to)), { recursive: true });
        writeFileSync(join(PLUGIN, to), bytes);
      }
      for (const file of NAMED_FILES) {
        const path = join(PLUGIN, file);
        writeFileSync(path, withRepository(readFileSync(path, "utf8"), name));
      }
      const path = join(PLUGIN, ".claude-plugin", "plugin.json");
      const manifest = JSON.parse(readFileSync(path, "utf8"));
      manifest.version = version + (values.revision ? `-r${values.revision}` : "");
      writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`);
    }
    const bad = problems(copies, version, name);
    for (const line of bad) process.stderr.write(`buildPlugin: ${line}\n`);
    if (bad.length > 0) return 1;
    process.stdout.write(`OK GRSMD.html is ${copies[0].from}: ${copies[0].bytes.length} bytes, sha256 ${sha256(copies[0].bytes)}, version ${version}\n`);
    return 0;
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
    process.stderr.write(`buildPlugin: ${error.message}\n`);
    return 1;
  }
}

process.exitCode = main();
