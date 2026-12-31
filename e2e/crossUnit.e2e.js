import { test, expect, renderMarkdown, settled, fireClipboardEvent } from "./fixtures.js";
import { CONFIG } from "../src/js/config.ts";

// Spec: PRT-X04, PRT-X08, PRT-X11, PRT-U10, PRT-U20, PRT-Q01, PRT-M04, PRT-V11.
// Why: Each of these crosses the UI units, or needs a real browser to be seen (the review's T-3 and S-2, the release tests' U20, N1, N2, N3, M04 and N6).
// Why: Every test also checks in the fixtures that no request leaves for an external host and that nothing is logged as an error.

const RED_LIGHT = "rgb(207, 34, 46)"; // Why: This is #CF222E.
const RED_DARK = "rgb(248, 81, 73)"; // Why: This is #F85149.
const IMG = "https://img.example/a.png";

async function openEditMode(page, markdown) {
  await page.goto("/");
  await renderMarkdown(page, markdown);
  await page.locator("#editBtn").click();
  await expect(page.locator("#paletteSave")).toBeVisible();
}

const cell = (page, r, c) => page.locator("#preview table").first().locator("tr").nth(r).locator("th, td").nth(c);
const openCell = (page) => page.locator("#preview .grsmd-cell-editing");

test("INV-64, INV-65, INV-145 should keep Table and Format open through cell navigation and keep Table open on Insert row", async ({ page }) => {
  await openEditMode(page, ["| A | B |", "| --- | --- |", "| x | y |", "| p | q |", ""].join("\n"));
  for (const [opener, menu] of [["#paletteFormat", "#paletteFormatMenu"], ["#paletteTable", "#paletteTableMenu"]]) {
    await cell(page, 1, 0).click();
    await page.locator(opener).click();
    await expect(page.locator(menu)).toBeVisible();
    // Why: The palette's buttons must not take the focus, so the typing goes on in the cell.
    await page.keyboard.press("End");
    await page.keyboard.type("1");
    await page.keyboard.press("Tab");
    await expect(cell(page, 1, 1)).toHaveClass(/grsmd-cell-editing/);
    await expect(page.locator(menu), `${opener} after Tab`).toBeVisible();
    await page.keyboard.type("2");
    await page.keyboard.press(process.platform === "darwin" ? "Meta+Enter" : "Control+Enter");
    await expect(cell(page, 2, 1)).toHaveClass(/grsmd-cell-editing/);
    await expect(page.locator(menu), `${opener} after the key to the cell below`).toBeVisible();
    if (opener === "#paletteTable") {
      await page.locator("#paletteRow").click();
      await expect(cell(page, 3, 1)).toHaveClass(/grsmd-cell-editing/);
      await expect(page.locator(menu), "Table Palette after Insert row").toBeVisible();
    }
    await page.keyboard.press("Escape");
    await expect(openCell(page)).toHaveCount(0);
    await expect(page.locator(menu), `${opener} after closing the cell`).toBeVisible();
  }
});

test("INV-19, PRT-X04 should take HTML with an external image pasted into a cell as text, and load nothing when an image cell is edited and a row inserted (T-3 (11), S-2)", async ({ page }) => {
  await openEditMode(page, ["| A | B |", "| --- | --- |", `| ![i](${IMG}) | y |`, ""].join("\n"));
  await expect(page.locator("#preview .external-image-placeholder")).toHaveCount(1);
  await cell(page, 1, 1).click();
  await fireClipboardEvent(openCell(page), "paste", { "text/html": '<img src="https://img.example/pasted.png"><b>pasted</b>', "text/plain": "pasted" });
  await expect(cell(page, 1, 1)).toContainText("pasted");
  await expect(cell(page, 1, 1).locator("img, b")).toHaveCount(0);
  await page.keyboard.press("Tab");
  await cell(page, 1, 0).click({ position: { x: 3, y: 3 } }); // Why: The press is on the cell, not on its placeholder (INV-29).
  await expect(cell(page, 1, 0)).toHaveClass(/grsmd-cell-raw/);
  await page.keyboard.press("End");
  await page.keyboard.type(` ![j](https://img.example/b.png)`);
  await page.keyboard.press("Tab");
  await expect(cell(page, 1, 0).locator(".external-image-placeholder")).toHaveCount(2);
  await page.locator("#paletteTable").click();
  await page.locator("#paletteRow").click();
  await expect(page.locator("#preview table tr")).toHaveCount(3);
  await page.keyboard.press("Escape");
  await expect(page.locator("#preview img")).toHaveCount(0);
});

test("PRT-X11, 5.14.14 should commit a cell that was colored and left changed at [Dark], and show the color in its dark pair (T-3 (6))", async ({ page }) => {
  await openEditMode(page, ["| A | B |", "| --- | --- |", "| word | y |", ""].join("\n"));
  await cell(page, 1, 0).click();
  await cell(page, 1, 0).evaluate((td) => {
    const range = document.createRange();
    range.selectNodeContents(td);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  });
  await page.locator("#paletteFormat").click();
  await page.locator("#paletteColorRed").click();
  await expect(cell(page, 1, 0).locator("span[style]")).toHaveCSS("color", RED_LIGHT);
  await page.locator("#renderDark").click();
  await expect(page.locator("body")).toHaveClass(/\bdark\b/);
  await expect(page.locator("#editor")).toHaveValue(/<span style="color: #CF222E">word<\/span>/);
  await expect(openCell(page)).toHaveCount(0);
  await expect(cell(page, 1, 0).locator("span[style]")).toHaveCSS("color", RED_DARK);
});

