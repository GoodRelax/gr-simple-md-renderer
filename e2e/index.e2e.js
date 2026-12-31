import { CONFIG } from "../src/js/config.ts";
import { test, expect, dropFile, renderMarkdown, settled, drawAllDiagrams, discardShownText } from "./fixtures.js";

// Spec: INV-77, INV-78, INV-144.
// Why: The full render used to put the view back where it was when the render began, which lost a jump made while the diagrams were still drawn.

test.beforeEach(async ({ page }) => {
  test.slow();
  await page.goto("/");
});

function sections(count) {
  const parts = ["# Index test", ""];
  for (let i = 1; i <= count; i++) parts.push(`## Section ${i}`, "", `Text of section ${i}.`, "", `### Sub ${i}.1`, "", "More text.", "");
  return parts.join("\n");
}

const DIAGRAM_COUNT = 40;
const DIAGRAMS = Array.from({ length: DIAGRAM_COUNT }, (_, i) => `\`\`\`mermaid\nflowchart TD\n  A${i} --> B${i}\n  B${i} --> C${i}\n\`\`\`\n`).join("\n");

/** Summary: The function shall return how far the top of the heading is below the top of the preview, in CSS px. */
async function headingTop(page, text) {
  return page.evaluate((t) => {
    const heading = [...document.querySelectorAll("#preview h1, #preview h2, #preview h3")].find((h) => h.textContent === t);
    return heading.getBoundingClientRect().top - document.querySelector("#preview").getBoundingClientRect().top;
  }, text);
}

const expectAtTop = (page, text) => expect.poll(async () => Math.abs((await headingTop(page, text)) - 8)).toBeLessThanOrEqual(1);

test("INV-77 (1)(3)(4)(6) should show the headings over the preview, scroll by itself, jump and stay open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await renderMarkdown(page, sections(60));
  await settled(page);
  const button = page.locator("#indexBtn");
  const panel = page.locator("#indexPanel");
  await expect(button).toBeEnabled();
  await button.click();
  await expect(panel).toBeVisible();
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await expect(panel.locator(".index-entry")).toHaveCount(121);

  const look = await panel.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const preview = document.querySelector("#preview");
    const right = preview.getBoundingClientRect().left + preview.clientWidth;
    return { background: getComputedStyle(el).backgroundColor, gap: right - box.right, scrolls: el.scrollHeight > el.clientHeight };
  });
  expect(look.background).toBe("rgba(255, 255, 255, 0.85)"); // Why: 15 % of the text shows through (owner ruling 2026-10-27).
  expect(Math.abs(look.gap - 8)).toBeLessThanOrEqual(1);
  expect(look.scrolls).toBe(true);

  await panel.getByRole("button", { name: "Section 40", exact: true }).click();
  await expectAtTop(page, "Section 40");
  await expect(panel).toBeVisible();
  await panel.getByRole("button", { name: "Sub 3.1", exact: true }).click();
  await expectAtTop(page, "Sub 3.1");
  await expect(panel.locator('.index-entry[aria-current="true"]')).toHaveText("Sub 3.1");

  // Spec: INV-144 (1)(3)(5)(6).
  const current = panel.locator("#indexCurrentBtn");
  for (const advance of [() => button.click(), () => page.keyboard.press("i")]) {
    await advance();
    await expect(panel).toBeVisible();
    await expect(button).toHaveAttribute("aria-expanded", "true");
    await expect(button).toHaveAttribute("data-stage", "current");
    await expect(panel.locator(".index-entry")).toHaveCount(0);
    await expect(current).toBeVisible();
    await expect(current).toHaveText("Sub 3.1");
    await expect(panel.locator("#indexPrevBtn")).toBeVisible();
    await expect(panel.locator("#indexNextBtn")).toBeVisible();

    await advance();
    await expect(panel).toBeHidden();
    await expect(button).toHaveAttribute("aria-expanded", "false");

    await page.keyboard.press("i");
    await expect(panel).toBeVisible();
    await expect(button).toHaveAttribute("aria-expanded", "true");
    await expect(button).toHaveAttribute("data-stage", "full");
    await expect(current).toBeHidden();
    await expect(panel.locator(".index-entry")).toHaveCount(121);
    await expect(panel.locator('.index-entry[aria-current="true"]')).toHaveText("Sub 3.1");
  }
});

