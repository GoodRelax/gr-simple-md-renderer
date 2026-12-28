import { test, expect, renderMarkdown, dropFile, settled, afterFullRender } from "./fixtures.js";
import { lettersIn, printInFirefox } from "./firefoxPrint.js";
import { fileLog, installFakeFiles, textOfFile } from "./fakeFiles.js";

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
const ONE_PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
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

/**
 * Spec: FS-14, INV-107.
 * Summary: The function shall emulate paper layout and return the step that restores the original viewport and media.
 * @purity non-pure
 */
async function putOnPaper(page, paper) {
  const viewport = page.viewportSize();
  await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
  await page.emulateMedia({ media: "print" });
  await page.setViewportSize(paper);
  // Why: Forcing screen media also forces the next Chromium PDF to use screen CSS. Clearing the override lets the browser choose its print rules.
  /** Spec: FS-14, INV-107. @purity non-pure */
  return async () => {
    await page.emulateMedia({ media: null });
    await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
    if (viewport) await page.setViewportSize(viewport);
  };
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

const PAGE_MARK_LABEL = "Page break";
const PAGE_WORDS = ["\u03a9", "\u0416"];
const PAGE_MARK_DOC = `${PAGE_WORDS[0]}\n\n***\n\n${PAGE_WORDS[1]}\n`;
const A4_PDF = { format: "A4", preferCSSPageSize: true };
const pageMarks = (page) => page.locator("#preview").getByRole("separator", { name: PAGE_MARK_LABEL, exact: true });

/** Summary: The function shall count page objects in a PDF written by Chromium. */
const pdfSheets = (pdf) => [...pdf.toString("latin1").matchAll(/\/Type\s*\/Page\b/g)].length;

/**
 * Spec: INV-107 (3)(7), FS-14.
 * Summary: The function shall check the hidden label and forced page break in the print layout of each browser.
 * @purity non-pure
 */
async function expectPageBreakOnPaper(page) {
  const finish = await putOnPaper(page, PAPER.portrait);
  const wrapper = page.locator("#preview > .md-block-page-break");
  await expect(pageMarks(page)).toBeHidden();
  await expect(wrapper.locator(".grsmd-page-break-mark")).toHaveCSS("display", "none");
  await expect.poll(() => wrapper.evaluate((element) => {
    const style = getComputedStyle(element);
    return style.breakAfter === "page" || style.pageBreakAfter === "always";
  })).toBe(true);
  await finish();
  await expect(pageMarks(page)).toBeVisible();
}

/** Summary: The function shall choose A4 portrait from the palette's PDF menu. */
async function chooseA4Pdf(page) {
  await page.locator("#paletteSaveAs").click();
  await page.locator("#paletteSaveAsMenu").getByRole("button", { name: ".pdf" }).click();
  await page.locator("#palettePaperMenu").getByRole("button", { name: "A4 portrait" }).click();
}

test("AT-PBK-10 (INV-107, FS-14) should put the two paragraphs on separate sheets and hide the mark", async ({ page, browserName }) => {
  await page.goto("/");
  await renderMarkdown(page, PAGE_MARK_DOC);
  await expect(pageMarks(page)).toBeVisible();
  await expectPageBreakOnPaper(page);

  if (browserName === "chromium") {
    expect(pdfSheets(await page.pdf(A4_PDF))).toBe(2);
    for (const [index, letter] of PAGE_WORDS.entries()) {
      const sheet = await page.pdf({ ...A4_PDF, pageRanges: String(index + 1) });
      expect(lettersIn(sheet, PAGE_WORDS)).toEqual([letter]);
    }
  }
});

for (const { name, markdown, lines } of [
  { name: "hyphen and underscore rules", markdown: "A\n\n---\n\nB\n\n___\n\nC\n", lines: 2 },
  {
    name: "markers inside other blocks",
    markdown: "text \\newpage text\n\n- List\n\n  ***\n\n  Tail\n\n> ***\n\n| A |\n|---|\n| \\pagebreak |\n\n```\n***\n\\clearpage\n```\n",
    lines: 2,
  },
]) {
  test(`AT-PBK-11a (INV-107) should keep ${name} on one sheet`, async ({ page, browserName }) => {
    await page.goto("/");
    await renderMarkdown(page, markdown);
    await expect(page.locator("#preview hr")).toHaveCount(lines);
    await expect(pageMarks(page)).toHaveCount(0);
    await putOnPaper(page, PAPER.portrait);
    for (const line of await page.locator("#preview hr").all()) await expect(line).toBeVisible();
    if (browserName === "chromium") expect(pdfSheets(await page.pdf(A4_PDF))).toBe(1);
  });
}

test("AT-PBK-11b (INV-107) should ignore the application's mark and wrapper classes written in Markdown HTML", async ({ page, browserName }) => {
  await page.goto("/");
  await renderMarkdown(page, PAGE_MARK_DOC);
  const mark = pageMarks(page);
  await expect(mark).toBeVisible();
  const html = await mark.evaluate((el) => {
    const wrapper = el.closest(".md-block");
    const copy = wrapper.cloneNode(true);
    copy.id = "author-mark";
    return copy.outerHTML;
  });

  await page.goto("/");
  await renderMarkdown(page, `First paragraph.\n\n${html}\n\nLast paragraph.\n`);
  const authored = page.locator("#author-mark");
  await expect(authored).toBeAttached();
  await expect(authored.locator("[data-label]")).toHaveAttribute("data-label", PAGE_MARK_LABEL);
  await expect(page.locator("#preview .md-block-page-break, #preview .md-block-break-after, #preview .grsmd-page-break-mark")).toHaveCount(0);
  await expect(page.locator("#preview p").last()).toHaveText("Last paragraph.");
  await page.emulateMedia({ media: "print" });
  await expect(authored).not.toHaveCSS("break-after", "page");
  if (browserName === "chromium") expect(pdfSheets(await page.pdf(A4_PDF))).toBe(1);
});

test("AT-PBK-12 (INV-107) should break at each asterisk rule and each standalone command", async ({ page, browserName }) => {
  const markers = ["* * *", "****", " \\newpage ", "\\pagebreak", "\\clearpage"];
  const paragraphs = markers.flatMap((marker, index) => [`Part ${index + 1}`, marker]);
  await page.goto("/");
  await renderMarkdown(page, [...paragraphs, "Last part."].join("\n\n"));
  await expect(pageMarks(page)).toHaveCount(markers.length);
  await expect(page.locator("#preview p").last()).toHaveText("Last part.");
  if (browserName === "chromium") expect(pdfSheets(await page.pdf(A4_PDF))).toBe(markers.length + 1);
});

for (const { name, markdown, sheets } of [
  { name: "edge and consecutive markers", markdown: "***\n\nA\n\n***\n\n\\newpage\n\nB\n\n***\n", sheets: 2 },
  { name: "a hidden definition between markers", markdown: "A\n\n***\n\n[ref]: https://example.com/\n\n\\pagebreak\n\nB\n", sheets: 2 },
  { name: "markers with no content", markdown: "***\n\n\\clearpage\n", sheets: 1 },
  { name: "markers and only a hidden definition", markdown: "***\n\n[ref]: https://example.com/\n\n\\newpage\n", sheets: 1 },
  { name: "a hidden definition before the first marker", markdown: "[ref]: https://example.com/\n\n***\n\nA\n", sheets: 1 },
  { name: "a hidden definition after the last marker", markdown: "A\n\n***\n\n[ref]: https://example.com/\n", sheets: 1 },
]) {
  test(`AT-PBK-13 (INV-107) should print ${name} on ${sheets} sheet(s)`, async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "only Chromium can count PDF sheets here");
    await page.goto("/");
    await renderMarkdown(page, markdown);
    await expect(pageMarks(page).first()).toBeVisible();
    expect(pdfSheets(await page.pdf(A4_PDF))).toBe(sheets);
  });
}

