import { test, expect, renderMarkdown, settled } from "./fixtures.js";
import { pausedServer } from "./pausedServer.js";

// Summary: the spelling checker in a real browser (INV-113 to INV-115).
// Spec: INV-113, INV-114, INV-115. The window lists the suspect words and skips
// code, URLs, math and identifiers; a row goes to the word; a suggestion
// replaces it in the edit mode and one Undo takes it back; Ignore lasts for the
// tab and writes nothing to the browser's storage; Esc closes in its order; a
// block editor gets wavy lines after a typing pause. The fixtures fail a test
// that sends anything to another host.

test.beforeEach(async ({ page }) => {
  test.slow();
  await page.goto("/");
});

const DOC = [
  "# Spelling test",
  "",
  "I recieve the langauge file.",
  "",
  "\u3053\u306elangauge\u306e\u30d5\u30a1\u30a4\u30eb",
  "",
  "Skipped: `npm instal` my_langauge_key https://example.com/langauge $\\alpah$ teh color colour.",
  "",
  "Firefox opens here.",
  "",
].join("\n");

/** Summary: the rows of the window as text. */
const rows = (page) => page.locator("#spellList .spell-word").allTextContents();
/** Summary: one row of the window, by its word in lowercase. */
const row = (page, key) => page.locator(`#spellList .spell-row[data-spell-key="${key}"]`);
/** Summary: the text of the word gone to (the CSS highlight). */
const current = (page) => page.evaluate(() => [...(CSS.highlights.get("grsmd-spell-current") ?? [])][0]?.toString() ?? null);

test("INV-113 (1)-(5)(11): [Spelling] lists the suspect words in order and skips code, URLs, math, identifiers and short words", async ({ page }) => {
  await renderMarkdown(page, DOC);
  await settled(page);
  await page.locator("#spellBtn").click();
  await expect(page.locator("#spellPanel")).toBeVisible();
  await expect.poll(() => rows(page)).toEqual(["recieve", "langauge (2)", "Firefox"]);
  const order = await page.evaluate(() => [...document.getElementById("sidePanels").children].filter((p) => !p.hidden).map((p) => p.id));
  expect(order).toEqual(["spellPanel"]);
  await row(page, "langauge").locator(".spell-word").click();
  await expect.poll(() => current(page)).toBe("langauge");
  await expect(row(page, "langauge").locator(".spell-suggestion").first()).toHaveText("language");
  await expect(row(page, "langauge").locator(".spell-suggestion").first()).toBeDisabled();
  await row(page, "langauge").locator(".spell-word").click();
  await expect(page.locator(".spell-hit")).toContainText("\u3053\u306elangauge\u306e\u30d5\u30a1\u30a4\u30eb");
});

test("INV-113 (7), INV-48: in the edit mode a suggestion replaces the word, and one Undo takes it back", async ({ page }) => {
  await renderMarkdown(page, DOC);
  await settled(page);
  await page.locator("#editBtn").click();
  await page.locator("#spellBtn").click();
  await expect.poll(() => rows(page)).toContain("recieve");
  await row(page, "recieve").locator(".spell-word").click();
  await row(page, "recieve").locator(".spell-suggestion").first().click();
  await expect(page.locator("#preview")).toContainText("I receive the langauge file.");
  await expect.poll(() => rows(page)).toEqual(["langauge (2)", "Firefox"]);
  await page.locator("#paletteUndo").click();
  await expect(page.locator("#preview")).toContainText("I recieve the langauge file.");
  await expect.poll(() => rows(page)).toEqual(["recieve", "langauge (2)", "Firefox"]);
});

// Spec: INV-113 (7). The press on a suggestion commits the open editor first; the check that the commit asks for
// waits until the press ends, so the first press replaces (review M1: the row was rebuilt under the pointer).
test("INV-113 (7): with a changed block editor open, the first press of a suggestion commits the editor and replaces the word", async ({ page }) => {
  await renderMarkdown(page, "I recieve it.\n\nSecond paragraph here.\n");
  await settled(page);
  await page.locator("#editBtn").click();
  await page.locator("#spellBtn").click();
  await expect.poll(() => rows(page)).toEqual(["recieve"]);
  await row(page, "recieve").locator(".spell-word").click();
  await page.locator("#preview p", { hasText: "Second paragraph" }).click();
  const editor = page.locator("textarea.md-block-editor");
  await expect(editor).toBeFocused();
  await editor.press("End");
  await editor.pressSequentially(" wrongg", { delay: 20 });
  // Why: a slow press (150 ms from down to up), as a person's, leaves the commit's check time to run before the click.
  await row(page, "recieve").locator(".spell-suggestion").first().click({ delay: 150 });
  await expect(page.locator("#preview")).toContainText("I receive it.");
  await expect(page.locator("#preview")).toContainText("Second paragraph here. wrongg");
  await expect(editor).toHaveCount(0);
  await expect.poll(() => rows(page)).toEqual(["wrongg"]);
});