test("PRT-U20, INV-46 should not scroll the preview at a move without a button after a click on a diagram opened its code (U20)", async ({ page }) => {
  const filler = Array.from({ length: 40 }, (_, i) => `Paragraph ${i} of filler text.\n`).join("\n");
  await openEditMode(page, `${filler}\n\`\`\`mermaid\nflowchart TD\n  A --> B\n  B --> C\n\`\`\`\n\n${filler}`);
  const diagram = page.locator("#preview .mermaid svg");
  // Why: A diagram is drawn when it is near what is shown (INV-132).
  await page.locator("#preview .mermaid").evaluate((box) => box.scrollIntoView({ block: "center" }));
  await expect(diagram).toHaveCount(1, { timeout: 20000 });
  await settled(page); // Why: The full render puts its scroll back when the DOM is stable (review CR-5).
  await page.evaluate(() => {
    const preview = document.querySelector("#preview");
    const svg = preview.querySelector(".mermaid svg");
    preview.scrollTop += svg.getBoundingClientRect().top - preview.getBoundingClientRect().top - preview.clientHeight / 2;
  });
  await settled(page);
  const box = await diagram.boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + Math.min(20, box.height / 2));
  await expect(page.locator("#preview textarea.md-block-editor")).toHaveValue(/^```mermaid/);
  const before = await page.evaluate(() => document.querySelector("#preview").scrollTop);
  await page.mouse.move(box.x + box.width / 2, box.y - 120, { steps: 6 });
  const after = await page.evaluate(() => ({ top: document.querySelector("#preview").scrollTop, cursor: document.body.style.cursor }));
  expect(after.top).toBe(before);
  expect(after.cursor).toBe("");
});

test("PRT-U10, PRT-M04 should not style a document's own app classes, show a pointer on the band, and draw math at 1.5 times the text (N2, N3, M04)", async ({ page }) => {
  await openEditMode(page, ['Text <span class="grsmd-table-tab">mine</span> and <span class="md-block-hidden">also mine</span> and <span>plain</span>.', "", "<!-- note -->", "", "Math $x^2$ here.", ""].join("\n"));
  const spans = page.locator("#preview p", { hasText: "Text" }).locator("span");
  const looks = () => spans.evaluateAll((elements) => elements.map((element) => [...getComputedStyle(element)].filter((name) => !/^(?:width|inline-size|perspective-origin|transform-origin)$/.test(name)).map((name) => `${name}: ${getComputedStyle(element).getPropertyValue(name)}`)));
  /** Summary: The function shall expect that each text of the document is seen, and that the two with a class of the app look as the plain one. */
  const expectPlainLook = async () => {
    await expect(spans).toHaveText(["mine", "also mine", "plain"]);
    for (const span of await spans.all()) await expect(span).toBeVisible();
    const [first, second, plain] = await looks();
    expect(plain).toContain("display: inline");
    expect(first).toEqual(plain);
    expect(second).toEqual(plain);
  };
  // Why: The rules of the tab and of the band differ between edit mode and outside it, so the texts are looked at in both.
  await expectPlainLook();
  await page.locator("#editBtn").click();
  await expect(page.locator("#paletteSave")).toBeHidden();
  await expectPlainLook();
  await page.locator("#editBtn").click(); // Why: The band is shown in edit mode only.
  const band = page.locator("#preview > .md-block-hidden");
  await band.hover();
  await expect(band).toHaveCSS("cursor", "pointer");
  const ratio = await page.locator("#preview .katex").first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize) / parseFloat(getComputedStyle(el.parentElement).fontSize));
  expect(ratio).toBeCloseTo(1.5, 2);
});

test.describe("touch", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 375, height: 812 } });

  test("PRT-Q01 should open the MCBSMD prompt at a long press on [?], and keep it open when the finger lifts (N1)", async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "a real touch sequence (CDP) is Chromium only");
    await page.goto("/");
    const box = await page.locator("#helpBtn").boundingBox();
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const client = await page.context().newCDPSession(page);
    await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
    await expect(page.locator("#promptModal")).toBeVisible();
    await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await client.detach();
    await page.waitForTimeout(300); // Why: Nothing tells that the lift of the finger has closed nothing.
    await expect(page.locator("#promptModal")).toBeVisible();
    await expect(page.locator("#helpModal")).toBeHidden();
  });

  /** Summary: The function shall give points of the page: on [?], and beside and below it, with the number of their finger. */
  async function placesAroundHelp(page) {
    const { x, y, width, height } = await page.locator("#helpBtn").boundingBox();
    const at = (id, dx, dy) => ({ id, x: x + width / 2 + dx, y: y + height / 2 + dy });
    return { on: (id) => at(id, 0, 0), moved: (id) => at(id, 1, 1), off: (id) => at(id, 0, height * 3), elsewhere: (id, dy = 0) => at(id, -200, 300 + dy) };
  }

  test("SC-17 (11-n) should open no prompt when the finger slides off [?], and open it when only a second finger beside [?] moves", async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "a real touch sequence (CDP) is Chromium only");
    await page.goto("/");
    const { on, off, moved, elsewhere } = await placesAroundHelp(page);
    const client = await page.context().newCDPSession(page);
    const touch = (type, ...touchPoints) => client.send("Input.dispatchTouchEvent", { type, touchPoints });

    await touch("touchStart", on(1));
    await touch("touchMove", off(1));
    await page.waitForTimeout(CONFIG.ui.longPressDuration * 2); // Why: Nothing tells that the time of the long press is over and opened nothing.
    await expect(page.locator("#promptModal")).toBeHidden();
    await touch("touchEnd");
    await expect(page.locator("#helpModal")).toBeHidden();

    await touch("touchStart", elsewhere(2));
    await touch("touchStart", elsewhere(2), on(1));
    await touch("touchMove", elsewhere(2, 20), moved(1));
    await expect(page.locator("#promptModal")).toBeVisible();
    await touch("touchEnd");
    await client.detach();
  });

  // Why: Playwright's WebKit makes no real touch but a tap, so the page gets the same events with the touches in them.
  test("SC-17 (11-n) should do the same with touch events that the test makes", async ({ page }) => {
    await page.goto("/");
    const { on, off, moved, elsewhere } = await placesAroundHelp(page);
    const help = page.locator("#helpBtn");
    const made = (points) => points.map(({ id, x, y }) => ({ identifier: id, clientX: x, clientY: y }));
    const send = (type, own, others = []) => help.dispatchEvent(type, { targetTouches: made(own), touches: made([...others, ...own]), changedTouches: made([...others, ...own]) });

    await send("touchstart", [on(1)]);
    await send("touchmove", [off(1)]);
    await page.waitForTimeout(CONFIG.ui.longPressDuration * 2); // Why: Nothing tells that the time of the long press is over and opened nothing.
    await expect(page.locator("#promptModal")).toBeHidden();
    await send("touchstart", [on(1)]);
    await send("touchmove", [moved(1)], [elsewhere(2)]);
    await expect(page.locator("#promptModal")).toBeVisible();
  });

  test("PRT-V11 should lay the page out 980 px wide on a phone (no viewport meta), with the top bar inside it (N6)", async ({ page, browserName }) => {
    test.skip(browserName === "firefox", "Playwright's Firefox does not emulate the 980 px layout this test is about (a 390 px screen is laid out 555 px wide)");
    await page.goto("/");
    // Why: Chromium's emulation reads innerWidth / scrollWidth 981 from rounding, so the elements are measured.
    const layout = await page.evaluate(() => {
      const width = document.documentElement.clientWidth;
      const past = [...document.querySelectorAll("body *")].filter((el) => el.getBoundingClientRect().right > width + 0.5);
      return { width, bar: document.querySelector("#topbar").getBoundingClientRect().right, past: past.map((el) => el.id || el.tagName) };
    });
    expect(layout.width).toBe(980);
    expect(layout.bar).toBeLessThanOrEqual(layout.width + 0.5);
    expect(layout.past).toEqual([]);
  });
});

test("PRT-X08 should move no block in edit mode, and put each tab right above its table, outside the header (P1, owner ruling 2026-10-23)", async ({ page }) => {
  const doc = ["Para one.", "", "| A | B |", "| --- | --- |", "| x | y |", "", "| C | D |", "| --- | --- |", "| z | w |", "", "## Head", "", "| E | F |", "| --- | --- |", "| q | r |", "", "Last para.", ""].join("\n");
  await page.goto("/");
  await renderMarkdown(page, doc);
  const tops = () => page.evaluate(() => [...document.querySelectorAll("#preview > .md-block")].map((b) => Math.round(b.getBoundingClientRect().top * 100) / 100));
  const before = await tops();
  await page.locator("#editBtn").click();
  await expect(page.locator("#paletteSave")).toBeVisible();
  // Why: Edit mode is on now, and a block that moves and comes back later would show only here.
  expect(await tops()).toEqual(before);
  const placement = await page.evaluate(() =>
    [...document.querySelectorAll("#preview > .md-block-table")].map((w) => {
      const tab = w.querySelector(":scope > .grsmd-table-tab").getBoundingClientRect();
      const table = w.querySelector(":scope > table").getBoundingClientRect();
      return { height: tab.height, gap: Math.round((table.top - tab.bottom) * 100) / 100 };
    }),
  );
  expect(placement).toHaveLength(3);
  for (const p of placement) {
    expect(p.height).toBe(16);
    expect(p.gap).toBe(0);
  }
  await page.locator("#editBtn").click();
  // Why: The press has ended edit mode, and a block that moves and comes back later would show only here.
  expect(await tops()).toEqual(before);
});