test("AT-PBK-14 (INV-107, FS-14) should print the typed words from an open mark editor and keep the editor open", async ({ page, browserName }) => {
  await page.goto("/");
  await renderMarkdown(page, PAGE_MARK_DOC);
  await page.locator("#editBtn").click();
  await pageMarks(page).click();
  const editor = page.locator("#preview textarea.md-block-editor");
  await expect(editor).toHaveValue("***");
  const typed = "*** typed here \u0419";
  await editor.fill(typed);

  const finish = await putOnPaper(page, PAPER.portrait);
  const paperText = page.locator("#preview .grsmd-paper-text");
  await expect(paperText).toBeVisible();
  await expect(paperText).toHaveText(typed);
  await finish();

  if (browserName === "chromium") {
    const pdf = await page.pdf(A4_PDF);
    expect(pdfSheets(pdf)).toBe(1);
    expect(lettersIn(pdf, [typed.at(-1)])).toEqual([typed.at(-1)]);
  }
  await expect(editor).toBeVisible();
  await expect(editor).toHaveValue(typed);
});

test("AT-PBK-15 (INV-107, INV-116) should put the same paragraphs on the same sheets from the palette", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "only Chromium can read PDF sheets here");
  await page.addInitScript(() => {
    window.__e2ePrintCalls = 0;
    window.print = () => {
      window.__e2ePrintCalls++;
    };
  });
  await page.goto("/");
  await renderMarkdown(page, PAGE_MARK_DOC);
  await expect(pageMarks(page)).toBeVisible();
  const browserPdf = await page.pdf(A4_PDF);
  const lastBrowserSheet = await page.pdf({ ...A4_PDF, pageRanges: "2" });
  expect(pdfSheets(browserPdf)).toBe(2);
  expect(lettersIn(lastBrowserSheet, PAGE_WORDS)).toEqual([PAGE_WORDS[1]]);

  await page.locator("#editBtn").click();
  await chooseA4Pdf(page);
  await expect.poll(() => page.evaluate(() => window.__e2ePrintCalls)).toBe(1);
  // Why: The dialog stub leaves the palette's paper rule in place for Chromium to use on the next print.
  const palettePdf = await page.pdf(A4_PDF);
  expect(pdfSheets(palettePdf)).toBe(pdfSheets(browserPdf));

  await chooseA4Pdf(page);
  await expect.poll(() => page.evaluate(() => window.__e2ePrintCalls)).toBe(2);
  const lastPaletteSheet = await page.pdf({ ...A4_PDF, pageRanges: "2" });
  expect(lettersIn(lastPaletteSheet, PAGE_WORDS)).toEqual(lettersIn(lastBrowserSheet, PAGE_WORDS));
});

