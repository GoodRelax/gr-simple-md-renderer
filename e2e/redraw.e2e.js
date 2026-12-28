import { test, expect, renderMarkdown, settled, touchDevice, drawAllDiagrams } from "./fixtures.js";

// Spec: INV-120, INV-121.
// Why: Where the view is in each painted frame, and a DOM write that fails in the built page, need a real browser; the steps themselves are AT-SM-45 to 49 and AT-ORC-32 to 37.

const SECTIONS = 20;
const LIMIT_PX = 2;
const DOC = Array.from(
  { length: SECTIONS },
  (_, i) => `## Sec ${i}\n\nBefore ${i}.\n\n\`\`\`mermaid\nflowchart TD\n  A${i} --> B${i}\n  B${i} --> C${i}\n\`\`\`\n\nAfter ${i}.\n`,
).join("\n");

async function openDocument(page) {
  await page.goto("/");
  await renderMarkdown(page, DOC);
  await expect(page.locator("#preview .mermaid > svg").first()).toBeVisible();
  await drawAllDiagrams(page);
  await expect(page.locator("#preview .mermaid > svg")).toHaveCount(SECTIONS);
}

/**
 * Summary: The function shall put the element with this text at px below the top of the view (or the view at its end), press [Dark], and return how far the element is from its start in each frame painted until the diagrams on screen are back and nothing more is drawn.
 * Why: An observer made in a frame's requestAnimationFrame is told after the layout and after the app's own observers, so it reads what that frame shows; a requestAnimationFrame callback alone reads the place before the app puts it right.
 * @param {import("@playwright/test").Page} page
 * @param {{selector: string, text: string, px: number | "end"}} target
 * @returns {Promise<{moves: number[]}>}
 */
function movesDuringThemeSwitch(page, target) {
  return page.evaluate(
    async ({ selector, text, px }) => {
      const preview = document.querySelector("#preview");
      const isTouch = matchMedia("(any-pointer: coarse)").matches;
      const scroller = isTouch ? document.scrollingElement : preview;
      const viewTop = () => (isTouch ? document.querySelector("#topbar").getBoundingClientRect().bottom : preview.getBoundingClientRect().top);
      const placeOf = () => [...preview.querySelectorAll(selector)].find((el) => el.textContent.trim() === text).getBoundingClientRect().top - viewTop();
      if (px === "end") scroller.scrollTop = scroller.scrollHeight;
      else scroller.scrollTop += placeOf() - px;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const start = placeOf();
      const oldBlock = preview.querySelector(".md-block");
      const probe = document.createElement("div");
      probe.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px";
      document.body.append(probe);
      const moves = [];
      let lastDrawn = 0;
      let quietFrames = 0;
      document.querySelector("#renderDark").click();
      await new Promise((resolve) => {
        const frame = () => {
          const observer = new ResizeObserver(() => {
            observer.disconnect();
            const drawn = preview.querySelectorAll(".mermaid > svg").length;
            moves.push(placeOf() - start);
            quietFrames = !oldBlock.isConnected && drawn > 0 && drawn === lastDrawn ? quietFrames + 1 : 0;
            lastDrawn = drawn;
            if (quietFrames > 30) resolve();
            else requestAnimationFrame(frame);
          });
          observer.observe(probe);
        };
        requestAnimationFrame(frame);
      });
      probe.remove();
      return { moves };
    },
    target,
  );
}

/** Summary: The function shall check that no painted frame shows the element away from its place. */
function expectHeld({ moves }) {
  const worst = Math.max(...moves.map(Math.abs));
  expect(worst, `${moves.map(Math.round)}`).toBeLessThanOrEqual(LIMIT_PX);
}

test.describe("INV-120: the view holds its place in every frame of a theme switch", () => {
  test.beforeEach(() => test.slow());

  for (const [name, target] of [
    ["a heading at the top", { selector: "h2", text: "Sec 14", px: 0 }],
    ["a heading in the middle, below a diagram in view", { selector: "h2", text: "Sec 14", px: 250 }],
    ["a text under the diagram the reader is inside of", { selector: "p", text: "After 13.", px: 120 }],
    ["the last line, at the end of the document", { selector: "p", text: `After ${SECTIONS - 1}.`, px: "end" }],
  ]) {
    test(`should hold ${name} in its place`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 720 });
      await openDocument(page);
      expectHeld(await movesDuringThemeSwitch(page, target));
    });
  }

  test.describe("where the page scrolls (touch)", () => {
    test.use(touchDevice({ width: 390, height: 844 }));
    test("should hold a heading at the top in its place, with less than a view of text sources below it", async ({ page }) => {
      await openDocument(page);
      expectHeld(await movesDuringThemeSwitch(page, { selector: "h2", text: "Sec 14", px: 0 }));
    });
  });
});

test.describe("INV-121: a change that cannot be drawn", () => {
  // Why: The app writes the refused DOM write to the console, which the fixture would count as a problem.
  test.use({ allowPageProblems: { texts: [/^console\.error: Drawing (?:a change|every block) of render generation \d+ .*failed: Error$/] } });

  const DOCUMENT = "First one.\n\nLast one.\n";
  const TOAST = "Displaying the change failed. Save the file.";

  /** Summary: The function shall make the next count insertions of a block into the preview throw. */
  function refuseInsertions(page, count) {
    return page.evaluate((times) => {
      const preview = document.querySelector("#preview");
      const real = Node.prototype.insertBefore;
      let left = times;
      preview.insertBefore = function (node, before) {
        if (left-- > 0) throw new Error("insertion refused");
        return real.call(this, node, before);
      };
    }, count);
  }

  async function openAndInsertTable(page, refusals) {
    await page.goto("/");
    await renderMarkdown(page, DOCUMENT);
    await settled(page);
    await page.locator("#editBtn").click();
    await expect(page.locator("#paletteSave")).toBeVisible();
    await refuseInsertions(page, refusals);
    await page.locator("#paletteTable").click();
    await page.locator("#paletteTableMenu").getByRole("button", { name: "Insert table", exact: true }).click();
  }

  test("should draw the blocks again, so that the new table shows and nothing is said", async ({ page }) => {
    await openAndInsertTable(page, 1);
    await expect(page.locator("#preview table")).toHaveCount(1);
    await expect(page.locator("#preview")).toContainText("First one.");
    await expect(page.getByText(TOAST)).toHaveCount(0);
  });

  test("should show a toast when that fails too, and keep the table in the document", async ({ page }) => {
    await openAndInsertTable(page, 1000);
    await expect(page.getByText(TOAST)).toBeVisible();
    await expect(page.locator("#editor")).toHaveValue(/\| Col1 \| Col2 \| Col3 \|/);
  });
});
