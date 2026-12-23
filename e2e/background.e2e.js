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
// Why: The page counts a limit from the start of the work and the test from the start of the worker, and a loaded machine draws later.
const LATE_MS = 3000;
const COLOR_LIMIT_MS = 10000; // Spec: INV-127 (2).
const REGEX_LIMIT_MS = 2000; // Spec: INV-128 (2).
const SLOW_LINE = `${"a".repeat(34)}!`;

const view = (page) => page.locator("#codeViewBody");
const toasts = (page) => page.locator(".toast");

/** Summary: The function shall count the workers of the page from now on. */
function watchWorkers(page) {
  const seen = { started: 0, startedAt: 0, running: new Set() };
  page.on("worker", (worker) => {
    seen.started++;
    seen.startedAt = Date.now();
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

/**
 * Summary: The function shall wait until the check holds, asked by the page itself.
 * Why: In Firefox, expect() on a page of thousands of elements can stop the page for 1 to 2 s at a time, and it needed up to 3.2 s to see colors that were there after 0.3 s (measured 2026-12-21); every wait on a large file here goes this way.
 */
const pageHas = (page, check, arg, timeout = 5000) => page.waitForFunction(check, arg, { timeout });
const viewHasText = (page, text) => pageHas(page, (text) => document.querySelector("#codeViewBody")?.textContent.includes(text), text);
const hasColors = (page, inside = "#codeViewBody", first = "") =>
  pageHas(
    page,
    ({ inside, first }) => {
      const keyword = document.querySelector(`${inside} .hljs-keyword`);
      return keyword?.getClientRects().length > 0 && (first === "" || keyword.textContent === first);
    },
    { inside, first },
  );
const toastsAre = (page, texts, timeout) =>
  pageHas(page, (texts) => [...document.querySelectorAll(".toast")].map((toast) => toast.textContent).join("\n") === texts, texts.join("\n"), timeout);
const countIs = (page, text) => pageHas(page, (text) => document.querySelector("#findCount").textContent === text, text);
const editorIsOpen = (page) => pageHas(page, () => document.activeElement.matches("textarea.code-edit-input"));
const countOf = (page, selector) => page.evaluate((selector) => document.querySelectorAll(selector).length, selector);

/** Summary: The function shall return the text of the current match's mark when it is on the screen, else null. */
const markedText = (page) =>
  page.evaluate(() => {
    const range = [...(CSS.highlights?.get("grsmd-find-current") ?? [])][0];
    return range?.startContainer.isConnected ? range.toString() : null;
  });

test.beforeEach(async ({ page }) => {
  test.slow();
  await page.goto("/");
  await libraryRan(page);
});

test("INV-127 (1)(2), FS-35 should show the text of a .cs of 400,000 characters of prose soon, keep the buttons working, and say in a toast after 10 s at most that it stays without colors", async ({ page }) => {
  const workers = watchWorkers(page);
  await dropFile(page, { name: "prose.cs", text: SLOW_CS });
  await viewHasText(page, "the quick brown fox");
  expect(workers.running.size).toBe(1);
  await page.locator("#renderLight").click();
  await pageHas(page, () => !document.body.classList.contains("dark"), null, 2000);
  await toastsAre(page, ["Colors are off: coloring this file takes too long."], 20000);
  expect(Date.now() - workers.startedAt).toBeLessThan(COLOR_LIMIT_MS + LATE_MS);
  // Why: The toast tells that the coloring has ended, so colors that stand now have come in spite of it.
  expect(await countOf(page, "#codeViewBody [class^='hljs-'], body.dark")).toBe(0);
  await expect.poll(() => workers.running.size).toBe(0);
});

test("INV-127 (1), FS-35 should give ordinary code of 200,000 characters its colors, the same as highlight.js gives in the page", async ({ page }) => {
  await dropFile(page, { name: "sum.js", text: ORDINARY_JS });
  await hasColors(page);
  await expect.poll(() => countOf(page, "#codeViewBody .code-line")).toBe(ORDINARY_JS.split("\n").length);
  const [shown, direct] = await page.evaluate((line) => {
    const row = document.querySelectorAll("#codeViewBody .code-line")[1];
    return [row.innerHTML, window.__grsmdBoot.provided.get("hljs").highlight(line, { language: "javascript" }).value];
  }, "  return a + b; // the sum");
  expect(shown).toBe(direct);
  // Why: A toast goes away by itself, so a later read would hide it.
  expect(await countOf(page, ".toast")).toBe(0);
});

test("INV-127 (3) should end the worker at another file, Clear, a Markdown file and [Edit] each, and not say that the coloring takes too long", async ({ page }) => {
  const workers = watchWorkers(page);
  const open = async () => {
    await dropFile(page, { name: "prose.cs", text: SLOW_CS });
    await viewHasText(page, "the quick brown fox");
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
  await editorIsOpen(page);
  await expect.poll(() => workers.running.size).toBe(0);
  // Why: A toast goes away by itself, so a later read would hide it.
  expect(await page.evaluate(() => document.querySelector("#toastContainer").textContent)).not.toContain("takes too long");
});

test("INV-127 (4) should start the editor of a code file of 30,000 characters with its colors and keep them after a key", async ({ page }) => {
  await dropFile(page, { name: "sum.js", text: ORDINARY_JS.slice(0, 30000) });
  await hasColors(page);
  await page.locator("#editBtn").click();
  await hasColors(page, "#codeEditBody .code-edit-layer");
  await page.keyboard.type("let x;");
  await page.waitForTimeout(600); // Why: The pause writes the whole layer again 200 ms after the last key, and nothing tells that it did.
  await hasColors(page, "#codeEditBody .code-edit-layer", "let");
  // Why: A toast goes away by itself, so a later read would hide it.
  expect(await countOf(page, ".toast")).toBe(0);
});

test("INV-128 (1)(2), FS-36 should stop a regular expression without an end after 2 s at most and say so (WebKit gives up by itself and drops the matches after that place), keep the page alive meanwhile, and keep the document", async ({ page }) => {
  await renderMarkdown(page, `# Doc\n\n${SLOW_LINE}\n\nA real match: xa\n\nThe cat sat.\n`);
  await settled(page);
  const workers = watchWorkers(page);
  await page.locator("#findBtn").click();
  await page.locator("#findRegex").click();
  await watchFrames(page);
  await page.locator("#findInput").fill(SLOW_REGEX);
  await expect.poll(() => workers.running.size).toBe(1);
  await expect(page.locator("#findCount")).toHaveText("");
  await expect(page.locator("#findCount")).toHaveText("Stopped: too slow", { timeout: 10000 });
  expect(Date.now() - workers.startedAt).toBeLessThan(REGEX_LIMIT_MS + LATE_MS);
  await expect.poll(() => workers.running.size).toBe(0);
  // Why: The longest frame only grows, so one read after the stop holds the whole search.
  expect(await page.evaluate(() => window.__longestFrameMs)).toBeLessThan(1000);
  await page.locator("#findInput").fill("c.t");
  await expect(page.locator("#findCount")).toHaveText("1 / 1");
  await expect(page.locator("#preview")).toContainText("The cat sat.");
});

test("INV-128 (3), FS-36 should replace all by a regular expression, tell the count in a toast, and take the text back with one Undo", async ({ page }) => {
  await renderMarkdown(page, "# Doc\n\nThe cat sat.\n\nA cot and a cut.\n");
  await settled(page);
  await page.locator("#editBtn").click();
  await page.keyboard.press("ControlOrMeta+f");
  await page.locator("#findRegex").click();
  await page.locator("#findInput").fill("c(.)t");
  await expect(page.locator("#findCount")).toHaveText("1 / 3");
  await page.locator("#replaceInput").fill("[$1]");
  await page.locator("#replaceAllBtn").click();
  await expect(toasts(page).last()).toHaveText("Replaced 3.");
  await expect(page.locator("#preview")).toContainText("A [o] and a [u].");
  await page.locator("#preview h1").click();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator("#preview")).toContainText("A cot and a cut.");
});

test("INV-128 (3) should also replace for every search that ends in time, up to the slowest one that does (review H1)", async ({ page }) => {
  await dropFile(page, { name: "a.py", text: "cat\n" });
  await expect(view(page)).toContainText("cat");
  await page.locator("#editBtn").click();
  await page.keyboard.press("ControlOrMeta+f");
  await page.locator("#findRegex").click();
  await page.locator("#replaceInput").fill("dog");
  const input = page.locator("textarea.code-edit-input");
  const count = page.locator("#findCount");
  let replaced = 0;
  // Why: One more "a" doubles the time, so on any machine one of these lengths needs between half the limit and the limit.
  for (let length = 16; length < 45; length++) {
    const rest = `\n${"a".repeat(length)}!\n`;
    await input.fill(`cat${rest}`);
    await page.locator("#findInput").fill("");
    await page.locator("#findInput").fill("cat|(a+)+$");
    await expect(count).toHaveText(/^(1|Stopped: too slow)/, { timeout: 10000 });
    if ((await count.textContent()).startsWith("Stopped")) break;
    await page.locator("#replaceAllBtn").click();
    await expect(input, `a line of ${length} characters`).toHaveValue(`dog${rest}`);
    // Why: The code editor tells a change at the typing pause, and until then the count is still the one of the text before.
    await expect(count).toHaveText("Down: search again");
    replaced++;
  }
  expect(replaced).toBeGreaterThan(0);
  await expect(count).toHaveText("Stopped: too slow");
});

// Why: The page's own worker script runs here without the page around it, so each length costs one run of the engine and not a file, a search and a replace.
test("INV-128 (2)(3) should end a replace with no places as a whole or not at all, at whatever length of a slow line the browser's engine gives up (review 3)", async ({ page, browserName }) => {
  await page.addInitScript(() => {
    const make = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob) => {
      window.__workerScript = blob;
      return make(blob);
    };
  });
  await page.goto("/");
  await libraryRan(page);
  await renderMarkdown(page, "# Doc\n\nThe cat sat.\n");
  await page.locator("#findBtn").click();
  await page.locator("#findRegex").click();
  await page.locator("#findInput").fill("c.t");
  await expect(page.locator("#findCount")).toHaveText("1 / 1");
  const ends = await page.evaluate(async () => {
    const LIMIT_MS = 2000; // Spec: INV-128 (2).
    const run = (text, template) =>
      new Promise((resolve) => {
        const url = URL.createObjectURL(window.__workerScript);
        const worker = new Worker(url);
        let timer = 0;
        const end = (how) => {
          clearTimeout(timer);
          worker.terminate();
          URL.revokeObjectURL(url);
          resolve(how);
        };
        worker.onerror = () => end("no worker");
        worker.onmessage = ({ data }) => {
          if (data.kind === "started") {
            timer = setTimeout(() => end("stopped"), LIMIT_MS);
            worker.postMessage({ kind: "replace", text, source: "x|(a+)+$", flags: "gim", template, starts: null });
          } else if (data.kind === "failed") end("failed");
          else {
            const whole = text.replaceAll("x", template === "y" ? "y" : "xy");
            end(data.value.text === whole && data.value.count === 10052 ? "whole" : `IN PART, ${data.value.count} told`);
          }
        };
      });
    const ends = [];
    for (let n = 10; n <= 32; n++) {
      const text = `${"x ".repeat(10050)}${"a".repeat(n)}! x x`;
      const [plain, expanded] = await Promise.all([run(text, "y"), run(text, "$&y")]);
      ends.push([n, plain, expanded]);
    }
    return ends;
  });
  console.log(browserName, "a replace with no places, by the length of the slow line:", JSON.stringify(ends));
  expect(ends[0]).toEqual([10, "whole", "whole"]);
  expect(ends.filter(([, ...how]) => how.some((end) => !["whole", "failed", "stopped"].includes(end)))).toEqual([]);
});

// Why: The test keeps the worker's answer back and lets it go between two real keys, so "typed while it searches" does not depend on how fast the machine is.
test.describe("an answer that comes while the user types", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      const Real = window.Worker;
      window.__isHolding = false;
      window.__held = [];
      window.Worker = class extends Real {
        set onmessage(listener) {
          super.onmessage = (e) => {
            if (window.__isHolding && e.data.kind === "answered") window.__held.push(() => listener(e));
            else listener(e);
          };
        }
      };
      window.__release = () => {
        window.__isHolding = false;
        for (const give of window.__held.splice(0)) give();
      };
    });
    await page.goto("/");
    await libraryRan(page);
  });

  const hold = (page) => page.evaluate(() => (window.__isHolding = true));
  const held = (page) => expect.poll(() => page.evaluate(() => window.__held.length)).toBe(1);
  const release = (page) => page.evaluate(() => window.__release());
  const CODE = "KEEPME = 1\nlast = 2\n";

  /** Summary: The function shall open a code file for editing and start a regular expression search whose answer is kept back. */
  async function searchInEditor(page) {
    await dropFile(page, { name: "a.py", text: CODE });
    await expect(view(page)).toContainText("KEEPME");
    await page.locator("#editBtn").click();
    await page.keyboard.press("ControlOrMeta+f");
    await page.locator("#findRegex").click();
    await hold(page);
    await page.locator("#findInput").fill("KEEP\\w+");
    await held(page);
    const input = page.locator("textarea.code-edit-input");
    await input.click();
    await page.keyboard.press("ControlOrMeta+End");
    return input;
  }

  test("INV-128 (4) should select nothing and lose no typed or old character when the answer of a regular expression comes while the user types in the code editor (review C1)", async ({ page }) => {
    const input = await searchInEditor(page);
    await page.keyboard.type("typed");
    await release(page);
    await page.keyboard.type(" on");
    await expect(input).toHaveValue(`${CODE}typed on`);
  });

  test("INV-80 (4), INV-128 (4) should not select the match under the first key when the user went to the code editor before the answer and types after it (review C1)", async ({ page }) => {
    const input = await searchInEditor(page);
    await release(page);
    await expect(page.locator("#findCount")).toHaveText("1");
    await page.keyboard.type("typed");
    await expect(input).toHaveValue(`${CODE}typed`);
  });

  test("INV-128 (3)(4) should keep the Markdown block open, take every key into it, and replace nothing when the user types there while a search and a replace all work (review C1)", async ({ page }) => {
    await renderMarkdown(page, "# KEEPME\n\nFirst text.\n\nKEEPME too.\n");
    await settled(page);
    await page.locator("#editBtn").click();
    const block = page.locator("textarea.md-block-editor");
    const openBlock = async (text) => {
      await page.locator("#preview p", { hasText: text }).click();
      await expect(block).toBeFocused();
      await page.keyboard.press("End");
    };
    await page.keyboard.press("ControlOrMeta+f");
    await page.locator("#findRegex").click();
    await hold(page);
    await page.locator("#findInput").fill("KEEP\\w+");
    await held(page);
    await openBlock("First text.");
    await page.keyboard.type(" one");
    await release(page);
    await page.keyboard.type(" two");
    await expect(block).toHaveValue("First text. one two");
    await page.keyboard.press("Escape");
    await page.locator("#findInput").click();
    await page.locator("#findInput").press("ArrowDown");
    await expect(page.locator("#findCount")).toHaveText("1 / 2");
    await page.locator("#replaceInput").fill("GONE");
    await hold(page);
    await page.locator("#replaceAllBtn").click();
    await held(page);
    await openBlock("First text.");
    await release(page);
    // Why: With the block closed under the keys, "c" would clear the document and "n" open a tab.
    await page.keyboard.type(" cn");
    await expect(block).toHaveValue("First text. one two cn");
    await expect(page.locator("#preview h1")).toHaveText("KEEPME");
  });

  test("INV-80 (4), INV-127 (1) should keep the mark of the current match when the colors come after a search (review H2)", async ({ page }) => {
    await hold(page);
    await dropFile(page, { name: "sum.js", text: ORDINARY_JS.slice(0, 30000) });
    await viewHasText(page, "the sum");
    await page.locator("#findBtn").click();
    await page.locator("#findInput").fill("the sum");
    await pageHas(page, () => document.querySelectorAll(".find-hit").length === 1);
    // Why: The answer is held back here, so this is the moment before the colors come.
    expect(await countOf(page, "#codeViewBody .hljs-keyword")).toBe(0);
    await release(page);
    await hasColors(page);
    // Why: The colors replace the text under the mark, and a mark that only comes back later would hide that they took it away.
    expect(await countOf(page, ".find-hit")).toBe(1);
    expect(await markedText(page)).toBe("the sum");
  });
});

