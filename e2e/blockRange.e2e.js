import { test, expect, renderMarkdown, settled, fireClipboardEvent } from "./fixtures.js";

// Spec: INV-74.

const MOD = process.platform === "darwin" ? "Meta" : "Control";
const expectBody = (page, value) => expect(page.locator("#editor")).toHaveValue(value);
const bar = (page) => page.locator(".grsmd-block-range-bar");
const barButton = (page, index) => bar(page).locator("button").nth(index);
const framed = (page) => page.locator("#preview > .md-block.md-block-range");

const DOC =
  "# Title\n\nFirst para with **bold**.\n\nSecond para.\n\n- one\n- two\n\n| A | B |\n| --- | --- |\n| x | y |\n\n" +
  "```js\nconst a = 1;\n```\n\n```mermaid\nflowchart TD\n  A --> B\n```\n\nLast para.\n";

async function openEditMode(page, markdown = DOC) {
  await page.goto("/");
  await renderMarkdown(page, markdown);
  await page.locator("#editBtn").click();
  await expect(page.locator("#paletteSave")).toBeVisible();
  await settled(page);
}

/** Summary: The function shall drag the mouse from some way into the text of one element to some way into another's. */
async function drag(page, from, to, { fromX = 8, toX = 30 } = {}) {
  const a = await from.boundingBox();
  const b = await to.boundingBox();
  await page.mouse.move(a.x + fromX, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2 + 10, (a.y + b.y) / 2 + 5, { steps: 4 });
  await page.mouse.move(b.x + toX, b.y + b.height / 2, { steps: 4 });
  await page.mouse.up();
}
const para = (page, text) => page.locator("#preview p", { hasText: text });

/** Summary: The function shall select from the start of the first block that holds fromText to the end of the one that holds toText, as the handles of a long press do. */
function selectText(page, fromText, toText) {
  return page.evaluate(
    ({ fromText, toText }) => {
      const blocks = [...document.querySelectorAll("#preview > .md-block")];
      const textNode = (block, last) => {
        const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.data.trim() ? 1 : 3) });
        let node = walker.nextNode();
        if (!last) return node;
        for (let next = node; next; next = walker.nextNode()) node = next;
        return node;
      };
      const start = textNode(blocks.find((b) => b.textContent.includes(fromText)), false);
      const end = textNode(blocks.find((b) => b.textContent.includes(toText)), true);
      const r = document.createRange();
      r.setStart(start, 0);
      r.setEnd(end, end.data.length);
      getSelection().removeAllRanges();
      getSelection().addRange(r);
    },
    { fromText, toText },
  );
}

/**
 * Summary: The function shall return a reader of how many times the bar's Copy button has shown its check so far.
 * Why: The check lasts CONFIG.ui.copyFeedbackDuration (250 ms), so the page records it as it happens; a slow test runner could miss it.
 */
async function watchChecks(page) {
  await page.evaluate(() => {
    window.__checks = 0;
    new MutationObserver((records) => {
      for (const r of records) if (r.target.classList?.contains("is-copied") && !(r.oldValue ?? "").includes("is-copied")) window.__checks++;
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["class"], attributeOldValue: true });
  });
  return () => page.evaluate(() => window.__checks);
}

/** Summary: The function shall return a reader of the text/plain that the copy events gave the clipboard, in order. */
async function watchCopies(page) {
  await page.evaluate(() => {
    window.__copied = [];
    window.addEventListener("copy", (e) => window.__copied.push(e.clipboardData.getData("text/plain")));
  });
  return () => page.evaluate(() => window.__copied);
}

