import { test, expect, renderMarkdown, settled } from "./fixtures.js";

// Spec: INV-52.

const T = "| Col1 | Col2 | Col3 |";
// Why: This is CONFIG.edit.tableTemplate as inserted, with nothing typed in it.
const TABLE = `${T}\n|---|---|---|\n|  |  |  |\n|  |  |  |\n|  |  |  |`;
const REFUSED = "Can't insert here. Try outside this block.";

async function openEditMode(page, markdown) {
  await page.goto("/");
  await renderMarkdown(page, markdown);
  await page.locator("#editBtn").click();
  await expect(page.locator("#paletteSave")).toBeVisible();
}

async function editBlock(page, start, text, caret) {
  await page.locator("#preview > .md-block", { hasText: start }).first().click();
  const ta = page.locator("textarea.md-block-editor");
  await expect(ta).toBeVisible();
  await ta.evaluate(
    (el, { text, caret }) => {
      if (text !== null) {
        el.value = text;
        el.dispatchEvent(new Event("input", { bubbles: true }));
      }
      el.focus();
      el.setSelectionRange(caret, caret);
    },
    { text, caret },
  );
  return ta;
}

const expectBody = (page, markdown) => expect(page.locator("#editor")).toHaveValue(markdown);
const selected = (page) => page.evaluate(() => window.getSelection().toString());
const editingCell = (page) => page.locator("#preview .grsmd-cell-editing");

test("INV-52 should insert the table only, with Col1 open and selected so that typing replaces it, for Insert table in an empty document", async ({ page }) => {
  await page.goto("/");
  await page.locator("#editBtn").click();
  await expect(page.locator("textarea.md-block-editor")).toBeVisible();
  await page.locator("#paletteTable").click();
  await expect(editingCell(page)).toHaveText("Col1");
  await expect.poll(() => selected(page)).toBe("Col1");
  await page.keyboard.type("Name");
  await page.keyboard.press("Tab");
  await expect(page.locator("#preview table tr").first().locator("th").first()).toHaveText("Name");
  await expect(page.locator("textarea.md-block-editor")).toHaveCount(0);
  await expectBody(page, /^\| Name \| Col2 \| Col3 \|\n\|[ |-]+\|(\n\|[ |]+\|){3}\n?$/);
});

