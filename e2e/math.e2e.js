import { test, expect, renderMarkdown } from "./fixtures.js";
import { CONFIG } from "../src/js/config.ts";

// Spec: INV-52, INV-138, PRT-V21.

// Why: This is CONFIG.edit.inlineMathTemplate.
const MATH = String.raw`$e = \lim_{n \to \infty} \left(1 + \frac{1}{n}\right)^{n} = \sum_{k=0}^{\infty} \frac{1}{k!}$`;
const NAMES = ["Maxwell's Equations", "Einstein Field Equations and Christoffel Symbols", "Schroedinger Equation, Wavefunction Normalization, and Pauli Matrices"];
// Why: AT-MATH-05 checks the text of the boxes itself.
const BOXES = CONFIG.edit.mathBoxesTemplate;
const DOC = "# Doc\n\nPara one.\n\nEnd.\n";

async function openEditMode(page, markdown) {
  await page.goto("/");
  await renderMarkdown(page, markdown);
  await page.locator("#editBtn").click();
  await expect(page.locator("#paletteSave")).toBeVisible();
}

async function editBlock(page, start, text, caret) {
  await page.locator("#preview > .md-block", { hasText: start }).first().click();
  const ta = page.locator("textarea.md-block-editor");
  await expect(ta).toBeVisible();
  await ta.evaluate(
    (el, { text, caret }) => {
      if (text !== null) {
        el.value = text;
        el.dispatchEvent(new Event("input", { bubbles: true }));
      }
      el.focus();
      el.setSelectionRange(caret, caret);
    },
    { text, caret },
  );
  return ta;
}

async function pressInFormat(page, id) {
  await page.locator("#paletteFormat").click();
  await expect(page.locator("#paletteFormatMenu")).toBeVisible();
  await page.locator(`#${id}`).click();
}

const body = (page) => page.locator("#editor");

/**
 * Summary: The function shall draw a document with one formula and return for how many ms the page stood still at most, and whether the formula was drawn.
 * Why: The page is free while it waits for a frame, so the longest time between two frames is the time that the formula takes, whatever else the machine does before it.
 */
async function stillTime(page, tex) {
  await page.goto("/");
  await renderMarkdown(page, "ready $x$\n");
  await expect(page.locator("#preview .katex")).toHaveCount(1); // Why: KaTeX has run, so its loading is not in the time.
  return page.evaluate(async (text) => {
    const editor = document.getElementById("editor");
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    await frame();
    let last = performance.now();
    let longest = 0;
    editor.value = text;
    editor.dispatchEvent(new Event("input", { bubbles: true }));
    document.getElementById("renderLight").click();
    const isDone = () => document.getElementById("preview").textContent.includes("deep");
    for (let framesAfter = 0; framesAfter < 5; framesAfter += Number(isDone())) {
      await frame();
      longest = Math.max(longest, performance.now() - last);
      last = performance.now();
    }
    return { longest, isDrawn: document.querySelector("#preview .katex-html .mfrac") !== null };
  }, `deep $${tex}$\n`);
}

test("PRT-V21 should show two rows in Text format: the formats, then inline math and the math boxes", async ({ page }) => {
  await openEditMode(page, DOC);
  await editBlock(page, "Para one.", null, 4);
  await page.locator("#paletteFormat").click();
  const red = await page.locator("#paletteColorRed").boundingBox();
  const inline = await page.locator("#paletteInlineMath").boundingBox();
  const box = await page.locator("#paletteMathBox").boundingBox();
  expect(inline.y).toBeGreaterThan(red.y + red.height - 1); // Why: The math stands in the second row.
  expect(Math.abs(inline.x - red.x)).toBeLessThan(1); // Why: The second row starts under the first button.
  expect(Math.abs(box.y - inline.y)).toBeLessThan(1);
  expect(box.x).toBeGreaterThan(inline.x);
  const menu = await page.locator("#paletteFormatMenu").boundingBox();
  const viewport = page.viewportSize();
  expect(menu.x).toBeGreaterThanOrEqual(0);
  expect(menu.x + menu.width).toBeLessThanOrEqual(viewport.width);
});