test("INV-80 (4), INV-130 (6) should mark the current match again in a long line whose colors went away with a zoom and came back (WebKit; the others keep them) (review H3)", async ({ page, browserName }) => {
  const text = `${JSON.stringify(Array.from({ length: 900 }, (_, i) => ({ id: i, name: `item ${i}`, on: true })))}\n`;
  await dropFile(page, { name: "one.json", text });
  await expect(view(page)).toContainText("item 5");
  await page.locator("#editBtn").click();
  await page.keyboard.press("ControlOrMeta+f");
  await page.locator("#findInput").fill('item 5"');
  await expect(page.locator("#findCount")).toHaveText("1 / 1");
  await expect.poll(() => markedText(page)).toBe('item 5"');
  for (const zoom of ["1.25", "1"]) {
    await page.evaluate((value) => {
      document.documentElement.style.zoom = value;
      dispatchEvent(new Event("resize"));
    }, zoom);
    await page.waitForTimeout(500); // Why: The editor checks the view 200 ms after the last resize, and nothing tells that it did.
    const editor = page.locator("#codeEditBody");
    if (zoom === "1") await expect(editor).not.toHaveClass(/\bcode-edit-plain\b/);
    else if (browserName === "webkit") await expect(editor).toHaveClass(/\bcode-edit-plain\b/);
  }
  await expect.poll(() => markedText(page)).toBe('item 5"');
});