for (const { name, block, selector } of [
  {
    name: "a tall image",
    block: `<img alt="Tall picture" width="300" height="900" src="data:image/png;base64,${ONE_PIXEL}">`,
    selector: "img",
  },
  { name: "a tall Mermaid diagram", block: TALL_DIAGRAM, selector: ".mermaid > svg" },
]) {
  test(`AT-PBK-16 (INV-107, FS-14) should place ${name} after the break with no blank sheet`, async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "only Chromium can count PDF sheets here");
    const before = Array.from({ length: 15 }, (_, index) => `Paragraph before the break ${index + 1}.`);
    await page.goto("/");
    await renderMarkdown(page, [...before, "***", block].join("\n\n"));
    await expect(page.locator(`#preview ${selector}`)).toBeVisible();
    expect(pdfSheets(await page.pdf(A4_PDF))).toBe(2);
  });
}

test("AT-PBK-17 (INV-107) should show the label in both themes and leave it out of selection, copy and Find", async ({ page, browserName, context }) => {
  await page.goto("/");
  await renderMarkdown(page, "First paragraph.\n\n***\n\nLast paragraph.\n");
  const mark = pageMarks(page);
  const labelStyle = () => mark.evaluate((el) => {
    const label = getComputedStyle(el, "::after");
    // Why: Firefox serializes the attribute reference. Resolve that exact reference against the mark to check the displayed words in both themes.
    const content = label.content === "attr(data-label)" ? JSON.stringify(el.getAttribute("data-label")) : label.content;
    return { content, color: label.color, fontSize: label.fontSize };
  });
  await expect(mark).toBeVisible();
  await expect.poll(labelStyle).toEqual({ content: '"Page break"', color: "rgb(89, 99, 110)", fontSize: "12px" });
  await afterFullRender(page, () => page.keyboard.press("d"));
  await expect(mark).toBeVisible();
  await expect.poll(labelStyle).toEqual({ content: '"Page break"', color: "rgb(145, 152, 161)", fontSize: "12px" });
  await expect.poll(() => mark.textContent()).toBe("");

  await page.locator("#preview p").first().click();
  const selection = await page.locator("#preview").evaluate((el) => {
    const selected = window.getSelection();
    selected.selectAllChildren(el);
    return selected.toString().trim().split(/\s*\n\s*/);
  });
  expect(selection).toEqual(["First paragraph.", "Last paragraph."]);
  if (browserName === "chromium") {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.keyboard.press("ControlOrMeta+c");
    const copied = () => page.evaluate(async () => (await navigator.clipboard.readText()).trim().split(/\s*\n\s*/));
    await expect.poll(copied).toEqual(["First paragraph.", "Last paragraph."]);
  }
  await page.locator("#findBtn").click();
  await page.locator("#findInput").fill(PAGE_MARK_LABEL);
  await expect(page.locator("#findCount")).toHaveText("No results");
});

