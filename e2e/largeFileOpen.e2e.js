import { test, expect, dropFile } from "./fixtures.js";

// Spec: INV-152, PRT-AJ25.

const BLOCK_LINES = 256;
const JSON_LINE_COUNT = 20_000;
const FAR_MATCH = "distantNeedle";
const jsonLines = [
  "{",
  '  "records": {',
  '    "values": [',
  ...Array.from({ length: JSON_LINE_COUNT - 9 }, (_, index) => {
    if (index === 15_000) return `      "${FAR_MATCH}",`;
    if (index === BLOCK_LINES - 4) return '      "beforeBorder",';
    if (index === BLOCK_LINES - 3) return '      "afterBorder",';
    return "      0,";
  }),
  "      {",
  '        "folded": 1',
  "      }",
  "    ]",
  "  },",
  '  "lastEntry": "end of JSON" }',
];
const JAPANESE_LINE_COUNT = 5_000;
const WIDE_LINE_INDEX = 4_300;
const japaneseLines = Array.from({ length: JAPANESE_LINE_COUNT }, (_, index) =>
  `value = "${"\u65e5\u672c\u8a9e".repeat(1 + index % 8)} ${index}"`,
);
japaneseLines[WIDE_LINE_INDEX] = `value = "${"\u754c".repeat(420)} rightEdge"`;

const CODE_VIEW_SELECTOR = "#preview > #codeViewBody";
const BLOCK_SELECTOR = `${CODE_VIEW_SELECTOR} > .code-line-block`;
const LINE_SELECTOR = `${BLOCK_SELECTOR} > .code-line`;
const preview = (page) => page.locator("#preview");
const codeView = (page) => page.locator(CODE_VIEW_SELECTOR);
const blocks = (page) => page.locator(BLOCK_SELECTOR);
const lastLine = (page) => page.locator(`${LINE_SELECTOR}:last-child`).last();

// Why: A chained scope query visits every block again for each lookup, even for the first row.
function lineAt(page, index) {
  const blockNumber = Math.floor(index / BLOCK_LINES) + 1;
  const lineNumber = index % BLOCK_LINES + 1;
  return page.locator(`${BLOCK_SELECTOR}:nth-child(${blockNumber}) > .code-line:nth-child(${lineNumber})`);
}

async function expectLineCount(page, count) {
  await expect.poll(() => page.evaluate((selector) => document.querySelectorAll(selector).length, LINE_SELECTOR)).toBe(count);
}

async function openCode(page, name, sourceLines) {
  await page.goto("/");
  await dropFile(page, { name, text: sourceLines.join("\n") });
  await expect.poll(() => page.evaluate(() => document.body.classList.contains("view-code"))).toBe(true);
  await expectLineCount(page, sourceLines.length);
  const first = lineAt(page, 0);
  await expect.poll(() => first.textContent()).toBe(sourceLines[0]);
  await expect(first).toBeInViewport();
}

async function openJapaneseCode(page, sourceLines = japaneseLines) {
  await openCode(page, "japanese.py", sourceLines);
  await expect(lineAt(page, 0).locator(".hljs-string")).toBeVisible();
}

function moveScrollbar(page, fraction) {
  return preview(page).evaluate((el, place) => {
    el.scrollTop = (el.scrollHeight - el.clientHeight) * place;
  }, fraction);
}

// Why: The colours come from the background and replace the rows, so a row that Playwright found can be gone before the page uses the row.
function centerLine(line) {
  return expect.poll(() => line.evaluate((el) => {
    if (el.isConnected) el.scrollIntoView({ block: "center", inline: "nearest" });
    return el.isConnected;
  })).toBe(true);
}

// Why: CSSOM gives the counter expression rather than the painted digits.
function counterAt(line) {
  return line.evaluate((el) => {
    const block = el.parentElement;
    const reset = Number(getComputedStyle(block.firstElementChild).counterReset.split(" ")[1]);
    return {
      number: reset + Array.from(block.children).indexOf(el) + 1,
      increment: getComputedStyle(el).counterIncrement,
      label: getComputedStyle(el, "::before").content,
    };
  });
}

