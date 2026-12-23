import { test, expect, renderMarkdown, settled, touchDevice, pressOnTouchDevice } from "./fixtures.js";

// Spec: PRT-X08, INV-46, INV-49, 5.1.
// Why: WebKit has no scroll anchoring, so without RendererOrchestrator.keepReadingPosition the text moved by 329 px here when edit mode was left (2026-10-22).
// Why: Blocks with no box while browsing (comments, reference definitions) once made the search pick a block far below the top (-1074 px in both browsers).

// Why: The long documents are toggled again and again, which takes 12 to 18 s each without load, so each test gets three times the default time and a loaded machine does not fail it.
test.beforeEach(() => test.slow());

function sections(count, body) {
  const parts = [];
  for (let i = 0; i < count; i++) parts.push(`## Section ${i}`, "", ...body(i), "");
  return parts.join("\n");
}

const CASES = [
  {
    name: "tables",
    markdown: sections(30, (i) => [`Paragraph ${i} before the table.`, "", "| A | B |", "| --- | --- |", `| a${i} | b${i} |`]),
    target: "Paragraph 24 before the table.",
  },
  {
    name: "a comment after each paragraph",
    markdown: sections(60, (i) => [`Paragraph ${i} with a note.`, "", `<!-- note ${i} -->`]),
    target: "Paragraph 7 with a note.",
  },
  {
    name: "a comment and a table after each paragraph",
    markdown: sections(60, (i) => [`Paragraph ${i} with a note.`, "", `<!-- note ${i} -->`, "", "| A | B |", "| --- | --- |", `| a${i} | b${i} |`]),
    target: "Paragraph 7 with a note.",
  },
  {
    name: "reference definitions",
    markdown: sections(60, (i) => [`Paragraph ${i} with [a link][r${i}].`, "", `[r${i}]: https://example.com/${i}`, "", `<!-- note ${i} -->`]),
    target: "Paragraph 9 with a link.",
  },
  {
    name: "blocks of height 0",
    markdown: sections(60, (i) => [`Paragraph ${i} after an anchor.`, "", `<a id="anchor-${i}"></a>`, "", "| A | B |", "| --- | --- |", `| a${i} | b${i} |`]),
    target: "Paragraph 12 after an anchor.",
  },
  {
    name: "the top in the middle of a long code block",
    // Why: With 80 lines the top is more than 500 px inside the block; more lines only made the full render (highlight.js) slow under load (review T-1).
    markdown: sections(10, (i) => [`Paragraph ${i}.`, "", "<!-- note -->", "", "```", ...Array.from({ length: 80 }, (_, n) => `code ${i}.${n}`), "```", "", "| A | B |", "| --- | --- |", "| a | b |"]),
    target: "code 6.60",
    code: true,
  },
];

// Why: The document is long enough to scroll on a phone, where the zoomed-out page shows about 2,100 px.
const TABLES_LONG = {
  name: "tables (60)",
  markdown: sections(60, (i) => [`Paragraph ${i} before the table.`, "", "| A | B |", "| --- | --- |", `| a${i} | b${i} |`]),
  target: "Paragraph 30 before the table.",
};

const MIXED = {
  name: "mixed",
  markdown: sections(60, (i) => [`Paragraph ${i} with a note.`, "", `<!-- note ${i} -->`, "", "| A | B |", "| --- | --- |", `| a${i} | b${i} |`, "", `[r${i}]: https://example.com/${i}`, "", "```", `code ${i}`, "```"]),
  target: "Paragraph 30 with a note.",
};

/** Summary: The function shall return the top on screen of the paragraph with the text, or of the code block that holds the line. */
async function topOf(page, item) {
  return page.evaluate(({ target, code }) => {
    const preview = document.querySelector("#preview");
    if (!code) return [...preview.querySelectorAll("p")].find((p) => p.textContent === target).getBoundingClientRect().top;
    const pre = [...preview.querySelectorAll("pre")].find((el) => el.textContent.includes(target + "\n"));
    // Why: Edit mode does not change the line's offset in its block, so the top of the block stands for the line.
    return pre.getBoundingClientRect().top;
  }, item);
}

