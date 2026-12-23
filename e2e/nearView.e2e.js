import { test, expect, renderMarkdown, settled, touchDevice, diagramsOnScreenDrawn, drawAllDiagrams } from "./fixtures.js";
import { CONFIG } from "../src/js/config.ts";

// Spec: INV-132, FS-38.
// Why: Which diagrams are near, what a print sees and where the view is need a real layout; the steps themselves are AT-MMD-03, AT-ORC-40 and AT-SRCH-39 and 40.

const SECTIONS = 30;
const LIMIT_PX = 2;
/** Summary: The function shall return the source of a diagram of rows steps, whose height differs from the one a waiting box takes. */
const diagram = (i, rows) => ["```mermaid", "flowchart TD", ...Array.from({ length: rows }, (_, n) => `  A${i}_${n}[Harbor_${i}_${n}] --> A${i}_${n + 1}`), "```"].join("\n");
const DOC = Array.from({ length: SECTIONS }, (_, i) => `## Sec ${i}\n\nBefore ${i}.\n\n${diagram(i, 1 + (i % 9))}\n\nAfter ${i}.\n`).join("\n");

const drawn = (page) => page.locator("#preview .mermaid > svg");
const waiting = (page) => page.locator("#preview .mermaid-loading");

async function openDocument(page, markdown = DOC) {
  await page.goto("/");
  await renderMarkdown(page, markdown);
  await expect(drawn(page).first()).toBeVisible();
  await settled(page);
}

/** Summary: The function shall return how far the h2 of this text is below the top of what is shown. */
function headingTop(page, text) {
  return page.evaluate((wanted) => {
    const isTouch = matchMedia("(any-pointer: coarse)").matches;
    const top = document.querySelector(isTouch ? "#topbar" : "#preview").getBoundingClientRect();
    const heading = [...document.querySelectorAll("#preview h2")].find((h) => h.textContent === wanted);
    return heading.getBoundingClientRect().top - (isTouch ? top.bottom : top.top);
  }, text);
}

const setAnchoring = (page, value) => page.locator("#preview").evaluate((preview, anchoring) => (preview.style.overflowAnchor = anchoring), value);

/** Summary: The function shall put a changed text into the shown document, as a reload does. */
async function renderChanged(page, markdown, addedText) {
  await page.evaluate((text) => {
    const editor = document.querySelector("#editor");
    editor.value = text;
    editor.dispatchEvent(new Event("input", { bubbles: true }));
    document.querySelector("#renderLight").click();
  }, markdown);
  await expect(page.locator("#preview")).toContainText(addedText);
  await settled(page);
}

// Why: Some tests let the render end a second late, and nothing tells that it did.
const lateRenderEnded = (page, ms = 1200) => page.waitForTimeout(ms);

/**
 * Summary: The function shall check that the h2 of this text is at px below the top of what is shown.
 * Why: Every caller has waited for the end of the render, and a view that comes to its place only later would show only here.
 */
async function expectHeadingAt(page, text, px, limit = LIMIT_PX) {
  expect(Math.abs((await headingTop(page, text)) - px)).toBeLessThanOrEqual(limit);
}
async function jumpTo(page, text) {
  await page.locator("#indexBtn").click();
  await page.locator("#indexPanel").getByRole("button", { name: text, exact: true }).click();
}

test("INV-132 (1) should draw only the near diagrams, and the ones that a scroll comes to", async ({ page }) => {
  await openDocument(page);
  const atStart = await drawn(page).count();
  expect(atStart).toBeLessThan(SECTIONS / 2);
  await expect(waiting(page).last()).toHaveText("Loading diagram...");
  await page.locator("#preview").evaluate((preview) => (preview.scrollTop = preview.scrollHeight));
  await expect(page.locator("#preview .mermaid").last().locator("svg")).toBeVisible();
  await diagramsOnScreenDrawn(page);
  // Why: A diagram that was drawn does not wait again, so a later read could only be lower.
  expect(await waiting(page).count(), "the ones passed over still wait").toBeGreaterThan(SECTIONS / 3);
});

