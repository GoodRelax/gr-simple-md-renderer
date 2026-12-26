import { test, expect } from "./fixtures.js";

// Spec: SC-27, INV-80, INV-85, INV-86, INV-87, INV-88, INV-90, INV-91, INV-92.

const JSON_TEXT = '{\n  "a": {\n    "b": 1\n  },\n  "c": 2\n}\n';
const JSON_FOLDED = '{\n  "a": { "b": 1 },\n  "c": 2\n}\n';
const ASCII = (s) => [...s].map((c) => c.charCodeAt(0));
// Why: The bytes are "# ", three hiragana (Shift_JIS 82A0 82A2 82A4), CRLF, "text" and CRLF.
const SJIS_BYTES = [...ASCII("# "), 0x82, 0xa0, 0x82, 0xa2, 0x82, 0xa4, 0x0d, 0x0a, ...ASCII("text"), 0x0d, 0x0a];
const KANA = "\u3042\u3044\u3046"; // Why: These are the hiragana a, i and u.

/**
 * Summary: The function shall drop a file built from bytes (or a text) onto the page.
 * @param {import("@playwright/test").Page} page
 * @param {string} name
 * @param {number[]|string} content
 */
async function drop(page, name, content, { waitForView = true } = {}) {
  const dataTransfer = await page.evaluateHandle(
    ({ name, content }) => {
      const dt = new DataTransfer();
      const data = typeof content === "string" ? content : new Uint8Array(content);
      dt.items.add(new File([data], name, { lastModified: Date.now() }));
      return dt;
    },
    { name, content },
  );
  await page.dispatchEvent("#preview", "dragover", { dataTransfer });
  await page.dispatchEvent("#preview", "drop", { dataTransfer });
  if (waitForView) await expect(page.locator("body")).toHaveClass(/\bview-(code|markdown)\b/);
}

/**
 * Spec: INV-14.
 * Summary: The function shall tell whether the page runs on an Apple platform, where Cmd is the primary modifier and Option the fold modifier.
 */
async function isApple(page) {
  return page.evaluate(() => {
    const platform = navigator.userAgentData?.platform;
    return platform ? platform === "macOS" : /Mac|iPhone|iPad/.test(navigator.platform);
  });
}

async function keys(page) {
  const apple = await isApple(page);
  return {
    primary: apple ? "Meta" : "Control",
    fold: apple ? "Alt" : "Control", // Why: It goes with ArrowLeft / ArrowRight outside the editor.
    foldInEditor: apple ? "Meta+Alt" : "Control+Shift", // Why: It goes with BracketLeft / BracketRight.
  };
}

const editor = (page) => page.locator("#codeEditBody textarea.code-edit-input");

test("INV-85, INV-87 (1)(5), INV-88 should open a .json for editing at e, take typed text, indent with Tab, undo that with primary+Z, and fold with Ctrl+Shift+[ in the editor", async ({ page }) => {
  await page.goto("/");
  await drop(page, "data.json", JSON_TEXT);
  const k = await keys(page);
  await page.keyboard.press("e");
  await expect(editor(page)).toBeFocused();
  await expect(editor(page)).toHaveValue(JSON_TEXT);
  await expect(page.locator("#paletteSave")).toBeVisible();
  await expect(page.locator("#paletteBold")).toBeHidden();
  const afterColon = JSON_TEXT.indexOf('"c":') + 4;
  await editor(page).evaluate((ta, at) => ta.setSelectionRange(at, at), afterColon);
  await page.keyboard.type(" ");
  const spaced = (text) => text.replace('"c": 2', '"c":  2');
  const typed = spaced(JSON_TEXT);
  await expect(editor(page)).toHaveValue(typed);
  await expect(page).toHaveTitle(/^\* /);
  // Why: Tab makes the "c" line one unit (2 spaces) deeper.
  const atC = typed.indexOf('  "c"');
  await editor(page).evaluate((ta, at) => ta.setSelectionRange(at, at), atC);
  await page.keyboard.press("Tab");
  await expect(editor(page)).toHaveValue(typed.replace('  "c"', '    "c"'));
  await page.keyboard.press(`${k.primary}+z`);
  await expect(editor(page)).toHaveValue(typed);
  await page.keyboard.press(`${k.foldInEditor}+BracketLeft`);
  await expect(editor(page)).toHaveValue(spaced(JSON_FOLDED));
  await page.keyboard.press(`${k.primary}+z`);
  await expect(editor(page)).toHaveValue(typed);
  // Why: The palette's Redo (NE-2) must leave the focus in the editor.
  await page.locator("#paletteRedo").click();
  await expect(editor(page)).toHaveValue(spaced(JSON_FOLDED));
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press(`${k.primary}+z`);
  await expect(editor(page)).toHaveValue(typed);
  await page.keyboard.press("Escape");
  await page.keyboard.press("e");
  await expect(editor(page)).toHaveCount(0);
  await expect(page.locator("#codeViewBody .code-line").nth(4)).toHaveText('  "c":  2');
});

