import { test, expect, renderMarkdown, settled, dropFile } from "./fixtures.js";

// Search and replace (INV-80, owner rulings S1 to S14, 2026-10-25) in a real
// browser: the source is searched, Down / Up move, Enter does nothing, a big
// table goes to the right row, Esc closes in its order, replacing is for the
// edit mode and one Undo takes it back, the code view searches its lines,
// and nothing of it is printed.

test.beforeEach(async ({ page }) => {
  test.slow();
  await page.goto("/");
});

/** The count beside the query, once it reads expected. */
async function expectCount(page, expected) {
  await expect(page.locator("#searchCount")).toHaveText(expected);
}

/** The text of the current match and the first cell of its table row. */
async function currentMatch(page) {
  return page.evaluate(() => {
    const range = [...(CSS.highlights.get("grsmd-search-current") ?? [])][0];
    if (!range) return null;
    const box = range.getBoundingClientRect();
    const view = document.querySelector("#preview").getBoundingClientRect();
    return {
      text: range.toString(),
      row: range.startContainer.parentElement.closest("tr")?.cells[0].textContent ?? null,
      inView: box.top >= view.top && box.bottom <= view.bottom && box.left >= view.left && box.right <= view.right,
    };
  });
}

const DOC = "# Alpha\n\nThe cat sat.\n\n## Beta\n\nA cat and a cat.\n\n```js\nconst cat = 1;\n```\n";

test("INV-80 (3)(4)(6)(7): f opens it; the source is searched as you type; Down / Up move round the ends; Enter does nothing; Esc in the box closes it", async ({ page }) => {
  await renderMarkdown(page, DOC);
  await settled(page);
  await page.locator("#preview").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("f");
  const input = page.locator("#searchInput");
  await expect(input).toBeFocused();
  await input.pressSequentially("cat");
  await expectCount(page, "1 / 4"); // the code block's source counts too (S3)
  expect((await currentMatch(page)).text).toBe("cat");
  await input.press("ArrowDown");
  await expectCount(page, "2 / 4");
  await input.press("ArrowUp");
  await input.press("ArrowUp");
  await expectCount(page, "4 / 4");
  await input.press("Enter");
  await expectCount(page, "4 / 4");
  await input.press("Escape");
  await expect(page.locator("#searchPanel")).toBeHidden();
});

test("INV-80 (2)(3): a regular expression is searched when typing stops; an invalid one says so", async ({ page }) => {
  await renderMarkdown(page, DOC);
  await settled(page);
  await page.locator("#searchBtn").click();
  await page.locator("#searchRegex").click();
  const input = page.locator("#searchInput");
  await input.fill("^## (\\w+)$");
  await expectCount(page, "1 / 1");
  await input.fill("(");
  await expectCount(page, "Invalid pattern");
});

test("INV-80 (4): a big table: the n-th match goes to its own row, also to the right edge of a wide row", async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 700 });
  const rows = Array.from({ length: 400 }, (_, i) => `| r${i + 1} | value ${(i + 1) % 10} | ${"lorem ipsum dolor sit amet ".repeat(3)} | far right ${i + 1} |`);
  await renderMarkdown(page, ["# Big table", "", "| No | Value | Text | End |", "| --- | --- | --- | --- |", ...rows, ""].join("\n"));
  await settled(page);
  await page.locator("#searchBtn").click();
  const input = page.locator("#searchInput");
  await input.fill("value 7");
  await expectCount(page, "1 / 40");
  for (let i = 0; i < 25; i++) await input.press("ArrowDown");
  await expectCount(page, "26 / 40");
  await expect.poll(async () => (await currentMatch(page))?.row).toBe("r257");
  expect((await currentMatch(page)).inView).toBe(true);
  await input.fill("far right 333");
  await expectCount(page, "1 / 1");
  await expect.poll(async () => (await currentMatch(page))?.inView).toBe(true);
});

