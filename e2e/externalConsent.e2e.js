import { test, expect, renderMarkdown } from "./fixtures.js";

// Why: The externalRequests fixture aborts each request that leaves the local test server inside the browser, so these tests never contact example.com or the PlantUML server; they only count the attempts.

const IMAGE_URL = "https://example.com/e2e-image.png";
const IMAGE_MARKDOWN = `# Image\n\n![remote](${IMAGE_URL})\n`;
const PLANTUML_MARKDOWN = "# PlantUML\n\n```plantuml\n@startuml\nA -> B\n@enduml\n```\n";
const PLANTUML_ORIGIN = "https://www.plantuml.com";

// Why: An <img> or a fetch with no gate is issued within this time.
const SETTLE_MS = 500;

// Why: Chromium logs each load that the externalRequests guard aborts as a console error, and a guard check expects those and nothing else.
const BLOCKED_LOAD = /^console\.error: Failed to load resource: net::ERR_BLOCKED_BY_CLIENT\b/;

/** Why: A guard check makes the request that the teardown checks forbid, so it keeps only the narrower check. */
function useGuardCheck() {
  // Why: The request after consent is expected; it is aborted, never sent.
  test.use({ allowExternalRequests: true, allowPageProblems: true });
  test.afterEach(({ pageProblems }) => {
    expect(pageProblems.filter((p) => !BLOCKED_LOAD.test(p))).toEqual([]);
  });
}

function answerDialogs(page, accept) {
  const messages = [];
  page.on("dialog", async (dialog) => {
    messages.push(dialog.message());
    await (accept ? dialog.accept() : dialog.dismiss());
  });
  return messages;
}

test.describe("external images", () => {
  test("INV-01, INV-19 should request nothing before consent, or after it is refused", async ({ page, externalRequests }) => {
    const dialogs = answerDialogs(page, false);
    await page.goto("/");
    await renderMarkdown(page, IMAGE_MARKDOWN);

    const placeholder = page.locator("#preview .external-image-placeholder");
    await expect(placeholder).toBeVisible();
    await page.waitForTimeout(SETTLE_MS); // Why: Nothing tells that no request comes.
    expect(externalRequests).toEqual([]);

    await placeholder.click();
    await expect.poll(() => dialogs.length).toBe(1);
    await page.waitForTimeout(SETTLE_MS); // Why: Nothing tells that no request comes, and the fixture counts them at the end.
  });

  test.describe("guard check", () => {
    useGuardCheck();

    test("INV-19 should request the image only after consent", async ({ page, externalRequests }) => {
      answerDialogs(page, true);
      await page.goto("/");
      await renderMarkdown(page, IMAGE_MARKDOWN);
      await page.waitForTimeout(SETTLE_MS); // Why: Nothing tells that no request comes.
      expect(externalRequests).toEqual([]);

      await page.locator("#preview .external-image-placeholder").click();
      await expect.poll(() => externalRequests).toContain(IMAGE_URL);
      expect(externalRequests.every((url) => url === IMAGE_URL)).toBe(true);
    });
  });
});

test.describe("PlantUML", () => {
  test("INV-01, INV-03 should send nothing when consent is refused", async ({ page }) => {
    const dialogs = answerDialogs(page, false);
    await page.goto("/");
    await renderMarkdown(page, PLANTUML_MARKDOWN);

    await expect(page.locator("#preview .plantuml-error")).toBeVisible();
    expect(dialogs).toHaveLength(1);
    expect(dialogs[0]).toContain("PlantUML");
    await page.waitForTimeout(SETTLE_MS); // Why: Nothing tells that no request comes, and the fixture counts them at the end.
  });

  test.describe("guard check", () => {
    useGuardCheck();

    test("INV-02 should contact the server only after consent", async ({ page, externalRequests }) => {
      const dialogs = [];
      const requestsBeforeAnswer = [];
      page.on("dialog", async (dialog) => {
        await new Promise((resolve) => setTimeout(resolve, SETTLE_MS)); // Why: A request sent before the question has this long to come.
        requestsBeforeAnswer.push(...externalRequests);
        dialogs.push(dialog.message());
        await dialog.accept();
      });
      await page.goto("/");
      expect(externalRequests).toEqual([]);
      await renderMarkdown(page, PLANTUML_MARKDOWN);

      // Why: confirm() comes from the asynchronous render after the button press.
      await expect.poll(() => dialogs.length).toBe(1);
      expect(requestsBeforeAnswer).toEqual([]);
      await expect
        .poll(() => externalRequests.filter((url) => url.startsWith(`${PLANTUML_ORIGIN}/`)).length)
        .toBeGreaterThan(0);
      expect(externalRequests.every((url) => url.startsWith(`${PLANTUML_ORIGIN}/`))).toBe(true);
    });
  });
});
