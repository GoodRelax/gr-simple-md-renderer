import { CONFIG } from "../src/js/config.ts";
import { test, expect, renderMarkdown, settled } from "./fixtures.js";

// Why: These tests write down the order of today in real browsers, where the user activation, the layout and the real mouse events decide; src/__tests__/eventOrder.test.ts writes down the rest.

const DOC = ["# Title", "Para one.", "| A | B |\n| --- | --- |\n| x | y |", "End.", ""].join("\n\n");
const FILLER = Array.from({ length: 40 }, (_, i) => `<!-- note ${i} -->\n\nFiller ${i}.\n\n| C${i} | D |\n| --- | --- |\n| c | d |`).join("\n\n");
const EDGE_PX = 1;
const INSERT_TABLE = '#paletteTableMenu button[aria-label="Insert table"]';

const cell = (page, text) => page.locator("#preview td", { hasText: new RegExp(`^${text}$`) });
const openCell = (page) => page.locator("#preview .grsmd-cell-editing");
const blockEditor = (page) => page.locator("#preview textarea.md-block-editor");
const palette = (page) => page.locator("#editPalette");

/**
 * Summary: The function shall run in the page, give it a save dialog and a clipboard that a test can read, and write down for each call whether the handlers of the press were still running and whether the page had the user's activation.
 * Why: The activation stays for a while after a press, so it alone does not show a call that slipped to a timer (INV-33, INV-69); the press is over when the event reaches the window, after every handler of the document.
 */
function watchPressCalls() {
  let press = null;
  const calls = [];
  const written = [];
  window.__e2ePress = { calls, written };
  for (const type of ["pointerdown", "pointerup", "click", "keydown"]) {
    window.addEventListener(type, () => (press = type), true);
    window.addEventListener(type, () => (press = null));
  }
  const note = (name) => calls.push({ name, press, isActive: navigator.userActivation.isActive });
  window.showSaveFilePicker = async () => {
    note("save dialog");
    return {
      kind: "file",
      name: "chosen.md",
      requestPermission: async () => "granted",
      createWritable: async () => ({
        write: async (data) => void written.push(typeof data === "string" ? data : new TextDecoder().decode(data)),
        close: async () => {},
        abort: async () => {},
      }),
      getFile: async () => new File(written, "chosen.md", { lastModified: Date.now() }),
    };
  };
  const item = { types: ["text/plain"], getType: async () => new Blob(["https://example.com/"], { type: "text/plain" }) };
  const read = async () => {
    note("clipboard read");
    return [item];
  };
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { read } });
}

const pressCalls = (page) => page.evaluate(() => window.__e2ePress.calls);

async function openForReading(page, markdown = DOC) {
  await page.goto("/");
  await renderMarkdown(page, markdown);
  await settled(page);
}

async function openForEditing(page, markdown = DOC) {
  await openForReading(page, markdown);
  await page.locator("#editBtn").click();
  await expect(palette(page)).toBeVisible();
}

/** Summary: The function shall open the cell "x" and make it "x2", and leave it open. */
async function changeCell(page) {
  await cell(page, "x").click();
  await expect(openCell(page)).toHaveText("x");
  await page.keyboard.press("End");
  await page.keyboard.type("2");
  await expect(openCell(page)).toHaveText("x2");
}

/** Summary: The function shall press the buttons one after another in one task of the page, so that no render ends between the presses. */
function pressInOneTask(page, selectors) {
  return page.evaluate((selectors) => {
    for (const selector of selectors) {
      const el = document.querySelector(selector);
      const { left, top, width, height } = el.getBoundingClientRect();
      const at = { bubbles: true, cancelable: true, composed: true, clientX: left + width / 2, clientY: top + height / 2, pointerId: 1, pointerType: "mouse", isPrimary: true };
      el.dispatchEvent(new PointerEvent("pointerdown", at));
      el.dispatchEvent(new PointerEvent("pointerup", at));
      el.dispatchEvent(new MouseEvent("click", { ...at, detail: 1 }));
    }
  }, selectors);
}

