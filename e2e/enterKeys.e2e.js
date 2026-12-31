import { test, expect, renderMarkdown } from "./fixtures.js";

// Spec: INV-118, INV-27, INV-64, INV-71, PRT-X01, PRT-X20, PRT-Y07.
// Why: Only a browser types the newline that GRSMD leaves to it, moves a real caret, and keeps an Undo history of a text box.

const PRIMARY = process.platform === "darwin" ? "Meta" : "Control";
const TABLE = "# T\n\n| A | B |\n| --- | --- |\n| ab | cd |\n| ef | gh |\n";

const editor = (page) => page.locator("#preview textarea.md-block-editor");
const cell = (page, r, c) => page.locator("#preview table tr").nth(r).locator("th, td").nth(c);

async function openEditMode(page, markdown) {
  await page.goto("/");
  await renderMarkdown(page, markdown);
  await page.locator("#editBtn").click();
  await expect(page.locator("#paletteSave")).toBeVisible();
}

/** Summary: The function shall open the block that holds the text and put the caret behind the mark in its source. */
async function openAt(page, markdown, target, mark) {
  await openEditMode(page, markdown);
  await target(page).click();
  await caretBehind(page, mark);
}

async function caretBehind(page, mark) {
  await expect(editor(page)).toBeVisible();
  await editor(page).evaluate((el, text) => {
    const at = el.value.indexOf(text) + text.length;
    el.setSelectionRange(at, at);
  }, mark);
}

/** Summary: The function shall return the source of the first cell of the first body row. */
const cellSource = async (page) => (await page.locator("#editor").inputValue()).split("\n")[2].split("|")[1].trim();

/** Summary: The function shall return the offset of the caret as the text before it and the text behind it. */
const aroundCaret = (page) =>
  editor(page).evaluate((el) => [el.value.slice(0, el.selectionStart), el.value.slice(el.selectionEnd)]);

const inText = (text) => (page) => page.locator("#preview .md-block", { hasText: text }).first();
const TEXT_CASES = [
  ["a paragraph", "abcdef\n", inText("abcdef"), "abc", "abc  \ndef", "abc\ndef"],
  ["a quote", "> abcdef\n", inText("abcdef"), "> abc", "> abc  \n> def", "> abc\n> def"],
  ["a nested list", "- x\n  - abcdef\n", inText("abcdef"), "- abc", "- x\n  - abc  \ndef", "- x\n  - abc\n    def"],
  ["a code block", "```js\nabcdef\n```\n", inText("abcdef"), "abc", "```js\nabc\ndef\n```", "```js\nabc\ndef\n```"],
  ["a code span", "x `abcdef` y\n", inText("abcdef"), "abc", "x `abc\ndef` y", "x `abc\ndef` y"],
];
for (const [name, markdown, target, mark, onEnter, onShiftEnter] of TEXT_CASES) {
  test(`INV-71, INV-118 (1)-(4) should write the newline of Enter and of Shift+Enter in ${name}, each taken back by one Undo`, async ({ page }) => {
    await openAt(page, markdown, target, mark);
    const before = await editor(page).inputValue();
    for (const [key, expected] of [["Enter", onEnter], ["Shift+Enter", onShiftEnter]]) {
      await caretBehind(page, mark);
      await page.keyboard.press(key);
      await expect(editor(page)).toHaveValue(expected);
      await page.keyboard.press(`${PRIMARY}+z`);
      await expect(editor(page)).toHaveValue(before);
    }
  });
}

test("SC-34 should show two lines after Enter and one line after Shift+Enter", async ({ page }) => {
  await openAt(page, "abcdef\n", inText("abcdef"), "abc");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.press("Escape");
  await expect(page.locator("#preview p")).toHaveText("abc def");
  await expect(page.locator("#preview p br")).toHaveCount(0);
  await page.locator("#preview p").click();
  await caretBehind(page, "\nd");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(page.locator("#preview p br")).toHaveCount(1);
});

test("INV-118 (1) should drop the spaces of a line break in front of the caret, as Shift+Enter after Enter's spaces", async ({ page }) => {
  await openAt(page, "abc  \ndef\n", inText("abc"), "abc  ");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("x");
  await expect(editor(page)).toHaveValue("abc\nx\ndef");
});

test("INV-118 should write the soft newline in the empty document and in a gap editor", async ({ page }) => {
  await page.goto("/");
  await page.locator("#editBtn").click();
  await page.locator("#preview .md-block").first().click();
  await page.keyboard.type("abc");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("def");
  await expect(editor(page)).toHaveValue("abc\ndef");
  await page.keyboard.press("Escape");
  await expect(page.locator("#preview p")).toHaveText("abc def");
  const box = await page.locator("#preview p").boundingBox();
  await page.mouse.move(box.x + 60, box.y + box.height + 4);
  await page.locator(".grsmd-gap-insert").click();
  await page.keyboard.type("ghi");
  await page.keyboard.press("Enter");
  await page.keyboard.type("jkl");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("mno");
  await expect(editor(page)).toHaveValue("ghi  \njkl\nmno");
});

