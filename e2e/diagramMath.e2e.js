import { PAGES, SETTLE_MS, test } from "./countedRequests.js";
import { diagramsOnScreenDrawn, drawAllDiagrams, expect, renderMarkdown, settled, test as servedTest } from "./fixtures.js";

// Spec: 5.28.6, INV-135 (9), INV-139.
// Why: The fonts in the style sheets, the copied pictures and a print need a browser; the layout itself is AT-DGM.

const fence = (source) => `\`\`\`mermaid\n${source}\n\`\`\``;
const doc = (sources) => `# T\n\n${sources.map(fence).join("\n\n")}\n\nend\n`;
const FORMULAS = [
  'flowchart LR\n  A["$$\\sqrt{x^2+y^2}$$"] -->|"$$\\frac{a}{b}$$"| B["speed $$v$$ of a car"]',
  "sequenceDiagram\n  A->>B: $$\\hat{y} = \\sum_{i=1}^{n} w_i x_i$$",
  "stateDiagram-v2\n  s1: Low $$E_1$$\n  s1 --> s2",
  "classDiagram\n  A --> B : $$\\begin{pmatrix}a&b\\\\c&d\\end{pmatrix}$$",
];
const [, FILE_URL, serveFile] = PAGES[1];

for (const [name, url, serve] of PAGES) {
  test(`5.28.6 should draw the formulas of diagrams as shapes on ${name}, in both themes and always light on paper, without a request`, async ({ context, page, externalRequests, connections, pageProblems }) => {
    await context.route((requested) => requested.href === url, serve);
    await page.goto(url);
    await renderMarkdown(page, doc(FORMULAS));
    await drawAllDiagrams(page);
    const formulas = page.locator('#preview .mermaid [role="math"]');
    await expect(formulas).toHaveCount(6);
    const inkOf = () => formulas.evaluateAll((all) => all.map((formula) => [formula.querySelector("text") === null, getComputedStyle(formula.querySelector("path")).fill]));
    // Why: Every diagram has been drawn by now, so nothing changes the shapes any more.
    const light = await inkOf();
    expect(light.every(([isShapes]) => isShapes)).toBe(true);
    // Why: The diagrams are drawn already, as above.
    expect(await page.locator("#preview .mermaid").allTextContents()).not.toContainEqual(expect.stringContaining("$$"));
    await page.locator("#renderDark").click();
    await drawAllDiagrams(page);
    // Why: The step above starts a print, and the paper is light also for a dark screen.
    await expect.poll(inkOf).toEqual(light);
    await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
    const brightness = ([, fill]) => fill.match(/\d+/g).slice(0, 3).reduce((sum, part) => sum + Number(part), 0) / 3;
    // Summary: The value shall be how much brighter the darkest letter of the dark screen is than the same one on paper.
    await expect.poll(async () => Math.min(...(await inkOf()).map((ink, i) => brightness(ink) - brightness(light[i])))).toBeGreaterThan(100);
    await expect(formulas).toHaveCount(6);
    await page.waitForTimeout(SETTLE_MS); // Why: Nothing tells that no request and no connection comes.
    expect([externalRequests, connections.hosts, pageProblems]).toEqual([[], [], []]);
  });
}

test("5.28.6 should draw a formula in a box as large as KaTeX draws it in the page, scaled to the label", async ({ context, page }) => {
  await context.route((requested) => requested.href === FILE_URL, serveFile);
  await page.goto(FILE_URL);
  const tex = "x = \\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}";
  await renderMarkdown(page, `$$\n${tex}\n$$\n\n${fence(`flowchart LR\n  A["$$${tex}$$"]`)}\n`);
  await drawAllDiagrams(page);
  await page.evaluate(() => document.fonts.ready);
  const [shapes, letters, inBox] = await page.evaluate(() => {
    const formula = document.querySelector('#preview .mermaid [role="math"]');
    const { a: zoom } = formula.getScreenCTM();
    const px = Number.parseFloat(getComputedStyle(formula.closest(".node")).fontSize);
    const katex = document.querySelector("#preview .katex-html .katex-base").closest(".katex");
    const width = [...katex.querySelectorAll(".katex-base")].reduce((sum, base) => sum + base.getBoundingClientRect().width, 0);
    const box = formula.closest(".node").querySelector("rect, path").getBoundingClientRect();
    const ink = formula.getBoundingClientRect();
    return [ink.width / zoom / (1.5 * px), width / Number.parseFloat(getComputedStyle(katex).fontSize), ink.left > box.left && ink.right < box.right && ink.top > box.top && ink.bottom < box.bottom];
  });
  expect(inBox).toBe(true);
  // Why: The page counts the empty edge of a letter and of a fraction (0.12 em), which the shapes do not show.
  expect(Math.abs(shapes - letters)).toBeLessThan(0.2);
});