test("PRT-V21 should put inline math in at the caret, and draw it with KaTeX when it is applied with Esc", async ({ page }) => {
  await openEditMode(page, DOC);
  const ta = await editBlock(page, "Para one.", null, 4); // Why: The caret stands at "Para| one."
  await pressInFormat(page, "paletteInlineMath");
  await expect(ta).toHaveValue(`Para ${MATH} one.`);
  await expect(page.locator("#paletteFormatMenu")).toBeHidden();
  await expect(ta).toHaveJSProperty("selectionStart", 5 + MATH.length);
  await expect(ta).toHaveJSProperty("selectionEnd", 5 + MATH.length);
  await expect(ta).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator("textarea.md-block-editor")).toHaveCount(0);
  const para = page.locator("#preview > .md-block", { hasText: "Para" }).first();
  await expect(para.locator(".katex")).toHaveCount(1);
  await expect(page.locator("#preview .katex-error")).toHaveCount(0);
  await expect(body(page)).toHaveValue(`# Doc\n\nPara ${MATH} one.\n\nEnd.\n`);
});

test("PRT-V21 should show a toast and change nothing for inline math that would not read as itself", async ({ page }) => {
  await openEditMode(page, DOC);
  const ta = await editBlock(page, "Para one.", "costs $5 and", 12);
  await pressInFormat(page, "paletteInlineMath");
  await expect(page.locator("#toastContainer")).toContainText("You can't insert math here.");
  await expect(ta).toHaveValue("costs $5 and");
});

test("INV-52 should put three math boxes under their names in with one press of Insert math boxes, drawn, with nothing opened, and follow Undo and Redo", async ({ page }) => {
  await openEditMode(page, DOC);
  await editBlock(page, "Para one.", "Line one\nLine two", 4);
  await pressInFormat(page, "paletteMathBox");
  await expect(page.locator("#preview .katex-display")).toHaveCount(3);
  await expect(page.locator("#preview .katex-error")).toHaveCount(0);
  await expect(page.locator("textarea.md-block-editor")).toHaveCount(0);
  for (const name of NAMES) await expect(page.locator("#preview > .md-block", { hasText: name })).toHaveCount(1);
  const withBoxes = `# Doc\n\nLine one\n\n${BOXES}\n\nLine two\n\nEnd.\n`;
  await expect(body(page)).toHaveValue(withBoxes);

  await page.locator("#paletteUndo").click();
  await expect(page.locator("#preview .katex-display")).toHaveCount(0);
  await expect(body(page)).toHaveValue("# Doc\n\nLine one\nLine two\n\nEnd.\n");

  await page.keyboard.press("Control+Shift+Z");
  await expect(page.locator("#preview .katex-display")).toHaveCount(3);
  await expect(body(page)).toHaveValue(withBoxes);
});

test("INV-52 should refuse the math boxes in a math block with a toast, and keep the editor", async ({ page }) => {
  await openEditMode(page, DOC);
  const ta = await editBlock(page, "Para one.", "$$\nx\n$$", 3);
  await pressInFormat(page, "paletteMathBox");
  await expect(page.locator("#toastContainer")).toContainText("Can't insert here. Try outside this block.");
  await expect(ta).toHaveValue("$$\nx\n$$");
});

// Why: The hidden MathML of this formula alone held WebKit for 5 seconds; the unit tests count its elements, and only a browser shows the time.
test("INV-138 should draw a fraction with many others inside its numerator without holding the page for 2 seconds", async ({ page, browserName }) => {
  const levels = browserName === "chromium" ? 10 : 20; // Why: The Chromium of the tests loses its tab from 15 levels on, with the visible formula alone (5.13.5).
  const { longest, isDrawn } = await stillTime(page, `${"\\frac{".repeat(levels)}x${"}{y}".repeat(levels)}`);
  expect(isDrawn).toBe(true);
  expect(longest).toBeLessThan(2000);
});
