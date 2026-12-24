import { test, expect } from "./fixtures.js";

// Spec: SC-15, INV-125 (4).

test("INV-125 (4) should open [New Tab] with no way back to this tab, and in Chromium keep this tab going while the new one is busy", async ({ page, context, browserName }) => {
  await page.goto("/");
  const opened = context.waitForEvent("page");
  await page.locator("#newTabBtn").click();
  const other = await opened;
  await other.waitForLoadState();
  expect(other.url()).toBe(page.url());
  expect(await other.evaluate(() => window.opener)).toBeNull(); // Why: The browser sets it before the page loads, so one read is enough.
  if (browserName !== "chromium") return; // Why: The Firefox and WebKit of Playwright run both tabs in one process with noopener too (measured 2026-12-24).
  const BUSY_MS = 2000;
  await page.evaluate(() => {
    window.__longestPause = 0;
    let last = performance.now();
    setInterval(() => {
      const now = performance.now();
      window.__longestPause = Math.max(window.__longestPause, now - last);
      last = now;
    }, 20);
  });
  await other.evaluate((ms) => {
    const end = performance.now() + ms;
    while (performance.now() < end);
  }, BUSY_MS);
  // Why: The other tab was busy the whole time, so one read of the longest pause is enough.
  expect(await page.evaluate(() => window.__longestPause)).toBeLessThan(BUSY_MS / 2);
});