// Spec: INV-113 (7). A commit that changed a block before the place: the place moves with the text and is replaced.
test("INV-113 (7): with a block before the word changed and still open, the first press of a suggestion replaces the word", async ({ page }) => {
  await renderMarkdown(page, "First paragraph here.\n\nI recieve it.\n");
  await settled(page);
  await page.locator("#editBtn").click();
  await page.locator("#spellBtn").click();
  await expect.poll(() => rows(page)).toEqual(["recieve"]);
  await row(page, "recieve").locator(".spell-word").click();
  await page.locator("#preview p", { hasText: "First paragraph" }).click();
  const editor = page.locator("textarea.md-block-editor");
  await expect(editor).toBeFocused();
  await editor.press("End");
  await editor.pressSequentially(" More text", { delay: 20 });
  await row(page, "recieve").locator(".spell-suggestion").first().click({ delay: 150 });
  await expect(page.locator("#preview")).toContainText("First paragraph here. More text");
  await expect(page.locator("#preview")).toContainText("I receive it.");
  await expect.poll(() => rows(page)).toEqual([]);
});

// Spec: INV-113 (7). Touch commits the editor when the finger lifts and its click comes later: the check waits for it.
test.describe("touch (review N1)", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 820, height: 1180 } });

  /**
   * Summary: a tap on the middle of an element.
   * Why: the page has no viewport meta, so a mobile profile lays it out 980 px wide and shows it scaled; WebKit takes
   * the tap in the scaled screen pixels (Chromium in CSS pixels), as typingView.e2e.js does.
   */
  async function tapOn(page, browserName, locator) {
    await locator.scrollIntoViewIfNeeded();
    const box = await locator.boundingBox();
    const scale = browserName === "webkit" ? await page.evaluate(() => window.visualViewport.scale) : 1;
    await page.touchscreen.tap((box.x + box.width / 2) * scale, (box.y + box.height / 2) * scale);
  }

  test("INV-113 (7): with a changed block editor open, the first tap on a suggestion commits the editor and replaces the word", async ({ page, browserName }) => {
    await renderMarkdown(page, "I recieve it.\n\nSecond paragraph here.\n");
    await settled(page);
    await tapOn(page, browserName, page.locator("#editBtn"));
    await expect(page.locator("body")).toHaveClass(/\bedit-mode\b/);
    await tapOn(page, browserName, page.locator("#spellBtn"));
    await expect.poll(() => rows(page)).toEqual(["recieve"]);
    await tapOn(page, browserName, row(page, "recieve").locator(".spell-word"));
    await tapOn(page, browserName, page.locator("#preview p", { hasText: "Second paragraph" }));
    const editor = page.locator("textarea.md-block-editor");
    await expect(editor).toBeVisible();
    await editor.press("End");
    await editor.pressSequentially(" wrongg", { delay: 20 });
    await tapOn(page, browserName, row(page, "recieve").locator(".spell-suggestion").first());
    await expect(page.locator("#preview")).toContainText("I receive it.");
    await expect(page.locator("#preview")).toContainText("Second paragraph here. wrongg");
    await expect.poll(() => rows(page)).toEqual(["wrongg"]);
  });
});

