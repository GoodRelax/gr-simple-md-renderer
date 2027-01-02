import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  readdirSync, realpathSync, rmSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

const PYTHON_FLAGS = ["-I", "-S", "-B", "-X", "utf8"];
const COMMAND_TIMEOUT_MS = 30_000;
const CHANGE_MARK = "\u{1f504}";
const OPEN_MARK = "\u2753";
const BOM = "\ufeff";
const PROJECT_FILE_EXAMPLES = new Set(["rulings.md", "decision-log.md", "docs/index.html", "output-style-spec.md"]);
const FILE_TEMPLATE = /(?:[\w.-]+\/)*<[a-z][\w-]*>(?:[\w.-]*| \(\d+\))\.(?:md|json)\b/gi;
const FILE_MENTION = /(?<![\w./<>-])(?:\.\.?\/)*(?:[\w.-]+\/)*[\w-][\w.-]*\.(?:md|py|ps1|html?|json|ya?ml|m?js|ts|css|txt|tsv|svg|png)(?![\w./-])/gi;
const LAUNCHER_NAMES = ["Open-Grsmd.ps1", "Register-Grsmd.ps1", "Grsmd.cs", "grsmd.ico"];

const LANGUAGES = [
  {
    lang: "ja",
    id: "AGQA",
    title: "\u4fdd\u5b58\u306e\u8a2d\u5b9a",
    question: "\u554f",
    answerField: "\u56de\u7b54:",
    decisions: "## \u6c7a\u5b9a\u4e8b\u9805",
    titles: ["\u4fdd\u5b58\u5834\u6240", "\u901a\u77e5\u65b9\u6cd5"],
    scene: "\u4fdd\u5b58\u306e\u305f\u3073\u306b\u9078\u3073\u76f4\u3059\u624b\u9593\u304c\u3042\u308a\u307e\u3059\u3002",
    options: [
      "| \u9078\u629e | \u5185\u5bb9 |",
      "|:---|:---|",
      "| **a\uff08\u63a8\u5968\uff09\u65e2\u5b9a** | \u3059\u3050\u306b\u4f7f\u3048\u307e\u3059 |",
      "| b \u6bce\u56de\u9078\u629e | \u8abf\u6574\u3067\u304d\u307e\u3059\u304c\u624b\u9593\u304c\u5897\u3048\u307e\u3059 |",
    ],
    decision: "\u65e2\u5b9a\u306e\u4fdd\u5b58\u5834\u6240\u3092\u4f7f\u3046",
    quotation: "\u300ca\u300d",
  },
  {
    lang: "en",
    id: "GQA",
    title: "Save settings",
    question: "Question",
    answerField: "Answer:",
    decisions: "## Decisions",
    titles: ["Save location", "Save notification"],
    scene: "Choosing again after each save takes time.",
    options: [
      "| Option | Content |",
      "|:---|:---|",
      "| **a (recommended) Use the default** | Save without another prompt |",
      "| b Choose each time | More control with an extra prompt |",
    ],
    decision: "Use the default save location",
    quotation: '"a"',
  },
];

const STANDARD_REPLY = { name: "standard", tagSuffix: "U", eol: "\n", bom: "" };
const REPLY_VARIANTS = [
  { ...STANDARD_REPLY, name: "missing-U", tagSuffix: "" },
  { ...STANDARD_REPLY, name: "crlf", eol: "\r\n" },
  { ...STANDARD_REPLY, name: "bom", bom: BOM },
  { ...STANDARD_REPLY, name: "crlf-and-bom-without-U", tagSuffix: "", eol: "\r\n", bom: BOM },
];

