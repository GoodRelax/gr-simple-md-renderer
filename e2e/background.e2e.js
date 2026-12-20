import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test, expect, dropFile, renderMarkdown, settled } from "./fixtures.js";

// Spec: INV-20, INV-127, INV-128, FS-35, FS-36.
// Why: The fixtures fail a test on a CSP violation, a console error or a request, so each of these also shows that the worker runs within the page's policy and writes nothing.

// Why: Prose without a line feed is what the C# patterns of highlight.js take time growing with its square for (5.5); Firefox colored 200,000 characters of it in 5 s (measured 2026-12-20), so this is twice as long to pass 10 s there too.
const SLOW_CS = "the quick brown fox jumps over the lazy dog and ".repeat(8400).slice(0, 400000);
const ORDINARY_JS = "export function add(a, b) {\n  return a + b; // the sum\n}\n".repeat(3600);
const SLOW_REGEX = "(a+)+$";
const SLOW_LINE = `${"a".repeat(34)}!`;

const view = (page) => page.locator("#codeViewBody");
const toasts = (page) => page.locator(".toast");

/** Summary: The function shall count the workers of the page from now on. */
function watchWorkers(page) {
  const seen = { started: 0, running: new Set() };
  page.on("worker", (worker) => {
    seen.started++;
    seen.running.add(worker);
    worker.on("close", () => seen.running.delete(worker));
  });
  return seen;
}

/** Summary: The function shall keep the longest time between two frames of the page, from now on. */
async function watchFrames(page) {
  await page.evaluate(() => {
    let last = performance.now();
    window.__longestFrameMs = 0;
    const tick = (now) => {
      window.__longestFrameMs = Math.max(window.__longestFrameMs, now - last);
      last = now;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame((now) => {
      last = now;
      requestAnimationFrame(tick);
    });
  });
}

/** Summary: The function shall wait until highlight.js has run in the page. */
const libraryRan = (page) => page.waitForFunction(() => performance.getEntriesByName("grsmd-ran-hljs").length > 0);

test.beforeEach(async ({ page }) => {
  test.slow();
  await page.goto("/");
  await libraryRan(page);
});

test("INV-127 (1)(2), FS-35: a .cs of 400,000 characters of prose shows its text soon, the buttons work, and after 10 s at most a toast says it stays without colors", async ({ page }) => {
  const workers = watchWorkers(page);
  await dropFile(page, { name: "prose.cs", text: SLOW_CS });
  await expect(view(page)).toContainText("the quick brown fox", { timeout: 5000 });
  expect(workers.running.size).toBe(1);
  await page.locator("#renderLight").click();
  await expect(page.locator("body")).not.toHaveClass(/\bdark\b/, { timeout: 2000 });
  await expect(toasts(page)).toHaveText("Colors are off: coloring this file takes too long.", { timeout: 20000 });
  await expect(view(page).locator("[class^='hljs-']")).toHaveCount(0);
  await expect(page.locator("body")).not.toHaveClass(/\bdark\b/);
  await expect.poll(() => workers.running.size).toBe(0);
});

test("INV-127 (1), FS-35: ordinary code of 200,000 characters gets its colors, the same as highlight.js gives in the page", async ({ page }) => {
  await dropFile(page, { name: "sum.js", text: ORDINARY_JS });
  await expect(view(page).locator(".hljs-keyword").first()).toBeVisible();
  await expect(view(page).locator(".code-line")).toHaveCount(ORDINARY_JS.split("\n").length);
  const [shown, direct] = await page.evaluate((line) => {
    const row = document.querySelectorAll("#codeViewBody .code-line")[1];
    return [row.innerHTML, window.__grsmdBoot.provided.get("hljs").highlight(line, { language: "javascript" }).value];
  }, "  return a + b; // the sum");
  expect(shown).toBe(direct);
  await expect(toasts(page)).toHaveCount(0);
});

test("INV-127 (3): another file, Clear, a Markdown file and [Edit] each end the worker, and no late color or toast comes", async ({ page }) => {
  const workers = watchWorkers(page);
  const open = async () => {
    await dropFile(page, { name: "prose.cs", text: SLOW_CS });
    await expect(view(page)).toContainText("the quick brown fox");
    await expect.poll(() => workers.running.size).toBe(1);
  };
  await open();
  await dropFile(page, { name: "a.json", text: '{ "a": 1 }\n' });
  await expect(view(page)).toContainText('"a"');
  await expect.poll(() => workers.running.size).toBe(0);
  await open();
  await page.locator("#clearBtn").click();
  await expect(page.locator("body")).toHaveClass(/\bview-unrendered\b/);
  await expect.poll(() => workers.running.size).toBe(0);
  await open();
  await dropFile(page, { name: "a.md", text: "# Heading\n" });
  await expect(page.locator("#preview h1")).toHaveText("Heading");
  await expect.poll(() => workers.running.size).toBe(0);
  await open();
  await page.locator("#editBtn").click();
  await expect(page.locator("#codeEditBody")).toBeVisible();
  await expect.poll(() => workers.running.size).toBe(0);
  await expect(toasts(page).filter({ hasText: "takes too long" })).toHaveCount(0);
});

test("INV-127 (4): the editor of a code file of 30,000 characters starts with its colors and keeps them after a key", async ({ page }) => {
  await dropFile(page, { name: "sum.js", text: ORDINARY_JS.slice(0, 30000) });
  await expect(view(page).locator(".hljs-keyword").first()).toBeVisible();
  await page.locator("#editBtn").click();
  const layer = page.locator("#codeEditBody .code-edit-layer");
  await expect(layer.locator(".hljs-keyword").first()).toBeVisible();
  await page.keyboard.type("let x;");
  await page.waitForTimeout(600); // Why: The pause writes the whole layer again 200 ms after the last key, and nothing tells that it did.
  await expect(layer.locator(".hljs-keyword").first()).toHaveText("let");
  await expect(toasts(page)).toHaveCount(0);
});

test("INV-128 (1)(2), FS-36: a regular expression without an end stops after 2 s at most and says so (WebKit gives up by itself and drops the matches after that place), the page stays alive meanwhile, and the document is kept", async ({ page }) => {
  await renderMarkdown(page, `# Doc\n\n${SLOW_LINE}\n\nA real match: xa\n\nThe cat sat.\n`);
  await settled(page);
  const workers = watchWorkers(page);
  await page.locator("#searchBtn").click();
  await page.locator("#searchRegex").click();
  await watchFrames(page);
  await page.locator("#searchInput").fill(SLOW_REGEX);
  await expect.poll(() => workers.running.size).toBe(1);
  await expect(page.locator("#searchCount")).toHaveText("");
  await expect(page.locator("#searchCount")).toHaveText("Stopped: too slow", { timeout: 10000 });
  await expect.poll(() => workers.running.size).toBe(0);
  expect(await page.evaluate(() => window.__longestFrameMs)).toBeLessThan(1000);
  await page.locator("#searchInput").fill("c.t");
  await expect(page.locator("#searchCount")).toHaveText("1 / 1");
  await expect(page.locator("#preview")).toContainText("The cat sat.");
});

test("INV-128 (3), FS-36: replace all by a regular expression: the toast's count, the text and one Undo", async ({ page }) => {
  await renderMarkdown(page, "# Doc\n\nThe cat sat.\n\nA cot and a cut.\n");
  await settled(page);
  await page.locator("#editBtn").click();
  await page.keyboard.press("ControlOrMeta+f");
  await page.locator("#searchRegex").click();
  await page.locator("#searchInput").fill("c(.)t");
  await expect(page.locator("#searchCount")).toHaveText("1 / 3");
  await page.locator("#replaceInput").fill("[$1]");
  await page.locator("#replaceAllBtn").click();
  await expect(toasts(page).last()).toHaveText("Replaced 3.");
  await expect(page.locator("#preview")).toContainText("A [o] and a [u].");
  await page.locator("#preview h1").click();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator("#preview")).toContainText("A cot and a cut.");
});