// Spec: INV-113 (7), INV-80 (5). The owner's steps on beta7: [Edit] on the empty page starts an empty document (the
// palette comes through the block editor, not the [Edit] button's own path); a paragraph typed in its editor; the
// window opened with the editor still open; a suggestion pressed with the mouse. beta7 left the suggestions disabled.
test("INV-113 (7): in an empty document started by [Edit], with the block editor open, a suggestion pressed with the mouse replaces the word (beta7)", async ({ page }) => {
  await page.locator("#editBtn").click();
  const editor = page.locator("textarea.md-block-editor");
  await expect(editor).toBeFocused();
  await editor.pressSequentially("appple", { delay: 20 });
  await page.locator("#spellBtn").click();
  await expect.poll(() => rows(page)).toEqual(["appple"]);
  await row(page, "appple").locator(".spell-word").click();
  const suggestion = row(page, "appple").locator(".spell-suggestion").first();
  await expect(suggestion).toHaveText("apple");
  await expect(suggestion).toBeEnabled();
  await expect(page.locator("#replaceOneBtn")).toBeEnabled();
  await suggestion.click({ delay: 150 });
  await expect(page.locator("#preview")).toContainText("apple");
  await expect(page.locator("#preview")).not.toContainText("appple");
  await expect.poll(() => rows(page)).toEqual([]);
});

test("INV-113 (8)(13), CON-03, CON-13: Ignore lasts for the next documents and writes nothing to the browser's storage", async ({ page }) => {
  await renderMarkdown(page, DOC);
  await settled(page);
  await page.locator("#spellBtn").click();
  await row(page, "firefox").locator(".spell-ignore").click();
  await expect.poll(() => rows(page)).toEqual(["recieve", "langauge (2)"]);
  await page.locator("#clearBtn").click();
  await renderMarkdown(page, "Firefox and Firefox again, with wrongg.\n");
  await settled(page);
  await page.locator("#spellBtn").click();
  await expect.poll(() => rows(page)).toEqual(["wrongg"]);
  const stored = await page.evaluate(async () => ({
    local: localStorage.length,
    session: sessionStorage.length,
    cookie: document.cookie,
    databases: (await indexedDB.databases?.())?.length ?? 0,
    caches: (await caches.keys()).length,
  }));
  expect(stored).toEqual({ local: 0, session: 0, cookie: "", databases: 0, caches: 0 });
});

test("INV-113 (10), INV-80 (6): Esc closes the palette, Find, the spelling window and the Index in that order; inside the window at once", async ({ page }) => {
  await renderMarkdown(page, DOC);
  await settled(page);
  await page.locator("#editBtn").click();
  await page.locator("#indexBtn").click();
  await page.locator("#spellBtn").click();
  await page.locator("#searchBtn").click();
  // Why: a press on the preview in the edit mode would open a block editor; the focus only leaves the panels.
  await page.evaluate(() => document.activeElement?.blur());
  const shown = () => page.evaluate(() => ["searchPanel", "spellPanel", "indexPanel"].filter((id) => !document.getElementById(id).hidden));
  // Why: the first Esc closes the palette (11-c escapePressed).
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect.poll(shown).toEqual(["spellPanel", "indexPanel"]);
  await page.keyboard.press("Escape");
  await expect.poll(shown).toEqual(["indexPanel"]);
  await page.keyboard.press("Escape");
  await expect.poll(shown).toEqual([]);
  await page.locator("#spellBtn").click();
  await page.locator("#spellList .spell-word").first().focus();
  await page.keyboard.press("Escape");
  await expect(page.locator("#spellPanel")).toBeHidden();
});

test("INV-114: a block editor gets wavy lines after a typing pause, hides them while typing, none in a code block", async ({ page }) => {
  await renderMarkdown(page, "I recieve it.\n\n```\ncodde wrongg\n```\n");
  await settled(page);
  await page.locator("#editBtn").click();
  await page.locator("#preview p").first().click();
  const editor = page.locator("textarea.md-block-editor");
  await expect(editor).toBeFocused();
  const misses = () => page.locator(".md-invisible-overlay .spell-miss").allTextContents();
  await expect.poll(misses).toEqual(["recieve"]);
  await editor.press("End");
  await editor.pressSequentially(" beleive", { delay: 50 });
  // Spec: INV-114 (2) (JGQA S8 = a). While typing the wavy lines are hidden; the check after the pause draws them.
  await expect.poll(misses, { timeout: 400 }).toEqual([]);
  await expect.poll(misses).toEqual(["recieve", "beleive"]);
  await page.keyboard.press("Escape");
  await page.locator("#preview pre").first().click();
  await expect(editor).toBeFocused();
  await page.waitForTimeout(800);
  expect(await misses()).toEqual([]);
});

