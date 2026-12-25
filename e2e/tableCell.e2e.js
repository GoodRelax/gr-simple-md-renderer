import { test, expect, renderMarkdown, dropFile } from "./fixtures.js";

// Spec: INV-62, INV-63, INV-64, INV-65, PRT-X21.
// Why: jsdom cannot type into a contenteditable cell, and a browser can.

const DOC = ["# Cells", "", "| Name | Note |", "| --- | --- |", "| Yamada | **bold** |", "| Suzuki | plain |", ""].join("\n");

async function openEditMode(page, markdown = DOC) {
  await page.goto("/");
  await renderMarkdown(page, markdown);
  await page.locator("#editBtn").click();
  await expect(page.locator("#paletteSave")).toBeVisible();
}

const cell = (page, r, c) => page.locator("#preview table").first().locator("tr").nth(r).locator("th, td").nth(c);

test("INV-62, INV-64 should align the source and keep the table element when text is typed in a cell and Tab goes to the next", async ({ page }) => {
  await openEditMode(page);
  await page.evaluate(() => {
    window.__e2eTable = document.querySelector("#preview table");
    window.__e2eWrapper = window.__e2eTable.parentElement;
  });
  await cell(page, 1, 0).click();
  await expect(cell(page, 1, 0)).toHaveAttribute("contenteditable", /plaintext-only|true/);
  await page.keyboard.press("End");
  await page.keyboard.type(" Taro");
  await page.keyboard.press("Tab");
  await expect(cell(page, 1, 1)).toHaveClass(/grsmd-cell-editing/);
  await expect(cell(page, 1, 0)).not.toHaveAttribute("contenteditable", /.*/);
  await expect(cell(page, 1, 0)).toHaveText("Yamada Taro");
  await expect(page.locator("#editor")).toHaveValue(/\| Yamada Taro \| \*\*bold\*\* \|/);
  await page.keyboard.press("End");
  await page.keyboard.type("!");
  await page.keyboard.press(process.platform === "darwin" ? "Meta+Enter" : "Control+Enter");
  await expect(cell(page, 2, 1)).toHaveClass(/grsmd-cell-editing/);
  const same = await page.evaluate(() => {
    const table = document.querySelector("#preview table");
    return table === window.__e2eTable && table.parentElement === window.__e2eWrapper;
  });
  expect(same).toBe(true);
  await expect(page.locator("#editor")).toHaveValue(/\*\*bold!\*\*/);
});

test("INV-62, INV-64, INV-48 should apply the open cell's change at Esc and keep the palette (D1, W4), write a <br> at Shift+Enter, and undo the last cells in turn at Ctrl+Z", async ({ page }) => {
  await openEditMode(page);
  await cell(page, 2, 1).click();
  await page.keyboard.press("End");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("two");
  await page.keyboard.press("Tab"); // Why: Tab in the last cell does nothing.
  await expect(cell(page, 2, 1)).toHaveClass(/grsmd-cell-editing/);
  await page.locator("#preview h1").click(); // Why: The click outside the table commits the cell.
  await expect(page.locator("#editor")).toHaveValue(/\| plain<br>two \|/);
  await cell(page, 1, 0).click();
  await page.keyboard.press("End");
  await page.keyboard.type("zzz");
  await page.keyboard.press("Escape");
  await expect(cell(page, 1, 0)).toHaveText("Yamadazzz");
  await expect(cell(page, 1, 0)).not.toHaveClass(/grsmd-cell-editing/);
  await expect(page.locator("#paletteSave")).toBeVisible();
  const undo = process.platform === "darwin" ? "Meta+z" : "Control+z";
  await page.keyboard.press(undo);
  await expect(cell(page, 1, 0)).toHaveText("Yamada");
  await expect(page.locator("#editor")).toHaveValue(/plain<br>two/);
  await page.keyboard.press(undo);
  await expect(page.locator("#editor")).not.toHaveValue(/plain<br>two/);
});

test("INV-62 (8-a) should write back what the cleaning takes off a cell: a class of the app, and a word in angle brackets", async ({ page }) => {
  await openEditMode(page, ["| A | B |", "| --- | --- |", '| <strong class="dark">word</strong> tail | the <name> of it |', ""].join("\n"));
  for (const place of [0, 1]) {
    await cell(page, 1, place).click();
    await expect(cell(page, 1, place)).toHaveClass(/grsmd-cell-raw/);
    await page.keyboard.press("End");
    await page.keyboard.type("Z");
    await page.keyboard.press("Escape");
  }
  await expect(page.locator("#editor")).toHaveValue(/\| <strong class="dark">word<\/strong> tailZ \| the <name> of itZ \|/);
});

