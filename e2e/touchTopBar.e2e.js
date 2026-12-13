import { test, expect, dropFile, renderMarkdown, settled } from "./fixtures.js";

// The top bar on an iPad held upright (820 x 1180; the page has no viewport
// meta, so it is laid out 980 px wide and shown scaled). The owner's iPad
// (beta2, 2026-10-31): with a .json file in the code view, the file
// information next to the title shrank to about 40 px, its words broke one
// per line, and the bar, its buttons with it, grew to a quarter of the
// screen. Here the buttons are narrower than on the iPad (other fonts), so
// the second case widens them until the file information is as narrow.

test.use({ hasTouch: true, isMobile: true, viewport: { width: 820, height: 1180 } });

const JSON_TEXT = JSON.stringify({ name: "ipad-check", version: 1, settings: { theme: "light", editor: { fontSize: 14, tabSize: 2, wrap: false } } }, null, 2) + "\n";

/** The top bar's height, and the file information's width, rows and lines. */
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
  test(`a .json file in the code view, ${c.name}: the top bar keeps its height, and the file information one row per line (INV-89, FS-04)`, async ({ page, browserName }) => {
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
    // the two lines of the file information stay two rows
    expect(code.rows).toBe(code.lines);
    // the bar is as tall as in the Markdown view
    expect(Math.abs(code.bar - markdown.bar)).toBeLessThanOrEqual(1);
  });
}

// Spec: INV-113 (11), PRT-AN09. An iPhone (375 x 812): every shown button of the top bar, [Spelling] included,
// shows whole and inside the page, in the Markdown view and the code view.
// Why: the page has no viewport meta, so a phone lays it out about 980 px wide and shows it scaled (as on the
// iPad above); the test checks that layout and fails if a viewport meta makes it 375 px wide. #controls does
// not wrap, so the right edge and the cut text are the checks that can fail; one row and no overlap guard a
// later change of that rule.
test.describe("iPhone (375 x 812)", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 375, height: 812 } });

  /** Summary: the boxes of the shown top-bar buttons, and the page's layout width. */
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

  /** Summary: each button whole and inside the page, the tops within 1 px, and no button over the next. */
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

  test("the top bar shows every button whole in one row, [Spelling] included, in the Markdown view and the code view (PRT-AN09)", async ({ page, browserName }) => {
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
