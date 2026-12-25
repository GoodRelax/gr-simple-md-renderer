import { test, expect, renderMarkdown, dropFile, afterFullRender, fireClipboardEvent, discardShownText } from "./fixtures.js";

// Spec: PRT-X16, 5.8.1.
// Why: style.css colors the code with Primer prettylights, because no highlight.js theme CSS is bundled.

const MARKDOWN = [
  "Text with a [link](#x) and `inline code`.",
  "",
  "> quoted",
  "",
  "| a | b |",
  "|---|---|",
  "| 1 | 2 |",
  "",
  "```js",
  "const answer = 42;",
  "```",
  "",
  // Why: highlight.js leaves class="nohighlight" alone, so only style.css decides its ground.
  "<pre><b><code class=\"nohighlight\">nested</code></b></pre>",
  "",
  "```mermaid",
  "flowchart LR",
  "  A --> B",
  "```",
  "",
].join("\n");

const TRANSPARENT = "rgba(0, 0, 0, 0)";

/** Summary: The function shall return computed style values of the first element that matches each selector. */
async function colors(page) {
  return page.evaluate(() => {
    const cs = (sel, pseudo) => getComputedStyle(document.querySelector(sel), pseudo);
    return {
      body: cs("body").backgroundColor,
      topbar: cs("#topbar").backgroundColor,
      editor: cs("#editor").backgroundColor,
      text: cs("#preview p").color,
      link: cs("#preview a").color,
      inlineCode: cs("#preview p code").backgroundColor,
      inlineCodeRadius: cs("#preview p code").borderTopLeftRadius,
      pre: cs("#preview pre").backgroundColor,
      preCode: cs("#preview pre code").backgroundColor,
      prePadding: cs("#preview pre").paddingLeft,
      preCodePadding: cs("#preview pre code").paddingLeft,
      preText: cs("#preview pre code").color,
      nestedPreCode: cs("#preview pre b code.nohighlight").backgroundColor,
      nestedPreCodePadding: cs("#preview pre b code.nohighlight").paddingLeft,
      nestedPreCodeRadius: cs("#preview pre b code.nohighlight").borderTopLeftRadius,
      keyword: cs("#preview pre .hljs-keyword").color,
      quote: cs("#preview blockquote").color,
      quoteLine: cs("#preview blockquote").borderLeftColor,
      tableLine: cs("#preview td").borderTopColor,
      mermaid: cs("#preview .mermaid").backgroundColor,
      mermaidSvg: cs("#preview .mermaid svg").backgroundColor,
    };
  });
}

test("PRT-X16, 5.8.1 should show GitHub light colors in the preview, and leave the top bar and the editor as they are, when the theme is light", async ({ page }) => {
  await page.goto("/");
  await renderMarkdown(page, MARKDOWN);
  await expect(page.locator("#preview .mermaid svg")).toBeVisible();

  const c = await colors(page);
  expect(c.topbar).toBe("rgb(240, 240, 240)");
  expect(c.editor).toBe("rgb(255, 248, 240)");
  expect(c.text).toBe("rgb(31, 35, 40)");
  expect(c.link).toBe("rgb(9, 105, 218)");
  expect(c.inlineCode).toMatch(/^rgba\(129, 139, 152, 0\.12\d*\)$/);
  expect(c.inlineCodeRadius).toBe("6px");
  expect(c.pre).toBe("rgb(246, 248, 250)");
  expect(c.preCode).toBe(TRANSPARENT);
  expect(c.prePadding).toBe("16px");
  expect(c.preCodePadding).toBe("0px");
  expect(c.nestedPreCode).toBe(TRANSPARENT);
  expect(c.nestedPreCodePadding).toBe("0px");
  expect(c.nestedPreCodeRadius).toBe("0px");
  expect(c.keyword).toBe("rgb(207, 34, 46)"); // Why: This is the prettylights keyword #cf222e.
  expect(c.preText).toBe("rgb(31, 35, 40)");
  expect(c.quote).toBe("rgb(89, 99, 110)");
  expect(c.quoteLine).toBe("rgb(209, 217, 224)");
  expect(c.tableLine).toBe("rgb(209, 217, 224)");
  expect(c.mermaid).toBe(TRANSPARENT);
  expect(c.mermaidSvg).toBe(TRANSPARENT);
});

