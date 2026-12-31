import { test, expect, dropFile, renderMarkdown } from "./fixtures.js";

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

test("INV-21 (18-e) should not ask about the text of a saved document after a reload of the page, and keep text typed right after it", async ({ page }) => {
  // Why: Firefox puts the text of a form field back after a reload, unless the field says autocomplete="off".
  const dialogs = [];
  page.on("dialog", async (dialog) => {
    dialogs.push([dialog.type(), dialog.message()]);
    await dialog.accept();
  });
  await page.goto("/");
  await dropFile(page, { name: "a.md", text: "# A\n" });
  await expect(page.locator("#preview h1")).toHaveText("A");
  await page.reload();
  await expect(page.locator("body")).toHaveClass(/\bview-unrendered\b/);
  await dropFile(page, { name: "b.md", text: "# B\n" });
  await expect(page.locator("#preview h1")).toHaveText("B");
  expect(dialogs).toEqual([]);

  await page.reload({ waitUntil: "commit" });
  await page.locator("#editor").click();
  await page.keyboard.type("# Typed");
  await page.waitForLoadState("load");
  await expect(page.locator("#editor")).toHaveValue("# Typed");
  await page.locator("#renderLight").click();
  await expect(page.locator("#preview h1")).toHaveText("Typed");
  expect(dialogs).toEqual([]);
});

const LEAVINGS = [
  ["a reload", (page) => page.reload()],
  ["another page and Back", async (page) => {
    await page.goto("about:blank");
    await page.goBack();
  }],
];
for (const [way, leave] of LEAVINGS) {
  test(`INV-21 (18-e) should show an empty box after ${way} when it held the text of a saved document, and ask nothing`, async ({ page }) => {
    const dialogs = [];
    page.on("dialog", async (dialog) => {
      dialogs.push(dialog.message());
      await dialog.accept();
    });
    await page.goto("/");
    await page.locator("#editor").click();
    await page.keyboard.type("typed before");
    await dropFile(page, { name: "a.md", text: "# A\n" });
    await expect(page.locator("#preview h1")).toHaveText("A");
    expect(dialogs).toHaveLength(1);
    await leave(page);
    await page.waitForLoadState("load");
    await expect(page.locator("body")).toHaveClass(/\bview-unrendered\b/);
    await page.waitForTimeout(300); // Why: Chromium puts the texts of the fields back after the page is loaded, and tells nobody.
    await expect(page.locator("#editor")).toHaveValue("");
    await dropFile(page, { name: "b.md", text: "# B\n" });
    await expect(page.locator("#preview h1")).toHaveText("B");
    expect(dialogs).toHaveLength(1);
  });
}

for (const [what, file, open] of [
  ["a block", { name: "a.md", text: "# Title\n\nThe SECRET word.\n" }, (page) => page.locator("#preview p").click()],
  ["code", { name: "a.js", text: "const SECRET = 1;\n" }, (page) => page.locator(".code-edit-input").click()],
]) {
  test(`INV-21 (18-e) should bring the text of the open editor of ${what} back into no field after another page and Back`, async ({ page }) => {
    page.on("dialog", (dialog) => dialog.accept());
    // Why: WebKit puts the texts back while it reads the page, and the core writes into one of the fields later.
    await page.addInitScript(() => {
      window.textsWhileRead = "";
      new MutationObserver(() => {
        for (const field of document.querySelectorAll("textarea, input")) window.textsWhileRead += `${field.value}|`;
      }).observe(document, { childList: true, subtree: true });
    });
    await page.goto("/");
    await dropFile(page, file);
    // Why: An edit that is asked for while the file is still read starts an empty document, and the file is dropped for it (INV-21 (16-a)).
    await expect(page.locator("#preview")).toContainText("SECRET");
    await page.locator("#editBtn").click();
    await open(page);
    await page.keyboard.type("SECRET typed");
    await expect(page.locator(".md-block-editor, .code-edit-input")).toHaveValue(/SECRET typed/);
    await page.goto("about:blank");
    await page.goBack();
    await expect(page.locator("body")).toHaveClass(/\bview-unrendered\b/);
    await page.waitForTimeout(300); // Why: Chromium puts them back after the page is loaded.
    expect(await page.evaluate(() => window.textsWhileRead)).not.toContain("SECRET");
    expect(await page.locator("textarea, input").evaluateAll((fields) => fields.map((field) => field.value).join("|"))).not.toContain("SECRET");
  });
}

