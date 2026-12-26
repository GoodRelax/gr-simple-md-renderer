import { CONFIG } from "../src/js/config.ts";
import { test, expect, dropFile, saveAsMarkdown } from "./fixtures.js";

const NOTE = { name: "note.md", text: "# Note\n\nBody line.\n", type: "text/markdown" };

async function openNoteWithPalette(page) {
  await page.goto("/");
  await dropFile(page, NOTE);
  await expect(page.locator("#preview h1")).toHaveText("Note");
  await page.locator("#editBtn").click();
  await expect(page.locator("#paletteSaveAs")).toBeVisible();
}

test("INV-26 should download the file at Save as when the browser cannot write in place", async ({ page }) => {
  // Why: Chromium has showSaveFilePicker, so the test hides it, and every browser takes the download path that Firefox and Safari take for real.
  // Why: The blob that the app gives the link is read in the page, because on a loaded Windows machine Chromium (with Playwright) cancels some downloads even for a page that only clicks a blob link and never revokes its URL (review CR-1).
  await page.addInitScript(() => {
    window.showSaveFilePicker = undefined;
    window.__e2eBlobs = [];
    window.__e2eBlobUrls = [];
    const create = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob) => {
      const url = create(blob);
      window.__e2eBlobs.push(blob);
      window.__e2eBlobUrls.push(url);
      return url;
    };
  });
  await openNoteWithPalette(page);

  const downloadPromise = page.waitForEvent("download");
  await saveAsMarkdown(page);
  const download = await downloadPromise;

  // Why: The toast comes first, because it goes after CONFIG.codeView.toastDurationMs (3 s).
  await expect(page.locator("#toastContainer")).toContainText("note.md");
  expect(download.suggestedFilename()).toBe("note.md");
  const saved = await page.evaluate(async () => ({
    count: window.__e2eBlobs.length,
    type: window.__e2eBlobs[0]?.type,
    text: await window.__e2eBlobs[0]?.text(),
    url: window.__e2eBlobUrls[0],
  }));
  const { url, ...blob } = saved;
  expect(blob).toEqual({ count: 1, type: "text/markdown;charset=utf-8", text: NOTE.text });
  // Why: The download must be that blob, not some other URL (review R2-1).
  expect(url).toMatch(/^blob:/);
  expect(download.url()).toBe(url);
});

/**
 * Summary: The function shall run in the page and give it a save dialog that records each call and returns an in-memory file handle that keeps what was written.
 * Why: The native save dialog cannot be automated.
 */
function keepingSaveDialog(name) {
  window.__e2eSaves = [];
  window.showSaveFilePicker = async (options) => {
    const record = { suggestedName: options?.suggestedName, chunks: [], closed: false };
    window.__e2eSaves.push(record);
    let lastModified = Date.now();
    return {
      kind: "file",
      name,
      async requestPermission() {
        return "granted";
      },
      async createWritable() {
        return {
          async write(data) {
            record.chunks.push(typeof data === "string" ? data : new TextDecoder().decode(data)); // Why: A code file is written as bytes.
          },
          async close() {
            record.closed = true;
            lastModified = Date.now();
          },
          async abort() {
            record.aborted = true;
          },
        };
      },
      async getFile() {
        return new File([record.chunks.join("")], name, { lastModified });
      },
    };
  };
}

test("INV-33 should write through showSaveFilePicker at Save as (fake picker)", async ({ page }) => {
  await page.addInitScript(keepingSaveDialog, "chosen.md");
  await openNoteWithPalette(page);

  await saveAsMarkdown(page);
  await expect(page.locator("#toastContainer")).toContainText("Saved: chosen.md");

  const saves = await page.evaluate(() => window.__e2eSaves);
  expect(saves).toHaveLength(1);
  expect(saves[0].suggestedName).toBe("note.md");
  expect(saves[0].closed).toBe(true);
  expect(saves[0].chunks.join("")).toBe(NOTE.text);
});

/**
 * Spec: INV-108, INV-109.
 * Summary: The function shall give the page a fake save dialog, which ends with AbortError ("abort") or returns an in-memory file named "secret-name.md" ("write"), and keep the blobs that the page downloads.
 * Why: Edge 156 ends its dialog with AbortError after [Save] (R5).
 */
