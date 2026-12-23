import { test, expect, renderMarkdown, dropFile, settled, afterFullRender } from "./fixtures.js";

// Spec: FS-14, INV-116.
// Why: What fits a paper needs a real layout. The window stands for the paper here: in the print layout the page is as wide as the window, and 100vw and 100vh are the paper's in a real print.

const PAPER = { portrait: { width: 718, height: 1046 }, landscape: { width: 1046, height: 718 } };

/** Summary: The function shall return a table whose words need about 145 px a column. */
const tableOf = (columns) => {
  const line = (word) => `| ${Array.from({ length: columns }, (_, i) => `${word}_${String(i + 1).padStart(2, "0")}`).join(" | ")} |`;
  return [line("column_name"), `${"|---".repeat(columns)}|`, line("value_abc")].join("\n");
};
const TALL_DIAGRAM = ["```mermaid", "flowchart TD", ...Array.from({ length: 24 }, (_, i) => `  N${i}[Step ${i}] --> N${i + 1}[Step ${i + 1}]`), "```"].join("\n");
const WIDE_CODE = `\`\`\`js\nconst longLine = "${"abcdefghij ".repeat(30)}END";\n\`\`\``;
const DOC = [
  "# Print",
  tableOf(6),
  tableOf(16),
  `- item\n\n${tableOf(6).replace(/^/gm, "  ")}`,
  "| a | b |\n|---|---|\n| 1 | 2 |",
  WIDE_CODE,
  `See https://example.com/${"a-very-long-path-".repeat(12)}END.`,
  TALL_DIAGRAM,
].join("\n\n");

/** Summary: The function shall show the document as the browser lays it out for a paper. */
async function putOnPaper(page, paper) {
  await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
  await page.emulateMedia({ media: "print" });
  await page.setViewportSize(paper);
}

/** Summary: The function shall return, per table, whether its cells are inside the paper and whether a word of it goes over two lines. */
const tablesOnPaper = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("#preview table")].map((table) => ({
      isInside: [...table.querySelectorAll("th, td")].every((cell) => {
        const { left, right } = cell.getBoundingClientRect();
        return left >= 0 && right <= innerWidth;
      }),
      isBroken: [...table.querySelectorAll("th")].some((cell) => {
        const range = document.createRange();
        range.selectNodeContents(cell);
        return range.getClientRects().length > 1;
      }),
    })),
  );

test("FS-14 should print every column of a wide table, and break words only where the paper is too narrow for them", async ({ page }) => {
  await page.goto("/");
  await renderMarkdown(page, DOC);
  await settled(page);
  const before = await page.locator("#preview table").evaluateAll((tables) => tables.map((table) => table.outerHTML));

  await putOnPaper(page, PAPER.portrait);
  const whole = { isInside: true, isBroken: false };
  const broken = { isInside: true, isBroken: true };
  await expect.poll(() => tablesOnPaper(page)).toEqual([broken, broken, broken, whole]);
  await page.setViewportSize(PAPER.landscape);
  await expect.poll(() => tablesOnPaper(page)).toEqual([whole, broken, whole, whole]);

  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await expect.poll(() => page.locator("#preview table").evaluateAll((tables) => tables.map((table) => table.outerHTML))).toEqual(before);
});

test("FS-14 should print nothing wider than the paper, no diagram higher than it, and no copy button", async ({ page }) => {
  await page.goto("/");
  await renderMarkdown(page, DOC);
  await settled(page);
  await putOnPaper(page, PAPER.landscape);
  const svg = page.locator("#preview .mermaid > svg");
  await expect(svg).toHaveCount(1);
  await expect
    .poll(() =>
      page.evaluate(() => ({
        pageIsTooWide: document.documentElement.scrollWidth > innerWidth,
        codeIsCut: [...document.querySelectorAll("#preview pre")].some((pre) => pre.scrollWidth > pre.clientWidth),
        diagramFits: document.querySelector("#preview .mermaid > svg").getBoundingClientRect().height < innerHeight,
      })),
    )
    .toEqual({ pageIsTooWide: false, codeIsCut: false, diagramFits: true });
  await expect(page.locator("#preview .diagram-copy-bar").first()).toBeHidden();
  await expect(page.locator("#preview .mermaid")).toHaveCSS("break-inside", "avoid");
  await expect(page.locator("#preview tr").first()).toHaveCSS("break-inside", "avoid");
  await expect(page.locator("#preview thead").first()).toHaveCSS("display", "table-header-group");
});

