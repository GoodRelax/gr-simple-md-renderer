import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { CONFIG } from "../src/js/config.ts";
import { fileLog, forgetFileLog, installFakeFiles, pickFile, textOfFile, writeOutside } from "./fakeFiles.js";
import { drawAllDiagrams, dropFile, renderMarkdown, saveAsMarkdown, test, expect } from "./fixtures.js";

// Spec: SC-L01, SC-L07, SC-L10, SC-L11, INV-104, INV-105, INV-125, INV-143, INV-150.
// Why: The launcher copies the build in output/e2e, which npm run test:e2e makes.

const BUILD = join(process.cwd(), "output", "e2e", "index.html");
const SCRIPT = join(process.cwd(), "launcher", "Open-Grsmd.ps1");
// Why: A look for the file, because each worker and each run of any e2e file loads this one, and a start of PowerShell only to ask costs as much as the launcher.
const POWERSHELL = join(process.env.SystemRoot ?? "", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const PICTURES = "# Pictures\n\n![near](near.png)\n\n![below](images\\below.png)\n\n![other](%2e%2e/other/other.png)\n\n![web](https://web.invalid/web.png)\n\n![pc](//name.invalid/share/pc.png)\n\n```mermaid\nflowchart LR\n  A@{ img: \"near.png\", label: \"x\" } --> B\n```\n";
const NOTE = "# Launched heading\n\nInline $x^2$ math.\n\n```mermaid\ngraph LR\n  A --> B\n```\n";

test.skip(process.platform !== "win32", "the PowerShell launcher runs on Windows");

/**
 * Summary: The function shall open the copy.
 * Why: The fixtures' guard aborts every request outside the test server, so a page route, which wins over the guard's context route, lets through this one file:/// URL and nothing else.
 */
async function openCopy(page, path) {
  const url = pathToFileURL(path).href;
  await page.route(url, (route) => route.continue());
  await page.goto(url);
}

test.describe("Launch copies without a save helper", () => {
test.skip(({ browserName }) => browserName !== "chromium", "the existing launch copy cases use Chromium");
// Why: The tests share one worker and so the launches of beforeAll; fullyParallel started a PowerShell for each test, all at the same time.
test.describe.configure({ mode: "default" });

let dir;
let launcher;
const PICTURE_FILES = ["doc/near.png", "doc/images/below.png", "other/other.png"];
/** @type {Record<string, string>} */
const copies = {}; // Summary: The object shall hold the path of the launcher's copy for each launched file.
test.beforeAll(async () => {
  // Why: The antivirus scans a new 5 MB page at its first read by another program: 2 to 3 s on the quiet reference PC, up to 12 s on the busy one (Defender, 2026-12-24). GRSMD.html and the four copies take five scans, so 60 s at worst; the limit is twice that.
  test.setTimeout(120_000);
  dir = mkdtempSync(join(tmpdir(), "grsmd-launcher-e2e-"));
  copyFileSync(SCRIPT, join(dir, "Open-Grsmd.ps1"));
  copyFileSync(BUILD, join(dir, "GRSMD.html"));
  copies["note.md"] = await launch("note.md", NOTE);
  copies["app.js"] = await launch("app.js", "function hello() {\n  return 'world';\n}\n");
  copies["image.png"] = await launch("image.png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52]));
});
test.beforeAll(async () => {
  test.setTimeout(120_000);
  for (const folder of ["doc", "doc/images", "other"]) mkdirSync(join(dir, folder));
  for (const picture of PICTURE_FILES) writeFileSync(join(dir, picture), PNG);
  copies["pictures.md"] = await launch("doc/pictures.md", PICTURES);
});
test.afterAll(() => {
  launcher?.kill();
  if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

/**
 * Summary: The function shall run the launcher with -NoStart, end it as soon as its copy is written, and return the path of the copy.
 * Why: A launcher that is killed deletes nothing, so the copy stays for the tests however long they take, and no launcher waits beside them.
 */
async function launch(fileName, content) {
  writeFileSync(join(dir, fileName), content);
  const temp = join(dir, `tmp-${basename(fileName)}`);
  mkdirSync(temp);
  const child = (launcher = spawn(POWERSHELL, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(dir, "Open-Grsmd.ps1"), join(dir, fileName), "-NoStart", "-KeepSeconds", "60"], {
    env: { ...process.env, TEMP: temp, TMP: temp, LOCALAPPDATA: dir }, // Why: The fallback cases must work even on a PC with the program installed.
    windowsHide: true,
  }));
  const ended = new Promise((resolve) => child.on("exit", resolve));
  const copy = await new Promise((resolve, reject) => {
    let stdout = "";
    let stderr = "";
    child.stderr.on("data", (d) => (stderr += d));
    child.stdout.on("data", (d) => {
      stdout += d;
      const written = /Temporary copy: (.+\.html)\r?\n/.exec(stdout);
      if (written) resolve(written[1]);
    });
    child.on("close", (code) => reject(new Error(`the launcher ended with exit code ${code} and no copy: ${stderr}`)));
  });
  child.kill();
  await ended;
  expect(existsSync(copy)).toBe(true);
  expect(readdirSync(join(temp, "grsmd-launcher"))).toHaveLength(1);
  readFileSync(copy); // Why: The antivirus scans the copy here and not inside a test, whose limit then measures GRSMD.
  return copy;
}

test("AT-LAUNCH-40 (SC-L01) should open a .md file with a diagram and math as a dropped file, with the launch block gone", async ({ page }) => {
  await openCopy(page, copies["note.md"]);
  await expect(page.locator("body")).toHaveClass(/\bview-markdown\b/);
  await expect(page.locator("#preview h1")).toHaveText("Launched heading");
  await expect(page.locator("#preview .katex").first()).toBeVisible();
  await expect(page.locator("#preview svg").first()).toBeVisible();
  await expect(page.locator("#grsmd-launch-file")).toHaveCount(0);
});

test("AT-LAUNCH-41 (SC-L07) should open another text file in the code view", async ({ page }) => {
  await openCopy(page, copies["app.js"]);
  await expect(page.locator("body")).toHaveClass(/\bview-code\b/);
  await expect(page.locator("#fileInfo")).toContainText("app.js");
  await expect(page.locator("#preview")).toContainText("function hello()");
});

test("AT-LAUNCH-42 (SC-L07, INV-18) should refuse a file of a type GRSMD does not open (.png) with its message, as on a drop", async ({ page }) => {
  const messages = [];
  page.on("dialog", (dialog) => {
    messages.push(dialog.message());
    dialog.accept();
  });
  await openCopy(page, copies["image.png"]);
  await expect.poll(() => messages).toEqual([CONFIG.fileDrop.messages.notAllowed]);
  await expect(page.locator("body")).not.toHaveClass(/\bview-(markdown|code)\b/);
  await expect(page.locator("#grsmd-launch-file")).toHaveCount(0);
});

test("AT-LAUNCH-44 (INV-105) should put the launched file's full path on the clipboard and open the save dialog at [Save], and do neither after the save", async ({ page }) => {
  // Why: No test can drive the native save dialog, so a fake one records the call and keeps the written text.
  await page.addInitScript(() => {
    window.__e2eSaves = [];
    window.showSaveFilePicker = async (options) => {
      const record = { suggestedName: options?.suggestedName, text: "" };
      window.__e2eSaves.push(record);
      let lastModified = Date.now();
      return {
        kind: "file",
        name: "note.md",
        async queryPermission() {
          return "granted";
        },
        async requestPermission() {
          return "granted";
        },
        async createWritable() {
          return {
            async write(data) {
              record.text = typeof data === "string" ? data : new TextDecoder().decode(data);
            },
            async close() {
              lastModified = Date.now();
            },
            async abort() {},
          };
        },
        async getFile() {
          return new File([record.text], "note.md", { lastModified });
        },
      };
    };
  });
  await openCopy(page, copies["note.md"]);
  await expect(page.locator("#preview h1")).toHaveText("Launched heading");
  await page.evaluate(() => {
    window.__copied = [];
    window.addEventListener("copy", (e) => window.__copied.push(e.clipboardData.getData("text/plain")));
  });
  const save = page.locator("#saveBtn");
  await expect(save).toBeEnabled();
  await save.hover();
  await expect(save).toHaveAttribute("title", /paste it as the file name with (Ctrl|Cmd)\+V/);
  await save.click();
  await expect.poll(() => page.evaluate(() => window.__copied)).toEqual([join(dir, "note.md")]);
  await expect.poll(() => page.evaluate(() => window.__e2eSaves.map((r) => r.suggestedName))).toEqual(["note.md"]);
  await expect(page.locator("#toastContainer")).toContainText("Saved: note.md");
  // Why: The document has its file now, so [Save] needs no path and no dialog.
  await save.hover();
  await expect(save).toHaveAttribute("title", /^Save \((Ctrl|Cmd)\+S\)$/);
  await save.click();
  await page.waitForTimeout(300); // Why: Nothing tells that no copy and no dialog comes.
  expect(await page.evaluate(() => window.__copied)).toHaveLength(1);
  expect(await page.evaluate(() => window.__e2eSaves)).toHaveLength(1);
});

test("AT-LAUNCH-44b (INV-105, INV-55 (2)) should have no file for Reload in launched code before the first save, and the saved one for Save and Reload after it", async ({ page }) => {
  await page.addInitScript(installFakeFiles);
  await openCopy(page, copies["app.js"]);
  await expect(page.locator("#codeViewBody")).toContainText("hello");
  await page.evaluate(() => {
    window.__copied = [];
    window.addEventListener("copy", (e) => window.__copied.push(e.clipboardData.getData("text/plain")));
  });
  await pickFile(page, "app.js");
  await page.locator("#reloadBtn").click();
  await expect(page.locator("#toastContainer")).not.toBeEmpty();
  await expect.poll(() => fileLog(page)).toEqual([]);
  await page.locator("#saveBtn").click();
  await expect(page.locator("#toastContainer")).toContainText("Saved: app.js");
  await writeOutside(page, "app.js", "let later;\n");
  await page.locator("#reloadBtn").click();
  await expect(page.locator("#codeViewBody")).toContainText("later");
  await forgetFileLog(page);
  await page.locator("#saveBtn").click();
  await expect.poll(() => fileLog(page)).toContain("write app.js");
  await expect.poll(() => page.evaluate(() => window.__copied)).toEqual([join(dir, "app.js")]);
});

for (const [id, how, press] of /** @type {[string, string, (page: import("@playwright/test").Page) => Promise<void>][]} */ ([
  ["54", "[New Tab]", (page) => page.click("#newTabBtn")],
  ["55", "n", (page) => page.keyboard.press("n")],
])) {
  test(`AT-LAUNCH-${id} (SC-L10, INV-125) should open the GRSMD.html of the launch after the copy is gone, and keep the first tab, with ${how}`, async ({ page, context }) => {
    const original = pathToFileURL(join(dir, "GRSMD.html")).href;
    await context.route(original, (route) => route.continue()); // Why: The new tab is another page, so the route is on the context.
    const copy = join(dir, `copy-${id}.html`);
    linkSync(copies["note.md"], copy); // Why: The test deletes its copy, which the other tests need; a second name of the same file is not scanned again.
    await openCopy(page, copy);
    await expect(page.locator("#preview h1")).toHaveText("Launched heading");
    rmSync(copy);
    const opened = context.waitForEvent("page");
    await press(page);
    const tab = await opened;
    await expect(tab.locator("#newTabBtn")).toBeVisible();
    expect(new URL(tab.url()).href).toBe(original);
    await expect(tab.locator("#preview h1")).toHaveCount(0);
    await expect(page.locator("#preview h1")).toHaveText("Launched heading");
  });
}

test("AT-LAUNCH-65 (SC-L11, INV-143) should show the pictures of the document's folder at once, ask for the other folder, hold the web and another PC, and forget the folder with the next document", async ({ page }) => {
  const asked = [];
  page.on("dialog", (dialog) => {
    asked.push(dialog.message());
    void dialog.accept();
  });
  // Why: The clipboard belongs to the person at the PC, so a stand-in keeps what [Copy SVG] writes.
  await page.addInitScript(() => {
    window.ClipboardItem = class {
      constructor(parts) {
        window.__e2eCopied = parts["image/svg+xml"].text();
      }
    };
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write: async () => {} } });
  });
  for (const picture of PICTURE_FILES) await page.route(pathToFileURL(join(dir, picture)).href, (route) => route.continue());
  await openCopy(page, copies["pictures.md"]);
  /** Summary: The function shall give the alt of each picture that the browser has drawn. */
  const drawn = () => page.locator("#preview img").evaluateAll((images) => images.filter((image) => image.naturalWidth > 0).map((image) => image.alt));
  const held = page.locator("#preview .external-image-placeholder");
  await expect.poll(drawn).toEqual(["near", "below"]);
  await expect(held).toHaveCount(3);
  expect(asked).toEqual([]);

  // Spec: INV-147, AT-FPL-15.
  await page.locator('#preview img[alt="near"]').evaluate((image) => {
    const range = document.createRange();
    range.selectNode(image.parentElement);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await page.keyboard.press("Control+c");
  // Why: A real paste exposes the browser's HTML clipboard format in the file page.
  await page.evaluate(() => {
    const receiver = document.createElement("div");
    receiver.contentEditable = "true";
    receiver.addEventListener("paste", (event) => {
      event.preventDefault();
      event.stopPropagation();
      window.__previewCopyHtml = event.clipboardData.getData("text/html");
      receiver.remove();
    }, { once: true });
    document.body.appendChild(receiver);
    receiver.focus({ preventScroll: true });
  });
  await page.keyboard.press("Control+v");
  await expect.poll(() => page.evaluate(() => window.__previewCopyHtml)).toContain(pathToFileURL(join(dir, "doc/near.png")).href);

  // Spec: INV-143 (6).
  await drawAllDiagrams(page);
  await expect(page.locator("#preview .mermaid image")).toHaveAttribute("href", pathToFileURL(join(dir, "doc/near.png")).href);
  await page.getByRole("button", { name: "Copy SVG" }).click();
  await expect.poll(() => page.evaluate(() => window.__e2eCopied)).toContain('href="near.png"');
  // Why: The page writes the copy once, and the poll above has seen it, so one read shows its last state.
  expect(await page.evaluate(() => window.__e2eCopied)).not.toMatch(/file:|grsmd-launcher-e2e/);

  const { externalImage, otherFolderImage } = CONFIG.messages;
  await expect(held.first()).toHaveText(otherFolderImage.placeholder("other", join(dir, "other")));
  await held.first().click();
  await expect.poll(drawn).toEqual(["near", "below", "other"]);
  expect(asked).toEqual([otherFolderImage.consent]);
  await expect(held).toHaveText([externalImage.placeholder("web", "web.invalid"), externalImage.placeholder("pc", "name.invalid")]);

  await page.evaluate(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(["# Next\n\n![near](near.png)\n\n![other](../other/other.png)\n"], "next.md"));
    document.body.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }));
  });
  await expect(page.locator("#preview h1")).toHaveText("Next");
  await expect(page.locator("#preview img")).toHaveCount(0);
  await expect(held).toHaveCount(2);
  expect(asked).toEqual([otherFolderImage.consent]);
});
});

