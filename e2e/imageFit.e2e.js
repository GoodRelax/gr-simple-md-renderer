// Spec: SC-33, INV-117, FS-29, 5.25.
// Summary: The tests shall exercise image fitting and zoom with the actual preview, input, and print CSS.
import { test, expect, dropFile, drawAllDiagrams, renderMarkdown, saveAsMarkdown, settled, touchDevice } from "./fixtures.js";
import { installFakeFiles, pickFile, textOfFile } from "./fakeFiles.js";

const VIEWPORT = { width: 1120, height: 940 };
const TEXT_WIDTH = 960;
const HEIGHT_LIMIT = 706;
const IN = -100;
const OUT = 100;
const BLOCK_EDITOR = "#preview textarea.md-block-editor";
const MERMAID = "```mermaid\nflowchart TD\n  A --> B\n```";
const PLANTUML = "```plantuml\n@startuml\nA -> B\n@enduml\n```";

const svg = (width, height) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="navy"/></svg>`;

const dataImage = (width, height) => `data:image/svg+xml,${encodeURIComponent(svg(width, height))}`;
const markdownImage = (alt, width, height) => `![${alt}](${dataImage(width, height)})`;
const htmlImage = (alt, width, height, attrs = "") => `<img alt="${alt}" src="${dataImage(width, height)}" ${attrs}>`;
const inBox = (html) => `<div style="width: ${TEXT_WIDTH}px; max-width: 100%">${html}</div>`;
const image = (page, alt) => page.locator(`#preview img[alt="${alt}"]`);

test.beforeEach(async ({ page }) => {
  await page.goto("/");
});

/** Summary: The function shall measure the shown image or SVG in CSS pixels. */
function size(target) {
  return target.evaluate((element) => {
    const { width, height } = element.getBoundingClientRect();
    return { width, height };
  });
}

/** Summary: The function shall wait for the browser to show the expected size. */
async function expectSize(target, width, height) {
  await expect.poll(async () => {
    const drawn = await size(target);
    return Math.max(Math.abs(drawn.width - width), Math.abs(drawn.height - height));
  }).toBeLessThanOrEqual(1);
}

/** Summary: The function shall account for the top bar, scrollbar, and preview padding when setting up the fit. */
async function setDesktopHeightLimit(page) {
  await page.setViewportSize(VIEWPORT);
  await expect.poll(() => page.evaluate(() => matchMedia("(pointer: fine) and (not (any-pointer: coarse))").matches)).toBe(true);
  const availableHeight = await page.locator("#preview").evaluate((preview) => {
    const style = getComputedStyle(preview);
    return preview.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
  });
  await page.setViewportSize({ ...VIEWPORT, height: VIEWPORT.height + HEIGHT_LIMIT - availableHeight });
}

/** Summary: The function shall send wheel steps separately and record which events the app canceled. */
function wheelSteps(target, deltaY, count = 1, ctrlKey = true) {
  return target.evaluate((element, { deltaY, count, ctrlKey }) => {
    const handled = [];
    for (let step = 0; step < count; step++) {
      const event = new WheelEvent("wheel", { deltaY, ctrlKey, bubbles: true, cancelable: true });
      element.dispatchEvent(event);
      handled.push(event.defaultPrevented);
    }
    return handled;
  }, { deltaY, count, ctrlKey });
}

/** Summary: The function shall report whether the app handled a focused key without sending page-zoom commands. */
function keyWasHandled(target, key, modifiers) {
  return target.evaluate((element, { key, modifiers }) => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...modifiers });
    element.dispatchEvent(event);
    return event.defaultPrevented;
  }, { key, modifiers });
}

/** Summary: The function shall locate the scrollable ancestor between a zoomed image and the preview. */
function frameScrollLeft(target) {
  return target.evaluate((element) => {
    for (let parent = element.parentElement; parent && parent.id !== "preview"; parent = parent.parentElement) {
      const overflowX = getComputedStyle(parent).overflowX;
      if (["auto", "scroll"].includes(overflowX) && parent.scrollWidth > parent.clientWidth) return parent.scrollLeft;
    }
    return null;
  });
}