test("INV-118 should leave the Enter keys of an IME alone, in a paragraph, a table's source and a cell", async ({ page }) => {
  const takenKeys = (locator, inits) =>
    locator.evaluate((el, all) => all.filter((init) => !el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...init }))), inits);
  const imeKeys = [{}, { shiftKey: true }, { ctrlKey: true }, { metaKey: true }].flatMap((mods) => [{ ...mods, isComposing: true }, { ...mods, keyCode: 229 }]);
  const stayAsTheyAre = async (locator, read) => {
    const before = await read();
    // Why: The page handles a dispatched key before the call returns, so one read sees all that the key did.
    expect(await takenKeys(locator, imeKeys)).toEqual([]);
    expect(await read()).toEqual(before);
  };
  await openAt(page, `para\n\n${TABLE}`, inText("para"), "pa");
  await stayAsTheyAre(editor(page), () => aroundCaret(page));
  await page.keyboard.press("Escape");
  await page.locator("#preview .grsmd-table-tab").click();
  await caretBehind(page, "| ab");
  await stayAsTheyAre(editor(page), () => aroundCaret(page));
  await page.keyboard.press("Escape");
  await cell(page, 1, 0).click();
  await stayAsTheyAre(cell(page, 1, 0), () => cell(page, 1, 0).innerHTML());
});

test("INV-64 should break the line in the cell at Enter and at Shift+Enter, and go down at the primary modifier + Enter until the table ends", async ({ page }) => {
  await openEditMode(page, TABLE);
  await cell(page, 1, 0).click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("x");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("y");
  await page.keyboard.press(`${PRIMARY}+Enter`);
  await expect(cell(page, 2, 0)).toHaveClass(/grsmd-cell-editing/);
  await expect(page.locator("#editor")).toHaveValue(/\| ab<br>x<br>y \|/);
  await page.keyboard.press(`${PRIMARY}+Enter`);
  await expect(page.locator("#preview .grsmd-cell-editing")).toHaveCount(0);
  await expect(page.locator("#paletteSave")).toBeVisible();
});

test("INV-64 (7-c) should write no break that Enter left at the end of a cell, and keep the text typed after one", async ({ page }) => {
  await openEditMode(page, TABLE);
  for (const [typed, expected] of [["", /\| ab \| cd \|/], ["x", /\| ab<br>x \| cd +\|/]]) {
    await cell(page, 1, 0).click();
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await page.keyboard.type(typed);
    await page.keyboard.press("Escape");
    await expect(page.locator("#preview .grsmd-cell-editing")).toHaveCount(0);
    await expect(page.locator("#editor")).toHaveValue(expected);
  }
});

const LINK = "[ab](https://example.com/)";
const REMOVALS = [
  ["<br>", ["Delete"], ""],
  ["ab<br>", ["a", "b"], "ab"],
  ["ab<br>", ["Delete", "a", "b"], "ab"],
  [`${LINK}<br>`, ["Delete"], ""],
];
for (const [source, keys, expected] of REMOVALS) {
  test(`INV-64 (7-e) should drop the break at the end of a cell with ${source} after Ctrl+A and ${keys.join(" ")}`, async ({ page }) => {
    await openEditMode(page, `| A | B |\n| --- | --- |\n| ${source} | y |\n`);
    await cell(page, 1, 0).click({ position: { x: 3, y: 3 } });
    await page.keyboard.press(`${PRIMARY}+a`);
    for (const key of keys) await page.keyboard.press(key);
    await page.keyboard.press("Escape");
    await expect.poll(() => cellSource(page)).toBe(expected);
  });
}

