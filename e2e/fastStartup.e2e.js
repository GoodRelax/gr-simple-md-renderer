import { test, expect, dropFile, fireClipboardEvent, renderMarkdown, BLOCKED_LOAD, discardShownText } from "./fixtures.js";
import { pausedServer, BEFORE_CORE, BEFORE_LIBRARIES } from "./pausedServer.js";
import { CONFIG } from "../src/js/config.ts";

const PLANTUML_ORIGIN = new URL(CONFIG.plantuml.serverUrl).origin;

// Spec: INV-81, 5.17.
// Why: The page before the libraries (or the core) arrive comes from a server that stops there (pausedServer.js), which works in every browser; network throttling (CDP, Chromium) serves the timing only.
// Why: The page's own CSP stays in force, and the fixtures fail a test on any CSP violation or console error.

const RICH = [
  "# Fast $a+b$",
  "",
  "Inline $x^2$ math.",
  "",
  "```js",
  "const answer = 42;",
  "```",
  "",
  "```mermaid",
  "flowchart LR",
  "  A --> B",
  "```",
  "",
].join("\n");

const MBPS = 1e6 / 8; // Why: These are the bytes per second in one Mbps.

/** Summary: The function shall throttle the network of the page with Chromium's DevTools, with the cache off as at a first visit unless cache is true. */
async function throttle(page, mbps, latency, { cache = false } = {}) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: !cache });
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency,
    downloadThroughput: mbps * MBPS,
    uploadThroughput: mbps * MBPS,
  });
  return cdp;
}

const markAt = (page, name) =>
  page.evaluate((n) => performance.getEntriesByName(n)[0]?.startTime ?? null, name);

test("INV-81 (2) should run every library once the page is idle, with no CSP violation (owner ruling 2026-10-25)", async ({ page }) => {
  await page.goto("/");
  await expect
    .poll(() => page.evaluate(() => performance.getEntriesByType("mark").filter((m) => m.name.startsWith("grsmd-ran-")).map((m) => m.name)), { timeout: 15000 })
    .toEqual(["grsmd-ran-mermaid", "grsmd-ran-hljs", "grsmd-ran-katex", "grsmd-ran-plantuml"]);
  // Spec: INV-81 (2), INV-115 (2).
  // Why: A library that has run leaves no data block, and the spelling dictionary does not run early, so its block is the only one left.
  await expect(page.locator('script[type="text/plain"]')).toHaveCount(1);
  await expect(page.locator('script[type="text/plain"]')).toHaveAttribute("id", "grsmd-lib-spell");
  const core = await markAt(page, "grsmd-core-ready");
  const mermaid = await markAt(page, "grsmd-arrived-mermaid");
  expect(core).toBeLessThan(mermaid);
});

/** Summary: The function shall open the page from a server that stops before `cut`, and resolve when the receiver has run, and the core too unless the cut is before it. */
async function openPaused(page, extraOrigins, cut) {
  const server = await pausedServer(cut);
  extraOrigins.allow(server.origin); // Why: Only this test's own loopback server is let through.
  await page.goto(server.url, { waitUntil: "commit" });
  if (cut === BEFORE_CORE) await page.waitForFunction(() => window.__grsmdBoot && document.getElementById("editor"));
  else await page.waitForFunction(() => performance.getEntriesByName("grsmd-core-ready").length > 0);
  return server;
}