async function nextFrame(page) {
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0))));
}

/**
 * Summary: The function shall wait until the view stands at the same place in two frames in a row.
 * Why: On a loaded machine WebKit can still put the view back after settled(), and a place read then is not the one the test compares with.
 */
async function viewSteady(page) {
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        const preview = document.querySelector("#preview");
        const place = () => preview.scrollTop + window.scrollY;
        let last = place();
        let same = 0;
        const frame = () => {
          const now = place();
          same = now === last ? same + 1 : 0;
          last = now;
          if (same >= 2) resolve();
          else requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      }),
  );
}


const ROUND_TRIPS = 5;

/**
 * Summary: The function shall go in and out of edit mode ROUND_TRIPS times and return the item's top after each toggle.
 * Why: The reading position must neither move nor add up, however often edit mode is toggled.
 */
async function toggleEditMode(page, item) {
  const tops = [];
  // Why: The button gets its own click event without Playwright's actionability wait, because under heavy load WebKit's "stable" check (two equal frames) stalled for the whole test time while the page went on answering.
  // Why: No editor is open here, so no press outside has anything to commit, and a page that hangs still fails at the next frame wait.
  const toggle = async () => {
    const button = page.locator("#editBtn");
    await expect(button).toBeVisible();
    // Why: The event below reaches the button whatever covers it, so the button must be on top at its centre right now.
    expect(
      await button.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
      }),
    ).toBe(true);
    await button.dispatchEvent("click");
  };
  for (let i = 0; i < ROUND_TRIPS; i++) {
    await toggle();
    await expect(page.locator("body")).toHaveClass(/\bedit-mode\b/);
    await nextFrame(page);
    tops.push(await topOf(page, item));
    await toggle();
    await expect(page.locator("body")).not.toHaveClass(/\bedit-mode\b/);
    await nextFrame(page);
    tops.push(await topOf(page, item));
  }
  return tops;
}

/**
 * Summary: The function shall return half the step by which the document scrolls, in CSS px, and leave the page where it was.
 * Why: No scroll can put the reading position nearer than that: without a viewport meta a phone lays the page out wide and shows it zoomed out, and WebKit then scrolls by steps of one screen pixel (1 / the zoom: about 2.5 px here, zoom 0.398, whatever the device pixel ratio; devicePixelRatio reads 0.796 with two device pixels and 1.194 with three, the zoom held), while Chromium scrolls by 1 px.
 * Why: The step is measured by scrolls to whole-number requests and by where the page lands.
 */
async function halfScrollStep(page) {
  return page.evaluate(() => {
    const start = window.scrollY;
    const probe = document.querySelector("#preview");
    const landed = new Set();
    for (let y = 1000; y <= 1012; y++) {
      window.scrollTo(0, y);
      landed.add(Math.round(probe.getBoundingClientRect().top * 1000) / 1000);
    }
    window.scrollTo(0, start);
    const tops = [...landed].sort((p, q) => p - q);
    let step = Infinity;
    for (let i = 1; i < tops.length; i++) step = Math.min(step, tops[i] - tops[i - 1]);
    return step / 2;
  });
}

/** Summary: The function shall return halfScrollStep, and check that it has measured a step (not Infinity) of at most 4 px. */
async function measuredTolerance(page) {
  const tolerance = await halfScrollStep(page);
  expect(tolerance).toBeGreaterThan(0);
  expect(tolerance).toBeLessThanOrEqual(2);
  return tolerance;
}