function fakeSaveDialog(pickerMode) {
  window.__e2eBlobs = [];
  const create = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (blob) => {
    window.__e2eBlobs.push(blob);
    return create(blob);
  };
  window.showSaveFilePicker = async () => {
    if (pickerMode === "abort") throw new DOMException("The user aborted a request.", "AbortError");
    return {
      kind: "file",
      name: "secret-name.md",
      async requestPermission() {
        return "granted";
      },
      async createWritable() {
        return { async write() {}, async close() {}, async abort() {} };
      },
      async getFile() {
        return new File([""], "secret-name.md", { lastModified: Date.now() });
      },
    };
  };
}

test("INV-108 should show Not saved. with [Download] when a save dialog ends with AbortError, and download the document at [Download]", async ({ page }) => {
  await page.addInitScript(fakeSaveDialog, "abort");
  await openNoteWithPalette(page);

  await saveAsMarkdown(page);
  const toast = page.locator("#toastContainer .toast-action");
  await expect(toast).toContainText("Not saved.");
  const button = toast.getByRole("button", { name: "Download" });
  await expect(button).toBeVisible();
  // Why: The number of blobs only grows, so a download that nobody asked for would stand here.
  expect(await page.evaluate(() => window.__e2eBlobs.length)).toBe(0);

  const downloadPromise = page.waitForEvent("download");
  await button.click(); // Why: Only a real click shows that the toast takes the press (pointer-events).
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("note.md");
  await expect(page.locator("#toastContainer")).toContainText("Downloading: note.md. It's still not saved.");
  await expect(toast).toHaveCount(0);
  const saved = await page.evaluate(async () => ({ count: window.__e2eBlobs.length, text: await window.__e2eBlobs[0]?.text() }));
  expect(saved).toEqual({ count: 1, text: NOTE.text });
});

test("INV-109 should write one line on the console for each save step, with no names, paths or text", async ({ page }) => {
  const lines = [];
  page.on("console", (msg) => {
    if (msg.text().startsWith("GRSMD save: ")) lines.push({ type: msg.type(), text: msg.text() });
  });
  await page.addInitScript(fakeSaveDialog, "write");
  await openNoteWithPalette(page);

  await saveAsMarkdown(page);
  await expect(page.locator("#toastContainer")).toContainText("Saved: secret-name.md");
  await expect.poll(() => lines.length).toBe(4);
  const shape = /^GRSMD save: (picker|createWritable|write|close) ok \d+ ms id=yes startIn=(yes|no) type=\.md \S+ build=\d{4}-\d{2}-\d{2}$/;
  expect(lines.map((l) => l.text.split(" ")[2])).toEqual(["picker", "createWritable", "write", "close"]);
  for (const line of lines) {
    expect(line.type).toBe("info");
    expect(line.text).toMatch(shape);
    expect(line.text).not.toMatch(/secret|note|Body/);
  }
  // Why: The lines must stand on the console only, neither on the page nor in a storage.
  await expect(page.locator("body")).not.toContainText("GRSMD save:");
  // Why: The save has ended, so what it stored would stand by now.
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
});

test("INV-109 should write the fail line for the save dialog's AbortError (R5)", async ({ page }) => {
  const lines = [];
  page.on("console", (msg) => {
    if (msg.text().startsWith("GRSMD save: ")) lines.push(msg.text());
  });
  await page.addInitScript(fakeSaveDialog, "abort");
  await openNoteWithPalette(page);

  await saveAsMarkdown(page);
  await expect(page.locator("#toastContainer .toast-action")).toContainText("Not saved.");
  await expect.poll(() => lines.length).toBe(1);
  expect(lines[0]).toMatch(/^GRSMD save: picker fail AbortError "The user aborted a request\." \d+ ms id=yes startIn=(yes|no) type=\.md \S+ build=\d{4}-\d{2}-\d{2}$/);
});

/**
 * Spec: INV-111, INV-112.
 * Summary: The function shall give the page a fake disk: a dropped file gets an in-memory file handle (getAsFileSystemHandle) whose content and time the test changes as another app would.
 * Why: No test can drive a real file and the browser's permission prompt, and the fake handle goes through the same path as a dropped file with a handle.
 */