test("INV-117 should fit the containing text width and visible preview height and respect written dimensions", async ({ page }) => {
  await renderMarkdown(page, [
    inBox(htmlImage("wide", 2400, 1200)),
    inBox(htmlImage("tall", 1000, 3000)),
    inBox(htmlImage("small", 300, 200)),
    inBox(htmlImage("height-only", 512, 512, 'height="40"')),
    inBox(htmlImage("both", 2400, 1200, 'width="1600" height="800"')),
    inBox(htmlImage("different-ratio", 2400, 1200, 'width="160" height="320"')),
    `<blockquote style="width: 520px; box-sizing: border-box; padding-left: 16px">${htmlImage("quote", 2400, 1200)}</blockquote>`,
  ].join("\n\n"));
  await setDesktopHeightLimit(page);

  await expectSize(image(page, "wide"), 960, 480);
  await expectSize(image(page, "tall"), 706 / 3, 706);
  await expectSize(image(page, "small"), 300, 200);
  await expectSize(image(page, "height-only"), 40, 40);
  await expectSize(image(page, "both"), 960, 480);
  await expectSize(image(page, "different-ratio"), 160, 80);
  const quoteWidth = await page.locator("#preview blockquote").evaluate((quote) => quote.clientWidth - parseFloat(getComputedStyle(quote).paddingLeft));
  await expectSize(image(page, "quote"), quoteWidth, quoteWidth / 2);
});

test("AT-IFT-32 should respect both written dimensions on screen and paper",
  /** Spec: INV-117, INV-139. @purity non-pure */
  async ({ page }) => {
    const markup = htmlImage("short-square", 512, 512, 'width="400" height="40"');
    await renderMarkdown(page, `<div style="width: 300px">${markup}</div>`);
    await setDesktopHeightLimit(page);
    const target = image(page, "short-square");

    /** Spec: INV-117, INV-139. @purity non-pure */
    async function expectContainedSquare() {
      await expect(target).toHaveCSS("object-fit", "contain");
      await expect.poll(
        /** Spec: INV-117, INV-139. @purity semi-pure-mutable */
        async () => {
          const { width, height } = await size(target);
          return { pictureSide: Math.min(width, height), boxFits: width <= 300 };
        },
      ).toEqual({ pictureSide: 40, boxFits: true });
    }

    await expectContainedSquare();
    await expect(target).not.toHaveAttribute("tabindex", "0");
    // Why: Repeating the wheel event would change the interaction being tested.
    expect(await wheelSteps(target, IN)).toEqual([false]);
    await page.emulateMedia({ media: "print" });
    await expectContainedSquare();
  },
);

test("AT-IFT-33 should fit a bordered image and zoom from its content width",
  /** Spec: INV-117. @purity non-pure */
  async ({ page }) => {
    const markup = htmlImage("bordered-square", 310, 310, 'style="border: 10px solid black"');
    await renderMarkdown(page, `<div style="width: 300px">${markup}</div>`);
    await setDesktopHeightLimit(page);
    const target = image(page, "bordered-square");

    await expect.poll(
      /** Spec: INV-117. @purity semi-pure-mutable */
      async () => (await size(target)).width,
    ).toBe(300);
    await expect(target).toHaveAttribute("tabindex", "0");
    // Why: Firefox can snap the two borders to fractional CSS pixels. With exact 10 px borders the first width is 280 + (1400 - 280) / 40 = 308 px.
    const borders = await target.evaluate(
      /** Spec: INV-117. @purity semi-pure-mutable */
      (element) => {
        const style = getComputedStyle(element);
        return parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
      },
    );
    const base = 300 - borders;
    expect(Math.abs(base - 280)).toBeLessThanOrEqual(1);
    const firstWidth = base + (Math.max(5 * base, 310) - base) / 40;

    // Why: Repeating the wheel event would advance to a different zoom step.
    expect(await wheelSteps(target, IN)).toEqual([true]);
    const frame = page.locator("#preview .grsmd-image-zoom-frame");
    await expect.poll(
      /** Spec: INV-117. @purity semi-pure-mutable */
      () => frame.evaluate((element) => {
        const width = getComputedStyle(element).getPropertyValue("--grsmd-image-zoom-width").trim();
        return width.endsWith("px") ? Number(width.slice(0, -2)) : NaN;
      }),
    ).toBeCloseTo(firstWidth, 2);
    await expectSize(target, firstWidth + borders, firstWidth + borders);
  },
);