test("INV-80 (5): replacing: edit mode only, Replace goes on, All counts in a toast, one Ctrl+Z takes it back; Enter in the replace box does nothing", async ({ page }) => {
  await renderMarkdown(page, DOC);
  await settled(page);
  await page.locator("#searchBtn").click();
  await expect(page.locator("#replaceAllBtn")).toBeDisabled();
  await page.locator("#searchInput").press("Escape");

  await page.locator("#editBtn").click();
  await page.keyboard.press("Control+f");
  const input = page.locator("#searchInput");
  await expect(input).toBeFocused();
  await input.fill("cat");
  await expectCount(page, "1 / 4");
  const replace = page.locator("#replaceInput");
  await replace.fill("dog");
  await replace.press("Enter");
  await expectCount(page, "1 / 4");
  await page.locator("#replaceOneBtn").click();
  await expectCount(page, "1 / 3");
  await expect(page.locator("#preview")).toContainText("The dog sat.");
  await page.locator("#replaceAllBtn").click();
  await expect(page.locator(".toast").last()).toHaveText("Replaced 3.");
  await expect(page.locator("#preview")).toContainText("A dog and a dog.");

  await page.locator("#preview").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Control+z");
  await expect(page.locator("#preview")).toContainText("A cat and a cat.");
  await expect(page.locator("#preview")).toContainText("The dog sat.");
});