async function expectCountersAt(page, numbers) {
  for (const number of numbers) {
    await expect.poll(() => counterAt(lineAt(page, number - 1))).toEqual({
      number,
      increment: expect.stringMatching(/^line(?: 1)?$/),
      label: "counter(line)",
    });
  }
}

async function expectPaintedBoundaryCounters(page) {
  const before = lineAt(page, BLOCK_LINES - 1);
  const after = lineAt(page, BLOCK_LINES);
  await centerLine(before);
  await expect(before).toBeInViewport();
  await expect(after).toBeInViewport();

  // Why: Comparing a small capture with literal labels tests counter painting on the same browser and font.
  let clip = null;
  await expect.poll(async () => clip = await before.evaluate((el) => {
    if (!el.isConnected) return null;
    const { left, top } = el.getBoundingClientRect();
    const gutter = getComputedStyle(el, "::before");
    return {
      x: Math.ceil(left + window.scrollX),
      y: Math.ceil(top + window.scrollY),
      width: Math.floor(parseFloat(gutter.width)),
      height: Math.floor(2 * parseFloat(gutter.lineHeight)) - 1,
    };
  })).not.toBeNull();
  const painted = await page.screenshot({ clip });
  const reference = await page.addStyleTag({ content: `
    #codeViewBody > .code-line-block:nth-child(1) > .code-line:last-child::before { content: "${BLOCK_LINES}"; }
    #codeViewBody > .code-line-block:nth-child(2) > .code-line:first-child::before { content: "${BLOCK_LINES + 1}"; }
  ` });
  try {
    const literal = await page.screenshot({ clip });
    expect(painted.equals(literal)).toBe(true);
  } finally {
    await reference.evaluate((el) => el.remove());
  }
}

test("AT-LFO-01 (INV-152) should defer distant layout and reach the final JSON line by End, the scroll position and the Index", async ({ page }) => {
  await openCode(page, "large.json", jsonLines);
  const first = lineAt(page, 0);
  const last = lastLine(page);
  await expect(last).toHaveText(/lastEntry/);
  await expect(last).not.toBeInViewport();
  await expect.poll(() => blocks(page).last().evaluate((el) => {
    const style = getComputedStyle(el);
    const expectedHeight = Number(style.getPropertyValue("--code-block-lines")) * parseFloat(style.lineHeight);
    const intrinsic = /^auto ([\d.]+)px$/.exec(style.containIntrinsicBlockSize);
    return {
      visibility: style.contentVisibility,
      containment: style.contain,
      hasExpectedHeight: intrinsic !== null && Math.abs(Number(intrinsic[1]) - expectedHeight) < 1,
    };
  })).toEqual({ visibility: "auto", containment: "none", hasExpectedHeight: true });
  const canReadSkippedLayout = await page.evaluate(() =>
    typeof ContentVisibilityAutoStateChangeEvent === "function" && typeof Element.prototype.checkVisibility === "function",
  );
  const hasLayout = () => last.evaluate((el) => el.checkVisibility({ contentVisibilityAuto: true }));
  if (canReadSkippedLayout) await expect.poll(hasLayout).toBe(false);

  await first.click({ position: { x: 80, y: 8 } });
  await page.keyboard.press("End");
  await expect(last).toBeInViewport();
  if (canReadSkippedLayout) await expect.poll(hasLayout).toBe(true);

  await moveScrollbar(page, 0);
  await expect(first).toBeInViewport();
  await moveScrollbar(page, 1);
  await expect(last).toBeInViewport();

  await moveScrollbar(page, 0);
  await expect(first).toBeInViewport();
  await page.locator("#indexBtn").click();
  await page.locator("#indexPanel").getByRole("button", { name: "lastEntry", exact: true }).click();
  await expect(last).toBeInViewport();
});