test("INV-117 should grow the image with one Ctrl+wheel step without zooming the page and reset it on double-click", async ({ page }) => {
  await renderMarkdown(page, inBox(htmlImage("wide", 2400, 1200)));
  await setDesktopHeightLimit(page);
  const wide = image(page, "wide");
  await expectSize(wide, 960, 480);
  // Why: Repeating the wheel event would change the interaction being tested.
  expect(await wheelSteps(wide, IN, 1, false)).toEqual([false]);

  const pageScale = () => page.evaluate(() => ({ ratio: devicePixelRatio, scale: visualViewport.scale, width: innerWidth }));
  const initialScale = await pageScale();
  await wide.hover({ position: { x: 24, y: 24 } });
  await page.keyboard.down("Control");
  try {
    await page.mouse.wheel(0, IN);
    await expectSize(wide, 1056, 528);
  } finally {
    await page.keyboard.up("Control");
  }
  await expect.poll(pageScale).toEqual(initialScale);

  await wide.dblclick({ position: { x: 24, y: 24 } });
  await expectSize(wide, 960, 480);
  await expect(page.locator(BLOCK_EDITOR)).toHaveCount(0);
  await wide.dblclick({ position: { x: 24, y: 24 } });
  await expectSize(wide, 960, 480);
  await expect(page.locator(BLOCK_EDITOR)).toHaveCount(0);
});

test("INV-117 should return exactly to the base in forty steps and start height-limited images from their drawn width", async ({ page }) => {
  await renderMarkdown(page, [inBox(htmlImage("large", 6000, 3000)), inBox(htmlImage("very-tall", 1000, 8000))].join("\n\n"));
  await setDesktopHeightLimit(page);

  const large = image(page, "large");
  await expectSize(large, 960, 480);
  const base = await size(large);
  // Why: Repeating the wheel events would change the zoom level.
  expect((await wheelSteps(large, IN, 50)).every(Boolean)).toBe(true);
  await expectSize(large, 6000, 3000);
  await wheelSteps(large, OUT, 40);
  await expect.poll(() => size(large)).toEqual(base);

  const tall = image(page, "very-tall");
  const drawnWidth = HEIGHT_LIMIT / 8;
  await expectSize(tall, drawnWidth, HEIGHT_LIMIT);
  // Why: Repeating the wheel event would change the zoom level.
  expect(await wheelSteps(tall, IN)).toEqual([true]);
  const nextWidth = drawnWidth + (1000 - drawnWidth) / 40;
  await expectSize(tall, nextWidth, nextWidth * 8);
  const zoomed = await size(tall);

  await page.setViewportSize({ width: 900, height: 650 });
  await expect.poll(() => size(tall)).toEqual(zoomed);
  await expect.poll(async () => (await size(large)).width).toBeLessThan(base.width);
});

