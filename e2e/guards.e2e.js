import { test, expect } from "./fixtures.js";

// Spec: INV-01, INV-20, PRT-R01.
// Why: Each guard of fixtures.js must record what it is there to catch, so these tests opt out of the checks at the teardown and look at the lists themselves.

test.describe("guard check", () => {
  test.use({ allowExternalRequests: true, allowPageProblems: true });

  test("INV-20 should record a CSP violation in pageProblems (http: image)", async ({ page, pageProblems }) => {
    await page.goto("/");
    // Why: img-src allows https: but not http:, so the CSP blocks this load.
    await page.evaluate(() => {
      const img = document.createElement("img");
      img.src = "http://example.com/e2e-csp-check.png";
      document.body.appendChild(img);
    });
    await expect
      .poll(() => pageProblems.some((p) => p.startsWith("csp: img-src") && p.includes("http://example.com")))
      .toBe(true);
  });

  test("PRT-R01 should record console.error and uncaught errors in pageProblems", async ({ page, pageProblems }) => {
    await page.goto("/");
    await page.evaluate(() => {
      console.error("e2e-console-check");
      setTimeout(() => {
        throw new Error("e2e-pageerror-check");
      }, 0);
    });
    await expect.poll(() => pageProblems).toContain("console.error: e2e-console-check");
    await expect.poll(() => pageProblems.some((p) => p.includes("e2e-pageerror-check"))).toBe(true);
  });

  test("INV-01 should record an external request in externalRequests and abort it", async ({ page, externalRequests }) => {
    const failed = [];
    page.on("requestfailed", (request) => failed.push(request.url()));
    await page.goto("/");
    const url = "https://example.com/e2e-route-check.png";
    await page.evaluate((src) => {
      const img = document.createElement("img");
      img.src = src;
      document.body.appendChild(img);
    }, url);
    await expect.poll(() => externalRequests).toContain(url);
    await expect.poll(() => failed).toContain(url);
  });
});