test("AT-LFO-09 (INV-144) (INV-152) should reach the document edges in illustrated Markdown and at the deferred end of large JSON", async ({ page }) => {
  await page.goto("/");
  const picture = encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="160" height="120"><rect width="160" height="120" fill="navy"/></svg>');
  const paragraphs = Array.from({ length: 80 }, (_, index) => `Paragraph ${index + 1}.`);
  await dropFile(page, {
    name: "edges.md",
    text: ["# Opening", `![First picture](data:image/svg+xml,${picture})`, ...paragraphs, `![Last picture](data:image/svg+xml,${picture})`, "Last paragraph."].join("\n\n"),
  });

  const index = page.locator("#indexBtn");
  const panel = page.locator("#indexPanel");
  const top = panel.getByRole("button", { name: "Top of document", exact: true });
  const bottom = panel.getByRole("button", { name: "Bottom of document", exact: true });
  const expectEnd = () => expect.poll(() => preview(page).evaluate((el) =>
    Math.abs(el.scrollHeight - el.clientHeight - el.scrollTop),
  )).toBeLessThanOrEqual(1);
  const expectStart = () => expect.poll(() => preview(page).evaluate((el) => el.scrollTop)).toBe(0);
  await expect.poll(() => preview(page).locator("img").evaluateAll((images) => images.map((image) => image.naturalWidth))).toEqual([160, 160]);

  await index.click();
  await expect(index).toHaveAttribute("data-stage", "full");
  await bottom.click();
  await expectEnd();
  await expect(preview(page).getByText("Last paragraph.", { exact: true })).toBeInViewport();
  await index.click();
  await expect(index).toHaveAttribute("data-stage", "current");
  await top.click();
  await expectStart();
  await expect(preview(page).getByRole("heading", { name: "Opening" })).toBeInViewport();
  await bottom.click();
  await expectEnd();

  await dropFile(page, { name: "edges.json", text: jsonLines.join("\n") });
  await expect(page.locator("body")).toHaveClass(/\bview-code\b/);
  await expectLineCount(page, JSON_LINE_COUNT);
  await expectStart();
  await expect(lineAt(page, 0)).toBeInViewport();
  await expect(index).toHaveAttribute("data-stage", "current");

  const last = lastLine(page);
  await expect(last).toHaveText(/lastEntry/);
  await expect.poll(() => blocks(page).last().evaluate((el) => getComputedStyle(el).contentVisibility)).toBe("auto");
  await expect(last).not.toBeInViewport();
  const canReadSkippedLayout = await page.evaluate(() =>
    typeof ContentVisibilityAutoStateChangeEvent === "function" && typeof Element.prototype.checkVisibility === "function",
  );
  const hasLayout = () => last.evaluate((el) => el.checkVisibility({ contentVisibilityAuto: true }));
  if (canReadSkippedLayout) await expect.poll(hasLayout).toBe(false);

  await bottom.click();
  await expect(last).toBeInViewport();
  if (canReadSkippedLayout) await expect.poll(hasLayout).toBe(true);
  await expectEnd();
  await top.click();
  await expectStart();
});

test("AT-LFO-02 (INV-152) should bring a far Find match into view and highlight the matching word", async ({ page }) => {
  await openCode(page, "large.json", jsonLines);
  const matchIndex = jsonLines.findIndex((line) => line.includes(FAR_MATCH));
  const match = lineAt(page, matchIndex);
  await expect.poll(() => page.evaluate(({ selector, word }) =>
    Array.from(document.querySelectorAll(selector), (line, index) => line.textContent.includes(word) ? index : -1)
      .filter((index) => index !== -1),
  { selector: LINE_SELECTOR, word: FAR_MATCH })).toEqual([matchIndex]);
  await expect(match).not.toBeInViewport();
  await page.locator("#findBtn").click();
  await page.locator("#findInput").fill(FAR_MATCH);
  await expect(page.locator("#findCount")).toHaveText("1 / 1");
  await expect(match).toHaveClass(/\bfind-hit\b/);
  await expect(match).toBeInViewport();
  await expect.poll(() => match.evaluate((el) =>
    [...(CSS.highlights?.get("grsmd-find-current") ?? [])].map((range) =>
      el.isConnected && el.contains(range.startContainer) && el.contains(range.endContainer) ? range.toString() : null,
    ),
  )).toEqual([FAR_MATCH]);
});