// Why: The match is in the middle of a line of about 40,000 characters, so the element that holds it can be wider than the window.
test.describe("a match far along a very long line", () => {
  const words = `${"lorem ipsum dolor ".repeat(1700)}needle ${"sit amet elit ".repeat(700)}`;
  const json = `${JSON.stringify({ a: Array.from({ length: 900 }, (_, i) => ({ id: i, name: i === 700 ? "needle" : `item number ${i}`, on: true })) })}\n`;

  /** Summary: The function shall return the text of the current match when its whole width is within the window (and the box that scrolls it), else where it is. */
  const shownMatch = (page) =>
    page.evaluate(() => {
      const range = [...(CSS.highlights?.get("grsmd-find-current") ?? [])][0];
      if (!range) return "no mark";
      const { left, right } = range.getBoundingClientRect();
      const box = range.startContainer.parentElement.closest("pre")?.getBoundingClientRect();
      const from = Math.max(0, box?.left ?? 0);
      const to = Math.min(document.documentElement.clientWidth, box?.right ?? Infinity);
      return right > left && left >= from && right <= to ? range.toString() : `outside: ${Math.round(left)} to ${Math.round(right)} of ${Math.round(from)} to ${Math.round(to)}`;
    });

  for (const [name, text] of [["long.json", json], ["long.txt", `${words}\n`]]) {
    for (const isEditing of [false, true]) {
      test(`INV-80 (4) should bring the match into the window for ${name} ${isEditing ? "in the code editor" : "in the code view"}`, async ({ page }) => {
        await dropFile(page, { name, text });
        await expect(view(page)).toContainText("needle");
        if (isEditing) {
          await page.locator("#editBtn").click();
          await expect(page.locator("#codeEditBody")).toBeVisible();
        }
        await page.locator("#findBtn").click();
        await page.locator("#findInput").fill("needle");
        await expect(page.locator("#findCount")).toHaveText("1 / 1");
        await expect.poll(() => shownMatch(page)).toBe("needle");
      });
    }
  }

  test("INV-80 (4) should bring the match into the box of a Markdown code block that scrolls sideways", async ({ page }) => {
    await renderMarkdown(page, `# Doc\n\n\`\`\`text\n${words}\n\`\`\`\n`);
    await settled(page);
    await page.locator("#findBtn").click();
    await page.locator("#findInput").fill("needle");
    await expect(page.locator("#findCount")).toHaveText("1 / 1");
    await expect.poll(() => shownMatch(page)).toBe("needle");
  });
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

  test("INV-127 (2), INV-128 (2) should show long code plain and say so at once, color short code, say that a regular expression cannot run, and find a plain word", async ({ page }) => {
    await dropFile(page, { name: "prose.cs", text: SLOW_CS });
    await toastsAre(page, ["Colors are off: this browser can't color large files."]);
    await viewHasText(page, "the quick brown fox");
    await dropFile(page, { name: "a.js", text: "const cat = 1;\n" });
    await expect(view(page).locator(".hljs-keyword")).toHaveText("const");
    await page.locator("#findBtn").click();
    await page.locator("#findInput").fill("cat");
    await expect(page.locator("#findCount")).toHaveText("1 / 1");
    await page.locator("#findRegex").click();
    await expect(page.locator("#findCount")).toHaveText("Regex not available");
  });

  test("INV-130 (5) should show no second toast that colors are off at [Edit] for code over 48 KB whose coloring the view gave up with a toast", async ({ page }) => {
    await page.addInitScript(() => {
      if (window !== top) return; // Why: The hidden frame of the diagrams runs this script too and has no toasts.
      window.__toasts = [];
      addEventListener("DOMContentLoaded", () =>
        new MutationObserver((records) => {
          for (const { addedNodes } of records) for (const node of addedNodes) window.__toasts.push(node.textContent);
        }).observe(document.getElementById("toastContainer"), { childList: true }),
      );
    });
    await page.goto("/");
    await libraryRan(page);
    const message = "Colors are off: this browser can't color large files.";
    await dropFile(page, { name: "a.js", text: "const a = 1;\n".repeat(5000) });
    await toastsAre(page, [message]);
    await page.locator("#editBtn").click();
    await editorIsOpen(page);
    await page.waitForTimeout(400); // Why: The editor tells at the start and at a typing pause (200 ms), and nothing tells that neither came.
    expect(await page.evaluate(() => window.__toasts)).toEqual([message]);
  });
});

test.describe("a page opened from disk", () => {
  // Why: The launcher opens its temporary copy the same way (INV-104), so this covers both.
  test("INV-129, INV-128 should run the worker from a file: page too", async ({ page }) => {
    const file = pathToFileURL(join(process.cwd(), "output", "e2e", "index.html")).href;
    const html = readFileSync(join(process.cwd(), "output", "e2e", "index.html"), "utf8");
    expect(html).toContain("worker-src blob:");
    await page.route(file, (route) => route.continue()); // Why: A page route wins over the guard of the fixtures, for this one file only.
    await page.route((url) => url.protocol === "blob:", (route) => route.continue()); // Why: WebKit routes the load of a worker too, whose blob URL has no origin in a page from disk; a blob never leaves the browser.
    await page.goto(file);
    await libraryRan(page);
    await dropFile(page, { name: "sum.js", text: ORDINARY_JS });
    await hasColors(page);
    await page.locator("#findBtn").click();
    await page.locator("#findRegex").click();
    await page.locator("#findInput").fill("retur[n]");
    await countIs(page, "1 / 3600");
  });
});