test("INV-92 (2)(4) should fold the display at Ctrl+Left in view mode without the unsaved mark, and unfold it at Ctrl+Right", async ({ page }) => {
  await page.goto("/");
  await drop(page, "data.json", JSON_TEXT);
  const k = await keys(page);
  const lines = page.locator("#codeViewBody .code-line");
  await expect(lines).toHaveCount(7);
  await page.keyboard.press(`${k.fold}+ArrowLeft`);
  await expect(lines).toHaveCount(5);
  await expect(lines.nth(1)).toHaveText('  "a": { "b": 1 },');
  await expect(page).not.toHaveTitle(/^\* /);
  await page.keyboard.press(`${k.fold}+ArrowRight`);
  await expect(lines).toHaveCount(7);
});

test("INV-92 (5) should open the command palette at p, fold and unfold from its buttons while it stays open, and close it at Esc", async ({ page }) => {
  await page.goto("/");
  await drop(page, "data.json", JSON_TEXT);
  await expect(page.locator("#commandsBtn")).toBeEnabled();
  await page.keyboard.press("p");
  const box = page.locator("#codeCommandPalette");
  await expect(box).toBeVisible();
  const [fold, unfold] = [box.locator("button").nth(0), box.locator("button").nth(1)];
  await expect(fold).toBeFocused();
  const lines = page.locator("#codeViewBody .code-line");
  await fold.click();
  await expect(lines).toHaveCount(5);
  await unfold.click();
  await expect(lines).toHaveCount(7);
  await expect(box).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(box).toBeHidden();
});