test.describe("while editing a block: cut at a line boundary", () => {
  const DOC = "# Doc\n\nPara one.\n\nEnd.\n";
  const doc = (middle) => `# Doc\n\n${middle}\n\nEnd.\n`;
  for (const [name, text, caret, expected] of [
    ["cut after the line of the caret in the first line", "Line one\nLine two", 4, doc(`Line one\n\n${TABLE}\n\nLine two`)],
    ["cut before the second line when the caret is at its start", "Line one\nLine two", 9, doc(`Line one\n\n${TABLE}\n\nLine two`)],
    ["go above when the caret is at the very start", "Line one\nLine two", 0, doc(`${TABLE}\n\nLine one\nLine two`)],
    ["go below when the caret is in the last line", "Line one\nLine two", 13, doc(`Line one\nLine two\n\n${TABLE}`)],
    ["cut a list into two lists", "- a\n- b", 3, doc(`- a\n\n${TABLE}\n\n- b`)],
    ["cut after a list item of two lines", "- a\n  more\n- b", 3, doc(`- a\n  more\n\n${TABLE}\n\n- b`)],
    ["cut a quote into two quotes", "> a\n> b", 3, doc(`> a\n\n${TABLE}\n\n> b`)],
    ["go below the paragraph, and not cut, when bold runs over two lines", "alpha **beta\ngamma** delta", 3, doc(`alpha **beta\ngamma** delta\n\n${TABLE}`)],
    ["take away a backslash line break at the cut", "one\\\ntwo", 2, doc(`one\n\n${TABLE}\n\ntwo`)],
  ]) {
    test(`INV-52 should insert the table and ${name}`, async ({ page }) => {
      await openEditMode(page, DOC);
      await editBlock(page, "Para one.", text, caret);
      await page.locator("#paletteTable").click();
      await expect(editingCell(page)).toHaveText("Col1");
      await expect.poll(() => selected(page)).toBe("Col1");
      await expectBody(page, expected);
    });
  }

  test("INV-52 should put the table below an underlined heading, and not cut the heading", async ({ page }) => {
    await openEditMode(page, "Title\n=====\n\nEnd.\n");
    await editBlock(page, "Title", null, 3);
    await page.locator("#paletteTable").click();
    await expect(editingCell(page)).toHaveText("Col1");
    await expectBody(page, `Title\n=====\n\n${TABLE}\n\nEnd.\n`);
  });

  test("INV-52, INV-71 (6) should drop the line end spaces that no longer break a line after a cut", async ({ page }) => {
    await openEditMode(page, DOC);
    await editBlock(page, "Para one.", "x  \ny", 1);
    await page.locator("#paletteTable").click();
    await expect(editingCell(page)).toHaveText("Col1");
    await expectBody(page, `# Doc\n\nx\n\n${TABLE}\n\ny\n\nEnd.\n`);
  });

  test("INV-52 should not take letters typed right after the press for shortcuts (no new tab, no Clear)", async ({ page, context }) => {
    await openEditMode(page, DOC);
    let dialogs = 0;
    page.on("dialog", (dialog) => {
      dialogs++;
      void dialog.dismiss();
    });
    await editBlock(page, "Para one.", null, 3);
    await page.locator("#paletteTable").click();
    const popup = page.waitForEvent("popup", { timeout: 1000 }).then(
      () => true,
      () => false,
    );
    await page.keyboard.type("ncrd", { delay: 0 });
    // Why: The letters typed before the cell opened are dropped, and the rest replace Col1.
    await expect(editingCell(page)).toHaveText(/^(Col1|n?c?r?d)$/);
    expect(await popup).toBe(false); // Why: The promise has waited 1 s for a new tab itself.
    expect(context.pages()).toHaveLength(1);
    expect(dialogs).toBe(0);
    await expect(page.locator("#paletteSave")).toBeVisible();
  });

  test("INV-52, INV-48 should take away only the table at the first Undo, and the edit made before it at the next Undo", async ({ page }) => {
    await openEditMode(page, DOC);
    await editBlock(page, "Para one.", "Line one\nLine two", 4);
    await page.locator("#paletteTable").click();
    await expect(editingCell(page)).toHaveText("Col1");
    await page.keyboard.press("Escape");
    await page.locator("#paletteUndo").click();
    await settled(page);
    await expectBody(page, "# Doc\n\nLine one\nLine two\n\nEnd.\n");
    await expect(page.locator("#paletteUndo")).not.toHaveAttribute("aria-disabled", "true");
    await page.locator("#paletteUndo").click();
    await settled(page);
    await expectBody(page, DOC);
    await expect(page.locator("#paletteUndo")).toHaveAttribute("aria-disabled", "true");
  });

  test("INV-52 should open the sample's source with the caret at the end of `flowchart TD` for Mermaid", async ({ page }) => {
    await openEditMode(page, DOC);
    await editBlock(page, "Para one.", null, 3);
    await page.locator("#paletteMermaid").click();
    await page.locator(".edit-palette-popover button[aria-label='Flowchart']").click();
    const ta = page.locator("textarea.md-block-editor");
    await expect(ta).toHaveValue(/^```mermaid\nflowchart TD\n/);
    const caret = await ta.evaluate((el) => [el.selectionStart, el.selectionEnd]);
    expect(caret).toEqual(["```mermaid\nflowchart TD".length, "```mermaid\nflowchart TD".length]);
    await expectBody(page, /Para one\.\n\n```mermaid\nflowchart TD/);
  });
});

