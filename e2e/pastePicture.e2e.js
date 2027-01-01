import { test, expect, renderMarkdown, dropFile, saveAsMarkdown } from "./fixtures.js";

// Spec: INV-151.
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const URL = `data:image/png;base64,${PNG}`;
const DEFINITION = `[image-1]: ${URL}`;
const MULTILINE_DEFINITION = `[image-1]:\n  <${URL}>`;
const GUIDANCE = "Open a Markdown block to paste a picture.";
const EDITOR = "#preview textarea.md-block-editor";
const IMAGE = "#preview img";

async function openEditing(page, text = "# Title\n\nPicture here") {
  await page.goto("/");
  await renderMarkdown(page, text);
  await page.locator("#editBtn").click();
  await expect(page.locator("#paletteSaveAs")).toBeVisible();
}

async function openParagraph(page, text = "Picture here") {
  await page.locator("#preview p", { hasText: text }).click();
  const editor = page.locator(EDITOR);
  await expect(editor).toBeFocused();
  return editor;
}

function pastePicture(target, { text = "", png = PNG, sizeBytes = 0 } = {}) {
  return target.evaluate((element, { text, png, sizeBytes }) => {
    const decoded = Uint8Array.from(atob(png), (char) => char.charCodeAt(0));
    const bytes = new Uint8Array(Math.max(sizeBytes, decoded.length));
    bytes.set(decoded);
    const transfer = new DataTransfer();
    transfer.items.add(new File([bytes], "screenshot.png", { type: "image/png" }));
    if (text) transfer.setData("text/plain", text);
    const event = new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: transfer });
    // Why: Firefox supplies its own clipboardData for a synthetic event.
    if (event.clipboardData !== transfer) Object.defineProperty(event, "clipboardData", { value: transfer });
    element.dispatchEvent(event);
    return event.defaultPrevented;
  }, { text, png, sizeBytes });
}

async function expectPicturePaste(target, isPrevented, options) {
  // Why: A second dispatch could start a second picture preparation.
  expect(await pastePicture(target, options)).toBe(isPrevented);
}

async function captureSavedMarkdown(page) {
  await page.addInitScript(() => {
    window.showSaveFilePicker = undefined;
    window.pictureTestFiles = [];
    const createUrl = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob) => {
      if (blob.type.startsWith("text/markdown")) window.pictureTestFiles.push(blob);
      return createUrl(blob);
    };
  });
}

async function saveMarkdown(page) {
  const download = page.waitForEvent("download");
  await saveAsMarkdown(page);
  await download;
  return page.evaluate(() => window.pictureTestFiles.at(-1).text());
}

async function delayPictureDecode(page) {
  await page.addInitScript(() => {
    const decode = HTMLImageElement.prototype.decode;
    window.finishPictureDecode = null;
    HTMLImageElement.prototype.decode = function () {
      if (!this.src.startsWith("data:image/png;base64,")) return decode.call(this);
      const image = this;
      return new Promise((resolve, reject) => {
        window.finishPictureDecode = () => decode.call(image).then(resolve, reject);
      });
    };
  });
}

async function finishPictureDecode(page) {
  await page.evaluate(() => window.finishPictureDecode());
}

test("AT-PIC-12 should display, undo, redo, save and reopen a pasted picture without image consent", async ({ page }) => {
  const imageConsentDialogs = [];
  page.on("dialog", async (dialog) => {
    const message = dialog.message();
    if (dialog.type() === "confirm" && /images from other (?:sites|folders)/i.test(message)) imageConsentDialogs.push(message);
    await dialog.accept();
  });
  await captureSavedMarkdown(page);
  await openEditing(page);
  const editor = await openParagraph(page);
  await editor.fill("Picture here typed");
  await editor.press("End");
  await expectPicturePaste(editor, true);
  const image = page.locator(IMAGE);
  await expect(image).toHaveJSProperty("naturalWidth", 1);
  await expect(page.locator(EDITOR)).toHaveCount(0);
  await expect(page.locator(".external-image-placeholder")).toHaveCount(0);

  await page.locator("#paletteUndo").click();
  await expect(image).toHaveCount(0);
  await expect(page.locator("#preview p")).toHaveText("Picture here typed");
  await expect(page.locator("#editor")).not.toHaveValue(/data:image\/png/);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(image).toHaveJSProperty("naturalWidth", 1);

  const saved = await saveMarkdown(page);
  expect(saved).toContain("Picture here typed![][image-1]");
  expect(saved.trimEnd().endsWith(DEFINITION)).toBe(true);
  await page.reload();
  await dropFile(page, { name: "screenshot.md", text: saved, type: "text/markdown" });
  await expect(image).toHaveJSProperty("naturalWidth", 1);
  await expect(image).toHaveAttribute("src", URL);
  await expect(page.locator(".external-image-placeholder")).toHaveCount(0);
  expect(imageConsentDialogs).toEqual([]);
});