test.describe("work that needs the user's press", () => {
  test.beforeEach(({ page }) => page.addInitScript(watchPressCalls));

  test("INV-33 should call the save dialog before the press handler ends, and write the change to the file, at a press on the palette's [Save] with a changed cell open", async ({ page }) => {
    await openForEditing(page);
    await changeCell(page);

    await page.locator("#paletteSave").click();
    await expect(page.locator("#toastContainer")).toContainText(CONFIG.messages.edit.saved("chosen.md"));

    await expect.poll(() => pressCalls(page)).toEqual([{ name: "save dialog", press: "pointerup", isActive: true }]);
    const written = await page.evaluate(() => window.__e2ePress.written);
    expect(written).toHaveLength(1);
    expect(written[0]).toContain("| x2 ");
  });

  test("INV-33, INV-58 should call the save dialog before the key handler ends, and write the change to the file, at Ctrl+S with a changed cell open", async ({ page }) => {
    await openForEditing(page);
    await changeCell(page);

    await page.keyboard.press("ControlOrMeta+s");
    await expect(page.locator("#toastContainer")).toContainText(CONFIG.messages.edit.saved("chosen.md"));

    await expect.poll(() => pressCalls(page)).toEqual([{ name: "save dialog", press: "keydown", isActive: true }]);
    await expect.poll(() => page.evaluate(() => window.__e2ePress.written.join(""))).toContain("| x2 ");
  });

  test("INV-69 should read the clipboard before the press handler ends at a press on Paste link with a word selected in an open block", async ({ page }) => {
    await openForEditing(page);
    await page.locator("#preview p", { hasText: "Para one." }).click();
    await blockEditor(page).evaluate((el) => el.setSelectionRange(0, 4));

    await page.locator("#paletteFormat").click();
    await page.locator("#paletteLinkPaste").click();
    await expect(blockEditor(page)).toHaveValue("[Para](https://example.com/) one.");

    await expect.poll(() => pressCalls(page)).toEqual([{ name: "clipboard read", press: "pointerup", isActive: true }]);
  });
});

test.describe("something else while the render of an insert waits", () => {
  test("INV-52 should end edit mode, and open nothing after the render, at Insert table followed by [Edit] at once", async ({ page }) => {
    await openForEditing(page);

    await page.locator("#paletteTable").click();
    await expect(page.locator(INSERT_TABLE)).toBeVisible();
    await pressInOneTask(page, [INSERT_TABLE, "#editBtn"]);
    await expect(page.locator("#preview table")).toHaveCount(2);
    await settled(page);

    await expect(palette(page)).toBeHidden();
    await expect(openCell(page)).toHaveCount(0);
    await expect(blockEditor(page)).toHaveCount(0);
  });

  test("INV-52 should open only the first cell of the second table at Insert table pressed twice at once", async ({ page }) => {
    await openForEditing(page);
    // Why: A cell that opened and closed again must be seen too, so every opening is counted.
    await page.evaluate(() => {
      window.__e2eOpened = [];
      const tables = () => [...document.querySelectorAll("#preview table")];
      new MutationObserver((records) => {
        for (const { target, oldValue } of records) {
          const isOpen = target.classList.contains("grsmd-cell-editing");
          if (isOpen && !(oldValue ?? "").includes("grsmd-cell-editing")) window.__e2eOpened.push([tables().indexOf(target.closest("table")), target.textContent]);
        }
      }).observe(document.querySelector("#preview"), { subtree: true, attributes: true, attributeFilter: ["class"], attributeOldValue: true });
    });

    await page.locator("#paletteTable").click();
    await expect(page.locator(INSERT_TABLE)).toBeVisible();
    await pressInOneTask(page, [INSERT_TABLE, INSERT_TABLE]);
    await expect(openCell(page)).toHaveText("Col1");
    await settled(page);

    await expect(page.locator("#preview table")).toHaveCount(3);
    await expect.poll(() => page.evaluate(() => window.__e2eOpened)).toEqual([[2, "Col1"]]);
  });
});

