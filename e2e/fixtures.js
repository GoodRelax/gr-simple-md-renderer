import { setTimeout as pause } from "node:timers/promises";
import { test as base, expect } from "@playwright/test";

const FRAME_CHECK_MS = 4000;
const FRAME_LIMIT_MS = 2000;

/**
 * Summary: The function shall tell whether the page gets the next frame within FRAME_LIMIT_MS, or give null when the page tells nothing (its scripts do not run, a dialog stands, or it is gone).
 * @param {import("@playwright/test").Page} page
 * @returns {Promise<boolean | null>}
 */
function getsFrame(page) {
  const told = page.evaluate(
    (limit) =>
      new Promise((resolve) => {
        requestAnimationFrame(() => resolve(true));
        setTimeout(() => resolve(false), limit);
      }),
    FRAME_LIMIT_MS,
  );
  return Promise.race([told.catch(() => null), pause(FRAME_LIMIT_MS * 2, null, { ref: false })]);
}

/**
 * Why: Both guards are automatic: they run for every test, named in its arguments or not, and stand before any beforeEach hook.
 * Why: externalRequests aborts every request whose origin is not the local test server inside the browser and records it, so nothing reaches a real host; the list must be empty at teardown.
 * Why: extraOrigins is the one narrow opening in that guard: a test that serves the page from its own loopback server (pausedServer.js) lets that origin through; any other origin than "http://127.0.0.1:<port>" throws, and the list is new for each test.
 * Why: pageProblems records the console errors, uncaught errors and CSP violations of every page of the test's context; at teardown the list may hold only what allowPageProblems lists.
 * Why: A test that causes an error lists the patterns of its texts, as in test.use({ allowPageProblems: { texts: [/^console\.error: Saving document \d+ failed:/] } }), so that any other error still fails it.
 * Why: A test that checks the guard of the requests itself opts out with test.use({ allowExternalRequests: true }) and checks the list on its own.
 */