// Why: Chromium and Firefox keep the place by themselves (scroll anchoring), so each case also runs without that.
for (const anchoring of ["auto", "none"]) test(`INV-132 (3) should keep the heading in place in every frame after a jump while the diagrams around it are drawn (overflow-anchor: ${anchoring})`, async ({ page }) => {
  await openDocument(page);
  await setAnchoring(page, anchoring);
  await page.locator("#indexBtn").click();
  const places = await page.evaluate(async () => {
    const preview = document.querySelector("#preview");
    const heading = [...preview.querySelectorAll("h2")].find((h) => h.textContent === "Sec 20");
    const place = () => heading.getBoundingClientRect().top - preview.getBoundingClientRect().top;
    [...document.querySelectorAll("#indexPanel .index-entry")].find((e) => e.textContent === "Sec 20").click();
    const start = place();
    const moves = [];
    for (let i = 0; i < 90; i++) {
      await new Promise((r) => requestAnimationFrame(r));
      moves.push(place() - start);
    }
    return { start, moves };
  });
  expect(Math.abs(places.start - 8)).toBeLessThanOrEqual(LIMIT_PX);
  expect(Math.max(...places.moves.map(Math.abs)), `${places.moves.map(Math.round)}`).toBeLessThanOrEqual(LIMIT_PX);
  await diagramsOnScreenDrawn(page);
});

test("INV-132 (2) should keep the reader's place at a reload into a changed document, though the diagrams above wait again", async ({ page }) => {
  await openDocument(page);
  await drawAllDiagrams(page);
  await jumpTo(page, "Sec 20");
  await settled(page);
  const before = await headingTop(page, "Sec 20");
  const changed = DOC.replace("After 2.", "After 2!").replace("After 3.", "After 3!");
  await renderChanged(page, changed, "After 3!");
  // Why: The place says something only while diagrams still wait, so this is the moment that counts.
  expect(await waiting(page).count()).toBeGreaterThan(0);
  await expectHeadingAt(page, "Sec 20", before);
});

/**
 * Summary: The function shall render the changed document and return the top of the h2 Sec 20 in each painted frame that shows it, for the time given.
 * Why: An observer made in a frame's requestAnimationFrame is told after the app's own observers have put the view right, so it reads what that frame shows (as in redraw.e2e.js).
 */
async function topsWhileChanging(page, markdown, addedText, ms = 2500) {
  const recording = page.evaluate(async ({ addedText, ms }) => {
    const preview = document.querySelector("#preview");
    const tops = [];
    const probe = document.createElement("div");
    probe.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px";
    document.body.append(probe);
    const paint = () => new Promise((resolve) => requestAnimationFrame(() => {
      const observer = new ResizeObserver(() => {
        observer.disconnect();
        resolve();
      });
      observer.observe(probe);
    }));
    for (const end = performance.now() + ms; performance.now() < end; ) {
      await paint();
      if (!preview.textContent.includes(addedText)) continue;
      const heading = [...preview.querySelectorAll("h2")].find((h) => h.textContent === "Sec 20");
      tops.push(heading.getBoundingClientRect().top - preview.getBoundingClientRect().top);
    }
    return tops;
  }, { addedText, ms });
  await renderChanged(page, markdown, addedText);
  return recording;
}

/** Summary: The function shall check that the heading was never away from the top it had. */
function expectStill(tops, before) {
  expect(tops.length).toBeGreaterThan(10);
  expect(Math.max(...tops.map((top) => Math.abs(top - before))), `${before}: ${tops.map(Math.round)}`).toBeLessThanOrEqual(LIMIT_PX);
}

// Why: A diagram above the view that got far taller is drawn after the document is shown.
const CHANGED = 18;
const TALLER = DOC.replace(diagram(CHANGED, 1 + (CHANGED % 9)), diagram(CHANGED, 14)).replace("After 21.", "After 21!");