test("INV-81 (3) should show TeX, plain code and a Loading box before the libraries arrive, and draw all when they arrive (PRT-AE05)", async ({ page, extraOrigins }) => {
  test.setTimeout(60000);
  const server = await openPaused(page, extraOrigins, BEFORE_LIBRARIES);
  try {
    // Why: The server holds the libraries back, so this moment is the one that the next checks need.
    expect(await markAt(page, "grsmd-arrived-mermaid")).toBeNull();
    await renderMarkdown(page, RICH);
    const preview = page.locator("#preview");
    // Spec: INV-77.
    // Why: The Index lists the math of the heading as TeX now, as it will after KaTeX.
    // Why: The panel also holds the pager (INV-144), so the entries of the list are read.
    const entries = page.locator("#indexPanel .index-entry:visible");
    await page.locator("#indexBtn").click();
    await expect(entries).toHaveText(["Fast a+b"]);
    // Spec: INV-144 (1).
    // Why: From the full list the button goes to Current, and then closes the Index.
    await page.locator("#indexBtn").click();
    await page.locator("#indexBtn").click();
    await expect(page.locator("#indexPanel")).toBeHidden();
    // Why: The hit is in the heading's block, which is drawn again when KaTeX comes.
    await page.keyboard.press("f");
    await page.locator("#findInput").fill("Fast");
    await page.locator("#findNext").click();
    await expect(preview.locator(".find-hit")).toContainText("Fast");
    await expect(preview.locator(".mermaid.mermaid-loading")).toHaveText("Loading diagram...");
    await expect(preview.locator(".math-pending").first()).toBeVisible();
    await expect(preview.locator(".math-pending").first()).toHaveText("$a+b$");
    await expect(preview.locator(".katex")).toHaveCount(0);
    await expect(preview.locator("code .hljs-keyword")).toHaveCount(0);
    server.resume();
    await expect(preview.locator(".mermaid svg")).toHaveCount(1, { timeout: 30000 });
    await expect(preview.locator(".katex")).toHaveCount(2, { timeout: 30000 });
    await expect(preview.locator("code .hljs-keyword").first()).toBeVisible({ timeout: 30000 });
    await expect(preview.locator(".math-pending, .mermaid-loading")).toHaveCount(0);
    // Spec: INV-80 (3-n).
    // Why: The block of the hit was drawn again with the same text, so its mark is put back without a move.
    await expect(preview.locator(".find-hit")).toContainText("Fast");
    await page.locator("#findNext").click();
    await expect(preview.locator(".find-hit")).toContainText("Fast");
    await page.locator("#findClose").click();
    await page.locator("#indexBtn").click();
    await expect(page.locator("#indexPanel .index-entry:visible")).toHaveText(["Fast a+b"]);
  } finally {
    await server.close();
  }
});

test("INV-81 (5) should never run a document's element with a library's data id, nor let it stand in for the library (review C1)", async ({ page, extraOrigins }) => {
  test.setTimeout(60000);
  const server = await openPaused(page, extraOrigins, BEFORE_LIBRARIES);
  try {
    // Why: The server holds the libraries back, so this moment is the one that the next checks need.
    expect(await markAt(page, "grsmd-arrived-katex")).toBeNull();
    await renderMarkdown(
      page,
      [
        'Math $x^2$ here. <span id="grsmd-lib-katex">__grsmdBoot.arrive("hljs")</span>',
        "",
        '<b id="GRSMD-lib-mermaid">alert(1)</b>',
        "",
        "```mermaid",
        "flowchart LR",
        "  A --> B",
        "```",
        "",
      ].join("\n"),
    );
    const preview = page.locator("#preview");
    await expect(preview.locator(".math-pending")).toHaveCount(1);
    // Why: The sanitizer drops the ids before the page has them, and a later read would hide an id that stood in the page for a while.
    expect(await preview.evaluate((p) => [...p.querySelectorAll("[id]")].filter((e) => /^grsmd-/i.test(e.id)).length)).toBe(0);
    await expect(preview).toContainText('__grsmdBoot.arrive("hljs")');
    server.resume();
    await expect(preview.locator(".katex")).toHaveCount(1, { timeout: 30000 });
    await expect(preview.locator(".mermaid svg")).toHaveCount(1, { timeout: 30000 });
    await expect(preview).toContainText("alert(1)");
    // Why: The number of arrivals only grows, and a second one would come from the document's text.
    expect(await page.evaluate(() => performance.getEntriesByName("grsmd-arrived-hljs").length)).toBe(1);
  } finally {
    await server.close();
  }
});

test("INV-81 (4) should not leave the page for a file dropped before the core runs, and open the file when the core runs (PRT-AE06)", async ({ page, extraOrigins }) => {
  test.setTimeout(60000);
  const server = await openPaused(page, extraOrigins, BEFORE_CORE);
  try {
    // Why: The server holds the core back, so this moment is the one that the drop needs.
    expect(await markAt(page, "grsmd-core-ready")).toBeNull();
    const prevented = await page.evaluate(() => {
      const dt = new DataTransfer();
      dt.items.add(new File(["# Dropped early\n\nText.\n"], "early.md", { type: "text/markdown" }));
      const event = (type) => {
        const e = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(e, "dataTransfer", { value: dt });
        document.body.dispatchEvent(e);
        return e.defaultPrevented;
      };
      return event("dragover") && event("drop");
    });
    expect(prevented).toBe(true);
    server.resume();
    await expect(page.locator("#preview h1")).toHaveText("Dropped early", { timeout: 30000 });
    await expect(page.locator("body")).toHaveClass(/\bview-markdown\b/);
  } finally {
    await server.close();
  }
});