const PROGRAM_SOURCES = ["Grsmd.cs", "grsmd.ico"].map((name) => join(process.cwd(), "launcher", name));
const BEFORE = "# Before\n";
const AFTER = "# Edited\n";
const AFTER_OTHER_APP = "# Changed outside\n";
const HELPER_EXIT_MS = 25_000;
const SAVED = "Saved: note.md";
const LOST_PICK = "Direct saving stopped. Your changes are safe. Save will ask where to save.";
const LOST_DOWNLOAD = "Direct saving stopped. Your changes are safe. Save will download the file.";

/** Summary: The function shall build the program from its sources, as the launcher finds it, and return its path. */
function buildProgram(root) {
  const [source, icon] = PROGRAM_SOURCES.map((path) => join(root, basename(path)));
  for (const path of PROGRAM_SOURCES) copyFileSync(path, join(root, basename(path)));
  const framework = ["Framework64", "Framework"]
    .map((name) => join(process.env.SystemRoot, "Microsoft.NET", name, "v4.0.30319"))
    .find((folder) => existsSync(join(folder, "csc.exe")));
  if (!framework) throw new Error("The Windows C# compiler was not found");

  const hash = createHash("sha256").update(readFileSync(source)).update(readFileSync(icon)).digest("hex");
  const installed = join(root, "local", "grsmd-launcher");
  mkdirSync(installed, { recursive: true });
  const executable = join(installed, `grsmd-${hash}.exe`);
  const references = ["mscorlib.dll", "System.dll", "System.Core.dll"]
    .map((name) => `/reference:${join(framework, name)}`);
  execFileSync(join(framework, "csc.exe"), [
    "/nologo", "/noconfig", "/nostdlib+", "/target:winexe", "/optimize+", "/debug-", "/platform:anycpu",
    `/win32icon:${icon}`, ...references, `/out:${executable}`, source,
  ], { cwd: root, windowsHide: true, timeout: 30_000 });
  return executable;
}