test("AT-PBK-18 (INV-107, INV-29) should open the marker source and save the same Markdown", async ({ page }) => {
  await page.addInitScript(installFakeFiles);
  await page.goto("/");
  const name = "page-marks.md";
  const text = "First paragraph.\n\n* * *\n\nLast paragraph.\n";
  await dropFile(page, { name, text });
  await expect(pageMarks(page)).toBeVisible();
  await page.locator("#editBtn").click();
  const status = page.locator("#paletteStatus");
  await expect(status).toContainText(name);
  const cleanStatus = await status.textContent();
  await pageMarks(page).click();
  const editor = page.locator("#preview textarea.md-block-editor");
  await expect(editor).toHaveValue("* * *");
  await editor.press("Escape");
  await expect(editor).toHaveCount(0);
  await expect(status).toHaveText(cleanStatus);
  await page.locator("#saveBtn").click();
  await expect.poll(() => fileLog(page)).toContain(`write ${name}`);
  expect(await textOfFile(page, name)).toBe(text); // Why: The fake file logs the write after its contents have been committed.
});

test("AT-PBK-19 (INV-107, INV-19) should leave the blocked picture and diagram off the network in both print paths", async ({ page, browserName, externalRequests }) => {
  await page.addInitScript(() => {
    window.__e2ePrintCalled = false;
    window.print = () => {
      window.dispatchEvent(new Event("beforeprint"));
      window.__e2ePrintCalled = true;
      window.dispatchEvent(new Event("afterprint"));
    };
  });
  page.on("dialog", (dialog) => dialog.dismiss());
  await page.goto("/");
  await renderMarkdown(page, "First paragraph.\n\n***\n\n![Blocked](https://example.com/blocked.png)\n\n```plantuml\n@startuml\nA -> B\n@enduml\n```\n");
  const picture = page.locator("#preview .external-image-placeholder");
  const diagram = page.locator("#preview .plantuml-error");
  await expect(picture).toBeVisible();
  // Why: Dismissing the full render's consent dialog shows the canceled message. The pending box belongs to a partial render waiting for its Render button.
  await expect(diagram).toBeVisible();
  await expect(diagram).toHaveText("PlantUML diagram (not sent)");
  await expect(pageMarks(page)).toBeVisible();
  await expectPageBreakOnPaper(page);
  if (browserName === "chromium") {
    expect(pdfSheets(await page.pdf(A4_PDF))).toBe(2);
  }
  expect(externalRequests).toEqual([]);

  await page.locator("#editBtn").click();
  await chooseA4Pdf(page);
  await expect.poll(() => page.evaluate(() => window.__e2ePrintCalled)).toBe(true);
  await expect(picture).toBeVisible();
  await expect(diagram).toHaveText("PlantUML diagram (not sent)");
  expect(externalRequests).toEqual([]);
});

test("AT-PBK-20 (INV-107, FS-14) should print asterisks as code-view text on the same sheet", async ({ page, browserName }) => {
  await page.goto("/");
  await dropFile(page, { name: "page-break.txt", text: "A\n\n***\n\nB\n" });
  await expect(page.locator("body")).toHaveClass(/\bview-code\b/);
  await putOnPaper(page, PAPER.portrait);
  await expect(page.locator("#codeViewBody")).toBeVisible();
  await expect(page.locator("#codeViewBody")).toContainText("***");
  await expect(pageMarks(page)).toHaveCount(0);
  if (browserName === "chromium") expect(pdfSheets(await page.pdf(A4_PDF))).toBe(1);
});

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

