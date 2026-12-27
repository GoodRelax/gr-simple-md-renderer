import { test, expect, dropFile, renderMarkdown, discardShownText } from "./fixtures.js";
import { installFakeFiles, pickFile, textOfFile } from "./fakeFiles.js";

// Spec: SC-27, INV-89, INV-90, INV-140.
// Why: A fake save dialog keeps the bytes that the app writes.

const ASCII = (s) => [...s].map((c) => c.charCodeAt(0));
// Why: The bytes are "# ", three hiragana (Shift_JIS 82A0 82A2 82A4), CRLF, "print(1)" and CRLF.
const SJIS_BYTES = [...ASCII("# "), 0x82, 0xa0, 0x82, 0xa2, 0x82, 0xa4, 0x0d, 0x0a, ...ASCII("print(1)"), 0x0d, 0x0a];
const KANA = "\u3042\u3044\u3046"; // Why: These are the hiragana a, i and u.

/**
 * Summary: The function shall drop a file built from bytes onto the page.
 * Why: The File is made in the page, so nothing decodes the text on the way.
 * @param {import("@playwright/test").Page} page
 * @param {string} name
 * @param {number[]} bytes
 */
async function dropBytes(page, name, bytes) {
  const dataTransfer = await page.evaluateHandle(
    ({ name, bytes }) => {
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array(bytes)], name, { lastModified: Date.now() }));
      return dt;
    },
    { name, bytes },
  );
  await page.dispatchEvent("#preview", "dragover", { dataTransfer });
  await page.dispatchEvent("#preview", "drop", { dataTransfer });
}

/**
 * Spec: INV-14.
 * Summary: The function shall return the primary modifier that the page uses, which is Cmd on Apple platforms.
 */
async function primaryKey(page) {
  const apple = await page.evaluate(() => {
    const platform = navigator.userAgentData?.platform;
    return platform ? platform === "macOS" : /Mac|iPhone|iPad/.test(navigator.platform);
  });
  return apple ? "Meta" : "Control";
}

test("INV-89 (1)(2)(5) should show the encoding and the first lines of a Shift_JIS file in the open dialog, and show the file with Shift_JIS in the file info after Open", async ({ page }) => {
  await page.goto("/");
  await dropBytes(page, "old.py", SJIS_BYTES);
  const modal = page.locator("#codeOpenModal");
  await expect(modal).toBeVisible();
  await expect(page.locator("#codeOpenEncoding")).toHaveValue("shift_jis");
  await expect(page.locator("#codeOpenPreview")).toHaveText(`# ${KANA}\nprint(1)\n`);
  await expect(page.locator("#codeOpenLineCounts")).toHaveText("CRLF 2, LF 0, CR 0");
  await expect(page.locator("#codeOpenKeepBtn")).toBeHidden();
  await page.locator("#codeOpenBtn").click();
  await expect(modal).toBeHidden();
  await expect(page.locator("body")).toHaveClass(/\bview-code\b/);
  await expect(page.locator("#codeViewBody")).toContainText(KANA);
  await expect(page.locator("#fileInfo")).toHaveText(/Shift_JIS\s+\|\s+CRLF/);
});

test("INV-140 (2) should name the open dialog and its encoding by the texts of the app over a document that has the same ids, and then show the file", async ({ page }) => {
  discardShownText(page);
  await page.goto("/");
  await renderMarkdown(page, '<input id="codeOpenTitle" value="other"> <input id="codeOpenEncoding"> <p id="codeEditBody">of the document</p>\n');
  await dropBytes(page, "old.py", SJIS_BYTES);
  await expect(page.getByRole("dialog", { name: "Open file" })).toBeVisible();
  await page.locator("#codeOpenModal label").click();
  await expect(page.locator("#codeOpenModal select")).toBeFocused();
  await page.locator("#codeOpenBtn").click();
  await expect(page.locator("#preview")).toContainText("print(1)");
  await expect(page.locator("#preview")).not.toContainText("of the document");
});