test("INV-86 (2), INV-92 (2) should keep the colors of a 100 KB JSON folded in the view, show it plain in edit mode with one toast that colors are off, keep it plain and tell no more at a fold there, and color the view again (JGQA B1 = a)", async ({ page }) => {
  // Why: These are the owner's steps on beta7 (11,476 lines, 350 KB) in small: over the 48 KB plain limit, under the 200 KB toast of NE-32.
  const tasks = Array.from({ length: 900 }, (_, i) => ({ uid: i, name: `Task ${i}`, links: [{ uid: i + 1, type: "FS" }] }));
  const json = JSON.stringify({ documentStamp: { at: "2026-08-20" }, scheduleData: { tasks } }, null, 2) + "\n";
  expect(json.length).toBeGreaterThan(48 * 1024);
  expect(json.length).toBeLessThan(200 * 1024);
  await page.goto("/");
  await drop(page, "plan.json", json);
  const view = page.locator("#codeViewBody");
  const colored = view.locator("[class^='hljs-']").first();
  await expect(colored).toBeAttached();
  const message = "Colors are off while editing text over 48 KB.";
  // Why: a toast lives 3 s, so the toasts shown are counted as they come, not as they stay
  await page.evaluate((text) => {
    window.colorsOffToasts = 0;
    new MutationObserver((records) => {
      for (const record of records) for (const node of record.addedNodes) if (node.textContent === text) window.colorsOffToasts++;
    }).observe(document.getElementById("toastContainer"), { childList: true });
  }, message);
  const toasts = () => page.evaluate(() => window.colorsOffToasts);
  await page.locator("#commandsBtn").click();
  const fold = page.locator("#codeCommandPalette button").nth(0);
  for (let i = 0; i < 5; i++) await fold.click();
  await expect(view.locator(".code-line")).toHaveCount(5);
  await expect(colored).toBeAttached();
  await page.keyboard.press("Escape");
  await page.locator("#editBtn").click();
  await expect(page.locator("#codeEditBody")).toHaveClass(/\bcode-edit-plain\b/);
  await expect(page.locator("#toastContainer .toast", { hasText: message })).toHaveCount(1);
  // Why: The number of toasts only grows, so a second one that has come by now would show here.
  expect(await toasts()).toBe(1);
  await page.locator("#commandsBtn").click();
  for (let i = 0; i < 5; i++) await fold.click();
  await expect(editor(page)).toHaveValue(/^\{\n {2}"documentStamp": \{ "at": "2026-08-20" \},\n {2}"scheduleData": \{ "tasks": \[/);
  await page.waitForTimeout(500); // Why: the pause after the fold (highlightPauseMs, 200 ms) is where a second toast would come
  await expect(page.locator("#codeEditBody")).toHaveClass(/\bcode-edit-plain\b/);
  // Why: The number of toasts only grows, and a second one would have come at the pause above.
  expect(await toasts()).toBe(1);
  await page.locator("#editBtn").click(); // Why: a press outside the command palette closes it too (INV-92 (5))
  await expect(view.locator(".code-line")).toHaveCount(5);
  await expect(colored).toBeAttached();
});

test("INV-91 (1)(3) should list the JSON keys in the Index, and scroll to its line at a pick", async ({ page }) => {
  const members = Array.from({ length: 150 }, (_, i) => `  "key${i}": ${i}`).join(",\n");
  await page.goto("/");
  await drop(page, "big.json", `{\n${members}\n}\n`);
  await page.keyboard.press("i");
  const entries = page.locator("#indexPanel .index-entry");
  await expect(entries).toHaveCount(150);
  await expect(entries.first()).toHaveText("key0");
  const last = page.locator("#codeViewBody .code-line").nth(150);
  await expect(last).not.toBeInViewport();
  await entries.last().click();
  await expect(last).toBeInViewport();
});

test("INV-80 (5), INV-88 (1)(4) should change the editor's text at Replace all in edit mode, and undo it at primary+Z outside the editor", async ({ page }) => {
  await page.goto("/");
  await drop(page, "pets.txt", "cat dog cat\n");
  const k = await keys(page);
  await page.keyboard.press("e");
  await expect(editor(page)).toBeFocused();
  await page.locator("#paletteFind").click(); // Why: The button does what primary+F does (NE-2).
  await expect(page.locator("#findInput")).toBeFocused();
  await page.locator("#findInput").press("Escape");
  await expect(page.locator("#findPanel")).toBeHidden();
  await editor(page).focus();
  await page.keyboard.press(`${k.primary}+f`);
  await expect(page.locator("#findInput")).toBeFocused();
  await page.keyboard.type("cat");
  await expect(page.locator("#findCount")).toHaveText("1 / 2");
  await page.locator("#replaceInput").fill("cow");
  await page.locator("#replaceAllBtn").click();
  await expect(editor(page)).toHaveValue("cow dog cow\n");
  await page.locator("#findInput").press("Escape");
  await expect(page.locator("#findPanel")).toBeHidden();
  await page.keyboard.press(`${k.primary}+z`);
  await expect(editor(page)).toHaveValue("cat dog cat\n");
});

test("INV-90 (6)(8) should write a Shift_JIS file saved as x.md in UTF-8 with a toast, and reopen it in the Markdown view (NE-30; fake save dialog)", async ({ page }) => {
  await page.addInitScript(() => {
    window.__e2eSaves = [];
    window.showSaveFilePicker = async (options) => {
      const record = { suggestedName: options?.suggestedName, bytes: [] };
      window.__e2eSaves.push(record);
      let lastModified = Date.now();
      return {
        kind: "file",
        name: "x.md",
        async requestPermission() {
          return "granted";
        },
        async createWritable() {
          return {
            async write(data) {
              record.bytes.push(...(typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data)));
            },
            async close() {
              lastModified = Date.now();
            },
            async abort() {},
          };
        },
        async getFile() {
          return new File([new Uint8Array(record.bytes)], "x.md", { lastModified });
        },
      };
    };
  });
  await page.goto("/");
  await drop(page, "notes.txt", SJIS_BYTES, { waitForView: false }); // Why: The open dialog asks first.
  await page.locator("#codeOpenBtn").click();
  await expect(page.locator("body")).toHaveClass(/\bview-code\b/);
  const k = await keys(page);
  await page.keyboard.press(`${k.primary}+Shift+S`);
  await page.locator("#codeSaveOriginalBtn").click();
  await expect(page.locator("#toastContainer")).toContainText("Saved in UTF-8: .md files are always UTF-8.");
  await expect(page.locator("body")).toHaveClass(/\bview-markdown\b/);
  await expect(page.locator("#preview h1")).toHaveText(KANA);
  const saves = await page.evaluate(() => window.__e2eSaves);
  expect(saves[0].suggestedName).toBe("notes.txt");
  expect(saves[0].bytes).toEqual([...new TextEncoder().encode(`# ${KANA}\r\ntext\r\n`)]);
});

test("INV-87 (1), INV-88 should write only the lines they change (no assignment of the whole value, no input event), one undo step each, at Tab, Shift+Tab, Undo and Redo in a 300 KB file (N1)", async ({ page }) => {
  await page.goto("/");
  const line = "function f(a) {\n  return a + 1;\n}\n";
  const text = line.repeat(Math.ceil((300 * 1024) / line.length));
  await drop(page, "big.js", text);
  const k = await keys(page);
  await page.keyboard.press("e");
  await expect(editor(page)).toBeFocused();
  // Why: The test counts and does not time (G12): the whole-value writes, the parts written, and the input events.
  const at = await page.evaluate(() => {
    window.__valueWrites = 0;
    window.__parts = [];
    window.__inputs = 0;
    const proto = HTMLTextAreaElement.prototype;
    const value = Object.getOwnPropertyDescriptor(proto, "value");
    Object.defineProperty(proto, "value", {
      ...value,
      set(v) {
        window.__valueWrites++;
        value.set.call(this, v);
      },
    });
    const setRangeText = proto.setRangeText;
    proto.setRangeText = function (inserted, start, end, ...rest) {
      window.__parts.push([inserted.length, end - start]);
      return setRangeText.call(this, inserted, start, end, ...rest);
    };
    const ta = document.querySelector("#codeEditBody textarea");
    ta.addEventListener("input", () => window.__inputs++);
    const v = ta.value;
    const from = v.indexOf("\n", v.length >> 1) + 1;
    ta.setSelectionRange(from, v.indexOf("\n", v.indexOf("\n", from) + 1));
    return from;
  });
  const lines = text.slice(at, text.indexOf("\n", text.indexOf("\n", at) + 1));
  const deeper = "  " + lines.replace("\n", "\n  ");
  const indented = text.slice(0, at) + deeper + text.slice(at + lines.length);
  await page.keyboard.press("Tab");
  await expect.poll(() => editor(page).evaluate((ta) => ta.value.length)).toBe(indented.length);
  await page.keyboard.press("Shift+Tab");
  await expect.poll(() => editor(page).evaluate((ta) => ta.value.length)).toBe(text.length);
  await page.keyboard.press(`${k.primary}+z`);
  await expect.poll(() => editor(page).evaluate((ta) => ta.value.length)).toBe(indented.length);
  await page.keyboard.press(`${k.primary}+z`);
  await expect.poll(() => editor(page).evaluate((ta) => ta.value.length)).toBe(text.length);
  await page.keyboard.press(`${k.primary}+Shift+z`);
  await expect.poll(() => editor(page).evaluate((ta) => ta.value.length)).toBe(indented.length);
  const result = await page.evaluate(
    ({ indented }) => {
      const ta = document.querySelector("#codeEditBody textarea");
      return { same: ta.value === indented, valueWrites: window.__valueWrites, parts: window.__parts, inputs: window.__inputs };
    },
    { indented },
  );
  const [d, l] = [deeper.length, lines.length];
  expect(result).toEqual({ same: true, valueWrites: 0, parts: [[d, l], [l, d], [d, l], [l, d], [d, l]], inputs: 0 });
});

/**
 * Summary: The function shall keep, for each input event of the editor, the look of the editor right after the app's handler, and the number of places of the layer and the gutter that this handler wrote.
 * Why: The capture phase drops the records of the pause, and the bubble phase takes those of the key: the queued ones, and the ones delivered in between, because the microtasks run after a listener of a key's own input event, so the observer's callback gets them first.
 * @param {import("@playwright/test").Page} page
 */
async function watchKeys(page) {
  await page.evaluate(() => {
    const ta = document.querySelector("#codeEditBody textarea");
    const layer = document.querySelector("#codeEditBody .code-edit-layer");
    const gutter = document.querySelector("#codeEditBody .code-edit-gutter");
    window.__unwatch?.(); // Why: The editor of an earlier edit mode may still be watched.
    let delivered = [];
    const observer = new MutationObserver((records) => delivered.push(...records));
    observer.observe(layer, { childList: true, characterData: true, subtree: true });
    observer.observe(gutter, { childList: true, characterData: true, subtree: true });
    window.__keys = [];
    const skip = () => {
      observer.takeRecords();
      delivered = [];
    };
    const look = () => {
      const records = [...delivered, ...observer.takeRecords()];
      delivered = [];
      // Why: A place is a block of lines, or the layer's <code> for blocks added or removed.
      const places = new Set(records.map((r) => (r.target.nodeType === 1 ? r.target : r.target.parentElement).closest(".code-edit-block") ?? r.target));
      window.__keys.push({
        layerShown: getComputedStyle(layer).visibility === "visible",
        textTransparent: getComputedStyle(ta).color === "rgba(0, 0, 0, 0)",
        layerHoldsText: layer.textContent === ta.value + "\n",
        gutterWrites: records.filter((r) => gutter.contains(r.target)).length,
        placesWritten: [...places].filter((el) => layer.contains(el)).length,
      });
    };
    // Why: A block holds lines, each closed at its line feed, so one line of the layer is cut out of its block as HTML.
    const layerLines = () => [...layer.querySelectorAll(".code-edit-block")].flatMap((block) => block.innerHTML.split("\n").slice(0, -1));
    const textOf = (html) => new DOMParser().parseFromString(html, "text/html").body.textContent;
    window.__layerLineAt = (index) => layerLines()[index] ?? null;
    window.__layerLine = (needle) => layerLines().find((html) => textOf(html).includes(needle)) ?? null;
    window.addEventListener("input", skip, { capture: true });
    window.addEventListener("input", look);
    window.__unwatch = () => {
      window.removeEventListener("input", skip, { capture: true });
      window.removeEventListener("input", look);
      observer.disconnect();
    };
  });
}

// Why: One test for each theme, each with twice the default time: in one test the two rounds of keys in 40 KB did not end within 30 s in WebKit on a loaded machine.
for (const theme of ["dark", "light"]) {
  test(`INV-86 should keep the layer shown, the textarea's text transparent and the text in the layer (the typed text colored at once) on every key in a colored 40 KB file, ${theme}, write one or two blocks of lines of the layer and never the gutter on a key, and bring the gutter after and leave the textarea unscrolled and as large as its text when typing stops (BI-26)`, async ({ page }) => {
    test.setTimeout(60000);
    await page.goto("/");
    const line = "const value = 1234567890; // a line of a big file\n";
    await drop(page, "big.js", line.repeat(Math.ceil((40 * 1024) / line.length)));
    if (theme === "light") await page.keyboard.press("l");
    if (theme === "dark") await expect(page.locator("body")).toHaveClass(/\bdark\b/);
    else await expect(page.locator("body")).not.toHaveClass(/\bdark\b/);
    await page.keyboard.press("e");
    await expect(editor(page)).toBeFocused();
    await watchKeys(page);
    await page.evaluate(() => {
      const ta = document.querySelector("#codeEditBody textarea");
      ta.setSelectionRange(ta.value.length, ta.value.length);
      // Why: This listener runs after the app's own, so it holds the typed line as the key itself left it.
      window.__typedLine = [];
      const index = ta.value.split("\n").length - 1;
      window.addEventListener("input", () => window.__typedLine.push(window.__layerLineAt(index)));
    });
    // Why: Some keys come within one pause and some each after a pause, because the flicker came at each key after a pause.
    const [name, digit] = theme === "dark" ? ["z", "5"] : ["w", "7"];
    await page.keyboard.type(`const ${name} = ${digit};`, { delay: 0 });
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await page.keyboard.type("let y", { delay: 300 });
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Backspace");
    const keys = await page.evaluate(() => window.__keys);
    expect(keys).toHaveLength(21); // Why: These are 12 letters, 2 Enter, 5 letters and 2 Backspace.
    for (const key of keys) {
      expect(key).toEqual({ layerShown: true, textTransparent: true, layerHoldsText: true, gutterWrites: 0, placesWritten: key.placesWritten });
      expect(key.placesWritten).toBeGreaterThanOrEqual(1);
      expect(key.placesWritten).toBeLessThanOrEqual(2);
    }
    const typed = await page.evaluate(() => window.__typedLine);
    expect(typed[5]).toContain('<span class="hljs-keyword">const</span>'); // Why: The sixth key is the space behind the word.
    expect(typed[11]).toContain(`<span class="hljs-number">${digit}</span>`);
    await expect(page.locator("#codeEditBody")).not.toHaveClass(/code-edit-typing/);
    // Why: The gutter gets the new lines only after the pause.
    const lines = await editor(page).evaluate((ta) => ta.value.split("\n").length);
    await expect.poll(() => page.evaluate(() => document.querySelector("#codeEditBody .code-edit-gutter").textContent.split("\n").length)).toBe(lines);
    const after = await editor(page).evaluate((ta) => {
      // Why: The layer's blocks (block boxes) give each line its height, and the last empty line too.
      const layer = document.querySelector("#codeEditBody .code-edit-layer");
      const lineHeight = parseFloat(getComputedStyle(layer).lineHeight);
      const lines = ta.value.split("\n").length;
      return {
        unscrolled: ta.scrollTop === 0 && ta.scrollLeft === 0,
        fits: ta.scrollHeight <= ta.clientHeight + 1,
        // Why: A line is laid out in 1/64 px steps (20.796875 px for 20.8 px).
        layerHeight: Math.abs(layer.getBoundingClientRect().height - (lines * lineHeight + 8 + 36)) <= 1 + lines / 64,
      };
    });
    expect(after).toEqual({ unscrolled: true, fits: true, layerHeight: true });
    await page.keyboard.press("Escape"); // Why: Esc takes the focus out of the textarea, so that the next key is a shortcut.
    await page.keyboard.press("e");
    await expect(page.locator("#codeEditBody")).toHaveCount(0);
  });
}

test("INV-86 (c) should show the text of an IME composition in a colored file on the layer at once, underlined (a CSS highlight), with its line colored whole and the layer shown, and take the underline away when it is committed (BI-26)", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "IME composition is driven through the Chromium DevTools protocol");
  await page.goto("/");
  await drop(page, "data.json", JSON_TEXT);
  await page.keyboard.press("e");
  await expect(editor(page)).toBeFocused();
  await page.evaluate(() => {
    const ta = document.querySelector("#codeEditBody textarea");
    const at = ta.value.indexOf("2");
    ta.setSelectionRange(at, at);
  });
  await watchKeys(page);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.imeSetComposition", { text: "\u3042", selectionStart: 1, selectionEnd: 1 });
  await cdp.send("Input.imeSetComposition", { text: "\u3042\u3044", selectionStart: 2, selectionEnd: 2 });
  const underlined = () => page.evaluate(() => CSS.highlights.get("grsmd-code-composing")?.values().next().value?.toString() ?? null);
  await expect.poll(underlined).toBe("\u3042\u3044");
  // Why: The line that holds the composition is colored as one line, so its key keeps its color.
  const line = () => page.evaluate(() => window.__layerLine("\u3042\u30442"));
  // Why: The colors come in the handler of the composition, and a later read would hide colors that come only after the pause.
  expect(await line()).toContain('<span class="hljs-attr">');
  await cdp.send("Input.insertText", { text: "\u3042\u3044" });
  await expect(editor(page)).toHaveValue(JSON_TEXT.replace("2", "\u3042\u30442"));
  await expect.poll(underlined).toBeNull();
  const keys = await page.evaluate(() => window.__keys);
  expect(keys.length).toBeGreaterThanOrEqual(2);
  for (const key of keys) expect([key.layerShown, key.textTransparent, key.layerHoldsText, key.gutterWrites]).toEqual([true, true, true, 0]);
  // Why: The colors come in the key's own handler, and a later read would hide colors that come only after the pause.
  expect(await line()).toContain('<span class="hljs-attr">');
});

