import { test, expect, dropFile, renderMarkdown, BLOCKED_LOAD } from "./fixtures.js";

// Why: The externalRequests fixture aborts each request that leaves the local test server inside the browser, so these tests never contact example.com or the PlantUML server; they only count the attempts.

const IMAGE_URL = "https://example.com/e2e-image.png";
const IMAGE_MARKDOWN = `# Image\n\n![remote](${IMAGE_URL})\n`;
const PLANTUML_MARKDOWN = "# PlantUML\n\n```plantuml\n@startuml\nA -> B\n@enduml\n```\n";
const PLANTUML_ORIGIN = "https://www.plantuml.com";

// Why: An <img> or a fetch with no gate is issued within this time.
const SETTLE_MS = 500;

/** Why: A guard check makes the request that the teardown check forbids; it is aborted, never sent. */
function useGuardCheck() {
  test.use({ allowExternalRequests: true, allowPageProblems: { texts: [BLOCKED_LOAD] } });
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

test.describe("a document that is still on screen when another one came", () => {
  useGuardCheck();

  test("INV-43 (5) should not take a consent for its images as one for the next document", async ({ page, externalRequests }) => {
    let release;
    const held = new Promise((resolve) => (release = resolve));
    // Why: The request stays in the browser, and the drawing waits for its answer (at most 5 s).
    await page.route(`${PLANTUML_ORIGIN}/**`, async (route) => {
      await held;
      await route.abort("blockedbyclient");
    });
    const dialogs = answerDialogs(page, true);
    await page.goto("/");
    await dropFile(page, { name: "a.md", text: `${PLANTUML_MARKDOWN}\n![a](https://a.example/a.png)\n` });
    await expect(page.locator("#preview img.plantuml-diagram")).toHaveCount(1);
    await dropFile(page, { name: "b.md", text: "# Next\n\n![b](https://b.example/b.png)\n" });
    await expect(page.locator("#editor")).toHaveValue(/# Next/);
    await page.locator("#preview .external-image-placeholder").click();
    await expect.poll(() => externalRequests).toEqual(["https://a.example/a.png"]);
    release();
    await expect(page.locator("#preview h1")).toHaveText("Next", { timeout: 15_000 }); // Why: WebKit tells the page nothing of a request that was held and then aborted, so there the wait for the diagram ends by its limit.
    await expect(page.locator("#preview .external-image-placeholder")).toBeVisible();
    await page.waitForTimeout(SETTLE_MS); // Why: Nothing tells that no request comes.
    expect(externalRequests).toEqual(["https://a.example/a.png"]);
    expect(dialogs).toHaveLength(2);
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
