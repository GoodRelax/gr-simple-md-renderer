import { CONFIG } from "../src/js/config.ts";
import { test, expect, discardShownText, dropFile } from "./fixtures.js";
import { installFakeFiles } from "./fakeFiles.js";

// Spec: SC-44, INV-148, FS-45, PRT-AJ21, PRT-AJ22, PRT-AJ23.
// Summary: The tests shall check the large JSON editor through its screen, editing, search and print entry points.

const LEGACY_LIMIT = CONFIG.codeEdit.highlightMaxChars;
const JSON_LIMIT = CONFIG.codeEdit.jsonColorMaxChars;
const TIME_NOTICE = "This file is 200 KB or larger. Showing and editing it may take time.";
const LEGACY_NOTICE = "Colors are off while editing text over 48 KB.";
const PLAIN = /\bcode-edit-plain\b/;

const input = (page) => page.locator("#codeEditBody textarea.code-edit-input");
const body = (page) => page.locator("#codeEditBody");
const layer = (page) => body(page).locator(".code-edit-layer");

/**
 * Spec: INV-148 (4).
 * Summary: The function shall make valid ASCII JSON with the requested LF length and only short lines.
 */
function sizedJson(length) {
  const head = '{\n  "windowStart": "firstVisible",\n  "rows": [\n';
  const tail = '    "lastPrintedValue"\n  ]\n}\n';
  const row = `    "${"a".repeat(96)}",\n`;
  const fill = length - head.length - tail.length;
  return head + row.repeat(Math.floor(fill / row.length)) + " ".repeat(fill % row.length) + tail;
}

/**
 * Spec: INV-148.
 * Summary: The helper shall enter editing through the code view.
 */
async function editFile(page, name, text, readyText = "windowStart") {
  await dropFile(page, { name, text });
  await expect(page.locator("#codeViewBody")).toContainText(readyText, { timeout: 20000 });
  await page.locator("#editBtn").click();
  await expect(input(page)).toBeFocused();
}

/**
 * Spec: INV-148 (4).
 * Summary: The observer shall retain the toast history after dismissal.
 */
async function watchNotices(page) {
  await page.evaluate(() => {
    window.jsonNotices = [];
    new MutationObserver((records) => {
      for (const { addedNodes } of records) {
        for (const node of addedNodes) window.jsonNotices.push(node.textContent);
      }
    }).observe(document.getElementById("toastContainer"), { childList: true });
  });
  return () => page.evaluate(() => window.jsonNotices);
}

/**
 * Spec: INV-148 (1).
 * Summary: The helper shall read string coloring from spans or the long-line CSS highlight.
 */
function hasStringColor(page, text) {
  return layer(page).evaluate((root, word) => {
    for (const span of root.querySelectorAll(".hljs-string")) {
      if (span.textContent.includes(word)) return true;
    }
    const ranges = CSS.highlights?.get("grsmd-code-string") ?? [];
    for (const range of ranges) {
      // Why: The app registers StaticRange objects, which have no text of their own.
      const shown = range.startContainer.data.slice(range.startOffset, range.endOffset);
      if (root.contains(range.startContainer) && shown.includes(word)) return true;
    }
    return false;
  }, text);
}

for (const extension of ["json", "jsonc"]) {
  test(`AT-JWC-10${extension === "json" ? "a" : "b"} INV-148 should limit the screen layer only above 49,152 LF characters in .${extension}`, async ({ page }) => {
    await page.goto("/");
    const notices = await watchNotices(page);
    const atLimit = sizedJson(LEGACY_LIMIT);
    await editFile(page, `legacy.${extension}`, atLimit.replaceAll("\n", "\r\n"));
    await expect(input(page)).toHaveValue(atLimit);
    await expect(layer(page)).toContainText("lastPrintedValue");
    await expect.poll(() => hasStringColor(page, "firstVisible")).toBe(true);

    await page.locator("#editBtn").click();
    await editFile(page, `nearby.${extension}`, sizedJson(LEGACY_LIMIT + 1));
    await expect.poll(() => hasStringColor(page, "firstVisible")).toBe(true);
    await expect(layer(page)).not.toContainText("lastPrintedValue");

    await page.locator("#preview").evaluate((preview) => { preview.scrollTop = preview.scrollHeight; });
    await expect.poll(() => hasStringColor(page, "lastPrintedValue")).toBe(true);
    await expect(layer(page)).not.toContainText("firstVisible");
    expect(await notices()).not.toContain(LEGACY_NOTICE); // Why: The observer retains dismissed toasts through both editor entries.
  });
}

