import { devices } from "@playwright/test";
import { test, expect, diagramsOnScreenDrawn, dropFile, renderMarkdown, settled, touchDevice } from "./fixtures.js";

// Spec: INV-27, INV-28, INV-48, INV-59, INV-73, INV-140, 5.14.14.

const MOD = process.platform === "darwin" ? "Meta" : "Control";
const editor = (page) => page.locator("#preview textarea.md-block-editor");
// Spec: INV-47.
// Why: #editor holds the whole body and follows each commit, undo and redo.
const expectBody = (page, value) => expect(page.locator("#editor")).toHaveValue(value);

async function openEditMode(page, markdown) {
  await page.goto("/");
  await renderMarkdown(page, markdown);
  await page.locator("#editBtn").click();
  await expect(page.locator("#paletteSave")).toBeVisible();
  await settled(page);
}

const DOC = "# Title\n\nFirst para.\n\nSecond para.\n\n```mermaid\nflowchart TD\n  A --> B\n```\n";
const MORE = DOC.replace("First para.", "First para. More");

test("INV-28, INV-48, INV-59 should apply and close the open block at Esc, take it back at Ctrl+Z, and bring it again at Redo (D1, D3, D5)", async ({ page }) => {
  await openEditMode(page, DOC);
  await page.locator("#preview p", { hasText: "First para." }).click();
  await expect(editor(page)).toBeVisible();
  await page.keyboard.press("End");
  await page.keyboard.type(" More");
  await page.keyboard.press("Escape");
  await expect(editor(page)).toHaveCount(0);
  await expect(page.locator("#preview p", { hasText: "First para. More" })).toBeVisible();
  await expectBody(page, MORE);
  await expect(page.locator("#paletteSave")).toBeVisible(); // Why: Only the next Esc, with nothing open, hides the palette.
  await page.keyboard.press(`${MOD}+z`);
  await expect(page.locator("#preview p", { hasText: "First para. More" })).toHaveCount(0);
  await expectBody(page, DOC);
  await page.keyboard.press(`${MOD}+Shift+z`);
  await expect(page.locator("#preview p", { hasText: "First para. More" })).toBeVisible();
  await expectBody(page, MORE);
  if (MOD === "Control") {
    await page.keyboard.press("Control+z");
    await expectBody(page, DOC); // Why: Without this undo the Redo below would say nothing.
    await page.keyboard.press("Control+y");
    await expectBody(page, MORE);
  }
  await page.keyboard.press("Escape");
  await expect(page.locator("#paletteSave")).toBeHidden();
});