test("AT-LFO-03 (INV-152) should copy exact text across a block boundary", { tag: "@alone" }, async ({ page }) => {
  await openCode(page, "large.json", jsonLines);
  await centerLine(lineAt(page, BLOCK_LINES - 1));
  await expect(lineAt(page, BLOCK_LINES)).toBeInViewport();
  await codeView(page).evaluate((root) => {
    const [first, second] = root.querySelectorAll(":scope > .code-line-block");
    const start = first.lastElementChild;
    const end = second.firstElementChild;
    const range = document.createRange();
    range.setStart(start, 0);
    range.setEnd(end, end.childNodes.length);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await page.keyboard.press("ControlOrMeta+c");
  // Why: A real paste checks the browser's default copy on each engine without a clipboard permission API.
  await page.evaluate(() => {
    const receiver = document.createElement("textarea");
    receiver.id = "copiedText";
    document.body.append(receiver);
    receiver.focus({ preventScroll: true });
  });
  await page.keyboard.press("ControlOrMeta+v");
  await expect(page.locator("#copiedText")).toHaveValue(jsonLines.slice(BLOCK_LINES - 1, BLOCK_LINES + 1).join("\n"));
});

test("AT-LFO-04 (INV-152) should reach the last glyph of a long Japanese line by horizontal scrolling", async ({ page }) => {
  await openJapaneseCode(page);
  const wideLine = lineAt(page, WIDE_LINE_INDEX);
  await expect(wideLine).not.toBeInViewport();
  await preview(page).evaluate((el) => { el.scrollLeft = el.scrollWidth; });
  await expect.poll(() => preview(page).evaluate((el) => el.scrollLeft)).toBeGreaterThan(1_000);

  await moveScrollbar(page, WIDE_LINE_INDEX / (JAPANESE_LINE_COUNT - 1));
  await expect(wideLine).toBeInViewport();
  await expect.poll(() => wideLine.textContent()).toBe(japaneseLines[WIDE_LINE_INDEX]);
  await expect.poll(() => wideLine.evaluate((el, marker) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const start = node.data.indexOf(marker);
      if (start < 0) continue;
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + marker.length);
      const { left, right, width } = range.getBoundingClientRect();
      const scroller = el.closest("#preview");
      const edge = scroller.getBoundingClientRect().left + scroller.clientLeft;
      return { hasWidth: width > 0, isLeftVisible: left >= edge - 2, isRightVisible: right <= edge + scroller.clientWidth + 2 };
    }
    return null;
  }, "rightEdge")).toEqual({ hasWidth: true, isLeftVisible: true, isRightVisible: true });
});

test("AT-LFO-05 (INV-152) should lay out all JSON lines with continuous numbering in print", async ({ page }) => {
  await openCode(page, "large.json", jsonLines);
  await page.emulateMedia({ media: "print" });
  await expect(codeView(page).locator(".code-width-probe")).toBeHidden();
  await expect.poll(() => page.evaluate((selector) =>
    Array.from(document.querySelectorAll(selector), (line) => line.textContent), LINE_SELECTOR,
  )).toEqual(jsonLines);
  await expect.poll(() => page.evaluate((selector) => Array.from(document.querySelectorAll(selector), (el) => {
    const style = getComputedStyle(el);
    return [Number(getComputedStyle(el.firstElementChild).counterReset.split(" ")[1]), style.contentVisibility, el.offsetHeight > 0];
  }), BLOCK_SELECTOR)).toEqual(Array.from({ length: Math.ceil(JSON_LINE_COUNT / BLOCK_LINES) }, (_, index) =>
    [index * BLOCK_LINES, "visible", true],
  ));
  await expect.poll(() => page.evaluate(({ selector, blockLines }) => {
    const elements = document.querySelectorAll(selector);
    const invalidLines = [];
    let previousTop = -Infinity;
    for (const [index, el] of elements.entries()) {
      const { top, width, height } = el.getBoundingClientRect();
      const block = el.parentElement;
      const isBlockStart = el === block.firstElementChild;
      const isExpectedBlockStart = index % blockLines === 0;
      const isAtBlockTop = !isBlockStart || Math.abs(top - block.getBoundingClientRect().top) < 1;
      const hasLayout = width > 0 && height > 0 && top > previousTop;
      if (!hasLayout || !isAtBlockTop || isBlockStart !== isExpectedBlockStart) invalidLines.push(index + 1);
      previousTop = top;
    }
    return invalidLines;
  }, { selector: LINE_SELECTOR, blockLines: BLOCK_LINES })).toEqual([]);
  await expectCountersAt(page, [1, BLOCK_LINES, BLOCK_LINES + 1, JSON_LINE_COUNT]);
});