test("INV-80 (6), INV-77 (4): Esc outside the box: the palette, then Search, then the Index", async ({ page }) => {
  await renderMarkdown(page, DOC);
  await settled(page);
  await page.locator("#indexBtn").click();
  await page.locator("#searchBtn").click();
  await page.locator("#editBtn").click();
  await page.locator("#preview").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Escape");
  await expect(page.locator(".edit-palette")).toBeHidden();
  await expect(page.locator("#searchPanel")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#searchPanel")).toBeHidden();
  await expect(page.locator("#indexPanel")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#indexPanel")).toBeHidden();
});

test("INV-80 (1)(5)(8): the code view searches its lines and has no replace row; nothing of Search is printed", async ({ page }) => {
  await dropFile(page, { name: "a.py", text: "a = 1\ncat = 2\nprint(cat)\n" });
  await expect(page.locator("body")).toHaveClass(/\bview-code\b/);
  await page.locator("#searchBtn").click();
  await expect(page.locator("#replaceRow")).toBeHidden();
  await page.locator("#searchInput").fill("cat");
  await expectCount(page, "1 / 2");
  await expect(page.locator(".search-hit")).toHaveText("cat = 2");
  await page.emulateMedia({ media: "print" });
  await expect(page.locator("#sidePanels")).toBeHidden();
  await expect(page.locator(".search-hit")).toHaveCSS("outline-style", "none");
});

// Spec: INV-46.
// Summary: The constant shall be positionTolerancePx of the spec.
const POSITION_TOLERANCE_PX = 2;
const WORDS = "lorem ipsum dolor sit amet consectetur ".repeat(4);
// Summary: The document shall have two matches in each paragraph, and after one in five a paragraph that is the match alone, which goes when it is replaced by nothing.
const MANY = Array.from({ length: 60 }, (_, i) => `P${i} needle ${WORDS} needle end.\n\n${i % 5 === 2 ? "needle\n\n" : ""}`).join("");
const LONG = "a much longer text ".repeat(8).trim();

/** Summary: The function shall show MANY in edit mode with the 41st match (in P18) as the current one, and return what reads the top of P18. */
async function atTheMiddle(page, isRegex) {
  await page.setViewportSize({ width: 700, height: 600 });
  await renderMarkdown(page, MANY);
  await settled(page);
  await page.locator("#editBtn").click();
  await page.locator("#searchBtn").click();
  if (isRegex) await page.locator("#searchRegex").click();
  const input = page.locator("#searchInput");
  await input.fill(isRegex ? "n(ee)dle" : "needle");
  await expectCount(page, "1 / 132");
  for (let i = 0; i < 40; i++) await input.press("ArrowDown");
  await expectCount(page, "41 / 132");
  await expect(page.locator(".search-hit")).toContainText("P18 ");
  await settled(page);
  return () => page.evaluate(() => [...document.querySelectorAll("#preview > .md-block")].find((block) => block.textContent.startsWith("P18 ")).getBoundingClientRect().top);
}

for (const isRegex of [false, true])
  for (const [name, value] of [["shorter", "n"], ["longer", isRegex ? `$1 ${LONG}` : LONG], ["empty", ""]])
    test(`INV-46, INV-80 (5): All with a match in the middle as the current one, ${isRegex ? "a regular expression" : "a plain query"}, a text that is ${name}: its paragraph stays where it is on screen, and Undo and Redo keep it there`, async ({ page }) => {
      const topOf = await atTheMiddle(page, isRegex);
      const before = await topOf();
      await page.locator("#replaceInput").fill(value);
      const stays = async (step) => {
        await settled(page);
        expect(Math.abs((await topOf()) - before), step).toBeLessThanOrEqual(POSITION_TOLERANCE_PX);
      };
      await page.locator("#replaceAllBtn").click();
      await expect(page.locator(".toast").last()).toHaveText("Replaced 132.");
      await stays("All");
      await expect(page.locator("#preview")).not.toContainText("needle");
      await page.evaluate(() => document.activeElement.blur());
      await page.keyboard.press("ControlOrMeta+z");
      await expect(page.locator("#preview")).toContainText("needle");
      await stays("Undo");
      await page.keyboard.press("ControlOrMeta+Shift+z");
      await expect(page.locator("#preview")).not.toContainText("needle");
      await stays("Redo");
    });

test("INV-80 (4-r)(5-l): Replace one by one: each time the next match comes to a quarter of the view, for a longer and an empty text", async ({ page }) => {
  await atTheMiddle(page, false);
  for (const value of [LONG, ""]) {
    await page.locator("#replaceInput").fill(value);
    // Why: The 41st to the 44th match are P18's two, P19's two, and so on, and the count goes down by one each time.
    for (let i = 0; i < 4; i++) {
      const total = Number((await page.locator("#searchCount").textContent()).split(" / ")[1]);
      await page.locator("#replaceOneBtn").click();
      await expectCount(page, `41 / ${total - 1}`);
      await settled(page);
      const [top, wanted] = await page.evaluate(() => {
        const range = [...CSS.highlights.get("grsmd-search-current")][0];
        const from = document.querySelector("#preview").getBoundingClientRect().top;
        return [range.getBoundingClientRect().top, from + (innerHeight - from) / 4];
      });
      expect(Math.abs(top - wanted), `${value.length} ${i}`).toBeLessThanOrEqual(POSITION_TOLERANCE_PX);
    }
  }
});

/** Summary: The function shall return the top on screen of the block whose text starts with the label. */
const topOfBlock = (page, label) =>
  page.evaluate((label) => [...document.querySelectorAll("#preview > .md-block")].find((block) => block.textContent.startsWith(label)).getBoundingClientRect().top, label);

/** Summary: The function shall return the start of the first numbered paragraph that starts in what is shown. */
const firstInView = (page) =>
  page.evaluate(() => {
    const from = document.querySelector("#preview").getBoundingClientRect().top;
    const block = [...document.querySelectorAll("#preview > .md-block")].find((block) => /^[A-Z]\d+ /.test(block.textContent) && block.getBoundingClientRect().top >= from);
    return /^[A-Z]\d+ /.exec(block.textContent)[0];
  });

/** Summary: The function shall do the steps ("All", "Undo", "Redo") and check after each that the block keeps its top. */
async function staysThrough(page, label, steps) {
  await settled(page);
  const before = await topOfBlock(page, label);
  for (const [i, step] of steps.entries()) {
    if (step === "All") await page.locator("#replaceAllBtn").click();
    else {
      await page.evaluate(() => document.activeElement.blur());
      await page.keyboard.press(step === "Undo" ? "ControlOrMeta+z" : "ControlOrMeta+Shift+z");
    }
    await page.waitForTimeout(100); // Why: A regular expression is replaced in the background, and nothing changes until then.
    await settled(page);
    expect.soft(Math.abs((await topOfBlock(page, label)) - before), `${i + 1}: ${step}`).toBeLessThanOrEqual(POSITION_TOLERANCE_PX);
  }
}

async function wheel(page, y) {
  await page.mouse.move(150, 400);
  await page.mouse.wheel(0, y);
  await page.waitForTimeout(500);
  await settled(page);
}

for (const [way, y] of [["down", 1500], ["up", -1500]])
  for (const [name, value] of [["shorter", "n"], ["longer", LONG], ["empty", ""]])
    test(`INV-46 (20)(21): scrolled ${way} from the current match, All with a text that is ${name}: the paragraph read stays where it is, and Undo and Redo keep it there`, async ({ page }) => {
      await atTheMiddle(page, false);
      await page.locator("#replaceInput").fill(value);
      await wheel(page, y);
      const label = await firstInView(page);
      expect(label).not.toBe("P18 ");
      await staysThrough(page, label, ["All", "Undo", "Redo"]);
    });

test("INV-46 (21): scrolled away after All: Undo and Redo keep the paragraph that is read then", async ({ page }) => {
  await atTheMiddle(page, false);
  await page.locator("#replaceInput").fill(LONG);
  await page.locator("#replaceAllBtn").click();
  await settled(page);
  await wheel(page, 3000);
  await staysThrough(page, await firstInView(page), ["Undo", "Redo"]);
});

test("INV-46 (20)(21): the current match in the middle of a long paragraph: what starts below it in the view stays, and with nothing that starts in the view the paragraph itself, through All, Undo and Redo", async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 600 });
  const long = `B0 ${"needle lorem ipsum dolor sit amet consectetur ".repeat(80)}`;
  await renderMarkdown(page, `needle\n\nneedle\n\n${long}\n\nC0 text.\n\n${"needle.\n\n".repeat(40)}`);
  await settled(page);
  await page.locator("#editBtn").click();
  await page.locator("#searchBtn").click();
  const input = page.locator("#searchInput");
  await input.fill("needle");
  await expectCount(page, "1 / 122");
  await page.locator("#replaceInput").fill(LONG);
  for (const [presses, label] of [[29, "B0 "], [76, "C0 "]]) {
    for (let i = 0; i < presses; i++) await input.press("ArrowDown");
    await settled(page);
    expect(await topOfBlock(page, "B0 ")).toBeLessThan(0);
    const c0 = await topOfBlock(page, "C0 ");
    expect(c0 < 600, label).toBe(label === "C0 ");
    await staysThrough(page, label, ["All", "Undo", "Redo", "Undo"]);
    await input.fill("");
    await input.fill("needle");
    await expectCount(page, "1 / 122");
  }
});