test.describe("the browser refuses a worker", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      window.Worker = class {
        constructor() {
          throw new DOMException("refused", "SecurityError");
        }
      };
    });
    await page.goto("/");
    await libraryRan(page);
  });

  test("INV-127 (2), INV-128 (2): long code is plain and says so at once, short code has its colors, a regular expression says that it cannot run, a plain search works", async ({ page }) => {
    await dropFile(page, { name: "prose.cs", text: SLOW_CS });
    await expect(toasts(page)).toHaveText("Colors are off: this browser can't color large files.");
    await expect(view(page)).toContainText("the quick brown fox", { timeout: 5000 });
    await dropFile(page, { name: "a.js", text: "const cat = 1;\n" });
    await expect(view(page).locator(".hljs-keyword")).toHaveText("const");
    await page.locator("#searchBtn").click();
    await page.locator("#searchInput").fill("cat");
    await expect(page.locator("#searchCount")).toHaveText("1 / 1");
    await page.locator("#searchRegex").click();
    await expect(page.locator("#searchCount")).toHaveText("Regex not available");
  });
});

test.describe("a page opened from disk", () => {
  // Why: The launcher opens its temporary copy the same way (INV-104), so this covers both.
  test("INV-129, INV-128: the worker runs from a file: page too", async ({ page }) => {
    const file = pathToFileURL(join(process.cwd(), "output", "e2e", "index.html")).href;
    const html = readFileSync(join(process.cwd(), "output", "e2e", "index.html"), "utf8");
    expect(html).toContain("worker-src blob:");
    await page.route(file, (route) => route.continue()); // Why: A page route wins over the guard of the fixtures, for this one file only.
    await page.route((url) => url.protocol === "blob:", (route) => route.continue()); // Why: WebKit routes the load of a worker too, whose blob URL has no origin in a page from disk; a blob never leaves the browser.
    await page.goto(file);
    await libraryRan(page);
    await dropFile(page, { name: "sum.js", text: ORDINARY_JS });
    await expect(view(page).locator(".hljs-keyword").first()).toBeVisible();
    await page.locator("#searchBtn").click();
    await page.locator("#searchRegex").click();
    await page.locator("#searchInput").fill("retur[n]");
    await expect(page.locator("#searchCount")).toHaveText("1 / 3600");
  });
});