test("INV-81 (4) should keep a text pasted before the core runs, and open it when the core runs (PRT-AE06)", async ({ page, extraOrigins }) => {
  test.setTimeout(60000);
  const server = await openPaused(page, extraOrigins, BEFORE_CORE);
  try {
    // Why: The server holds the core back, so this moment is the one that the paste needs.
    expect(await markAt(page, "grsmd-core-ready")).toBeNull();
    const paste = await fireClipboardEvent(page.locator("body"), "paste", { "text/plain": "# Pasted early\n\nText.\n" });
    expect(paste.prevented).toBe(true);
    server.resume();
    await expect(page.locator("#preview h1")).toHaveText("Pasted early", { timeout: 30000 });
    await expect(page.locator("body")).toHaveClass(/\bview-markdown\b/);
  } finally {
    await server.close();
  }
});

// Why: insertText sends two inputs for each line, and 100 pieces of work are the most of one turn, which pageProblems would tell of.
const HUNDRED_LINES = `${Array.from({ length: 100 }, (_, i) => `${i}\t<b>&amp;  x `).join("\n")}${"\n".repeat(150)}`;
const MANY_LINES = `${Array.from({ length: 1000 }, (_, i) => `${i} <b>&amp;  x`).join("\n")}\n\n`;
for (const [what, where, hasFocus, pasted] of [["a text", "#editor", true, "# Pasted"], ["a text", "the page", false, "# Pasted"], ["100 lines and 150 empty ones", "#editor", true, HUNDRED_LINES], ["1,000 lines", "#editor", true, MANY_LINES], ["a text with NUL characters", "#editor", true, "# Pa\0sted\n\0"], ["a text that ends with a line separator", "#editor", true, "# Pasted\u2028"], ["a text that ends with a paragraph separator", "#editor", true, "# Pasted\n\u2029"]]) {
  const added = pasted.replaceAll("\0", "\ufffd");
  test(`INV-81 (4) should let Undo and Redo of the browser go through ${what} pasted before the core runs, with no letter twice, while ${where} has the focus`, async ({ page, extraOrigins }) => {
    test.setTimeout(60000);
    const server = await openPaused(page, extraOrigins, BEFORE_CORE);
    const editor = page.locator("#editor");
    try {
      await fireClipboardEvent(page.locator("body"), "paste", { "text/plain": pasted });
      await editor.focus(); // Why: A click waits for frames, which WebKit does not draw while the page is held back.
      await page.keyboard.type("typed");
      if (!hasFocus) await editor.blur();
      server.resume();
      await expect(editor).toHaveValue(`typed\n${added}`, { timeout: 30000 });
      await expect.poll(() => editor.evaluate((element) => document.activeElement === element)).toBe(hasFocus);
      await editor.focus();
      await page.keyboard.type("X");
      await expect(editor).toHaveValue(`typedX\n${added}`);
      const seen = [];
      for (const key of [...Array(9).fill("ControlOrMeta+z"), ...Array(9).fill("ControlOrMeta+Shift+z")]) {
        await page.keyboard.press(key);
        seen.push(await editor.inputValue());
      }
      const steps = JSON.stringify(seen.map((text) => [text.length, text.slice(0, 20)]));
      expect([seen[8], seen.at(-1)], steps).toEqual(["", `typedX\n${added}`]);
      expect(seen.filter((text) => text !== `typedX\n${added}` && !`typed\n${added}`.startsWith(text)), steps).toEqual([]);
    } finally {
      await server.close();
    }
  });
}

test("INV-81 (4) should put 20,000 lines pasted before the core runs behind a typed letter, with the page still in use", async ({ page, extraOrigins }) => {
  test.setTimeout(60000);
  const pasted = Array.from({ length: 20000 }, (_, i) => `line ${i} ${"word ".repeat(8)}`).join("\n");
  const server = await openPaused(page, extraOrigins, BEFORE_CORE);
  const editor = page.locator("#editor");
  try {
    await fireClipboardEvent(page.locator("body"), "paste", { "text/plain": pasted });
    await editor.focus();
    await page.keyboard.type("t");
    server.resume();
    // Why: insertText alone holds Chromium and WebKit for more than a minute here.
    await expect.poll(() => editor.evaluate((element) => element.value.length), { timeout: 20000 }).toBe(pasted.length + 2);
    await expect(editor).toHaveValue(`t\n${pasted}`);
    await page.keyboard.type("X");
    await expect.poll(() => editor.evaluate((element) => element.value.slice(0, 7))).toBe("tX\nline");
  } finally {
    await server.close();
  }
});