for (const { alt, markup, width, height } of [
  { alt: "small", markup: markdownImage("small", 300, 200), width: 300, height: 200 },
  { alt: "written", markup: htmlImage("written", 512, 512, 'width="200"'), width: 200, height: 200 },
]) {
  test(`INV-57 should leave browser zoom on the ${alt} image and open its editor on double-click`, async ({ page }) => {
    await renderMarkdown(page, markup);
    const target = image(page, alt);
    await expectSize(target, width, height);
    // Why: Repeating the wheel event would change the interaction being tested.
    expect(await wheelSteps(target, IN)).toEqual([false]);
    await expect.poll(() => target.evaluate((element) => element.tabIndex)).toBe(-1);
    await target.dblclick();
    await expect(page.locator(BLOCK_EDITOR)).toHaveValue(markup);
  });
}

test("INV-62 should keep the image in a wide table and open the cell as before", async ({ page }) => {
  await page.setViewportSize(VIEWPORT);
  await renderMarkdown(page, `| Picture |\n| --- |\n| ${markdownImage("cell", 1600, 800)} |`);
  const cellImage = image(page, "cell");
  await expectSize(cellImage, 1600, 800);
  // Why: Repeating the wheel event would change the interaction being tested.
  expect(await wheelSteps(cellImage, IN)).toEqual([false]);
  await expect.poll(() => cellImage.evaluate((element) => element.tabIndex)).toBe(-1);
  await cellImage.dblclick({ position: { x: 30, y: 25 } });
  await expect(page.locator("#preview td.grsmd-cell-editing")).toBeFocused();
});

test("INV-19 and INV-43 should fit an external image after consent and zoom without requesting it again", async ({ page }) => {
  const url = "https://images.example.test/image-fit.svg";
  const requests = [];
  await page.route(url, async (route) => {
    requests.push(route.request().url());
    await route.fulfill({ contentType: "image/svg+xml", body: svg(2400, 1200) });
  });
  await renderMarkdown(page, inBox(`<img alt="remote" src="${url}">`));
  await setDesktopHeightLimit(page);
  const placeholder = page.locator("#preview .external-image-placeholder");
  await expect(placeholder).toBeVisible();
  const before = await size(placeholder);
  // Why: Repeating the wheel event would change the interaction being tested.
  expect(await wheelSteps(placeholder, IN)).toEqual([false]);
  await expect.poll(() => size(placeholder)).toEqual(before);
  await settled(page);
  expect(requests).toEqual([]);

  page.once("dialog", (dialog) => dialog.accept());
  await placeholder.click();
  const remote = image(page, "remote");
  await expectSize(remote, 960, 480);
  expect(requests).toEqual([url]);
  await wheelSteps(remote, IN);
  await expectSize(remote, 1056, 528);
  await remote.dblclick({ position: { x: 24, y: 24 } });
  await expectSize(remote, 960, 480);
  await settled(page);
  expect(requests).toEqual([url]);
});

test("INV-117 should leave PlantUML to the diagram controls without fitting its height", async ({ page }) => {
  await page.route("https://www.plantuml.com/plantuml/svg/**", (route) =>
    route.fulfill({ contentType: "image/svg+xml", body: svg(280, 1200) }));
  page.on("dialog", (dialog) => dialog.accept());
  await renderMarkdown(page, PLANTUML);
  await setDesktopHeightLimit(page);
  const diagram = page.locator("#preview img.plantuml-diagram");
  await expectSize(diagram, 280, 1200);
  // Why: Repeating the wheel event would change the zoom level.
  expect(await wheelSteps(diagram, IN)).toEqual([true]);
  await expect.poll(async () => (await size(diagram)).width).toBeGreaterThan(280);
  await diagram.dblclick({ position: { x: 24, y: 24 } });
  await expectSize(diagram, 280, 1200);
  await expect(page.locator(BLOCK_EDITOR)).toHaveCount(0);
});

