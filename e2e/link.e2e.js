import { test, expect, renderMarkdown } from "./fixtures.js";

// Spec: INV-69, PRT-X18.
// Why: A stand-in for navigator.clipboard serves the palette's Paste link, so no permission prompt is needed.
// Why: The fixtures fail a test on any request that leaves the local server, so each test also shows that nothing is fetched.

const DOC = ["# Links", "", "See the example here.", "", "| Name | Note |", "| --- | --- |", "| Yamada | x |", ""].join("\n");

async function openEditMode(page) {
  await page.goto("/");
  await renderMarkdown(page, DOC);
  await page.locator("#editBtn").click();
  await expect(page.locator("#paletteSave")).toBeVisible();
}

/** Summary: The function shall dispatch a paste on the focused element, as the browser does for Ctrl+V, and return whether the app took it over. */
async function pasteText(page, plain, html = "") {
  return page.evaluate(
    ({ plain, html }) => {
      const data = new DataTransfer();
      data.setData("text/plain", plain);
      if (html) data.setData("text/html", html);
      const e = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(e, "clipboardData", { value: data });
      document.activeElement.dispatchEvent(e);
      return e.defaultPrevented;
    },
    { plain, html },
  );
}

const paragraph = (page) => page.locator("#preview .md-block p", { hasText: "See the example" });
const editor = (page) => page.locator("#preview textarea.md-block-editor");
const cell = (page, r, c) => page.locator("#preview table").first().locator("tr").nth(r).locator("th, td").nth(c);

test("INV-69 should make a link of the selected text at Ctrl+V with a URL, leave a paste that is no link to the browser, and take the link back with the browser's Undo", async ({ page }) => {
  await openEditMode(page);
  await paragraph(page).click();
  await expect(editor(page)).toBeFocused();
  await editor(page).evaluate((ta) => {
    const at = ta.value.indexOf("example");
    ta.setSelectionRange(at, at + "example".length);
  });
  // Why: The paste is the action itself, so it runs once.
  expect(await pasteText(page, "https://example.com/a(b", '<img src="https://evil.example/x.png">')).toBe(true);
  await expect(editor(page)).toHaveValue("See the [example](<https://example.com/a(b>) here.");
  // Why: Without a URL in the clipboard the paste is the browser's own (INV-69 (ii)).
  await editor(page).evaluate((ta) => ta.setSelectionRange(0, 3));
  // Why: The paste is the action itself, so it runs once.
  expect(await pasteText(page, "plain")).toBe(false);
  // Why: When the selected text is a URL itself, the paste is the browser's own too (ruling Q6).
  await editor(page).evaluate((ta) => {
    const at = ta.value.indexOf("https://");
    ta.setSelectionRange(at, ta.value.indexOf(">)"));
  });
  // Why: The paste is the action itself, so it runs once.
  expect(await pasteText(page, "https://other.example/")).toBe(false);
  // Why: A control character makes the clipboard's text no URL (INV-69), so the paste is the browser's own.
  await editor(page).evaluate((ta) => ta.setSelectionRange(0, 3));
  // Why: The paste is the action itself, so it runs once.
  expect(await pasteText(page, "https://x.example/\u0007a")).toBe(false);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(editor(page)).toHaveValue("See the example here.");
  await page.locator("#preview h1").click(); // Why: The click outside the editor commits the block.
  await expect(page.locator("#editor")).toHaveValue(/See the example here\./);
});

test("INV-69 should draw the link in the cell, and write it with \\| for a pipe in the URL, for a paste in a cell", async ({ page }) => {
  await openEditMode(page);
  await cell(page, 1, 0).click();
  await expect(cell(page, 1, 0)).toHaveClass(/grsmd-cell-editing/);
  await cell(page, 1, 0).evaluate((td) => {
    const range = document.createRange();
    range.selectNodeContents(td);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(range);
  });
  // Why: The paste is the action itself, so it runs once.
  expect(await pasteText(page, "https://x.example/p|q")).toBe(true);
  await expect(cell(page, 1, 0).locator("a")).toHaveText("Yamada");
  await page.keyboard.press("Tab");
  await expect(page.locator("#editor")).toHaveValue(/\| \[Yamada\]\(https:\/\/x\.example\/p\\\|q\) \| x +\|/);
  await expect(page.locator("#preview table tr").nth(1).locator("td")).toHaveCount(2);
});

test("INV-69 should read the clipboard when the Paste link button is pressed, take the link text from its HTML, and load nothing", async ({ page }) => {
  await page.addInitScript(() => {
    const types = {
      "text/plain": "https://example.com/",
      "text/html": '<img src="https://evil.example/x.png"><a href="https://example.com/">Example site</a>',
    };
    window.__e2eClipboardReads = 0;
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        read: async () => {
          window.__e2eClipboardReads++;
          return [{ types: Object.keys(types), getType: async (t) => new Blob([types[t]], { type: t }) }];
        },
      },
    });
  });
  await openEditMode(page);
  await paragraph(page).click();
  await editor(page).evaluate((ta) => ta.setSelectionRange(0, 0));
  await page.locator("#paletteFormat").click();
  await page.locator('button[aria-label="Paste copied link"]').click();
  await expect(editor(page)).toHaveValue("[Example site](https://example.com/)See the example here.");
  await expect.poll(() => page.evaluate(() => window.__e2eClipboardReads)).toBe(1);
  await expect.poll(() => editor(page).evaluate((ta) => ta.value.slice(ta.selectionStart, ta.selectionEnd))).toBe("Example site");
  await expect(page.locator("#paletteFormatMenu")).toBeVisible();
  await page.locator('button[aria-label="Remove link"]').click();
  await expect(editor(page)).toHaveValue("Example siteSee the example here.");
});