async function checkDelayedPicture(page, operation) {
  await delayPictureDecode(page);
  await captureSavedMarkdown(page);
  await openEditing(page);
  const editor = await openParagraph(page);
  await editor.press("End");
  await expectPicturePaste(editor, true);
  await expect.poll(() => page.evaluate(() => typeof window.finishPictureDecode)).toBe("function");

  if (operation === "typing") await editor.press("x");
  else if (operation === "caret") await editor.press("ArrowLeft");
  else if (operation === "Escape") await editor.press("Escape");
  else if (operation === "Save") {
    const saved = await saveMarkdown(page);
    expect(saved).not.toContain("data:image/png");
  } else if (operation === "Clear" || operation === "another document") {
    page.on("dialog", (dialog) => dialog.accept());
    if (operation === "Clear") await page.locator("#clearBtn").click();
    else await dropFile(page, { name: "replacement.md", text: "# Replacement" });
  }
  const stillEditing = operation === "typing" || operation === "caret";
  await expect(editor).toHaveCount(stillEditing ? 1 : 0);
  if (operation === "another document") await expect(page.locator("#preview h1")).toHaveText("Replacement");
  if (operation === "Clear") await expect(page.locator("body")).not.toHaveClass(/\bview-markdown\b/);
  await finishPictureDecode(page);
  if (stillEditing) await expect(page.locator("#toastContainer")).toContainText("The text changed.");
  await expect(page.locator(IMAGE)).toHaveCount(0);
  await expect(page.locator("#editor")).not.toHaveValue(/data:image\/png/);
}

test("AT-PIC-13 should discard the delayed picture after typing", ({ page }) => checkDelayedPicture(page, "typing"));
test("AT-PIC-13a should discard the delayed picture after moving the caret", ({ page }) => checkDelayedPicture(page, "caret"));
test("AT-PIC-13b should discard the delayed picture after Escape", ({ page }) => checkDelayedPicture(page, "Escape"));
test("AT-PIC-13c should discard the delayed picture after Save", ({ page }) => checkDelayedPicture(page, "Save"));
test("AT-PIC-13d should discard the delayed picture after Clear", ({ page }) => checkDelayedPicture(page, "Clear"));
test("AT-PIC-13e should discard the delayed picture after opening another document", ({ page }) => checkDelayedPicture(page, "another document"));

test("AT-PIC-14 should guide a picture from the top editor and allow ordinary text insertion", async ({ page }) => {
  await openEditing(page);
  const top = page.locator("#editor");
  await top.focus();
  await expectPicturePaste(top, true);
  await expect(page.locator("#toastContainer")).toContainText(GUIDANCE);
  await expectPicturePaste(top, false, { text: " ordinary text" });
  await top.evaluate((editor) => editor.setSelectionRange(editor.value.length, editor.value.length));
  // Why: A dispatched ClipboardEvent cannot perform the browser's default text insertion.
  await page.keyboard.insertText(" ordinary text");
  await expect(top).toHaveValue("# Title\n\nPicture here ordinary text");
  await expect(page.locator(IMAGE)).toHaveCount(0);
});

test("AT-PIC-14a should show new guidance for a cell picture and still paste cell text", async ({ page }) => {
  await openEditing(page, "# Title\n\n| A | B |\n| --- | --- |\n| one | two |\n");
  const guidance = page.locator("#toastContainer .toast").filter({ hasText: GUIDANCE });
  await page.locator("#preview td").getByText("one").click();
  const cell = page.locator("#preview td[contenteditable]");
  await expect(cell).toBeFocused();
  await expect(guidance).toHaveCount(0);
  await expectPicturePaste(cell, true);
  await expect(guidance).toHaveCount(1);
  await expectPicturePaste(cell, true, { text: "table\ntext" });
  await expect(cell).toContainText("table text");
  await expect(page.locator(IMAGE)).toHaveCount(0);
});