test.describe("PlantUML and the late KaTeX (review N1, owner ruling AQ7)", () => {
  // Why: The fixtures abort and record every request to the PlantUML server, so none reaches it, and a blocked image shows its error in the console.
  test.use({ allowExternalRequests: true, allowPageProblems: { texts: [BLOCKED_LOAD] } });

  const plantumlRequests = (externalRequests) => [...new Set(externalRequests.filter((url) => new URL(url).origin === PLANTUML_ORIGIN))];
  // Why: Nothing tells that no further dialog comes and no further request goes out.
  const quietPassed = (page) => page.waitForTimeout(500);

  test("INV-81 (3), INV-23, INV-02 should never send a diagram that a commit added when KaTeX arrives later, and send the full render's one after one dialog once the libraries are settled (answering)", async ({ page, extraOrigins, externalRequests }) => {
    test.setTimeout(60000);
    const dialogs = [];
    page.on("dialog", (dialog) => {
      dialogs.push(dialog.message());
      dialog.accept();
    });
    const server = await openPaused(page, extraOrigins, BEFORE_LIBRARIES);
    try {
      await renderMarkdown(page, "```plantuml\n@startuml\nA -> B\n@enduml\n```\n\n- $x$\n");
      const preview = page.locator("#preview");
      await expect(preview.locator(".plantuml-loading")).toHaveCount(1); // Why: The diagram is held back while the libraries are on their way.
      await page.locator("#editBtn").click();
      await page.locator("#preview > .md-block", { hasText: "$x$" }).click();
      const editor = page.locator("textarea.md-block-editor");
      await expect(editor).toBeVisible();
      await editor.evaluate((el) => {
        el.value = "- $x$\n\n  ```plantuml\n  @startuml\n  SECRET -> D\n  @enduml\n  ```";
        el.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await page.keyboard.press("Escape"); // Why: Esc commits, and the new diagram then waits for [Render] (INV-23).
      await expect(preview.locator(".plantuml-loading")).toHaveCount(2);
      expect(dialogs).toEqual([]);
      server.resume();
      await expect(preview.locator(".katex")).toHaveCount(1, { timeout: 30000 });
      await expect.poll(() => plantumlRequests(externalRequests).length, { timeout: 30000 }).toBe(1);
      await expect(preview.locator(".plantuml-pending")).toHaveCount(1);
      await quietPassed(page);
      expect(plantumlRequests(externalRequests)).toHaveLength(1); // Why: Only A -> B of the full render may go out.
      expect(dialogs).toHaveLength(1);
      // Why: Every request that the fixtures stopped on its way out must have been for the PlantUML server, and for no other host.
      expect(externalRequests.filter((url) => new URL(url).origin !== PLANTUML_ORIGIN)).toEqual([]);
    } finally {
      await server.close();
    }
  });

  test("AT-LSM-17 (INV-02, INV-81 (3)) should open no PlantUML dialog and send no request before the libraries are settled, and then send the diagrams after one dialog (answering)", async ({ page, extraOrigins, externalRequests }) => {
    test.setTimeout(60000);
    const dialogs = [];
    page.on("dialog", (dialog) => {
      dialogs.push(dialog.message());
      dialog.accept();
    });
    const server = await openPaused(page, extraOrigins, BEFORE_LIBRARIES);
    try {
      await renderMarkdown(page, "# Diagrams\n\n```plantuml\n@startuml\nA -> B\n@enduml\n```\n\n```plantuml\n@startuml\nC -> D\n@enduml\n```\n");
      const preview = page.locator("#preview");
      await expect(preview.locator(".plantuml-loading")).toHaveCount(2);
      await expect(preview.locator(".plantuml-loading").first()).toHaveText(CONFIG.messages.diagram.loading);
      // Why: The render queue does not wait for the libraries, so a theme switch draws while they are on their way.
      await page.locator("#renderDark").click();
      await expect(page.locator("body")).toHaveClass(/\bdark\b/);
      await expect(preview.locator(".plantuml-loading")).toHaveCount(2);
      await quietPassed(page);
      expect(dialogs).toEqual([]);
      expect(plantumlRequests(externalRequests)).toEqual([]);
      server.resume();
      await expect.poll(() => dialogs.length, { timeout: 30000 }).toBe(1);
      expect(dialogs[0]).toBe(CONFIG.messages.plantuml.consent);
      await expect.poll(() => plantumlRequests(externalRequests).length, { timeout: 30000 }).toBe(2);
      await expect(preview.locator(".plantuml-loading")).toHaveCount(0);
      await quietPassed(page);
      expect(dialogs).toHaveLength(1);
      // Why: The number of runs only grows, so a second run would stand here by now.
      expect(await page.evaluate(() => performance.getEntriesByName("grsmd-ran-plantuml").length)).toBe(1);
    } finally {
      await server.close();
    }
  });
});

/**
 * Summary: The function shall give a dropped file a handle whose text is window.__e2eFileText once the test has set it, as when another app writes the file.
 * Why: [Reload] reads the file again through its handle, and no test can drop a real one.
 */
function fileFromDisk() {
  DataTransferItem.prototype.getAsFileSystemHandle = async function () {
    const file = this.getAsFile();
    const granted = async () => "granted";
    return { kind: "file", name: file.name, queryPermission: granted, requestPermission: granted, getFile: async () => new File([window.__e2eFileText ?? file], file.name) };
  };
}

test("INV-81 (3) should render math, code and Mermaid as before once the libraries are in (theme switch and Reload included)", async ({ page }) => {
  await page.addInitScript(fileFromDisk);
  discardShownText(page);
  await page.goto("/");
  await renderMarkdown(page, RICH);
  const preview = page.locator("#preview");
  await expect(preview.locator(".mermaid svg")).toHaveCount(1);
  await expect(preview.locator(".katex")).toHaveCount(2);
  await expect(preview.locator("code .hljs-keyword").first()).toBeVisible();
  await page.locator("#renderDark").click();
  await expect(page.locator("body")).toHaveClass(/\bdark\b/);
  await expect(preview.locator(".mermaid svg")).toHaveCount(1);
  await expect(preview.locator(".katex")).toHaveCount(2);
  await expect(preview.locator(".math-pending, .mermaid-loading")).toHaveCount(0);

  await dropFile(page, { name: "fast.md", text: RICH, type: "text/markdown" });
  await expect(preview.locator("h1")).toContainText("Fast");
  await page.evaluate((text) => (window.__e2eFileText = text), RICH.replace("# Fast", "# Again"));
  await page.locator("#reloadBtn").click();
  await expect(preview.locator("h1")).toContainText("Again");
  await expect(preview.locator(".mermaid svg")).toHaveCount(1);
  await expect(preview.locator(".katex")).toHaveCount(2);
  await expect(preview.locator("code .hljs-keyword").first()).toBeVisible();
  await expect(preview.locator(".math-pending, .mermaid-loading")).toHaveCount(0);
});

// Why: Timing depends on the machine and the network model, so this test runs only with GRSMD_PERF=1.
// Why: The page is usable from the core's mark on, because a drop or a paste is handled from then on (goal of the owner, 2026-10-21).
const USABLE_BUDGET_MS = 1000;
test("INV-81 (performance), PRT-AE04, PRT-AE07 should become usable within 1 s on 4 Mbps / RTT 100 ms, at a first visit and in a new tab (4x slower CPU)", async ({ page, browserName, context }) => {
  test.skip(browserName !== "chromium", "measured in Chrome (CDP throttling)");
  test.skip(process.env.GRSMD_PERF !== "1", "timing: GRSMD_PERF=1 only");
  test.setTimeout(120000);
  const cold = [];
  for (let i = 0; i < 3; i++) {
    const p = i === 0 ? page : await context.newPage();
    await throttle(p, 4, 100);
    await p.goto("/", { waitUntil: "commit" });
    await p.waitForFunction(() => performance.getEntriesByName("grsmd-core-ready").length > 0, null, { timeout: 30000 });
    cold.push(await markAt(p, "grsmd-core-ready"));
    await p.waitForLoadState("load");
    if (p !== page) await p.close();
  }
  // Why: A new tab finds the file in the HTTP cache (revalidated).
  const warm = [];
  for (let i = 0; i < 3; i++) {
    const p = await context.newPage();
    const cdp = await throttle(p, 4, 100, { cache: true });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await p.goto("/", { waitUntil: "commit" });
    await p.waitForFunction(() => performance.getEntriesByName("grsmd-core-ready").length > 0, null, { timeout: 30000 });
    warm.push(await markAt(p, "grsmd-core-ready"));
    await p.close();
  }
  const median = (xs) => [...xs].sort((a, b) => a - b)[1];
  console.log(`usable_ms cold=${cold.map(Math.round).join(",")} (median ${Math.round(median(cold))}) newtab_cpu4=${warm.map(Math.round).join(",")} (median ${Math.round(median(warm))})`);
  expect(median(cold)).toBeLessThan(USABLE_BUDGET_MS);
  expect(median(warm)).toBeLessThan(USABLE_BUDGET_MS);
});