for (const item of CASES) {
  test(`PRT-X08 should keep the reading position when edit mode is entered and left, for ${item.name}`, async ({ page, browserName }) => {
    await page.goto("/");
    await renderMarkdown(page, item.markdown);
    // Why: The full render restores its scroll position when the DOM is stable.
    await settled(page);
    await viewSteady(page);
    await page.evaluate(({ target, code }) => {
      const preview = document.querySelector("#preview");
      const top = preview.getBoundingClientRect().top;
      if (code) {
        // Why: The top of what is shown falls on the line, deep inside the block.
        const pre = [...preview.querySelectorAll("pre")].find((el) => el.textContent.includes(target + "\n"));
        const lines = pre.textContent.split("\n");
        const offset = (lines.indexOf(target) / lines.length) * pre.getBoundingClientRect().height;
        preview.scrollTop += pre.getBoundingClientRect().top + offset - top;
      } else {
        const p = [...preview.querySelectorAll("p")].find((el) => el.textContent === target);
        preview.scrollTop += p.getBoundingClientRect().top - top - 40;
      }
    }, item);
    await viewSteady(page);
    const before = await topOf(page, item);
    if (item.code) {
      const previewTop = await page.evaluate(() => document.querySelector("#preview").getBoundingClientRect().top);
      expect(before).toBeLessThan(previewTop - 500);
    }

    const tops = await toggleEditMode(page, item);
    console.log(`${browserName} ${item.name}: before ${before}, then ${tops.join(", ")}`);
    for (const top of tops) expect(Math.abs(top - before)).toBeLessThanOrEqual(1);
  });
}

/** Summary: The function shall return the top on screen of the table that holds the word, and of the heading. */
async function tableAndHeading(page, word, heading) {
  return page.evaluate(({ word, heading }) => {
    const preview = document.querySelector("#preview");
    const table = [...preview.querySelectorAll("table")].find((t) => t.textContent.includes(word));
    const h = [...preview.querySelectorAll("h2")].find((el) => el.textContent === heading);
    return { table: table.getBoundingClientRect().top, heading: h.getBoundingClientRect().top };
  }, { word, heading });
}

// Why: The commit made while edit mode is left is rendered later, and restores its block to where it was measured in edit mode: one that only changes the block keeps its DOM in place, and one that adds a block restores the anchor.
for (const variant of [
  { name: "a cell's text", edit: (raw) => raw.replace("a20", "x20"), headingStays: true },
  { name: "a paragraph added after the table", edit: (raw) => raw.replace("a20", "x20") + "\n\nAdded paragraph.", headingStays: false },
]) {
  test(`INV-46 should keep the text in place, after the render too, when edit mode is left with a table's source changed (${variant.name})`, async ({ page, browserName }) => {
    await page.goto("/");
    await renderMarkdown(page, CASES[0].markdown);
    await settled(page);
    await page.evaluate(() => {
      const preview = document.querySelector("#preview");
      const table = [...preview.querySelectorAll("table")].find((t) => t.textContent.includes("a20"));
      preview.scrollTop += table.getBoundingClientRect().top - preview.getBoundingClientRect().top - 40;
    });
    const before = await tableAndHeading(page, "a20", "Section 21");

    await page.locator("#editBtn").click();
    await expect(page.locator("body")).toHaveClass(/\bedit-mode\b/);
    await page.locator("#preview .md-block-table", { hasText: "a20" }).locator(".grsmd-table-tab").click();
    const editor = page.locator("#preview textarea.md-block-editor");
    await expect(editor).toHaveValue(/a20/);
    await editor.fill(variant.edit(await editor.inputValue()));
    await page.locator("#editBtn").click();
    await expect(page.locator("body")).not.toHaveClass(/\bedit-mode\b/);
    await expect(page.locator("#preview table", { hasText: "x20" })).toHaveCount(1);
    // Why: The partial render restores its anchor when the DOM is stable.
    await settled(page);
    const after = await tableAndHeading(page, "x20", "Section 21");

    console.log(`${browserName} commit on leaving (${variant.name}): table ${before.table} -> ${after.table}, heading ${before.heading} -> ${after.heading}`);
    expect(Math.abs(after.table - before.table)).toBeLessThanOrEqual(1);
    if (variant.headingStays) expect(Math.abs(after.heading - before.heading)).toBeLessThanOrEqual(1);
  });
}