for (const [how, go] of [
  ["the Index", (page) => jumpTo(page, "Sec 20")],
  ["Find", async (page) => {
    await page.locator("#findBtn").click();
    await page.locator("#findInput").fill("Before 20");
    await page.keyboard.press("Enter");
  }],
]) {
  for (const anchoring of ["auto", "none"]) test(`INV-120 (2), INV-132 (3) should not move the text in any frame when a reload changes a diagram above the view after a jump by ${how} (overflow-anchor: ${anchoring})`, async ({ page }) => {
    // Why: The render ends a short time after the page is stable (CONFIG.rendering.stabilityDebounce); here that comes after the near diagrams are drawn, whatever the machine does.
    await page.addInitScript((debounce) => {
      const real = window.setTimeout;
      window.setTimeout = (task, delay, ...rest) => real(task, delay === debounce ? 1000 : delay, ...rest);
    }, CONFIG.rendering.stabilityDebounce);
    await openDocument(page);
    await setAnchoring(page, anchoring);
    await lateRenderEnded(page);
    await go(page);
    await settled(page);
    const before = await headingTop(page, "Sec 20");
    expectStill(await topsWhileChanging(page, TALLER, "After 21!"), before);
    const box = page.locator("#preview .mermaid").nth(CHANGED);
    await expect(box.locator("svg")).toHaveCount(1);
    await expect.poll(() => box.evaluate((el) => el.getBoundingClientRect().height)).toBeGreaterThan(CONFIG.rendering.waitingDiagramHeightPx + 200);
  });
}

test("INV-120 (2), INV-132 (3) should keep the reader at the same text at a reload with PlantUML images above the view, which come late", async ({ page }) => {
  page.on("dialog", (dialog) => dialog.accept());
  // Why: page.route comes before the fixture's own route, so nothing leaves the machine.
  await page.route("https://www.plantuml.com/**", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 400));
    await route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="500"/>' });
  });
  const uml = Array.from({ length: 3 }, (_, i) => `\`\`\`plantuml\n@startuml\nA${i} -> B\n@enduml\n\`\`\``).join("\n\n");
  await openDocument(page, `${uml}\n\n${DOC}`);
  await expect(page.locator("#preview img.plantuml-diagram")).toHaveCount(3);
  await settled(page);
  await jumpTo(page, "Sec 20");
  await settled(page);
  const before = await headingTop(page, "Sec 20");
  const tops = await topsWhileChanging(page, `${uml}\n\n${TALLER}`, "After 21!", 3500);
  await expect(page.locator("#preview img.plantuml-diagram")).toHaveCount(3);
  expectStill(tops, before);
});

test("INV-132 (3) should not move a text that a jump by Find went to and that is drawn again, when a diagram above it is drawn later", async ({ page }) => {
  // Why: The near diagrams are drawn in tasks of their own (a timer of 0 ms); here they come after the end of the render.
  await page.addInitScript(() => {
    const real = window.setTimeout;
    window.setTimeout = (task, delay, ...rest) => real(task, delay === 0 ? 700 : delay, ...rest);
  });
  await openDocument(page);
  await setAnchoring(page, "none");
  await page.locator("#findBtn").click();
  await page.locator("#findInput").fill("Before 20");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(3000); // Why: Each near diagram comes 700 ms after the one before it here, and nothing tells that the last one came.
  const tops = await topsWhileChanging(page, TALLER, "After 21!", 5000);
  await expect(page.locator("#preview .mermaid").nth(CHANGED).locator("svg")).toHaveCount(1);
  expectStill(tops, tops[0]);
});

test("INV-46, INV-132 (3) should keep rows added to a table above the match on screen after a jump by Find, and not bring the view back to the match for a diagram drawn later", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1200 });
  const sections = DOC.split(/(?=^## )/m);
  const table = "| Name | Note |\n| --- | --- |\n| One | 1 |\n";
  const details = `<details><summary>More</summary>\n\n${diagram(99, 2)}\n\n</details>\n`;
  await openDocument(page, [...sections.slice(0, 10), table, "NEEDLE here.\n", details, ...sections.slice(10)].join("\n"));
  await page.locator("#editBtn").click();
  await page.locator("#findBtn").click();
  await page.locator("#findInput").fill("NEEDLE");
  await page.keyboard.press("Enter");
  await settled(page);
  await diagramsOnScreenDrawn(page);
  const topOf = (selector) => page.locator(selector).first().evaluate((el) => el.getBoundingClientRect().top);
  const match = "#preview > .md-block:has(> p:text-is('NEEDLE here.'))";
  await page.locator("#preview td").first().click();
  for (let i = 0; i < 8; i++) await page.locator("#paletteRow").click();
  await expect(page.locator("#preview tr")).toHaveCount(10);
  await settled(page);
  const before = { table: await topOf("#preview table"), match: await topOf(match) };
  // Why: Opened by a script, the details is no act of the user, and its diagram is drawn now.
  await page.locator("#preview details").evaluate((el) => (el.open = true));
  await expect(page.locator("#preview details .mermaid svg")).toBeVisible();
  await settled(page);
  // Why: The drawing has ended, and a view that comes back to its place only later would show only here.
  expect(Math.abs((await topOf("#preview table")) - before.table)).toBeLessThanOrEqual(LIMIT_PX);
  expect(Math.abs((await topOf(match)) - before.match)).toBeLessThanOrEqual(LIMIT_PX);
});