// Spec: INV-113 (12), INV-115 (2). The real data block, its arrival and its CSP hash: a server holds the file
// just before the dictionary's data block (pausedServer.js), so the window opens before the dictionary arrives.
test("INV-113 (12), INV-115 (2): before the dictionary arrives the window says Loading dictionary..., and lists when it arrives (PRT-AN07)", async ({ page, extraOrigins }) => {
  test.setTimeout(60000);
  const server = await pausedServer('<script type="text/plain" id="grsmd-lib-spell"');
  try {
    extraOrigins.allow(server.origin);
    await page.goto(server.url, { waitUntil: "commit" });
    await page.waitForFunction(() => performance.getEntriesByName("grsmd-core-ready").length > 0);
    await renderMarkdown(page, DOC);
    await page.locator("#spellBtn").click();
    await expect(page.locator("#spellStatus")).toHaveText("Loading dictionary...");
    await expect(page.locator("#spellList .spell-row")).toHaveCount(0);
    server.resume();
    await expect.poll(() => rows(page), { timeout: 30000 }).toContain("recieve");
    await expect(page.locator("#spellStatus")).toBeHidden();
  } finally {
    await server.close();
  }
});

// Spec: 5.22.6. Timing depends on the machine: only with GRSMD_PERF=1, as the other timing tests.
test("INV-113 and INV-114 (performance): the first open, a 1 MB list within 1,000 ms, a suggestion within 50 ms, the key time with and without wavy lines, and the check after a pause", async ({ page }) => {
  test.skip(process.env.GRSMD_PERF !== "1", "timing: GRSMD_PERF=1 only");
  // Spec: 5.22.6. The first run of the dictionary: the first [Spelling] on a short document, until its list shows.
  await renderMarkdown(page, "One recieve word.\n");
  await settled(page);
  const firstOpenMs = await page.evaluate(async () => {
    const start = performance.now();
    document.getElementById("spellBtn").click();
    // Why: a dictionary that fails never lists; the deadline ends the wait with NaN instead of the test's timeout.
    while (!document.querySelector("#spellList .spell-row")) {
      if (performance.now() - start > 20000) return Number.NaN;
      await new Promise((r) => setTimeout(r, 5));
    }
    return performance.now() - start;
  });
  console.log(`spell_first_open_ms=${firstOpenMs.toFixed(1)}`);
  expect(Number.isNaN(firstOpenMs)).toBe(false);
  await page.locator("#spellBtn").click();
  const big = "A paragraph with some wrongg words and a langauge here, plain text otherwise.\n\n".repeat(13000);
  await renderMarkdown(page, big);
  await settled(page, 1000);
  await page.locator("#spellBtn").click();
  await expect(row(page, "wrongg")).toBeVisible({ timeout: 30000 });
  // Why: the second open runs with the dictionary already unpacked (the target is for after it runs)
  await page.locator("#spellBtn").click();
  const listMs = await page.evaluate(async () => {
    const start = performance.now();
    document.getElementById("spellBtn").click();
    await new Promise((r) => requestAnimationFrame(() => r()));
    return performance.now() - start;
  });
  const suggestMs = await page.evaluate(() => {
    const start = performance.now();
    document.querySelector('#spellList .spell-row[data-spell-key="langauge"] .spell-word').click();
    return performance.now() - start;
  });
  console.log(`spell_list_1mb_ms=${listMs.toFixed(1)} spell_suggest_ms=${suggestMs.toFixed(1)}`);
  expect(listMs).toBeLessThan(1000);
  expect(suggestMs).toBeLessThan(50);

  // Spec: 5.22.6. The key time in a paragraph (wavy lines) and in a code block (none), 200 keys each: only the
  // synchronous handler (while typing neither editor has a layer, INV-114 (2)).
  // Why: the code block comes last: keys typed at its end break its closing fence, and nothing follows it then.
  const longParagraph = "Some recieve text and more words here. ".repeat(260).trim();
  await renderMarkdown(page, `Some recieve text here.\n\n${longParagraph}\n\n\`\`\`\nsome code here\n\`\`\`\n`);
  await settled(page);
  await page.locator("#editBtn").click();
  const keyTimes = async (block) => {
    await block.click();
    await page.waitForTimeout(800);
    const times = await page.evaluate(async () => {
      const textarea = document.querySelector("textarea.md-block-editor");
      const out = [];
      for (let i = 0; i < 200; i++) {
        const start = performance.now();
        textarea.setRangeText("a", textarea.value.length, textarea.value.length, "end");
        textarea.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: "a" }));
        out.push(performance.now() - start);
        await new Promise((r) => setTimeout(r, 30));
      }
      return out.sort((a, b) => a - b);
    });
    await page.keyboard.press("Escape");
    return { median: times[100], p95: times[190] };
  };
  const withLines = await keyTimes(page.locator("#preview p", { hasText: "Some recieve text here." }));

  // Spec: INV-114 (performance), 5.22.6. The check after a pause in a 10 KB editor: the longest frame gap
  // around the pause is an upper bound of the check and its drawing (one frame at 60 Hz is the floor).
  await page.locator("#preview p", { hasText: "and more words here" }).click();
  const misses = page.locator(".md-invisible-overlay .spell-miss");
  await expect.poll(() => misses.count()).toBeGreaterThan(0);
  const pause = await page.evaluate(async () => {
    const textarea = document.querySelector("textarea.md-block-editor");
    textarea.setRangeText(" a", textarea.value.length, textarea.value.length, "end");
    textarea.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: " a" }));
    let last = performance.now();
    let maxGap = 0;
    // Why: the check comes 500 ms after the key (CONFIG.spell.squigglePauseMs); 1,200 ms holds it.
    const end = last + 1200;
    while (performance.now() < end) {
      await new Promise((r) => requestAnimationFrame(() => r()));
      const now = performance.now();
      maxGap = Math.max(maxGap, now - last);
      last = now;
    }
    return { maxGap, length: textarea.value.length };
  });
  expect(pause.length).toBeGreaterThan(10000);
  await expect.poll(() => misses.count()).toBeGreaterThan(0);
  await page.keyboard.press("Escape");

  const without = await keyTimes(page.locator("#preview pre").first());
  console.log(`spell_key_ms_with=${JSON.stringify(withLines)} spell_key_ms_without=${JSON.stringify(without)}`);
  console.log(`spell_pause_check_frame_gap_ms=${pause.maxGap.toFixed(1)} (editor ${pause.length} characters)`);
});

