import { test, expect, renderMarkdown } from "./fixtures.js";
import { CONFIG } from "../src/js/config.ts";

// Spec: INV-52, INV-71, INV-138, INV-142, PRT-V21.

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
 * Summary: The function shall draw a document and return for how many ms the page stood still at most, and how many fractions it shows.
 * Why: The page is free while it waits for a frame, so the longest time between two frames is the time that the document takes, whatever else the machine does before it.
 * @param end - words that only the last block of the document holds
 */
async function stillTime(page, markdown, end) {
  await page.goto("/");
  await renderMarkdown(page, "ready $x$\n");
  await expect(page.locator("#preview .katex")).toHaveCount(1); // Why: KaTeX has run, so its loading is not in the time.
  return page.evaluate(async ({ text, words }) => {
    const editor = document.getElementById("editor");
    const preview = document.getElementById("preview");
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    await frame();
    let last = performance.now();
    let longest = 0;
    editor.value = text;
    editor.dispatchEvent(new Event("input", { bubbles: true }));
    document.getElementById("renderLight").click();
    const isDone = () => Boolean(preview.lastElementChild?.textContent.includes(words));
    for (let framesAfter = 0; framesAfter < 5; framesAfter += Number(isDone())) {
      await frame();
      longest = Math.max(longest, performance.now() - last);
      last = performance.now();
    }
    return { longest, fractions: preview.querySelectorAll(".katex-html .mfrac").length };
  }, { text: markdown, words: end });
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
  // Spec: INV-145.
  // Why: The visible window is what the panel is placed in, and Firefox can give it a width that is a fraction more than the viewport (1280.1 for 1280).
  const shownRight = await page.evaluate(() => window.visualViewport.offsetLeft + window.visualViewport.width);
  expect(shownRight - viewport.width).toBeLessThan(1);
  expect(menu.x + menu.width).toBeLessThanOrEqual(shownRight + 0.01); // Why: The two numbers come from floats of the layout.
});

test("PRT-V21 should put inline math in at the caret, and draw it with KaTeX when it is applied with Esc", async ({ page }) => {
  await openEditMode(page, DOC);
  const ta = await editBlock(page, "Para one.", null, 4); // Why: The caret stands at "Para| one."
  await pressInFormat(page, "paletteInlineMath");
  await expect(ta).toHaveValue(`Para ${MATH} one.`);
  await expect(page.locator("#paletteFormatMenu")).toBeVisible();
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
  const ta = await editBlock(page, "Para one.", "call f($x)", 10); // Why: "$x)$" would be a formula of its own.
  await pressInFormat(page, "paletteInlineMath");
  await expect(page.locator("#toastContainer")).toContainText("You can't insert math here.");
  await expect(ta).toHaveValue("call f($x)");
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
  const { longest, fractions } = await stillTime(page, `deep $${"\\frac{".repeat(levels)}x${"}{y}".repeat(levels)}$\n`, "deep");
  expect(fractions).toBeGreaterThan(0);
  expect(longest).toBeLessThan(2000);
});

// Why: The first two are the ways in which answers of an AI came out as text or as a red error (JGQA MA1, MA2).
const AI_ANSWER = [
  "\u6587\u5b57\u306e\u7a2e\u985e\u6570\u3092 $N$\u3001\u9577\u3055\u3092 $L$\u3001\u56de\u6570\u3092 $R$ \u3068\u3059\u308b\u3002($N = 62$)\u3001\uff08$L$\uff09\u3068$R$\u306e\u7a4d\u3002",
  "",
  "**Unsuccessful search:**",
  "$$",
  "1 + \\alpha",
  "=",
  "\\frac{n + m}{m}",
  "$$",
  "",
  "- In a list:",
  "  $$",
  "  x^2",
  "  $$",
  "",
  "> In a quote:",
  "> $$",
  "> y^2",
  "> $$",
  "",
  "It costs $5 and $10, or US$5; use $HOME/$USER.",
  "",
].join("\n");