test("AT-PIC-14b should refuse a PNG with a readable header and undecodable contents", async ({ page }) => {
  await openEditing(page);
  const editor = await openParagraph(page);
  await expectPicturePaste(editor, true, { png: PNG.slice(0, 32) });
  await expect(page.locator("#toastContainer")).toContainText("Could not read the picture.");
  await expect(editor).toHaveValue("Picture here");
  await expect(page.locator(IMAGE)).toHaveCount(0);
});

test("AT-PIC-15 should protect the picture definition during Find, replace all and printing", async ({ page }) => {
  const match = "iVBOR";
  await openEditing(page, `# Title\n\n${match} ![][image-1] ${match}\n\n${MULTILINE_DEFINITION}`);
  const image = page.locator(IMAGE);
  await expect(image).toHaveJSProperty("naturalWidth", 1);
  await page.locator("#findBtn").click();
  await page.locator("#findInput").fill(match);
  await expect(page.locator("#findCount")).toHaveText(/^(?:1 \/ )?2$/);
  await page.locator("#replaceInput").fill("word");
  await page.locator("#replaceAllBtn").click();
  await expect(page.locator("#preview p")).toHaveText("word  word");
  await expect(image).toHaveAttribute("src", URL);
  await expect(page.locator("#editor")).toHaveValue(`\x23 Title\n\nword ![][image-1] word\n\n${MULTILINE_DEFINITION}`);
  await page.locator("#findClose").click();

  await page.locator("#indexBtn").click();
  await expect(page.locator("#indexPanel .index-entry")).toHaveText(["Title"]);
  const definition = page.locator('#preview > [data-hidden-kind="link"]');
  await definition.click();
  await expect(definition.locator("textarea")).toHaveValue(MULTILINE_DEFINITION);
  await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
  await page.emulateMedia({ media: "print" });
  await expect(definition).toHaveCSS("opacity", "0");
  await expect(definition.locator(".grsmd-paper-text")).toHaveCount(0);
  await expect(image).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await page.emulateMedia({ media: "screen" });
  await expect(definition.locator("textarea")).toBeVisible();
});

test("AT-PIC-16 (performance) should record editing and saving times for a 1 MiB picture in a file near 5 MiB", async ({ page }, testInfo) => {
  const mib = 1024 * 1024;
  await captureSavedMarkdown(page);
  await page.goto("/");
  const filler = `\`\`\`text\n${"f".repeat(3 * mib + Math.floor(mib / 2))}\n\`\`\``;
  await dropFile(page, { name: "large.md", text: `# Title\n\nPicture here\n\n${filler}\n` });
  await expect(page.locator("#preview pre")).toHaveCount(1);
  await page.locator("#editBtn").click();
  await expect(page.locator("#paletteSaveAs")).toBeVisible();
  const editor = await openParagraph(page);
  const timesMs = {};
  async function record(name, operation) {
    const startMs = performance.now();
    await operation();
    timesMs[name] = performance.now() - startMs;
  }
  await record("key", async () => {
    await editor.press("End");
    await editor.press("x");
    await expect(editor).toHaveValue("Picture herex");
  });
  await record("commit", async () => {
    await expectPicturePaste(editor, true, { sizeBytes: mib });
    await expect(page.locator(IMAGE)).toHaveJSProperty("naturalWidth", 1);
  });
  await page.locator("#findBtn").click();
  await record("find", async () => {
    await page.locator("#findInput").fill("Picture here");
    await expect(page.locator("#findCount")).toHaveText(/^(?:1 \/ )?1$/);
  });
  await page.locator("#findClose").click();
  await record("save", async () => {
    const saved = await saveMarkdown(page);
    expect(saved).toContain("[image-1]: data:image/png;base64,");
  });
  await record("undo", async () => {
    await page.locator("#paletteUndo").click();
    await expect(page.locator(IMAGE)).toHaveCount(0);
  });
  const usedHeapBytes = await page.evaluate(() => performance.memory?.usedJSHeapSize ?? null);
  await testInfo.attach("picture-paste-measurements", {
    body: JSON.stringify({ timesMs, usedHeapBytes }),
    contentType: "application/json",
  });
});