// Why: On a busy machine Playwright's WebKit on Windows can stop the frames of a page while its timers go on, for 13 s and more, and a click then waits for "stable" until the test ends. A page without any script of the app does so too (measured 2026-12-26: RVF-228).
// Why: framesWatched starts nothing again and forgives nothing. It notes in the report that the frames stopped while the page's scripts ran, so that such a failure can be told from a page that the app holds up, which gets no note.
export const test = base.extend({
  allowExternalRequests: [false, { option: true }],
  // Why: Playwright takes an option that is a list of two for a value with its settings, so the list stands in an object.
  allowPageProblems: [{ texts: [] }, { option: true }],
  extraOrigins: async ({}, use) => {
    const allowed = new Set();
    await use({
      allow(origin) {
        if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)) throw new Error(`only a loopback server of this test may be let through: ${origin}`);
        allowed.add(origin);
      },
      has: (origin) => allowed.has(origin),
    });
  },

  externalRequests: [
    async ({ context, baseURL, allowExternalRequests, extraOrigins }, use) => {
      const localOrigin = new URL(baseURL).origin;
      const blocked = [];
      await context.route("**/*", (route) => {
        const url = route.request().url();
        const origin = new URL(url).origin;
        if (origin === localOrigin || extraOrigins.has(origin)) return route.continue();
        blocked.push(url);
        return route.abort("blockedbyclient");
      });
      await use(blocked);
      if (!allowExternalRequests) expect(blocked, "requests to external hosts").toEqual([]);
    },
    { auto: true },
  ],

  framesWatched: [
    async ({ context, browserName }, use, testInfo) => {
      if (browserName !== "webkit") return use();
      let isOver = false;
      const watch = async (page) => {
        while (!isOver && !page.isClosed()) {
          await pause(FRAME_CHECK_MS, null, { ref: false });
          if (isOver || (await getsFrame(page)) !== false || isOver) continue;
          testInfo.annotations.push({ type: "frames stopped", description: `WebKit gave the page no frame for ${FRAME_LIMIT_MS} ms while its timers ran` });
          console.log(`webkit frames stopped while the page's timers ran: ${testInfo.title}`);
        }
      };
      context.on("page", (page) => void watch(page));
      await use();
      isOver = true;
    },
    { auto: true },
  ],

  pageProblems: [
    async ({ context, browserName, allowPageProblems }, use, testInfo) => {
      const problems = [];
      context.on("console", (msg) => {
        if (msg.type() === "error") problems.push(`console.error: ${msg.text()}`);
      });
      context.on("weberror", (webError) => problems.push(`pageerror: ${webError.error().message}`));
      await context.exposeFunction("__e2eReportCspViolation", (text) => problems.push(text));
      await context.addInitScript(() => {
        document.addEventListener("securitypolicyviolation", (e) => {
          window.__e2eReportCspViolation(`csp: ${e.violatedDirective} blocked ${e.blockedURI}`);
        });
      });
      await use(problems);
      // Why: WebKit can defer a resize notification to the next frame when a launch copy opens its document during startup. The launcher tests still check the displayed document and saved bytes.
      const isWebKitLaunch = browserName === "webkit" && /[\\/]launcher\.e2e\.js$/.test(testInfo.file);
      const isAllowed = (problem) =>
        (isWebKitLaunch && problem === "pageerror: ResizeObserver loop completed with undelivered notifications.") ||
        allowPageProblems.texts.some((pattern) => pattern.test(problem));
      expect(problems.filter((problem) => !isAllowed(problem)), "console errors, page errors, CSP violations").toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

// Why: Chromium writes each load that the guard of the requests aborts to the console; the other browsers write nothing.
export const BLOCKED_LOAD = /^console\.error: Failed to load resource: net::ERR_BLOCKED_BY_CLIENT\b/;

/**
 * Summary: The function shall drop one file onto the page as a file manager does, by a drop event on the document whose DataTransfer carries a File.
 * @param {import("@playwright/test").Page} page
 * @param {{name: string, text: string, type?: string}} file
 */
export async function dropFile(page, { name, text, type = "" }) {
  const dataTransfer = await page.evaluateHandle(
    ({ name, text, type }) => {
      const dt = new DataTransfer();
      dt.items.add(new File([text], name, { type, lastModified: Date.now() }));
      return dt;
    },
    { name, text, type },
  );
  await page.dispatchEvent("#preview", "dragover", { dataTransfer });
  await page.dispatchEvent("#preview", "drop", { dataTransfer });
}

/**
 * Summary: The function shall fire a paste or a copy on an element, as the browser does, and return what the app did with it.
 * Why: Firefox gives an event that a script makes an empty clipboardData of its own, so there the event gets the data as its own property; a real Ctrl+V and a real copy carry their data there (measured 2026-12-20).
 * @param {import("@playwright/test").Locator} target
 * @param {"paste" | "copy"} type
 * @param {Record<string, string>} [data] the pasted data by MIME type
 * @returns {Promise<{prevented: boolean, text: string}>} text: the text/plain the event holds afterwards
 */
export function fireClipboardEvent(target, type, data = {}) {
  return target.evaluate(
    (element, { type, data }) => {
      const transfer = new DataTransfer();
      for (const [mime, value] of Object.entries(data)) transfer.setData(mime, value);
      const event = new ClipboardEvent(type, { bubbles: true, cancelable: true, clipboardData: transfer });
      if (event.clipboardData !== transfer) Object.defineProperty(event, "clipboardData", { value: transfer });
      element.dispatchEvent(event);
      return { prevented: event.defaultPrevented, text: transfer.getData("text/plain") };
    },
    { type, data },
  );
}

const PHONE_LAYOUT_WIDTH = 980;

/**
 * Summary: The function shall return the test.use options of a touch device of this screen size.
 * Why: The page has no viewport meta, so a phone and an iPad lay it out 980 px wide and show it scaled, as Chromium's and WebKit's emulations do; Firefox's lays a 390 px screen out 555 px wide (measured 2026-12-20), where the top bar does not fit, so it gets a screen of the layout's size and the same shape.
 * @param {{width: number, height: number}} screen CSS px
 */
export function touchDevice({ width, height }) {
  return {
    hasTouch: true,
    isMobile: true,
    viewport: async ({ browserName }, use) => {
      const scale = browserName === "firefox" ? PHONE_LAYOUT_WIDTH / width : 1;
      await use({ width: Math.round(width * scale), height: Math.round(height * scale) });
    },
  };
}

/**
 * Summary: The function shall press an element of a touchDevice page.
 * Why: In Firefox's phone emulation a click sends no pointer events, which the app's gestures read, and a tap sends them all; WebKit takes a tap in the scaled screen pixels, so the others keep the click.
 * @param {string} browserName
 * @param {import("@playwright/test").Locator} target
 * @param {{position?: {x: number, y: number}}} [options]
 */
export function pressOnTouchDevice(browserName, target, options) {
  return browserName === "firefox" ? target.tap(options) : target.click(options);
}

/**
 * Summary: The function shall tap an element of a touch page with a real touch, after which the browser itself makes the mouse events and the click.
 * Why: A page with no viewport meta is shown scaled on a phone, and WebKit takes the tap in the scaled screen pixels (the others in CSS pixels).
 * @param {import("@playwright/test").Page} page
 * @param {string} browserName
 * @param {import("@playwright/test").Locator} target
 * @param {{x: number, y: number}} [position] from the element's top left; its middle without one
 */
export async function tapOn(page, browserName, target, position) {
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  const scale = browserName === "webkit" ? await page.evaluate(() => window.visualViewport.scale) : 1;
  const { x, y } = position ?? { x: box.width / 2, y: box.height / 2 };
  await page.touchscreen.tap((box.x + x) * scale, (box.y + y) * scale);
}

/**
 * @param {import("@playwright/test").Page} page
 * @param {string} markdown
 */
export async function renderMarkdown(page, markdown) {
  // Why: locator.fill types a large document in pieces (about 6 s for 21 KB), which leaves the tests little room under load; one input event with the whole value is what a paste gives, and the app's handler is the same.
  await page.locator("#editor").evaluate((editor, text) => {
    editor.focus();
    editor.value = text;
    editor.dispatchEvent(new Event("input", { bubbles: true }));
  }, markdown);
  await page.locator("#renderLight").click();
  await expect(page.locator("body")).toHaveClass(/\bview-markdown\b/);
}

/**
 * Spec: INV-21 (19).
 * Summary: The function shall answer OK to the question before a text that no file holds is thrown away.
 * @param {import("@playwright/test").Page} page
 */
export function discardShownText(page) {
  page.on("dialog", (dialog) => dialog.accept());
}

/**
 * Spec: INV-52, INV-145.
 * Summary: The function shall open the Table Palette if needed and press Insert table.
 * @param {import("@playwright/test").Page} page
 */
export async function pressInsertTable(page) {
  const table = page.locator("#paletteTable");
  if ((await table.getAttribute("aria-expanded")) !== "true") await table.click();
  await page.locator("#paletteTableMenu").getByRole("button", { name: "Insert table", exact: true }).click();
}

/**
 * Spec: INV-116 (3).
 * Summary: The function shall press [Save as] in the palette and choose .md.
 * @param {import("@playwright/test").Page} page
 */
export async function saveAsMarkdown(page) {
  await page.locator("#paletteSaveAs").click();
  await page.locator("#paletteSaveAsMenu").getByRole("button", { name: ".md" }).click();
}

const WEBKIT_KEY_GAP_MS = 300;

/** Summary: The function shall leave WebKit the time that a person leaves before the next key. */
export async function pausedForKey(page) {
  if (page.context().browser()?.browserType().name() !== "webkit") return;
  // Why: WebKit on Windows shows a newly focused element late, and so puts the view back when a key moves the view some milliseconds after the focus; no event tells when that is over.
  await page.waitForTimeout(WEBKIT_KEY_GAP_MS);
}

/**
 * Summary: The function shall wait until nothing in the preview has changed for quietMs, and then one frame.
 * Why: A render puts the scroll back or restores its anchor when the DOM is stable (CONFIG.rendering.stabilityDebounce, 50 ms after the last change); a loaded machine only makes it later, where a fixed wait was too short.
 * @param {import("@playwright/test").Page} page
 * @param {number} [quietMs]
 */
export async function settled(page, quietMs = 300) {
  await page.evaluate(
    (quiet) =>
      new Promise((resolve) => {
        const preview = document.querySelector("#preview");
        let last = performance.now();
        const observer = new MutationObserver(() => (last = performance.now()));
        observer.observe(preview, { subtree: true, childList: true, attributes: true, characterData: true });
        const check = () => {
          if (performance.now() - last < quiet) return setTimeout(check, 50);
          observer.disconnect();
          resolve();
        };
        setTimeout(check, 50);
      }),
    quietMs,
  );
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0))));
}