test("AT-LFO-06 (INV-152) should keep the reading line in place through a theme change and resize", async ({ page }) => {
  await page.setViewportSize({ width: 1_200, height: 780 });
  await page.emulateMedia({ colorScheme: "light" });
  await openJapaneseCode(page);
  await expect(page.locator("body")).toHaveClass(/\bdark\b/);
  const readingLine = lineAt(page, 3_600);
  await centerLine(readingLine);
  await expect(readingLine).toBeInViewport();
  const top = () => readingLine.evaluate((el) => el.getBoundingClientRect().top - el.closest("#preview").getBoundingClientRect().top);
  const initialTop = await top();

  await page.locator("#renderLight").click();
  await expect(page.locator("body")).not.toHaveClass(/\bdark\b/);
  await expect.poll(async () => Math.abs((await top()) - initialTop)).toBeLessThanOrEqual(2);
  await page.setViewportSize({ width: 920, height: 670 });
  await expect.poll(async () => Math.abs((await top()) - initialTop)).toBeLessThanOrEqual(2);
});

// Why: Beside other tests, WebKit on Windows often stops the frames of a page this long, and then nothing is painted (RVF-228).
test("AT-LFO-07 (INV-152) should renumber large JSON after folding and unfolding", { tag: "@alone" }, async ({ page }) => {
  await openCode(page, "large.json", jsonLines);
  const command = async (index) => {
    await page.locator("#commandsBtn").click();
    await page.locator("#codeCommandPalette button").nth(index).click();
    await page.keyboard.press("Escape");
  };
  await command(0);
  await expectLineCount(page, JSON_LINE_COUNT - 2);
  await expect(lineAt(page, JSON_LINE_COUNT - 6)).toHaveText('{ "folded": 1 }');
  await centerLine(lastLine(page));
  await expectCountersAt(page, [JSON_LINE_COUNT - 2]);
  await expectPaintedBoundaryCounters(page);
  await expectCountersAt(page, [BLOCK_LINES, BLOCK_LINES + 1]);

  await command(1);
  await expectLineCount(page, JSON_LINE_COUNT);
  await expect(lineAt(page, JSON_LINE_COUNT - 5)).toHaveText('"folded": 1');
  await centerLine(lastLine(page));
  await expectCountersAt(page, [JSON_LINE_COUNT]);
  await expectPaintedBoundaryCounters(page);
  await expectCountersAt(page, [BLOCK_LINES, BLOCK_LINES + 1]);
});

test("AT-LFO-08 (INV-152) should keep horizontal scroll position and range within 2 px through blocks with wide glyphs and hidden marks", async ({ page }) => {
  const sourceLines = japaneseLines.map((line, index) =>
    index < 59 ? `value = "${"\u65e5".repeat(160)} ${index}"` : line,
  );
  sourceLines[4_700] = `value = "${"a\u200b".repeat(240)}"`;
  await openJapaneseCode(page, sourceLines);
  const sweep = await preview(page).evaluate(async (el) => {
    const blocks = el.querySelectorAll(":scope > #codeViewBody > .code-line-block");
    el.scrollLeft = el.scrollWidth;
    const startLeft = el.scrollLeft;
    const startWidth = el.scrollWidth;
    let largestShift = 0;
    // Why: The second frame lets the browser paint the newly reached block before its width is read.
    const readShift = async () => {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      largestShift = Math.max(largestShift, Math.abs(el.scrollLeft - startLeft), Math.abs(el.scrollWidth - startWidth));
    };
    for (const block of blocks) {
      el.scrollTop += block.getBoundingClientRect().top - el.getBoundingClientRect().top;
      await readShift();
    }
    el.scrollTop = el.scrollHeight;
    await readShift();
    return { startLeft, largestShift };
  });
  expect(sweep.startLeft).toBeGreaterThan(1_000);
  expect(sweep.largestShift).toBeLessThanOrEqual(2);
  await expect(lastLine(page)).toBeInViewport();
});
