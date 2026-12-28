import { spawn } from "node:child_process";
import { copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import { CONFIG } from "../src/js/config.ts";
import { fileLog, forgetFileLog, installFakeFiles, pickFile, writeOutside } from "./fakeFiles.js";
import { drawAllDiagrams, test, expect } from "./fixtures.js";

// Spec: SC-L01, SC-L07, SC-L10, SC-L11, INV-104, INV-105, INV-125, INV-143.
// Why: The launcher copies the build in output/e2e, which npm run test:e2e makes.
// Why: The launcher targets Edge and Chrome on Windows, so these tests run in Chromium only.

const BUILD = join(process.cwd(), "output", "e2e", "index.html");
const SCRIPT = join(process.cwd(), "launcher", "Open-Grsmd.ps1");
// Why: A look for the file, because each worker and each run of any e2e file loads this one, and a start of PowerShell only to ask costs as much as the launcher.
const POWERSHELL = join(process.env.SystemRoot ?? "", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const PICTURES = "# Pictures\n\n![near](near.png)\n\n![below](images\\below.png)\n\n![other](%2e%2e/other/other.png)\n\n![web](https://web.invalid/web.png)\n\n![pc](//name.invalid/share/pc.png)\n\n```mermaid\nflowchart LR\n  A@{ img: \"near.png\", label: \"x\" } --> B\n```\n";
const NOTE = "# Launched heading\n\nInline $x^2$ math.\n\n```mermaid\ngraph LR\n  A --> B\n```\n";

test.skip(({ browserName }) => browserName !== "chromium" || process.platform !== "win32" || !existsSync(POWERSHELL), "the launcher runs on Windows; the copy is checked in Chromium");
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
 * Summary: The function shall open the copy.
 * Why: The fixtures' guard aborts every request outside the test server, so a page route, which wins over the guard's context route, lets through this one file:/// URL and nothing else.
 */
async function openCopy(page, path) {
  const url = pathToFileURL(path).href;
  await page.route(url, (route) => route.continue());
  await page.goto(url);
}

/**
 * Summary: The function shall run the launcher with -NoStart, end it as soon as its copy is written, and return the path of the copy.
 * Why: A launcher that is killed deletes nothing, so the copy stays for the tests however long they take, and no launcher waits beside them.
 */
async function launch(fileName, content) {
  writeFileSync(join(dir, fileName), content);
  const temp = join(dir, `tmp-${basename(fileName)}`);
  mkdirSync(temp);
  const child = (launcher = spawn(POWERSHELL, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(dir, "Open-Grsmd.ps1"), join(dir, fileName), "-NoStart", "-KeepSeconds", "60"], {
    env: { ...process.env, TEMP: temp, TMP: temp }, // Why: The copy goes under TEMP (PL-14), so the launcher gets a TEMP of the test and not the real one.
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
