import { test, expect, renderMarkdown } from "./fixtures.js";

// Spec: INV-122, INV-123.
// Why: The unit tests (AT-NST) check the limits; this checks that the built file has them. The light test Chromium loses the tab at 100 to 200 nested quotes, even in an empty page, so no quote here is drawn that deep.

const preview = (page) => page.locator("#preview");

test("INV-123: a quote that gets one level shallower on each of 30 lines shows with every line, and so does the text after it", async ({ page }) => {
  const quote = Array.from({ length: 30 }, (_, i) => `${">".repeat(30 - i)} line${i}`).join("\n");
  await page.goto("/");
  await renderMarkdown(page, `# Head\n\n${quote}\n\nafter *it*\n`);
  await expect(preview(page).locator("em")).toHaveText("it");
  await expect(preview(page)).toContainText("line0");
  await expect(preview(page)).toContainText("line29");
});

test("INV-122: a paragraph of 4,000 nested emphasis marks is no error: 200 levels nest, and the rest is text", async ({ page }) => {
  await page.goto("/");
  await renderMarkdown(page, `# Head\n\n${"*a ".repeat(4000)}${"b*".repeat(4000)}\n\nafter **it**\n`);
  await expect(preview(page).locator("strong")).toHaveText("it");
  await expect(preview(page).locator("em")).toHaveCount(200);
  await expect(preview(page)).not.toContainText("Couldn't read this Markdown");
});