test("INV-28, INV-53 should close the open Save as menu first, then apply the block, and then hide the palette at Esc", async ({ page }) => {
  await openEditMode(page, DOC);
  await page.locator("#preview p", { hasText: "First para." }).click();
  await page.keyboard.press("End");
  await page.keyboard.type("!");
  await page.locator("#paletteSaveAs").click();
  const menu = page.locator("#paletteSaveAsMenu");
  await expect(menu).toBeVisible();
  await editor(page).focus();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(editor(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(editor(page)).toHaveCount(0);
  await expectBody(page, DOC.replace("First para.", "First para.!"));
  await expect(page.locator("#paletteSave")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#paletteSave")).toBeHidden();
});

test("INV-59 should leave Redo in a block editor to the browser, so that typing undone with Ctrl+Z comes back with Ctrl+Y / Ctrl+Shift+Z (ruling M5)", async ({ page, browserName }) => {
  await openEditMode(page, DOC);
  // Why: A unit to redo is on the record, and the app's Redo must not take it.
  await page.locator("#preview p", { hasText: "Second para." }).click();
  await page.keyboard.press("End");
  await page.keyboard.type("2");
  await page.keyboard.press("Escape");
  await page.keyboard.press(`${MOD}+z`);
  await expectBody(page, DOC);
  await page.locator("#preview p", { hasText: "First para." }).click();
  await page.keyboard.press("End");
  await page.keyboard.type("X");
  await expect(editor(page)).toHaveValue("First para.X");
  await page.keyboard.press(`${MOD}+z`);
  await expect(editor(page)).toHaveValue("First para.");
  await page.keyboard.press(`${MOD}+Shift+z`);
  await expect(editor(page)).toHaveValue("First para.X");
  await expectBody(page, DOC); // Why: The app's Redo would have changed the document.
  // Why: The key is the browser's here, and a text field of WebKit does not redo on Ctrl+Y, also on a page without the app.
  const hasRedoOnCtrlY = MOD === "Control" && browserName !== "webkit";
  if (hasRedoOnCtrlY) {
    await page.keyboard.press("Control+z");
    await expect(editor(page)).toHaveValue("First para.");
    await page.keyboard.press("Control+y");
    await expect(editor(page)).toHaveValue("First para.X");
    await expectBody(page, DOC); // Why: The app's Redo would have changed the document.
  }
});

test("INV-28 should not close the editor at Esc during IME composition (D2)", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "IME composition is driven through the Chromium DevTools protocol");
  await openEditMode(page, DOC);
  await page.locator("#preview p", { hasText: "First para." }).click();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.imeSetComposition", { text: "\u3042", selectionStart: 1, selectionEnd: 1 });
  await page.keyboard.press("Escape");
  await expect(editor(page)).toBeVisible();
});

test("INV-48, INV-59 should go back unit by unit with Undo, and forward again with Redo (D4)", async ({ page }) => {
  await openEditMode(page, DOC);
  for (const [start, add] of [["First", "1"], ["Second", "2"], ["Title", "3"]]) {
    await page.locator("#preview > .md-block", { hasText: start }).first().click();
    await expect(editor(page)).toBeVisible();
    await page.keyboard.press("End");
    await page.keyboard.type(add);
    await page.keyboard.press("Escape");
    await expect(editor(page)).toHaveCount(0);
  }
  const all = DOC.replace("First para.", "First para.1").replace("Second para.", "Second para.2").replace("# Title", "# Title3");
  await expectBody(page, all);
  await page.locator("#paletteUndo").click();
  await expectBody(page, all.replace("# Title3", "# Title"));
  await page.locator("#paletteUndo").click();
  await page.locator("#paletteUndo").click();
  await expectBody(page, DOC);
  await expect(page.locator("#paletteUndo")).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press(`${MOD}+Shift+z`);
  await expectBody(page, DOC.replace("First para.", "First para.1"));
  await page.keyboard.press(`${MOD}+Shift+z`);
  await page.keyboard.press(`${MOD}+Shift+z`);
  await expectBody(page, all);
});

test("INV-27 should write a newline at Enter and a <br> at Shift+Enter in a table's source (B2)", async ({ page }) => {
  await openEditMode(page, "# T\n\n| A | B |\n| --- | --- |\n| x | y |\n");
  await page.locator("#preview .grsmd-table-tab").click();
  const ta = editor(page);
  await expect(ta).toBeVisible();
  await ta.evaluate((el) => {
    const at = el.value.indexOf("x") + 1;
    el.setSelectionRange(at, at);
  });
  await page.keyboard.press("Shift+Enter");
  await expect(ta).toHaveValue(/\| x<br> \| y \|/);
  await ta.evaluate((el) => el.setSelectionRange(el.value.length, el.value.length));
  await page.keyboard.press("Enter");
  await page.keyboard.type("| z | w |");
  await expect(ta).toHaveValue(/\| y \|\n\| z \| w \|$/);
  await page.keyboard.press("Escape");
  await expect(page.locator("#preview table tr")).toHaveCount(3);
});

test("5.14.14 should show GitHub's colors for the palette's red, blue and green, and their pairs in dark (B3)", async ({ page }) => {
  await openEditMode(page, '# T\n\n<span style="color: #CF222E">r</span> <span style="color: #0550AE">b</span> <span style="color: #1A7F37">g</span> <span style="color: #B84F00">old</span>\n');
  const color = (text) => page.locator("#preview span", { hasText: new RegExp(`^${text}$`) }).evaluate((el) => getComputedStyle(el).color);
  await expect.poll(async () => [await color("r"), await color("b"), await color("g")]).toEqual(["rgb(207, 34, 46)", "rgb(5, 80, 174)", "rgb(26, 127, 55)"]);
  await page.locator("#renderDark").click();
  await settled(page);
  await expect.poll(async () => [await color("r"), await color("b"), await color("g")]).toEqual(["rgb(248, 81, 73)", "rgb(88, 166, 255)", "rgb(63, 185, 80)"]);
  await expect.poll(() => color("old")).toBe("rgb(184, 79, 0)"); // Why: A former color is shown as written, with no dark pair.
});

/** Summary: The function shall return the middle of the gap between the wrappers of two blocks, or a point just below the last one. */
async function gapPoint(page, aboveText) {
  return page.evaluate((text) => {
    const blocks = [...document.querySelectorAll("#preview > .md-block")];
    const i = blocks.findIndex((el) => el.textContent.includes(text));
    const a = blocks[i].getBoundingClientRect();
    const b = blocks[i + 1]?.getBoundingClientRect();
    const left = document.querySelector("#preview").getBoundingClientRect().left + 60;
    return { x: left, y: b ? (a.bottom + b.top) / 2 : a.bottom + 4 };
  }, aboveText);
}
const line = (page) => page.locator(".grsmd-gap-insert");

test.describe("a new block from a gap between blocks (B1, INV-73)", () => {
  test("INV-73 should show the line to the mouse only in edit mode, open an empty editor below the last diagram at a click, apply it at Esc, and take it away with one Undo", async ({ page }) => {
    await page.goto("/");
    await renderMarkdown(page, DOC);
    await settled(page);
    let p = await gapPoint(page, "First para.");
    await page.mouse.move(p.x, p.y);
    await expect(line(page)).toHaveCount(0);
    await page.locator("#editBtn").click();
    await settled(page);
    p = await gapPoint(page, "Copy SVG"); // Why: Only the block of a diagram has this button.
    await page.mouse.move(p.x, p.y - 1);
    await page.mouse.move(p.x, p.y);
    await expect(line(page)).toBeVisible();
    await line(page).click();
    await expect(editor(page)).toBeVisible();
    await expect(editor(page)).toHaveValue("");
    await page.keyboard.type("After the diagram.");
    await page.keyboard.press("Escape");
    await expect(editor(page)).toHaveCount(0);
    await expectBody(page, `${DOC}\nAfter the diagram.\n`); // Why: The last newline of the document stays (L1).
    await expect(page.locator("#preview > .md-block").last()).toHaveText("After the diagram.");
    await page.keyboard.press(`${MOD}+z`);
    await expectBody(page, DOC);
  });

  test("INV-73 should insert between two blocks with the mouse while another block is open (it is committed first), and change nothing at Esc in an empty editor", async ({ page }) => {
    await openEditMode(page, DOC);
    await page.locator("#preview p", { hasText: "Second para." }).click();
    await page.keyboard.press("End");
    await page.keyboard.type("!");
    const p = await gapPoint(page, "First para.");
    await page.mouse.move(p.x, p.y - 1);
    await page.mouse.move(p.x, p.y);
    await expect(line(page)).toBeVisible();
    await line(page).click();
    await expect(editor(page)).toHaveValue("");
    await expectBody(page, DOC.replace("Second para.", "Second para.!"));
    await page.keyboard.press("Escape");
    await expect(editor(page)).toHaveCount(0);
    await expectBody(page, DOC.replace("Second para.", "Second para.!"));
    const q = await gapPoint(page, "First para.");
    await page.mouse.move(q.x, q.y - 1);
    await page.mouse.move(q.x, q.y);
    await line(page).click();
    await page.keyboard.type("Between.");
    await page.locator("#preview h1").click(); // Why: The click outside commits the block, and the title opens.
    await expect(page.locator("#editor")).toHaveValue(/First para\.\n\nBetween\.\n\nSecond para\.!/);
  });

  test("AT-GAP-05 (INV-73) should scroll the preview with the mouse wheel over the shown line (AQ8)", async ({ page }) => {
    const paras = Array.from({ length: 60 }, (_, i) => `Para ${i}.`).join("\n\n");
    await openEditMode(page, `# Long\n\n${paras}\n`);
    const p = await gapPoint(page, "Para 2.");
    await page.mouse.move(p.x, p.y - 1);
    await page.mouse.move(p.x, p.y);
    await expect(line(page)).toBeVisible();
    const top = () => page.locator("#preview").evaluate((el) => el.scrollTop);
    await expect.poll(top).toBe(0);
    await page.mouse.wheel(0, 300);
    await expect.poll(top).toBeGreaterThan(100);
    await page.mouse.wheel(0, -300);
    await expect.poll(top).toBeLessThan(100);
  });

  test("AT-GAP-04 (INV-73, FS-09) should leave Ctrl+wheel over the line to the browser (not taken, the preview does not scroll), and still zoom a diagram with Ctrl+wheel in edit mode (AQ8)", async ({ page }) => {
    const paras = Array.from({ length: 40 }, (_, i) => `Para ${i}.`).join("\n\n");
    await openEditMode(page, `${DOC}\n${paras}\n`);
    const svg = page.locator("#preview .mermaid svg");
    await expect(svg).toBeVisible();
    const width = () => svg.evaluate((el) => el.getBoundingClientRect().width);
    const before = await width();
    const p = await gapPoint(page, "Second para.");
    await page.mouse.move(p.x, p.y - 1);
    await page.mouse.move(p.x, p.y);
    await expect(line(page)).toBeVisible();
    // Why: Ctrl+wheel is the browser's zoom, so the wheel listener of the line must not take the turn.
    const overLine = await line(page).evaluate((el) => {
      const preview = document.querySelector("#preview");
      const top = preview.scrollTop;
      const turn = new WheelEvent("wheel", { deltaY: 100, ctrlKey: true, bubbles: true, cancelable: true });
      el.dispatchEvent(turn);
      return { taken: turn.defaultPrevented, scrolled: preview.scrollTop !== top, scrolls: preview.scrollHeight > preview.clientHeight };
    });
    expect(overLine).toEqual({ taken: false, scrolled: false, scrolls: true });
    const box = await svg.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await expect(line(page)).toBeHidden();
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -100);
    await page.keyboard.up("Control");
    await expect.poll(width).toBeGreaterThan(before);
  });

  test.describe("touch", () => {
    test.use({ hasTouch: true });

    test("INV-73 should show the line and open no block at a tap on the gap, and open the editor there at a tap on the line", async ({ page }) => {
      await openEditMode(page, DOC);
      const p = await gapPoint(page, "First para.");
      await page.touchscreen.tap(p.x, p.y);
      await expect(line(page)).toBeVisible();
      await expect(editor(page)).toHaveCount(0);
      const box = await line(page).boundingBox();
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      await expect(editor(page)).toBeVisible();
      await page.keyboard.type("Tapped in.");
      await page.locator("#preview h1").tap();
      await expect(page.locator("#editor")).toHaveValue(/First para\.\n\nTapped in\.\n\nSecond para\./);
    });
  });
});