test("AT-JWC-11 INV-148 (4), INV-130 (5) should cross the configured limit in both directions and remember its notice until Reload", async ({ page }) => {
  test.setTimeout(90000);
  await page.addInitScript(installFakeFiles);
  discardShownText(page);
  await page.goto("/");
  const notices = await watchNotices(page);
  const atLimit = sizedJson(JSON_LIMIT);
  const limitText = JSON_LIMIT < 1024 * 1024 ? `${JSON_LIMIT / 1024} KB` : `${JSON_LIMIT / (1024 * 1024)} MB`;
  const message = `Colors are off while editing JSON over ${limitText}.`;
  const count = async () => (await notices()).filter((notice) => notice === message).length;

  await editFile(page, "limit.json", atLimit);
  await expect.poll(() => hasStringColor(page, "firstVisible"), { timeout: 10000 }).toBe(true);
  await page.keyboard.insertText(" ");
  await expect(body(page)).toHaveClass(PLAIN);
  await expect.poll(count).toBe(1);
  expect(await notices()).toContain(TIME_NOTICE); // Why: The observer was installed before the file opened and retains its earlier warning.

  await page.keyboard.press("Backspace");
  await expect(input(page)).toHaveValue(atLimit);
  await expect(body(page)).not.toHaveClass(PLAIN);
  await expect.poll(() => hasStringColor(page, "firstVisible"), { timeout: 10000 }).toBe(true);
  // Why: A made-up ClipboardEvent inserts nothing. A space is copied and pasted by the browser's own keys.
  const space = atLimit.indexOf(" ");
  await input(page).evaluate((el, at) => el.setSelectionRange(at, at + 1), space);
  await page.keyboard.press("ControlOrMeta+c");
  await input(page).evaluate((el) => el.setSelectionRange(0, 0));
  await page.keyboard.press("ControlOrMeta+v");
  await expect(body(page)).toHaveClass(PLAIN);
  await page.locator("#reloadBtn").click();
  await expect(input(page)).toHaveCount(0);
  await expect(page.locator("#codeViewBody")).toContainText("windowStart", { timeout: 20000 });
  expect(await count()).toBe(1); // Why: This checkpoint isolates the paste and Reload from the next limit crossing.

  await page.locator("#editBtn").click();
  await expect(input(page)).toHaveValue(atLimit);
  await expect(body(page)).not.toHaveClass(PLAIN);
  await page.keyboard.insertText(" ");
  await expect(body(page)).toHaveClass(PLAIN);
  await expect.poll(count).toBe(2);
  expect(await notices()).not.toContain(LEGACY_NOTICE); // Why: The observer retains the history of both limit crossings.
});