for (const [name, text] of [
  ["page.html", "<!doctype html>\n<script>\nconst a = 1;\nlet b = 2;\n</script>\n<style>\nbody { color: red; }\np { margin: 0; }\n</style>\n"],
  ["comp.vue", "<template>\n  <p>x</p>\n</template>\n<script>\nconst a = 1;\nlet b = 2;\n</script>\n<style>\nbody { color: red; }\np { margin: 0; }\n</style>\n"],
  ["comp.svelte", "<script>\nconst a = 1;\nlet b = 2;\n</script>\n<p>x</p>\n<style>\nbody { color: red; }\np { margin: 0; }\n</style>\n"],
]) {
  test(`INV-86 (b) should keep the line colored on every key, each key after a pause, while typing in the <script> and the <style> of ${name} (highlight.js sub-languages over lines) (BI-26)`, async ({ page }) => {
    await page.goto("/");
    await drop(page, name, text);
    await page.keyboard.press("e");
    await expect(editor(page)).toBeFocused();
    await watchKeys(page);
    // Why: This listener runs after each key's own handler, when the typed line must still have the tokens of highlight.js.
    await page.evaluate(() => {
      window.__colored = [];
      window.__line = -1;
      window.addEventListener("input", () => window.__colored.push(/class="hljs-/.test(window.__layerLineAt(window.__line) ?? "")));
    });
    for (const [after, typed, token] of [
      ["let b", "c", "hljs-keyword"],
      ["body { color", "x", "hljs-selector-tag"],
    ]) {
      await editor(page).evaluate((ta, at) => {
        const end = ta.value.indexOf(at) + at.length;
        ta.setSelectionRange(end, end);
        window.__line = ta.value.slice(0, end).split("\n").length - 1;
      }, after);
      await page.keyboard.type(typed.repeat(3), { delay: 300 });
      const line = await page.evaluate((needle) => window.__layerLine(needle), after + typed.repeat(3));
      expect(line).toContain(`class="${token}"`);
    }
    const look = await page.evaluate(() => ({ keys: window.__keys, colored: window.__colored }));
    expect(look.colored).toEqual(Array(6).fill(true));
    for (const key of look.keys) expect([key.layerShown, key.textTransparent, key.layerHoldsText, key.gutterWrites]).toEqual([true, true, true, 0]);
  });
}

test("INV-86 (b)(e) should write the characters of each key, Enter and Backspace over a line feed too, into the text of a one-line JSON of 20 KB (over typedColorMaxChars) in its own handler, keep every token and the place's colors on (colored on the screen at once, never plain), each key after a pause, and color it again at the pause (BI-26)", async ({ page }) => {
  await page.goto("/");
  const items = Array.from({ length: 1000 }, (_, i) => `{"id":${i},"name":"item${i}"}`);
  await drop(page, "min.json", `[${items.join(",")}]`);
  await page.keyboard.press("e");
  await expect(editor(page)).toBeFocused();
  await watchKeys(page);
  await page.evaluate(() => {
    const ta = document.querySelector("#codeEditBody textarea");
    const at = ta.value.indexOf('"item500"') + 5;
    ta.setSelectionRange(at, at);
    window.__colored = [];
    const tokens = (layer) => [...layer.querySelectorAll(".code-edit-chunk")].reduce((sum, chunk) => sum + JSON.parse(chunk.getAttribute("data-tokens")).length, 0);
    const texts = (ranges) => [...(ranges ?? [])].map((range) => range.startContainer.data.slice(range.startOffset, range.endOffset));
    window.__colorsAtCaret = () => texts(CSS.highlights.get("grsmd-code-string"));
    // Spec: INV-86 (e).
    window.addEventListener("input", () => {
      const layer = document.querySelector("#codeEditBody .code-edit-layer");
      window.__blockAtKey = layer.querySelector(".code-edit-block");
      window.__colored.push(tokens(layer) >= 4000 && window.__colorsAtCaret().length > 0);
    });
  });
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => page.evaluate(() => window.__colorsAtCaret())).toContain('"item500"');
  await page.keyboard.type("abc", { delay: 300 });
  // Why: The colors of the place come in the key's own handler, and a later read would hide that they came late.
  expect(await page.evaluate(() => window.__colorsAtCaret())).toContain('"itemabc500"');
  await page.keyboard.press("Enter");
  await page.waitForTimeout(300); // Why: The next key has to come after the pause (200 ms), and nothing tells that the pause came.
  await page.keyboard.press("Backspace");
  await page.waitForTimeout(300); // Why: The pause (200 ms) must have come, and nothing tells that it did.
  await expect(editor(page)).toHaveValue(/"itemabc500"/);
  await expect.poll(() => page.evaluate(() => window.__colored)).toEqual(Array(5).fill(true));
  const keys = await page.evaluate(() => window.__keys);
  expect(keys).toHaveLength(5);
  // Why: the Backspace joins the two lines' blocks (a long line has a block of its own), so two places
  keys.forEach((key, index) => expect(key).toEqual({ layerShown: true, textTransparent: true, layerHoldsText: true, gutterWrites: 0, placesWritten: index === 4 ? 2 : 1 }));
  // Why: The key colors its text already, so only a new block shows that the pause colored the line again.
  await expect.poll(() => page.evaluate(() => window.__blockAtKey.isConnected)).toBe(false);
  await expect.poll(() => page.evaluate(() => window.__colorsAtCaret())).toContain('"itemabc500"');
});

for (const zoom of [1.15, 1.75]) {
  test(`INV-85 (1-k) should keep the colored characters at the textarea's far down in a file of 30,000 short lines, also behind a line typed there, at a zoom of ${zoom}`, async ({ page }) => {
    // Why: These are the zooms at which WebKit adds up the rounding of the lines' heights in the textarea and the gutter, but not in the layer.
    const marks = [5000, 12000, 15300, 20000, 25000, 30000];
    const lines = Array.from({ length: 30010 }, (_, i) => (marks.includes(i) ? "HHH" : ""));
    await page.goto("/");
    await page.evaluate((zoom) => (document.documentElement.style.zoom = String(zoom)), zoom);
    await drop(page, "long.js", lines.join("\n"));
    await page.locator("#editBtn").click();
    await expect(editor(page)).toBeFocused();
    await expect(page.locator("#codeEditBody")).not.toHaveClass(/\bcode-edit-plain\b/);
    /** Summary: The function shall return how far each marked line of the layer is below its number. */
    const off = () =>
      page.evaluate(() => {
        const topAt = (node, at) => {
          const range = document.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + 1);
          return range.getBoundingClientRect().top;
        };
        const numbers = document.querySelector(".code-edit-gutter").firstChild;
        const { value } = document.querySelector("textarea.code-edit-input");
        const inText = [...value.matchAll(/HHH/g)].map(({ index }) => value.slice(0, index).split("\n").length);
        const walker = document.createTreeWalker(document.querySelector(".code-edit-layer"), NodeFilter.SHOW_TEXT);
        const inLayer = [];
        while (walker.nextNode()) for (const { index } of walker.currentNode.data.matchAll(/HHH/g)) inLayer.push(topAt(walker.currentNode, index));
        return inLayer.map((top, i) => Math.round((top - topAt(numbers, numbers.data.indexOf(`\n${inText[i]}\n`) + 1)) * 10) / 10);
      });
    const isNear = (tops) => tops.length === marks.length && tops.every((top) => Math.abs(top) < 2);
    const atStart = await off();
    expect(isNear(atStart), JSON.stringify(atStart)).toBe(true);
    await editor(page).evaluate((el) => el.setSelectionRange(19000, 19000));
    await page.keyboard.press("Enter");
    await expect(page.locator(".code-edit-gutter")).toContainText(String(lines.length + 1)); // Why: The gutter is written at the pause.
    const afterPause = await off();
    expect(isNear(afterPause), JSON.stringify(afterPause)).toBe(true);
  });
}