test("INV-139 should print a diagram as the light screen shows it when the screen is dark, and bring the dark one back with its zoom", async ({ page }) => {
  await page.goto("/");
  await renderMarkdown(page, "```mermaid\nflowchart LR\n  A --> B\n```\n");
  await settled(page);
  const colors = () =>
    page.locator("#preview .mermaid").evaluate((box) => {
      const { fill, stroke } = getComputedStyle(box.querySelector("svg .node rect"));
      return { fill, stroke, filter: getComputedStyle(box.querySelector("svg")).filter };
    });
  const light = await colors();
  await afterFullRender(page, () => page.keyboard.press("d"));
  await settled(page);
  const dark = await colors();
  expect(dark).not.toEqual(light);
  await page.locator("#preview .mermaid > svg").evaluate((svg) => (svg.dataset.kept = "yes"));

  await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
  await page.emulateMedia({ media: "print" });
  await expect.poll(() => colors()).toEqual(light);
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await page.emulateMedia({ media: "screen" });
  await expect.poll(() => colors()).toEqual(dark);
  await expect(page.locator("#preview .mermaid > svg")).toHaveAttribute("data-kept", "yes");
});

test("FS-14 should print the whole text of an open block editor, with the words typed last, and show nothing of it on the screen", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/");
  await renderMarkdown(page, `# Open\n\n${"several plain words ".repeat(40)}\n`);
  await page.locator("#editBtn").click();
  await page.locator("#preview p").click();
  const editor = page.locator("#preview textarea.md-block-editor");
  await editor.press("Control+End");
  await editor.pressSequentially(" LASTTYPED");
  await putOnPaper(page, PAPER.portrait);
  const text = page.locator("#preview .grsmd-paper-text");
  await expect(text).toBeVisible();
  await expect(text).toContainText("LASTTYPED");
  await expect(editor).toBeHidden();
  await expect.poll(() => text.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
  await page.emulateMedia({ media: "screen" });
  await expect(text).toBeHidden();
  await expect(editor).toBeVisible();
  await editor.press("Shift");
  await expect(text).toHaveCount(0);
  await expect(editor).toHaveValue(/ LASTTYPED$/);
});

for (const { name, markdown, band } of [
  { name: "the first editor of an empty document", markdown: "", band: "" },
  { name: "an open comment", markdown: "Text.\n\n<!-- note -->\n", band: "#preview > .md-block-hidden" },
  { name: "an open link definition", markdown: "See [a].\n\n[a]: https://a.example/\n", band: "#preview > .md-block-hidden" },
]) {
  test(`FS-14, INV-41 (4-a), INV-49 (1-a) should print the words typed in ${name}, and leave the caret in it`, async ({ page, browserName }) => {
    await page.goto("/");
    if (markdown) await renderMarkdown(page, markdown);
    await page.locator("#editBtn").click();
    if (band) await page.locator(band).click();
    const editor = page.locator("#preview textarea.md-block-editor");
    await expect(editor).toBeFocused();
    await page.keyboard.press("Control+End");
    await page.keyboard.type(" LASTTYPED");
    await putOnPaper(page, PAPER.portrait);
    await expect(page.locator("#preview .grsmd-paper-text")).toBeVisible();
    await expect(page.locator("#preview .grsmd-paper-text")).toContainText("LASTTYPED");
    await page.emulateMedia({ media: "screen" });
    // Why: Firefox takes the focus from any editor at this emulation, a paragraph's too, and leaves it there in a real print (measured 2026-12-25).
    if (browserName === "firefox") return;
    await expect(editor).toBeFocused();
    await page.keyboard.type("i"); // Why: Outside a text box this letter opens the index (INV-14).
    await expect(editor).toHaveValue(/ LASTTYPEDi$/);
    await expect(page.locator("#indexBtn")).toHaveAttribute("aria-expanded", "false");
  });
}

