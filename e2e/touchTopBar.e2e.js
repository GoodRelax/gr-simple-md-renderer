import { test, expect, dropFile, renderMarkdown, settled, touchDevice, discardShownText } from "./fixtures.js";

// Spec: INV-89, FS-04.
// Why: The page has no viewport meta, so an iPad held upright (820 x 1180) lays it out 980 px wide and shows it scaled.
// Why: On the owner's iPad (beta2, 2026-10-31) the file information of a .json file shrank to about 40 px, its words broke one per line, and the bar grew to a quarter of the screen.
// Why: The buttons here are narrower than on the iPad (other fonts), so the second case widens them until the file information is as narrow.

test.use(touchDevice({ width: 820, height: 1180 }));

const JSON_TEXT = JSON.stringify({ name: "ipad-check", version: 1, settings: { theme: "light", editor: { fontSize: 14, tabSize: 2, wrap: false } } }, null, 2) + "\n";

/** Summary: The function shall return the height of the top bar, and the width, rows and lines of the file information. */
function topBar(page) {
  return page.evaluate(() => {
    const info = document.getElementById("fileInfo");
    const style = getComputedStyle(info);
    const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.2;
    const content = info.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    return {
      bar: document.getElementById("topbar").getBoundingClientRect().height,
      infoWidth: info.getBoundingClientRect().width,
      rows: Math.round(content / lineHeight),
      lines: info.textContent.split("\n").length,
    };
  });
}

for (const c of [
  { name: "as laid out here", buttonPadding: null },
  { name: "with buttons as wide as on the iPad (the file information under 80 px)", buttonPadding: "2px 18px" },
]) {
  test(`INV-89, FS-04 should keep the height of the top bar, and one row per line of the file information, for a .json file in the code view ${c.name}`, async ({ page, browserName }) => {
    discardShownText(page);
    await page.goto("/");
    if (c.buttonPadding) await page.addStyleTag({ content: `#controls button { padding: ${c.buttonPadding}; }` });
    await renderMarkdown(page, "# Markdown first\n\nText.\n");
    await settled(page);
    const markdown = await topBar(page);
    await dropFile(page, { name: "ipad-check.json", text: JSON_TEXT });
    await expect(page.locator("body")).toHaveClass(/\bview-code\b/);
    await expect(page.locator("#fileInfo")).toBeVisible();
    const code = await topBar(page);
    console.log(`${browserName} ${c.name}: markdown bar ${markdown.bar}, code ${JSON.stringify(code)}`);
    if (c.buttonPadding) expect(code.infoWidth).toBeLessThan(80);
    expect(code.rows).toBe(code.lines);
    expect(Math.abs(code.bar - markdown.bar)).toBeLessThanOrEqual(1);
  });
}

// Spec: INV-113 (11), PRT-AN09.
// Why: The page has no viewport meta, so a phone lays it out about 980 px wide and shows it scaled; the test checks that layout and fails if a viewport meta makes it 375 px wide.
// Why: #controls does not wrap, so the right edge and the cut text are the checks that can fail; one row and no overlap guard a later change of that rule.
test.describe("iPhone (375 x 812)", () => {
  test.use(touchDevice({ width: 375, height: 812 }));

  /** Summary: The function shall return the boxes of the shown buttons of the top bar, and the layout width of the page. */
  const buttonBoxes = (page) =>
    page.evaluate(() => ({
      width: document.documentElement.clientWidth,
      buttons: [...document.querySelectorAll("#controls button, #helpBtn")]
        .filter((b) => b.offsetParent !== null)
        .map((b) => {
          const r = b.getBoundingClientRect();
          return { id: b.id, left: r.left, right: r.right, top: r.top, scrollWidth: b.scrollWidth, clientWidth: b.clientWidth };
        }),
    }));

  /** Summary: The function shall check that each button is whole and inside the page, that the tops are within 1 px, and that no button lies over the next. */
  const expectOneRowWhole = ({ width, buttons }) => {
    expect(width).toBeGreaterThan(375);
    expect(buttons.map((b) => b.id)).toContain("spellBtn");
    for (const b of buttons) {
      expect(b.left, b.id).toBeGreaterThanOrEqual(0);
      expect(b.right, b.id).toBeLessThanOrEqual(width + 0.5);
      expect(b.scrollWidth, `${b.id}: its text is cut`).toBeLessThanOrEqual(b.clientWidth + 1);
    }
    const tops = buttons.map((b) => b.top);
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(1);
    const sorted = [...buttons].sort((a, b) => a.left - b.left);
    for (let i = 1; i < sorted.length; i++) expect(sorted[i].left, sorted[i].id).toBeGreaterThanOrEqual(sorted[i - 1].right - 0.5);
  };

  test("INV-113 (11), PRT-AN09 should show every button of the top bar whole in one row, [Spelling] included, in the Markdown view and the code view", async ({ page, browserName }) => {
    discardShownText(page);
    await page.goto("/");
    await renderMarkdown(page, "# Markdown\n\nText.\n");
    await settled(page);
    const markdown = await buttonBoxes(page);
    console.log(`${browserName} iPhone markdown: width ${markdown.width}, ${markdown.buttons.length} buttons, right edge ${Math.max(...markdown.buttons.map((b) => b.right))}`);
    expectOneRowWhole(markdown);
    await dropFile(page, { name: "iphone-check.json", text: JSON_TEXT });
    await expect(page.locator("body")).toHaveClass(/\bview-code\b/);
    const code = await buttonBoxes(page);
    console.log(`${browserName} iPhone code: width ${code.width}, ${code.buttons.length} buttons, right edge ${Math.max(...code.buttons.map((b) => b.right))}`);
    expectOneRowWhole(code);
  });
});