for (const zoom of [1, 1.1, 1.25]) {
  test(`INV-85 (1-b)(1-j) should keep each line of the colored layer beside its number, on the screen and on paper, and where the view showed it, far down in a file of 30,000 short lines, at a zoom of ${zoom}`, async ({ page }) => {
    // Why: Under 48 KB a file has colors, and only lines this short bring it to where WebKit rounds the places of lines (from 2^18 px on).
    const marks = [5000, 15300, 20000, 30000];
    const lines = Array.from({ length: 30010 }, (_, i) => (marks.includes(i) ? "HHH" : ""));
    await page.goto("/");
    await page.evaluate((zoom) => (document.documentElement.style.zoom = String(zoom)), zoom);
    await drop(page, "long.js", lines.join("\n"));
    await expect(page.locator("#codeViewBody .code-line")).toHaveCount(lines.length);
    const inView = await page.evaluate((marks) => {
      const all = document.querySelectorAll("#codeViewBody .code-line");
      const topOf = (line) => all[line].getBoundingClientRect().top;
      return marks.map((line) => topOf(line) - topOf(0));
    }, marks);
    await page.locator("#editBtn").click();
    await expect(editor(page)).toBeFocused();
    await expect(page.locator("#codeEditBody")).not.toHaveClass(/\bcode-edit-plain\b/);
    /** Summary: The function shall return, per marked line, how far the layer's line is below the gutter's, and how far the gutter's line is below its first one. */
    const places = () =>
      page.evaluate((marks) => {
        const topAt = (node, at) => {
          const range = document.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + 1);
          return range.getBoundingClientRect().top;
        };
        const numbers = document.querySelector(".code-edit-gutter").firstChild;
        const walker = document.createTreeWalker(document.querySelector(".code-edit-layer"), NodeFilter.SHOW_TEXT);
        const inLayer = [];
        while (walker.nextNode()) for (const { index } of walker.currentNode.data.matchAll(/HHH/g)) inLayer.push(topAt(walker.currentNode, index));
        const inGutter = marks.map((line) => topAt(numbers, numbers.data.indexOf(`\n${line + 1}\n`) + 1));
        return { off: inGutter.map((top, i) => inLayer[i] - top), down: inGutter.map((top) => top - topAt(numbers, 0)) };
      }, marks);
    const onScreen = await places();
    for (const [i, line] of marks.entries()) {
      expect(Math.abs(onScreen.off[i]), `layer, line ${line}`).toBeLessThan(1);
      expect(Math.abs(onScreen.down[i] - inView[i]), `view, line ${line}`).toBeLessThan(1);
    }
    await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
    await page.emulateMedia({ media: "print" });
    const onPaper = await places();
    for (const [i, line] of marks.entries()) expect(Math.abs(onPaper.off[i]), `paper, line ${line}`).toBeLessThan(1);
  });
}