// Why: A clean profile still leaves OS programs discoverable on Windows.
const RUN_GQA = String.raw`
import os
import runpy
import sys

root, script, *args = sys.argv[1:]
root = os.path.normcase(os.path.realpath(root))
write_flags = os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC | os.O_APPEND
path_writes = {
    "os.chmod", "os.chown", "os.mkdir", "os.remove", "os.rmdir",
    "os.truncate", "os.utime", "os.setxattr", "os.removexattr",
}

def reject(event, detail):
    message = "SMOKE ISOLATION: " + event + " " + str(detail)
    print(message, file=sys.stderr)
    raise RuntimeError(message)

def check_path(event, path):
    if isinstance(path, int):
        if event == "open":
            return  # the hook checked the path when os.open made this descriptor
        reject(event, "file descriptor " + str(path))
    target = os.path.normcase(os.path.realpath(os.fsdecode(path)))
    if target != root and not target.startswith(root + os.sep):
        reject(event, target)

def audit(event, values):
    if event == "open" and values[2] & write_flags:
        check_path(event, values[0])
    elif event in path_writes:
        check_path(event, values[0])
    elif event == "os.rename":
        for path in values[:2]:
            check_path(event, path)
    elif event == "subprocess.Popen":
        # Why: On Windows the audit event can carry a null executable and a command line string.
        executable, command = values[:2]
        if executable == "git" or (executable is None and isinstance(command, str)
                                   and command.startswith("git check-ignore -q ")):
            raise FileNotFoundError("git is unavailable on the smoke-test PC")
        reject(event, command)
    elif event.startswith(("socket.", "os.startfile", "os.exec", "os.spawn", "os.posix_spawn", "winreg.")) or event in {
        "os.system", "os.link", "os.symlink",
    }:
        reject(event, values[0] if values else "")

sys.addaudithook(audit)
sys.argv = [script, *args]
runpy.run_path(script, run_name="__main__")
`;

const CHECK_PYTHON_IMPORTS = String.raw`
import ast
import importlib.util
from pathlib import Path
import sys

stdlib = getattr(sys, "stdlib_module_names", None)
for name in sys.argv[1:]:
    source = Path(name)
    if not Path(importlib.util.cache_from_source(name)).is_file():
        raise SystemExit("missing compiled bytecode for " + name)
    for node in ast.walk(ast.parse(source.read_bytes(), filename=name)):
        if isinstance(node, ast.Import):
            imports = [alias.name for alias in node.names]
        elif isinstance(node, ast.ImportFrom) and node.level == 0:
            imports = [node.module]
        else:
            continue
        for module in imports:
            top = module.split(".")[0]
            if any((source.parent / path).is_file() for path in (top + ".py", top + "/__init__.py")):
                continue
            if stdlib is not None:
                is_stdlib = top in stdlib
            else:
                is_stdlib = top == "winreg" or importlib.util.find_spec(top) is not None
            if not is_stdlib:
                raise SystemExit(f"{name}:{node.lineno} needs non-standard module {module}")
`;

/** @purity pure */
function requireThat(condition, reason) {
  if (!condition) throw new Error(reason);
}

const oneLine = (message) => String(message).replace(/\r?\n|\r/g, " / ").trim();
/** @purity pure */
const isInside = (root, path) => {
  /** Why: A different Windows drive gives an absolute relative path. */
  const name = relative(root, path);
  return name !== ".." && !name.startsWith(`..${sep}`) && !isAbsolute(name);
};

/** @purity semi-pure-mutable */
function readText(path) {
  return new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(path));
}

/** @purity semi-pure-mutable */
function readJson(path) {
  try {
    return JSON.parse(readText(path));
  } catch (error) {
    throw new Error(`${path}: ${error.message}`);
  }
}

/** @purity semi-pure-mutable */
function treeSnapshot(root) {
  const entries = new Map();
  /** @purity non-pure */
  function record(path) {
    const name = relative(root, path);
    const stat = lstatSync(path);
    requireThat(stat.isDirectory() || stat.isFile(), `expected a regular file or directory: ${path}`);
    const content = stat.isFile() ? createHash("sha256").update(readFileSync(path)).digest("hex") : "";
    entries.set(name, JSON.stringify([stat.mode, stat.mtimeMs, stat.ctimeMs, content]));
    if (stat.isDirectory()) {
      for (const child of readdirSync(path).sort()) record(join(path, child));
    }
  }
  record(root);
  return entries;
}

/** @purity pure */
function requireSameTree(before, after, label) {
  for (const name of new Set([...before.keys(), ...after.keys()])) {
    requireThat(before.get(name) === after.get(name), `${label} changed: ${name || "."}`);
  }
}

/** @purity semi-pure-mutable */
function readBundledFile(plugin, path) {
  requireThat(isInside(plugin, path), `reference leaves the plugin: ${path}`);
  requireThat(lstatSync(path).isFile(), `expected a bundled file: ${path}`);
  return readFileSync(path);
}