test("INV-78 should keep a jump made while the diagrams are drawn", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  // Why: The press comes the moment the headings are in the preview, because a MutationObserver callback runs before the render goes on to Mermaid; a press from Playwright arrives after the render has ended, too late for the case.
  // Why: The diagrams are below the target, so their growth cannot move it (WebKit has no scroll anchoring).
  // Why: The press sends what a browser sends for a click, with pointerdown first.
  const drawnAtPress = await page.evaluate(
    (markdown) =>
      new Promise((resolve) => {
        const preview = document.querySelector("#preview");
        const observer = new MutationObserver(() => {
          const target = [...preview.querySelectorAll("h2")].find((h) => h.textContent === "Section 30");
          if (!target) return;
          observer.disconnect();
          document.querySelector("#indexBtn").click();
          const entry = [...document.querySelectorAll("#indexPanel .index-entry")].find((e) => e.textContent === "Section 30");
          entry.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse", button: 0 }));
          entry.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerType: "mouse", button: 0 }));
          entry.click();
          resolve(preview.querySelectorAll(".mermaid > svg").length);
        });
        observer.observe(preview, { childList: true });
        const editor = document.querySelector("#editor");
        editor.value = markdown;
        editor.dispatchEvent(new Event("input", { bubbles: true }));
        document.querySelector("#renderLight").click();
      }),
    `${sections(40)}
${DIAGRAMS}`,
  );
  expect(drawnAtPress, "the press came before the diagrams were drawn").toBe(0);
  await settled(page);
  await drawAllDiagrams(page);
  await expect(page.locator("#preview .mermaid > svg")).toHaveCount(DIAGRAM_COUNT);
  await expectAtTop(page, "Section 30");
});