for (const [act, doIt] of [
  ["a key", (page) => page.keyboard.press("Shift")],
  ["a press", (page) => page.locator("#preview p", { hasText: "Before 20." }).click()],
  ["another window size", (page) => page.setViewportSize({ width: 1280, height: 760 })],
]) {
  test(`INV-132 (3) should let go of the target of a jump at ${act} after it, so that a diagram drawn later does not bring the view back to it`, async ({ page }) => {
    const details = `<details><summary>More</summary>\n\n${diagram(99, 2)}\n\n</details>\n`;
    await openDocument(page, DOC.replace("Before 20.\n", `Before 20.\n\n${details}`));
    await setAnchoring(page, "none");
    await jumpTo(page, "Sec 20");
    await settled(page);
    await diagramsOnScreenDrawn(page);
    await doIt(page);
    // Why: This stands for an edit that makes a block above taller; the script itself is no act of the user.
    await page.locator("#preview h2", { hasText: /^Sec 20$/ }).evaluate((el) => (el.parentElement.style.marginTop = "300px"));
    const before = await headingTop(page, "Sec 20");
    expect(before).toBeGreaterThan(200);
    await page.locator("#preview details").evaluate((el) => (el.open = true));
    await expect(page.locator("#preview details .mermaid svg")).toBeVisible();
    await settled(page);
    await expectHeadingAt(page, "Sec 20", before);
  });
}

/**
 * Summary: The function shall do an act and return, for each frame painted in the time after it that shows the new blocks, how many boxes that wait are on screen.
 */
async function waitingOnScreenDuring(page, act, ms = 1500) {
  const recording = page.evaluate(async (time) => {
    const preview = document.querySelector("#preview");
    const old = new Set(preview.children);
    const counts = [];
    const probe = document.createElement("div");
    probe.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px";
    document.body.append(probe);
    for (const end = performance.now() + time; performance.now() < end; ) {
      await new Promise((resolve) => requestAnimationFrame(() => {
        const observer = new ResizeObserver(() => {
          observer.disconnect();
          resolve();
        });
        observer.observe(probe);
      }));
      if ([...preview.children].every((block) => old.has(block))) continue;
      const view = preview.getBoundingClientRect();
      counts.push([...preview.querySelectorAll(".mermaid-loading")].filter((box) => {
        const { top, bottom } = box.getBoundingClientRect();
        return bottom > view.top && top < view.bottom && box.checkVisibility();
      }).length);
    }
    return counts;
  }, ms);
  await act();
  return recording;
}