test("INV-89 (2)(5) should show the three buttons for mixed CRLF and LF, and open the file with the endings kept after Keep as is", async ({ page }) => {
  await page.goto("/");
  await dropBytes(page, "mixed.txt", ASCII("a\r\nb\nc"));
  await expect(page.locator("#codeOpenModal")).toBeVisible();
  await expect(page.locator("#codeOpenEncodingBox")).toBeHidden();
  await expect(page.locator("#codeOpenLineCounts")).toHaveText("CRLF 1, LF 1, CR 0");
  for (const id of ["#codeOpenCrlfBtn", "#codeOpenLfBtn", "#codeOpenKeepBtn"]) await expect(page.locator(id)).toBeVisible();
  await expect(page.locator("#codeOpenBtn")).toBeHidden();
  await page.locator("#codeOpenKeepBtn").click();
  await expect(page.locator("body")).toHaveClass(/\bview-code\b/);
  await expect(page.locator("#fileInfo")).toHaveText(/UTF-8\s+\|\s+Mixed \(kept\)/);
});

test("INV-89 (4) should open a UTF-8 .txt without the dialog", async ({ page }) => {
  await page.goto("/");
  await dropBytes(page, "plain.txt", ASCII("hello\nworld\n"));
  await expect(page.locator("body")).toHaveClass(/\bview-code\b/);
  await expect(page.locator("#codeViewBody")).toContainText("world");
  await expect(page.locator("#codeOpenModal")).toBeHidden();
  await expect(page.locator("#fileInfo")).toHaveText(/UTF-8\s+\|\s+LF/);
});

test("INV-89 (10), INV-44 should ask for the encoding of a Shift_JIS .md, open it as Markdown, and write its characters in UTF-8 at Save (download)", async ({ page }) => {
  // Why: The blob is read in the page, as in save.e2e.js, because Chromium can cancel a download on a loaded machine.
  await page.addInitScript(() => {
    window.showSaveFilePicker = undefined;
    window.__e2eBlobs = [];
    const create = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob) => {
      window.__e2eBlobs.push(blob);
      return create(blob);
    };
  });
  await page.goto("/");
  await dropBytes(page, "old.md", SJIS_BYTES);
  await expect(page.locator("#codeOpenModal")).toBeVisible();
  await expect(page.locator("#codeOpenEncoding")).toHaveValue("shift_jis");
  await expect(page.locator("#codeOpenPreview")).toHaveText(`# ${KANA}\nprint(1)\n`);
  await page.locator("#codeOpenBtn").click();
  await expect(page.locator("body")).toHaveClass(/\bview-markdown\b/);
  await expect(page.locator("#preview h1")).toHaveText(KANA);

  const mod = await primaryKey(page);
  await page.keyboard.press(`${mod}+S`);
  await expect(page.locator("#toastContainer")).toContainText("Saved in UTF-8: .md files are always UTF-8.");
  // Why: The toast comes after the blob was made, so one read is enough.
  expect(await page.evaluate(async () => Array.from(new Uint8Array(await window.__e2eBlobs.at(-1).arrayBuffer())))).toEqual([
    ...new TextEncoder().encode(`# ${KANA}\r\nprint(1)\r\n`),
  ]);
});