test.describe("a phone: the top bar over the preview (review M1)", () => {
  // Why: Pixel 7 (Chromium) has a coarse pointer, so the top bar is sticky over the scrolled page.
  const { defaultBrowserType: _ignored, ...pixel7 } = devices["Pixel 7"];
  test.use(pixel7);
  test.skip(({ browserName }) => browserName !== "chromium", "the Pixel 7 profile is a Chromium device");

  test("INV-73 should show no line at a tap on the top bar where a gap is under it, and leave the bar's button working", async ({ page }) => {
    const paras = Array.from({ length: 200 },(_, i) => `Paragraph ${i} of a long page.`).join("\n\n");
    await openEditMode(page, `# Long\n\n${paras}\n`);
    // Why: The middle of a gap has to lie under the middle of a button of the sticky top bar.
    const at = await page.evaluate(() => {
      const button = document.querySelector("#renderDark").getBoundingClientRect();
      const y = button.top + button.height / 2;
      const blocks = [...document.querySelectorAll("#preview > .md-block")];
      const a = blocks[100].getBoundingClientRect();
      const b = blocks[101].getBoundingClientRect();
      document.scrollingElement.scrollTop += (a.bottom + b.top) / 2 - y;
      const a2 = blocks[100].getBoundingClientRect();
      const b2 = blocks[101].getBoundingClientRect();
      return { x: button.left + button.width / 2, y, gap: (a2.bottom + b2.top) / 2 };
    });
    expect(Math.abs(at.gap - at.y)).toBeLessThan(2);
    const under = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("#topbar") !== null, at);
    expect(under).toBe(true);
    await page.touchscreen.tap(at.x, at.y);
    await expect(line(page)).toHaveCount(0);
    await expect(editor(page)).toHaveCount(0);
    await expect(page.locator("body")).toHaveClass(/\bdark\b/); // Why: The dark theme tells that the tap did press the button.
  });
});