test.describe("INV-132 (1): no painted frame shows a waiting box on screen", () => {
  /** Summary: The function shall open the document and go to Sec 20 with its diagram and the one above it on screen. */
  async function openAtSection20(page) {
    await openDocument(page);
    await setAnchoring(page, "none"); // Why: With it, the browser itself can put the view right before the diagrams on screen are chosen.
    await jumpTo(page, "Sec 20");
    await page.locator("#preview").evaluate((preview) => (preview.scrollTop -= 250));
    await settled(page);
    await diagramsOnScreenDrawn(page);
  }
  const expectNone = (counts) => {
    expect(counts.length).toBeGreaterThan(5);
    expect(Math.max(...counts), `${counts}`).toBe(0);
  };

  test("should show no waiting box after a theme switch", async ({ page }) => {
    await openAtSection20(page);
    expectNone(await waitingOnScreenDuring(page, () => page.locator("#renderDark").click()));
  });

  test("should show no waiting box after a reload of a changed document", async ({ page }) => {
    await openAtSection20(page);
    expectNone(await waitingOnScreenDuring(page, () => renderChanged(page, DOC.replace("After 2.", "After 2!").replace("After 3.", "After 3!"), "After 3!"), 2500));
  });

  test("should show no waiting box after a document with none of the blocks shown before", async ({ page }) => {
    await openAtSection20(page);
    expectNone(await waitingOnScreenDuring(page, () => renderChanged(page, DOC.replaceAll("Harbor", "Bay").replaceAll("Sec ", "Part ").replaceAll("Before ", "Ahead ").replaceAll("After ", "Behind "), "Part 3"), 2500));
  });

  /** Summary: The function shall open the editor on the block that holds the locator, put the text in with the caret at its end, commit, and return the counts. */
  async function commitInto(page, locator, text) {
    await locator.click();
    const editor = page.locator("textarea.md-block-editor");
    await editor.fill(text);
    const counts = await waitingOnScreenDuring(page, () => editor.press("Escape"));
    await expect(editor).toHaveCount(0);
    return counts;
  }

  test("should show no waiting box after Replace all changed a diagram and the text under it, and after the Undo, and keep the diagram, the first place replaced, where it was (INV-46)", async ({ page }) => {
    await openDocument(page, DOC.replace("Before 20.", "KEY 20.").replaceAll("Harbor_19_0", "KEY_19_0"));
    await setAnchoring(page, "none");
    await page.locator("#editBtn").click();
    await page.locator("#findBtn").click();
    await page.locator("#findInput").fill("KEY");
    await page.keyboard.press("Enter");
    const count = page.locator("#findCount");
    await expect(count).toHaveText(/^[12] \/ 2$/);
    await settled(page);
    if ((await count.textContent()).startsWith("2")) await page.locator("#findPrev").click();
    await expect(count).toHaveText("1 / 2");
    await settled(page);
    await diagramsOnScreenDrawn(page);
    const first = page.locator("#preview > .md-block", { has: page.locator(".mermaid") }).nth(19);
    const topOf = () => first.evaluate((el) => el.getBoundingClientRect().top);
    const top = await topOf();
    await page.locator("#replaceInput").fill("A longer word than before");
    expectNone(await waitingOnScreenDuring(page, () => page.locator("#replaceAllBtn").click()));
    await settled(page);
    await expect(page.locator("#preview p", { hasText: "A longer word than before 20." })).toHaveCount(1);
    // Why: The drawing has ended, and a view that comes back to its place only later would show only here.
    expect(Math.abs((await topOf()) - top)).toBeLessThanOrEqual(LIMIT_PX);
    expectNone(await waitingOnScreenDuring(page, () => page.locator("#paletteUndo").click()));
    await expect(page.locator("#preview p", { hasText: "KEY 20." })).toHaveCount(1);
    // Why: The drawing has ended, and a view that comes back to its place only later would show only here.
    expect(Math.abs((await topOf()) - top)).toBeLessThanOrEqual(LIMIT_PX);
  });

  test("should show no waiting box after an Undo that brings a diagram back", async ({ page }) => {
    await openAtSection20(page);
    await page.locator("#editBtn").click();
    await settled(page);
    const block = page.locator("#preview > .md-block", { has: page.locator(".mermaid") }).nth(20);
    expectNone(await commitInto(page, block.locator("svg"), "Gone."));
    await expect(page.locator("#preview p", { hasText: "Gone." })).toBeInViewport();
    expectNone(await waitingOnScreenDuring(page, () => page.keyboard.press("ControlOrMeta+z")));
    await expect(block.locator("svg")).toContainText("Harbor_20_0");
    await expect(block.locator("svg")).toBeInViewport();
  });
});

test.describe("INV-132 (3): a text inside a list with many diagrams stays while the ones above it are drawn", () => {
  const LIST = Array.from({ length: 16 }, (_, i) => `- Item ${i}\n\n${diagram(i, 1 + ((i * 5) % 9)).replace(/^/gm, "  ")}\n\n  Text ${i}.\n`).join("\n");
  for (const how of ["a jump by Find", "a scroll"]) {
    test(`should keep the text in place after ${how}`, async ({ page }) => {
      await openDocument(page, `# List\n\n${LIST}\n\n## End\n\n${"Filler.\n\n".repeat(40)}`);
      await setAnchoring(page, "none");
      await page.locator("#findBtn").click();
      // Summary: The tops shall be those of the text from the move on, read in the task of the move and after each frame.
      const tops = await page.evaluate(async (isJump) => {
        const preview = document.querySelector("#preview");
        const text = [...preview.querySelectorAll("p")].find((p) => p.textContent === "Text 9.");
        const input = document.querySelector("#findInput");
        if (isJump) {
          input.value = "Text 9.";
          input.dispatchEvent(new Event("input", { bubbles: true }));
          input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        } else {
          preview.scrollTop += text.getBoundingClientRect().top - preview.getBoundingClientRect().top - 60;
        }
        const read = [];
        for (const end = performance.now() + 2500; performance.now() < end; ) {
          if (preview.scrollTop > 0) read.push(text.getBoundingClientRect().top);
          await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
        }
        return read;
      }, how === "a jump by Find");
      // Why: The diagram above has to be drawn within the recorded time, or the tops say nothing.
      expect(await page.locator("#preview .mermaid").nth(8).locator("svg").count()).toBe(1);
      expect(tops.length).toBeGreaterThan(10);
      expect(Math.max(...tops.map((top) => Math.abs(top - tops[0]))), `${tops.map(Math.round)}`).toBeLessThanOrEqual(LIMIT_PX);
    });
  }
});

