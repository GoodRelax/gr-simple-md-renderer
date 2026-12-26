import { test, expect, renderMarkdown, settled } from "./fixtures.js";

// Spec: INV-136.
// Why: The unit tests (AT-LTX) check what is read; this checks in the built file that the picture shows and that editing and Undo work beside it. Chromium and Firefox showed an error instead of such a document from about 8 million characters on (measured 2026-12-23).

const MOD = process.platform === "darwin" ? "Meta" : "Control";
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg";
const PICTURE = `![x](data:image/png;base64,${PNG}${"A".repeat(10 * 1024 * 1024)})`; // Summary: The value shall be a picture of one pixel with zeros after its end, which a browser draws.
const DOC = `# Head\n\n${PICTURE}\n\nafter *it*\n`;

test("INV-136 should show the picture and the text of a document with one embedded picture of 10 MB, edit the text and undo it, and open and close the picture's own block", async ({ page }) => {
  test.slow();
  await page.goto("/");
  await renderMarkdown(page, DOC);
  const preview = page.locator("#preview");
  await expect(preview.locator("em")).toHaveText("it");
  await expect.poll(() => preview.locator("img").evaluate((img) => img.naturalWidth)).toBe(1);

  await page.locator("#editBtn").click();
  await expect(page.locator("#paletteSave")).toBeVisible();
  await settled(page);
  const editor = preview.locator("textarea.md-block-editor");
  await preview.locator("p", { hasText: "after" }).click();
  await page.keyboard.press("End");
  await page.keyboard.type(" More");
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
  await expect(preview.locator("p", { hasText: "after it More" })).toBeVisible();
  await page.keyboard.press(`${MOD}+z`);
  await expect(preview.locator("p", { hasText: "More" })).toHaveCount(0);
  await expect(preview.locator("img")).toHaveCount(1);

  await preview.locator("p", { has: page.locator("img") }).click();
  await expect(editor).toBeVisible();
  await expect.poll(() => editor.evaluate((el) => el.value.length)).toBe(PICTURE.length);
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
  await expect(preview.locator("img")).toHaveCount(1);
  await expect.poll(() => page.locator("#editor").evaluate((el, length) => el.value.length === length && el.value.endsWith("\n\nafter *it*\n"), DOC.length)).toBe(true);
});

test.describe("a paragraph that marked cannot read", () => {
  test.use({ allowPageProblems: { texts: [/^console\.error: Markdown block split failed: /, /^console\.error: Markdown parse of block 1 failed: (?:RangeError|InternalError)$/] } });

  test("INV-136, FS-01 should show the source below the error message of a document with one paragraph of 2,000,000 lines, and keep the text", async ({ page, browserName }) => {
    test.skip(browserName === "webkit", "WebKit takes over 90 s for so many lines, with and without the message");
    test.slow();
    const lines = "a\n".repeat(2_000_000);
    await page.goto("/");
    await renderMarkdown(page, `${lines}end`);
    const shown = page.locator("#preview pre");
    await expect(shown).toHaveCount(202); // Why: The message comes first, and then the 2,000,001 lines in parts of 10,000.
    await expect(shown.first()).toContainText("Reading this Markdown failed");
    // Why: Firefox shows nothing of an element that is too tall.
    await expect.poll(() => shown.nth(1).evaluate((el) => [el.textContent.length, el.getBoundingClientRect().height > 100_000])).toEqual([19_999, true]);
    await expect(shown.nth(1)).toBeInViewport();
    await expect(shown.last()).toHaveText("end");
    await expect.poll(() => page.locator("#editor").evaluate((el) => el.value.length)).toBe(lines.length + 3);
  });
});