test("INV-16b should pan a zoomed image in a link without following the link on release", async ({ page, context }) => {
  const linkRequests = [];
  await context.route("**/image-fit-link-target", async (route) => {
    linkRequests.push(route.request().url());
    await route.fulfill({ body: "This link was followed." });
  });
  await renderMarkdown(page, inBox(`<a href="/image-fit-link-target">${htmlImage("linked", 2400, 1200)}</a>`));
  await setDesktopHeightLimit(page);
  const linked = image(page, "linked");
  await expectSize(linked, 960, 480);
  await wheelSteps(linked, IN, 10);
  await expectSize(linked, 1920, 960);
  await expect.poll(() => frameScrollLeft(linked)).toBe(0);

  await linked.hover({ position: { x: 240, y: 40 } });
  const box = await linked.boundingBox();
  const url = page.url();
  const pageCount = context.pages().length;
  await page.mouse.down();
  await page.mouse.move(box.x + 110, box.y + 40, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => frameScrollLeft(linked)).toBeGreaterThan(80);
  await settled(page);
  expect(page.url()).toBe(url);
  expect(context.pages()).toHaveLength(pageCount);
  expect(linkRequests).toEqual([]);
});

test("INV-29 and INV-117 should keep zoom out of the saved text and redraw an edited image at 1.0", async ({ page }) => {
  await page.addInitScript(installFakeFiles);
  await page.reload();
  await page.setViewportSize(VIEWPORT);
  const markup = markdownImage("editable", 2400, 1200);
  const text = `${markup}\n\nSeparate paragraph.\n`;
  await dropFile(page, { name: "fit.md", text });
  const editable = image(page, "editable");
  const initial = await size(editable);
  await expect.poll(async () => (await size(editable)).width).toBeGreaterThan(0);
  const base = initial.width > 0 ? initial : await size(editable);
  await expect(page).not.toHaveTitle(/^\* /);
  await page.locator("#editBtn").click();
  await page.getByText("Separate paragraph.", { exact: true }).click();
  const editor = page.locator(BLOCK_EDITOR);
  await expect(editor).toBeFocused();
  await expect(editor).toHaveValue("Separate paragraph.");
  await wheelSteps(editable, IN);
  await expectSize(editable, base.width * 1.1, base.height * 1.1);
  await expect(editor).toBeFocused();
  await expect(editor).toHaveValue("Separate paragraph.");
  await expect(page).not.toHaveTitle(/^\* /);

  await pickFile(page, "zoomed.md");
  await saveAsMarkdown(page);
  await expect.poll(() => textOfFile(page, "zoomed.md")).toBe(text);

  // Spec: INV-29.
  // Why: The edited block must return at its fitted size, so restore zoom if saving reset it.
  if ((await size(editable)).width <= base.width) await wheelSteps(editable, IN);
  await expectSize(editable, base.width * 1.1, base.height * 1.1);
  await editable.click({ position: { x: 24, y: 24 } });
  await expect(editor).toHaveValue(markup);
  await editor.fill(markup.replace("editable", "redrawn"));
  await editor.press("Escape");
  await expectSize(image(page, "redrawn"), base.width, base.height);
  await expect(page).toHaveTitle(/^\* /);
});

test("INV-139 should size print independently of screen zoom and preserve a written max-width", async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1000 });
  await renderMarkdown(page, [
    inBox(htmlImage("print-wide", 2400, 1200)),
    inBox(htmlImage("print-capped", 2400, 1200, 'style="max-width: 320px"')),
  ].join("\n\n"));
  const wide = image(page, "print-wide");
  const capped = image(page, "print-capped");
  await expect.poll(async () => (await size(wide)).width).toBeGreaterThan(700);
  const base = await size(wide);

  async function printSize() {
    await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
    await page.emulateMedia({ media: "print" });
    const drawn = await size(wide);
    expect(drawn.width).toBeLessThanOrEqual(820);
    expect(drawn.height).toBeCloseTo(drawn.width / 2, 0);
    await expectSize(capped, 320, 160);
    await page.emulateMedia({ media: "screen" });
    await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
    return drawn;
  }

  const paper = await printSize();
  for (const { deltaY, steps, scale } of [
    { deltaY: OUT, steps: 5, scale: 0.5 },
    { deltaY: IN, steps: 7, scale: 1.2 },
    { deltaY: IN, steps: 18, scale: 3 },
  ]) {
    await wheelSteps(wide, deltaY, steps);
    await expectSize(wide, base.width * scale, base.height * scale);
    const screen = await size(wide);
    // Why: printSize changes media and dispatches print events, so repeating it would initiate another print cycle.
    expect(await printSize()).toEqual(paper);
    await expect.poll(() => size(wide)).toEqual(screen);
  }
});

