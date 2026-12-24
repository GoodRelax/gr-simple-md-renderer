import { test, expect, dropFile } from "./fixtures.js";

test("INV-18 should show the Markdown preview for a dropped .md file", async ({ page }) => {
  await page.goto("/");
  await dropFile(page, {
    name: "dropped.md",
    text: "# Dropped heading\n\nSome *text*.\n",
    type: "text/markdown",
  });

  await expect(page.locator("body")).toHaveClass(/\bview-markdown\b/);
  await expect(page.locator("#preview h1")).toHaveText("Dropped heading");
  await expect(page.locator("#preview em")).toHaveText("text");
});

test("SC-27, INV-85 should show the code view for a dropped text file that is no .md, with [Edit] on", async ({ page }) => {
  await page.goto("/");
  await dropFile(page, {
    name: "script.js",
    text: "function hello() {\n  return 'world';\n}\n",
    type: "text/javascript",
  });

  await expect(page.locator("body")).toHaveClass(/\bview-code\b/);
  await expect(page.locator("#fileInfo")).toContainText("script.js");
  await expect(page.locator("#preview")).toContainText("function hello()");
  await expect(page.locator("#editBtn")).toBeEnabled();
});

// Spec: 5.13.
// Why: Without the fix only Chromium fails this (see the known limit in load.e2e.js).
test("5.13 (1) should show the Markdown preview for a dropped .md file with 41 leading blank lines", async ({ page }) => {
  await page.goto("/");
  await dropFile(page, {
    name: "blank-lines.md",
    text: "\n".repeat(41) + "# Dropped heading\n\nSome *text*.\n",
    type: "text/markdown",
  });

  await expect(page.locator("body")).toHaveClass(/\bview-markdown\b/);
  await expect(page.locator("#preview h1")).toHaveText("Dropped heading");
});

// Spec: INV-18, 5.4.

/**
 * Summary: The function shall accept every alert and return the list that keeps the messages.
 * @param {import("@playwright/test").Page} page
 * @returns {string[]}
 */
function recordAlerts(page) {
  const messages = [];
  page.on("dialog", (dialog) => {
    messages.push(dialog.message());
    dialog.accept();
  });
  return messages;
}

/**
 * Summary: The function shall drop a file built from bytes onto the page.
 * Why: The File is made in the page, so nothing encodes the text on the way.
 * @param {import("@playwright/test").Page} page
 * @param {string} name
 * @param {number[]} bytes
 */
async function dropBytes(page, name, bytes) {
  const dataTransfer = await page.evaluateHandle(
    ({ name, bytes }) => {
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array(bytes)], name, { lastModified: Date.now() }));
      return dt;
    },
    { name, bytes },
  );
  await page.dispatchEvent("#preview", "dragover", { dataTransfer });
  await page.dispatchEvent("#preview", "drop", { dataTransfer });
}

const NOT_ALLOWED = "GRSMD can't open this type of file. It opens only known text file types.";
const BINARY = "GRSMD can only open text files.";

test("AT-FT-14 (INV-18) should refuse a file of no listed type (.png, .xyz) with an alert, and keep the start screen (AQ1, D29)", async ({ page }) => {
  await page.goto("/");
  const alerts = recordAlerts(page);
  await dropFile(page, { name: "image.png", text: "not really an image", type: "image/png" });
  await expect.poll(() => alerts).toEqual([NOT_ALLOWED]);
  await dropFile(page, { name: "notes.xyz", text: "plain text\n" });
  await expect.poll(() => alerts).toEqual([NOT_ALLOWED, NOT_ALLOWED]);
  await expect(page.locator("body")).toHaveClass(/\bview-unrendered\b/);
  await expect(page.locator("#affordanceText")).toContainText("Get started:");
});

test("AT-FT-15 (INV-18) should open .markdown in the Markdown preview, and LICENSE in the code view (AQ9)", async ({ page }) => {
  await page.goto("/");
  const alerts = recordAlerts(page);
  await dropFile(page, { name: "notes.markdown", text: "# Notes heading\n" });
  await expect(page.locator("body")).toHaveClass(/\bview-markdown\b/);
  await expect(page.locator("#preview h1")).toHaveText("Notes heading");
  await dropFile(page, { name: "LICENSE", text: "MIT License\n\nCopyright (c) someone\n" });
  await expect(page.locator("body")).toHaveClass(/\bview-code\b/);
  await expect(page.locator("#fileInfo")).toContainText("LICENSE");
  await expect(page.locator("#codeViewBody")).toContainText("MIT License");
  expect(alerts).toEqual([]);
});

test("AT-FT-16 (INV-18) should refuse a text that holds U+0000 after decoding, before the open dialog (.py, Shift_JIS) and for a .md, and change nothing (AQ11)", async ({ page }) => {
  await page.goto("/");
  const alerts = recordAlerts(page);
  // Why: These bytes are not valid UTF-8, so the open dialog would ask, and their Shift_JIS text holds U+0000.
  await dropBytes(page, "old.py", [0x23, 0x20, 0x82, 0xa0, 0x00, 0x0d, 0x0a]);
  await expect.poll(() => alerts).toEqual([BINARY]);
  await expect(page.locator("#codeOpenModal")).toBeHidden();
  await dropFile(page, { name: "nul.md", text: "# Title\n\u0000\n" });
  await expect.poll(() => alerts).toEqual([BINARY, BINARY]);
  await expect(page.locator("body")).toHaveClass(/\bview-unrendered\b/);
  await expect(page.locator("#affordanceText")).toContainText("Get started:");
});

test("INV-21 (17) should let the user drag a selected word to another place in the top box, and keep the start screen", async ({ page }) => {
  await page.goto("/");
  const editor = page.locator("#editor");
  await editor.fill("first second third");
  await editor.evaluate((box) => {
    box.focus();
    box.setSelectionRange(0, 6);
  });
  const box = await editor.boundingBox();
  const lineY = box.y + 14;
  await page.mouse.move(box.x + 25, lineY);
  await page.mouse.down();
  await page.mouse.move(box.x + 60, lineY, { steps: 5 });
  await page.mouse.move(box.x + box.width - 60, lineY, { steps: 10 });
  await page.mouse.up();
  await expect(editor).toHaveValue(/^second third ?first ?$/);
  await expect(page.locator("body")).toHaveClass(/\bview-unrendered\b/);
});