test.describe("text typed in the initial state that is not a document yet", () => {
  const TYPED = "# Typed by hand";
  const dialogs = [];
  let isAccepted = false;

  test.beforeEach(async ({ page }) => {
    dialogs.length = 0;
    isAccepted = false;
    page.on("dialog", async (dialog) => {
      dialogs.push([dialog.type(), dialog.message()]);
      await (isAccepted || dialog.type() === "beforeunload" ? dialog.accept() : dialog.dismiss());
    });
    await page.goto("/");
    await page.locator("#editor").click();
    await page.keyboard.type(TYPED);
  });

  test("INV-21 (18) should ask before a dropped file or [Clear] takes the place of the text, and keep it on Cancel", async ({ page }) => {
    const question = ["confirm", "You have unsaved changes. Discard them?"];
    await dropFile(page, { name: "new.md", text: "# New\n" });
    await expect.poll(() => dialogs).toEqual([question]);
    await page.locator("#clearBtn").click();
    await expect.poll(() => dialogs).toEqual([question, question]);
    await expect(page.locator("#editor")).toHaveValue(TYPED);
    await expect(page.locator("body")).toHaveClass(/\bview-unrendered\b/);
    isAccepted = true;
    await page.locator("#clearBtn").click();
    await expect(page.locator("#editor")).toHaveValue("");
    await dropFile(page, { name: "new.md", text: "# New\n" });
    await expect(page.locator("#preview h1")).toHaveText("New");
    expect(dialogs).toHaveLength(3);
  });

  for (const [way, leave] of LEAVINGS) {
    test(`INV-22 (2), INV-21 (18-e) should make the browser ask before ${way}, and the box is empty after it`, async ({ page }) => {
      await leave(page);
      expect(dialogs.map(([type]) => type)).toEqual(["beforeunload"]);
      await expect(page.locator("body")).toHaveClass(/\bview-unrendered\b/);
      await page.waitForTimeout(300); // Why: Chromium puts the texts of the fields back after the page is loaded, and tells nobody.
      await expect(page.locator("#editor")).toHaveValue("");
    });
  }

  test("INV-22 (1) should make the browser ask also about a text typed into the box after a file was opened", async ({ page }) => {
    isAccepted = true;
    await dropFile(page, { name: "new.md", text: "# New\n" });
    await expect(page.locator("#preview h1")).toHaveText("New");
    await page.locator("#editor").click();
    await page.keyboard.type("more");
    await page.goto("about:blank");
    expect(dialogs.map(([type]) => type)).toEqual(["confirm", "beforeunload"]);
  });
});