function fakeDisk() {
  window.__e2eDisk = { text: null, lastModified: 1000, writes: 0 };
  const disk = window.__e2eDisk;
  window.showSaveFilePicker = async () => {
    throw new DOMException("The user aborted a request.", "AbortError");
  };
  DataTransferItem.prototype.getAsFileSystemHandle = async function () {
    const file = this.getAsFile();
    if (disk.text === null) disk.text = await file.text();
    return {
      kind: "file",
      name: file.name,
      async requestPermission() {
        return "granted";
      },
      async queryPermission() {
        return "granted";
      },
      async getFile() {
        return new File([disk.text], file.name, { lastModified: disk.lastModified });
      },
      async createWritable() {
        const chunks = [];
        return {
          async write(data) {
            chunks.push(typeof data === "string" ? data : new TextDecoder().decode(data));
          },
          async close() {
            disk.text = chunks.join("");
            disk.lastModified += 1000;
            disk.writes += 1;
          },
          async abort() {},
        };
      },
    };
  };
}

// Spec: INV-14.
// Summary: The function shall return the Save shortcut of the page, which is Cmd+S where the page sees an Apple platform (WebKit's Safari device), else Ctrl+S.
async function saveKey(page) {
  const apple = await page.evaluate(() => {
    const platform = navigator.userAgentData?.platform;
    return platform ? platform === "macOS" : /Mac|iPhone|iPad/.test(navigator.platform);
  });
  return apple ? "Meta+s" : "Control+s";
}

// Summary: The function shall write the file as another app does, with a new content, or with only a new time when text is null.
const writeOutside = (page, text) =>
  page.evaluate((next) => {
    if (next !== null) window.__e2eDisk.text = next;
    window.__e2eDisk.lastModified += 60000;
  }, text);

const disk = (page) => page.evaluate(() => ({ text: window.__e2eDisk.text, writes: window.__e2eDisk.writes }));

test("INV-111 should show the conflict modal (focus on Cancel) at Ctrl+S when the file changed on disk, write nothing at Esc, write at Overwrite, and ask nothing at the next save", async ({ page }) => {
  await page.addInitScript(fakeDisk);
  await page.goto("/");
  await dropFile(page, NOTE);
  await expect(page.locator("#preview h1")).toHaveText("Note");
  await writeOutside(page, "# Other app\n");

  const modal = page.locator("#saveConflictModal");
  await page.keyboard.press(await saveKey(page));
  await expect(modal).toBeVisible();
  await expect(modal.locator("#saveConflictTitle")).toHaveText("This file changed after you opened it");
  await expect(modal.locator("#saveConflictBaselineTime")).toContainText("File time when GRSMD read or saved it: ");
  await expect(modal.locator("#saveConflictDiskTime")).toContainText("File time now: ");
  await expect(modal.locator("#saveConflictCancelBtn")).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(modal).toBeHidden();
  // Why: The modal has closed, and a write that is made at Esc would stand here.
  expect(await disk(page)).toEqual({ text: "# Other app\n", writes: 0 });

  await page.keyboard.press(await saveKey(page));
  await expect(modal).toBeVisible();
  await modal.locator("#saveConflictOverwriteBtn").click();
  await expect(page.locator("#toastContainer")).toContainText("Saved: note.md");
  await expect.poll(() => disk(page)).toEqual({ text: NOTE.text, writes: 1 });

  await page.keyboard.press(await saveKey(page));
  await expect.poll(async () => (await disk(page)).writes).toBe(2);
  await expect(modal).toBeHidden();
});

test("INV-111 (2) should save without the modal at Ctrl+S when only the file time changed", async ({ page }) => {
  await page.addInitScript(fakeDisk);
  await page.goto("/");
  await dropFile(page, NOTE);
  await expect(page.locator("#preview h1")).toHaveText("Note");
  await writeOutside(page, null);
  await page.keyboard.press(await saveKey(page));
  await expect(page.locator("#toastContainer")).toContainText("Saved: note.md");
  await expect(page.locator("#saveConflictModal")).toBeHidden();
  await expect.poll(() => disk(page)).toEqual({ text: NOTE.text, writes: 1 });
});