// Why: Timing depends on the machine, so this test runs only with GRSMD_PERF=1.
const MOVE_FRAME_BUDGET_MS = 4; // Why: This is a quarter of a 60 Hz frame.
test("INV-51 (performance), INV-73 should keep the frame that follows a mouse move at 4 ms at most (median) for 1 MB in edit mode in Chromium (review M3)", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "INV-51 is measured in Chrome");
  test.skip(process.env.GRSMD_PERF !== "1", "timing: GRSMD_PERF=1 only");
  test.setTimeout(180000);
  let doc = "";
  for (let i = 0; doc.length < 1024 * 1024; i++) doc += `\n## Section ${i}\n\nParagraph ${i} with some words to make it longer, and **bold** text.\n`;
  await openEditMode(page, doc);
  // Why: The gaps follow the mouse in an animation frame, so each frame callback is timed from now on.
  await page.evaluate(() => {
    const raf = window.requestAnimationFrame.bind(window);
    window.__frameTimes = [];
    window.requestAnimationFrame = (cb) =>
      raf((t) => {
        const t0 = performance.now();
        cb(t);
        window.__frameTimes.push(performance.now() - t0);
      });
  });
  // Why: The time of one move is that of its pointermove handlers and of the longest frame callback after it.
  const times = await page.evaluate(async () => {
    const box = document.querySelector("#preview").getBoundingClientRect();
    const out = [];
    for (let i = 0; i < 40; i++) {
      const x = box.left + 80;
      const y = box.top + 40 + ((i * 7) % Math.max(box.height - 80, 1));
      const target = document.elementFromPoint(x, y) ?? document.body;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      window.__frameTimes = [];
      const t0 = performance.now();
      target.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: x, clientY: y, pointerType: "mouse" }));
      const inEvent = performance.now() - t0;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      out.push(inEvent + Math.max(0, ...window.__frameTimes));
    }
    return out;
  });
  times.sort((a, b) => a - b);
  const median = times[Math.floor(times.length / 2)];
  console.log(`M3 mouse move frames on 1 MB (ms): median ${median.toFixed(2)}, max ${times[times.length - 1].toFixed(2)}`);
  expect(median).toBeLessThanOrEqual(MOVE_FRAME_BUDGET_MS);
});