test("PRT-X16, 5.8.1 should show GitHub dark colors on the page and in the preview, and leave the editor's ground as it is, when the theme is dark", async ({ page }) => {
  await page.goto("/");
  await renderMarkdown(page, MARKDOWN);
  await afterFullRender(page, () => page.keyboard.press("d"));
  await expect(page.locator("body")).toHaveClass(/\bdark\b/);
  await expect(page.locator("#preview .mermaid svg")).toBeVisible();

  const c = await colors(page);
  expect(c.body).toBe("rgb(13, 17, 23)");
  expect(c.topbar).toBe("rgb(21, 27, 35)");
  expect(c.editor).toBe("rgb(45, 37, 32)");
  expect(c.text).toBe("rgb(240, 246, 252)");
  expect(c.link).toBe("rgb(68, 147, 248)");
  expect(c.inlineCode).toBe("rgba(101, 108, 118, 0.2)");
  expect(c.pre).toBe("rgb(21, 27, 35)");
  expect(c.preCode).toBe(TRANSPARENT);
  expect(c.prePadding).toBe("16px");
  expect(c.preCodePadding).toBe("0px");
  expect(c.nestedPreCode).toBe(TRANSPARENT);
  expect(c.nestedPreCodePadding).toBe("0px");
  expect(c.nestedPreCodeRadius).toBe("0px");
  expect(c.keyword).toBe("rgb(255, 123, 114)"); // Why: This is the prettylights keyword #ff7b72.
  expect(c.preText).toBe("rgb(240, 246, 252)");
  expect(c.quote).toBe("rgb(145, 152, 161)");
  expect(c.quoteLine).toBe("rgb(61, 68, 77)");
  expect(c.tableLine).toBe("rgb(61, 68, 77)");
  expect(c.mermaid).toBe(TRANSPARENT);
  expect(c.mermaidSvg).toBe(TRANSPARENT);
});

test("PRT-X16, 5.8.1 should color the code view, its line numbers and its highlighting in dark and in light", async ({ page }) => {
  await page.goto("/");
  await dropFile(page, { name: "sample.py", text: "def f():\n    return 1\n" });
  await expect(page.locator("body")).toHaveClass(/\bview-code\b/);
  await expect(page.locator("body")).toHaveClass(/\bdark\b/);

  const read = () =>
    page.evaluate(() => {
      const body = document.querySelector("#codeViewBody");
      const line = document.querySelector(".code-line");
      return {
        ground: getComputedStyle(body).backgroundColor,
        text: getComputedStyle(body).color,
        number: getComputedStyle(line, "::before").color,
        keyword: getComputedStyle(document.querySelector("#codeViewBody .hljs-keyword")).color,
      };
    });

  await expect.poll(() => read()).toEqual({
    ground: "rgb(13, 17, 23)",
    text: "rgb(240, 246, 252)",
    number: "rgb(145, 152, 161)",
    keyword: "rgb(255, 123, 114)",
  });

  await page.keyboard.press("l");
  await expect(page.locator("body")).not.toHaveClass(/\bdark\b/);
  await expect.poll(() => read()).toEqual({
    ground: "rgb(255, 255, 255)",
    text: "rgb(31, 35, 40)",
    number: "rgb(89, 99, 110)",
    keyword: "rgb(207, 34, 46)",
  });
});

/** Summary: The function shall render the Markdown in dark, enter edit mode, open the first paragraph, and return the focused block editor and a reader of its ground, border and ring. */
async function openDarkEditor(page, markdown) {
  await page.goto("/");
  await renderMarkdown(page, markdown);
  await afterFullRender(page, () => page.keyboard.press("d"));
  await expect(page.locator("body")).toHaveClass(/\bdark\b/);
  await page.locator("#editBtn").click();
  await page.locator("#preview p").first().click();
  const editor = page.locator("#preview textarea.md-block-editor");
  await expect(editor).toBeFocused();
  const look = () =>
    editor.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { ground: cs.backgroundColor, border: cs.borderTopStyle, outline: cs.outlineStyle };
    });
  return { editor, look };
}