function loopbackProcessId(port) {
  const sockets = execFileSync("netstat.exe", ["-ano", "-p", "tcp"], { encoding: "utf8", windowsHide: true, timeout: 5000 });
  const listener = sockets.split(/\r?\n/).map((line) => line.trim().split(/\s+/))
    .find(([protocol, local, remote]) => protocol === "TCP" && local === `127.0.0.1:${port}` && remote === "0.0.0.0:0");
  return listener ? Number(listener.at(-1)) : null;
}

function isProcessRunning(pid) {
  try {
    return process.kill(pid, 0);
  } catch (error) {
    if (error.code === "ESRCH") return false;
    throw error;
  }
}

function endHelper(executable, pid) {
  const stop = `
    $instances = Get-CimInstance Win32_Process -Filter "Name = '$env:GRSMD_E2E_HELPER_NAME'"
    foreach ($instance in $instances) {
      if ($instance.ExecutablePath -ine $env:GRSMD_E2E_HELPER_PATH) { continue }
      if ($env:GRSMD_E2E_HELPER_PID -and $instance.ProcessId -ne [int]$env:GRSMD_E2E_HELPER_PID) { continue }
      $process = Get-Process -Id $instance.ProcessId -ErrorAction SilentlyContinue
      if ($process) {
        Stop-Process -InputObject $process -Force -ErrorAction Stop
        if (-not $process.WaitForExit(5000)) { throw 'The test save helper is still running' }
      }
    }`;
  execFileSync(POWERSHELL, ["-NoProfile", "-NonInteractive", "-Command", stop], {
    env: {
      ...process.env,
      GRSMD_E2E_HELPER_NAME: basename(executable),
      GRSMD_E2E_HELPER_PATH: executable,
      GRSMD_E2E_HELPER_PID: pid ? String(pid) : "",
    },
    windowsHide: true, timeout: 20_000,
  });
}

function writeSource(root, name, text) {
  const folder = mkdtempSync(join(root, "doc-"));
  const path = join(folder, name);
  writeFileSync(path, text);
  return path;
}

async function launchFile(root, executable, path, { keepSeconds = 90 } = {}) {
  const temp = mkdtempSync(join(root, "copy-"));
  const program = spawn(executable, ["-GrsmdPath", join(root, "GRSMD.html"), path, "-NoStart", "-KeepSeconds", String(keepSeconds)], {
    env: { ...process.env, TEMP: temp, TMP: temp }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
  });
  const pid = program.pid;
  let output = "";
  for (const stream of [program.stdout, program.stderr]) stream.on("data", (chunk) => (output += chunk));
  // Why: The helper keeps serving browser requests after closing its output.
  await Promise.all([program.stdout, program.stderr].map((stream) => new Promise((resolve) => stream.once("close", resolve))));
  program.unref();
  const copy = /^Temporary copy: (.+\.html)\r?$/m.exec(output)?.[1];
  if (!copy) throw new Error(`The program did not prepare the copy: ${output}`);
  return { copy, pid };
}

function policyOf(html) {
  const policy = /<meta\b[^>]*http-equiv="Content-Security-Policy"[^>]*content="([^"]+)"/i.exec(html)?.[1];
  if (!policy) throw new Error("The page has no CSP");
  return policy;
}

async function openLinkedCopy(page, extraOrigins, copy) {
  const html = readFileSync(copy, "utf8");
  const link = /data-link-port="(\d+)" data-link-key="([0-9a-f]{64})"/.exec(html);
  if (!link) throw new Error("The launch block has no save helper");
  const [, port, key] = link;
  const origin = `http://127.0.0.1:${port}`;
  extraOrigins.allow(origin);
  const [response] = await Promise.all([
    page.waitForResponse((reply) => reply.url() === `${origin}/link` && reply.request().method() === "GET"),
    openCopy(page, copy),
  ]);
  expect(response.status()).toBe(200);
  const pid = loopbackProcessId(port);
  if (!pid) throw new Error("The save helper is no longer listening");
  return { key, pid, origin, policy: policyOf(html) };
}

/** Summary: The function shall return the paths of the new files that a save left beside the document. */
function newFilesBeside(path) {
  return readdirSync(dirname(path)).filter((name) => /^\.grsmd-[0-9a-f]{32}\.new$/.test(name)).map((name) => join(dirname(path), name));
}

