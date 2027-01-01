import { test, expect, dropFile, renderMarkdown, settled, tapOn } from "./fixtures.js";

// Spec: INV-36, INV-37, INV-53, INV-68, INV-116, INV-145, INV-146.
// Summary: The tests shall exercise the edit sub-palettes and Delete block in a browser.

test("INV-50, INV-68, INV-145 should keep the palette as wide as its buttons and truncate a long name in both editors", async ({ page }) => {
  for (const extension of [".md", ".json"]) {
    const name = "a".repeat(80 - extension.length) + extension;
    await page.goto("/");
    await dropFile(page, { name, text: extension === ".md" ? "# Document" : "{}" });
    await expect(page.locator("body")).toHaveClass(
      extension === ".md" ? /\bview-markdown\b/ : /\bview-code\b/,
    );
    await page.locator("#editBtn").click();
    const panel = page.locator("#editPalette");
    const status = page.locator("#paletteStatus");
    await expect(panel).toBeVisible();
    await expect(status).toContainText(name);

    const layout = () => panel.evaluate((element) => {
      const style = getComputedStyle(element);
      const row = element.querySelector(".edit-palette-row");
      const items = [...row.children].filter((item) => item.getClientRects().length > 0);
      const status = element.querySelector(".edit-palette-status");
      return {
        contentWidth: element.getBoundingClientRect().width
          - parseFloat(style.borderLeftWidth) - parseFloat(style.borderRightWidth)
          - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
        itemsWidth: items.at(-1).getBoundingClientRect().right - items[0].getBoundingClientRect().left,
        statusWidth: status.getBoundingClientRect().width,
        hasOverflow: status.scrollWidth > status.clientWidth,
        textOverflow: getComputedStyle(status).textOverflow,
      };
    });

    async function expectStatusToFit() {
      await expect(async () => {
        const { contentWidth, itemsWidth, statusWidth, hasOverflow, textOverflow } = await layout();
        expect(Math.abs(contentWidth - itemsWidth), "palette content width versus grid items").toBeLessThan(EDGE_TOLERANCE);
        expect(Math.abs(statusWidth - itemsWidth), "status width versus grid items").toBeLessThan(EDGE_TOLERANCE);
        expect(hasOverflow).toBe(true);
        expect(textOverflow).toBe("ellipsis");
      }).toPass({ timeout: 5_000 });
    }

    await expectStatusToFit();
    await page.locator("#paletteGrip").dblclick();
    await expect(panel).toHaveClass(/edit-palette-minimized/);
    await expect(status).toBeHidden();
    await page.locator("#paletteGrip").dblclick();
    await expect(panel).not.toHaveClass(/edit-palette-minimized/);
    await expectStatusToFit();

    await status.evaluate((element) => { element.textContent = "Status ".repeat(40); });
    await expectStatusToFit();
  }
});

const TABLE = "| A | B |\n| --- | --- |\n| x | y |";
const SOURCE = `Keep **this**.\n\nRemove *this*.\n\n${TABLE}\n\nEnd.\n`;
const MAIN_ROWS = [
  ["paletteGrip", "paletteBold", "paletteItalic", "paletteFormat", "paletteMermaid"],
  ["paletteTable", "paletteDeleteBlock", "paletteUndo", "paletteSave", "paletteSaveAs"],
];
const TABLE_ITEMS = [
  "Insert table", "Insert row", "Delete row", "Insert column", "Delete column",
  "Align left", "Align center", "Align right", "Remove alignment",
];
const PANELS = [
  ["paletteTable", "paletteTableMenu"],
  ["paletteFormat", "paletteFormatMenu"],
  ["paletteMermaid", "paletteMermaidMenu"],
];
const EDGE_TOLERANCE = 1;
const palette = (page) => page.locator("#editPalette");
const tablePalette = (page) => page.locator("#paletteTableMenu");
const source = (page) => page.locator("#editor");
const blockEditor = (page) => page.locator("#preview textarea.md-block-editor");
const cellEditor = (page) => page.locator("#preview .grsmd-cell-editing");
const deleteButton = (page) => page.locator("#paletteDeleteBlock");