test("INV-46 (21): the paragraph of the current match does not change by All: Undo and Redo keep it all the same", async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 600 });
  await renderMarkdown(page, `${"needle.\n\n".repeat(20)}D0 ${LONG}\n\n${"needle.\n\n".repeat(20)}`);
  await settled(page);
  await page.locator("#editBtn").click();
  await page.locator("#searchBtn").click();
  await page.locator("#searchRegex").click();
  const input = page.locator("#searchInput");
  await input.fill(`needle|${LONG}`);
  await expectCount(page, "1 / 41");
  for (let i = 0; i < 20; i++) await input.press("ArrowDown");
  await expectCount(page, "21 / 41");
  await page.locator("#replaceInput").fill(LONG);
  await staysThrough(page, "D0 ", ["All", "Undo", "Redo", "Undo"]);
});

/** Summary: The function shall show the document in edit mode with a regular expression searched. */
async function searchRegex(page, markdown, query, replacement) {
  await page.setViewportSize({ width: 700, height: 600 });
  await renderMarkdown(page, markdown);
  await settled(page);
  await page.locator("#editBtn").click();
  await page.locator("#searchBtn").click();
  await page.locator("#searchRegex").click();
  await page.locator("#searchInput").fill(query);
  await expect(page.locator("#searchCount")).toContainText("1 / ");
  await page.locator("#replaceInput").fill(replacement);
}

