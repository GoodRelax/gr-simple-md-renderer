import { CONFIG } from "../src/js/config.ts";
import { test, expect, dropFile, settled } from "./fixtures.js";

// Spec: INV-46, INV-77 (3), INV-80 (4), INV-113 (5).

const PARAGRAPHS = Array.from({ length: 50 }, (_, i) => `para ${i}`).join("\n\n");
const TEXT = ["# Start", "edit me", "```mermaid\nflowchart LR\n  A[One] --> B[Two]\n```", PARAGRAPHS, "## Far", "a NEEDLE and a langauge", PARAGRAPHS].join("\n\n");

/** Summary: The function shall return how far the element's top is below the top of the view. */
const belowTop = (locator) => locator.evaluate((el) => Math.round(el.getBoundingClientRect().top - document.querySelector("#preview").getBoundingClientRect().top));

/** Summary: The function shall type into the paragraph at the start and leave its editor open. */
async function editParagraph(page) {
  await page.locator("#preview p", { hasText: /^edit me$/ }).click();
  await page.locator("textarea.md-block-editor").pressSequentially("X");
}

const JUMPS = [
  {
    name: "a press on Find's next button",
    open: async (page) => {
      await page.click("#searchBtn");
      await page.fill("#searchInput", "NEEDLE");
      await expect(page.locator("#searchCount")).toHaveText(/1/);
      await settled(page);
    },
    change: editParagraph,
    jump: (page) => page.click("#searchNext"),
  },
  {
    name: "Find after an Undo",
    open: async (page) => {
      await page.click("#searchBtn");
      await page.fill("#searchInput", "NEEDLE");
      await editParagraph(page);
      await page.locator("#preview h1").click();
      await settled(page);
    },
    change: (page) => page.keyboard.press("ControlOrMeta+z"),
    jump: (page) => page.click("#searchNext"),
  },
  {
    name: "a press on a word of Spelling",
    open: async (page) => {
      await page.click("#spellBtn");
      await expect(page.locator("#spellList")).toContainText("langauge");
    },
    change: editParagraph,
    jump: (page) => page.locator("#spellList .spell-word", { hasText: "langauge" }).click(),
  },
];

for (const { name, open, change, jump } of JUMPS) {
  test(`INV-46: ${name} goes to the place, and the render of the change before it does not take the view back`, async ({ page }) => {
    await page.goto("/");
    await dropFile(page, { name: "jumps.md", text: TEXT });
    await expect(page.locator("#preview .mermaid svg")).toBeVisible();
    await page.click("#editBtn");
    await open(page);
    await page.locator("#preview").evaluate((el) => (el.scrollTop = 0));
    await change(page);
    await jump(page);
    const target = page.locator("#preview p", { hasText: "NEEDLE" });
    const height = await page.locator("#preview").evaluate((el) => el.clientHeight);
    await expect.poll(() => belowTop(target)).toBeLessThan(height);
    const atOnce = await belowTop(target);
    expect(atOnce).toBeGreaterThanOrEqual(0);
    // Why: The render ends at most CONFIG.rendering.stabilityTimeout after the change, and only its end could take the view back.
    await page.waitForTimeout(CONFIG.rendering.stabilityTimeout + 100);
    expect(Math.abs((await belowTop(target)) - atOnce)).toBeLessThanOrEqual(1);
  });
}