test("INV-89 (10), INV-21 should change nothing when the user closes the dialog of a .md with one byte that is not UTF-8", async ({ page }) => {
  await page.goto("/");
  await dropBytes(page, "first.md", ASCII("# First\n"));
  await expect(page.locator("#preview h1")).toHaveText("First");
  await dropBytes(page, "broken.md", [...ASCII("# Broken\n2\n3\n4\n5\n6\nline seven "), 0xff, 0x0a]);
  await expect(page.locator("#codeOpenModal")).toBeVisible();
  // Why: The user must see the broken line with no scroll (INV-89 (2-h)).
  await page.locator("#codeOpenEncoding").selectOption("utf-8");
  const sample = page.locator("#codeOpenPreview");
  await expect(sample).toHaveText(/7: line seven \uFFFD$/);
  expect(await sample.evaluate((box) => box.scrollHeight - box.clientHeight)).toBeLessThanOrEqual(0); // Why: The text is there, so the size is final.
  await page.keyboard.press("Escape");
  await expect(page.locator("#codeOpenModal")).toBeHidden();
  await expect(page.locator("#preview h1")).toHaveText("First");
});

test("INV-89 (1)(2) should name Windows-1252 for a text that no other encoding reads, and show in the sample a text that Shift_JIS reads as another character", async ({ page }) => {
  // Why: A browser reads Shift_JIS and EUC-JP by the WHATWG tables, and Node does not, so the guess is checked here too.
  await page.goto("/");
  const lines = "1\n2\n3\n4\n5\n6\n";
  const samples = [
    ["apostrophe", [...ASCII(`${lines}It`), 0x92, ...ASCII("s fine.\n")], "shift_jis", "7: It\u75F4 fine."],
    ["quotes", [...ASCII(`${lines}He said `), 0x93, ...ASCII("yes"), 0x94, ...ASCII(".\n")], "windows-1252", "7: He said \u201Cyes\u201D."],
    ["euro", [...ASCII(`${lines}Tea: `), 0x80, ...ASCII(" 5\n")], "windows-1252", "7: Tea: \u20AC 5"],
    // Why: Shift_JIS reads two dashes as one common kanji, and EUC-JP two dots as another.
    ["rule", [...ASCII(`${lines}caf`), 0xe9, 0x20, ...Array(8).fill(0x97), 0x0a], "windows-1252", `7: caf\u00e9 ${"\u2014".repeat(8)}`],
    ["leader", [...ASCII(`${lines}Chapter 1 `), ...Array(12).fill(0xb7), ...ASCII(" caf"), 0xe9, 0x0a], "windows-1252", `7: Chapter 1 ${"\u00b7".repeat(12)} caf\u00e9`],
    // Why: This is a name of four kanji in Shift_JIS, with the last byte of the second one broken.
    ["kanji", [...ASCII(lines), 0x8e, 0x52, 0x93, 0xff, 0x91, 0xbe, 0x98, 0x59, 0x0a], "shift_jis", "7: \u5C71\uFFFD\u592A\u90CE"],
  ];
  for (const [name, bytes, encoding, line] of samples) {
    await dropBytes(page, `${name}.md`, bytes);
    await expect(page.locator("#codeOpenFileName")).toHaveText(`${name}.md`);
    await expect(page.locator("#codeOpenEncoding")).toHaveValue(encoding);
    await expect(page.locator("#codeOpenPreview")).toHaveText(`1\n2\n3\n4\n5\n${line}`);
    await page.keyboard.press("Escape");
    await expect(page.locator("#codeOpenModal")).toBeHidden();
  }
});

test("INV-90 (8-c) should keep the Index open when a code file is saved as .md and opens as Markdown", async ({ page }) => {
  await page.addInitScript(installFakeFiles);
  await page.goto("/");
  await dropFile(page, { name: "a.js", text: "function one() {}\nfunction two() {}\n" });
  await expect(page.locator("#codeViewBody")).toContainText("function one");
  await page.keyboard.press("i");
  await expect(page.locator("#indexPanel")).toBeVisible();
  await pickFile(page, "b.md");
  await page.keyboard.press(`${await primaryKey(page)}+Shift+S`);
  await expect(page.locator("body")).toHaveClass(/\bview-markdown\b/);
  await expect(page.locator("#indexPanel")).toBeVisible();
});