test("INV-46 should not move the text back at the render when edit mode is left with a block lower down changed and the bands between go", async ({ page, browserName }) => {
  await page.goto("/");
  await renderMarkdown(page, CASES[1].markdown);
  await settled(page);
  const item = { target: "Paragraph 7 with a note." };
  await page.evaluate(({ target }) => {
    const preview = document.querySelector("#preview");
    const p = [...preview.querySelectorAll("p")].find((el) => el.textContent === target);
    preview.scrollTop += p.getBoundingClientRect().top - preview.getBoundingClientRect().top - 40;
  }, item);
  const before = await topOf(page, item);

  await page.locator("#editBtn").click();
  await expect(page.locator("body")).toHaveClass(/\bedit-mode\b/);
  // Why: Two comment bands lie between paragraph 7 and paragraph 9.
  await page.locator("#preview p", { hasText: "Paragraph 9 with a note." }).click();
  const editor = page.locator("#preview textarea.md-block-editor");
  await expect(editor).toHaveValue(/Paragraph 9/);
  await editor.fill("Paragraph 9 with a note.\n\nAdded paragraph.");
  await page.locator("#editBtn").click();
  await expect(page.locator("body")).not.toHaveClass(/\bedit-mode\b/);
  await expect(page.locator("#preview p", { hasText: "Added paragraph." })).toHaveCount(1);
  await settled(page);
  const after = await topOf(page, item);

  console.log(`${browserName} commit lower down on leaving: before ${before}, after ${after}`);
  expect(Math.abs(after - before)).toBeLessThanOrEqual(1);
});

// Why: The band of a comment shows only in edit mode: committed as a comment it has no box afterwards, and committed as text it becomes a paragraph where the band was.
for (const variant of [
  { name: "still a comment", text: "<!-- note 8 changed -->", shows: null },
  { name: "now a paragraph", text: "Text that was a note.", shows: "Text that was a note." },
]) {
  test(`INV-46 should keep the text in place when edit mode is left with a comment's band changed (${variant.name})`, async ({ page, browserName }) => {
    await page.goto("/");
    await renderMarkdown(page, CASES[1].markdown);
    await settled(page);
    const item = { target: "Paragraph 7 with a note." };
    await page.evaluate(({ target }) => {
      const preview = document.querySelector("#preview");
      const p = [...preview.querySelectorAll("p")].find((el) => el.textContent === target);
      preview.scrollTop += p.getBoundingClientRect().top - preview.getBoundingClientRect().top - 40;
    }, item);
    const before = await topOf(page, item);

    await page.locator("#editBtn").click();
    await expect(page.locator("body")).toHaveClass(/\bedit-mode\b/);
    // Why: The block after paragraph 8 is the band of its comment.
    await page.evaluate(() => {
      const preview = document.querySelector("#preview");
      const p = [...preview.querySelectorAll("p")].find((el) => el.textContent === "Paragraph 8 with a note.");
      p.closest(".md-block").nextElementSibling.setAttribute("data-e2e-band", "");
    });
    await page.locator("#preview [data-e2e-band]").click();
    const editor = page.locator("#preview textarea.md-block-editor");
    await expect(editor).toHaveValue(/note 8/);
    await editor.fill(variant.text);
    await page.locator("#editBtn").click();
    await expect(page.locator("body")).not.toHaveClass(/\bedit-mode\b/);
    if (variant.shows) await expect(page.locator("#preview p", { hasText: variant.shows })).toHaveCount(1);
    await settled(page);
    const after = await topOf(page, item);

    console.log(`${browserName} band ${variant.name} on leaving: before ${before}, after ${after}`);
    expect(Math.abs(after - before)).toBeLessThanOrEqual(1);
  });
}

