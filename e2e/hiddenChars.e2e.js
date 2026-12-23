import { test, expect, dropFile } from "./fixtures.js";

// Spec: INV-101, 5.21.
// Why: The label is generated content of the CSS, so a copy does not take it.

const ZWSP = "\u200b";
const RLO = "\u202e";
const PDF = "\u202c";
const tags = (ascii) => String.fromCodePoint(...[...ascii].map((c) => 0xe0000 + c.charCodeAt(0)));
const ENGLAND = `\u{1F3F4}${tags("gbeng")}\u{E007F}`;
const FAMILY = "\u{1F468}\u200d\u{1F469}\u200d\u{1F467}";

const MD = [
  "# Hidden",
  `A zero${ZWSP}width space.`,
  `Read ${tags("This sentence is hidden from you.")}this.`,
  `// x = 1; ${RLO}// tnemmoc${PDF}`,
  `Family ${FAMILY} and ${ENGLAND} stay.`,
  "",
].join("\n\n");

/**
 * Summary: The function shall return the label, the width and the display of the label of each mark as drawn.
 * Why: The text of generated content is not in the DOM, so the label is read from the attribute that the CSS draws.
 * @param {import("@playwright/test").Locator} root
 */
async function drawnMarks(root) {
  return root.locator("span.grsmd-hidden-mark").evaluateAll((marks) =>
    marks.map((m) => ({
      label: m.getAttribute("data-label"),
      width: Math.round(m.getBoundingClientRect().width),
      before: getComputedStyle(m, "::before").display,
    })),
  );
}

test("AT-HID-07a (INV-101 (3)(4)(5)) should show one toast and a framed mark before each run for a dropped .md, and let a copy take the text only", async ({ page }) => {
  await page.goto("/");
  await dropFile(page, { name: "hidden.md", text: MD });
  await expect(page.locator("#preview h1")).toHaveText("Hidden");
  await expect(page.locator("#toastContainer .toast")).toHaveText(["Hidden characters in 4 places. Those in the text are marked in the view."]);
  const preview = page.locator("#preview");
  await expect(preview.locator("span.grsmd-hidden-mark")).toHaveCount(4);
  const marks = await drawnMarks(preview);
  expect(marks.map((m) => m.label)).toEqual(["ZWSP", "hidden: This sentence is hidden from you.", "RLO", "PDF"]);
  for (const m of marks) expect(m.width, m.label).toBeGreaterThan(20); // Why: Only a mark with its label drawn is this wide.
  expect(marks.every((m) => m.before === "inline")).toBe(true);
  // Why: The selection of a marked paragraph is its own text, with the characters kept and no label.
  const copied = await page.locator("#preview p", { hasText: "zero" }).evaluate((p) => {
    const range = document.createRange();
    range.selectNodeContents(p);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    return selection.toString();
  });
  expect(copied).toBe(`A zero${ZWSP}width space.`);
});

/**
 * Summary: The function shall keep the text of every toast shown from now on.
 * Why: A toast leaves after 3 s.
 * @param {import("@playwright/test").Page} page
 */
async function recordToasts(page) {
  await page.evaluate(() => {
    window.__toasts = [];
    new MutationObserver((records) => {
      for (const r of records) for (const n of r.addedNodes) window.__toasts.push(n.textContent);
    }).observe(document.getElementById("toastContainer"), { childList: true });
  });
}

test("AT-HID-09, AT-HID-11 (INV-101 (4)(7)) should mark the runs in the code view, show none in the code editor, and mark them in the view again after it", async ({ page }) => {
  await page.goto("/");
  await recordToasts(page);
  await dropFile(page, { name: "hidden.js", text: `const a = 1;${ZWSP}\n// x ${RLO}y${PDF}\n` });
  await expect(page.locator("body")).toHaveClass(/\bview-code\b/);
  await expect(page.locator("#toastContainer .toast")).toHaveText(["Hidden characters in 3 places. Those in the text are marked in the view."]);
  const body = page.locator("#codeViewBody");
  await expect(body.locator("span.grsmd-hidden-mark")).toHaveCount(3);
  await expect.poll(async () => (await drawnMarks(body)).map((m) => m.label)).toEqual(["ZWSP", "RLO", "PDF"]);
  // Why: A marked line must be as tall as a plain one.
  const heights = await body.locator(".code-line").evaluateAll((lines) => lines.map((l) => Math.round(l.getBoundingClientRect().height)));
  expect(new Set(heights).size).toBe(1);

  await page.locator("body").press("e");
  await expect(page.locator("#codeEditBody textarea")).toBeVisible();
  await expect(page.locator("#preview span.grsmd-hidden-mark")).toHaveCount(0);
  await page.locator("#codeEditBody textarea").press("Escape");
  await page.locator("body").press("e");
  await expect(page.locator("#codeViewBody span.grsmd-hidden-mark")).toHaveCount(3);
  const hiddenToasts = await page.evaluate(() => window.__toasts.filter((t) => t.startsWith("Hidden")));
  expect(hiddenToasts).toEqual(["Hidden characters in 3 places. Those in the text are marked in the view."]); // Why: The toast comes only when the file opens.
});

test("AT-HID-12 (5.21.4) should print the marks, and give an emoji and a flag none", async ({ page }) => {
  await page.goto("/");
  await dropFile(page, { name: "hidden.md", text: MD });
  await expect(page.locator("#preview span.grsmd-hidden-mark")).toHaveCount(4);
  const family = page.locator("#preview p", { hasText: "Family" });
  await expect(family.locator("span.grsmd-hidden-mark")).toHaveCount(0);
  await page.emulateMedia({ media: "print" });
  const marks = await drawnMarks(page.locator("#preview"));
  expect(marks).toHaveLength(4);
  for (const m of marks) expect(m.width, m.label).toBeGreaterThan(20);
});
