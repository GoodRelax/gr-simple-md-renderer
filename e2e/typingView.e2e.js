import { test, expect, renderMarkdown, settled } from "./fixtures.js";

// Spec: INV-40, INV-84, PRT-AG04.
// Why: On the owner's iPad (beta2), after a tap in edit mode, the first key moved the caret to the start of the block, and the next key moved it back.
// Why: Playwright's WebKit does not show that move itself, so these tests check what led to it: the editor was made one line high ("auto") at each key to be measured, and a view that the browser moves at an insert (WebKit far off, at a hard break in a long paragraph; Chromium's scroll anchoring a line) was not put back.

test.beforeEach(() => test.slow());

const LONG_PARAGRAPH = Array.from({ length: 1500 }, (_, n) => (n === 1200 ? "TARGET" : `word${n}`)).join(" ");
const CODE_LINES = Array.from({ length: 160 }, (_, n) => (n === 120 ? "target_line = 120" : `line_${n} = ${n}`));
const DOC = [
  "# Typing keeps the view",
  "",
  ...Array.from({ length: 20 }, (_, n) => `Filler paragraph ${n}.\n`),
  LONG_PARAGRAPH,
  "",
  "```python",
  ...CODE_LINES,
  "```",
  "",
  // Why: The long tail puts the end of the document far below what is shown.
  ...Array.from({ length: 200 }, (_, n) => `Tail paragraph ${n}.\n`),
].join("\n");

/** Summary: The function shall return the centre of the first rendered character of text in the preview. */
async function renderedChar(page, text) {
  return page.evaluate((text) => {
    const walker = document.createTreeWalker(document.querySelector("#preview"), NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const i = node.data.indexOf(text);
      if (i < 0) continue;
      const range = document.createRange();
      range.setStart(node, i);
      range.setEnd(node, i + 1);
      const r = range.getClientRects()[0];
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }
    return null;
  }, text);
}

/** Summary: The function shall return the position of the view, which is that of the document when it scrolls (touch), else that of the preview. */
function viewPos(page) {
  return page.evaluate(() => {
    const preview = document.querySelector("#preview");
    return preview.scrollHeight > preview.clientHeight ? preview.scrollTop : window.scrollY;
  });
}

/** Summary: The function shall scroll the view so that text stands at the given top on screen. */
async function scrollTextTo(page, text, top) {
  const at = await renderedChar(page, text);
  await page.evaluate((dy) => {
    const preview = document.querySelector("#preview");
    if (preview.scrollHeight > preview.clientHeight) preview.scrollTop += dy;
    else window.scrollBy(0, dy);
  }, at.y - top);
}

/**
 * Summary: The function shall note every height that the open editor is given from now on, which heightsSince() returns in order, with the height it has now as the last.
 * Why: The style changes are noted with their old values, so a height that is set and changed again in the same task is seen too.
 */
async function recordHeights(page) {
  await page.evaluate(() => {
    const ta = document.querySelector("#preview textarea.md-block-editor");
    const heightOf = (style) => (/(?:^|;)\s*height:\s*([^;]+)/.exec(style ?? "") ?? [])[1]?.trim() ?? "";
    window.__e2eHeights = [];
    window.__e2eNoteHeights = (records) => {
      for (const r of records) window.__e2eHeights.push(heightOf(r.oldValue));
    };
    window.__e2eHeightObserver = new MutationObserver(window.__e2eNoteHeights);
    window.__e2eHeightOf = () => heightOf(ta.getAttribute("style"));
    window.__e2eHeightObserver.observe(ta, { attributes: true, attributeFilter: ["style"], attributeOldValue: true });
  });
}

function heightsSince(page) {
  return page.evaluate(() => {
    window.__e2eNoteHeights(window.__e2eHeightObserver.takeRecords());
    return [...window.__e2eHeights, window.__e2eHeightOf()];
  });
}

/** Summary: The function shall return, for the open editor, the caret, the text around it, the view and the editor's own scroll. */
async function editorState(page) {
  return {
    view: await viewPos(page),
    ...(await page.evaluate(() => {
      const ta = document.querySelector("#preview textarea.md-block-editor");
      const caret = ta.selectionStart;
      return { caret, around: ta.value.slice(Math.max(0, caret - 8), caret) + "|" + ta.value.slice(caret, caret + 8), innerScroll: ta.scrollTop };
    })),
  };
}

/**
 * Summary: The function shall type keys, and check that each leaves the view where it was and the editor unscrolled, and that the editor is never made shorter than its text.
 * Why: When the browser moves the view in the insert, the app puts it back in the same task, before anything is drawn.
 */