test("INV-117 should skip small images with Tab and retain focus through picture framing and diagram zoom", async ({ page }) => {
  const picture = `<picture><source srcset="${dataImage(2400, 1200)}">${htmlImage("picture", 2400, 1200)}</picture>`;
  await renderMarkdown(page, [
    '<button type="button">Before pictures</button>',
    markdownImage("small", 300, 200),
    inBox(picture),
    MERMAID,
  ].join("\n\n"));
  await setDesktopHeightLimit(page);
  await drawAllDiagrams(page);
  const zoomable = image(page, "picture");
  await expectSize(zoomable, 960, 480);
  await page.getByRole("button", { name: "Before pictures" }).focus();
  await page.keyboard.press("Tab");
  await expect(zoomable).toBeFocused();
  await expect.poll(() => zoomable.evaluate((element) => element.matches(":focus-visible"))).toBe(true);
  await expect(zoomable).not.toHaveCSS("outline-style", "none");

  await page.keyboard.press("+");
  await expectSize(zoomable, 1056, 528);
  await expect(zoomable).toBeFocused();
  await expect(page.locator("#preview picture > source")).toHaveCount(1);
  await expect(page.locator('#preview picture > img[alt="picture"]')).toBeFocused();
  for (const [key, modifiers] of [
    ["+", { ctrlKey: true }],
    ["-", { ctrlKey: true }],
    ["+", { metaKey: true }],
    ["0", { altKey: true }],
    ["=", {}],
  ]) {
    // Why: Repeating a key event would change the interaction being tested.
    expect(await keyWasHandled(zoomable, key, modifiers)).toBe(false);
  }
  await expectSize(zoomable, 1056, 528);
  await page.keyboard.press("-");
  await expectSize(zoomable, 960, 480);
  await expect(zoomable).toBeFocused();
  await page.keyboard.press("-");
  await expectSize(zoomable, 864, 432);
  await page.keyboard.press("0");
  await expectSize(zoomable, 960, 480);
  await expect(zoomable).toBeFocused();

  const diagram = page.locator("#preview .mermaid > svg");
  const diagramFocus = page.locator("#preview :is(.mermaid, .mermaid > svg):focus");
  for (let step = 0; step < 4 && !(await diagramFocus.count()); step++) await page.keyboard.press("Tab");
  await expect(diagramFocus).toHaveCount(1);
  const diagramBase = await size(diagram);
  await page.keyboard.press("+");
  await expect.poll(async () => (await size(diagram)).width).toBeGreaterThan(diagramBase.width);
  // Why: Repeating a key event would change the interaction being tested.
  expect(await keyWasHandled(diagramFocus, "-", { ctrlKey: true })).toBe(false);
  await page.keyboard.press("-");
  await expectSize(diagram, diagramBase.width, diagramBase.height);
  await page.keyboard.press("+");
  await page.keyboard.press("0");
  await expectSize(diagram, diagramBase.width, diagramBase.height);
  await expect(diagramFocus).toHaveCount(1);
});