test("INV-120 (1) should not move the text read at a theme switch in one list longer than the view, though the zoomed diagram above it gets its own size back", async ({ page }) => {
  const items = Array.from({ length: 12 }, (_, i) => `- Item ${i}\n\n${diagram(i, 3).replace(/^/gm, "  ")}\n\n  Text ${i}.\n`).join("\n");
  await openDocument(page, items);
  await setAnchoring(page, "none");
  const box = page.locator("#preview .mermaid").nth(5);
  await box.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await expect(box.locator("svg")).toBeVisible();
  await settled(page);
  const height = () => box.evaluate((el) => el.getBoundingClientRect().height);
  const before = await height();
  await box.locator("svg").evaluate((svg) => {
    for (let i = 0; i < 8; i++) svg.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -100 }));
  });
  await expect.poll(() => height()).toBeGreaterThan(before + 100);
  const topOf = () => page.locator("#preview p", { hasText: "Text 5." }).evaluate((el) => el.getBoundingClientRect().top - document.querySelector("#preview").getBoundingClientRect().top);
  await page.locator("#preview p", { hasText: "Text 5." }).evaluate((el) => {
    const preview = document.querySelector("#preview");
    preview.scrollTop += el.getBoundingClientRect().top - preview.getBoundingClientRect().top - 30;
  });
  await settled(page);
  const top = await topOf();
  await page.locator("#renderDark").click();
  await expect(page.locator("body")).toHaveClass(/\bdark\b/);
  await settled(page);
  await diagramsOnScreenDrawn(page);
  await expect.poll(async () => Math.abs((await height()) - before), "the diagram has its own size again").toBeLessThanOrEqual(LIMIT_PX);
  // Why: The drawing has ended, and a view that comes back to its place only later would show only here.
  expect(Math.abs((await topOf()) - top)).toBeLessThanOrEqual(LIMIT_PX);
});

test("INV-120 (2) should stay at the head of the document at a reload there, so that what was added there is seen", async ({ page }) => {
  await openDocument(page);
  await renderChanged(page, `Added at the head.\n\nAnd more.\n\n${DOC}`, "Added at the head.");
  await expect(page.locator("#preview p", { hasText: "Added at the head." })).toBeInViewport();
  // Why: The render has ended, and a view that comes back to the head later would show only here.
  expect(await page.locator("#preview").evaluate((preview) => preview.scrollTop)).toBe(0);
});