test.describe("touch: the document scrolls under the sticky top bar", () => {
  test.use(touchDevice({ width: 390, height: 844 }));

  for (const doc of [TABLES_LONG, CASES[1], CASES[2], MIXED]) {
    test(`PRT-X08 should keep the reading position below the top bar when edit mode is entered and left ${ROUND_TRIPS} times, for ${doc.name}`, async ({ page, browserName }) => {
      await page.goto("/");
      await expect.poll(() => page.evaluate(() => window.matchMedia("(any-pointer: coarse)").matches)).toBe(true);
      await renderMarkdown(page, doc.markdown);
      await settled(page);
      // Why: The paragraph stands 40 px below the bar, and the one before it ends under the bar.
      const item = { target: doc.target };
      await page.evaluate(({ target }) => {
        const bar = document.querySelector("#topbar").getBoundingClientRect().bottom;
        const p = [...document.querySelectorAll("#preview p")].find((el) => el.textContent === target);
        window.scrollTo(0, window.scrollY + p.getBoundingClientRect().top - bar - 40);
      }, item);
      const before = await topOf(page, item);
      const tops = await toggleEditMode(page, item);
      const tolerance = await measuredTolerance(page);
      console.log(`${browserName} touch ${doc.name} (half a scroll step ${tolerance}): before ${before}, then ${tops.join(", ")}`);
      for (const top of tops) expect(Math.abs(top - before)).toBeLessThanOrEqual(tolerance);
    });
  }

  test("PRT-X08, INV-46 should keep the reading position below the top bar when edit mode is left with a block lower down changed", async ({ page, browserName }) => {
    await page.goto("/");
    await renderMarkdown(page, CASES[1].markdown);
    await settled(page);
    const item = { target: "Paragraph 30 with a note." };
    await page.evaluate(({ target }) => {
      const bar = document.querySelector("#topbar").getBoundingClientRect().bottom;
      const p = [...document.querySelectorAll("#preview p")].find((el) => el.textContent === target);
      window.scrollTo(0, window.scrollY + p.getBoundingClientRect().top - bar - 40);
    }, item);
    const before = await topOf(page, item);

    await pressOnTouchDevice(browserName, page.locator("#editBtn"));
    await expect(page.locator("body")).toHaveClass(/\bedit-mode\b/);
    await nextFrame(page);
    const inEdit = await topOf(page, item);
    await pressOnTouchDevice(browserName, page.locator("#preview p", { hasText: "Paragraph 32 with a note." }));
    const editor = page.locator("#preview textarea.md-block-editor");
    await expect(editor).toHaveValue(/Paragraph 32/);
    await editor.fill("Paragraph 32 with a note.\n\nAdded paragraph.");
    await pressOnTouchDevice(browserName, page.locator("#editBtn"));
    await expect(page.locator("body")).not.toHaveClass(/\bedit-mode\b/);
    await expect(page.locator("#preview p", { hasText: "Added paragraph." })).toHaveCount(1);
    await settled(page);
    const after = await topOf(page, item);

    const tolerance = await measuredTolerance(page);
    console.log(`${browserName} touch commit on leaving (half a scroll step ${tolerance}): before ${before}, in edit mode ${inEdit}, after ${after}`);
    expect(Math.abs(inEdit - before)).toBeLessThanOrEqual(tolerance);
    expect(Math.abs(after - before)).toBeLessThanOrEqual(tolerance);
  });
});

test("INV-49 should show the empty block in edit mode for an empty document, and neither scroll nor fail", async ({ page }) => {
  await page.goto("/");
  // Why: The only paragraph is committed empty, so no block is left, and the empty block stands for the document (INV-49).
  await renderMarkdown(page, "Only paragraph.");
  await settled(page);
  await page.locator("#editBtn").click();
  await expect(page.locator("body")).toHaveClass(/\bedit-mode\b/);
  await page.locator("#preview p", { hasText: "Only paragraph." }).click();
  await page.locator("#preview textarea.md-block-editor").fill("");
  await page.locator("#editBtn").click();
  await expect(page.locator("body")).not.toHaveClass(/\bedit-mode\b/);
  await expect(page.locator("#preview .md-block-empty")).toHaveCount(1);
  await page.locator("#editBtn").click();
  await expect(page.locator("body")).toHaveClass(/\bedit-mode\b/);
  await expect(page.locator("#preview .md-block-empty")).toBeVisible();
  // Why: The empty block shows now, and a view that scrolls and comes back later would show only here.
  expect(await page.evaluate(() => document.querySelector("#preview").scrollTop)).toBe(0);
  await page.locator("#editBtn").click();
  await expect(page.locator("body")).not.toHaveClass(/\bedit-mode\b/);
  await expect(page.locator("#preview .md-block-empty")).toBeHidden();
  // Why: The empty block has gone now, and a view that scrolls and comes back later would show only here.
  expect(await page.evaluate(() => document.querySelector("#preview").scrollTop)).toBe(0);
});