test("INV-77 (4), INV-30, INV-46 should apply a block edit at a press on an entry and stay at its heading, and close the palette first and the Index last at Esc", async ({ page }) => {
  await renderMarkdown(page, sections(10));
  await settled(page);
  await page.locator("#indexBtn").click();
  await page.locator("#editBtn").click();
  await expect(page.locator(".edit-palette")).toBeVisible();
  await page.locator("#preview p").first().click();
  const editor = page.locator("textarea.md-block-editor");
  await expect(editor).toBeVisible();

  // Why: A press on an entry is a press outside the editor, so it commits before it jumps.
  await editor.fill("Changed text.\n\nOne more.\n\nAnd one more.");
  await page.locator("#indexPanel").getByRole("button", { name: "Section 5", exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(page.locator("#preview p").first()).toHaveText("Changed text.");
  await expectAtTop(page, "Section 5");
  await page.waitForTimeout(CONFIG.rendering.stabilityTimeout + 100); // Why: The render of the commit puts its place back at most stabilityTimeout later, and nothing tells that it did.
  await expectAtTop(page, "Section 5");

  await page.keyboard.press("Escape");
  await expect(page.locator(".edit-palette")).toBeHidden();
  await expect(page.locator("#indexPanel")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#indexPanel")).toBeHidden();
});

test("INV-77 (5)(6) should show dark colors, print nothing, and go off after Clear", async ({ page }) => {
  discardShownText(page);
  await renderMarkdown(page, sections(3));
  await settled(page);
  await page.keyboard.press("d");
  await settled(page);
  await page.locator("#indexBtn").click();
  await expect(page.locator("#indexPanel")).toHaveCSS("background-color", "rgba(21, 27, 35, 0.85)");
  await page.emulateMedia({ media: "print" });
  await expect(page.locator("#sidePanels")).toBeHidden();
  await page.emulateMedia({ media: "screen" });

  await page.locator("#preview").click({ position: { x: 5, y: 5 } }); // Why: The click takes the focus out of #editor, where "c" is a letter.
  await page.keyboard.press("c");
  await expect(page.locator("#indexBtn")).toBeDisabled();
  await expect(page.locator("#indexPanel")).toBeHidden();
});

test("INV-77 (6)(7) should place the Index again on a resize, keep the focus on [Index] when it opens, go through the entries with Tab, and jump with Enter and Space", async ({ page, browserName }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await renderMarkdown(page, sections(30));
  await settled(page);
  const panel = page.locator("#indexPanel");
  await page.locator("#indexBtn").focus();
  await page.keyboard.press("Enter");
  await expect(panel).toBeVisible();
  await expect(page.locator("#indexBtn")).toBeFocused();

  const place = () =>
    page.evaluate(() => {
      const column = document.querySelector("#sidePanels").getBoundingClientRect();
      const preview = document.querySelector("#preview");
      const right = preview.getBoundingClientRect().left + preview.clientLeft + preview.clientWidth;
      return { gap: right - column.right, below: window.innerHeight - column.bottom };
    });
  await page.setViewportSize({ width: 900, height: 500 });
  // Why: The gap at the right reads 8 even before the resize event, because the column is placed from the window's right, so the wait is for the height, which needs the event.
  await expect.poll(async () => (await place()).below).toBeGreaterThanOrEqual(7);
  await expect.poll(async () => Math.abs((await place()).gap - 8)).toBeLessThanOrEqual(1);

  // Why: WebKit moves the focus with Tab to text fields only (Safari's default).
  const first = panel.getByRole("button", { name: "Section 20", exact: true });
  await first.focus();
  if (browserName === "chromium") {
    await page.keyboard.press("Tab");
    await expect(panel.getByRole("button", { name: "Sub 20.1", exact: true })).toBeFocused();
    await page.keyboard.press("Shift+Tab");
  }
  await expect(first).toBeFocused();
  await page.keyboard.press("Enter");
  await expectAtTop(page, "Section 20");
  await panel.getByRole("button", { name: "Section 5", exact: true }).focus();
  await page.keyboard.press(" ");
  await expectAtTop(page, "Section 5");
});

test("INV-77 (2) should build the entries of its block only at a commit, and keep the shown entries where they are", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await renderMarkdown(page, sections(60));
  await settled(page);
  await page.locator("#indexBtn").click();
  const panel = page.locator("#indexPanel");
  // Why: The first shown entry and its distance from the top of the panel tell later whether the list moved.
  await panel.evaluate((el) => {
    el.scrollTop = 300;
    const top = el.getBoundingClientRect().top;
    const belowPager = el.querySelector("#indexPager").getBoundingClientRect().bottom;
    const entry = [...el.querySelectorAll(".index-entry")].find((e) => e.getBoundingClientRect().top >= belowPager);
    window.__e2eShown = { entry, offset: entry.getBoundingClientRect().top - top };
  });
  await page.locator("#editBtn").click();
  await page.locator("#preview p").first().click();
  const editor = page.locator("textarea.md-block-editor");
  await editor.fill("Changed text.\n\n## New heading");
  await page.keyboard.press("Escape"); // Spec: INV-28.
  await expect(editor).toHaveCount(0);
  await settled(page);
  const after = await panel.evaluate((el) => {
    const { entry, offset } = window.__e2eShown;
    return {
      texts: [...el.querySelectorAll(".index-entry")].slice(0, 4).map((e) => e.textContent),
      kept: entry.isConnected && entry.parentNode === el,
      moved: entry.getBoundingClientRect().top - el.getBoundingClientRect().top - offset,
    };
  });
  expect(after.texts).toEqual(["Index test", "Section 1", "New heading", "Sub 1.1"]);
  // Why: An entry that is built again would be another element, and the entry put above it must not push it down.
  expect(after.kept).toBe(true);
  expect(Math.abs(after.moved)).toBeLessThanOrEqual(1);
});

// Spec: INV-78.
// Why: While the diagrams above the text are drawn again they are short code blocks, so what is below them moves up and back (review round 1, M1).
// Why: The view starts inside the diagrams, because there the browsers' scroll anchoring does not hold it; at the end of the document or on plain text it does, and the old code passed there too.
const MOVED_DOC = `${DIAGRAMS}\n${sections(60)}`;

/** Summary: The function shall bring diagram n (from 0) to the top of the preview and return the scrollTop. */
function toDiagram(page, n) {
  return page.evaluate((at) => {
    const preview = document.querySelector("#preview");
    const diagram = preview.querySelectorAll(".mermaid")[at];
    preview.scrollTop += diagram.getBoundingClientRect().top - preview.getBoundingClientRect().top;
    return preview.scrollTop;
  }, n);
}

/**
 * Summary: The function shall switch to dark, do the act the moment the blocks are in the preview and before any diagram is drawn, and return the number of diagrams drawn at the act.
 * Why: The act "wheel" is a wheel turn and 100 px of scroll, "shift" is Shift pressed, and "press" is a press on the key hint, outside the text.
 * Why: For "wheel", window.__e2eMark holds the reader's place after the scroll: the first block below the top of the preview and how far below it is.
 */
function switchThemeWith(page, act) {
  return page.evaluate(
    (kind) =>
      new Promise((resolve) => {
        const preview = document.querySelector("#preview");
        const observer = new MutationObserver(() => {
          if (!preview.querySelector("h2")) return;
          observer.disconnect();
          const drawn = preview.querySelectorAll(".mermaid > svg").length;
          if (kind === "wheel") {
            preview.addEventListener(
              "scroll",
              () => {
                const top = preview.getBoundingClientRect().top;
                const block = [...preview.children].find((b) => b.getBoundingClientRect().bottom > top);
                const el = block.firstElementChild;
                window.__e2eMark = { el, top: el.getBoundingClientRect().top - top };
                // Why: Something above grows after the move and before the render ends, as a late image would, so the place must come back.
                preview.querySelector(".mermaid").style.minHeight = "3000px";
                resolve(drawn);
              },
              { once: true },
            );
            preview.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: 100 }));
            preview.scrollBy(0, 100);
            return;
          }
          if (kind === "shift") document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift", bubbles: true }));
          else document.querySelector("#keyHint").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse", button: 0 }));
          resolve(drawn);
        });
        observer.observe(preview, { childList: true });
        document.querySelector("#renderDark").click();
      }),
    act,
  );
}