/** Summary: The function shall hold a file as an editor does that lets others read it but not replace it. */
async function holdFile(path) {
  const script = "$file = [IO.File]::Open($env:GRSMD_E2E_HELD, 'Open', 'Read', 'Read'); try { 'held'; [void][Console]::ReadLine() } finally { $file.Dispose() }";
  const child = spawn(POWERSHELL, ["-NoProfile", "-NonInteractive", "-Command", script], { env: { ...process.env, GRSMD_E2E_HELD: path }, windowsHide: true });
  const closed = new Promise((resolve) => child.once("close", resolve));
  await new Promise((resolve, reject) => {
    child.stdout.once("data", resolve);
    child.once("close", () => reject(new Error("The file could not be held")));
  });
  return {
    release: () => {
      child.stdin.end();
      return closed;
    },
  };
}

async function editLaunchedFile(page, name, text) {
  if (name.endsWith(".md")) {
    await renderMarkdown(page, text);
    return;
  }
  await page.locator("#editBtn").click();
  await page.locator("textarea.code-edit-input").fill(text);
}

// Why: Native dialogs and the system clipboard belong to the person running the tests.
async function watchSaveEffects(page, hasPicker) {
  if (hasPicker) await page.addInitScript(installFakeFiles);
  await page.addInitScript(() => {
    window.__launchEffects = { copies: [], downloads: [], picks: [], storage: [], toasts: [] };
    const effects = window.__launchEffects;
    const execCommand = document.execCommand?.bind(document);
    document.execCommand = (command, ...args) => command === "copy" ? false : execCommand?.(command, ...args);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (text) => { effects.copies.push(text); } },
    });
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.hasAttribute("download")) effects.downloads.push(this.download);
      return click.call(this);
    };
    const monitors = [
      [window.Storage?.prototype, "setItem"],
      [window.IDBFactory?.prototype, "open"],
      [window.CacheStorage?.prototype, "open"],
      [window.StorageManager?.prototype, "getDirectory"],
    ];
    for (const [owner, name] of monitors) {
      if (typeof owner?.[name] !== "function") continue;
      const call = owner[name];
      owner[name] = function (...args) {
        effects.storage.push(name);
        return call.apply(this, args);
      };
    }
    const cookie = Object.getOwnPropertyDescriptor(Document.prototype, "cookie");
    if (cookie?.set) {
      Object.defineProperty(document, "cookie", {
        configurable: true,
        get: () => cookie.get.call(document),
        set: (value) => {
          effects.storage.push("cookie");
          cookie.set.call(document, value);
        },
      });
    }
    document.addEventListener("DOMContentLoaded", () => {
      new MutationObserver((entries) => {
        for (const entry of entries) {
          for (const toast of entry.addedNodes) effects.toasts.push(toast.textContent);
        }
      }).observe(document.getElementById("toastContainer"), { childList: true });
    });
  });
  await page.addInitScript((isAvailable) => {
    // Why: The save dialog stand-in can be loaded in any order relative to this init script.
    document.addEventListener("DOMContentLoaded", () => {
      const pick = window.showSaveFilePicker;
      window.showSaveFilePicker = isAvailable ? (options) => {
        window.__launchEffects.picks.push(options.suggestedName);
        return pick(options);
      } : undefined;
    });
  }, hasPicker);
}

const saveEffects = (page) => page.evaluate(() => window.__launchEffects);
const toastBox = (page) => page.locator("#toastContainer");
const conflict = (page) => page.locator("#saveConflictModal");
const diskText = (path) => readFileSync(path, "utf8");