const OVER_LINKS = [
  [LINK, 0, "xy"],
  [`${LINK} d`, 0, "xy d"],
  [`c ${LINK} d`, 2, "c xy d"],
  [`**${LINK}**`, 0, "**xy**"],
];
/** Summary: The function shall open the first body cell with the source and select the two letters behind that many. */
async function selectTwoLetters(page, source, before) {
  await openEditMode(page, `| A | B |\n| --- | --- |\n| ${source} | y |\n`);
  await cell(page, 1, 0).click({ position: { x: 3, y: 3 } });
  await page.keyboard.press("Home");
  for (let i = 0; i < before; i++) await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Shift+ArrowRight");
}
for (const [source, before, expected] of OVER_LINKS) {
  test(`INV-63 (14) should take the link off when letters are typed over its whole text in ${source}`, async ({ page }) => {
    await selectTwoLetters(page, source, before);
    await page.keyboard.type("xy");
    await page.keyboard.press("Escape");
    await expect.poll(() => cellSource(page)).toBe(expected);
  });

  test(`INV-63 (14) should take the link off when a text is pasted over its whole text in ${source}`, async ({ page }) => {
    await selectTwoLetters(page, source, before);
    // Why: The tests that run at the same time share the clipboard of the system, and Firefox gives a made ClipboardEvent no data.
    await cell(page, 1, 0).evaluate((el) => {
      const clipboardData = { types: ["text/plain"], getData: (type) => (type === "text/plain" ? "xy" : "") };
      el.dispatchEvent(Object.assign(new Event("paste", { bubbles: true, cancelable: true }), { clipboardData }));
    });
    await page.keyboard.press("Escape");
    await expect.poll(() => cellSource(page)).toBe(expected);
  });
}

for (const source of ["<br>", "ab<br>", `${LINK}<br>`]) {
  test(`INV-64 (7-d) should leave ${source} as it is when the cell is only opened, or got an Enter at its end`, async ({ page }) => {
    await openEditMode(page, `| A | B |\n| --- | --- |\n| ${source} | y |\n`);
    for (const keys of [[], ["End", "Enter"]]) {
      await cell(page, 1, 0).click({ position: { x: 3, y: 3 } });
      await expect(cell(page, 1, 0)).toHaveClass(/grsmd-cell-editing/);
      for (const key of keys) await page.keyboard.press(key);
      await page.keyboard.press("Escape");
      await expect(cell(page, 1, 0)).not.toHaveClass(/grsmd-cell-editing/);
      await expect.poll(() => cellSource(page)).toBe(source);
    }
  });
}

test("INV-118 (6), INV-40 should bring the caret's line into view as the key goes down a source longer than the view", async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 500 });
  const rows = Array.from({ length: 80 }, (_, n) => `| r${n} | v${n} |`).join("\n");
  await openEditMode(page, `| A | B |\n| --- | --- |\n${rows}\n`);
  await page.locator("#preview .grsmd-table-tab").click();
  await caretBehind(page, "| A");
  for (let n = 0; n < 60; n++) await page.keyboard.press(`${PRIMARY}+Enter`);
  await expect.poll(async () => (await aroundCaret(page))[0].endsWith("r59")).toBe(true);
  const caretLine = () =>
    editor(page).evaluate((el) => {
      const height = parseFloat(getComputedStyle(el).lineHeight);
      const top = el.getBoundingClientRect().top + parseFloat(getComputedStyle(el).paddingTop) + height * (el.value.slice(0, el.selectionStart).split("\n").length - 1);
      const view = document.querySelector("#preview").getBoundingClientRect();
      return top >= Math.max(0, view.top) - 1 && top + height <= Math.min(window.innerHeight, view.bottom) + 1;
    });
  await expect.poll(caretLine).toBe(true);
});

test("INV-118 (6) should go down the column of a table's source over the delimiter row, change no text, and close on the last row", async ({ page }) => {
  await openEditMode(page, TABLE);
  await page.locator("#preview .grsmd-table-tab").click();
  await caretBehind(page, "| A | B");
  const source = await editor(page).inputValue();
  for (const reached of ["cd", "gh"]) {
    await page.keyboard.press(`${PRIMARY}+Enter`);
    await expect.poll(async () => (await aroundCaret(page))[0].endsWith(reached)).toBe(true);
  }
  await expect(editor(page)).toHaveValue(source);
  await page.keyboard.press(`${PRIMARY}+Enter`);
  await expect(editor(page)).toHaveCount(0);
  await expect(page.locator("#preview table tr")).toHaveCount(3);
});

for (const [name, keys] of [["Enter", "Enter"], ["Shift+Enter", "Shift+Enter"]]) {
  test(`INV-71 (1-g) should keep the formats of a paragraph when ${name} is pressed right behind the color tag it starts with`, async ({ page }) => {
    const source = '<span style="color: #CF222E">red</span> and **bold**';
    await openAt(page, `${source}\n`, (p) => p.locator("#preview p"), "#CF222E\">");
    await page.keyboard.press(keys);
    await page.keyboard.type("x");
    await expect(editor(page)).toHaveValue(`\n${source.replace(">red", ">xred")}`);
    await page.keyboard.press("Escape");
    await expect(page.locator("#preview p strong")).toHaveText("bold");
    await expect(page.locator("#preview p")).toHaveText("xred and bold");
  });
}