/** Summary: The function shall return the ids of the buttons of the top bar that something else stands in front of. */
const coveredButtons = (page) =>
  page.locator("#topbar button").evaluateAll((buttons) =>
    buttons
      .filter((button) => button.checkVisibility())
      .filter((button) => {
        const { x, y, width, height } = button.getBoundingClientRect();
        const front = document.elementFromPoint(x + width / 2, y + height / 2);
        return front !== null && !button.contains(front);
      })
      .map((button) => button.id),
  );
// Why: The box reaches far above the text that it is written in.
const HIGH_BOX = '<div style="position: absolute; left: 0; top: -600px; width: 3000px; height: 1200px; z-index: 5000">box</div>\n\nword\n';

for (const [device, options] of [["with a mouse", {}], ["on a phone, where the page itself scrolls", touchDevice({ width: 390, height: 844 })]])
  test.describe(`the parts of the app stay in front of the document (INV-140) ${device}`, () => {
    test.use(options);

    test(`INV-140 (1) should keep the top bar in front of a box of the document that reaches above the preview, ${device}`, async ({ page }) => {
      await page.goto("/");
      await renderMarkdown(page, HIGH_BOX);
      await settled(page);
      await expect(page.locator("#preview")).toContainText("word");
      await expect.poll(() => coveredButtons(page)).toEqual([]);
    });

    test(`INV-140 (1) should place a fixed box from the preview, not from the window, ${device}`, async ({ page }) => {
      await page.goto("/");
      await renderMarkdown(page, "word\n");
      await settled(page);
      const fromPreview = () =>
        page.evaluate(() => {
          const preview = document.querySelector("#preview");
          const box = document.createElement("div");
          box.style.cssText = "position: fixed; left: 0; top: 0; width: 10px; height: 10px";
          preview.querySelector(".md-block").append(box);
          const [place, start] = [box, preview].map((element) => element.getBoundingClientRect());
          box.remove();
          return [place.left - start.left, place.top - start.top, start.top > 0];
        });
      await expect.poll(fromPreview).toEqual([0, 0, true]);
    });

    test(`INV-140 (1) should keep the top bar in front in a browser that does not know the containments, ${device}`, async ({ page }) => {
      await page.goto("/");
      await renderMarkdown(page, HIGH_BOX);
      await settled(page);
      await page.locator("#preview").evaluate((preview) => Object.assign(preview.style, { contain: "none", willChange: "auto" }));
      await expect(page.locator("#preview")).toContainText("word");
      await expect.poll(() => coveredButtons(page)).toEqual([]);
    });
  });

