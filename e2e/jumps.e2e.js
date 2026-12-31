import { CONFIG } from "../src/js/config.ts";
import { test, expect, dropFile, settled } from "./fixtures.js";
import { pausedServer, BEFORE_LIBRARIES } from "./pausedServer.js";

// Spec: INV-46, INV-77 (3), INV-78, INV-80 (4), INV-113 (5).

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
      await page.click("#findBtn");
      await page.fill("#findInput", "NEEDLE");
      await expect(page.locator("#findCount")).toHaveText(/1/);
      await settled(page);
    },
    change: editParagraph,
    jump: (page) => page.click("#findNext"),
  },
  {
    name: "Find after an Undo",
    open: async (page) => {
      await page.click("#findBtn");
      await page.fill("#findInput", "NEEDLE");
      await editParagraph(page);
      await page.locator("#preview h1").click();
      await settled(page);
    },
    change: (page) => page.keyboard.press("ControlOrMeta+z"),
    jump: (page) => page.click("#findNext"),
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
  test(`INV-46 should keep the view at the place of ${name}, when the render of the change before it ends`, async ({ page }) => {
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

// Why: The wheel turns 30 ms after the new block is on screen, while the drawing of the change waits for the page to be stable.
for (const { name, markdown, block, before, after } of [
  { name: "a paragraph", markdown: TEXT, block: "p", before: "edit me", after: "edited" },
  { name: "a diagram that gets higher", markdown: TEXT, block: ".mermaid", before: "A[One] --> B[Two]", after: "A[One] --> B[Two]\n  A --> C\n  A --> D\n  A --> E\n  A --> F\n  A --> G\n  A --> H" },
]) {
  test(`INV-46 should keep a turn of the wheel right after a change of ${name}`, async ({ page, browserName }) => {
    await page.goto("/");
    await dropFile(page, { name: "wheel.md", text: markdown });
    await expect(page.locator("#preview .mermaid svg")).toBeVisible();
    await settled(page);
    await page.click("#editBtn");
    await page.locator(`#preview ${block}`).first().click();
    const editor = page.locator("textarea.md-block-editor");
    await editor.fill((await editor.inputValue()).replace(before, after));
    await page.evaluate(() => {
      const preview = document.querySelector("#preview");
      window.__turned = new Promise((resolve) => {
        const observer = new MutationObserver(() => {
          if (preview.querySelector("textarea")) return;
          observer.disconnect();
          setTimeout(() => {
            preview.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: 900 }));
            const from = preview.scrollTop;
            preview.scrollTop += 900;
            const top = preview.getBoundingClientRect().top;
            const read = [...preview.querySelectorAll("p")].find((p) => p.getBoundingClientRect().top >= top);
            resolve({ by: preview.scrollTop - from, text: read.textContent, top: read.getBoundingClientRect().top });
          }, 30);
        });
        observer.observe(preview, { childList: true, subtree: true });
      });
    });
    await page.keyboard.press("Escape");
    const turned = await page.evaluate(() => window.__turned);
    expect(turned.by).toBeCloseTo(900, 0); // Why: Firefox scrolls by parts of a pixel.
    // Why: The drawing ends at most CONFIG.rendering.stabilityTimeout after the change, and only its end could take the view back.
    await page.waitForTimeout(CONFIG.rendering.stabilityTimeout + 200);
    const top = await page.locator("#preview p", { hasText: new RegExp(`^${turned.text}$`) }).first().evaluate((el) => el.getBoundingClientRect().top);
    console.log(`${browserName} ${name}: "${turned.text}" at ${turned.top} -> ${top}`);
    expect(Math.abs(top - turned.top)).toBeLessThanOrEqual(1);
  });
}

// Why: The formulas are drawn again when KaTeX arrives after the document, which pausedServer makes happen at a chosen time.
for (const how of ["a link", "the Index", "the wheel"]) {
  test(`INV-78 should keep a move by ${how} while formulas that arrived late are drawn`, async ({ page, extraOrigins }) => {
    const server = await pausedServer(BEFORE_LIBRARIES);
    extraOrigins.allow(server.origin);
    try {
      await page.goto(server.url, { waitUntil: "commit" });
      await expect(page.locator("#newTabBtn")).toBeVisible();
      await dropFile(page, { name: "late.md", text: `# Start\n\n[two](#far) $x^2$\n\n${PARAGRAPHS}\n\n## Far\n\n${PARAGRAPHS}` });
      await expect(page.locator("#preview h2")).toHaveCount(1);
      await settled(page);
      if (how === "the Index") await page.click("#indexBtn");
      await page.evaluate((way) => {
        window.__moved = new Promise((resolve) => {
          const preview = document.querySelector("#preview");
          const observer = new MutationObserver(() => {
            if (!preview.querySelector(".katex")) return;
            observer.disconnect();
            requestAnimationFrame(() => {
              if (way === "a link") preview.querySelector("a").click();
              else if (way === "the Index") [...document.querySelectorAll("#indexPanel .index-entry")].find((entry) => entry.textContent === "Far").click();
              else {
                preview.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: 300 }));
                preview.scrollTop += 300;
              }
              resolve(preview.scrollTop);
            });
          });
          observer.observe(preview, { childList: true, subtree: true });
        });
      }, how);
      server.resume();
      const moved = await page.evaluate(() => window.__moved);
      expect(moved).toBeGreaterThan(200);
      // Why: The drawing of the formulas ends at most CONFIG.rendering.stabilityTimeout after the change, and only its end could take the view back.
      await page.waitForTimeout(CONFIG.rendering.stabilityTimeout + 100);
      expect(Math.abs((await page.locator("#preview").evaluate((el) => el.scrollTop)) - moved)).toBeLessThanOrEqual(2);
    } finally {
      await server.close();
    }
  });
}
