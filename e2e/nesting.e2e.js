import { test, expect, renderMarkdown } from "./fixtures.js";

// Spec: INV-122, INV-123.
// Why: The unit tests (AT-NST) check the limits; this checks that the built file has them. The light test Chromium loses the tab at 100 to 200 nested quotes, even in an empty page, so no quote here is drawn that deep.

const preview = (page) => page.locator("#preview");

test("INV-123 should show every line of a quote that gets one level shallower on each of 30 lines, and the text after it", async ({ page }) => {
  const quote = Array.from({ length: 30 }, (_, i) => `${">".repeat(30 - i)} line${i}`).join("\n");
  await page.goto("/");
  await renderMarkdown(page, `# Head\n\n${quote}\n\nafter *it*\n`);
  await expect(preview(page).locator("em")).toHaveText("it");
  const lines = () => preview(page).evaluate((el) => el.textContent.match(/line\d+/g));
  await expect.poll(lines).toEqual(Array.from({ length: 30 }, (_, i) => `line${i}`));
});

test("INV-122 should nest 200 levels of a paragraph of 4,000 nested emphasis marks and leave the rest as text, with no error", async ({ page }) => {
  await page.goto("/");
  await renderMarkdown(page, `# Head\n\n${"*a ".repeat(4000)}${"b*".repeat(4000)}\n\nafter **it**\n`);
  await expect(preview(page).locator("strong")).toHaveText("it");
  await expect(preview(page).locator("em")).toHaveCount(200);
  await expect(preview(page)).not.toContainText("Reading this Markdown failed");
  // Why: 200 levels use up 400 of the 8,000 marks, and no other character goes.
  const counts = () => preview(page).locator("p").first().evaluate((el) => ["a", "b", "*"].map((char) => el.textContent.split(char).length - 1));
  await expect.poll(counts).toEqual([4000, 4000, 7600]);
});