test("INV-53 should print no focus ring on the focused block editor with the marks layer when dark", async ({ page }) => {
  // Why: A paragraph with a mark (U+00A0) has the marks layer, so the ground of its editor is transparent on screen already; the next test has no layer.
  const { editor, look } = await openDarkEditor(page, MARKDOWN.replace("Text with", "Text\u00a0with"));
  await expect(editor).toHaveClass(/\bmd-block-editor-overlaid\b/);
  await expect(page.locator("#preview .md-invisible-overlay")).toHaveCount(1);
  await expect.poll(() => look()).toEqual({ ground: TRANSPARENT, border: "none", outline: "solid" }); // Why: On screen the editor has the focus ring and no border line (INV-83).
  await page.emulateMedia({ media: "print" });
  // Why: A print takes the page as it is at that moment, so a later read would hide what fades or goes only after it.
  expect(await look()).toEqual({ ground: TRANSPARENT, border: "none", outline: "none" });
  await page.emulateMedia({ media: null });
});

test("INV-53 should print no ground of a block editor without the marks layer when dark", async ({ page }) => {
  // Why: Over CONFIG.edit.invisibleMarkMaxChars (50,000) there is no marks layer, so the editor has the dark ground #010409 itself on screen.
  const { editor, look } = await openDarkEditor(page, "a".repeat(50001));
  await expect(editor).not.toHaveClass(/\bmd-block-editor-overlaid\b/);
  await expect.poll(async () => (await look()).ground).toBe("rgb(1, 4, 9)");
  await page.emulateMedia({ media: "print" });
  // Why: A print takes the page as it is at that moment, so a later read would hide what fades or goes only after it.
  expect(await look()).toEqual({ ground: TRANSPARENT, border: "none", outline: "none" });
  await page.emulateMedia({ media: null });
});

test("PRT-AH01, 5.8.1 should print the document in the light colors when dark (owner ruling 2026-10-22)", async ({ page }) => {
  await page.goto("/");
  await renderMarkdown(page, MARKDOWN);
  await afterFullRender(page, () => page.keyboard.press("d"));
  await expect(page.locator("body")).toHaveClass(/\bdark\b/);
  await expect(page.locator("#preview .mermaid svg")).toBeVisible();
  expect((await colors(page)).text).toBe("rgb(240, 246, 252)"); // Why: The screen is still dark before the print.

  await page.emulateMedia({ media: "print" });
  const c = await colors(page);
  expect(c.body).toBe(TRANSPARENT);
  expect(c.text).toBe("rgb(31, 35, 40)");
  expect(c.link).toBe("rgb(9, 105, 218)");
  expect(c.inlineCode).toMatch(/^rgba\(129, 139, 152, 0\.12\d*\)$/);
  expect(c.pre).toBe("rgb(246, 248, 250)");
  expect(c.preText).toBe("rgb(31, 35, 40)");
  expect(c.keyword).toBe("rgb(207, 34, 46)");
  expect(c.quote).toBe("rgb(89, 99, 110)");
  expect(c.tableLine).toBe("rgb(209, 217, 224)");
  await page.emulateMedia({ media: null });
});

test("PRT-AH01, 5.8.1 should print the code view in the light colors when dark", async ({ page }) => {
  await page.goto("/");
  await dropFile(page, { name: "sample.py", text: "def f():\n    return 1\n" });
  await expect(page.locator("body")).toHaveClass(/\bdark\b/);
  await page.emulateMedia({ media: "print" });
  const look = await page.evaluate(() => {
    const body = document.querySelector("#codeViewBody");
    return {
      ground: getComputedStyle(body).backgroundColor,
      text: getComputedStyle(body).color,
      number: getComputedStyle(document.querySelector(".code-line"), "::before").color,
      keyword: getComputedStyle(document.querySelector("#codeViewBody .hljs-keyword")).color,
    };
  });
  expect(look).toEqual({
    ground: "rgb(255, 255, 255)",
    text: "rgb(31, 35, 40)",
    number: "rgb(89, 99, 110)",
    keyword: "rgb(207, 34, 46)",
  });
  await page.emulateMedia({ media: null });
});