/**
 * Spec: INV-132 (1).
 * Summary: The function shall wait until no diagram on screen waits to be drawn.
 * @param {import("@playwright/test").Page} page
 */
export async function diagramsOnScreenDrawn(page) {
  await expect(async () => {
    const left = await page.evaluate(
      () => [...document.querySelectorAll("#preview .mermaid-loading")].filter((box) => {
        const { top, bottom } = box.getBoundingClientRect();
        return bottom > 0 && top < innerHeight && box.checkVisibility();
      }).length,
    );
    expect(left).toBe(0);
  }).toPass();
}

/**
 * Spec: INV-132 (6).
 * Summary: The function shall have every diagram drawn, as before a print.
 * @param {import("@playwright/test").Page} page
 */
export async function drawAllDiagrams(page) {
  await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
  await expect(page.locator("#preview .mermaid-loading")).toHaveCount(0);
  await settled(page);
}

/**
 * Summary: The function shall run an action that renders the whole document again, and wait until that render has replaced the blocks and settled.
 * Why: The DOM before the render can meet a wait for the new theme class or for an element alone.
 * @param {import("@playwright/test").Page} page
 * @param {() => Promise<void>} action
 */
export async function afterFullRender(page, action) {
  await page.evaluate(() => {
    window.__e2eOldBlock = document.querySelector("#preview > .md-block");
  });
  await action();
  await page.waitForFunction(() => !window.__e2eOldBlock || !window.__e2eOldBlock.isConnected);
  await settled(page);
}