/** @purity semi-pure-mutable */
function checkReferences(plugin, path) {
  const text = readText(path);
  const links = /\]\(\s*(?:<([^>\r\n]+)>|([^\s)]+))(?:\s+"[^"]*")?\s*\)/g;
  for (const [, quoted, bare] of text.matchAll(links)) {
    const target = (quoted ?? bare).split("#")[0];
    if (!target || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(target)) continue;
    readBundledFile(plugin, resolve(dirname(path), decodeURIComponent(target)));
  }
  // Why: The docs also name files in shell examples and prose.
  const prose = text.replace(links, "").replace(/(?:<skill>|\$\{CLAUDE_PLUGIN_ROOT\})\//g, "")
    .replace(/(?:https?|file):\/\/[^\s`"'>)]+/gi, "")
    .replace(FILE_TEMPLATE, "").replace(/<[^<>\r\n]+>/g, "");
  for (const [name] of prose.matchAll(FILE_MENTION)) {
    if (PROJECT_FILE_EXAMPLES.has(name)) continue;
    const folder = name.startsWith(".") ? dirname(path) : plugin;
    const candidates = [resolve(folder, name)];
    if (!name.includes("/")) {
      candidates.unshift(join(dirname(path), name));
      candidates.push(join(plugin, name.endsWith(".py") ? "scripts" : "references", name));
    }
    const found = candidates.find((candidate) => isInside(plugin, candidate) && existsSync(candidate));
    requireThat(found, `${relative(plugin, path)} names missing file ${name}`);
    readBundledFile(plugin, found);
  }
}

/**
 * Why: cpSync of Node.js on Windows copies to a wrong place when the path holds a letter outside ASCII.
 * @purity non-pure
 */
function copyTree(from, to) {
  mkdirSync(to);
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    if (entry.isDirectory()) copyTree(join(from, entry.name), join(to, entry.name));
    else copyFileSync(join(from, entry.name), join(to, entry.name));
  }
}

/** @purity non-pure */
function checkReleaseFiles(plugin, source, expectedPage) {
  const manifest = readJson(join(plugin, ".claude-plugin", "plugin.json"));
  const catalogue = readJson(join(source, "..", "..", ".claude-plugin", "marketplace.json"));
  requireThat(typeof manifest.name === "string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(manifest.name),
    "plugin.json needs a valid plugin name");
  requireThat(catalogue.name === manifest.name, "marketplace and plugin names differ");
  requireThat(Array.isArray(catalogue.plugins) && catalogue.plugins.length === 1,
    "marketplace.json must list this one plugin");
  requireThat(catalogue.plugins[0]?.name === manifest.name &&
    catalogue.plugins[0]?.source === `./plugins/${manifest.name}`,
  "marketplace entry name or published source differs from plugin.json");

  for (const name of LAUNCHER_NAMES) {
    const bytes = readBundledFile(plugin, join(plugin, "launcher", name));
    requireThat(bytes.length > 0, `launcher/${name} is empty`);
  }
  const installer = readBundledFile(plugin, join(plugin, "scripts", "Install-Grsmd.ps1"));
  requireThat(installer.length > 0 && installer.every((byte) => byte < 128), "Install-Grsmd.ps1 must be nonempty ASCII");
  const lines = installer.toString("ascii").split(/\r\n|\r|\n/);
  const lineCount = lines.length - (lines.at(-1) === "" ? 1 : 0);
  requireThat(lineCount <= 220, `Install-Grsmd.ps1 has ${lineCount} lines; the limit is 220`);
  requireThat(![...treeSnapshot(plugin).keys()].some((name) => /\.exe$/i.test(name)), "the plugin contains an executable");

  const skillsFolder = join(plugin, "skills");
  const skills = readdirSync(skillsFolder, { withFileTypes: true })
    .filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  for (const name of ["grsmd-qa", "mcbsmd", "grsmd-setup"]) {
    requireThat(skills.includes(name), `missing skill ${name}`);
  }
  for (const name of skills) {
    const path = join(skillsFolder, name, "SKILL.md");
    const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(readText(path));
    const names = [...(frontmatter?.[1] ?? "").matchAll(/^name:[ \t]*(\S+)[ \t]*\r?$/gm)];
    requireThat(names.length === 1 && names[0][1] === name, `${relative(plugin, path)}: name must be ${name}`);
    checkReferences(plugin, path);
  }
  for (const name of ["decisions.md", "grsmd.md", "layout.md", "python.md"]) {
    readBundledFile(plugin, join(plugin, "references", name));
  }
  for (const name of treeSnapshot(join(plugin, "references")).keys()) {
    if (name.endsWith(".md")) checkReferences(plugin, join(plugin, "references", name));
  }

  const problems = [];
  if (typeof manifest.version !== "string" || !manifest.version.trim() || manifest.version.trim() === "0.0.0") {
    problems.push("plugin.json needs a release version");
  }
  try {
    const page = readBundledFile(plugin, join(plugin, "GRSMD.html"));
    requireThat(page.length > 0, "GRSMD.html is empty");
    if (expectedPage !== null) requireThat(page.equals(readFileSync(expectedPage)), "GRSMD.html differs from the supplied page");
  } catch (error) {
    problems.push(error.message);
  }
  requireThat(problems.length === 0, problems.join(" / "));
  return expectedPage === null ? "catalogue, skills, references, launcher, installer, version and page" :
    "catalogue, skills, references, launcher, installer, version and byte-identical page";
}

/** @purity non-pure */
function makeEnvironment(root) {
  const home = join(root, "home");
  const appData = join(home, "appdata");
  const scratch = join(root, "scratch");
  const bin = join(root, "empty bin");
  for (const path of [appData, scratch, bin]) mkdirSync(path, { recursive: true });
  const env = {
    HOME: home, USERPROFILE: home, APPDATA: appData, LOCALAPPDATA: appData,
    TEMP: scratch, TMP: scratch, TMPDIR: scratch, PATH: bin,
  };
  if (process.platform === "win32" && process.env.SystemRoot) {
    env.SystemRoot = process.env.SystemRoot;
  }
  return env;
}

/** @purity non-pure */
function findPython(cwd, env) {
  const isWindows = process.platform === "win32";
  const commands = isWindows ? [["python.exe"], ["py.exe", "-3"], ["python3.exe"]] : [["python3"], ["python"]];
  const searchFolders = (process.env.PATH ?? "").split(delimiter)
    .map((folder) => folder.replace(/^"|"$/g, ""))
    .filter((folder) => isAbsolute(folder) && !/(?:^|[\\/])WindowsApps(?:[\\/]|$)/i.test(folder));
  for (const [name, ...launcherArgs] of commands) {
    for (const folder of searchFolders) {
      const executable = join(folder, name);
      if (!existsSync(executable)) continue;
      const probe = spawnSync(executable, [...launcherArgs, ...PYTHON_FLAGS, "-c",
        "import sys; sys.exit(1) if sys.version_info < (3, 8) else print(sys.executable)"],
      { cwd, env, windowsHide: true, encoding: "utf8", timeout: COMMAND_TIMEOUT_MS });
      const actual = probe.stdout?.trim();
      if (probe.status === 0 && actual && isAbsolute(actual) && existsSync(actual)) return actual;
    }
  }
  throw new Error("Python 3.8 or later was not found on PATH");
}

/** @purity non-pure */
function runPython(context, cwd, args, label) {
  const run = spawnSync(context.python, [...PYTHON_FLAGS, ...args], {
    cwd, env: context.env, windowsHide: true, encoding: "utf8", timeout: COMMAND_TIMEOUT_MS,
    maxBuffer: 1024 * 1024,
  });
  const stderr = run.stderr ?? "";
  for (const line of stderr.split(/\r?\n/)) {
    if (line.startsWith("SMOKE ISOLATION:")) context.isolationProblems.push(line);
  }
  if (run.error) throw new Error(`${label}: ${run.error.message}`);
  requireThat(run.status === 0,
    `${label} (${run.signal ?? `exit ${run.status}`}): ${oneLine((stderr.trim() || run.stdout.trim()).slice(-1500))}`);
  return run.stdout.replace(/\r\n/g, "\n");
}

/** @purity pure */
function questionBlock(words, number, title) {
  return [
    `#### ${words.question} ${number}. ${title}`, "", words.scene, "",
    ...words.options, "", words.answerField, "",
  ].join("\n");
}

/** @purity non-pure */
function writeQuestions(draft, words) {
  const text = readText(draft);
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => line.startsWith(`#### ${OPEN_MARK} ${words.question} 1.`));
  const end = lines.findIndex((line, index) => index > start && line.startsWith("## "));
  requireThat(start >= 0 && end > start, "init did not write the localized question template");
  const questions = words.titles.map((title, index) => questionBlock(words, index + 1, title));
  lines.splice(start, end - start, questions.join("\n"), "");
  writeFileSync(draft, lines.join("\n"));
}