test("PRT-AH01, 5.8.1 should not print the key hint and toasts", async ({ page }) => {
  await page.goto("/");
  await renderMarkdown(page, MARKDOWN);
  // Why: This is the element that utils.showToast makes, with no state of the app.
  await page.evaluate(() => {
    const toast = document.createElement("div");
    toast.className = "toast";
    toast.textContent = "toast";
    document.getElementById("toastContainer").appendChild(toast);
  });
  const display = () =>
    page.evaluate(() => ["#keyHint", "#toastContainer"].map((sel) => getComputedStyle(document.querySelector(sel)).display));
  await expect.poll(() => display()).toEqual(["block", "flex"]); // Why: What is hidden already would pass the check of the print without its rule.
  await page.emulateMedia({ media: "print" });
  // Why: A print takes the page as it is at that moment, so a later read would hide what fades or goes only after it.
  expect(await display()).toEqual(["none", "none"]);
  await page.emulateMedia({ media: null });
});

test("INV-70 should take the ground of an invisible character's mark away in print, and keep the character", async ({ page }) => {
  await page.goto("/");
  await renderMarkdown(page, MARKDOWN);
  await afterFullRender(page, () => page.keyboard.press("d"));
  await expect(page.locator("body")).toHaveClass(/\bdark\b/);
  await expect(page.locator("#preview .mermaid svg")).toBeVisible(); // Why: The diagram tells that the dark render is done.
  // Why: This is the element with which the renderer wraps a character in a cell.
  await page.evaluate(() => {
    const mark = document.createElement("span");
    mark.className = "grsmd-invisible";
    mark.id = "e2eMark";
    mark.textContent = "\u00a0";
    document.querySelector("#preview td").appendChild(mark);
  });
  const look = () =>
    page.evaluate(() => {
      const cs = getComputedStyle(document.getElementById("e2eMark"));
      return { ground: cs.backgroundColor, shadow: cs.boxShadow, display: cs.display };
    });
  await expect.poll(async () => (await look()).ground).toBe("rgba(187, 128, 9, 0.15)"); // Why: The ground on screen is #bb800926.
  await page.emulateMedia({ media: "print" });
  // Why: A print takes the page as it is at that moment, so a later read would hide what fades or goes only after it.
  expect(await look()).toEqual({ ground: TRANSPARENT, shadow: "none", display: "inline" });
  await page.emulateMedia({ media: null });
});

const pasteText = (page, text) => fireClipboardEvent(page.locator("body"), "paste", { "text/plain": text });

test("5.8.1 should start a short table cell's text level with the first line of a long cell beside it, and keep the side alignment of the delimiter row (owner ruling TVA1)", async ({ page }) => {
  await page.goto("/");
  const long = "long words that wrap ".repeat(40).trim();
  await renderMarkdown(page, ["| key | value | right |", "|---|:---:|---:|", `| short | ${long} | r |`].join("\n"));
  const cells = await page.evaluate(() => {
    const textTop = (cell) => {
      const range = document.createRange();
      range.selectNodeContents(cell);
      return range.getClientRects()[0].top;
    };
    const [short, long, right] = document.querySelectorAll("#preview tbody td");
    const head = document.querySelector("#preview thead th");
    return {
      shortTop: textTop(short),
      longTop: textTop(long),
      longHeight: long.getBoundingClientRect().height,
      shortAlign: getComputedStyle(short).textAlign,
      headAlign: getComputedStyle(head).textAlign,
      longAlign: getComputedStyle(long).textAlign,
      rightAlign: getComputedStyle(right).textAlign,
    };
  });
  // Why: The long cell must wrap into several lines, or the check says nothing.
  expect(cells.longHeight).toBeGreaterThan(60);
  expect(Math.abs(cells.shortTop - cells.longTop)).toBeLessThanOrEqual(1);
  // Why: The side alignment stays that of the delimiter row; the align attribute reads -webkit-center / -webkit-right in some browsers.
  expect(cells.longAlign).toMatch(/center$/);
  expect(cells.rightAlign).toMatch(/right$/);
  expect(cells.shortAlign).not.toMatch(/center$/);
  expect(cells.headAlign).not.toBe("left");
});