test("INV-14 (8) should leave the up and down arrow keys to a slider, a radio button and a select of the document, and the letters to the page", async ({ page }) => {
  await page.goto("/");
  await renderMarkdown(page, '<input type="range" min="0" max="10" value="5"> <input type="radio" name="g" checked> <input type="radio" name="g"> <select><option>a</option><option>b</option></select>\n');
  await settled(page);
  const [range, radio, select] = ["input[type=range]", "input[type=radio]", "select"].map((part) => page.locator(`#preview ${part}`));
  await range.focus();
  await page.keyboard.press("ArrowUp");
  await expect(range).toHaveValue("6");
  await radio.first().focus();
  await page.keyboard.press("ArrowDown");
  await expect(radio.last()).toBeChecked();
  await select.focus();
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => select.evaluate((element) => element.value + (element.matches(":open") ? " open" : ""))).toMatch(/^b$|open$/);
  await range.focus();
  await page.keyboard.press("e");
  await expect(page.locator("#paletteSave")).toBeVisible();
});

const PART_IDS = ["topbar", "controls", "editor", "fileInfo", "keyHint", "sidePanels", "indexPanel", "codeCommandPalette", "toastContainer", "affordanceText", "codeViewBody", "codeEditBody"];

test("INV-140 (5) should show an element of the document that has the id of a part of the app as any other, on the screen and on paper", async ({ page }) => {
  await page.goto("/");
  await renderMarkdown(page, ["plain", ...PART_IDS].map((id) => `<div class="own" id="${id}">words of ${id}</div>`).join("\n\n"));
  await settled(page);
  const looks = () =>
    page.locator("#preview .own").evaluateAll((elements) =>
      elements.map((element) => {
        const { display, position, color, backgroundColor, padding, fontSize, borderWidth } = getComputedStyle(element);
        return [display, position, color, backgroundColor, padding, fontSize, borderWidth].join();
      }),
    );
  for (const media of ["screen", "print"]) {
    await page.emulateMedia({ media });
    await expect.poll(async () => new Set(await looks()).size, media).toBe(1);
  }
  await expect(page.locator("#preview .own")).toHaveCount(PART_IDS.length + 1);
  await expect(page.locator("#preview .own").first()).toBeVisible();
});

/**
 * Summary: The function shall return what all the selectors of the page's style sheets name with a "." or a "#", which a pattern finds.
 * @param {import("@playwright/test").Page} page
 * @param {string} pattern
 * @returns {Promise<string[][]>} the matches with their groups
 */
const namedInRules = (page, pattern) =>
  page.evaluate((source) => {
    const selectors = [];
    const read = (rules) => {
      for (const rule of rules) {
        if (rule.selectorText) selectors.push(rule.selectorText.replace(/\[[^\]]*\]/g, ""));
        if (rule.cssRules) read(rule.cssRules);
      }
    };
    for (const sheet of document.styleSheets) read(sheet.cssRules);
    return selectors.flatMap((selector) => [...selector.matchAll(new RegExp(source, "g"))].map((match) => [...match]));
  }, pattern);

test("INV-140 (5) should show an element of the document that has any class of the style sheets as one without it, on the screen and on paper", async ({ page }) => {
  await page.goto("/");
  const classes = [...new Set((await namedInRules(page, "\\.([A-Za-z_-][\\w-]*)")).map(([, name]) => name))];
  expect(classes).toEqual(expect.arrayContaining(["modal", "edit-palette", "toast", "code-line", "md-block-editor"]));
  // Why: The colors of code and the look of formulas belong to the text of a document (tools/ownPartRules.mjs).
  const ofParts = classes.filter((name) => !/^(?:hljs.*|katex|katex-display|math-pending)$/.test(name));
  const boxes = ["", ...ofParts, ofParts.join(" ")].map((name) => `<div class="own ${name}"><blockquote>words</blockquote></div>`);
  await renderMarkdown(page, boxes.join("\n\n"));
  await settled(page);
  await expect(page.locator("#preview .own")).toHaveCount(boxes.length);
  /** Summary: The function shall return the numbers of the boxes whose computed style, or that of the text in it, is another than that of the first one. */
  const others = () =>
    page.locator("#preview .own").evaluateAll((elements) => {
      const lookOf = (element) => [null, "::before", "::after"].map((part) => {
        const style = getComputedStyle(element, part);
        return part && style.content === "none" ? "" : [...style].map((name) => style.getPropertyValue(name)).join("|");
      }).join();
      const looks = elements.map((element) => lookOf(element) + lookOf(element.firstElementChild));
      return looks.flatMap((look, i) => (look === looks[0] ? [] : [i]));
    });
  for (const media of ["screen", "print"]) {
    await page.emulateMedia({ media });
    await expect.poll(async () => (await others()).map((i) => boxes[i]), media).toEqual([]);
  }
  await page.emulateMedia({ media: "screen" });
  await expect(page.locator("#preview .own").last()).toBeVisible();
});

