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