async function typeKeepingView(page, browserName, name, keys) {
  const opened = await editorState(page);
  await recordHeights(page);
  const openedHeight = parseFloat(await page.evaluate(() => window.__e2eHeightOf()));
  const typed = [];
  for (const key of keys) {
    await page.keyboard.press(key);
    typed.push({ key, ...(await editorState(page)) });
  }
  const heights = await heightsSince(page);
  console.log(`${browserName} ${name}: opened ${JSON.stringify(opened)}, typed ${JSON.stringify(typed)}, heights ${JSON.stringify(heights)}`);
  // Why: At a height of "auto" WebKit shows the caret where it is in the short editor, and the view goes there (the iPad, beta2).
  for (const h of heights) {
    expect(h, JSON.stringify(heights)).toMatch(/^\d+(\.\d+)?px$/);
    expect(parseFloat(h), JSON.stringify(heights)).toBeGreaterThanOrEqual(openedHeight);
  }
  for (const s of typed) {
    expect(Math.abs(s.view - opened.view), s.key).toBeLessThanOrEqual(1);
    expect(s.innerScroll, s.key).toBe(0);
  }
  return { opened, typed };
}

test.describe("touch: [Edit], then a tap opens the block", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 820, height: 1180 } });

  /**
   * Summary: The function shall tap a point of the page, in CSS pixels of the layout viewport.
   * Why: The page has no viewport meta, so a mobile profile lays it out 980 px wide and shows it scaled, and Playwright's WebKit takes the tap in the scaled screen pixels (Chromium in CSS pixels).
   */
  async function tapAt(page, browserName, x, y) {
    const scale = browserName === "webkit" ? await page.evaluate(() => window.visualViewport.scale) : 1;
    await page.touchscreen.tap(x * scale, y * scale);
  }

  for (const c of [
    { name: "a paragraph", text: "TARGET" },
    { name: "a code block", text: "target_line" },
  ]) {
    test(`INV-40, INV-84, PRT-AG04 should keep the caret and the view from the first key on while typing in ${c.name}`, async ({ page, browserName }) => {
      await page.goto("/");
      await renderMarkdown(page, DOC);
      await settled(page);
      const button = await page.locator("#editBtn").boundingBox();
      await tapAt(page, browserName, button.x + button.width / 2, button.y + button.height / 2);
      await expect(page.locator("body")).toHaveClass(/\bedit-mode\b/);
      await settled(page);
      await scrollTextTo(page, c.text, 500);
      const at = await renderedChar(page, c.text);
      await tapAt(page, browserName, at.x + 1, at.y);
      const editor = page.locator("#preview textarea.md-block-editor");
      await expect(editor).toBeFocused();
      await settled(page);
      // Why: The tapped block has to start above the view now, so that a scroll to its start would be a jump.
      expect(await editor.evaluate((ta) => ta.getBoundingClientRect().top)).toBeLessThan(0);
      const { opened, typed } = await typeKeepingView(page, browserName, c.name, ["x", "y", "Enter", "z"]);
      expect(opened.around.replace("|", "")).toContain(c.text.slice(0, 4));
      // Why: The letters go in at the tapped place, and the caret stays after them.
      expect(typed[0].caret).toBe(opened.caret + 1);
      expect(typed[1].caret).toBe(opened.caret + 2);
      expect(typed[3].around).toMatch(/z\|/);
      // Why: The Backspace takes the z away, so the editor is measured short, and the view must stay where it was.
      await page.keyboard.press("Backspace");
      const deleted = await editorState(page);
      expect(deleted.caret).toBe(typed[3].caret - 1);
      expect(Math.abs(deleted.view - opened.view)).toBeLessThanOrEqual(1);
      expect(deleted.innerScroll).toBe(0);
    });
  }
});

/**
 * Summary: The function shall return the place of the caret's line in the open editor on screen, and the top and bottom of what the preview shows.
 * Why: A hidden copy of the editor's text up to the caret, with a mark after it, gives the place of the line.
 */
function caretLine(page) {
  return page.evaluate(() => {
    const ta = document.querySelector("#preview textarea.md-block-editor");
    const preview = document.querySelector("#preview");
    const style = getComputedStyle(ta);
    const copy = document.createElement("div");
    for (const p of ["boxSizing", "width", "fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing", "paddingTop", "paddingRight", "paddingLeft", "tabSize", "whiteSpace", "overflowWrap"]) copy.style[p] = style[p];
    Object.assign(copy.style, { position: "absolute", visibility: "hidden", top: "0", left: "0" });
    const mark = document.createElement("span");
    mark.textContent = "|";
    copy.append(ta.value.slice(0, ta.selectionStart), mark);
    document.body.append(copy);
    const top = ta.getBoundingClientRect().top + mark.getBoundingClientRect().top - copy.getBoundingClientRect().top;
    const bottom = top + mark.getBoundingClientRect().height;
    copy.remove();
    const shownTop = preview.getBoundingClientRect().top;
    return { top, bottom, shownTop, shownBottom: shownTop + preview.clientHeight };
  });
}