test("AT-JWC-12 INV-148, INV-92 should color a 350 KB JSON through fold, unfold, Undo and Redo", async ({ page }) => {
  test.setTimeout(60000);
  const groups = Object.fromEntries(Array.from({ length: 56 }, (_, group) => [
    `group${group}`,
    Array.from({ length: 24 }, (_, row) => `value${group}_${row}`.padEnd(260, "x")),
  ]));
  const text = `${JSON.stringify(groups, null, 2)}\n`;
  expect(text.length).toBeGreaterThan(345 * 1024);
  expect(text.length).toBeLessThan(355 * 1024);

  await page.goto("/");
  const notices = await watchNotices(page);
  await editFile(page, "plan.json", text, "group0");
  const expectColor = () => expect.poll(() => hasStringColor(page, "value0_0"), { timeout: 10000 }).toBe(true);
  await expectColor();

  const command = async (index) => {
    await page.locator("#commandsBtn").click();
    await page.locator("#codeCommandPalette button").nth(index).click();
    await page.keyboard.press("Escape");
  };
  await command(0);
  await expect(input(page)).toHaveValue(/\n  "group0": \[ "value0_0/);
  const folded = await input(page).inputValue();
  expect(JSON.parse(folded)).toEqual(groups);
  expect(folded.length).toBeGreaterThan(LEGACY_LIMIT);
  await expectColor();

  await page.locator("#paletteUndo").click();
  await expect(input(page)).toHaveValue(text);
  await expectColor();
  await page.locator("#paletteRedo").click();
  await expect(input(page)).toHaveValue(folded);
  await expectColor();

  await command(1);
  await expect(input(page)).toHaveValue(text);
  await expectColor();
  expect((await notices()).filter((notice) => notice === TIME_NOTICE)).toHaveLength(1);
  expect(await notices()).not.toContain(LEGACY_NOTICE); // Why: The observer accumulated toasts throughout folding and history operations.
});

test("AT-JWC-13 INV-148 (1-c)(2-c) should enter a multiline comment by Find after the view gave up coloring", async ({ page }) => {
  await page.addInitScript(() => {
    window.Worker = class {
      constructor() {
        throw new DOMException("refused", "SecurityError");
      }
    };
  });
  await page.goto("/");
  await page.waitForFunction(() => performance.getEntriesByName("grsmd-ran-hljs").length > 0);
  const notices = await watchNotices(page);
  const text = '{\n  "quoted": "/*",\n  /*\n' + "    comment filler\n".repeat(3400) + '    commentNeedle\n  */\n  "after": true\n}\n';
  await dropFile(page, { name: "comment.jsonc", text });
  const viewNotice = "Colors are off: this browser can't color large files.";
  await expect.poll(notices).toContain(viewNotice);
  await page.locator("#editBtn").click();
  await expect(input(page)).toBeFocused();
  await expect(layer(page).locator(".hljs-string").filter({ hasText: "/*" })).toBeVisible();
  await expect(layer(page)).not.toContainText("commentNeedle");

  await page.locator("#findBtn").click();
  await page.locator("#findInput").fill("commentNeedle");
  await expect(page.locator("#findCount")).toHaveText("1 / 1");
  await expect(layer(page).locator(".hljs-comment").filter({ hasText: "commentNeedle" }).first()).toBeInViewport();
  await expect(layer(page)).not.toContainText('"quoted"');
  expect((await notices()).filter((notice) => notice.startsWith("Colors are off"))).toEqual([viewNotice]);
});

test("AT-JWC-14 INV-148 (1), INV-80 (5) should show only nearby pieces of a long line and color a far search hit", async ({ page }) => {
  const value = `LEFT_VALUE${"x".repeat(52000)}RIGHT_VALUE`;
  const text = `{\n  "windowStart": "${value}"\n}\n`;
  await page.goto("/");
  await editFile(page, "wide.json", text);
  await expect.poll(() => hasStringColor(page, "LEFT_VALUE"), { timeout: 10000 }).toBe(true);
  await expect(layer(page)).not.toContainText("RIGHT_VALUE");
  await expect(page.getByText("Checking text alignment...", { exact: true })).toBeHidden();

  await page.locator("#findBtn").click();
  await page.locator("#findInput").fill("RIGHT_VALUE");
  await expect(page.locator("#findCount")).toHaveText("1 / 1");
  await expect.poll(() => hasStringColor(page, "RIGHT_VALUE"), { timeout: 10000 }).toBe(true);
  await expect(layer(page)).not.toContainText("LEFT_VALUE");
  await expect.poll(() => page.locator("#preview").evaluate((preview) => preview.scrollLeft)).toBeGreaterThan(0);
  await expect.poll(() => page.evaluate(() => [...(CSS.highlights?.get("grsmd-find-current") ?? [])].map((range) => range.startContainer.data.slice(range.startOffset, range.endOffset)))).toEqual(["RIGHT_VALUE"]);
});

/**
 * Spec: INV-148 (3).
 * Summary: The helper shall zoom the page and keep the app as tall as the window, as the browser's own zoom does.
 * Why: CSS zoom also scales the body's 100vh, which puts the foot of the preview below the window, where nothing can be seen.
 */
function zoomPage(page, zoom) {
  return page.evaluate((value) => {
    document.documentElement.style.zoom = String(value);
    document.body.style.height = `${window.innerHeight / value}px`;
    dispatchEvent(new Event("resize"));
  }, zoom);
}

/**
 * Spec: INV-148 (3).
 * Summary: The helper shall use the gutter coordinate as the scroll target.
 */
async function showLine(page, line) {
  await page.locator(".code-edit-gutter").evaluate((gutter, number) => {
    const node = gutter.firstChild;
    const at = `\n${node.data}\n`.indexOf(`\n${number}\n`);
    if (at < 0) throw new Error(`Missing gutter line ${number}`);
    const range = document.createRange();
    range.setStart(node, at);
    range.setEnd(node, at + 1);
    // Why: Under CSS zoom the focus can scroll the whole page sideways (Firefox at 200%), which the browser's own zoom does not.
    window.scrollTo(0, 0);
    const preview = document.getElementById("preview");
    const rect = preview.getBoundingClientRect();
    // Why: offsetHeight is rounded to whole px, so a ratio of heights is off by hundreds of px over 100,000 lines.
    const zoom = Number(document.documentElement.style.zoom) || 1;
    preview.scrollTop += (range.getBoundingClientRect().top - rect.top) / zoom - preview.clientHeight / 2;
  }, line);
}

/**
 * Spec: INV-148 (3).
 * Summary: The helper shall report the viewport gap between the gutter and a colored glyph.
 */
function readLineGap(page, line, word) {
  return body(page).evaluate((editor, { line, word }) => {
    const span = Array.from(editor.querySelectorAll(".code-edit-layer .hljs-string"))
      .find((element) => element.textContent === `"${word}"`);
    if (!span) return null;
    const numbers = editor.querySelector(".code-edit-gutter").firstChild;
    const at = `\n${numbers.data}\n`.indexOf(`\n${line}\n`);
    if (at < 0) return null;
    const range = document.createRange();
    range.setStart(numbers, at);
    range.setEnd(numbers, at + 1);
    return Math.abs(range.getBoundingClientRect().top - span.getBoundingClientRect().top);
  }, { line, word });
}

for (const zoom of [0.75, 1, 1.1, 1.15, 1.25, 1.5, 1.75, 2]) {
  test(`AT-JWC-15 INV-148 (3) should align colored JSON down to line 100,000 at ${zoom * 100}% CSS zoom`, async ({ page }) => {
    test.setTimeout(90000);
    const checkpoints = [1, 10000, 50000, 99999, 100000];
    const lines = Array(100000).fill("1,");
    lines[0] = '["line1",';
    for (const number of checkpoints.slice(1, -1)) lines[number - 1] = `"line${number}",`;
    lines[99999] = '"line100000"]';
    const text = lines.join("\n");
    const check = async (line, word = `line${line}`) => {
      await showLine(page, line);
      await expect(layer(page).locator(".hljs-string", { hasText: `"${word}"` }).first()).toBeInViewport();
      await expect.poll(async () => (await readLineGap(page, line, word)) ?? Infinity).toBeLessThanOrEqual(2);
    };

    await page.goto("/");
    await zoomPage(page, zoom);
    await editFile(page, "many.json", text, "line1");
    for (const line of checkpoints) await check(line);
    await expect(layer(page)).not.toContainText('"line1"');

    await check(50000);
    await input(page).evaluate((el, at) => el.setSelectionRange(at, at), text.indexOf('"line50000"'));
    await page.keyboard.press("Enter");
    await check(50001, "line50000");
    await check(100001, "line100000");
    await page.keyboard.press("Backspace");
    await expect(input(page)).toHaveValue(text);
    await check(100000);

    await zoomPage(page, 1.25);
    await check(100000);
  });
}

test("AT-JWC-16 INV-148 (5) should prepare colored print from the whole edited JSON even beyond the screen limit", async ({ page }) => {
  test.setTimeout(90000);
  await page.goto("/");
  const text = sizedJson(JSON_LIMIT);
  await editFile(page, "paper.json", text);
  const at = text.indexOf("lastPrintedValue");
  await input(page).evaluate((el, position) => el.setSelectionRange(position, position), at);
  await page.keyboard.insertText("unsaved_");
  await expect(body(page)).toHaveClass(PLAIN);
  const snapshot = () => page.evaluate(() => {
    const editor = document.querySelector("#codeEditBody textarea");
    const preview = document.getElementById("preview");
    return {
      value: editor.value,
      selection: [editor.selectionStart, editor.selectionEnd],
      scroll: [preview.scrollTop, preview.scrollLeft],
    };
  });
  const before = await snapshot();

  await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
  await page.emulateMedia({ media: "print" });
  const printed = body(page).locator(".hljs-string:visible");
  await expect(printed.filter({ hasText: '"firstVisible"' })).toHaveCount(1);
  await expect(printed.filter({ hasText: '"unsaved_lastPrintedValue"' })).toHaveCount(1);
  await expect(input(page)).toBeHidden();

  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await page.emulateMedia({ media: "screen" });
  await expect(input(page)).toBeVisible();
  await expect(body(page)).toHaveClass(PLAIN);
  await expect(body(page).locator(".hljs-string")).toHaveCount(0);
  expect(await snapshot()).toEqual(before); // Why: The print layer has been removed, so the restored editor is ready to compare.
});