test("5.8.2 should give the rendered document a line height of 1.6 times the font size in every kind of block (owner ruling JGQA L1 = a)", async ({ page }) => {
  await page.goto("/");
  await renderMarkdown(page, ["# Heading", "", "A paragraph of text.", "", "- item", "", "> quoted", "", "| a | b |", "|---|---|", "| 1 | 2 |", "", "```js", "const answer = 42;", "```", ""].join("\n"));
  const lines = await page.evaluate(() => {
    const ratio = (selector) => {
      const style = getComputedStyle(document.querySelector(selector));
      return { selector, lineHeight: parseFloat(style.lineHeight), fontSize: parseFloat(style.fontSize) };
    };
    return ["#preview", "#preview h1", "#preview p", "#preview li", "#preview blockquote p", "#preview td", "#preview pre code"].map(ratio);
  });
  for (const line of lines) {
    expect(line.lineHeight, line.selector).toBeCloseTo(line.fontSize * 1.6, 1);
  }
});

test.describe("the OS color scheme is dark", () => {
  test.use({ colorScheme: "dark" });

  test("INV-12 should show the dark colors at the first load, and bring them back at Clear after a light render", async ({ page }) => {
    discardShownText(page);
    await page.goto("/");
    await expect(page.locator("body")).toHaveClass(/\bdark\b/);
    await renderMarkdown(page, "# Light\n");
    await expect(page.locator("body")).not.toHaveClass(/\bdark\b/);
    await page.locator("#clearBtn").click();
    await expect(page.locator("body")).toHaveClass(/\bview-unrendered\b/);
    await expect(page.locator("body")).toHaveClass(/\bdark\b/);
  });

  test("INV-08 should render a .md file dropped in the initial state dark", async ({ page }) => {
    await page.goto("/");
    await dropFile(page, { name: "os-dark.md", text: "# Dropped\n", type: "text/markdown" });
    await expect(page.locator("body")).toHaveClass(/\bview-markdown\b/);
    await expect(page.locator("#preview h1")).toHaveText("Dropped");
    await expect(page.locator("body")).toHaveClass(/\bdark\b/);
  });

  test("INV-08 should render Markdown pasted in the initial state dark", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("body")).toHaveClass(/\bview-unrendered\b/);
    await pasteText(page, "# Pasted\n");
    await expect(page.locator("body")).toHaveClass(/\bview-markdown\b/);
    await expect(page.locator("#preview h1")).toHaveText("Pasted");
    await expect(page.locator("body")).toHaveClass(/\bdark\b/);
  });
});

test.describe("the OS color scheme is light", () => {
  test.use({ colorScheme: "light" });

  test("INV-08, INV-12 should show the first load, a .md drop and a paste after Clear light", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("body")).toHaveClass(/\bview-unrendered\b/);
    await expect(page.locator("body")).not.toHaveClass(/\bdark\b/);
    await dropFile(page, { name: "os-light.md", text: "# Dropped\n", type: "text/markdown" });
    await expect(page.locator("#preview h1")).toHaveText("Dropped");
    await expect(page.locator("body")).not.toHaveClass(/\bdark\b/);
    await page.keyboard.press("d");
    await expect(page.locator("body")).toHaveClass(/\bdark\b/);
    await page.locator("#clearBtn").click();
    await expect(page.locator("body")).toHaveClass(/\bview-unrendered\b/);
    await expect(page.locator("body")).not.toHaveClass(/\bdark\b/);
    await pasteText(page, "# Pasted\n");
    await expect(page.locator("#preview h1")).toHaveText("Pasted");
    await expect(page.locator("body")).not.toHaveClass(/\bdark\b/);
  });
});