test("INV-14 should type +, -, and 0 in block, cell, search and code editors", async ({ page }) => {
  await renderMarkdown(page, `Paragraph.\n\n| Heading |\n| --- |\n| Cell text |\n\n${markdownImage("wide", 2400, 1200)}`);
  await page.locator("#editBtn").click();
  await page.getByText("Paragraph.", { exact: true }).click();
  const editor = page.locator(BLOCK_EDITOR);
  await editor.press("End");
  for (const key of ["+", "-", "0"]) await page.keyboard.press(key);
  await expect(editor).toHaveValue("Paragraph.+-0");
  await editor.press("Escape");
  await page.locator("#preview td").click();
  const cell = page.locator("#preview .grsmd-cell-editing");
  await expect(cell).toBeFocused();
  await page.keyboard.press("End");
  for (const key of ["+", "-", "0"]) await page.keyboard.press(key);
  await expect(cell).toHaveText("Cell text+-0");
  await page.keyboard.press("Escape");

  await page.locator("#findBtn").click();
  const search = page.locator("#findInput");
  await expect(search).toBeFocused();
  for (const key of ["+", "-", "0"]) await page.keyboard.press(key);
  await expect(search).toHaveValue("+-0");

  page.on("dialog", (dialog) => dialog.accept());
  await dropFile(page, { name: "keys.txt", text: "Code text" });
  await expect(page.locator("#codeViewBody")).toContainText("Code text");
  await page.locator("#editBtn").click();
  const code = page.locator("#codeEditBody textarea.code-edit-input");
  await code.press("End");
  for (const key of ["+", "-", "0"]) await page.keyboard.press(key);
  await expect(code).toHaveValue("Code text+-0");
});

test("INV-117 should keep the code view layout and the reading line after resizing", async ({ page }) => {
  await page.setViewportSize(VIEWPORT);
  const lines = Array.from({ length: 180 }, (_, index) => `line ${index + 1}`);
  await dropFile(page, { name: "resize.txt", text: lines.join("\n") });
  const preview = page.locator("#preview");
  const code = page.locator("#codeViewBody");
  const line = code.locator(".code-line").nth(75);
  await expect(line).toHaveText("line 76");
  await line.evaluate((element) => {
    document.querySelector("#preview").scrollTop = element.offsetTop - 30;
  });
  const readingPlace = () => line.evaluate((element) => {
    const preview = document.querySelector("#preview");
    return element.getBoundingClientRect().top - preview.getBoundingClientRect().top;
  });
  const before = await readingPlace();
  expect(before).toBeGreaterThanOrEqual(0);
  expect(before).toBeLessThan(50);
  const lineHeight = (await size(line)).height;
  await page.setViewportSize({ width: 900, height: 700 });
  await settled(page);
  await expect.poll(readingPlace).toBeCloseTo(before, 0);
  await expect.poll(async () => (await size(line)).height).toBe(lineHeight);
  // Why: clientWidth is an integer CSS pixel measurement, while the code body's bounding rectangle retains subpixels.
  await expect.poll(async () => Math.round((await size(code)).width) - await preview.evaluate((element) => element.clientWidth)).toBe(0);
});

test.describe("touch only", () => {
  test.use(touchDevice({ width: 390, height: 700 }));

  test("INV-16 should fit by width only and add no zoom actions or Tab stops", async ({ page }) => {
    await expect.poll(() => page.evaluate(() => matchMedia("(pointer: fine)").matches)).toBe(false);
    await renderMarkdown(page, [markdownImage("touch-wide", 2400, 1200), markdownImage("touch-tall", 300, 2000), MERMAID].join("\n\n"));
    await drawAllDiagrams(page);
    const wide = image(page, "touch-wide");
    const tall = image(page, "touch-tall");
    const width = await page.locator("#preview").evaluate((preview) => {
      const style = getComputedStyle(preview);
      return preview.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    });
    await expectSize(wide, width, width / 2);
    await expectSize(tall, 300, 2000);
    // Why: Repeating the wheel event would change the interaction being tested.
    expect(await wheelSteps(wide, IN)).toEqual([false]);
    await expect.poll(() => wide.evaluate((element) => element.tabIndex)).toBe(-1);
    const tabStops = page.locator("#preview .mermaid:is([tabindex='0']), #preview .mermaid [tabindex='0']");
    await expect(tabStops).toHaveCount(0);
  });
});