test("INV-62 (8-b) should write back the tags that the browser drops when it reads a cell", async ({ page }) => {
  await openEditMode(page, ["| A | B | C |", "| --- | --- | --- |", "| the <body> of it | a </name> and </div> | <b>x</b></b> <!DOCTYPE html> y |", ""].join("\n"));
  for (const place of [0, 1, 2]) {
    await cell(page, 1, place).click();
    await expect(cell(page, 1, place)).toHaveClass(/grsmd-cell-raw/);
    await page.keyboard.press("End");
    await page.keyboard.type("Z");
    await page.keyboard.press("Escape");
  }
  await expect(page.locator("#editor")).toHaveValue(/\| the <body> of itZ \| a <\/name> and <\/div>Z \| <b>x<\/b><\/b> <!DOCTYPE html> yZ \|/);
});

test("INV-62 should open a cell with math as its text, and open the source at the table tab", async ({ page }) => {
  await openEditMode(page, ["| A | B |", "| --- | --- |", "| $x^2$ | y |", ""].join("\n"));
  await cell(page, 1, 0).click();
  await expect(cell(page, 1, 0)).toHaveClass(/grsmd-cell-raw/);
  await expect(cell(page, 1, 0)).toHaveText("$x^2$");
  await page.keyboard.press("Escape");
  await page.locator("#preview .grsmd-table-tab").click();
  await expect(page.locator("#preview textarea.md-block-editor")).toHaveValue(/\| \$x\^2\$ \| y \|/);
});

test("AT-TCE-38 (CON-17) should turn the spell checker off for #editor and the open cell, and give the cell its own value back", async ({ page }) => {
  await openEditMode(page);
  await expect(page.locator("#editor")).toHaveAttribute("spellcheck", "false");
  await expect(page.locator("#editor")).toHaveJSProperty("spellcheck", false);
  await cell(page, 1, 0).evaluate((el) => el.setAttribute("spellcheck", "true"));
  await cell(page, 1, 0).click();
  await expect(cell(page, 1, 0)).toHaveClass(/grsmd-cell-editing/);
  await expect(cell(page, 1, 0)).toHaveAttribute("spellcheck", "false");
  await expect(cell(page, 1, 0)).toHaveJSProperty("spellcheck", false);
  await page.keyboard.press("Escape");
  await expect(cell(page, 1, 0)).not.toHaveClass(/grsmd-cell-editing/);
  await expect(cell(page, 1, 0)).toHaveAttribute("spellcheck", "true");
  await cell(page, 1, 1).click();
  await expect(cell(page, 1, 1)).toHaveAttribute("spellcheck", "false");
  await page.keyboard.press("Escape");
  await expect(cell(page, 1, 1)).not.toHaveAttribute("spellcheck", /.*/);
});

// Why: Timing depends on the machine and on the tests that run at the same time, so this test runs only with GRSMD_PERF=1.
for (const [name, typed, source] of [
  ["closing punctuation", "\u300d", "\u3053\u308c\u306f**\u592a\u5b57**\u300d\u3067\u3059"],
  ["a space", " ", "\u3053\u308c\u306f**\u592a\u5b57** \u3067\u3059"],
  ["letters", "ab", "\u3053\u308c\u306f**\u592a\u5b57ab**\u3067\u3059"],
]) {
  // Why: Where a letter typed at the end of bold text goes, into the bold or behind it, is the browser's own rule.
  test(`INV-67 (10) should keep the bold and show no marker when ${name} is typed at the end of it`, async ({ page }) => {
    await openEditMode(page, "| A | B |\n| --- | --- |\n| \u3053\u308c\u306f**\u592a\u5b57**\u3067\u3059 | y |\n");
    const box = await cell(page, 1, 0).locator("strong").boundingBox();
    await page.mouse.click(box.x + box.width - 1, box.y + box.height / 2);
    await expect(cell(page, 1, 0)).toHaveClass(/grsmd-cell-editing/);
    await page.keyboard.type(typed);
    await page.keyboard.press("Escape");
    await expect(page.locator("#editor")).toHaveValue(new RegExp(`\\| ${source.replaceAll("*", "\\*")} +\\|`));
    await expect(cell(page, 1, 0)).toHaveText(`\u3053\u308c\u306f\u592a\u5b57${typed}\u3067\u3059`);
    await expect(cell(page, 1, 0).locator("strong")).toHaveCount(1);
  });
}