test("INV-46 (20-a): scrolled away, All when the first paragraph that starts in the view lies inside a match that begins before it: the next paragraph stays", async ({ page }) => {
  await searchRegex(page, Array.from({ length: 40 }, (_, i) => `C${i} ${WORDS}\n\nneedle ${WORDS}\n\n`).join(""), "\\n\\nneedle.*", "");
  await wheel(page, 1500);
  const firstShown = () =>
    page.evaluate(() => {
      const from = document.querySelector("#preview").getBoundingClientRect().top;
      return [...document.querySelectorAll("#preview > .md-block")].find((block) => block.getBoundingClientRect().top >= from).textContent.slice(0, 6);
    });
  for (let i = 0; i < 20 && (await firstShown()) !== "needle"; i++) await wheel(page, 20);
  expect(await firstShown()).toBe("needle");
  await staysThrough(page, await firstInView(page), ["All"]);
});

test("INV-46 (20-d): scrolled while a slow regular expression replaces all: the paragraph read when the answer comes stays", async ({ page }) => {
  await page.addInitScript(() => {
    const Real = window.Worker;
    window.__held = null;
    window.Worker = class extends Real {
      set onmessage(listener) {
        super.onmessage = (e) => {
          if (window.__isHolding && e.data.kind === "answered") window.__held = () => listener(e);
          else listener(e);
        };
      }
    };
  });
  await page.goto("/");
  await searchRegex(page, Array.from({ length: 40 }, (_, i) => `C${i} ${WORDS}\n\nneedle\n\n`).join(""), "needle", LONG);
  await page.evaluate(() => (window.__isHolding = true));
  await page.locator("#replaceAllBtn").click();
  await expect.poll(() => page.evaluate(() => window.__held !== null)).toBe(true);
  await wheel(page, 1500);
  const label = await firstInView(page);
  const before = await topOfBlock(page, label);
  await page.evaluate(() => window.__held());
  await expect(page.locator(".toast").last()).toHaveText("Replaced 40.");
  await settled(page);
  expect(Math.abs((await topOfBlock(page, label)) - before)).toBeLessThanOrEqual(POSITION_TOLERANCE_PX);
});

for (const editsFirst of [true, false])
  test(`INV-46 (2), INV-48: a paragraph edited ${editsFirst ? "before" : "after"} another one was replaced by nothing: each Undo and Redo keeps the edited paragraph where it is`, async ({ page }) => {
    await page.setViewportSize({ width: 700, height: 600 });
    const filler = Array.from({ length: 30 }, (_, i) => `F${i} ${WORDS}\n\n`).join("");
    await renderMarkdown(page, `${filler}Intro\n\nneedle\n\nEnd.\n\n${filler}`);
    await settled(page);
    await page.locator("#editBtn").click();
    await page.keyboard.press("ControlOrMeta+f");
    await page.locator("#searchInput").fill("needle");
    await expectCount(page, "1 / 1");
    const edit = async () => {
      await page.locator("#preview > .md-block", { hasText: "Intro" }).click();
      await page.keyboard.press("End");
      await page.keyboard.type(" more");
      await page.keyboard.press("Escape");
      await expect(page.locator("#preview")).toContainText("Intro more");
      await settled(page);
    };
    if (editsFirst) await edit();
    await page.locator("#replaceAllBtn").click();
    await expect(page.locator("#preview")).not.toContainText("needle");
    await settled(page);
    if (!editsFirst) await edit();
    await staysThrough(page, "Intro", ["Undo", "Undo", "Redo", "Redo"]);
  });

test("INV-88, INV-80 (5): All in the code editor with a match in the middle as the current one: the view stays and the caret is where that match was", async ({ page }) => {
  await dropFile(page, { name: "a.py", text: Array.from({ length: 200 }, (_, i) => `cat${i} = "cat"`).join("\n") });
  await page.locator("#editBtn").click();
  await page.locator("#searchBtn").click();
  const input = page.locator("#searchInput");
  await input.fill("cat");
  await expectCount(page, "1 / 400");
  for (let i = 0; i < 150; i++) await input.press("ArrowDown");
  await expectCount(page, "151 / 400");
  const place = () => page.locator("textarea.code-edit-input").evaluate((box) => [box.value.slice(0, box.selectionStart).split("\n").length, document.querySelector("#preview").scrollTop]);
  const before = await place();
  expect(before[0]).toBe(76);
  await page.locator("#replaceInput").fill("a longer word");
  await page.locator("#replaceAllBtn").click();
  await expectCount(page, "No results");
  expect(await place()).toEqual(before);
});