test("INV-112 should show This file changed on disk. with [Reload] once for a changed file back on the tab, read the file at [Reload], and show nothing for a time change", async ({ page }) => {
  await page.addInitScript(fakeDisk);
  await page.goto("/");
  await dropFile(page, NOTE);
  await expect(page.locator("#preview h1")).toHaveText("Note");
  await writeOutside(page, "# Changed outside\n");

  const toast = page.locator("#toastContainer .toast-action", { hasText: "This file changed on disk." });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(toast).toHaveCount(1);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.waitForTimeout(200); // Why: Nothing tells that no second toast comes.
  await expect(toast).toHaveCount(1); // Why: The same version is told once (INV-112 (4)).

  await toast.getByRole("button", { name: "Reload" }).click();
  await expect(page.locator("#preview h1")).toHaveText("Changed outside");

  await writeOutside(page, null);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.waitForTimeout(200); // Why: Nothing tells that no toast comes.
  await expect(toast).toHaveCount(0);
});

// Spec: INV-58.
const SECOND_KEY = CONFIG.secondSaveAsKey.label.replace("Ctrl", "Control").replace(/S$/, "s");
const CELL_TABLE = "| a |\n|---|\n| b |\n";

/** Summary: The function shall open the page as on this platform, with the save dialog that keeps what is written. */
async function openAs(page, platform, savedName = "chosen.md") {
  await page.addInitScript(keepingSaveDialog, savedName);
  await page.addInitScript((name) => {
    Object.defineProperty(Navigator.prototype, "platform", { get: () => name });
    Object.defineProperty(Navigator.prototype, "userAgentData", { get: () => undefined });
  }, platform);
  await page.goto("/");
}

const savesOf = (page) => page.evaluate(() => window.__e2eSaves.map(({ suggestedName, chunks }) => [suggestedName, chunks.join("")]));

const PLACES = [
  ["the view", { name: "note.md", text: "Body line.\n" }, async () => {}, "Body line.\n"],
  ["an open block", { name: "note.md", text: "Body line.\n" }, async (page) => {
    await page.keyboard.press("e");
    await page.locator("#preview p").click();
    await page.keyboard.press("End");
    await page.keyboard.type(" typed");
  }, "Body line. typed\n"],
  ["an open cell", { name: "note.md", text: CELL_TABLE }, async (page) => {
    await page.keyboard.press("e");
    await page.locator("#preview td").click();
    await expect(page.locator(".grsmd-cell-editing")).toBeFocused();
    await page.keyboard.press("End");
    await page.keyboard.type("typed");
  }, /\| btyped \|/],
  ["the code view", { name: "a.py", text: "x = 1\n" }, async () => {}, "x = 1\n"],
  ["the code editor", { name: "a.py", text: "x = 1\n" }, async (page) => {
    await page.keyboard.press("e");
    await expect(page.locator("#preview textarea")).toBeFocused();
    await page.keyboard.press("Home");
    await page.keyboard.type("y");
  }, "yx = 1\n"],
];

for (const [place, file, prepare, written] of PLACES) {
  test(`INV-58 should run Save as at ${CONFIG.secondSaveAsKey.label} in ${place}`, async ({ page }) => {
    const savedName = file.name.replace(/^\w+/, "chosen");
    await openAs(page, "Win32", savedName);
    await dropFile(page, file);
    await expect(page.locator("#preview")).toContainText(place.includes("cell") ? "b" : file.text.trim());
    await prepare(page);
    await page.keyboard.press(SECOND_KEY);
    await expect(page.locator("#toastContainer")).toContainText(`Saved: ${savedName}`);
    const saves = await savesOf(page);
    expect(saves).toHaveLength(1);
    expect(saves[0][0]).toBe(file.name);
    if (typeof written === "string") expect(saves[0][1]).toBe(written);
    else expect(saves[0][1]).toMatch(written);
  });
}

test("INV-58 should do nothing at the second key of Save as in the initial state, and nothing in a document on a Mac", async ({ page }) => {
  await openAs(page, "Win32");
  await page.keyboard.press(SECOND_KEY);
  // Why: The key's own handler opens the dialog, so a call of it would stand here by now.
  expect(await savesOf(page)).toEqual([]);

  const mac = await page.context().newPage();
  await openAs(mac, "MacIntel");
  await dropFile(mac, NOTE);
  await expect(mac.locator("#preview h1")).toHaveText("Note");
  await mac.locator("#editBtn").click();
  await expect(mac.locator("#paletteSaveAs")).toHaveAttribute("title", "Save as (Cmd+Shift+S)");
  await mac.keyboard.press(SECOND_KEY);
  // Why: The key's own handler opens the dialog, so a call of it would stand here by now.
  expect(await savesOf(mac)).toEqual([]);
  await mac.keyboard.press("Meta+Shift+S");
  await expect(mac.locator("#toastContainer")).toContainText("Saved: chosen.md");
});