test("INV-41 (4-a) should print no band of a block that shows nothing while it is not open", async ({ page }) => {
  await page.goto("/");
  await renderMarkdown(page, "Text.\n\n<!-- note -->\n");
  await page.locator("#editBtn").click();
  await expect(page.locator("#preview > .md-block-hidden")).toBeVisible();
  await putOnPaper(page, PAPER.portrait);
  await expect(page.locator("#preview > .md-block-hidden")).toBeHidden();
});

test("5.24.7 should print a Gantt chart as wide as the paper's text, with no dates that cover each other, and bring the wide one back", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/");
  await renderMarkdown(page, "```mermaid\ngantt\n  dateFormat YYYY-MM-DD\n  section Work\n  First :a1, 2026-01-05, 40d\n  Second :a2, after a1, 50d\n```\n");
  await settled(page);
  const svg = page.locator("#preview .mermaid > svg");
  const widthOf = () => svg.evaluate((chart) => chart.viewBox.baseVal.width);
  const screenWidth = await widthOf();
  expect(screenWidth).toBeGreaterThan(1000);
  await putOnPaper(page, PAPER.portrait);
  await expect.poll(widthOf).toBe(718);
  const overlaps = () =>
    svg.locator(".grid text").evaluateAll((dates) => {
      const boxes = dates.map((date) => date.getBoundingClientRect());
      return { shown: boxes.length > 3, covered: boxes.slice(1).filter(({ left }, i) => left < boxes[i].right).length };
    });
  await expect.poll(overlaps).toEqual({ shown: true, covered: 0 });
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await expect.poll(widthOf).toBe(screenWidth);
});

test("INV-53 should print neither the frame of the block under the mouse nor the caret of an open cell", async ({ page }) => {
  await page.goto("/");
  await renderMarkdown(page, "| A | B |\n|---|---|\n| one | two |\n\nA paragraph.\n");
  await page.locator("#editBtn").click();
  await page.locator("#preview td").first().click();
  await page.locator("#preview p").hover();
  const block = page.locator("#preview > .md-block", { has: page.locator("p") });
  await expect(block).toHaveCSS("outline-style", "dashed");
  await page.emulateMedia({ media: "print" });
  await expect(block).toHaveCSS("outline-style", "none");
  await expect(page.locator("#preview td").first()).toHaveCSS("caret-color", "rgba(0, 0, 0, 0)");
});

