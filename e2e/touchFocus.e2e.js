import { test, expect, renderMarkdown, settled, touchDevice, tapOn } from "./fixtures.js";

// Spec: INV-131.
// Why: The browser sends a tap's mousedown after the finger has left, at the same point of a page that has changed since, so only a real tap shows where the focus ends.

test.use(touchDevice({ width: 820, height: 1180 }));

const DOC = ["# Title", "First para with a word.", "| A | B |\n| --- | --- |\n| x | y |\n| p | q |", "Second para.", "<!-- a note -->", "```js\nconst a = 1;\n```", "- one\n- two", "$$\nx^2\n$$", "Last para.", ""].join("\n\n");
const LATE_EVENTS_MS = 450;

const blockEditor = (page) => page.locator("#preview textarea.md-block-editor");
const cellEditor = (page) => page.locator("#preview .grsmd-cell-editing");
const para = (page, text) => page.locator("#preview p", { hasText: text });

test.beforeEach(async ({ page, browserName }) => {
  await page.goto("/");
  await renderMarkdown(page, DOC);
  await settled(page);
  await tapOn(page, browserName, page.locator("#editBtn"));
  await expect(page.locator("body")).toHaveClass(/\bedit-mode\b/);
  await settled(page);
});

/** Summary: The function shall tap and wait until the browser's events after the tap have come. */
async function tapAndWait(page, browserName, target, position) {
  await tapOn(page, browserName, target, position);
  await page.waitForTimeout(LATE_EVENTS_MS); // Why: The browser sends its mouse events and the click after the tap, and nothing tells that all have come.
}

/** Summary: The function shall check that the open block editor has this source and the focus, and that a typed letter goes into it. */
async function expectTypingInBlock(page, source) {
  await expect(blockEditor(page)).toHaveValue(source);
  await expect(blockEditor(page)).toBeFocused();
  await page.keyboard.type("z");
  await expect(blockEditor(page)).toHaveValue(/z/);
}

async function expectTypingInCell(page) {
  await expect(cellEditor(page)).toBeFocused();
  await page.keyboard.type("zz");
  await expect(cellEditor(page)).toContainText("zz");
}

test("INV-131 should open a table's source with the focus in it at a tap on its Markdown tab", async ({ page, browserName }) => {
  await tapAndWait(page, browserName, page.locator(".grsmd-table-tab"));
  await expectTypingInBlock(page, /^\| A/);
});

test("INV-131 should open a table's source with the focus in it at a tap on its Markdown tab while another editor is open", async ({ page, browserName }) => {
  await tapAndWait(page, browserName, para(page, "First para"));
  await tapAndWait(page, browserName, page.locator(".grsmd-table-tab"));
  await expectTypingInBlock(page, /^\| A/);
});

test("INV-131 should open another block with the focus in it at a tap on it while one is edited", async ({ page, browserName }) => {
  await tapAndWait(page, browserName, page.locator("#preview pre"));
  await tapAndWait(page, browserName, para(page, "Last para"));
  await expectTypingInBlock(page, "Last para.");
});

for (const [name, target, source] of [
  ["a paragraph", (page) => para(page, "First para"), "First para with a word."],
  ["the band of a comment", (page) => page.locator("#preview > .md-block-hidden"), "<!-- a note -->"],
  ["a code block", (page) => page.locator("#preview pre"), /^```js/],
  ["a formula", (page) => page.locator("#preview .katex-display"), /^\$\$/],
]) {
  test(`INV-29, INV-131 should open ${name} with the focus in it at a tap`, async ({ page, browserName }) => {
    await tapAndWait(page, browserName, target(page));
    await expectTypingInBlock(page, source);
  });
}

test("INV-62, INV-131 should open a table's cell with the focus in it at a tap", async ({ page, browserName }) => {
  await tapAndWait(page, browserName, page.locator("#preview td", { hasText: "y" }));
  await expectTypingInCell(page);
});

test("INV-73, INV-131 should show the line of a gap at a tap on the gap, and open a new block with the focus in it at a tap on the line", async ({ page, browserName }) => {
  await tapOn(page, browserName, para(page, "Second para"), { x: 40, y: -6 });
  const line = page.locator(".grsmd-gap-insert");
  await expect(line).toBeVisible();
  await tapAndWait(page, browserName, line);
  await expectTypingInBlock(page, "");
});

for (const [name, buttons] of [
  ["Bold", ["#paletteBold"]],
  ["Format and an item of its menu", ["#paletteFormat", "#paletteFormatMenu button:not([aria-disabled=true])"]],
  ["the grip", ["#paletteGrip"]],
]) {
  test(`INV-36, INV-131 should leave the focus in the open editor at a tap on ${name} of the palette`, async ({ page, browserName }) => {
    await tapAndWait(page, browserName, para(page, "First para"));
    for (const button of buttons) await tapAndWait(page, browserName, page.locator(button).first());
    await expectTypingInBlock(page, /First para/);
  });
}

test("INV-36, INV-131 should end with the focus in a cell at a tap on Insert table, and on Insert row in a cell", async ({ page, browserName }) => {
  await tapAndWait(page, browserName, page.locator("#preview td", { hasText: "y" }));
  await tapAndWait(page, browserName, page.locator("#paletteTable"));
  await tapAndWait(page, browserName, page.locator("#paletteRow"));
  await expectTypingInCell(page);
  await page.keyboard.press("Escape");
  await tapAndWait(page, browserName, para(page, "First para"));
  const insertTable = page.locator("#paletteTableMenu").getByRole("button", { name: "Insert table", exact: true });
  await tapAndWait(page, browserName, insertTable);
  await expectTypingInCell(page);
});