test("INV-74 (1) (2) (3) should frame the two blocks that a mouse drag goes over and show the bar under the selection, delete them with [Delete], bring them back with one Undo, and delete them again with Redo (D1, D2, D5)", async ({ page }) => {
  await openEditMode(page);
  await drag(page, para(page, "First para"), para(page, "Second para"));
  await expect(framed(page)).toHaveCount(2);
  await expect(bar(page)).toBeVisible();
  // Why: The bar must stand under the last line of the selection, not over the text it selected.
  const barBox = await bar(page).boundingBox();
  const secondBox = await para(page, "Second para").boundingBox();
  expect(barBox.y).toBeGreaterThanOrEqual(secondBox.y + secondBox.height - 2);
  await expect(page.locator("#preview textarea.md-block-editor")).toHaveCount(0); // Why: The end of a drag must not open a block as a click does.
  await barButton(page, 0).click();
  await expectBody(page, DOC.replace("First para with **bold**.\n\nSecond para.\n\n", ""));
  await expect(bar(page)).toBeHidden();
  await expect(framed(page)).toHaveCount(0);
  await expect(page.locator("#toastContainer .toast")).toHaveCount(0);
  await page.keyboard.press(`${MOD}+z`);
  await expectBody(page, DOC);
  await page.keyboard.press(`${MOD}+Shift+z`);
  await expectBody(page, DOC.replace("First para with **bold**.\n\nSecond para.\n\n", ""));
});

test("INV-74 (1) (3) should delete the selected blocks with Delete and with Backspace, and take a selection inside one block for that block (D4, D8, D13)", async ({ page }) => {
  await openEditMode(page);
  await drag(page, para(page, "Second para"), para(page, "Second para"), { fromX: 2, toX: 40 });
  await expect(framed(page)).toHaveCount(1);
  await page.keyboard.press("Delete");
  await expectBody(page, DOC.replace("Second para.\n\n", ""));
  await drag(page, page.locator("#preview li", { hasText: "two" }), page.locator("#preview li", { hasText: "two" }), { fromX: 2, toX: 20 });
  await expect(framed(page)).toHaveCount(1); // Why: A selection inside one item stands for the whole list (D13).
  await page.keyboard.press("Backspace");
  await expectBody(page, DOC.replace("Second para.\n\n", "").replace("- one\n- two\n\n", ""));
});

test("INV-74 (4) should copy the blocks' source whole and change nothing at Ctrl+C, show a check on the Copy button, and cut at Ctrl+X (D3, D7, D11)", async ({ page, browserName, context }) => {
  await openEditMode(page);
  const copies = await watchCopies(page);
  const checks = await watchChecks(page);
  await drag(page, para(page, "First para"), para(page, "Second para"));
  await page.keyboard.press(`${MOD}+c`);
  await expect.poll(copies).toEqual(["First para with **bold**.\n\nSecond para."]);
  await expect.poll(checks).toBe(1);
  await expect(barButton(page, 2)).not.toHaveClass(/\bis-copied\b/); // Why: The check shows only for a moment.
  await expectBody(page, DOC);
  await expect(framed(page)).toHaveCount(2);
  if (browserName === "chromium") {
    // Why: Only the test reads the system clipboard here; the page never reads it.
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("First para with **bold**.\n\nSecond para.");
  }
  await page.keyboard.press(`${MOD}+x`);
  await expect.poll(copies).toEqual(["First para with **bold**.\n\nSecond para.", "First para with **bold**.\n\nSecond para."]);
  await expectBody(page, DOC.replace("First para with **bold**.\n\nSecond para.\n\n", ""));
  await page.keyboard.press(`${MOD}+z`);
  await expectBody(page, DOC);
});

test("INV-74 (2) (4) should write the source from the bar's Cut and Copy buttons too (the copy event, no read)", async ({ page }) => {
  await openEditMode(page);
  const copies = await watchCopies(page);
  const checks = await watchChecks(page);
  await drag(page, para(page, "Second para"), para(page, "Last para"));
  await barButton(page, 2).click();
  await expect.poll(checks).toBe(1);
  await barButton(page, 1).click();
  const source = DOC.slice(DOC.indexOf("Second para."), DOC.indexOf("Last para.") + "Last para.".length);
  await expect.poll(copies).toEqual([source, source]);
  await expectBody(page, "# Title\n\nFirst para with **bold**.\n\n");
});

test("INV-74 (1) (3), INV-48 should delete a table, code, a list and a diagram as blocks for a range over them, and bring all back with Undo", async ({ page }) => {
  await openEditMode(page);
  await selectText(page, "one", "Last para.");
  await expect(framed(page)).toHaveCount(5);
  await page.keyboard.press("Delete");
  await expectBody(page, "# Title\n\nFirst para with **bold**.\n\nSecond para.\n\n");
  await page.keyboard.press(`${MOD}+z`);
  await expectBody(page, DOC);
  await expect(page.locator("#preview .mermaid svg")).toBeVisible();
});

