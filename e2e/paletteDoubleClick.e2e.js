import { test, expect, renderMarkdown } from "./fixtures.js";
import { CONFIG } from "../src/js/config.ts";

// Spec: INV-68, INV-36, INV-29.
// Why: A browser counts a click after a drag or a long press as a double click, and on touch it may zoom at two quick taps, so real browsers check both.

const DOC = "# Doc\n\nPara one.\n\nPara two.\n";
const LONG_PRESS_MS = CONFIG.edit.paletteLongPressMs;
// Why: Nothing tells that no long press and no late double click of the browser changes the palette or opens a block.
const lateGesture = (page, ms = LONG_PRESS_MS + 100) => page.waitForTimeout(ms);

async function openEditMode(page) {
  await page.goto("/");
  await renderMarkdown(page, DOC);
  await page.locator("#editBtn").click();
  await expect(page.locator("#paletteSave")).toBeVisible();
}

const palette = (page) => page.locator("#editPalette");
const grip = (page) => page.locator("#paletteGrip");
const blockEditor = (page) => page.locator("#preview textarea.md-block-editor");

async function gripCenter(page) {
  const box = await grip(page).boundingBox();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function expectMinimized(page, minimized) {
  if (minimized) await expect(palette(page)).toHaveClass(/edit-palette-minimized/);
  else await expect(palette(page)).not.toHaveClass(/edit-palette-minimized/);
}

/** Summary: The function shall return the text that the document selection holds, and whether that selection starts in the palette. */
function documentSelection(page) {
  return page.evaluate(() => {
    const s = window.getSelection();
    const node = s.rangeCount ? s.anchorNode : null;
    return { text: s.toString(), inPalette: Boolean(node && document.getElementById("editPalette").contains(node)) };
  });
}

test("INV-68 should minimize and restore the palette at a mouse double click on the grip, keep the grip in place, and select no text and start nothing else", async ({ page }) => {
  await openEditMode(page);
  const body = await page.locator("#editor").inputValue();
  const before = await grip(page).boundingBox();
  const c = await gripCenter(page);
  await page.mouse.dblclick(c.x, c.y);
  await expectMinimized(page, true);
  const after = await grip(page).boundingBox();
  expect(Math.abs(after.x - before.x)).toBeLessThan(1);
  expect(Math.abs(after.y - before.y)).toBeLessThan(1);
  await expect.poll(() => documentSelection(page)).toEqual({ text: "", inPalette: false });
  await expect(blockEditor(page)).toHaveCount(0);
  await page.mouse.dblclick(c.x, c.y);
  await expectMinimized(page, false);
  await expect.poll(() => documentSelection(page)).toEqual({ text: "", inPalette: false });
  await expect(blockEditor(page)).toHaveCount(0);
  await expect(page.locator("#editor")).toHaveValue(body);
});

test("INV-68, INV-36 should keep the open block editor, its focus and its selection at a double click on the grip", async ({ page }) => {
  await openEditMode(page);
  await page.locator("#preview > .md-block", { hasText: "Para one." }).first().click();
  const ta = blockEditor(page);
  await expect(ta).toBeVisible();
  await ta.evaluate((el) => {
    el.focus();
    el.setSelectionRange(1, 4);
  });
  const c = await gripCenter(page);
  await page.mouse.dblclick(c.x, c.y);
  await expectMinimized(page, true);
  await expect(ta).toBeVisible();
  await expect(ta).toBeFocused();
  await expect(ta).toHaveJSProperty("selectionStart", 1);
  await expect(ta).toHaveJSProperty("selectionEnd", 4);
  await expect(ta).toHaveValue("Para one.");
  await page.mouse.dblclick(c.x, c.y);
  await expectMinimized(page, false);
  await expect(ta).toBeFocused();
  await expect(ta).toHaveJSProperty("selectionStart", 1);
  await expect(ta).toHaveJSProperty("selectionEnd", 4);
});

test("INV-68 should not toggle after a drag or a long press followed by a click that the browser counts as a double click", async ({ page }) => {
  await openEditMode(page);
  let c = await gripCenter(page);
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  await page.mouse.move(c.x - 40, c.y - 30, { steps: 4 });
  await page.mouse.move(c.x - 80, c.y - 60, { steps: 4 });
  await page.mouse.up();
  c = await gripCenter(page);
  await page.mouse.move(c.x, c.y);
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
  await lateGesture(page);
  await expectMinimized(page, false);

  // Why: The long press minimizes by itself, and the press after it counts as the second click.
  await page.mouse.down();
  await expectMinimized(page, true);
  await page.mouse.up();
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
  await lateGesture(page, 100);
  await expectMinimized(page, true);
});

test("INV-68 should not minimize at a double click on a palette button or a popover", async ({ page }) => {
  await openEditMode(page);
  const button = await page.locator("#paletteMermaid").boundingBox();
  await page.mouse.dblclick(button.x + button.width / 2, button.y + button.height / 2);
  await expectMinimized(page, false);

  const popover = page.locator("#paletteMermaidMenu");
  await expect(popover).toBeHidden();
  await page.locator("#paletteMermaid").click();
  await expect(popover).toBeVisible();
  const menu = await popover.boundingBox();
  await page.mouse.dblclick(menu.x + 3, menu.y + menu.height / 2); // Why: The padding of the popover is 6 px wide, so no item takes the presses.
  await expectMinimized(page, false);
  await expect(popover).toBeVisible();
});

test.describe("touch", () => {
  test.use({ hasTouch: true });

  /**
   * Summary: The function shall stop the page's clock, so that its time passes only by page.clock.runFor from then on.
   * Why: The app counts two taps within paletteDoubleTapMs as a pair, and on a loaded machine (WebKit) real time between the taps goes past it or falls short of it.
   */
  const stopClock = async (page) => page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));

  test("INV-68 should minimize once at two quick taps on the grip, without a zoom, restore at two more, and do nothing at slow taps", async ({ page }) => {
    await page.clock.install();
    await openEditMode(page);
    await stopClock(page);
    await page.evaluate(() => {
      window.__gripPointerTypes = [];
      document.getElementById("editPalette").addEventListener("pointerdown", (e) => window.__gripPointerTypes.push(e.pointerType), true);
    });
    const c = await gripCenter(page);
    await page.touchscreen.tap(c.x, c.y);
    await expectMinimized(page, false);
    await page.touchscreen.tap(c.x, c.y);
    await expectMinimized(page, true);
    await page.clock.runFor(LONG_PRESS_MS + 100);
    await lateGesture(page);
    await expectMinimized(page, true);
    await expect.poll(() => page.evaluate(() => window.visualViewport?.scale ?? 1)).toBe(1);
    await expect.poll(() => documentSelection(page)).toEqual({ text: "", inPalette: false });
    await page.touchscreen.tap(c.x, c.y);
    await page.touchscreen.tap(c.x, c.y);
    await expectMinimized(page, false);
    await page.clock.runFor(LONG_PRESS_MS + 100);
    await lateGesture(page);
    await expectMinimized(page, false);

    await page.touchscreen.tap(c.x, c.y);
    await page.clock.runFor(CONFIG.edit.paletteDoubleTapMs + 150);
    await page.touchscreen.tap(c.x, c.y);
    await lateGesture(page, 100);
    await expectMinimized(page, false);
    await expect(blockEditor(page)).toHaveCount(0);
    // Why: The taps must come as touch, because a mouse goes the way of the dblclick and not that of paletteDoubleTapMs.
    const types = await page.evaluate(() => window.__gripPointerTypes);
    expect(types).toHaveLength(6);
    expect(new Set(types)).toEqual(new Set(["touch"]));
  });

  test("INV-68, INV-29 should keep the grip's double tap (PD1) and the preview's double tap (AQ3) apart", async ({ page }) => {
    await page.clock.install();
    await page.goto("/");
    await renderMarkdown(page, DOC);
    const para = page.locator("#preview > .md-block", { hasText: "Para one." }).first();
    const p = await para.boundingBox();
    const at = { x: p.x + 10, y: p.y + p.height / 2 };
    const p2 = await page.locator("#preview > .md-block", { hasText: "Para two." }).first().boundingBox();
    const elsewhere = { x: p2.x + 10, y: p2.y + p2.height / 2 };
    // Why: On touch a double tap on the preview starts no editing (AQ3).
    await page.touchscreen.tap(at.x, at.y);
    await page.touchscreen.tap(at.x, at.y);
    await lateGesture(page);
    await expect(palette(page)).toBeHidden();
    await expect(blockEditor(page)).toHaveCount(0);
    await page.locator("#editBtn").tap();
    await expect(page.locator("#paletteSave")).toBeVisible();
    const body = await page.locator("#editor").inputValue();
    const c = await gripCenter(page);
    await stopClock(page);
    await page.touchscreen.tap(c.x, c.y);
    await page.touchscreen.tap(c.x, c.y);
    await expectMinimized(page, true);
    await page.clock.runFor(LONG_PRESS_MS + 100);
    await page.waitForTimeout(LONG_PRESS_MS + 100); // Why: real time too, for a dblclick or a click the browser sends late.
    await expectMinimized(page, true);
    await expect(blockEditor(page)).toHaveCount(0);
    await expect(page.locator("#editor")).toHaveValue(body);
    // Why: Taps on the preview must neither restore the palette nor count toward the pair on the grip.
    await page.touchscreen.tap(at.x, at.y);
    await expect(blockEditor(page)).toHaveCount(1); // Spec: INV-29.
    await expectMinimized(page, true);
    await page.touchscreen.tap(c.x, c.y); // Why: A tap on the preview and one on the grip make no pair.
    await page.clock.runFor(LONG_PRESS_MS + 100);
    await lateGesture(page);
    await expectMinimized(page, true);
    // Why: The press on the preview breaks the pair of the grip (coordinator's ruling Q1).
    // Why: The press is on another paragraph, not at the open editor's caret: there Firefox shows its own handle to drag the caret, and a tap on that handle sends the page no event at all.
    await page.touchscreen.tap(c.x, c.y);
    await page.touchscreen.tap(elsewhere.x, elsewhere.y);
    await page.touchscreen.tap(c.x, c.y);
    await page.clock.runFor(LONG_PRESS_MS + 100);
    await lateGesture(page);
    await expectMinimized(page, true);
    await expect(blockEditor(page)).toHaveValue("Para two."); // Why: The middle tap did reach the page.
  });
});