test("INV-90 (8-c) should not tell about colors of the editor when a long text is saved as .md while editing", async ({ page }) => {
  await page.addInitScript(installFakeFiles);
  await page.goto("/");
  await dropFile(page, { name: "a.txt", text: "word word word\n".repeat(5000) });
  await expect(page.locator("#codeViewBody")).toContainText("word");
  await page.keyboard.press("e");
  await expect(page.locator("textarea.code-edit-input")).toBeFocused();
  await pickFile(page, "b.md");
  await page.keyboard.press(`${await primaryKey(page)}+Shift+S`);
  await expect(page.locator("body")).toHaveClass(/\bview-markdown\b/, { timeout: 20000 });
  await expect(page.locator(".toast")).toHaveText(["Saved: b.md"]);
});

// Why: Node reads the bytes 0x80 to 0x9F of Windows-1252 in another way than the browsers, so every byte is checked here.
const WINDOWS_1252_BYTES = [...Array.from({ length: 0x80 }, (_, i) => 0x80 + i), 0x0a];
const SAVED_AS_READ = [["Shift_JIS", SJIS_BYTES], ["Windows-1252", WINDOWS_1252_BYTES]];
for (const [encoding, bytes] of SAVED_AS_READ) test(`INV-90 (2)(4)(5) should write the same bytes at Save as of a ${encoding} file in its original encoding (fake save dialog)`, async ({ page }) => {
  // Why: No test can drive the native save dialog, so a fake one records the call and keeps the written bytes.
  await page.addInitScript(() => {
    window.__e2eSaves = [];
    window.showSaveFilePicker = async (options) => {
      const record = { suggestedName: options?.suggestedName, types: options?.types ?? null, bytes: [], closed: false };
      window.__e2eSaves.push(record);
      let lastModified = Date.now();
      return {
        kind: "file",
        name: "copy.py",
        async requestPermission() {
          return "granted";
        },
        async createWritable() {
          return {
            async write(data) {
              record.bytes.push(...(typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data)));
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
          return new File([new Uint8Array(record.bytes)], "copy.py", { lastModified });
        },
      };
    };
  });
  await page.goto("/");
  await dropBytes(page, "old.py", bytes);
  await page.locator("#codeOpenEncoding").selectOption({ label: encoding });
  await page.locator("#codeOpenBtn").click();
  await expect(page.locator("body")).toHaveClass(/\bview-code\b/);
  if (encoding === "Windows-1252") await expect(page.locator("#codeViewBody")).toContainText("\u20AC");

  const mod = await primaryKey(page);
  await page.keyboard.press(`${mod}+Shift+S`);
  await expect(page.locator("#codeSaveModal")).toBeVisible();
  await expect(page.locator("#codeSaveQuestion")).toHaveText(`This file is in ${encoding}. Save it in ${encoding} or in UTF-8?`);
  await page.locator("#codeSaveOriginalBtn").click();
  await expect(page.locator("#toastContainer")).toContainText("Saved: copy.py");

  const saves = await page.evaluate(() => window.__e2eSaves);
  expect(saves).toHaveLength(1);
  expect(saves[0].suggestedName).toBe("old.py");
  expect(saves[0].types).toEqual([{ description: "PY file", accept: { "text/plain": [".py"] } }]);
  expect(saves[0].closed).toBe(true);
  expect(saves[0].bytes).toEqual(bytes);
  await expect(page.locator("#fileInfo")).toHaveText(/^copy\.py/);
});

test("INV-55 (6), INV-88 should keep every Undo and Redo of a second code file to its own text, after the first one was edited and reloaded", async ({ page }) => {
  const FIRST = "first = 1\n";
  const SECOND = "second = 2\n";
  const input = page.locator("#codeEditBody textarea.code-edit-input");
  const mod = await (async () => {
    await page.addInitScript(installFakeFiles);
    discardShownText(page); // Why: [Reload] asks before it drops the text typed.
    await page.goto("/");
    return primaryKey(page);
  })();

  await dropFile(page, { name: "first.py", text: FIRST });
  await expect(page.locator("#codeViewBody")).toContainText("first = 1");
  await page.keyboard.press("e");
  await expect(input).toBeFocused();
  // Why: Enter and Tab end the typing step, so the record of the first file holds several steps, not one.
  for (const line of ["OLDTEXT1", "OLDTEXT2", "OLDTEXT3"]) {
    await page.keyboard.type(line);
    await page.keyboard.press("Enter");
  }
  await expect(input).toHaveValue(/OLDTEXT1\nOLDTEXT2\nOLDTEXT3\n/);
  await page.locator("#reloadBtn").click();
  await expect(input).toHaveCount(0);
  await expect(page.locator("#codeViewBody")).toContainText("first = 1");
  await expect(page.locator("#codeViewBody")).not.toContainText("OLDTEXT");

  await dropFile(page, { name: "second.py", text: SECOND });
  await expect(page.locator("#codeViewBody")).toContainText("second = 2");
  await page.keyboard.press("e");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue(SECOND);

  /** Summary: The function shall do one step again and again, and return each other text that the editor showed on the way. */
  const textsDuring = async (step, times = 20) => {
    const texts = new Set();
    for (let i = 0; i < times; i++) {
      await step();
      texts.add(await input.inputValue());
    }
    return [...texts];
  };
  const press = (keys) => () => page.keyboard.press(keys);
  // Why: The menu of the browser calls its own Undo, which keeps a record beside that of the app.
  const byBrowser = (command) => () => page.evaluate((name) => void document.execCommand(name), command);
  const undoBtn = page.locator("#paletteUndo");
  const undoByPalette = async () => {
    const texts = [];
    while ((await undoBtn.getAttribute("aria-disabled")) !== "true" && texts.length < 20) {
      await undoBtn.click();
      texts.push(await input.inputValue());
    }
    return texts;
  };
  // Why: Each way comes twice, before the second file has a step of its own and after.
  await expect(undoBtn).toHaveAttribute("aria-disabled", "true");
  for (const step of [press(`${mod}+z`), byBrowser("undo"), press(`${mod}+y`), press(`${mod}+Shift+z`), byBrowser("redo")]) {
    await input.focus();
    // Why: The editor answers a key in the same task, so each text is read once, and a text that comes for a moment is not waited away.
    expect(await textsDuring(step)).toEqual([SECOND]);
  }
  await expect(page).not.toHaveTitle(/^\* /);

  await input.evaluate((field) => field.setSelectionRange(0, 0));
  await page.keyboard.type("new");
  const typed = `new${SECOND}`;
  await expect(input).toHaveValue(typed);
  // Why: The key is answered in the same task, and waiting could hide a wrong text that goes away.
  expect(await textsDuring(press(`${mod}+z`))).toEqual([SECOND]);
  expect(await textsDuring(press(`${mod}+Shift+z`))).toEqual([typed]);
  // Why: A browser can have no step of its own here, so its Undo may leave the text as it is, but no other text may come.
  for (const text of [...(await textsDuring(byBrowser("undo"))), ...(await textsDuring(byBrowser("redo")))]) expect([SECOND, typed]).toContain(text);
  await textsDuring(press(`${mod}+Shift+z`));
  await expect(input).toHaveValue(typed);
  // Why: A click is answered in the same task, and waiting could hide a wrong text that goes away.
  expect(await undoByPalette()).toEqual([SECOND]);

  await input.focus();
  await page.keyboard.press(`${mod}+Shift+z`);
  await expect(input).toHaveValue(typed);
  await page.locator("#paletteSave").click();
  await expect(page.locator("#toastContainer")).toContainText("Saved: second.py");
  // Why: The toast comes after the write, so the files are read once.
  expect([await textOfFile(page, "second.py"), await textOfFile(page, "first.py")]).toEqual([typed, FIRST]);
});