test("INV-74 (1) (3), INV-49 should empty the document and show the empty block at Ctrl+A and Delete, and bring it all back with one Undo (U4)", async ({ page }) => {
  await openEditMode(page);
  await page.locator("#preview h1").click(); // Why: The click opens the title, and Esc applies and closes it, so that no block is open at Ctrl+A.
  await page.keyboard.press("Escape");
  await page.keyboard.press(`${MOD}+a`);
  await expect(framed(page)).toHaveCount(await page.locator("#preview > .md-block[data-block-id]").count());
  await expect(bar(page)).toBeVisible();
  await expect(bar(page)).toBeInViewport();
  await page.keyboard.press("Delete");
  await expectBody(page, "");
  await expect(page.locator("#preview > .md-block-empty")).toBeVisible();
  await page.keyboard.press(`${MOD}+z`);
  await expectBody(page, DOC);
});

test("INV-74 (5) should take the range away first and keep edit mode at Esc, and hide the palette at the next Esc (D14)", async ({ page }) => {
  await openEditMode(page);
  await drag(page, para(page, "First para"), para(page, "Second para"));
  await expect(bar(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(bar(page)).toBeHidden();
  await expect(framed(page)).toHaveCount(0);
  await expect(page.locator("#paletteSave")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#paletteSave")).toBeHidden();
});

test("INV-74 (2), INV-73 should not show the gaps' + while blocks are selected, and show it again after Esc", async ({ page }) => {
  await openEditMode(page);
  await drag(page, para(page, "First para"), para(page, "Second para"));
  const gap = await page.evaluate(() => {
    const blocks = [...document.querySelectorAll("#preview > .md-block")];
    const i = blocks.findIndex((el) => el.textContent.includes("Second para."));
    const a = blocks[i].getBoundingClientRect();
    const b = blocks[i + 1].getBoundingClientRect();
    return { x: document.querySelector("#preview").getBoundingClientRect().left + 60, y: (a.bottom + b.top) / 2 };
  });
  await page.mouse.move(gap.x, gap.y - 1);
  await page.mouse.move(gap.x, gap.y);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await expect(page.locator(".grsmd-gap-insert")).toBeHidden();
  await page.keyboard.press("Escape");
  await page.mouse.move(gap.x, gap.y - 1);
  await page.mouse.move(gap.x, gap.y);
  await expect(page.locator(".grsmd-gap-insert")).toBeVisible();
});

test("INV-74 (2) should stop the release's default (no Edge mini menu) and let the click come after a drag that selected in the preview, also from an open block, and leave a plain click, a link, the gap's + and a diagram's pan as before (owner ruling S1)", async ({ page }) => {
  // Why: Playwright shows no Edge mini menu, so the test checks that the release's default is stopped, and only when text was selected.
  const doc = "# Title\n\nFirst para with [a link](#title).\n\nSecond para.\n\n```mermaid\nflowchart TD\n  A --> B\n```\n\nLast para.\n";
  await openEditMode(page, doc);
  await page.evaluate(() => {
    window.__ups = [];
    window.__clicks = [];
    window.addEventListener("mouseup", (e) => window.__ups.push(e.defaultPrevented));
    window.addEventListener("click", (e) => {
      window.__clicks.push(e.target.tagName);
      if (e.target.closest("a")) e.preventDefault(); // Why: The link must not take the page away from the test.
    });
  });
  // Why: WebKit sends no release when the pressed element leaves the DOM, as at a click that opens a block, so the list can be empty.
  const takeUps = () => page.evaluate(() => window.__ups.splice(0));
  const clicks = () => page.evaluate(() => window.__clicks.length);
  const editor = page.locator("#preview textarea.md-block-editor");

  let before = await clicks();
  await drag(page, para(page, "First para"), para(page, "Second para"));
  // Why: takeUps empties the list, and a click that comes twice shows only in the count of this moment.
  expect(await takeUps()).toEqual([true]);
  expect(await clicks()).toBe(before + 1);
  await expect(bar(page)).toBeVisible();
  await expect(editor).toHaveCount(0);
  await page.keyboard.press("Delete");
  await expectBody(page, doc.replace("First para with [a link](#title).\n\nSecond para.\n\n", ""));
  await page.keyboard.press(`${MOD}+z`);
  await expectBody(page, doc);
  await takeUps();

  // Spec: SC-22.
  await para(page, "Last para").click();
  // Why: takeUps empties the list, so only one read holds the releases.
  expect(await takeUps()).not.toContain(true);
  await expect(editor).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);

  before = await clicks();
  await page.locator("#preview a", { hasText: "a link" }).click();
  // Why: takeUps empties the list, and a click that comes twice shows only in the count of this moment.
  expect(await takeUps()).not.toContain(true);
  expect(await page.evaluate(() => window.__clicks.at(-1))).toBe("A");
  expect(await clicks()).toBe(before + 1);
  await expect(editor).toHaveCount(0);

  const gap = await page.evaluate(() => {
    const blocks = [...document.querySelectorAll("#preview > .md-block")];
    const i = blocks.findIndex((el) => el.textContent.includes("Second para."));
    const a = blocks[i].getBoundingClientRect();
    const b = blocks[i + 1].getBoundingClientRect();
    return { x: document.querySelector("#preview").getBoundingClientRect().left + 60, y: (a.bottom + b.top) / 2 };
  });
  await page.mouse.move(gap.x, gap.y - 1);
  await page.mouse.move(gap.x, gap.y);
  await expect(page.locator(".grsmd-gap-insert")).toBeVisible();
  await page.locator(".grsmd-gap-insert").click();
  // Why: takeUps empties the list, so only one read holds the releases.
  expect(await takeUps()).not.toContain(true);
  await expect(editor).toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
  await expectBody(page, doc);

  const svg = await page.locator("#preview .md-block svg").first().boundingBox();
  await page.mouse.move(svg.x + svg.width / 2, svg.y + svg.height / 2);
  await page.mouse.down();
  await page.mouse.move(svg.x + svg.width / 2 + 40, svg.y + svg.height / 2 + 10, { steps: 4 });
  // Why: This diagram has no room to move, so only the hand of the pan shows that the drag pans.
  await expect(page.locator("#preview .mermaid").first()).toHaveCSS("cursor", "grabbing");
  await page.mouse.up();
  // Why: takeUps empties the list, and a selection that goes away later would hide that the pan made one.
  expect(await takeUps()).not.toContain(true);
  expect(await page.evaluate(() => getSelection().isCollapsed)).toBe(true);
  await expect(bar(page)).toBeHidden();
  await expectBody(page, doc);

  // Spec: INV-30.
  // Why: The press applies and closes the open block, and the drag that it starts must be stopped too (review H2).
  await para(page, "Last para").click();
  await expect(editor).toHaveCount(1);
  await takeUps();
  await drag(page, para(page, "First para"), para(page, "Second para"));
  // Why: takeUps empties the list, so only one read holds the releases.
  expect(await takeUps()).toEqual([true]);
  await expect(editor).toHaveCount(0);
  await expect(framed(page)).toHaveCount(2);
  await expect(bar(page)).toBeVisible();
});

test("INV-74 (2) should keep the release's default at a click on the selected text, so that the browser clears the selection and the frame and the bar go (review H1)", async ({ page }) => {
  await openEditMode(page);
  await page.evaluate(() => {
    window.__ups = [];
    window.addEventListener("mouseup", (e) => window.__ups.push(e.defaultPrevented));
  });
  await drag(page, para(page, "First para"), para(page, "Second para"));
  await expect(framed(page)).toHaveCount(2);
  await expect(bar(page)).toBeVisible();
  const first = await para(page, "First para").boundingBox();
  await page.mouse.click(first.x + 40, first.y + first.height / 2);
  await expect.poll(() => page.evaluate(() => window.__ups)).toEqual([true, false]);
  await expect.poll(() => page.evaluate(() => getSelection().isCollapsed)).toBe(true);
  await expect(framed(page)).toHaveCount(0);
  await expect(bar(page)).toBeHidden();
  await expectBody(page, DOC);
});

test("INV-74 (6) should leave a selection outside edit mode to the browser: no frame, no bar, and no change at Delete and Ctrl+C (D9)", async ({ page }) => {
  await page.goto("/");
  await renderMarkdown(page, DOC);
  await settled(page);
  const copies = await watchCopies(page);
  await drag(page, para(page, "First para"), para(page, "Second para"));
  await expect(framed(page)).toHaveCount(0);
  await expect(bar(page)).toHaveCount(0);
  await page.keyboard.press("Delete");
  await page.keyboard.press(`${MOD}+c`);
  await expectBody(page, DOC);
  // Why: The browser copies the visible text by itself here, and a check of the text says nothing before the copy has happened.
  await expect.poll(async () => (await copies()).length).toBeGreaterThan(0);
  for (const text of await copies()) expect(text).not.toContain("**");
});

test("INV-74 (6), INV-45 should render the top box first and delete nothing at Delete with an unrendered change in the top box", async ({ page }) => {
  await openEditMode(page);
  const changed = `${DOC}\nAdded in the top box.\n`;
  await page.locator("#editor").evaluate((editor, text) => {
    editor.focus();
    editor.value = text;
    editor.dispatchEvent(new Event("input", { bubbles: true }));
  }, changed);
  await drag(page, para(page, "First para"), para(page, "Second para"));
  await page.keyboard.press("Delete");
  await expect(page.locator("#toastContainer")).toContainText("Updated from the top box");
  await expect(para(page, "Added in the top box.")).toBeVisible();
  await expectBody(page, changed);
});

test("INV-74 (2) should put the bar above the selection when there is no room under it, and keep it in the viewport (D10, U4)", async ({ page }) => {
  const paras = Array.from({ length: 80 }, (_, i) => `Paragraph ${i} of a long page.`).join("\n\n");
  await openEditMode(page, `# Long\n\n${paras}\n`);
  // Why: The paragraph ends 30 px above the bottom of the viewport, which leaves no room for the bar under it (gap 6, bar 38, margin 8).
  // Why: A drag held within 20 px of a scroller's edge makes Chromium scroll it and grow the selection; at 10 px the mouse was 19 px from the edge, and on a loaded machine the drag selected the next paragraphs too.
  const above = 30;
  const target = "Paragraph 40 of a long page.";
  await page.evaluate(({ text, above }) => {
    const p = [...document.querySelectorAll("#preview p")].find((el) => el.textContent === text);
    const scroller = document.querySelector("#preview").scrollHeight > document.querySelector("#preview").clientHeight ? document.querySelector("#preview") : document.scrollingElement;
    scroller.scrollTop += p.getBoundingClientRect().bottom - (window.innerHeight - above);
  }, { text: target, above });
  await settled(page);
  const viewport = page.viewportSize();
  const before = await para(page, target).boundingBox();
  expect(Math.abs(before.y + before.height - (viewport.height - above))).toBeLessThan(2);
  await drag(page, para(page, target), para(page, target), { fromX: 2, toX: 40 });
  await expect(bar(page)).toBeVisible();
  // Why: The drag stayed inside the one paragraph and scrolled nothing, so its line still has no room under it.
  await expect(framed(page)).toHaveCount(1);
  expect((await para(page, target).boundingBox()).y).toBeCloseTo(before.y, 0);
  // Why: The bar is placed once a frame, so its place settles above the line a little later.
  const place = async () => {
    const barBox = await bar(page).boundingBox();
    const pBox = await para(page, target).boundingBox();
    return { barBottom: barBox.y + barBox.height, lineTop: pBox.y };
  };
  await expect.poll(async () => {
    const { barBottom, lineTop } = await place();
    return barBottom <= lineTop + 1;
  }).toBe(true);
  const { barBottom, lineTop } = await place();
  expect(barBottom).toBeLessThanOrEqual(viewport.height);
  expect(barBottom).toBeLessThanOrEqual(lineTop + 1);
});

test("INV-74 (4) should write the blocks' source for a copy that the browser starts (menu, callout) while blocks are selected (owner ruling 2026-10-25)", async ({ page }) => {
  await openEditMode(page);
  await drag(page, para(page, "First para"), para(page, "Second para"));
  await expect(bar(page)).toBeVisible();
  const checks = await watchChecks(page);
  // Why: A test cannot click the browser's context menu, so it fires the copy event of that menu's Copy.
  const menuCopy = () => fireClipboardEvent(page.locator("#preview p").first(), "copy");
  await expect.poll(menuCopy).toEqual({ prevented: true, text: "First para with **bold**.\n\nSecond para." });
  await expect.poll(checks).toBe(1);
  await expectBody(page, DOC);
  // Why: Without a range the browser copies by itself.
  await page.keyboard.press("Escape");
  await expect(bar(page)).toBeHidden();
  await expect.poll(async () => (await menuCopy()).prevented).toBe(false);
});

test("INV-74 (3) should delete the selected blocks with Shift+Delete as with Delete (owner ruling 2026-10-25)", async ({ page }) => {
  await openEditMode(page);
  await drag(page, para(page, "First para"), para(page, "Second para"));
  await expect(framed(page)).toHaveCount(2);
  await page.keyboard.press("Shift+Delete");
  await expectBody(page, DOC.replace("First para with **bold**.\n\nSecond para.\n\n", ""));
  await page.keyboard.press(`${MOD}+z`);
  await expectBody(page, DOC);
});

test("AT-RNG-53 (INV-74 (2)) should scroll the preview with the mouse wheel over the bar, with the frame and the bar following the scroll (as AQ8)", async ({ page }) => {
  const paras = Array.from({ length: 80 }, (_, i) => `Paragraph ${i} of a long page.`).join("\n\n");
  await openEditMode(page, `# Long\n\n${paras}\n`);
  await drag(page, para(page, "Paragraph 2 of"), para(page, "Paragraph 3 of"));
  await expect(framed(page)).toHaveCount(2);
  await expect(bar(page)).toBeVisible();
  const top = () => page.locator("#preview").evaluate((el) => el.scrollTop);
  await expect.poll(top).toBe(0);
  const barBefore = await bar(page).boundingBox();
  const frameBefore = await framed(page).last().boundingBox();
  await page.mouse.move(barBefore.x + barBefore.width / 2, barBefore.y + barBefore.height / 2);
  await page.mouse.wheel(0, 300);
  await expect.poll(top).toBeGreaterThan(100);
  // Why: The bar is placed again once a frame, after the frame has moved with the text.
  await expect.poll(async () => (await framed(page).last().boundingBox()).y).toBeLessThan(frameBefore.y - 100);
  await expect.poll(async () => (await bar(page).boundingBox()).y).toBeLessThan(barBefore.y - 50);
  await expect(framed(page)).toHaveCount(2);
  await expect(bar(page)).toBeVisible();
});

test.describe("touch", () => {
  test.use({ hasTouch: true });

  test("INV-74 (2) (3) should delete the blocks and open nothing at a tap on the bar's Delete (a selection made by a long press)", async ({ page }) => {
    await openEditMode(page);
    await selectText(page, "First para", "Second para");
    await expect(bar(page)).toBeVisible();
    const box = await barButton(page, 0).boundingBox();
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await expectBody(page, DOC.replace("First para with **bold**.\n\nSecond para.\n\n", ""));
    await expect(page.locator("#preview textarea.md-block-editor")).toHaveCount(0);
  });
});

// Spec: INV-74, INV-51.
// Why: Timing depends on the machine, so the timing checks run only with GRSMD_PERF=1.
// Why: The 50 ms (a browser's long task) hold for the script of the frame that shows the frame and the bar, with the style and layout it leaves; the 300 ms of Delete run from the key to the DOM swap (the commit measure).
const SELECT_ALL_FRAME_BUDGET_MS = 50;
test("INV-74 (performance), INV-51 should keep the frame after Ctrl+A within 50 ms, and then Delete within 300 ms, for 1 MB in Chromium", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "INV-51 is measured in Chrome");
  test.skip(process.env.GRSMD_PERF !== "1", "timing: GRSMD_PERF=1 only");
  test.setTimeout(180000);
  let doc = "";
  for (let i = 0; doc.length < 1024 * 1024; i++) doc += `\n## Section ${i}\n\nParagraph ${i} with some words to make it longer, and **bold** text.\n`;
  await openEditMode(page, doc);
  const measure = (key) =>
    page.evaluate(async (key) => {
      performance.clearMeasures("grsmd-commit");
      const t0 = performance.now();
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...(key === "z" ? { ctrlKey: true, code: "KeyZ" } : {}) }));
      const inHandler = performance.now() - t0;
      await new Promise((resolve) => {
        const check = () => (performance.getEntriesByName("grsmd-commit", "measure").length ? resolve() : setTimeout(check, 5));
        check();
      });
      const swap = performance.getEntriesByName("grsmd-commit", "measure")[0];
      return { inHandler, toSwap: swap.startTime + swap.duration - t0 };
    }, key);
  // Why: Reading a box at once makes each frame callback pay for the style and layout it leaves.
  await page.evaluate(() => {
    const raf = window.requestAnimationFrame.bind(window);
    window.__frameTimes = [];
    window.requestAnimationFrame = (cb) =>
      raf((t) => {
        const t0 = performance.now();
        cb(t);
        document.querySelector("#preview").getBoundingClientRect();
        window.__frameTimes.push(performance.now() - t0);
      });
  });
  await page.keyboard.press(`${MOD}+a`);
  await expect(bar(page)).toBeVisible();
  const selectFrame = await page.evaluate(() => Math.max(0, ...window.__frameTimes));
  const del = await measure("Delete");
  await expectBody(page, "\n"); // Why: The document starts with a blank line, which stays.
  await settled(page);
  console.log(`INV-74 1 MB: the frame after Ctrl+A ${selectFrame.toFixed(1)} ms; Delete: handler ${del.inHandler.toFixed(1)} ms, to the DOM swap ${del.toSwap.toFixed(1)} ms`);
  expect(selectFrame).toBeLessThanOrEqual(SELECT_ALL_FRAME_BUDGET_MS);
  expect(del.toSwap).toBeLessThanOrEqual(300);
});