test("INV-142 should draw formulas right before Japanese text and right under a line of text, and leave prices as text", async ({ page }) => {
  await page.goto("/");
  await renderMarkdown(page, AI_ANSWER);
  await expect(page.locator("#preview .katex-display")).toHaveCount(3);
  await expect(page.locator("#preview .katex")).toHaveCount(9);
  await expect(page.locator("#preview .katex-error")).toHaveCount(0);
  await expect(page.locator("#preview li .katex-display, #preview blockquote .katex-display")).toHaveCount(2);
  await expect(page.locator("#preview h1, #preview h2")).toHaveCount(0);
  await expect(page.locator("#preview > .md-block").last()).toHaveText("It costs $5 and $10, or US$5; use $HOME/$USER.");
});

test("INV-142 should take the line of text above a formula as a block of its own to edit, with Undo", async ({ page }) => {
  const before = "Text:\n$$\nx^2\n$$\nAfter.\n";
  await openEditMode(page, before);
  await expect(page.locator("#preview > .md-block")).toHaveCount(3);
  const ta = await editBlock(page, "Text:", null, 5);
  await expect(ta).toHaveValue("Text:");
  await page.keyboard.type(" more");
  await page.keyboard.press("Escape");
  await expect(body(page)).toHaveValue("Text: more\n$$\nx^2\n$$\nAfter.\n");
  await expect(page.locator("#preview .katex-display")).toHaveCount(1);
  await page.locator("#paletteUndo").click();
  await expect(body(page)).toHaveValue(before);
  await expect(page.locator("#preview > .md-block")).toHaveCount(3);
});

test("INV-71 should make a formula of the lines typed with Enter right under a line of text", async ({ page }) => {
  await openEditMode(page, DOC);
  await editBlock(page, "Para one.", null, 9);
  for (const line of ["", "$$", "x^2"]) {
    await page.keyboard.type(line);
    await page.keyboard.press("Enter");
  }
  await page.keyboard.type("$$");
  await page.keyboard.press("Escape");
  await expect(page.locator("#preview .katex-display")).toHaveCount(1);
  await expect(body(page)).toHaveValue(/\$\$\nx\^2\n\$\$\n\nEnd\.\n$/);
});

test("INV-52 should put inline math between Japanese characters without spaces", async ({ page }) => {
  await openEditMode(page, DOC);
  const ta = await editBlock(page, "Para one.", "\u5f0f\u306f\u6b21", 2);
  await pressInFormat(page, "paletteInlineMath");
  await expect(ta).toHaveValue(`\u5f0f\u306f${MATH}\u6b21`);
  await page.keyboard.press("Escape");
  await expect(page.locator("#preview .katex")).toHaveCount(1);
  await expect(page.locator("#preview .katex-error")).toHaveCount(0);
});

for (const [name, piece, count] of [
  ["alone", "$", 100_000],
  ["between spaces", "$ ", 100_000],
  ["before names", "$HOME *x*\n", 10_000],
  ["in lines that open a formula", "a\\\n$$\n\n", 14_000],
  ["in open words of a formula", "$\\text{", 14_000],
  ["in closed words of a formula", "$\\text{$}", 11_000],
]) {
  test(`INV-142 should not hold the page for 1.5 seconds with very many dollar signs ${name}, nor so much longer than letters do`, { tag: "@alone" }, async ({ page }) => {
    const text = `${piece.repeat(count)}\n\nthe end\n`;
    // Why: Thousands of blocks take their time without a "$" too, so the same text with letters shows what the "$" add.
    const plain = await stillTime(page, text.replaceAll("$", "x"), "the end");
    const { longest } = await stillTime(page, text, "the end");
    test.info().annotations.push({ type: "still ms", description: `letters ${Math.round(plain.longest)}, dollar signs ${Math.round(longest)}` });
    expect(longest - plain.longest).toBeLessThan(1500);
    expect(longest).toBeLessThan(1500);
  });
}