test("INV-46, INV-57 should show the palette and open the cell where it was, within 1 px, at a double click on a cell while reading far down", async ({ page }) => {
  await openForReading(page, `${FILLER}\n\n${DOC}\n\n${FILLER}`);
  const target = cell(page, "x");
  const topOf = () => target.evaluate((el) => el.getBoundingClientRect().top);
  await target.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await settled(page);
  const before = await topOf();
  // Why: The view must not jump and come back either, so the place is read in every frame after the palette has shown.
  await target.evaluate((el) => {
    window.__e2eTops = [];
    const readTop = () => {
      if (document.body.classList.contains("edit-mode")) window.__e2eTops.push(el.getBoundingClientRect().top);
      requestAnimationFrame(readTop);
    };
    requestAnimationFrame(readTop);
  });

  const box = await target.boundingBox();
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  await expect(openCell(page)).toHaveText("x");
  await settled(page);

  await expect(palette(page)).toBeVisible();
  const tops = await page.evaluate(() => window.__e2eTops);
  expect(tops.length).toBeGreaterThan(0);
  expect(Math.max(...tops.map((top) => Math.abs(top - before)))).toBeLessThanOrEqual(EDGE_PX);
});

test.describe("[?] (SC-16, SC-17)", () => {
  const help = (page) => page.locator("#helpModal");
  const prompt = (page) => page.locator("#promptModal");

  /** Summary: The function shall put the mouse on [?], press it and wait until the prompt has opened under it. */
  async function holdUntilPrompt(page) {
    const { x, y, width, height } = await page.locator("#helpBtn").boundingBox();
    await page.mouse.move(x + width / 2, y + height / 2);
    await page.mouse.down();
    await expect(prompt(page)).toBeVisible();
  }

  /** Summary: The function shall wait until the browser has sent what follows the release of the button. */
  const afterRelease = (page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0))));

  test.beforeEach(({ page }) => page.goto("/"));

  test("SC-17 should open the prompt during a long mouse press on [?], and keep it after the release on [?], with no help", async ({ page }) => {
    await holdUntilPrompt(page);
    await page.mouse.up();
    await afterRelease(page);

    await expect(prompt(page)).toBeVisible();
    await expect(help(page)).toBeHidden();
  });

  test("SC-17 should open nothing for a mouse press slid off [?] before the long press time", async ({ page }) => {
    await page.clock.install();
    const { x, y, width, height } = await page.locator("#helpBtn").boundingBox();
    await page.mouse.move(x + width / 2, y + height / 2);
    await page.mouse.down();
    await page.mouse.move(x + width / 2, y + height + 200, { steps: 4 });
    await page.clock.runFor(CONFIG.ui.longPressDuration * 2);
    await page.mouse.up();
    await afterRelease(page);

    await expect(prompt(page)).toBeHidden();
    await expect(help(page)).toBeHidden();
  });

  test("SC-16, SC-17 should open the help at the first Enter on [?] after the prompt of a long mouse press was closed with Esc", async ({ page }) => {
    await holdUntilPrompt(page);
    await page.mouse.up();
    await page.keyboard.press("Escape");
    await expect(prompt(page)).toBeHidden();
    await expect(page.locator("#helpBtn")).toBeFocused();

    await page.keyboard.press("Enter");

    await expect(help(page)).toBeVisible();
  });

  test("SC-16 should open the help at Enter on [?]", async ({ page }) => {
    await page.locator("#helpBtn").focus();
    await page.keyboard.press("Enter");

    await expect(help(page)).toBeVisible();
    await expect(prompt(page)).toBeHidden();
  });
});