// Why: The local server gives this page, as in diagramCopy.e2e.js, and the proxy of the other tests refuses that server.
servedTest("5.28.6, 5.28 (7) should copy the formula with the diagram, as an SVG that needs nothing from the page and as a PNG", async ({ page }) => {
  // Why: A test may not write to the clipboard of every browser, so a stand-in keeps what the buttons write.
  await page.addInitScript(() => {
    window.__e2eCopied = {};
    window.ClipboardItem = class {
      constructor(parts) {
        Object.assign(window.__e2eCopied, parts);
      }
    };
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write: async () => {} } });
  });
  await page.goto("/");
  await renderMarkdown(page, doc(['flowchart LR\n  A["$$\\textcolor{#ff00ff}{\\sum_i \\frac{a_i}{b}}$$"] --> B']));
  await drawAllDiagrams(page);
  for (const [name, type] of [["Copy SVG", "image/svg+xml"], ["Copy PNG", "image/png"]]) {
    await page.locator("#preview .diagram-copy-bar").getByRole("button", { name }).click();
    await expect.poll(() => page.evaluate((key) => window.__e2eCopied[key]?.size ?? 0, type)).toBeGreaterThan(0);
  }
  const [text, pinkInSvg, pinkInPng] = await page.evaluate(async () => {
    /** Summary: The function shall count the points of a picture in the color of the formula. */
    const pinkOf = (picture, width, height) => {
      const paper = Object.assign(document.createElement("canvas"), { width, height }).getContext("2d");
      paper.drawImage(picture, 0, 0, width, height);
      const { data } = paper.getImageData(0, 0, width, height);
      return Array.from({ length: width * height }, (_, i) => data[4 * i] > 240 && data[4 * i + 1] < 40 && data[4 * i + 2] > 240).filter(Boolean).length;
    };
    const svg = await window.__e2eCopied["image/svg+xml"].text();
    const image = new Image();
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    await image.decode();
    const bitmap = await createImageBitmap(window.__e2eCopied["image/png"]);
    return [svg, pinkOf(image, bitmap.width, bitmap.height), pinkOf(bitmap, bitmap.width, bitmap.height)];
  });
  expect(text).not.toMatch(/<foreignObject|<style|<image|<use|\$\$/);
  expect(text).toContain('role="math"');
  expect(pinkInPng).toBeGreaterThan(200);
  expect(Math.abs(pinkInSvg - pinkInPng)).toBeLessThan(pinkInPng / 10);
});

test("5.28.6 should show a wrong and an endless formula in red as their source, and draw the rest of the diagram and the next one", async ({ context, page }) => {
  await context.route((requested) => requested.href === FILE_URL, serveFile);
  await page.goto(FILE_URL);
  await renderMarkdown(page, doc(['flowchart LR\n  A["$$\\frac{a$$"] --> B["$$\\def\\a#1{\\a{#1#1}}\\a x$$"] --> C["$$z$$"]', 'flowchart LR\n  D["$$y$$"]']));
  await drawAllDiagrams(page);
  const formulas = page.locator('#preview .mermaid [role="math"]');
  await expect(formulas).toHaveCount(4);
  // Why: Every diagram has been drawn by now, so nothing changes the formulas any more.
  expect(await formulas.evaluateAll((all) => all.map((formula) => formula.querySelector("text")?.getAttribute("fill") ?? "shapes"))).toEqual(["#e5484d", "#e5484d", "shapes", "shapes"]);
  await expect(formulas.first()).toHaveText("\\frac{a");
});

test("5.28.6, INV-132 (6) should print the formulas of every diagram, also of those not on the screen yet", async ({ context, page }) => {
  await context.route((requested) => requested.href === FILE_URL, serveFile);
  await page.goto(FILE_URL);
  const count = 30;
  await renderMarkdown(page, doc(Array.from({ length: count }, (_, i) => `flowchart LR\n  A["$$x_{${i}}$$"] --> B`)));
  await diagramsOnScreenDrawn(page);
  await settled(page);
  // Why: The next check starts a print, so this is the moment before it.
  expect(await page.locator("#preview .mermaid-loading").count(), "far diagrams wait before the print").toBeGreaterThan(0);
  // Why: Firefox lays out the paper right after the event, before the promise jobs of the page run.
  const [waiting, formulas] = await page.evaluate(() => {
    window.dispatchEvent(new Event("beforeprint"));
    return [document.querySelectorAll("#preview .mermaid-loading").length, document.querySelectorAll('#preview .mermaid [role="math"] path').length];
  });
  expect([waiting, formulas]).toEqual([0, count]);
});