test("INV-140 (6) should read a form whose field has the name of any part of an element, and still clean it", async ({ page }) => {
  await page.goto("/");
  const names = await page.evaluate(() => {
    const all = new Set();
    for (let part = document.createElement("form"); part; part = Object.getPrototypeOf(part)) for (const name of Object.getOwnPropertyNames(part)) all.add(name);
    return [...all];
  });
  expect(names).toEqual(expect.arrayContaining(["attributes", "getAttribute", "hasAttributes", "localName", "style"]));
  await renderMarkdown(page, names.map((name) => `<form class="modal" style="position: fixed"><input name="${name}"></form><p>after ${name}</p>`).join("\n\n"));
  await settled(page);
  const shown = await page.locator("#preview").evaluate((preview) => {
    const forms = [...preview.querySelectorAll("form")];
    return {
      words: [...preview.querySelectorAll("p")].map((p) => p.textContent),
      forms: forms.length,
      unclean: forms.map((form) => Element.prototype.cloneNode.call(form).outerHTML).filter((html) => /modal|fixed/.test(html)),
      hiding: [...preview.querySelectorAll("form [name]")].map((field) => field.name),
    };
  });
  expect(shown).toEqual({ words: names.map((name) => `after ${name}`), forms: expect.any(Number), unclean: [], hiding: [] });
  expect(shown.forms).toBeGreaterThan(names.length - 20); // Why: DOMPurify takes away a form that hides a part that it uses itself.
});

test("INV-140 (5) should show a box of a diagram whose class has the name of a part of the app", async ({ page }) => {
  await page.goto("/");
  await renderMarkdown(page, "```mermaid\nflowchart LR\n  A[first]:::modal --> B[second]\n  classDef modal fill:#fedcba\n```\n");
  await diagramsOnScreenDrawn(page);
  await expect(page.locator("#preview .mermaid svg")).toBeVisible();
  for (const word of ["first", "second"]) await expect(page.locator("#preview .mermaid svg text", { hasText: word }).first()).toBeVisible();
});

test("INV-140 (5) should give each part of the app the rules that name its id, where the part stands", async ({ page }) => {
  await page.goto("/");
  const places = await namedInRules(page, "#([A-Za-z][\\w-]*)(:where\\((?:[^()]|\\([^()]*\\))*\\))?");
  const ids = [...new Set(places.map(([, id]) => id))];
  expect(ids.length).toBeGreaterThan(25);
  const reached = new Set();
  /** Summary: The function shall note the ids of the parts that the page has now, and expect that each of their rules reaches them. */
  const look = async () => {
    const seen = await page.evaluate((all) => all.map(([selector, id]) => [id, document.getElementById(id)?.matches(selector) ?? null]), places);
    expect(seen.filter(([, isReached]) => isReached === false)).toEqual([]);
    for (const [id, isReached] of seen) if (isReached) reached.add(id);
  };
  await expect(page.locator("#preview > #affordanceText")).toBeVisible();
  await look();
  await dropFile(page, { name: "a.js", text: "const a = 1;\n" });
  await expect(page.locator("#preview > #codeViewBody")).toBeVisible();
  await look();
  await page.locator("#editBtn").click();
  await expect(page.locator("#preview > #codeEditBody")).toBeVisible();
  await look();
  expect(ids.filter((id) => !reached.has(id))).toEqual([]);
});