test("INV-58, INV-14 (2) should take a letter typed with AltGr into the open block, and save nothing", async ({ page, browserName }) => {
  await openAs(page, "Win32");
  await dropFile(page, NOTE);
  // Why: An edit that is asked for while the file is still read starts an empty document, and the file is dropped for it (INV-21 (16-a)).
  await expect(page.locator("#preview p")).toHaveText("Body line.");
  await page.keyboard.press("e");
  await page.locator("#preview p").click();
  const editor = page.locator("textarea.md-block-editor");
  await expect(editor).toBeFocused();
  await page.keyboard.press("End");
  // Why: No browser of Playwright can press AltGr, so the page gets the event that the browser makes of it.
  const takes = await editor.evaluate((el) =>
    [["\u015b", true], ["s", true], ["\u015b", false]].map(([key, modifierAltGraph]) => !el.dispatchEvent(new KeyboardEvent("keydown", { key, code: "KeyS", ctrlKey: true, altKey: true, modifierAltGraph, bubbles: true, cancelable: true }))),
  );
  expect(takes).toEqual([false, false, false]);
  // Why: The protocol of Chromium alone sends a real key with a text of its own (modifiers: Alt 1, Ctrl 2).
  if (browserName === "chromium") {
    const session = await page.context().newCDPSession(page);
    await session.send("Input.dispatchKeyEvent", { type: "keyDown", modifiers: 3, key: "\u015b", code: "KeyS", text: "\u015b", windowsVirtualKeyCode: 83 });
    await session.send("Input.dispatchKeyEvent", { type: "keyUp", modifiers: 3, key: "\u015b", code: "KeyS", windowsVirtualKeyCode: 83 });
    await expect(editor).toHaveValue("Body line.\u015b");
  }
  await expect(editor).toBeFocused();
  // Why: The key's own handler opens the dialog, so a call of it would stand here by now.
  expect(await savesOf(page)).toEqual([]);
});

test("INV-89 (11), INV-33 should ask once before the first Save over a file with a byte that could not be read, and save it without a second question when the answer took longer than the browser lets a press count", async ({ page }) => {
  await page.addInitScript(fakeDisk);
  await page.addInitScript(() => {
    window.__e2eDisk.text = "x";
    const give = DataTransferItem.prototype.getAsFileSystemHandle;
    DataTransferItem.prototype.getAsFileSystemHandle = async function () {
      const handle = await give.call(this);
      // Why: A real browser gives the permission only inside a press.
      handle.requestPermission = async () => {
        if (!navigator.userActivation?.isActive) throw new DOMException("User activation is required.", "SecurityError");
        return "granted";
      };
      // Why: The check before a save compares the bytes, and the fake disk holds text only.
      handle.getFile = async () => new File([window.__e2eDisk.writes ? window.__e2eDisk.text : new Uint8Array([0x61, 0xff, 0x62])], "broken.md");
      return handle;
    };
  });
  const HOLD_MS = 6000; // Why: A press counts for about 5 s in Chromium.
  const questions = [];
  page.on("dialog", async (dialog) => {
    questions.push(dialog.message());
    await new Promise((resolve) => setTimeout(resolve, HOLD_MS));
    await dialog.accept();
  });
  await page.goto("/");
  await page.evaluate(() => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([new Uint8Array([0x61, 0xff, 0x62])], "broken.md"));
    document.dispatchEvent(new DragEvent("drop", { dataTransfer, bubbles: true, cancelable: true }));
  });
  await page.locator("#codeOpenEncoding").selectOption("utf-8"); // Why: The guess is Windows-1252, which loses no byte.
  await page.locator("#codeOpenBtn").click();
  await expect(page.locator("#preview")).toHaveText("a\uFFFDb");
  const key = await saveKey(page);
  // Why: Whether the press still counts after the answer is up to the browser: the first Save writes, or says that the press ended, and then the second one writes.
  await expect(async () => {
    await page.keyboard.press(key);
    expect((await disk(page)).writes).toBeGreaterThan(0);
  }).toPass({ timeout: 25_000 });
  expect((await disk(page)).text).toBe("a\uFFFDb");
  expect(questions).toEqual(["Reading some characters of this file failed. Saving replaces them for good. Save anyway?"]); // Why: The dialogs are handled in order, before the write.
});