// Spec: INV-114 (performance), 5.22.6. The time from a key to the frame after the next one in a 10 KB editor, with
// and without suspect words: while typing neither has a layer (the wavy lines come back after the pause).
test("INV-114 (performance): the time from a key to the next frames in a 10 KB editor, with and without suspect words", async ({ page }) => {
  test.skip(process.env.GRSMD_PERF !== "1", "timing: GRSMD_PERF=1 only");
  const withWords = "Some recieve text and more words here. ".repeat(260).trim();
  const plain = "Some plain text and more words here. ".repeat(275).trim();
  await renderMarkdown(page, `${withWords}\n\n${plain}\n`);
  await settled(page);
  await page.locator("#editBtn").click();
  const misses = page.locator(".md-invisible-overlay .spell-miss");
  /** Summary: open a paragraph, wait for its first check, then time 100 keys, each to the second frame after it. */
  const frameTimes = async (hasText, expectMarks) => {
    await page.locator("#preview p", { hasText }).click();
    await page.waitForTimeout(1000);
    if (expectMarks) await expect.poll(() => misses.count()).toBeGreaterThan(0);
    else expect(await misses.count()).toBe(0);
    const result = await page.evaluate(async () => {
      const textarea = document.querySelector("textarea.md-block-editor");
      const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
      const out = [];
      for (let i = 0; i < 100; i++) {
        const start = performance.now();
        textarea.setRangeText("a", textarea.value.length, textarea.value.length, "end");
        textarea.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: "a" }));
        await frame();
        await frame();
        out.push(performance.now() - start);
      }
      out.sort((a, b) => a - b);
      return { median: out[50], p95: out[95], length: textarea.value.length };
    });
    await page.keyboard.press("Escape");
    return result;
  };
  const withMarks = await frameTimes("recieve text", true);
  const without = await frameTimes("plain text", false);
  expect(withMarks.length).toBeGreaterThan(10000);
  expect(without.length).toBeGreaterThan(10000);
  console.log(`spell_key_frame_ms_with=${JSON.stringify(withMarks)} spell_key_frame_ms_without=${JSON.stringify(without)}`);
  // Spec: INV-114 (performance), 5.22.6. The difference of the medians is at most half a frame (8 ms) in every
  // browser: while typing the wavy lines are hidden and the layer is not copied (JGQA S8 = a).
  expect(withMarks.median - without.median).toBeLessThanOrEqual(8);
});