test.describe("Opening and saving through the Windows program (INV-150)", () => {
  // Why: The cases share the helper that beforeAll builds, one build for each browser.
  test.describe.configure({ mode: "default" });

  let root;
  let helper;
  const processes = new Set();

  test.beforeAll(() => {
    test.setTimeout(120_000);
    root = mkdtempSync(join(tmpdir(), "grsmd-direct-e2e-"));
    copyFileSync(BUILD, join(root, "GRSMD.html"));
    copyFileSync(SCRIPT, join(root, "Open-Grsmd.ps1"));
    helper = buildProgram(root);
  });

  test.beforeEach(() => test.setTimeout(100_000));

  test.afterEach(async ({ context }) => {
    try {
      await Promise.all(context.pages().map((page) => page.close()));
    } finally {
      for (const pid of processes) {
        if (isProcessRunning(pid)) endHelper(helper, pid);
      }
      processes.clear();
    }
  });

  test.afterAll(() => {
    if (helper) endHelper(helper);
    if (root) rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  });

  async function opened(page, extraOrigins, path, keepSeconds) {
    const { copy } = await launchFile(root, helper, path, { keepSeconds });
    const link = await openLinkedCopy(page, extraOrigins, copy);
    processes.add(link.pid);
    await expect(page.locator("#saveBtn")).toBeEnabled();
    return link;
  }

  for (const name of ["note.md", "code.txt"]) {
    for (const press of ["Ctrl+S", "[Save]"]) {
      test(`AT-LAUNCH-85 (INV-150) should write ${name} without a picker, download or clipboard write on the first ${press}`, async ({ page, browserName, extraOrigins }) => {
        const isMarkdown = name.endsWith(".md");
        const content = isMarkdown ? BEFORE : "before\n";
        const changed = isMarkdown ? AFTER : "edited code\n";
        const path = writeSource(root, name, content);
        const hasPicker = browserName === "chromium";
        const consoleLines = [];
        const dialogs = [];
        page.on("console", (message) => consoleLines.push(message.text()));
        page.on("dialog", async (dialog) => {
          dialogs.push(dialog.type());
          await dialog.dismiss();
        });
        await watchSaveEffects(page, hasPicker);
        const { key, origin, policy } = await opened(page, extraOrigins, path);
        await editLaunchedFile(page, name, changed);
        if (press === "Ctrl+S") await page.keyboard.press("Control+s");
        else await page.locator("#saveBtn").click();

        await expect(toastBox(page)).toContainText(`Saved: ${name}`);
        await expect.poll(() => diskText(path)).toBe(changed);
        await expect.poll(async () => {
          const { copies, downloads, picks, storage } = await saveEffects(page);
          return { copies, downloads, picks, storage };
        }).toEqual({ copies: [], downloads: [], picks: [], storage: [] });
        await expect(page.locator("#grsmd-launch-file")).toHaveCount(0);
        expect(dialogs).toEqual([]);
        const original = policyOf(diskText(BUILD));
        expect(original).not.toContain("127.0.0.1");
        expect(policy).toBe(original.replace(/(\bconnect-src [^;]+)(;|$)/, `$1 ${origin}$2`));
        expect(consoleLines.some((line) => line.includes(key))).toBe(false);
        expect(diskText(path).includes(key)).toBe(false);
      });
    }
  }

  test("AT-LAUNCH-85a (INV-150) should write each further Ctrl+S into the same file, also after another program changed it and the user chose to overwrite", async ({ page, browserName, extraOrigins }) => {
    const hasPicker = browserName === "chromium";
    await watchSaveEffects(page, hasPicker);
    const path = writeSource(root, "note.md", BEFORE);
    await opened(page, extraOrigins, path);
    for (const text of [AFTER, "# Edited again\n", "# Edited a third time\n"]) {
      await renderMarkdown(page, text);
      await page.keyboard.press("Control+s");
      await expect.poll(() => diskText(path)).toBe(text);
    }
    writeFileSync(path, AFTER_OTHER_APP);
    await renderMarkdown(page, "# After the question\n");
    await page.keyboard.press("Control+s");
    await expect(conflict(page)).toBeVisible();
    expect(diskText(path)).toBe(AFTER_OTHER_APP);
    await page.locator("#saveConflictOverwriteBtn").click();
    await expect.poll(() => diskText(path)).toBe("# After the question\n");
    const { copies, downloads, picks } = await saveEffects(page);
    expect({ copies, downloads, picks }).toEqual({ copies: [], downloads: [], picks: [] });
    expect(readdirSync(dirname(path))).toEqual(["note.md"]);
  });

  test("AT-LAUNCH-86 (INV-21, INV-110) should reread the text and picture at r and Reload and ask before discarding edits", async ({ page, extraOrigins }) => {
    const image = "\n![local picture](near.svg)\n";
    const path = writeSource(root, "note.md", BEFORE + image);
    const picturePath = join(dirname(path), "near.svg");
    const writePicture = (width) => writeFileSync(picturePath, `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="20"><rect width="${width}" height="20" fill="blue"/></svg>`);
    writePicture(21);
    // Why: The guard of the fixtures stops each file outside the test server, and a reload adds a mark to the address of the picture.
    const pictureUrl = pathToFileURL(picturePath).href;
    await page.route((url) => url.href.split(/[?#]/)[0] === pictureUrl, (route) => route.continue());
    const heading = page.locator("#preview h1");
    const picture = page.locator("#preview img");
    await opened(page, extraOrigins, path);
    await expect(heading).toHaveText("Before");
    await expect.poll(() => picture.evaluate((element) => element.naturalWidth)).toBe(21);

    writeFileSync(path, AFTER_OTHER_APP + image);
    writePicture(37);
    await page.keyboard.press("r");
    await expect(heading).toHaveText("Changed outside");
    await expect.poll(() => picture.evaluate((element) => element.naturalWidth)).toBe(37);

    await renderMarkdown(page, AFTER + image);
    writeFileSync(path, "# On disk again\n" + image);
    writePicture(49);
    const messages = [];
    page.once("dialog", async (dialog) => {
      messages.push(dialog.message());
      await dialog.accept();
    });
    await page.locator("#reloadBtn").click();
    await expect(heading).toHaveText("On disk again");
    await expect.poll(() => picture.evaluate((element) => element.naturalWidth)).toBe(49);
    expect(messages).toEqual([CONFIG.messages.edit.unsavedConfirm]);
  });

  test("AT-LAUNCH-86a (INV-21) should reread a launched code file at r and Reload", async ({ page, extraOrigins }) => {
    const path = writeSource(root, "code.txt", "before reload\n");
    await opened(page, extraOrigins, path);
    const code = page.locator("#codeViewBody");
    await expect(code).toContainText("before reload");
    writeFileSync(path, "reloaded by key\n");
    await page.keyboard.press("r");
    await expect(code).toContainText("reloaded by key");
    writeFileSync(path, "reloaded by button\n");
    await page.locator("#reloadBtn").click();
    await expect(code).toContainText("reloaded by button");
  });

  test.describe("Write conflicts and failures", () => {
    test.use({ allowPageProblems: { texts: [
      /^console\.error: Failed to load resource: the server responded with a status of (?:409 \(Conflict\)|500 \(Internal Server Error\))$/,
      /^console\.error: Failed to load resource: (?:net::ERR_CONNECTION_REFUSED|Could not connect to the server\.)$/,
      // Why: WebKit on Windows names the ended helper in its own words when AT-LAUNCH-90 stops it before or during a write.
      /^console\.error: (?:Failed to load resource: )?(?:Could not connect to server|Failure when receiving data from the peer)$/,
      /^pageerror: \/127\.0\.0\.1:\d+\/write due to access control checks\.$/,
      // Why: AT-LAUNCH-90 ends the helper while its /link answer is open, and Windows then resets that connection.
      /^console\.error: Failed to load resource: net::ERR_CONNECTION_RESET$/,
      /^console\.error: (?:\[JavaScript Error: ")?Cross-Origin Request Blocked: .*http:\/\/127\.0\.0\.1:\d+\/(?:link|write)\. \(Reason: CORS request did not succeed\)\. Status code: \(null\)\.?(?:"\])?$/,
    ] } });

    test("AT-LAUNCH-87 (INV-111) should keep the disk file on Cancel and ask again if it changes before Overwrite writes", async ({ page, extraOrigins }) => {
      const path = writeSource(root, "note.md", BEFORE);
      const { origin } = await opened(page, extraOrigins, path);
      await renderMarkdown(page, AFTER);
      writeFileSync(path, AFTER_OTHER_APP);
      await page.locator("#saveBtn").click();
      await expect(conflict(page)).toBeVisible();
      await page.locator("#saveConflictCancelBtn").click();
      await expect(conflict(page)).toBeHidden();
      expect(diskText(path)).toBe(AFTER_OTHER_APP);

      let didChange = false;
      await page.route(`${origin}/write`, async (route) => {
        if (route.request().method() === "POST" && !didChange) {
          didChange = true;
          writeFileSync(path, "# Changed between check and write\n");
        }
        await route.continue();
      });
      await page.locator("#saveBtn").click();
      await expect(page.locator("#saveConflictTitle")).toHaveText("This file changed after you opened it");
      const rejected = page.waitForResponse((response) => response.url() === `${origin}/write` && response.status() === 409);
      await page.locator("#saveConflictOverwriteBtn").click();
      await rejected;
      await expect(conflict(page)).toBeVisible();
      expect(diskText(path)).toBe("# Changed between check and write\n");
      await page.locator("#saveConflictOverwriteBtn").click();
      await expect(toastBox(page)).toContainText(SAVED);
      await expect.poll(() => diskText(path)).toBe(AFTER);
    });

    test("AT-LAUNCH-87a (INV-111, INV-150) should send no write after Overwrite when the file cannot be read", async ({ page, browserName, extraOrigins }) => {
      const hasPicker = browserName === "chromium";
      await watchSaveEffects(page, hasPicker);
      const path = writeSource(root, "note.md", BEFORE);
      const { origin } = await opened(page, extraOrigins, path);
      await renderMarkdown(page, AFTER);
      const tooLarge = Buffer.alloc(5 * 1024 * 1024 + 1, "x");
      writeFileSync(path, tooLarge);
      const writes = [];
      page.on("request", (request) => {
        if (request.url() === `${origin}/write`) writes.push(request.method());
      });
      await page.locator("#saveBtn").click();
      await expect(page.locator("#saveConflictTitle")).toHaveText("File check failed");
      await page.locator("#saveConflictOverwriteBtn").click();
      await expect(toastBox(page)).toContainText(hasPicker ? LOST_PICK : LOST_DOWNLOAD);
      await expect.poll(async () => (await saveEffects(page)).toasts).toContain(CONFIG.messages.edit.saveFailed);
      expect(writes).toEqual([]);
      expect(readFileSync(path).equals(tooLarge)).toBe(true);
    });

    for (const when of ["before saving", "before a write arrives", "during the write of the new file", "after replacement"]) {
      test(`AT-LAUNCH-90 (INV-150, FS-47) should keep edits and restore ordinary Save when the helper ends ${when}`, async ({ page, browserName, extraOrigins }) => {
        const hasPicker = browserName === "chromium";
        const lost = hasPicker ? LOST_PICK : LOST_DOWNLOAD;
        await watchSaveEffects(page, hasPicker);
        const path = writeSource(root, "note.md", BEFORE);
        const { origin, pid } = await opened(page, extraOrigins, path);
        await renderMarkdown(page, AFTER);
        const save = page.locator("#saveBtn");
        await save.hover();
        await expect(save).toHaveAttribute("title", /^Save \(Ctrl\+S\)$/);

        const isReplaced = when === "after replacement";
        if (when !== "before saving") {
          const holder = when === "during the write of the new file" ? await holdFile(path) : null;
          try {
            if (isReplaced) {
              // Why: Losing the reply after the real exchange makes the disk result certain to the test and uncertain to the page.
              await page.evaluate((url) => {
                const send = window.fetch.bind(window);
                window.fetch = async (...args) => {
                  const response = await send(...args);
                  if (response.url === url && response.status === 200) throw new TypeError("Lost write response");
                  return response;
                };
              }, `${origin}/write`);
            } else {
              await page.route(`${origin}/write`, async (route) => {
                if (route.request().method() !== "POST") return route.continue();
                if (!holder) {
                  endHelper(helper, pid);
                  return route.continue();
                }
                // Why: The held file keeps the helper trying, so it still has the whole new file beside the document when it is ended.
                const written = expect.poll(() => newFilesBeside(path), { timeout: 10_000, intervals: [5] }).toHaveLength(1);
                await Promise.all([route.continue(), written.then(() => process.kill(pid))]);
              });
            }
            await save.click();
            // Why: A write already sent can wait for the full request limit after the connection ends.
            await expect.poll(async () => (await saveEffects(page)).toasts, { timeout: CONFIG.launcherLink.requestTimeoutMs + 5000 })
              .toContain(CONFIG.messages.edit.saveFailed);
          } finally {
            await holder?.release();
          }
          expect(newFilesBeside(path).map(diskText)).toEqual(holder ? [AFTER] : []);
        } else {
          endHelper(helper, pid);
        }

        await expect(toastBox(page)).toContainText(lost);
        await expect(save).toHaveAttribute("title", /Ctrl\+V/);
        await expect(page.locator("#editor")).toHaveValue(AFTER);
        await expect(page.locator("#preview h1")).toHaveText("Edited");
        await expect.poll(async () => (await saveEffects(page)).toasts).not.toContain(SAVED);
        expect(diskText(path)).toBe(isReplaced ? AFTER : BEFORE);
        if (isReplaced) {
          await renderMarkdown(page, BEFORE);
          await expect(page.locator("#preview h1")).toHaveText("Before");
          await expect(page).toHaveTitle(/^\* /);
          const questions = [];
          page.once("dialog", async (dialog) => {
            questions.push([dialog.type(), dialog.message()]);
            await dialog.dismiss();
          });
          await page.locator("#clearBtn").click();
          await expect.poll(() => questions).toEqual([["confirm", CONFIG.messages.edit.unsavedConfirm]]);
          await expect(page.locator("#editor")).toHaveValue(BEFORE);
          await renderMarkdown(page, AFTER);
        }
        await page.locator("#reloadBtn").click();
        await expect(toastBox(page)).toContainText(
          hasPicker ? CONFIG.codeView.reloadNoFileMsg : CONFIG.codeView.reloadUnavailableMsg,
        );

        if (hasPicker) await pickFile(page, "note.md");
        await save.click();
        await expect.poll(async () => {
          const { copies, downloads, picks, toasts } = await saveEffects(page);
          return { copies, downloads, picks, losses: toasts.filter((text) => text === lost) };
        }).toEqual({
          copies: [path],
          downloads: hasPicker ? [] : ["note.md"],
          picks: hasPicker ? ["note.md"] : [],
          losses: [lost],
        });
        if (hasPicker) await expect.poll(() => textOfFile(page, "note.md")).toBe(AFTER);
        if (isReplaced && hasPicker) await expect(page).not.toHaveTitle(/^\* /);
        if (isReplaced && !hasPicker) await expect(page).toHaveTitle(/^\* /);
        expect(diskText(path)).toBe(isReplaced ? AFTER : BEFORE);
      });
    }
  });

  test("AT-LAUNCH-88 (INV-112) should show the disk change on return and reload from the notice", async ({ page, context, extraOrigins }) => {
    const path = writeSource(root, "note.md", BEFORE);
    await opened(page, extraOrigins, path);
    const away = await context.newPage();
    await away.bringToFront();
    writeFileSync(path, AFTER_OTHER_APP);
    await page.bringToFront();
    // Why: Some headless projects give neither focus nor visibilitychange when a tab is brought to the front.
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    const notice = toastBox(page).locator(".toast-action", { hasText: "This file changed on disk." });
    await expect(notice).toHaveCount(1);
    await notice.getByRole("button", { name: "Reload" }).click();
    await expect(page.locator("#preview h1")).toHaveText("Changed outside");
  });

  for (const action of ["Clear", "another drop", "Save as", "closing the tab"]) {
    test(`AT-LAUNCH-89 (INV-150) should end the helper after ${action}`, async ({ page, extraOrigins }) => {
      await watchSaveEffects(page, true);
      const path = writeSource(root, "note.md", BEFORE);
      // Why: The helper also owns the initial copy and can stay until its deletion deadline.
      const { pid } = await opened(page, extraOrigins, path, 18);
      if (action === "Clear") {
        await page.locator("#clearBtn").click();
        await expect(page.locator("#preview h1")).toHaveCount(0);
      } else if (action === "another drop") {
        await dropFile(page, { name: "other.txt", text: "another code file\n" });
        await expect(page.locator("#codeViewBody")).toContainText("another code file");
      } else if (action === "Save as") {
        await pickFile(page, "another.md");
        await page.locator("#editBtn").click();
        await saveAsMarkdown(page);
        await expect(toastBox(page)).toContainText("Saved: another.md");
        await expect.poll(() => textOfFile(page, "another.md")).toBe(BEFORE);
      } else {
        await page.close();
      }
      await expect.poll(() => isProcessRunning(pid), { timeout: HELPER_EXIT_MS }).toBe(false);
    });
  }

  test("AT-LAUNCH-91 (INV-150) should save two distinct files independently", async ({ page, context, extraOrigins }) => {
    const first = writeSource(root, "note.md", BEFORE);
    const second = writeSource(root, "note.md", "# Second\n");
    const other = await context.newPage();
    await opened(page, extraOrigins, first);
    await opened(other, extraOrigins, second);
    await renderMarkdown(page, AFTER);
    await renderMarkdown(other, "# Edited second\n");
    await Promise.all([page.locator("#saveBtn").click(), other.locator("#saveBtn").click()]);
    await expect(toastBox(page)).toContainText(SAVED);
    await expect(toastBox(other)).toContainText(SAVED);
    expect([diskText(first), diskText(second)]).toEqual([AFTER, "# Edited second\n"]);
  });

  test("AT-LAUNCH-91a (INV-111, INV-150) should ask before the second tab overwrites the same file", async ({ page, context, extraOrigins }) => {
    const path = writeSource(root, "note.md", BEFORE);
    const other = await context.newPage();
    await opened(page, extraOrigins, path);
    await opened(other, extraOrigins, path);
    await renderMarkdown(page, AFTER);
    await renderMarkdown(other, "# Edited in the second tab\n");
    await page.locator("#saveBtn").click();
    await expect(toastBox(page)).toContainText(SAVED);
    await other.locator("#saveBtn").click();
    await expect(other.locator("#saveConflictTitle")).toHaveText("This file changed after you opened it");
    await other.locator("#saveConflictCancelBtn").click();
    await expect(conflict(other)).toBeHidden();
    expect(diskText(path)).toBe(AFTER);
  });

  test.describe("Relative links after a launcher save", () => {
    test.use({ allowPageProblems: { texts: [
      /^console\.error: Linked channel send for tab \d+ failed DataCloneError$/,
      // Why: The browser itself writes the refusal of the program to the console.
      /^console\.error: Failed to load resource: the server responded with a status of 403 \(Forbidden\)$/,
    ] } });

    test("AT-LAUNCH-92 (INV-125, INV-149, INV-150) should follow the ordinary relative-link path for a file that the program refuses, and open the original page at n after a save", async ({ page, context, browserName, extraOrigins }) => {
      const body = "# Edited\n\n[Go to target](linked/target.md)\n";
      const path = writeSource(root, "note.md", BEFORE);
      // Why: The program opens no file behind a folder that is a link, so the page goes on without the program.
      symlinkSync(dirname(writeSource(root, "target.md", "# Linked target\n")), join(dirname(path), "linked"), "junction");
      const original = pathToFileURL(join(root, "GRSMD.html")).href;
      await context.route(original, (route) => route.continue());
      const steps = [];
      if (browserName === "chromium") {
        await page.exposeFunction("noteFolderChoice", () => steps.push("picker"));
        // Why: Playwright cannot use the native folder picker. Matching the saved bytes still goes through FolderAccess and the real tab handover.
        await page.addInitScript((saved) => {
          Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => {} } });
          window.showDirectoryPicker = async (options) => {
            await window.noteFolderChoice();
            if (options.startIn) throw new Error("A launched reference reached the native picker");
            const folder = {
              getDirectoryHandle: async () => folder,
              getFileHandle: async (name) => ({
                kind: "file", name,
                queryPermission: async () => "granted",
                getFile: async () => new File([name === "note.md" ? saved : "# Linked target\n"], name),
              }),
            };
            return folder;
          };
        }, body);
      } else {
        await page.addInitScript(() => { window.showDirectoryPicker = undefined; });
      }
      const { origin } = await opened(page, extraOrigins, path);
      await renderMarkdown(page, body);
      await page.locator("#saveBtn").click();
      await expect(toastBox(page)).toContainText(SAVED);
      page.on("response", (response) => {
        const request = response.request();
        if (response.url() === `${origin}/open` && request.method() === "POST") {
          steps.push([request.method(), request.postData(), response.status()]);
        }
      });

      const relativeLink = page.getByRole("link", { name: "Go to target" });
      if (browserName === "chromium") {
        const [linked] = await Promise.all([context.waitForEvent("page"), relativeLink.click()]);
        await expect(linked.locator("#preview h1")).toHaveText("Linked target");
        await linked.close();
      } else {
        const messages = [];
        page.once("dialog", async (dialog) => {
          steps.push("alert");
          messages.push(dialog.message());
          await dialog.accept();
        });
        await relativeLink.click();
        await expect.poll(() => messages).toEqual([CONFIG.messages.link.notOpened("target.md")]);
      }
      expect(steps).toEqual([["POST", "linked/target.md", 403], browserName === "chromium" ? "picker" : "alert"]);

      await page.bringToFront();
      const [normal] = await Promise.all([context.waitForEvent("page"), page.keyboard.press("n")]);
      await expect(normal.locator("#newTabBtn")).toBeVisible();
      expect(new URL(normal.url()).href).toBe(original);
      await expect(normal.locator("#preview h1")).toHaveCount(0);
      await expect(page.locator("#preview h1")).toHaveText("Edited");
    });
  });

  test.describe("Linked files", () => {
    test.use({ allowPageProblems: { texts: [/^console\.error: Failed to load resource: the server responded with a status of 404 \(Not Found\)$/] } }); // Why: One link leads to no file.

    test("AT-LAUNCH-100 (INV-149 (7)) should open linked files in the folder of the document without a question and save each into its own file", async ({ page, context, extraOrigins }) => {
      const path = writeSource(root, "note.md", "# First\n\n[Go to chapter](sub/chapter%201.md#far)\n\n[Go to nothing](missing.md)\n");
      const chapter = join(dirname(path), "sub", "chapter 1.md");
      mkdirSync(dirname(chapter));
      writeFileSync(chapter, "# Chapter\n\n[Back](../note.md)\n");
      // Why: The program chooses the port and the copy of a linked file in the moment of the press. The routes let through only its copies and its four requests on loopback.
      await context.route(/^file:\/\/\/.*\/grsmd-launcher\/grsmd-launch-[^/]+\.html$/, (route) => route.continue());
      await context.route(/^http:\/\/127\.0\.0\.1:\d+\/(link|read|write|open)$/, (route) => route.continue());
      await context.addInitScript(() => {
        window.__pickers = [];
        window.__downloads = [];
        const click = HTMLAnchorElement.prototype.click;
        HTMLAnchorElement.prototype.click = function () {
          if (this.hasAttribute("download")) window.__downloads.push(this.download);
          return click.call(this);
        };
        if (window.showDirectoryPicker) window.showDirectoryPicker = async () => { window.__pickers.push("folder"); return null; };
        if (window.showSaveFilePicker) window.showSaveFilePicker = async () => { window.__pickers.push("save"); throw new DOMException("", "AbortError"); };
      });
      const messages = [];
      page.on("dialog", async (dialog) => {
        messages.push(dialog.message());
        await dialog.accept();
      });
      await opened(page, extraOrigins, path);
      const press = async (from, name) => {
        const [next] = await Promise.all([context.waitForEvent("page"), from.getByRole("link", { name }).click()]);
        return next;
      };

      const linked = await press(page, "Go to chapter");
      await expect(linked.locator("#preview h1")).toHaveText("Chapter");
      await expect.poll(() => linked.evaluate(() => window.opener)).toBeNull();
      await linked.bringToFront();
      await renderMarkdown(linked, "# Chapter edited\n\n[Back](../note.md)\n");
      await linked.keyboard.press("Control+s");
      await expect(toastBox(linked)).toContainText("Saved: chapter 1.md");
      expect(diskText(chapter)).toBe("# Chapter edited\n\n[Back](../note.md)\n");
      expect(diskText(path)).toContain("# First");

      writeFileSync(chapter, AFTER_OTHER_APP);
      await renderMarkdown(linked, "# Chapter again\n\n[Back](../note.md)\n");
      await linked.keyboard.press("Control+s");
      await expect(conflict(linked)).toBeVisible();
      await linked.locator("#saveConflictCancelBtn").click();
      expect(diskText(chapter)).toBe(AFTER_OTHER_APP);

      // Why: The first page can close, and the linked one still opens the files of the same folder.
      await page.bringToFront();
      await page.getByRole("link", { name: "Go to nothing" }).click();
      await expect.poll(() => messages).toEqual([CONFIG.messages.linkedDocuments.notFound("missing.md")]);
      const saveEffectsOf = (tab) => tab.evaluate(() => [window.__pickers, window.__downloads]);
      await expect.poll(() => saveEffectsOf(page)).toEqual([[], []]);
      await page.close();
      await linked.bringToFront();
      const back = await press(linked, "Back");
      await expect(back.locator("#preview h1")).toHaveText("First");
      await back.bringToFront();
      const returned = "# First edited on return\n";
      await renderMarkdown(back, returned);
      await back.keyboard.press("Control+s");
      await expect(toastBox(back)).toContainText(SAVED);
      await expect.poll(() => [diskText(path), diskText(chapter)]).toEqual([returned, AFTER_OTHER_APP]);
      for (const tab of [linked, back]) await expect.poll(() => saveEffectsOf(tab)).toEqual([[], []]);
    });
  });

  test("AT-LAUNCH-102 (INV-150 (1)) should send no content to another program that has the port of the ended one", async ({ page, browserName, extraOrigins }) => {
    const hasPicker = browserName === "chromium";
    await watchSaveEffects(page, hasPicker);
    const path = writeSource(root, "note.md", BEFORE);
    const { copy } = await launchFile(root, helper, path);
    const port = Number(/data-link-port="(\d+)"/.exec(diskText(copy))?.[1]);
    process.kill(loopbackProcessId(port));
    await expect.poll(() => loopbackProcessId(port)).toBeNull();
    const asked = [];
    const other = createServer((request, response) => {
      asked.push(`${request.method} ${request.url}`);
      const allowed = { "Access-Control-Allow-Origin": "null", "Access-Control-Allow-Headers": "X-Grsmd-Key, X-Grsmd-Base", "Access-Control-Allow-Methods": "GET, POST" };
      response.writeHead(request.method === "OPTIONS" ? 204 : 200, allowed);
      if (request.method === "OPTIONS") response.end();
      else response.write("."); // Why: The answer stays open, as the one of the program does.
    });
    await new Promise((resolve) => other.listen(port, "127.0.0.1", resolve));
    try {
      extraOrigins.allow(`http://127.0.0.1:${port}`);
      await openCopy(page, copy);
      await expect(page.locator("#preview h1")).toHaveText("Before");
      await expect(toastBox(page)).toContainText(hasPicker ? LOST_PICK : LOST_DOWNLOAD);
      await renderMarkdown(page, AFTER);
      if (hasPicker) await pickFile(page, "note.md");
      await page.locator("#saveBtn").click();
      await expect.poll(async () => { const { picks, downloads } = await saveEffects(page); return [...picks, ...downloads]; }).toEqual(["note.md"]);
      expect(asked).toContain("GET /link");
      expect(asked.filter((line) => !line.endsWith(" /link"))).toEqual([]);
      expect(diskText(path)).toBe(BEFORE);
    } finally {
      other.closeAllConnections();
      await new Promise((resolve) => other.close(resolve));
    }
  });

  test("AT-LAUNCH-101 (INV-150 (2-a), INV-18) should let the helper end when GRSMD refuses the opened file", async ({ page, extraOrigins }) => {
    const messages = [];
    page.on("dialog", async (dialog) => {
      messages.push(dialog.message());
      await dialog.accept();
    });
    const keepSeconds = 5;
    const path = writeSource(root, "note.txt", "binary\0text");
    const { copy, pid } = await launchFile(root, helper, path, { keepSeconds });
    processes.add(pid);
    const port = /data-link-port="(\d+)"/.exec(diskText(copy))?.[1];
    if (!port) throw new Error("The launch block has no save helper");

    const origin = `http://127.0.0.1:${port}`;
    extraOrigins.allow(origin);
    const [request] = await Promise.all([
      page.waitForRequest((request) => request.url() === `${origin}/link` && request.method() === "GET"),
      openCopy(page, copy),
    ]);
    await expect.poll(() => messages).toEqual([CONFIG.fileDrop.messages.binaryFile]);
    const response = await request.response();
    if (response) {
      expect(response.status()).toBe(200);
    } else {
      await expect.poll(() => request.failure()?.errorText ?? "")
        .toMatch(/^(?:net::ERR_ABORTED|NS_BINDING_ABORTED|(?:Load request )?cancell?ed)$/i);
    }

    const linkEndGraceMs = 5_000;
    const linkAnswerTimeoutMs = 30_000;
    const processExitMarginMs = 5_000;
    // Why: The browser can cancel before seeing headers even if the helper finishes sending and starts its grace period.
    const exitTimeoutMs = Math.max(keepSeconds * 1_000, linkEndGraceMs + (response ? 0 : linkAnswerTimeoutMs))
      + processExitMarginMs;
    await expect.poll(() => isProcessRunning(pid), { timeout: exitTimeoutMs }).toBe(false);
  });

  test("AT-LAUNCH-93 (INV-104, INV-105) should keep the ordinary save path without link attributes", async ({ page, browserName }) => {
    const hasPicker = browserName === "chromium";
    await watchSaveEffects(page, hasPicker);
    const path = writeSource(root, "note.md", BEFORE);
    const temp = mkdtempSync(join(root, "unlinked-"));
    mkdirSync(join(root, "no-helper"));
    const child = spawn(POWERSHELL, [
      "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(root, "Open-Grsmd.ps1"),
      path, "-NoStart", "-KeepSeconds", "60",
    ], {
      env: { ...process.env, TEMP: temp, TMP: temp, LOCALAPPDATA: join(root, "no-helper") },
      windowsHide: true,
    });
    const ended = new Promise((resolve) => child.once("close", resolve));
    try {
      const copy = await new Promise((resolve, reject) => {
        let output = "";
        child.stdout.on("data", (chunk) => {
          output += chunk;
          const path = /Temporary copy: (.+\.html)\r?\n/.exec(output)?.[1];
          if (path) resolve(path);
        });
        child.once("error", reject);
        child.once("close", () => reject(new Error("The launcher ended before preparing the unlinked copy")));
      });
      const html = diskText(copy);
      const block = /<script\b[^>]*id="grsmd-launch-file"[^>]*>/.exec(html)?.[0];
      expect(block).toBeTruthy();
      expect(block).not.toMatch(/data-link-(?:port|key)=/);
      expect(policyOf(html)).toBe(policyOf(diskText(BUILD)));

      await openCopy(page, copy);
      await expect(page.locator("#preview h1")).toHaveText("Before");
      if (hasPicker) await pickFile(page, "note.md");
      await page.locator("#saveBtn").click();
      await expect.poll(async () => {
        const { copies, picks, downloads } = await saveEffects(page);
        return { copies, picks, downloads };
      }).toEqual({ copies: [path], picks: hasPicker ? ["note.md"] : [], downloads: hasPicker ? [] : ["note.md"] });
      if (hasPicker) await expect.poll(() => textOfFile(page, "note.md")).toBe(BEFORE);
      expect(diskText(path)).toBe(BEFORE);
    } finally {
      child.kill();
      await ended;
    }
  });
});