test.describe("mouse: a double click opens the block", () => {
  async function openAt(page, text, top) {
    await page.goto("/");
    await renderMarkdown(page, DOC);
    await settled(page);
    await scrollTextTo(page, text, top);
    const at = await renderedChar(page, text);
    await page.mouse.dblclick(at.x + 1, at.y);
    await expect(page.locator("#preview textarea.md-block-editor")).toBeFocused();
    await settled(page);
  }

  test("INV-40, INV-71 should keep the view at letters and hard breaks in the middle of a long paragraph", async ({ page, browserName }) => {
    await openAt(page, "TARGET", 300);
    await typeKeepingView(page, browserName, "long paragraph", ["x", "Enter", "y", "Enter", "z"]);
  });

  test("INV-40 should scroll the least that shows the caret at a hard break on the last line shown", async ({ page, browserName }) => {
    await openAt(page, "TARGET", 300);
    // Why: The caret's line has to be the last one shown.
    const opened = await caretLine(page);
    await page.evaluate((dy) => (document.querySelector("#preview").scrollTop += dy), opened.bottom - opened.shownBottom + 2);
    await settled(page);
    const before = await viewPos(page);
    await page.keyboard.press("Enter");
    const after = await viewPos(page);
    const typed = await caretLine(page);
    console.log(`${browserName} bottom edge: view ${before} -> ${after}, caret line ${JSON.stringify(typed)}`);
    // Why: The least move that shows the caret's line is a line or so, and not a jump.
    expect(after).toBeGreaterThan(before);
    expect(after - before).toBeLessThanOrEqual(2 * (opened.bottom - opened.top) + 2);
    expect(typed.top).toBeGreaterThanOrEqual(typed.shownTop - 1);
    expect(typed.bottom).toBeLessThanOrEqual(typed.shownBottom + 1);
  });

  test("INV-40 should keep the caret's line in view at each of three hard breaks one after another on the last line shown of a long paragraph", async ({ page, browserName }) => {
    // Why: With this text Chromium and WebKit do not move the view either (measured 2026-12-20), so the app's own move is tested in every browser.
    const paragraphs = Array.from({ length: 60 }, (_, n) => (n === 30 ? `START ${"lorem ipsum dolor ".repeat(400)}` : `Para ${n}`));
    await page.goto("/");
    await renderMarkdown(page, paragraphs.join("\n\n"));
    await settled(page);
    await scrollTextTo(page, "START", 100);
    await page.mouse.dblclick(120, 500);
    await expect(page.locator("#preview textarea.md-block-editor")).toBeFocused();
    await settled(page);
    const opened = await caretLine(page);
    await page.evaluate((dy) => (document.querySelector("#preview").scrollTop += dy), opened.bottom - opened.shownBottom + 2);
    await settled(page);
    let before = await viewPos(page);
    for (let n = 1; n <= 3; n++) {
      await page.keyboard.press("Enter");
      const typed = await caretLine(page);
      const after = await viewPos(page);
      console.log(`${browserName} hard break ${n}: view ${before} -> ${after}, caret line ${JSON.stringify(typed)}`);
      expect(typed.bottom, `break ${n}`).toBeLessThanOrEqual(typed.shownBottom + 1);
      expect(after - before, `break ${n}`).toBeLessThanOrEqual(2 * (opened.bottom - opened.top) + 2);
      before = after;
    }
  });

  for (const blank of [false, true]) {
    test(`INV-40 should keep the view at Backspace at the start of a line and at Undo in the middle of a tall code block ${blank ? "of mostly blank lines" : "full of text"}`, async ({ page, browserName }) => {
      // Why: The editor is made short to be measured then, and Chromium's scroll anchoring moved the view by its height (2,300 px at an Undo, measured 2026-12-20).
      const lines = Array.from({ length: 110 }, (_, n) => (blank && n % 22 !== 0 ? "" : `line_${n} = ${n}`));
      const filler = Array.from({ length: 40 }, (_, n) => `Para ${n}`).join("\n\n");
      await page.goto("/");
      await renderMarkdown(page, [filler, ["```text", ...lines, "```"].join("\n"), filler].join("\n\n"));
      await settled(page);
      await page.evaluate(() => {
        const preview = document.querySelector("#preview");
        preview.scrollTop += preview.querySelector("pre").getBoundingClientRect().top - 100;
      });
      await page.mouse.dblclick(80, 130);
      const editor = page.locator("#preview textarea.md-block-editor");
      await expect(editor).toBeFocused();
      await settled(page);
      // Why: The caret is at the start of line 60, in the middle of the screen, so that a jump either way shows.
      await editor.evaluate((ta) => {
        const at = ta.value.split("\n").slice(0, 60).join("\n").length + 1;
        ta.setSelectionRange(at, at);
      });
      const placed = await caretLine(page);
      await page.evaluate((dy) => (document.querySelector("#preview").scrollTop += dy), placed.top - (placed.shownTop + placed.shownBottom) / 2);
      await settled(page);
      const before = await viewPos(page);
      const moves = [];
      for (const key of ["Enter", `${process.platform === "darwin" ? "Meta" : "Control"}+z`, "Backspace", "Backspace", "x"]) {
        await page.keyboard.press(key);
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); // Why: The browser shows the caret after the input event.
        moves.push((await viewPos(page)) - before);
      }
      console.log(`${browserName} tall code block, blank ${blank}: ${moves.join(", ")}`);
      for (const move of moves) expect(Math.abs(move), moves.join(", ")).toBeLessThanOrEqual(1);
    });
  }
});