test.describe("a document that no file holds yet", () => {
  const TEXT = "# Not in a file\n\nHello.\n";
  const QUESTION = ["confirm", "You have unsaved changes. Discard them?"];
  const dialogs = [];
  let isAccepted = false;

  test.beforeEach(async ({ page }) => {
    dialogs.length = 0;
    isAccepted = false;
    page.on("dialog", async (dialog) => {
      dialogs.push([dialog.type(), dialog.message()]);
      await (isAccepted || dialog.type() === "beforeunload" ? dialog.accept() : dialog.dismiss());
    });
    await page.goto("/");
    await renderMarkdown(page, TEXT);
    await expect(page.locator("#preview h1")).toHaveText("Not in a file");
  });

  test("INV-21 (19) should ask before a dropped file or [Clear] takes its place, and keep it on Cancel", async ({ page }) => {
    await dropFile(page, { name: "new.md", text: "# New\n" });
    await expect.poll(() => dialogs).toEqual([QUESTION]);
    await dropFile(page, { name: "new.py", text: "a = 1\n" });
    await expect.poll(() => dialogs).toEqual([QUESTION, QUESTION]);
    await page.locator("#clearBtn").click();
    await expect.poll(() => dialogs).toEqual([QUESTION, QUESTION, QUESTION]);
    await expect(page.locator("#preview h1")).toHaveText("Not in a file");
    await expect(page.locator("#editor")).toHaveValue(TEXT);

    isAccepted = true;
    await dropFile(page, { name: "new.md", text: "# New\n" });
    await expect(page.locator("#preview h1")).toHaveText("New");
    await page.locator("#clearBtn").click();
    await expect(page.locator("body")).toHaveClass(/\bview-unrendered\b/);
    expect(dialogs).toHaveLength(4);
  });

  test("INV-21 (19) should still ask after a change of a block was taken back, when the mark is down", async ({ page }) => {
    await page.locator("#editBtn").click();
    await expect(page.locator("#paletteStatus")).toHaveText("untitled.md - not saved");
    await page.locator("#preview p").click();
    await page.keyboard.type("More. ");
    await page.keyboard.press("Escape");
    await expect(page.locator("#paletteStatus")).toHaveText("untitled.md * unsaved");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(page.locator("#paletteStatus")).toHaveText("untitled.md - not saved");
    await dropFile(page, { name: "new.md", text: "# New\n" });
    await expect.poll(() => dialogs).toEqual([QUESTION]);
  });

  for (const [way, leave] of LEAVINGS) {
    test(`INV-22 (3) should make the browser ask before ${way}`, async ({ page }) => {
      await leave(page);
      expect(dialogs.map(([type]) => type)).toEqual(["beforeunload"]);
    });
  }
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

test("AT-FT-14 (INV-18) should refuse a file of no listed type (.png, .xyz) with an alert, and keep the initial state (AQ1, D29)", async ({ page }) => {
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

/**
 * Summary: The function shall drag with the mouse from one point of the page to another.
 * @param {import("@playwright/test").Page} page
 * @param {{ x: number, y: number }} from
 * @param {{ x: number, y: number }} to
 */
async function dragMouse(page, from, to) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 35, from.y, { steps: 5 });
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await page.mouse.up();
}

/**
 * Summary: The function shall select the first word of a text field and drag it to the right end of the first line, there or in another field.
 * @param {import("@playwright/test").Page} page
 * @param {import("@playwright/test").Locator} field
 * @param {import("@playwright/test").Locator} target
 */
async function dragFirstWord(page, field, target = field) {
  const text = await field.evaluate((box) => {
    box.focus();
    box.setSelectionRange(0, 6);
    const style = getComputedStyle(box);
    return { left: Number.parseFloat(style.paddingLeft), top: Number.parseFloat(style.paddingTop) };
  });
  const box = await field.boundingBox();
  const end = await target.boundingBox();
  const down = text.top + 8;
  await dragMouse(page, { x: box.x + text.left + 15, y: box.y + down }, { x: end.x + end.width - 60, y: end.y + down });
}

const MOVED = /^second third ?first ?\n?$/;

test("INV-21 (17) should let the user drag a selected word to another place in the top box, and keep the initial state", async ({ page }) => {
  await page.goto("/");
  const editor = page.locator("#editor");
  await editor.fill("first second third");
  await dragFirstWord(page, editor);
  await expect(editor).toHaveValue(MOVED);
  await expect(page.locator("body")).toHaveClass(/\bview-unrendered\b/);
});

test("INV-21 (17) should let the user drag a selected word in the code editor, and take it back with one Undo", async ({ page }) => {
  await page.goto("/");
  await dropFile(page, { name: "words.js", text: "first second third\n" });
  await expect(page.locator("body")).toHaveClass(/\bview-code\b/);
  await page.locator("#editBtn").click();
  const input = page.locator("textarea.code-edit-input");
  await dragFirstWord(page, input);
  await expect(input).toHaveValue(MOVED);
  // Why: The layer of the colors holds a line feed after each line, also after the empty last one, so it holds one more than the field.
  await expect.poll(async () => (await page.locator(".code-edit-layer").textContent()) === `${await input.inputValue()}\n`).toBe(true);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(input).toHaveValue("first second third\n");
});

test("INV-21 (17) should let the user drag a selected word in the block editor, and take it back with one Undo", async ({ page }) => {
  await page.goto("/");
  await renderMarkdown(page, "first second third\n\nother words\n");
  await page.locator("#editBtn").click();
  await page.locator("#preview p").first().click();
  const input = page.locator("textarea.md-block-editor");
  await dragFirstWord(page, input);
  await expect(input).toHaveValue(MOVED);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(input).toHaveValue("first second third");
});

test("INV-21 (17) should change nothing when the user drags a word from the block editor to the top box", async ({ page }) => {
  await page.goto("/");
  await renderMarkdown(page, "first second third\n\nother words\n");
  await page.locator("#editBtn").click();
  await page.locator("#preview p").first().click();
  const input = page.locator("textarea.md-block-editor");
  await dragFirstWord(page, input, page.locator("#editor"));
  await page.locator("#renderLight").click();
  await expect(page.locator("#preview")).toHaveText(/^\s*first second third\s*other words\s*$/);
  await expect(page.locator("#editor")).toHaveValue("first second third\n\nother words\n");
});

for (const target of ["#replaceInput", "#preview h1"]) {
  test(`INV-21 (17) should keep the page and the document when a link is dropped on ${target}, which takes no text`, async ({ page, baseURL }) => {
    await page.goto("/");
    await renderMarkdown(page, `# Head\n\n[a link to drag here](${baseURL}/?left=1)\n`);
    await page.locator("#findBtn").click();
    const field = page.locator("#replaceInput");
    await expect(field).toBeDisabled();
    await page.evaluate(() => {
      window.__drag = { started: 0, leftToBrowser: 0 };
      window.addEventListener("dragstart", () => window.__drag.started++);
      window.addEventListener("drop", (event) => {
        if (!event.defaultPrevented) window.__drag.leftToBrowser++;
      });
    });
    const [from, to] = await Promise.all([page.locator("#preview a").first(), page.locator(target)].map((place) => place.boundingBox()));
    await dragMouse(page, { x: from.x + 20, y: from.y + from.height / 2 }, { x: to.x + 20, y: to.y + to.height / 2 });
    // Why: WebKit and Firefox send no drop to a disabled field, so the test uses the page after the drag instead of waiting for one. A new page would hold no __drag and no document to search.
    await page.locator("#findInput").fill("Head");
    await expect(page.locator("#findCount")).toHaveText("1 / 1");
    await expect.poll(() => page.evaluate(() => window.__drag)).toEqual({ started: 1, leftToBrowser: 0 });
    await expect(field).toHaveValue("");
    await expect(page.locator("#preview h1")).toHaveText("Head");
    await expect(page).not.toHaveURL(/left=1/);
  });
}