test("INV-77 (3), INV-46, INV-132 (3) should commit the edited block at a press on the last heading in the Index, and end with that heading at the top of the view", async ({ page }) => {
  // Why: With the other headings left out, the entry is at the head of the Index, clear of the palette.
  await openDocument(page, `${DOC.replace(/^## (Sec \d+)$/gm, "**$1**")}\n## Last\n\n${diagram(77, 14)}\n`);
  await page.locator("#editBtn").click();
  await page.locator("#indexBtn").click();
  await page.locator("#preview p", { hasText: "Before 0." }).click();
  const editor = page.locator("textarea.md-block-editor");
  await editor.fill("Edited 0.");
  await page.locator("#indexPanel").getByRole("button", { name: "Last", exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(page.locator("#preview .mermaid").last().locator("svg")).toBeVisible();
  await page.waitForTimeout(CONFIG.rendering.stabilityTimeout + 100); // Why: The render of the commit puts its place back at most stabilityTimeout later, and nothing tells that it did.
  await settled(page);
  await expect(page.locator("#preview")).toContainText("Edited 0.");
  await expectHeadingAt(page, "Last", 8);
});

test("INV-77 (3), INV-78, INV-132 (3) should end at the top of the view for a jump to the last heading made during a full render", async ({ page }) => {
  // Why: The render takes at least a second here, so the tall last diagram is drawn before its end.
  await page.addInitScript((debounce) => {
    const real = window.setTimeout;
    window.setTimeout = (task, delay, ...rest) => real(task, delay === debounce ? 1000 : delay, ...rest);
  }, CONFIG.rendering.stabilityDebounce);
  await openDocument(page, `${DOC}\n## Last\n\n${diagram(77, 14)}\n`);
  await lateRenderEnded(page);
  await page.locator("#indexBtn").click();
  await page.locator("#renderDark").click();
  await page.waitForTimeout(200); // Why: The press has to come in the middle of the render, and nothing tells how far the render is.
  await page.locator("#indexPanel").getByRole("button", { name: "Last", exact: true }).click();
  await expect(page.locator("#preview .mermaid").last().locator("svg")).toBeVisible();
  await lateRenderEnded(page, 1500);
  await settled(page);
  await expectHeadingAt(page, "Last", 8);
});

test("INV-77 (3), INV-132 (3) should end at the top of the view for a jump to the last heading over a tall diagram", async ({ page }) => {
  await openDocument(page, `${DOC}\n## Last\n\n${diagram(77, 14)}\n`);
  await jumpTo(page, "Last");
  await expect(page.locator("#preview .mermaid").last().locator("svg")).toBeVisible();
  await settled(page);
  await expectHeadingAt(page, "Last", 8);
});

test("INV-132 (5) should draw a far diagram and go to the word at a search for a word in it", async ({ page }) => {
  await openDocument(page);
  await page.locator("#findBtn").click();
  await page.locator("#findInput").fill("Harbor_26_7");
  await page.keyboard.press("Enter");
  const label = page.locator("#preview .mermaid .nodeLabel", { hasText: "Harbor_26_7" }).first();
  await expect(label).toBeInViewport();
});

test("INV-132 (6) should draw every diagram before the paper is laid out, but not in a closed details", async ({ page }) => {
  await openDocument(page, `${DOC}\n<details><summary>More</summary>\n\n${diagram(99, 2)}\n\n</details>\n`);
  await jumpTo(page, "Sec 12");
  await settled(page);
  // Why: The task posted right after the event stands for the browser's own layout for the paper.
  const left = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => resolve(document.querySelectorAll("#preview .mermaid-loading").length);
        window.dispatchEvent(new Event("beforeprint"));
        channel.port2.postMessage(0);
      }),
  );
  expect(left).toBe(1);
  await expect(drawn(page)).toHaveCount(SECTIONS);
  await expectHeadingAt(page, "Sec 12", 8);
  await page.locator("#preview summary").click();
  await expect(drawn(page)).toHaveCount(SECTIONS + 1);
});