/** Summary: The function shall show a Markdown document with the edit palette open. */
async function openPalette(page, markdown = SOURCE) {
  await page.goto("/");
  await renderMarkdown(page, markdown);
  await page.locator("#editBtn").click();
  await expect(palette(page)).toBeVisible();
  await settled(page);
}

/** Summary: The function shall return both panel rectangles in visible viewport coordinates. */
function paletteBounds(page) {
  return page.evaluate(() => {
    const viewport = window.visualViewport;
    const x = viewport?.offsetLeft ?? 0;
    const y = viewport?.offsetTop ?? 0;
    const bounds = (id) => {
      const { left, right, top, bottom, width, height } = document.getElementById(id).getBoundingClientRect();
      return { left: left - x, right: right - x, top: top - y, bottom: bottom - y, width, height };
    };
    return {
      main: bounds("editPalette"),
      table: bounds("paletteTableMenu"),
      width: viewport?.width ?? innerWidth,
      height: viewport?.height ?? innerHeight,
    };
  });
}

/** Summary: The function shall drag the palette so that its top left is at the specified point. */
async function dragPalette(page, x, y) {
  // Why: The palette moves into a smaller viewport one frame after the resize, so a box read before that lies outside.
  await expect(page.locator("#paletteGrip")).toBeInViewport({ ratio: 0.9 });
  const main = await palette(page).boundingBox();
  const grip = await page.locator("#paletteGrip").boundingBox();
  const gripX = grip.x + grip.width / 2;
  const gripY = grip.y + grip.height / 2;
  await page.mouse.move(gripX, gripY);
  await page.mouse.down();
  await page.mouse.move(gripX + x - main.x, gripY + y - main.y, { steps: 4 });
  await page.mouse.up();
}

/** Summary: The function shall check that both palettes fit in the visible viewport. */
function expectInView({ main, table, width, height }) {
  for (const box of [main, table]) {
    expect(box.left).toBeGreaterThanOrEqual(-EDGE_TOLERANCE);
    expect(box.top).toBeGreaterThanOrEqual(-EDGE_TOLERANCE);
    expect(box.right).toBeLessThanOrEqual(width + EDGE_TOLERANCE);
    expect(box.bottom).toBeLessThanOrEqual(height + EDGE_TOLERANCE);
  }
}

/** Summary: The function shall wait for Table to attach to the expected side without leaving the viewport. */
async function expectSide(page, side) {
  await expect(async () => {
    const result = await paletteBounds(page);
    const { main, table } = result;
    expectInView(result);
    const gap = {
      below: table.top - main.bottom,
      above: main.top - table.bottom,
      right: table.left - main.right,
      left: main.left - table.right,
    }[side];
    expect(gap, `gap on the ${side} side`).toBeGreaterThanOrEqual(-EDGE_TOLERANCE);
    expect(gap, `attachment on the ${side} side`).toBeLessThan(table.height);
  }).toPass();
}

test("INV-145 should show the palette rows and toggle each sub-palette with its opener", async ({ page }) => {
  await openPalette(page);
  const rows = await palette(page).locator(":scope > .edit-palette-row").evaluateAll(
    (elements) => elements.map((row) => [...row.children].filter((el) => !el.hidden).map((el) => el.id)),
  );
  expect(rows).toEqual(MAIN_ROWS);

  const table = page.locator("#paletteTable");
  await expect(table).toBeEnabled();
  await table.click();
  const items = tablePalette(page).getByRole("button");
  await expect(items).toHaveCount(TABLE_ITEMS.length);
  await expect.poll(() => items.evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label")))).toEqual(TABLE_ITEMS);
  expect(new Set(await items.evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().top))).size).toBe(1);
  await expect(items.first()).toBeEnabled();
  await expect(items.nth(1)).toBeDisabled();
  await table.click();

  await page.locator("#preview p").first().click();
  for (const [id, panelId] of PANELS) {
    const opener = page.locator(`#${id}`);
    const panel = page.locator(`#${panelId}`);
    await opener.click();
    await expect(opener).toHaveAttribute("aria-expanded", "true");
    await expect(panel).toBeVisible();
    await opener.click();
    await expect(opener).toHaveAttribute("aria-expanded", "false");
    await expect(panel).toBeHidden();
  }
});