// Spec: INV-74, INV-73.
// Why: The limit holds for each frame in which the drag grows the selection: its script, and the style and layout it leaves.
const GROW_FRAME_BUDGET_MS = 4;
test("INV-74 (performance) (a), INV-73 should keep each frame within 4 ms while a mouse drag grows the selection over 1 MB in Chromium", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "INV-51 is measured in Chrome");
  test.skip(process.env.GRSMD_PERF !== "1", "timing: GRSMD_PERF=1 only");
  test.setTimeout(180000);
  let doc = "";
  for (let i = 0; doc.length < 1024 * 1024; i++) doc += `\n## Section ${i}\n\nParagraph ${i} with some words to make it longer, and **bold** text.\n`;
  await openEditMode(page, doc);
  // Why: Reading a box at once makes each frame callback pay for the style and layout it leaves.
  await page.evaluate(() => {
    const raf = window.requestAnimationFrame.bind(window);
    window.__frameTimes = [];
    window.__recording = false;
    window.requestAnimationFrame = (cb) =>
      raf((t) => {
        const t0 = performance.now();
        cb(t);
        document.querySelector("#preview").getBoundingClientRect();
        if (window.__recording) window.__frameTimes.push(performance.now() - t0);
      });
  });
  const from = await para(page, "Paragraph 0 ").first().boundingBox();
  const to = await para(page, "Paragraph 4 ").first().boundingBox();
  await page.mouse.move(from.x + 8, from.y + from.height / 2);
  await page.mouse.down();
  await page.evaluate(() => (window.__recording = true));
  await page.mouse.move(to.x + 30, to.y + to.height / 2, { steps: 60 });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await page.evaluate(() => (window.__recording = false));
  const framedWhileHeld = await framed(page).count();
  await page.mouse.up();
  await expect(bar(page)).toBeVisible();
  const times = await page.evaluate(() => window.__frameTimes);
  const sorted = [...times].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const max = sorted.at(-1);
  console.log(`INV-74 1 MB drag: ${times.length} frames, median ${median.toFixed(2)} ms, max ${max.toFixed(2)} ms`);
  // Why: The frame has to grow over the blocks while the button is held: Paragraph 0 to 4 and the four headings between them.
  expect(framedWhileHeld).toBe(9);
  expect(times.length).toBeGreaterThanOrEqual(10);
  expect(max).toBeLessThanOrEqual(GROW_FRAME_BUDGET_MS);
});