test("INV-78 should keep a wheel turn of 100 px during a theme switch at the reader's place (M1)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await renderMarkdown(page, MOVED_DOC);
  await settled(page);
  await drawAllDiagrams(page);
  await expect(page.locator("#preview .mermaid > svg")).toHaveCount(DIAGRAM_COUNT);
  // Why: The place must come back by INV-78 itself: not every browser anchors, anchoring gives up when its anchor node is replaced, and with it on the old code passed by luck.
  await page.evaluate(() => (document.querySelector("#preview").style.overflowAnchor = "none"));
  // Why: While the diagrams are short, 100 px more lands among them.
  await toDiagram(page, 5);
  // Why: The call itself switches the theme, so it runs once.
  expect(await switchThemeWith(page, "wheel"), "the act came before the diagrams were drawn").toBe(0);
  await settled(page);
  await drawAllDiagrams(page);
  await expect(page.locator("#preview .mermaid > svg")).toHaveCount(DIAGRAM_COUNT);
  const mark = await page.evaluate(() => {
    const { el, top } = window.__e2eMark;
    const now = el.getBoundingClientRect().top - document.querySelector("#preview").getBoundingClientRect().top;
    return { connected: el.isConnected, top, now };
  });
  expect(mark.connected).toBe(true);
  expect(Math.abs(mark.now - mark.top)).toBeLessThanOrEqual(1);
});

for (const [act, name] of [
  ["shift", "Shift"],
  ["press", "a press on the key hint (outside the text)"],
]) {
  test(`INV-78 should leave the view where it was for ${name} during a theme switch (M1)`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await renderMarkdown(page, MOVED_DOC);
    await settled(page);
    await drawAllDiagrams(page);
    await expect(page.locator("#preview .mermaid > svg")).toHaveCount(DIAGRAM_COUNT);
    const before = await toDiagram(page, 30);
    // Why: The call itself switches the theme, so it runs once.
    expect(await switchThemeWith(page, act), "the act came before the diagrams were drawn").toBe(0);
    await settled(page);
    await drawAllDiagrams(page);
    await expect(page.locator("#preview .mermaid > svg")).toHaveCount(DIAGRAM_COUNT);
    const after = await page.evaluate(() => document.querySelector("#preview").scrollTop);
    expect(Math.abs(after - before)).toBeLessThanOrEqual(1);
  });
}

test("INV-91 (1-h)(1-i) should list no line inside a text in backquotes that goes on over the lines, and keep the code after a backquote that never ends in the list", async ({ page }) => {
  const names = () => page.locator("#indexPanel .index-entry").allTextContents();
  await dropFile(page, { name: "a.ts", text: "const page = `\nfunction no() {\n${items.map(() => `}`)}\nclass Bad {\n`;\nfunction yes() {}\n" });
  await expect(page.locator("body")).toHaveClass(/\bview-code\b/);
  await page.locator("#indexBtn").click();
  await expect.poll(names).toEqual(["function yes()"]);
  await dropFile(page, { name: "b.ts", text: "const page = `\nfunction one() {}\nfunction two() {}\n" });
  await expect.poll(names).toEqual(["function one()", "function two()"]);
});