test.describe("INV-132 (6): the browser's own print", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "only Chromium can print in a test");

  /** Summary: The function shall print and return what the page had when the paper had just been laid out. */
  async function printed(page) {
    await page.evaluate(() => {
      window.addEventListener("afterprint", () => {
        const preview = document.querySelector("#preview");
        window.__e2ePrinted = {
          waiting: preview.querySelectorAll(".mermaid-loading").length,
          withoutSource: preview.querySelectorAll(".mermaid-loading:not([data-waiting-source])").length,
          styles: preview.querySelectorAll(".mermaid > svg").length - preview.querySelectorAll(".mermaid > svg > style").length,
        };
      });
    });
    const pdf = await page.pdf();
    return { ...(await page.evaluate(() => window.__e2ePrinted)), pages: (pdf.toString("latin1").match(/\/Type\s*\/Page\b/g) ?? []).length };
  }

  test("should have every diagram on the paper", async ({ page }) => {
    await openDocument(page);
    // Why: The far diagrams have to wait right before the print, and the call after it prints once.
    expect(await waiting(page).count()).toBeGreaterThan(0);
    expect(await printed(page)).toMatchObject({ waiting: 0, styles: 0 });
  });

  test("should miss the diagrams without the app's own step (the check above can fail)", async ({ page }) => {
    await page.addInitScript(() => window.addEventListener("beforeprint", (e) => e.stopImmediatePropagation(), true));
    await openDocument(page);
    // Why: Each call prints, and the count is the one that was taken when the paper had been laid out.
    expect((await printed(page)).waiting).toBeGreaterThan(0);
  });

  test("should have a diagram that waits for an image on the paper as its source, and the ones after it drawn", async ({ page }) => {
    let answer = () => {};
    const asked = new Promise((resolve) => (answer = resolve));
    await page.route("**/*.png", async (route) => {
      if (route.request().url().endsWith("/slow.png")) await asked;
      await route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"/>' });
    });
    page.on("dialog", (dialog) => dialog.accept());
    const url = new URL("/slow.png", test.info().project.use.baseURL).href;
    const image = `\`\`\`mermaid\nflowchart TD\n  A@{ img: "${url}", label: "Picture", w: 60, h: 60 }\n\`\`\``;
    await openDocument(page, `![first](/first.png)\n\n${DOC}\n${image}\n\n## Behind\n\n${diagram(88, 2)}\n`);
    // Why: Without the consent the image of the diagram is held, and the diagram does not wait for it.
    await page.locator("#preview .external-image-placeholder").click();
    await expect(page.locator("#preview p > img")).toBeVisible();
    const paper = await printed(page);
    expect(paper).toMatchObject({ waiting: 1, withoutSource: 0, styles: 0 });
    expect(paper.pages, "the text and the diagrams are on the paper").toBeGreaterThan(5);
    answer();
    await page.locator("#preview").evaluate((preview) => (preview.scrollTop = preview.scrollHeight));
    await expect(waiting(page)).toHaveCount(0);
    await expect(drawn(page)).toHaveCount(SECTIONS + 2);
  });
});

test("INV-132 (6) should show a diagram that was not drawn in time as its source on paper, not as Loading", async ({ page }) => {
  await openDocument(page);
  // Why: In the print layout the preview has its whole height, so every diagram is near and drawn; a copy of a box is not watched and stays.
  await waiting(page).last().evaluate((el) => (el.parentElement.appendChild(el.cloneNode(true)).id = "copy"));
  await page.emulateMedia({ media: "print" });
  const box = page.locator("#copy");
  const shown = await box.evaluate((el) => ({
    text: getComputedStyle(el).fontSize,
    source: el.dataset.waitingSource,
    before: getComputedStyle(el, "::before").content,
    beforeSize: getComputedStyle(el, "::before").fontSize,
  }));
  expect(shown.text).toBe("0px");
  expect(shown.beforeSize).toBe("13px");
  expect(shown.source).toContain("Harbor_");
  // Why: Firefox gives the attr() as it is written, the others the text it stands for.
  expect(["attr(data-waiting-source)", JSON.stringify(shown.source).replaceAll("\\n", "\n")]).toContain(shown.before.replaceAll("\\a ", "\n"));
});

test.describe("INV-132 (7): a diagram with an error", () => {
  // Why: The app writes the error to the console, which the fixture would count as a problem.
  test.use({ allowPageProblems: true });
  test("should draw it once, and the ones after it too", async ({ page, pageProblems }) => {
    await openDocument(page, `${diagram(1, 2)}\n\n\`\`\`mermaid\nflowchart TD\n  A --> --> B\n\`\`\`\n\n${diagram(2, 2)}\n`);
    await expect(page.locator("#preview .mermaid svg")).toHaveCount(3);
    await expect(waiting(page)).toHaveCount(0);
    await lateRenderEnded(page);
    // Why: The app writes one line for each drawing that fails, so a second drawing would add one.
    expect(pageProblems.filter((text) => /Mermaid drawing of diagram .* failed/.test(text))).toHaveLength(1);
  });
});

test.describe("where the page scrolls (touch)", () => {
  test.use(touchDevice({ width: 390, height: 844 }));
  test("INV-132 (1)(3) should draw the near diagrams, and keep a jump at its heading", async ({ page }) => {
    await openDocument(page);
    // Why: A diagram that was drawn does not wait again, so a later read could only be lower.
    expect(await waiting(page).count()).toBeGreaterThan(SECTIONS / 3);
    await jumpTo(page, "Sec 20");
    await settled(page);
    await diagramsOnScreenDrawn(page);
    await expectHeadingAt(page, "Sec 20", 8, LIMIT_PX + 1);
  });
});