test("FS-14 should keep the words of a short column whole beside a cell with a long URL", async ({ page }) => {
  await page.goto("/");
  await renderMarkdown(page, `| State | Owner | Address |\n|---|---|---|\n| Finished | Somebody | https://example.com/${"a-long-path/".repeat(12)} |\n`);
  await settled(page);
  await putOnPaper(page, PAPER.portrait);
  await expect
    .poll(() =>
      page.locator("#preview td").evaluateAll((cells) =>
        cells.map((cell) => {
          const range = document.createRange();
          range.selectNodeContents(cell);
          return new Set([...range.getClientRects()].map(({ top }) => Math.round(top))).size > 1;
        }),
      ),
    )
    .toEqual([false, false, true]);
  await expect.poll(() => tablesOnPaper(page)).toEqual([{ isInside: true, isBroken: false }]);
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

test("INV-116 (4) should print the words typed in a block that is still open when the paper is chosen", async ({ page }) => {
  await page.addInitScript(() => {
    window.print = () => (window.__e2ePrinted = document.querySelector("#preview").textContent);
  });
  await page.goto("/");
  await renderMarkdown(page, "A paragraph.\n");
  await page.locator("#editBtn").click();
  await page.locator("#preview p").click();
  const editor = page.locator("#preview textarea.md-block-editor");
  await editor.press("Control+End");
  await editor.pressSequentially(" LASTTYPED");
  await page.locator("#paletteSaveAs").click();
  await page.locator("#paletteSaveAsMenu").getByRole("button", { name: ".pdf" }).click();
  await page.locator("#palettePaperMenu").getByRole("button", { name: "A4 portrait" }).click();
  await expect.poll(() => page.evaluate(() => window.__e2ePrinted)).toContain("A paragraph. LASTTYPED");
  await expect(editor).toHaveCount(0);
});

/**
 * Summary: The function shall open a document whose picture does not arrive before release() is called, start its print, and return when the page shows the wait.
 * @param text - goes before the picture
 */
async function startPrintWithSlowPicture(page, text) {
  await page.addInitScript(() => {
    window.__e2ePrints = [];
    window.print = () => {
      window.dispatchEvent(new Event("beforeprint"));
      window.__e2ePrints.push({ at: performance.now(), text: [...document.querySelectorAll("#preview .grsmd-paper-text")].map((el) => el.textContent).join() });
      window.dispatchEvent(new Event("afterprint"));
    };
  });
  let release = () => {};
  const released = new Promise((resolve) => (release = resolve));
  await page.route("**/slow.png", async (route) => {
    await released;
    await route.fulfill({ contentType: "image/png", body: Buffer.from(ONE_PIXEL, "base64") }).catch(() => {}); // Why: The page can have closed, or have left the picture, by then.
  });
  page.once("dialog", (dialog) => dialog.accept());
  await page.goto("/");
  await dropFile(page, { name: "first.md", text: `${text}\n\n![slow](slow.png)\n` });
  await page.locator("#preview .external-image-placeholder").click(); // Why: The image has a server, so it waits for the consent.
  await page.locator("#editBtn").click();
  const choosePaper = async () => {
    await page.locator("#paletteSaveAs").click();
    await page.locator("#paletteSaveAsMenu").getByRole("button", { name: ".pdf" }).click();
    await page.locator("#palettePaperMenu").getByRole("button", { name: "A4 portrait" }).click();
  };
  // Why: The wait starts at the press on the paper, and the presses before it take long on a busy computer.
  await page.evaluate(() => addEventListener("click", () => (window.__e2ePressedAt = performance.now()), true));
  await choosePaper();
  const pressedAt = await page.evaluate(() => window.__e2ePressedAt);
  await expect(page.locator("#paletteSaveAs")).toHaveAttribute("aria-busy", "true");
  await expect(page.locator("#preview p").first()).toHaveCSS("cursor", "progress");
  return { release, choosePaper, pressedAt, prints: () => page.evaluate(() => window.__e2ePrints) };
}

// Why: Each of these letters is in one place of the document only, so the PDF tells by its letters what was printed.
const LETTER = { text: "\u03a9", label: "\u0416", comment: "\u0419" };

for (const isPrepared of [true, false]) {
  test(`INV-132 (6) should ${isPrepared ? "print every diagram as a picture" : "print a diagram as its source without the app's own step (the check above can fail)"}, in a PDF of Firefox`, async ({ browserName, playwright, baseURL }, info) => {
    test.skip(browserName !== "firefox", "this print is Firefox's");
    test.setTimeout(90_000);
    const diagram = `\`\`\`mermaid\nflowchart TD\n  %% ${LETTER.comment}\n  A[Start ${LETTER.label}] --> B[End]\n\`\`\``;
    const pdf = await printInFirefox({
      executablePath: playwright.firefox.executablePath(),
      folder: info.outputPath("firefox"),
      url: baseURL,
      arg: { isPrepared, text: [`Text ${LETTER.text}`, ...Array.from({ length: 30 }, (_, i) => `## Part ${i}\n\n${diagram}`)].join("\n\n") },
      prepare: async ({ isPrepared, text }) => {
        const until = async (isTrue) => {
          while (!isTrue()) await new Promise((go) => setTimeout(go, 50));
        };
        if (!isPrepared) window.addEventListener("beforeprint", (event) => event.stopImmediatePropagation(), true);
        await until(() => performance.getEntriesByName("grsmd-core-ready").length > 0);
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(new File([text], "notes.md"));
        for (const type of ["dragover", "drop"]) document.querySelector("#preview").dispatchEvent(new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true }));
        await until(() => document.querySelector("#preview .mermaid > svg"));
        if (!document.querySelector("#preview .mermaid-loading")) throw new Error("No diagram waits, so the print would show nothing");
      },
    });
    const { text, label, comment } = LETTER;
    expect(lettersIn(pdf, [text, label, comment])).toEqual(isPrepared ? [text, label] : [text, label, comment]);
  });
}