for (const [name, typed, source] of [
  ["a star", "*", "<https://a.example/x>\\*"],
  ["Japanese brackets with an ampersand", "\uff08A&B\uff09", "<https://a.example/x>\uff08A\\&B\uff09"],
  ["a letter", "\u8a9e", "<https://a.example/x>\u8a9e"],
]) {
  test(`INV-72 (d-6) should keep the link of a URL and show no backslash when ${name} is typed right behind it`, async ({ page }) => {
    await openEditMode(page, "| A | B |\n| --- | --- |\n| https://a.example/x | y |\n");
    // Why: A press on the link itself would put the caret into it.
    const box = await cell(page, 1, 0).boundingBox();
    await page.mouse.click(box.x + box.width - 3, box.y + box.height / 2);
    await expect(cell(page, 1, 0)).toHaveClass(/grsmd-cell-editing/);
    await page.keyboard.press("End");
    await page.keyboard.type(typed);
    await page.keyboard.press("Escape");
    expect((await page.locator("#editor").inputValue()).split("\n")[2]).toContain(`| ${source} |`);
    await expect(cell(page, 1, 0)).toHaveText(`https://a.example/x${typed}`);
    await expect(cell(page, 1, 0).locator("a")).toHaveText("https://a.example/x");
    await expect(cell(page, 1, 0).locator("a")).toHaveAttribute("href", "https://a.example/x");
  });
}

test("INV-72 (d-7) should show no backtick when the text between two code spans is deleted", async ({ page }) => {
  await openEditMode(page, "| A | B |\n| --- | --- |\n| `a` \u3068 `b` | y |\n");
  await cell(page, 1, 0).click();
  await expect(cell(page, 1, 0)).toHaveClass(/grsmd-cell-editing/);
  for (const key of ["End", "ArrowLeft", "Backspace", "Backspace", "Backspace"]) await page.keyboard.press(key);
  await page.keyboard.press("Escape");
  await expect(page.locator("#editor")).toHaveValue(/\| `ab` +\|/);
  await expect(cell(page, 1, 0)).toHaveText("ab");
});

test("INV-72 (d-8) should keep the next cell when a backslash is typed before a pipe in a code span", async ({ page }) => {
  await openEditMode(page, "| A | B |\n| --- | --- |\n| `ab` | next |\n");
  const box = await cell(page, 1, 0).locator("code").boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(cell(page, 1, 0)).toHaveClass(/grsmd-cell-editing/);
  for (const key of ["End", "ArrowLeft"]) await page.keyboard.press(key);
  await page.keyboard.type("\\|");
  await page.keyboard.press("Escape");
  await expect(cell(page, 1, 0)).toHaveText("a\\|b");
  await expect(cell(page, 1, 1)).toHaveText("next");
});

test("INV-51 (performance), PRT-X23 should keep each step on a 1,000 x 5 table in 1 MB within 300 ms in Chromium", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "INV-51 is measured in Chrome");
  test.skip(process.env.GRSMD_PERF !== "1", "timing: GRSMD_PERF=1 only");
  test.setTimeout(120000);
  const rows = Array.from({ length: 1000 }, (_, i) => `| r${i} | a${i} | b${i} | c${i} | d${i} |`).join("\n");
  const table = `| A | B | C | D | E |\n| --- | --- | --- | --- | --- |\n${rows}\n`;
  let filler = "";
  for (let i = 0; filler.length < 1024 * 1024; i++) filler += `\n## Section ${i}\n\nParagraph ${i} with some words to make it longer, and **bold** text.\n`;
  await page.goto("/");
  await dropFile(page, { name: "big.md", text: `${table}${filler}`, type: "text/markdown" });
  await expect(page.locator("#preview table")).toBeVisible({ timeout: 60000 });
  await page.locator("#editBtn").click();
  await expect(page.locator("#paletteSave")).toBeVisible();
  // Why: The time runs from the press to the next frame after it, so it holds the synchronous handler, the queued partial render (microtasks), and the style, layout and paint of what changed.
  const ms = await page.evaluate(async () => {
    const t = () => performance.now();
    const shown = () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
    const td = (r, c) => document.querySelector("#preview table").rows[r].cells[c];
    const pointAt = (el) => {
      const r = el.getBoundingClientRect();
      return { clientX: r.left + 2, clientY: r.top + 2 };
    };
    const press = (el, at) => {
      for (const type of ["pointerdown", "pointerup"]) {
        el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, pointerType: "mouse", button: 0, ...at }));
      }
    };
    const out = {};
    let at = pointAt(td(500, 1));
    let t0 = t();
    press(td(500, 1), at);
    await shown();
    out.open = t() - t0;
    const cell = td(500, 1);
    cell.firstChild.data += "x";
    cell.dispatchEvent(new InputEvent("input", { bubbles: true }));
    t0 = t();
    cell.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
    await shown();
    out.commit = t() - t0;
    // Spec: INV-30.
    const next = document.querySelector("#preview .grsmd-cell-editing");
    next.firstChild.data += "y";
    next.dispatchEvent(new InputEvent("input", { bubbles: true }));
    at = pointAt(td(498, 3));
    t0 = t();
    press(td(498, 3), at);
    await shown();
    out.tap = t() - t0;
    out.tapped = td(498, 3).classList.contains("grsmd-cell-editing");
    const row = document.querySelector("#paletteRow");
    at = pointAt(row);
    t0 = t();
    press(row, at);
    await shown();
    out.operation = t() - t0;
    const column = document.querySelector("#paletteColumn");
    at = pointAt(column);
    t0 = t();
    press(column, at);
    await shown();
    out.column = t() - t0;
    press(document.querySelector("#paletteTableOptions"), pointAt(document.querySelector("#paletteTableOptions")));
    await shown();
    const center = document.querySelector('[aria-label="Align center"]');
    at = pointAt(center);
    t0 = t();
    press(center, at);
    await shown();
    out.align = t() - t0;
    out.aligned = document.querySelector("#preview .grsmd-cell-editing")?.getAttribute("align") === "center";
    const open = document.querySelector("#preview .grsmd-cell-editing");
    open.textContent = "word";
    const range = document.createRange();
    range.selectNodeContents(open);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    const bold = document.querySelector("#paletteBold");
    bold.removeAttribute("aria-disabled");
    at = pointAt(bold);
    t0 = t();
    press(bold, at);
    await shown();
    out.format = t() - t0;
    out.bold = Boolean(document.querySelector("#preview .grsmd-cell-editing strong"));
    return out;
  });
  console.log(`INV-51 table (ms): ${JSON.stringify(ms)}`);
  expect(ms.bold).toBe(true);
  expect(ms.aligned).toBe(true);
  expect(ms.tapped).toBe(true);
  for (const key of ["open", "commit", "tap", "operation", "column", "align", "format"]) expect(ms[key], key).toBeLessThanOrEqual(300);
});

