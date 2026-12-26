import { test, expect, BLOCKED_LOAD } from "./fixtures.js";

// Spec: INV-01, INV-20, PRT-R01.
// Why: Each guard of fixtures.js must record what it is there to catch, so these tests allow what they cause and look at the lists themselves.

const CAUSED = [
  /^console\.error: e2e-console-check$/,
  /^pageerror: e2e-pageerror-check$/,
  /^csp: img-src blocked http:\/\/example\.com\b/,
  // Why: Each browser also writes the violation of the policy to the console, in words of its own.
  /^console\.error: .*http:\/\/example\.com\/e2e-csp-check\.png.*Content Security Policy/s,
  // Why: Firefox names the policy with hyphens, and before the address.
  /^console\.error: .*Content-Security-Policy: .*\(img-src\) at http:\/\/example\.com\/e2e-csp-check\.png/s,
];

/** Summary: The function shall make the page break the policy (img-src allows https: but not http:). */
const loadRefusedImage = (page) =>
  page.evaluate(() => {
    const img = document.createElement("img");
    img.src = "http://example.com/e2e-csp-check.png";
    document.body.appendChild(img);
  });

/** Summary: The function shall make the page write an error to the console and throw another one. */
const causeErrors = (page) =>
  page.evaluate(() => {
    console.error("e2e-console-check");
    setTimeout(() => {
      throw new Error("e2e-pageerror-check");
    }, 0);
  });

test.describe("guard check", () => {
  test.use({ allowExternalRequests: true, allowPageProblems: { texts: [BLOCKED_LOAD, ...CAUSED] } });

  test("INV-20 should record a CSP violation in pageProblems (http: image)", async ({ page, pageProblems }) => {
    await page.goto("/");
    await loadRefusedImage(page);
    await expect
      .poll(() => pageProblems.some((p) => p.startsWith("csp: img-src") && p.includes("http://example.com")))
      .toBe(true);
  });

  test("PRT-R01 should record console.error and uncaught errors in pageProblems", async ({ page, pageProblems }) => {
    await page.goto("/");
    await causeErrors(page);
    await expect.poll(() => pageProblems).toContain("console.error: e2e-console-check");
    await expect.poll(() => pageProblems).toContain("pageerror: e2e-pageerror-check");
  });

  test("PRT-R01, INV-20 should record the problems of a second page of the test in pageProblems", async ({ page, context, pageProblems }) => {
    await page.goto("/");
    const second = await context.newPage();
    await second.goto("/");
    await causeErrors(second);
    await loadRefusedImage(second);
    await expect.poll(() => pageProblems).toContain("console.error: e2e-console-check");
    await expect.poll(() => pageProblems).toContain("pageerror: e2e-pageerror-check");
    await expect.poll(() => pageProblems.some((p) => p.startsWith("csp: img-src") && p.includes("http://example.com"))).toBe(true);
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

test.describe("guard check: a problem that the list does not hold", () => {
  test.use({ allowPageProblems: { texts: [/^console\.error: another text$/] } });

  test("PRT-R01 should fail a test at its end for an error that allowPageProblems does not list", async ({ page, pageProblems }) => {
    test.fail(); // Why: The check at the teardown is what this test looks at, and nothing else in it can fail but the wait.
    await page.goto("/");
    await page.evaluate(() => console.error("e2e-console-check"));
    await expect.poll(() => pageProblems).toContain("console.error: e2e-console-check");
  });
});

for (const [what, isStopped] of [["note a page of WebKit whose frames stopped while its timers run", true], ["note no page whose frames come", false]]) {
  test(`PRT-R01 should ${what} (framesWatched)`, async ({ page, browserName }, testInfo) => {
    test.skip(browserName !== "webkit", "only WebKit stops the frames of a page");
    if (isStopped) await page.addInitScript(() => (window.requestAnimationFrame = () => 0)); // Why: Nothing makes the browser itself stop them at will.
    await page.goto("/");
    const notes = () => testInfo.annotations.filter(({ type }) => type === "frames stopped").length;
    if (isStopped) return expect.poll(notes, { timeout: 20000 }).toBeGreaterThan(0);
    await page.waitForTimeout(9000); // Why: Nothing tells that the page was looked at and got no note.
    expect(notes()).toBe(0);
  });
}