test("INV-140 (2) should go with the Tab key through the buttons at the top, then the column at the right, and then the document (owner ruling JGQA TB1 = a)", async ({ page }) => {
  await page.goto("/");
  await renderMarkdown(page, '# One\n\nrecieve <button>own</button> <input id="ownInput" value="b">\n\n## Two\n');
  await settled(page);
  for (const [button, panel] of [["#spellBtn", "#spellPanel"], ["#indexBtn", "#indexPanel"], ["#findBtn", "#findPanel"]]) {
    await page.locator(button).click();
    await expect(page.locator(panel)).toBeVisible();
  }
  await expect(page.locator("#spellList button").first()).toBeVisible();
  await expect(page.locator("#indexPanel .index-entry")).toHaveCount(2);
  /** Summary: The function shall number the buttons and the fields that show and can be used now, in the order of the page, and return the area of each, and the ones with a tabindex of their own. */
  const { areas, outOfOrder } = await page.evaluate(() => {
    const controls = [...document.querySelectorAll("#topbar, #sidePanels, body > #preview")].flatMap((area) =>
      [...area.querySelectorAll("button:not(:disabled), input:not(:disabled), textarea")].filter((control) => control.checkVisibility()).map((control) => [control, area.id]),
    );
    controls.forEach(([control], i) => (control.dataset.tabPlace = String(i)));
    return { areas: controls.map(([, area]) => area), outOfOrder: controls.filter(([control]) => control.tabIndex !== 0).map(([control]) => control.outerHTML.slice(0, 80)) };
  });
  expect(outOfOrder).toEqual([]);
  expect([...new Set(areas)]).toEqual(["topbar", "sidePanels", "preview"]);
  await page.locator('[data-tab-place="0"]').focus();
  const visited = [0];
  for (let press = 0; press < 80 && visited.at(-1) !== areas.length - 1; press++) {
    await page.keyboard.press("Tab");
    // Why: A browser stops at links, or at a box that scrolls, too, and these have no number.
    const place = await page.evaluate(() => document.activeElement?.dataset.tabPlace);
    if (place !== undefined) visited.push(Number(place));
  }
  expect(visited).toEqual(areas.map((_, i) => i));
});

const columns = Array.from({ length: 30 }, (_, i) => `column${i}`);
const WIDE_PARTS = {
  "a wide table": [`| ${columns.join(" | ")} |\n|${"---|".repeat(30)}\n`, "th:last-child"],
  "a wide formula": [`$$${columns.map((_, i) => `x_{${i}}`).join("+").repeat(3)}$$\n`, ".katex-html"],
  "a wide picture": ['<img alt="" width="2400" height="50" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">\n', "img"],
  "a long word": [`${"a".repeat(400)}\n`, "p"],
};
test.describe("a phone, where the page itself scrolls, shows all of what is wider than it (INV-140)", () => {
  test.use(touchDevice({ width: 390, height: 844 }));

  for (const [name, [markdown, selector]] of Object.entries(WIDE_PARTS))
    test(`INV-140 (1) should let the user scroll sideways to the end of ${name}`, async ({ page }) => {
      await page.goto("/");
      await renderMarkdown(page, markdown);
      await settled(page);
      await expect(page.locator(`#preview ${selector}`).first()).toBeVisible();
      // Why: Firefox shows the whole width at a smaller scale and needs no scrolling, so the end is looked for in what the window shows.
      // Why: The words of a line that is wider than its paragraph stand outside the box of the paragraph, so the boxes of the text are read.
      const restAfterScroll = () =>
        page.evaluate((part) => {
          window.scrollTo(document.documentElement.scrollWidth, 0);
          const range = document.createRange();
          range.selectNode(document.querySelector(`#preview ${part}`));
          return Math.max(...[...range.getClientRects()].map((box) => box.right)) - window.innerWidth;
        }, selector);
      // Why: WebKit scrolls by whole pixels of the scaled screen, which leaves up to 2 CSS pixels.
      await expect.poll(restAfterScroll).toBeLessThanOrEqual(2);
    });
});

test("INV-67 (3), INV-60 should take the bold off a part of Japanese italics at the second press, and tell a format that cannot go", async ({ page }) => {
  const source = "\u3053*\u65e5\u672c\u8a9e\u306e\u6587*\u3067 [link](https://a.example/)";
  await openEditMode(page, `${source}\n`);
  await page.locator("#preview p em").click();
  await expect(editor(page)).toBeFocused();
  const select = (part) =>
    editor(page).evaluate((el, text) => el.setSelectionRange(el.value.indexOf(text), el.value.indexOf(text) + text.length), part);
  await select("\u6587");
  await page.keyboard.press(`${MOD}+b`);
  await expect(editor(page)).toHaveValue(source.replace("\u6587*", "****\u6587***"));
  await page.keyboard.press(`${MOD}+b`);
  await expect(editor(page)).toHaveValue(source);
  await select("example");
  await page.keyboard.press(`${MOD}+b`);
  await expect(page.getByText("You can't use this format here.")).toBeVisible();
  await expect(editor(page)).toHaveValue(source);
});