test("INV-57 should open a cell with the caret where it was clicked at a double click outside edit mode", async ({ page }) => {
  await page.goto("/");
  await renderMarkdown(page, DOC);
  const target = cell(page, 2, 0); // Why: The cell holds "Suzuki".
  const box = await target.boundingBox();
  // Why: The click is in the upper part of the cell, near the start of the word, because the table moves down when edit mode adds the strip for the tab above it.
  await page.mouse.dblclick(box.x + 4, box.y + 3);
  await expect(target).toHaveClass(/grsmd-cell-editing/);
  const caret = await page.evaluate(() => {
    const s = getSelection();
    const td = document.querySelector("#preview .grsmd-cell-editing");
    const before = document.createRange();
    before.setStart(td, 0);
    before.setEnd(s.anchorNode, s.anchorOffset);
    return { inCell: td.contains(s.anchorNode), collapsed: s.isCollapsed, offset: before.toString().length };
  });
  expect(caret.inCell).toBe(true);
  expect(caret.collapsed).toBe(true);
  expect(caret.offset).toBeLessThan(3); // Why: The click was near the start of "Suzuki", not at its end (6).
});

test("INV-72 (d-9) should keep the line break of Enter inside code in a cell, and bring the cell back at Ctrl+Z", async ({ page }) => {
  await openEditMode(page, "| A | B |\n| --- | --- |\n| `ab` | y |\n");
  await cell(page, 1, 0).click();
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(page.locator("#editor")).toHaveValue(/\| `a`<br>`b` \|/);
  await expect(cell(page, 1, 0).locator("code")).toHaveText(["a", "b"]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator("#editor")).toHaveValue(/\| `ab` +\|/);
});

for (const { name, keys } of [
  { name: "Backspace on each", keys: ["End", "Backspace", "Backspace", "Backspace", "Backspace"] },
  { name: "Enter over all of them", keys: ["ControlOrMeta+a", "Enter", "Delete", "End", "Backspace"] },
  { name: "Delete on all of them", keys: ["ControlOrMeta+a", "Delete"] },
]) {
  test(`INV-72 (d-10) should leave no backticks in a cell whose code lost its characters to ${name}`, async ({ page }) => {
    await openEditMode(page, "| A | B |\n| --- | --- |\n| `code` | y |\n");
    await cell(page, 1, 0).click();
    for (const key of keys) await page.keyboard.press(key);
    await page.keyboard.press("Escape");
    await expect(page.locator("#editor")).not.toHaveValue(/`/);
    await expect(cell(page, 1, 0)).toHaveText("");
  });
}