/** @purity non-pure */
function finishSheet(runGqa, sheet, words, openQuestions) {
  const output = runGqa("finish", sheet, "--wait", "2");
  requireThat(output.startsWith("OK wrote ") || output.includes("\nOK wrote "), "finish did not publish the sheet");
  requireThat(output.includes(`: ${openQuestions} open questions,`), `finish did not report ${openQuestions} open questions`);
  const text = readText(sheet).replace(/\r\n/g, "\n");
  requireThat(text.split("\n")[0] === words.id, `line 1 must contain ${words.id} alone`);
  return text;
}

/** @purity pure */
function checkDecision(text, words) {
  const lines = text.replaceAll(`${CHANGE_MARK} `, "").replaceAll("*", "").split("\n");
  const row = lines.find((line) => line.trimStart().startsWith(`| ${words.question} 1:`));
  requireThat(row, "the decision row for question 1 is missing");
  const [, , decision, ruling] = row.split("|");
  requireThat(decision?.trim() === words.decision, "question 1 has the wrong decision");
  requireThat(ruling?.includes(words.quotation) && /\d{4}-\d{2}-\d{2}/.test(ruling),
    "the decision is missing the user's quoted answer or its date");
}

/** @purity non-pure */
function runRound(context, words, reply) {
  const cwd = join(context.root, `${words.lang} ${reply.name}`);
  mkdirSync(cwd);
  const script = join(context.plugin, "scripts", "gqa.py");
  const runGqa = (...args) => runPython(context, cwd, ["-c", RUN_GQA, context.root, script, ...args], `gqa.py ${args[0]}`);
  const suggestion = runGqa("suggest", "--topic", "save settings", "--id", words.id);
  requireThat(suggestion.includes("\nGIT     not in a git repository\n"), "suggest did not continue without Git");
  const suggested = /^SHEET +(\.\/.+?) {3}\(/m.exec(suggestion);
  requireThat(suggested, "suggest did not return a project-relative sheet path");
  const sheet = resolve(cwd, suggested[1]);
  requireThat(isInside(cwd, sheet) && sheet.endsWith("-qa.md"), `unexpected sheet path: ${suggested[1]}`);

  const initialized = runGqa("init", sheet, "--title", words.title, "--lang", words.lang, "--id", words.id, "--keep", "gqa");
  const draft = join(dirname(sheet), "old", `${basename(sheet, ".md")}.draft.md`);
  requireThat(initialized.split("\n").includes(`DRAFT   ${draft}`), "init did not report the expected draft");
  writeQuestions(draft, words);

  const firstSheet = finishSheet(runGqa, sheet, words, 2);
  const firstHeading = `#### ${OPEN_MARK} ${words.question} 1. ${words.titles[0]}`;
  const secondHeading = `#### ${OPEN_MARK} ${words.question} 2. ${words.titles[1]}`;
  const lines = firstSheet.split("\n");
  const first = lines.indexOf(firstHeading);
  const second = lines.indexOf(secondHeading);
  const answer = lines.indexOf(words.answerField, first + 1);
  const hasTwoQuestions = first > 0 && answer > first && second > answer;
  requireThat(hasTwoQuestions, "the first sheet must have both open questions and a blank answer field");
  lines[0] += reply.tagSuffix;
  lines[answer] += " a";
  writeFileSync(sheet, reply.bom + lines.join(reply.eol));

  const started = runGqa("start", sheet);
  const answers = started.split("\n").filter((line) => line.startsWith("ANSWER  "));
  requireThat(answers.length === 1 && answers[0].startsWith(`ANSWER  ${words.question} 1.`),
    "start did not report exactly the answer to question 1");
  requireThat(started.split("\n").includes("     => a"), "start did not report the user's choice");
  const draftLines = readText(draft).split(/\r?\n/);
  const decisions = draftLines.indexOf(words.decisions);
  requireThat(decisions >= 0, "start did not keep the localized decisions heading");
  draftLines.splice(decisions + 1, 0, "", `| ${words.question} 1: ${words.titles[0]} | ${words.decision} | |`);
  writeFileSync(draft, draftLines.join("\n"));

  const lastSheet = finishSheet(runGqa, sheet, words, 1);
  const headings = lastSheet.split("\n").filter((line) => line.startsWith("#### "));
  requireThat(headings.length === 1 && headings[0] === secondHeading, "finish must leave only question 2 open");
  checkDecision(lastSheet, words);
  const saved = readFileSync(sheet, "utf8");
  requireThat(saved.startsWith(BOM) === Boolean(reply.bom), "finish changed the UTF-8 BOM");
  const hasExpectedEndings = reply.eol === "\r\n"
    ? saved.includes("\r\n") && !/[\r\n]/.test(saved.replaceAll("\r\n", ""))
    : !saved.includes("\r");
  requireThat(hasExpectedEndings, "finish changed the line endings");
}

/** @purity non-pure */
function checkRounds(context, variants) {
  const problems = [];
  for (const reply of variants) {
    for (const words of LANGUAGES) {
      try {
        runRound(context, words, reply);
      } catch (error) {
        problems.push(`${words.lang}/${reply.name}: ${error.message}`);
      }
    }
  }
  requireThat(problems.length === 0, problems.join(" / "));
  return `${variants.length * LANGUAGES.length} rounds completed`;
}

/** @purity non-pure */
function checkPythonFiles(context, copiedTree) {
  const sources = [...copiedTree.keys()].filter((name) => name.endsWith(".py"));
  requireThat(sources.includes(join("scripts", "gqa.py")), "missing scripts/gqa.py");
  const files = sources.map((name) => join(context.plugin, name));
  const cache = ["-X", `pycache_prefix=${join(context.root, "compiled")}`];
  runPython(context, context.plugin, [...cache, "-m", "py_compile", ...files], "py_compile");
  runPython(context, context.plugin, [...cache, "-c", CHECK_PYTHON_IMPORTS, ...files], "Python imports");
  return `${files.length} Python files compiled with standard-library and bundled imports`;
}

/** @purity non-pure */
function runStep(results, index, check) {
  try {
    results[index] = `OK ${index + 1} ${check()}`;
  } catch (error) {
    results[index] = `NG ${index + 1} ${oneLine(error.message)}`;
  }
}

/** @purity non-pure */
function main(args) {
  if (args.length < 1 || args.length > 2) {
    console.log("NG usage: node tools/pluginSmoke.mjs <plugin-folder> [expected-page]");
    return 1;
  }
  const results = Array(5);
  let root = null;
  try {
    const source = realpathSync(args[0]);
    requireThat(lstatSync(source).isDirectory(), "plugin argument must be a directory");
    const expectedPage = args[1] === undefined ? null : resolve(args[1]);
    const sourceBefore = treeSnapshot(source);
    const tempParent = realpathSync(tmpdir());
    requireThat(!isInside(source, tempParent), "the OS temporary directory is inside the source plugin");
    root = mkdtempSync(join(tempParent, "plugin smoke \u65e5-"));
    const plugin = join(root, "plugin");
    copyTree(source, plugin);
    const copiedBefore = treeSnapshot(plugin);
    const context = { root, plugin, env: makeEnvironment(root), python: null, isolationProblems: [] };
    runStep(results, 0, () => checkReleaseFiles(plugin, source, expectedPage));

    let pythonProblem = null;
    try {
      context.python = findPython(root, context.env);
    } catch (error) {
      pythonProblem = error;
    }
    /** @purity non-pure */
    function withPython(index, check) {
      if (pythonProblem) {
        results[index] = `NG ${index + 1} ${oneLine(pythonProblem.message)}`;
      } else {
        runStep(results, index, check);
      }
    }
    withPython(1, () => checkRounds(context, [STANDARD_REPLY]));
    withPython(2, () => checkRounds(context, REPLY_VARIANTS));
    withPython(4, () => checkPythonFiles(context, copiedBefore));
    runStep(results, 3, /** @purity non-pure */ () => {
      requireSameTree(sourceBefore, treeSnapshot(source), "source plugin");
      requireSameTree(copiedBefore, treeSnapshot(plugin), "copied plugin");
      requireThat(![...copiedBefore.keys()].some((name) => name.split(sep).includes("__pycache__")),
        "the plugin already contains __pycache__");
      requireThat(context.isolationProblems.length === 0, context.isolationProblems.join(" / "));
      requireThat(!pythonProblem, "Python was unavailable for the isolated checks");
      return "source and copied plugin unchanged, no __pycache__ or rejected outside operations";
    });
  } catch (error) {
    for (const index of results.keys()) {
      results[index] ??= `NG ${index + 1} setup: ${oneLine(error.message)}`;
    }
  } finally {
    if (root !== null) {
      try {
        rmSync(root, { recursive: true, force: true, maxRetries: 3 });
      } catch (error) {
        const previous = results[3]?.startsWith("NG ") ? `${results[3].slice(5)} / ` : "";
        results[3] = `NG 4 ${previous}temporary folder cleanup: ${oneLine(error.message)}`;
      }
    }
  }
  for (const result of results) console.log(result);
  return results.some((result) => result.startsWith("NG ")) ? 1 : 0;
}

process.exitCode = main(process.argv.slice(2));
