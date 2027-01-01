import { test, expect, pausedForKey, renderMarkdown, settled } from "./fixtures.js";

// Spec: INV-119.
// Why: How far a key moves the view frame by frame, and the setting changed while the page is open, need a real browser; the steps themselves are AT-SSE-07.

const DOC = Array.from({ length: 200 }, (_, n) => `Paragraph ${n}.`).join("\n\n");
// Why: A time and not a count of frames: Firefox drew 30 frames in 80 to 180 ms here, before a smooth scroll shows.
const WATCHED_MS = 600;
const HELD_MS = 300;

/** Summary: The function shall press ArrowDown once and return how far the view is from its start in each frame of the next WATCHED_MS. */
async function movesAfterOneKey(page) {
  await pausedForKey(page);
  await page.evaluate((watchedMs) => {
    const preview = document.querySelector("#preview");
    const start = preview.scrollTop;
    window.__e2eMoves = new Promise((resolve) => {
      const onKey = () => {
        const moves = [];
        const began = performance.now();
        const frame = () => {
          moves.push(preview.scrollTop - start);
          if (performance.now() - began < watchedMs) requestAnimationFrame(frame);
          else resolve(moves);
        };
        requestAnimationFrame(frame);
      };
      window.addEventListener("keydown", onKey, { once: true });
    });
  }, WATCHED_MS);
  // Why: Held as a finger does, so that a smooth scroll gains enough speed to show in whole pixels (WebKit); the press sends no repeat.
  await page.keyboard.press("ArrowDown", { delay: HELD_MS });
  return page.evaluate(() => window.__e2eMoves);
}

async function openDocument(page) {
  await page.goto("/");
  await renderMarkdown(page, DOC);
  await settled(page);
  await page.evaluate(() => document.activeElement?.blur());
}

const hintFade = (page) => page.locator("#keyHint").evaluate((hint) => getComputedStyle(hint).transitionDuration);

/** Summary: The function shall check that the view made one step, there in the first frame after the key and the same in every frame after it. */
function expectOneStep(moves) {
  expect(moves[0], `${moves}`).toBeGreaterThan(0);
  expect(new Set(moves).size, `${moves}`).toBe(1);
}

/** Summary: The function shall check that the view goes on moving over the frames after the key. */
function expectSmooth(moves) {
  expect(new Set(moves).size, `${moves}`).toBeGreaterThan(2);
}

test("INV-119 should move the view once and at once at one ArrowDown, and show the key hint with no fade, when less motion is asked for", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openDocument(page);
  expectOneStep(await movesAfterOneKey(page));
  await expect.poll(() => hintFade(page)).toBe("0s");
});

test("INV-119 should follow the setting from the next key on when it is turned on and off while the page is open", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openDocument(page);
  expectSmooth(await movesAfterOneKey(page));
  await expect.poll(() => hintFade(page)).toBe("0.6s");
  await page.emulateMedia({ reducedMotion: "reduce" });
  expectOneStep(await movesAfterOneKey(page));
  await expect.poll(() => hintFade(page)).toBe("0s");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  expectSmooth(await movesAfterOneKey(page));
});