test.describe("refused with a toast: nothing changes, the editor stays", () => {
  const DOC = [
    "# Doc",
    "",
    "```js",
    "const code = 1;",
    "```",
    "",
    "```mermaid",
    "flowchart TD",
    "  A --> B",
    "```",
    "",
    "$$",
    "x^2",
    "$$",
    "",
    "<div>",
    "html note",
    "</div>",
    "",
    "- step",
    "  ```sh",
    "  npm run",
    "  ```",
    "",
    "Indented code next:",
    "",
    "    indented code line",
    "",
    "> quoted",
    "> ```",
    "> quoted code",
    "> ```",
    "",
    "Between the lists.",
    "",
    "- item",
    "",
    "  | p | q |",
    "  | --- | --- |",
    "  | r | s |",
    "",
    "| A | B |",
    "| --- | --- |",
    "| x | y |",
    "",
  ].join("\n");

  for (const [name, open, caret] of [
    ["a code block", "const code", 8],
    ["a math block", null, 4],
    ["an HTML block", "html note", 8],
    ["code in a list item", "step", 20],
    ["a table in a list item", "item", 40],
    ["indented code", "indented code line", 6],
    ["code in a quote", "quoted", 18],
  ]) {
    test(`INV-52 should refuse in ${name}`, async ({ page }) => {
      await openEditMode(page, DOC);
      if (open) await editBlock(page, open, null, caret);
      else {
        await page.locator("#preview > .md-block", { has: page.locator(".katex-display") }).click();
        await page.locator("textarea.md-block-editor").evaluate((el, c) => el.setSelectionRange(c, c), caret);
      }
      const before = await page.locator("textarea.md-block-editor").inputValue();
      await page.locator("#paletteTable").click();
      await expect(page.locator("#toastContainer")).toContainText(REFUSED);
      await expect(page.locator("textarea.md-block-editor")).toHaveValue(before);
      await expectBody(page, DOC);
      await expect(editingCell(page)).toHaveCount(0);
    });
  }

  test("INV-52 should refuse in a Mermaid block", async ({ page }) => {
    await openEditMode(page, DOC);
    await page.locator("#preview > .md-block", { has: page.locator(".mermaid") }).click();
    const ta = page.locator("textarea.md-block-editor");
    await expect(ta).toHaveValue(/^```mermaid/);
    await ta.evaluate((el) => el.setSelectionRange(15, 15));
    await page.locator("#paletteTable").click();
    await expect(page.locator("#toastContainer")).toContainText(REFUSED);
    await expect(ta).toHaveValue(/^```mermaid/);
    await expectBody(page, DOC);
  });

  test("INV-52, INV-02 should refuse in a PlantUML block whose consent was refused (nothing is sent, the fixture checks it)", async ({ page }) => {
    const markdown = "# Doc\n\n```plantuml\n@startuml\nA -> B\n@enduml\n```\n";
    const dialogs = [];
    page.on("dialog", (dialog) => {
      dialogs.push(dialog.message());
      void dialog.dismiss(); // Why: A dismissed question refuses the consent, so the diagram is not sent (INV-02).
    });
    await openEditMode(page, markdown);
    await expect(page.locator("#preview .plantuml-error")).toBeVisible();
    expect(dialogs).toHaveLength(1);
    await page.locator("#preview .plantuml-error").click();
    const ta = page.locator("textarea.md-block-editor");
    await expect(ta).toHaveValue(/^```plantuml/);
    await ta.evaluate((el) => el.setSelectionRange(15, 15));
    await page.locator("#paletteTable").click();
    await expect(page.locator("#toastContainer")).toContainText(REFUSED);
    await expect(ta).toHaveValue(/^```plantuml/);
    await expectBody(page, markdown);
    expect(dialogs).toHaveLength(1); // Why: The refusal must not ask for the consent again.
  });

  test("INV-52 should refuse in a table's source", async ({ page }) => {
    await openEditMode(page, DOC);
    await page.locator("#preview > .md-block-table .grsmd-table-tab").click();
    await page.locator("textarea.md-block-editor").evaluate((el) => el.setSelectionRange(3, 3));
    await page.locator("#paletteTable").click();
    await expect(page.locator("#toastContainer")).toContainText(REFUSED);
    await expect(page.locator("textarea.md-block-editor")).toHaveValue(/^\| A \| B \|/);
    await expectBody(page, DOC);
  });
});

test("INV-52, INV-46 should scroll the opened cell into view the least, and not at all when it is in view", async ({ page }) => {
  const paras = Array.from({ length: 80 }, (_, i) => `Paragraph ${i} of the long document.`);
  await openEditMode(page, `${paras.join("\n\n")}\n`);
  const top = await page.locator("#preview > .md-block", { hasText: /^Paragraph 2 of/ }).evaluate((el) => el.getBoundingClientRect().top);
  const scroll = await page.locator("#preview").evaluate((el) => el.scrollTop);
  await editBlock(page, /^Paragraph 2 of/, null, 5);
  await page.locator("#paletteTable").click();
  await expect(editingCell(page)).toHaveText("Col1");
  // Why: The view has moved by the time the cell is open, and a view that comes back later would hide the move.
  expect(await page.locator("#preview").evaluate((el) => el.scrollTop)).toBe(scroll);
  const after = await page.locator("#preview > .md-block", { hasText: /^Paragraph 2 of/ }).evaluate((el) => el.getBoundingClientRect().top);
  expect(Math.abs(after - top)).toBeLessThanOrEqual(1);
  await page.keyboard.press("Escape");
  // Why: The last opened block sits at the bottom edge, so the new table after it starts out of view.
  const target = page.locator("#preview > .md-block", { hasText: /^Paragraph 40 of/ });
  await target.click();
  await page.keyboard.press("Escape");
  await page.locator("#preview").evaluate((preview, el) => {
    const r = el.getBoundingClientRect();
    const p = preview.getBoundingClientRect();
    preview.scrollTop += r.bottom - (p.top + preview.clientHeight) + 2;
  }, await target.elementHandle());
  await settled(page);
  await page.locator("#paletteTable").click();
  await expect(editingCell(page)).toHaveText("Col1");
  const place = await editingCell(page).evaluate((cell) => {
    const preview = document.querySelector("#preview");
    const r = cell.getBoundingClientRect();
    return { bottom: r.bottom, edge: preview.getBoundingClientRect().top + preview.clientHeight };
  });
  expect(Math.abs(place.bottom - place.edge)).toBeLessThanOrEqual(2);
});
