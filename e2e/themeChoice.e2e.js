import { test, expect, dropFile } from "./fixtures.js";
import { pausedServer, BEFORE_LIBRARIES } from "./pausedServer.js";

// Spec: 11-m, SC-08, INV-12.
// Summary: The page and its diagrams shall show one theme, the one asked for last, also when a file arrives after that.

const DARK = /\bdark\b/;

/** Why: The time a file takes is made by the test: a read waits until window.__release() after window.__hold(). */
function slowFiles() {
  let gate = null;
  window.__hold = () => {
    gate = new Promise((resolve) => (window.__release = resolve));
  };
  const read = File.prototype.arrayBuffer;
  File.prototype.arrayBuffer = async function () {
    window.__reads = (window.__reads ?? 0) + 1;
    await gate;
    return read.call(this);
  };
  DataTransferItem.prototype.getAsFileSystemHandle = async function () {
    const file = this.getAsFile();
    return { kind: "file", name: file.name, getFile: async () => file, queryPermission: async () => "granted", requestPermission: async () => "granted" };
  };
}

/** Summary: The function shall press a key while the read that start begins still waits, and let the read end. */
async function pressDuringRead(page, start, key) {
  const before = await page.evaluate(() => {
    window.__hold();
    return window.__reads ?? 0;
  });
  await start();
  await expect.poll(() => page.evaluate(() => window.__reads ?? 0)).toBe(before + 1);
  await page.keyboard.press(key);
  await page.evaluate(() => window.__release());
}

const dropText = (page, name, text) => dropFile(page, { name, text, type: name.endsWith(".md") ? "text/markdown" : "" });

test.describe("the OS color scheme is dark", () => {
  test.use({ colorScheme: "dark" });

  test("INV-12, 11-m should give a diagram inserted into an empty document the dark colors of the page", async ({ page }) => {
    await page.goto("/");
    await page.locator("#editBtn").click();
    await expect(page.locator("textarea.md-block-editor")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("textarea.md-block-editor")).toHaveCount(0);
    await page.locator("#paletteMermaid").click();
    await page.locator("#paletteMermaidMenu button").first().click();
    await expect(page.locator("textarea.md-block-editor")).toBeVisible();
    await page.keyboard.press("Escape");
    const node = page.locator("#preview .mermaid svg .node rect").first();
    await expect(node).toBeVisible();
    await expect(page.locator("body")).toHaveClass(DARK);
    // Why: These are mermaid's own colors of a node: #23254a in its dark theme, #f0f1fe in its light one
    await expect(node).toHaveCSS("fill", "rgb(35, 37, 74)");
  });

  test("11-m should open a dropped .md file light when l is pressed while it is read", async ({ page }) => {
    await page.addInitScript(slowFiles);
    await page.goto("/");
    await pressDuringRead(page, () => dropText(page, "new.md", "# New\n"), "l");
    await expect(page.locator("#preview h1")).toHaveText("New");
    await expect(page.locator("body")).not.toHaveClass(DARK);
  });

  test("INV-13, INV-21 (16), 11-m should stay in the initial state in the theme of the system when [Clear] comes after l, both while a dropped file is read", async ({ page }) => {
    await page.addInitScript(slowFiles);
    await page.goto("/");
    await dropText(page, "a.md", "# Before\n");
    await expect(page.locator("#preview h1")).toHaveText("Before");
    await pressDuringRead(page, async () => {
      await dropText(page, "new.md", "# New\n");
      await page.keyboard.press("l");
      await expect(page.locator("body")).not.toHaveClass(DARK);
    }, "c");
    // Why: The dropped file could only open after its read, so there is time for that.
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 500)));
    await expect(page.locator("body")).toHaveClass(/\bview-unrendered\b/);
    await expect(page.locator("#affordanceText")).toContainText("Get started:");
    await expect(page.locator("body")).toHaveClass(DARK);
  });
});

test.describe("the OS color scheme is light", () => {
  test.use({ colorScheme: "light" });

  test("11-m should open a dropped code file light when l is pressed while it is read, and dark without a key (FS-06)", async ({ page }) => {
    await page.addInitScript(slowFiles);
    await page.goto("/");
    await dropText(page, "first.py", "a = 1\n");
    await expect(page.locator("#codeViewBody")).toContainText("a = 1");
    await expect(page.locator("body")).toHaveClass(DARK);
    await pressDuringRead(page, () => dropText(page, "second.py", "b = 2\n"), "l");
    await expect(page.locator("#codeViewBody")).toContainText("b = 2");
    await expect(page.locator("body")).not.toHaveClass(DARK);
  });

  test("11-m should keep the view light when l is pressed while [Reload] reads the code file", async ({ page }) => {
    await page.addInitScript(slowFiles);
    await page.goto("/");
    await dropText(page, "a.py", "a = 1\n");
    await expect(page.locator("#codeViewBody")).toContainText("a = 1");
    await page.evaluate(() => (document.querySelector("#codeViewBody").dataset.old = "1"));
    await pressDuringRead(page, () => page.locator("#reloadBtn").click(), "l");
    await expect(page.locator("#codeViewBody:not([data-old])")).toContainText("a = 1");
    await expect(page.locator("body")).not.toHaveClass(DARK);
  });

  test("11-m should keep the document dark when d is pressed while [Reload] reads the .md file", async ({ page }) => {
    await page.addInitScript(slowFiles);
    await page.goto("/");
    await dropText(page, "a.md", "# Read\n");
    await expect(page.locator("#preview h1")).toHaveText("Read");
    await pressDuringRead(page, () => page.locator("#reloadBtn").click(), "d");
    await expect(page.locator("body")).toHaveClass(DARK);
    // Why: The theme may change only when the reload ends, so its end is waited for.
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 500)));
    await expect(page.locator("body")).toHaveClass(DARK);
  });

  test("11-m should show the view light when l is pressed while a code file waits for highlight.js", async ({ page, extraOrigins }) => {
    const server = await pausedServer(BEFORE_LIBRARIES);
    extraOrigins.allow(server.origin);
    try {
      await page.goto(server.url, { waitUntil: "commit" });
      await expect(page.locator("#newTabBtn")).toBeVisible();
      await dropText(page, "a.py", "a = 1\n");
      await expect(page.locator("body")).toHaveClass(DARK);
      await page.keyboard.press("l");
      await expect(page.locator("body")).not.toHaveClass(DARK);
      server.resume();
      await expect(page.locator("#codeViewBody")).toContainText("a = 1");
      await expect(page.locator("body")).not.toHaveClass(DARK);
    } finally {
      await server.close();
    }
  });
});