test("INV-145 should keep Table open through repeated items, document presses, cell changes and Esc", async ({ page }) => {
  await openPalette(page);
  await page.locator("#paletteTable").click();
  await page.locator("#preview td").first().click();
  await expect(cellEditor(page)).toHaveCount(1);
  for (const [id, alignment] of [["paletteAlignCenter", "center"], ["paletteAlignRight", "right"]]) {
    const button = page.locator(`#${id}`);
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await expect(tablePalette(page)).toBeVisible();
    // Why: The align attribute of a cell gives the prefixed value in some browsers, and it looks the same.
    await expect(cellEditor(page)).toHaveCSS("text-align", new RegExp(`^(-webkit-|-moz-)?${alignment}$`));
  }
  await page.keyboard.press("Tab");
  await expect(cellEditor(page)).toHaveText("y");
  await expect(tablePalette(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(cellEditor(page)).toHaveCount(0);
  await expect(tablePalette(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(palette(page)).toBeVisible();
  await expect(tablePalette(page)).toBeVisible();
  await page.locator("#preview p").first().click();
  await expect(blockEditor(page)).toBeVisible();
  await expect(tablePalette(page)).toBeVisible();
});

test("INV-145 should switch sub-palettes, remember one through minimize and close it for Bold, Undo and Save", async ({ page }) => {
  await page.addInitScript(() => {
    window.showSaveFilePicker = async () => { throw new DOMException("Cancelled", "AbortError"); };
  });
  await openPalette(page);
  await page.locator("#preview p").first().click();
  await blockEditor(page).evaluate((editor) => editor.setSelectionRange(0, 4));
  await page.locator("#paletteTable").click();
  await page.locator("#paletteFormat").click();
  const format = page.locator("#paletteFormatMenu");
  await expect(tablePalette(page)).toBeHidden();
  await expect(format).toBeVisible();
  const grip = page.locator("#paletteGrip");
  await grip.dblclick();
  await expect(format).toBeHidden();
  await expect(page.locator("#paletteSave")).toBeHidden();
  await grip.dblclick();
  await expect(format).toBeVisible();
  await expect(blockEditor(page)).toBeFocused();
  await expect(page.locator("#paletteBold")).toBeEnabled();
  await page.locator("#paletteBold").click();
  await expect(format).toBeHidden();
  await page.keyboard.press("Escape");

  await page.locator("#paletteTable").click();
  await page.locator("#paletteUndo").click();
  await expect(tablePalette(page)).toBeHidden();
  await expect(source(page)).toHaveValue(SOURCE);

  await page.locator("#paletteMermaid").click();
  const mermaid = page.locator("#paletteMermaidMenu");
  await expect(mermaid).toBeVisible();
  await page.locator("#paletteSave").click();
  await expect(mermaid).toBeHidden();
});

test("INV-145, INV-116 should close a sub-palette for Save as and open the print window for the selected paper", async ({ page }) => {
  await page.addInitScript(() => {
    window.__subPalettePrints = 0;
    window.print = () => { window.__subPalettePrints++; };
  });
  await openPalette(page);
  await page.locator("#paletteTable").click();
  const saveAs = page.locator("#paletteSaveAs");
  const formats = page.locator("#paletteSaveAsMenu");
  const papers = page.locator("#palettePaperMenu");
  await saveAs.click();
  await expect(tablePalette(page)).toBeHidden();
  await expect(formats.getByRole("button", { name: ".md", exact: true })).toBeVisible();
  await formats.getByRole("button", { name: ".pdf", exact: true }).click();
  await expect(formats).toBeHidden();
  await expect(saveAs).toHaveAttribute("aria-expanded", "true");
  await expect(papers.getByRole("button")).toHaveText(["A4 portrait", "A4 landscape", "A3 portrait", "A3 landscape"]);
  await page.keyboard.press("Escape");
  await expect(papers).toBeHidden();
  await expect(palette(page)).toBeVisible();
  await saveAs.click();
  await formats.getByRole("button", { name: ".pdf", exact: true }).click();
  await papers.getByRole("button", { name: "A4 landscape", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__subPalettePrints)).toBe(1);
});

test("INV-145 should place Table below, above, right, then left as space permits and follow scroll and resize", async ({ page }) => {
  const width = 900;
  await page.setViewportSize({ width, height: 640 });
  const longSource = SOURCE + Array.from({ length: 45 }, (_, index) => `\nParagraph ${index}.\n`).join("");
  await openPalette(page, longSource);
  await dragPalette(page, 200, 70);
  await page.locator("#paletteTable").click();
  await expect(tablePalette(page)).toBeVisible();
  await expectSide(page, "below");

  const preview = page.locator("#preview");
  await preview.evaluate((element) => { element.scrollTop = 200; });
  await expect.poll(() => preview.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  await expectSide(page, "below");

  const { main, table } = await paletteBounds(page);
  await dragPalette(page, 200, 640 - main.height - 4);
  await expectSide(page, "above");

  const height = Math.ceil(main.height + table.height);
  await page.setViewportSize({ width, height });
  const middle = (height - main.height) / 2;
  await dragPalette(page, 20, middle);
  await expectSide(page, "right");
  await dragPalette(page, width - main.width - 20, middle);
  await expectSide(page, "left");
});

test("INV-145 should fall back toward the side with the most space when no side fits", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 640 });
  await openPalette(page);
  await page.locator("#paletteTable").click();
  await expect(tablePalette(page)).toBeVisible();
  const { main, table } = await paletteBounds(page);
  const width = Math.ceil(Math.max(table.width + 25, main.width + table.width / 2));
  const height = Math.ceil(main.height + table.height);
  await page.setViewportSize({ width, height });
  const middle = (height - main.height) / 2;
  await dragPalette(page, 12, middle);
  await expect(async () => {
    const result = await paletteBounds(page);
    expectInView(result);
    const available = {
      right: result.width - result.main.right,
      left: result.main.left,
      above: result.main.top,
      below: result.height - result.main.bottom,
    };
    expect(available.right).toBeLessThan(table.width);
    expect(available.right).toBeGreaterThan(Math.max(available.left, available.above, available.below));
    expect(Math.max(available.above, available.below)).toBeLessThan(table.height);
    expect(Math.abs(result.width - result.table.right)).toBeLessThanOrEqual(EDGE_TOLERANCE);
    expect(result.table.left).toBeGreaterThanOrEqual(result.main.right - EDGE_TOLERANCE);
    expect(result.table.width).toBeLessThan(table.width);
  }).toPass();
});

test.describe("touch", () => {
  test.use({ hasTouch: true, viewport: { width: 650, height: 720 } });

  test("INV-36, INV-145 should keep the selection and focus on a sub-palette tap", async ({ page, browserName }) => {
    await openPalette(page);
    await tapOn(page, browserName, page.locator("#preview p").first());
    const editor = blockEditor(page);
    await expect(editor).toBeFocused();
    await editor.evaluate((element) => element.setSelectionRange(0, 4));
    await tapOn(page, browserName, page.locator("#paletteFormat"));
    await expect(editor).toHaveJSProperty("selectionEnd", 4);
    await tapOn(page, browserName, page.locator("#paletteColorRed"));
    await expect(editor).toHaveValue(/<span style="color: #[0-9A-Fa-f]+">Keep<\/span>/);
    await expect(editor).toBeFocused();
    await expect.poll(() => editor.evaluate((element) => element.value.slice(element.selectionStart, element.selectionEnd))).toBe("Keep");
    await expect(page.locator("#paletteFormatMenu")).toBeVisible();
  });

  test("INV-145 should wrap the Table buttons in a narrow touch viewport and refit after rotation", async ({ page, browserName }) => {
    await openPalette(page);
    await tapOn(page, browserName, page.locator("#paletteTable"));
    const items = tablePalette(page).getByRole("button");
    await expect(items).toHaveCount(9);
    const rowCount = () => items.evaluateAll(
      (buttons) => new Set(buttons.map((button) => button.getBoundingClientRect().top)).size,
    );
    await page.setViewportSize({ width: 246, height: 650 });
    await expect.poll(rowCount).toBeGreaterThan(1);
    expectInView(await paletteBounds(page));
    await page.setViewportSize({ width: 650, height: 246 });
    await expect.poll(rowCount).toBe(1);
    expectInView(await paletteBounds(page));
    await tapOn(page, browserName, page.locator("#paletteTable"));
    await expect(tablePalette(page)).toBeHidden();
  });
});

/** Summary: The function shall return the shortcut and tooltip modifier used by the browser's platform. */
function deleteKey(page) {
  return page.evaluate(() => {
    const apple = navigator.userAgentData?.platform === "macOS" ||
      (!navigator.userAgentData?.platform && /Mac|iPhone|iPad/.test(navigator.platform));
    return apple ? { key: "Meta+d", label: "Cmd" } : { key: "Control+d", label: "Ctrl" };
  });
}

for (const action of ["button", "shortcut"]) {
  test(`INV-146 should delete a paragraph by ${action} and restore its exact source in one Undo`, async ({ page }) => {
    await openPalette(page);
    const key = await deleteKey(page);
    const button = deleteButton(page);
    await expect(button).toBeDisabled();
    await expect(button).toHaveAttribute("title", `Delete block (${key.label}+D)`);
    await page.locator("#preview p", { hasText: "Remove" }).click();
    await expect(button).toBeEnabled();
    const dialogs = [];
    page.on("dialog", async (dialog) => {
      dialogs.push(dialog.message());
      await dialog.dismiss();
    });
    if (action === "button") await button.click();
    else await page.keyboard.press(key.key);
    await expect(blockEditor(page)).toHaveCount(0);
    await expect(source(page)).toHaveValue(SOURCE.replace("Remove *this*.\n\n", ""));
    await expect(page.locator("#preview p", { hasText: "Remove" })).toHaveCount(0);
    expect(dialogs).toEqual([]);
    await page.locator("#paletteUndo").click();
    await expect(source(page)).toHaveValue(SOURCE);
    await expect(page.locator("#preview p", { hasText: "Remove" }).locator("em")).toHaveText("this");
  });
}

test("INV-146 should delete the entire table from an open cell", async ({ page }) => {
  await openPalette(page);
  await page.locator("#preview td").first().click();
  await expect(cellEditor(page)).toBeFocused();
  await deleteButton(page).click();
  await expect(page.locator("#preview table")).toHaveCount(0);
  await expect(source(page)).toHaveValue(SOURCE.replace(`${TABLE}\n\n`, ""));
  await page.locator("#paletteUndo").click();
  await expect(source(page)).toHaveValue(SOURCE);
  await expect(page.locator("#preview table")).toBeVisible();
});

test("INV-146 should bring a deleted paragraph back with its typed text at the first Undo and as it was at the second", async ({ page }) => {
  await openPalette(page);
  const { key } = await deleteKey(page);
  await page.locator("#preview p", { hasText: "Remove" }).click();
  await blockEditor(page).fill("Typed text.");
  await page.keyboard.press(key);
  await expect(blockEditor(page)).toHaveCount(0);
  await expect(source(page)).toHaveValue(SOURCE.replace("Remove *this*.\n\n", ""));
  await expect(page.locator("#preview p", { hasText: /Remove|Typed/ })).toHaveCount(0);
  await page.locator("#paletteUndo").click();
  await expect(source(page)).toHaveValue(SOURCE.replace("Remove *this*.", "Typed text."));
  await expect(page.locator("#preview p", { hasText: "Typed text." })).toBeVisible();
  await page.locator("#paletteUndo").click();
  await expect(source(page)).toHaveValue(SOURCE);
  await expect(page.locator("#preview p", { hasText: "Remove" }).locator("em")).toHaveText("this");
  await expect(page.locator("#paletteUndo")).toBeDisabled();
});

test("INV-146 should bring a deleted table back with its typed cell at the first Undo and as it was at the second", async ({ page }) => {
  await openPalette(page);
  const { key } = await deleteKey(page);
  const firstCell = page.locator("#preview td").first();
  await firstCell.click();
  await expect(cellEditor(page)).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.type("1");
  await expect(cellEditor(page)).toHaveText("x1");
  await page.keyboard.press(key);
  await expect(page.locator("#preview table")).toHaveCount(0);
  await expect(source(page)).toHaveValue(SOURCE.replace(`${TABLE}\n\n`, ""));
  await page.locator("#paletteUndo").click();
  await expect(source(page)).toHaveValue(/\| x1 +\| y/);
  await expect(firstCell).toHaveText("x1");
  await page.locator("#paletteUndo").click();
  await expect(source(page)).toHaveValue(SOURCE);
  await expect(firstCell).toHaveText("x");
  await expect(page.locator("#paletteUndo")).toBeDisabled();
});

test("INV-146 should preserve a draft in a gap and close the empty gap without an Undo entry", async ({ page }) => {
  await page.goto("/");
  await dropFile(page, { name: "note.md", text: SOURCE });
  await expect(page.locator("#preview table")).toBeVisible();
  await page.locator("#editBtn").click();
  await settled(page);
  const status = page.locator("#paletteStatus");
  const before = await status.textContent();
  expect(before).not.toContain("* unsaved");
  const { x, y } = await page.locator("#preview > .md-block").evaluateAll(([first, second]) => ({
    x: first.getBoundingClientRect().left + 60,
    y: (first.getBoundingClientRect().bottom + second.getBoundingClientRect().top) / 2,
  }));
  await page.mouse.move(x, y - 1);
  await page.mouse.move(x, y);
  await page.locator(".grsmd-gap-insert").click();
  await expect(blockEditor(page)).toHaveValue("");
  await blockEditor(page).fill("Draft");
  await expect(deleteButton(page)).toBeDisabled();
  const { label } = await deleteKey(page);
  // Why: A synthetic key detects cancellation without opening the browser's bookmark UI.
  const prevented = await blockEditor(page).evaluate((editor, modifier) => {
    const event = new KeyboardEvent("keydown", {
      key: "d", code: "KeyD", bubbles: true, cancelable: true,
      ctrlKey: modifier === "Ctrl", metaKey: modifier === "Cmd",
    });
    editor.dispatchEvent(event);
    return event.defaultPrevented;
  }, label);
  expect(prevented).toBe(false);
  await expect(blockEditor(page)).toHaveValue("Draft");
  await blockEditor(page).fill("");
  await expect(deleteButton(page)).toBeEnabled();
  await deleteButton(page).click();
  await expect(blockEditor(page)).toHaveCount(0);
  await expect(source(page)).toHaveValue(SOURCE);
  await expect(status).toHaveText(before);
  await expect(page.locator("#paletteUndo")).toBeDisabled();
});

test("INV-146 should leave the bookmark shortcut to the browser with no editor open", async ({ page }) => {
  await openPalette(page);
  const { label } = await deleteKey(page);
  // Why: A synthetic key shows whether the app canceled the event without opening the browser's bookmark UI.
  const prevented = await page.evaluate((modifier) => {
    const event = new KeyboardEvent("keydown", {
      key: "d", code: "KeyD", bubbles: true, cancelable: true,
      ctrlKey: modifier === "Ctrl", metaKey: modifier === "Cmd",
    });
    document.activeElement.dispatchEvent(event);
    return event.defaultPrevented;
  }, label);
  expect(prevented).toBe(false);
  await expect(source(page)).toHaveValue(SOURCE);
});
