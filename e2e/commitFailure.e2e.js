import { test, expect, renderMarkdown, settled } from "./fixtures.js";

// Spec: INV-30, INV-45, INV-21, 11-c, 11-l.
// Why: Only a real browser decides whether an input into #editor can be stopped, and where the text goes in when the page wrote the field just before.

const DOC = "# Title\n\nFirst para.\n\nSecond para.\n";
const MORE = DOC.replace("First para.", "First para. More");
const blockEditor = (page) => page.locator("#preview textarea.md-block-editor");
const topEditor = (page) => page.locator("#editor");

async function openChangedBlock(page) {
  await page.goto("/");
  await renderMarkdown(page, DOC);
  await page.locator("#editBtn").click();
  await settled(page);
  await page.locator("#preview p", { hasText: "First para." }).click();
  await expect(blockEditor(page)).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.type(" More");
}

/** Summary: The function shall make every commit of a block fail, as by a mistake in the program, until the function it returns is called. */
async function breakCommits(page) {
  await page.evaluate(() => {
    window.realMark = performance.mark;
    performance.mark = () => {
      throw new Error("the commit fails in this test");
    };
  });
  return () => page.evaluate(() => (performance.mark = window.realMark));
}

const caretAt = (page, index) => topEditor(page).evaluate((el, at) => el.setSelectionRange(at, at), index);

test("INV-30 should commit the open block first and keep both texts when the user goes into #editor and types", async ({ page }) => {
  await openChangedBlock(page);
  await topEditor(page).focus();
  await expect(topEditor(page)).toHaveValue(MORE);
  await caretAt(page, 0);
  await page.keyboard.type("New.\n\n");
  await expect(topEditor(page)).toHaveValue(`New.\n\n${MORE}`);
  await page.locator("#renderLight").click();
  await expect(page.locator("#preview p")).toHaveText(["New.", "First para. More", "Second para."]);
});

test.describe("a commit that fails", () => {
  // Why: The page tells the browser of the error that the test makes.
  test.use({ allowPageProblems: { texts: [/^pageerror: the commit fails in this test$/] } });

  test("INV-21 should stop what the user types into #editor and give the focus back to the open block while its commit fails, and commit it on Esc afterwards", async ({ page }) => {
    await openChangedBlock(page);
    const repair = await breakCommits(page);
    await topEditor(page).focus();
    await page.keyboard.type("X");
    await expect(blockEditor(page)).toBeFocused();
    await expect(blockEditor(page)).toHaveValue("First para. More");
    await expect(topEditor(page)).toHaveValue(DOC);
    await repair();
    await page.keyboard.press("Escape");
    await expect(blockEditor(page)).toHaveCount(0);
    await expect(topEditor(page)).toHaveValue(MORE);
  });

  test("INV-45 should commit the open block and then put the typed text in at the caret when only the commit at the focus failed", async ({ page }) => {
    await openChangedBlock(page);
    const repair = await breakCommits(page);
    await topEditor(page).focus();
    await repair();
    await caretAt(page, 0);
    await page.keyboard.type("XY");
    await expect(blockEditor(page)).toHaveCount(0);
    await expect(topEditor(page)).toHaveValue(`XY${MORE}`);
  });

  for (const [name, key, place, before, after] of [
    ["a letter behind the block", "X", MORE.length - 1 - " More".length, "para.\n", "para.X\n"],
    ["Enter", "Enter", 0, "# Title", "\n# Title"],
    ["Backspace", "Backspace", 1, "# Title", " Title"],
    ["Delete", "Delete", 0, "# Title", " Title"],
  ]) {
    test(`INV-30 should do ${name} at the caret when only the commit at the focus failed`, async ({ page }) => {
      await openChangedBlock(page);
      const repair = await breakCommits(page);
      await topEditor(page).focus();
      await repair();
      await caretAt(page, place);
      await page.keyboard.press(key);
      await expect(blockEditor(page)).toHaveCount(0);
      const at = MORE.lastIndexOf(before);
      await expect(topEditor(page)).toHaveValue(MORE.slice(0, at) + after + MORE.slice(at + before.length));
    });
  }

  for (const key of ["ControlOrMeta+Backspace", "ControlOrMeta+Delete"]) {
    // Why: WebKit crashed the page here, and the whole unsaved document was gone.
    test(`INV-21 should keep the page and the committed text when only the commit at the focus failed and the user presses ${key}`, async ({ page }) => {
      await openChangedBlock(page);
      const repair = await breakCommits(page);
      await topEditor(page).focus();
      await repair();
      await caretAt(page, 7);
      await page.keyboard.press(key);
      await expect(blockEditor(page)).toHaveCount(0);
      await expect(topEditor(page)).toHaveValue(MORE);
      await page.keyboard.type("X");
      await expect(topEditor(page)).toHaveValue(MORE.replace("# Title", "# TitleX"));
    });
  }

  test("INV-21 should lead the text of an IME away from #editor into the open block while its commit fails", async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "IME composition is driven through the Chromium DevTools protocol");
    await openChangedBlock(page);
    await breakCommits(page);
    await topEditor(page).focus();
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.imeSetComposition", { text: "\u3042", selectionStart: 1, selectionEnd: 1 });
    await expect(topEditor(page)).toHaveValue(DOC);
    await expect(blockEditor(page)).toBeFocused();
    // Why: The composition cannot be stopped, and Chromium puts it where the focus is by then.
    await expect(blockEditor(page)).toHaveValue("First para. More\u3042");
  });
});