test("INV-80 (5), INV-88 (7): in the code editor, pressed with the mouse right after a click into the text: Down selects the next match, and All puts the caret where the match was", async ({ page }) => {
  await dropFile(page, { name: "a.py", text: Array.from({ length: 200 }, (_, i) => `cat${i} = "cat"`).join("\n") });
  await page.locator("#editBtn").click();
  await page.keyboard.press("ControlOrMeta+f");
  await page.keyboard.type("cat");
  await expectCount(page, "1 / 400");
  for (let i = 0; i < 150; i++) await page.keyboard.press("ArrowDown");
  await expectCount(page, "151 / 400");
  await page.locator("#replaceInput").fill("a longer word");
  const press = async (id) => {
    await page.mouse.click(300, 400);
    await expect(page.locator("textarea.code-edit-input")).toBeFocused();
    const box = await page.locator(id).boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(600); // Why: The browser puts its own selection back later, and nothing tells when.
  };
  const selection = () => page.locator("textarea.code-edit-input").evaluate((box) => [box.value.slice(0, box.selectionStart).split("\n").length, box.value.slice(box.selectionStart, box.selectionEnd)]);
  await press("#searchNext");
  await expectCount(page, "152 / 400");
  expect(await selection()).toEqual([76, "cat"]);
  await press("#replaceAllBtn");
  await expectCount(page, "No results");
  expect(await selection()).toEqual([76, ""]);
});

// Timing depends on the machine: only with GRSMD_PERF=1, as the other timing
// checks. G10: a typed key and a Down press cost at most 4 ms on 1 MB.
const KEY_BUDGET_MS = 4;
test("INV-80 (G10): 1 MB, a typed key and a Down press each take at most 4 ms in Chromium", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "measured in Chrome");
  test.skip(process.env.GRSMD_PERF !== "1", "timing: GRSMD_PERF=1 only");
  test.setTimeout(180000);
  let doc = "";
  for (let i = 0; doc.length < 1024 * 1024; i++) doc += `\n## Section ${i}\n\nParagraph ${i} with some words to make it longer, and **bold** text.\n`;
  await renderMarkdown(page, doc);
  await settled(page, 1000);
  await page.locator("#searchBtn").click();
  const times = await page.evaluate(() => {
    const input = document.querySelector("#searchInput");
    const median = (f) => {
      const all = [];
      for (let i = 0; i < 9; i++) all.push(f());
      return all.sort((a, b) => a - b)[4];
    };
    const typed = (value) => () => {
      input.value = value;
      const t = performance.now();
      input.dispatchEvent(new Event("input", { bubbles: true }));
      return performance.now() - t;
    };
    const down = () => {
      const t = performance.now();
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
      return performance.now() - t;
    };
    return { e: median(typed("e")), section: median(typed("Section 1")), none: median(typed("zzzz")), down: median(down) };
  });
  for (const [name, ms] of Object.entries(times)) expect(ms, name).toBeLessThanOrEqual(KEY_BUDGET_MS);

  // Replace all of every paragraph (INV-51): the press, up to the new model
  // and its Undo record; the redraw that follows is as big as a document load
  await page.locator("#searchInput").press("Escape");
  await page.locator("#editBtn").click();
  await page.locator("#searchBtn").click();
  await page.locator("#searchInput").fill("some words");
  await page.locator("#replaceInput").fill("other words");
  const replaceAllMs = await page.evaluate(() => {
    const t = performance.now();
    document.querySelector("#replaceAllBtn").click();
    return performance.now() - t;
  });
  expect(replaceAllMs, "Replace all").toBeLessThanOrEqual(300);
});