test("FS-14, 5.8.1 should print a diagram drawn in dark in light colors, and leave it as it is on the screen", async ({ page }) => {
  await page.goto("/");
  await renderMarkdown(page, "```mermaid\nflowchart LR\n  A --> B\n```\n");
  await afterFullRender(page, () => page.keyboard.press("d"));
  const svg = page.locator("#preview .mermaid > svg");
  await expect(svg).toHaveCSS("filter", "none");
  await page.emulateMedia({ media: "print" });
  await expect(svg).toHaveCSS("filter", "invert(1) hue-rotate(180deg)");
  await afterFullRender(page, () => page.keyboard.press("l"));
  await expect(svg).toHaveCSS("filter", "none");
});

test("INV-116 should name the PDF after the open file, and give the page its title back after the print", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "only Chromium can print in a test");
  await page.goto("/");
  const own = await page.title();
  const printedTitle = async () => {
    const pdf = (await page.pdf()).toString("latin1");
    return /\/Title\s*\(([^)]*)\)/.exec(pdf)?.[1];
  };
  await dropFile(page, { name: "notes.v2.md", text: "# Notes\n" });
  await expect(page.locator("#preview h1")).toHaveText("Notes");
  // Why: Each read prints once, and a PDF does not change.
  expect(await printedTitle()).toBe("notes.v2");
  await expect(page).toHaveTitle(own);

  await dropFile(page, { name: "tool.py", text: "x = 1\n" });
  await expect(page.locator("body")).toHaveClass(/\bview-code\b/);
  // Why: As above, this read prints once.
  expect(await printedTitle()).toBe("tool");
  await expect(page).toHaveTitle(own);
});

test("INV-116 (4) should open the print window on the chosen paper with every diagram drawn, and leave the paper to the user after it", async ({ page }) => {
  await page.addInitScript(() => {
    window.__e2ePrints = [];
    window.print = () => {
      window.dispatchEvent(new Event("beforeprint"));
      const sizes = [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules]).filter((rule) => rule instanceof CSSPageRule && /size:/.test(rule.cssText)).map((rule) => rule.cssText);
      window.__e2ePrints.push({ title: document.title, waiting: document.querySelectorAll("#preview .mermaid-loading").length, sizes });
      window.dispatchEvent(new Event("afterprint"));
    };
  });
  await page.goto("/");
  await dropFile(page, { name: "notes.md", text: Array.from({ length: 12 }, () => TALL_DIAGRAM).join("\n\n") });
  await expect(page.locator("#preview .mermaid > svg").first()).toBeVisible();
  await page.locator("#editBtn").click();
  await page.locator("#paletteSaveAs").click();
  await page.locator("#paletteSaveAsMenu").getByRole("button", { name: ".pdf" }).click();
  await page.locator("#palettePaperMenu").getByRole("button", { name: "A3 landscape" }).click();
  await expect.poll(() => page.evaluate(() => window.__e2ePrints.length)).toBe(1);
  const [print] = await page.evaluate(() => window.__e2ePrints);
  expect(print).toMatchObject({ title: "notes", waiting: 0 });
  expect(print.sizes).toHaveLength(1);
  expect(print.sizes[0]).toMatch(/size:\s*(?:a3 landscape|landscape a3)/i);
  await expect.poll(() => page.evaluate(() => [...document.head.querySelectorAll("style")].some((style) => /@page \{ size/.test(style.textContent)))).toBe(false);
});