test("INV-116 (4) should open no print window when another document came during the wait", async ({ page }) => {
  const { release, choosePaper, prints } = await startPrintWithSlowPicture(page, "First document.");
  await dropFile(page, { name: "second.md", text: "Second document.\n" });
  await expect(page.locator("#preview")).toContainText("Second document.");
  release();
  const saveAs = page.locator("#paletteSaveAs");
  await expect(saveAs).not.toHaveAttribute("aria-busy");
  await expect(page.locator("#preview p").first()).not.toHaveCSS("cursor", "progress");
  expect(await prints()).toEqual([]); // Why: The mark of the wait goes right before the window opens, so one read is enough.
  await expect(async () => {
    if (!(await saveAs.isVisible())) await page.locator("#editBtn").click();
    await expect(saveAs).toBeVisible({ timeout: 500 });
  }).toPass();
  await choosePaper();
  await expect.poll(async () => (await prints()).length).toBe(1);
});

for (const isAnswered of [true, false]) {
  test(`INV-116 (4) should keep every letter typed in a block that was opened during the wait, and print it once, when the picture ${isAnswered ? "arrives late" : "never arrives"}`, async ({ page }) => {
    const { release, pressedAt, prints } = await startPrintWithSlowPicture(page, "A paragraph.");
    const dialogs = [];
    page.on("dialog", (dialog) => {
      dialogs.push(dialog.message());
      void dialog.dismiss();
    });
    await page.locator("#preview p", { hasText: "A paragraph." }).click();
    const editor = page.locator("#preview textarea.md-block-editor");
    await editor.press("Control+End");
    const typed = " Iced cold drinks: feel free"; // Why: Each letter that is a shortcut of the page (INV-14) would act on the page if the editor closed.
    await page.keyboard.type(typed, { delay: 20 });
    if (isAnswered) release();
    let more = "";
    await expect(async () => {
      await page.keyboard.type(" decline", { delay: 20 });
      more += " decline";
      expect(await prints()).toHaveLength(1);
    }).toPass({ timeout: 10_000, intervals: [50] });
    await page.keyboard.type(" END");
    await expect(editor).toHaveValue(`A paragraph.${typed}${more} END`);
    const [print] = await prints();
    expect(print.text).toContain(typed.trim());
    expect(print.at - pressedAt).toBeLessThan(5500); // Why: The window opens 5 s after the press at the latest, and a timer of a busy page can be late.
    await expect(page.locator("#paletteSaveAs")).not.toHaveAttribute("aria-busy");
    expect(await prints()).toHaveLength(1); // Why: Without the mark of the wait no second window can come any more, so one read is enough.
    await expect(page.locator("body")).not.toHaveClass(/dark/);
    expect(dialogs).toEqual([]);
  });
}

test("FS-14 should leave the focus and the caret in an open editor through a real print", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "only Chromium prints to a PDF here");
  await page.goto("/");
  await renderMarkdown(page, "A paragraph.\n");
  await page.locator("#editBtn").click();
  await page.locator("#preview p").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" one");
  await page.pdf({ preferCSSPageSize: true });
  await page.keyboard.type(" decided");
  await expect(page.locator("#preview textarea.md-block-editor")).toHaveValue("A paragraph. one decided");
});

test("INV-139 should leave a zoomed diagram where the user moved it when a dark screen is printed", async ({ page }) => {
  await page.goto("/");
  await renderMarkdown(page, `\`\`\`mermaid\nflowchart LR\n${Array.from({ length: 14 }, (_, i) => `  N${i}[Step ${i}] --> N${i + 1}[Step ${i + 1}]`).join("\n")}\n\`\`\`\n`);
  await afterFullRender(page, () => page.keyboard.press("d"));
  await settled(page);
  const box = page.locator("#preview .mermaid");
  await box.hover();
  await page.keyboard.down("Control");
  for (let i = 0; i < 8; i++) await page.mouse.wheel(0, -200);
  await page.keyboard.up("Control");
  await expect.poll(() => box.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeGreaterThan(300);
  await box.evaluate((el) => (el.scrollLeft = 300));
  await putOnPaper(page, PAPER.portrait);
  await expect.poll(() => box.evaluate((el) => el.scrollLeft)).toBe(0);
  await page.emulateMedia({ media: "screen" });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await expect.poll(() => box.evaluate((el) => Math.round(el.scrollLeft))).toBe(300); // Why: Firefox rounds the place to its own pixels.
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
