import { test, expect, dropFile, drawAllDiagrams, renderMarkdown, BLOCKED_LOAD } from "./fixtures.js";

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

test.describe("how far a consent for images reaches", () => {
  useGuardCheck();

  const NEXT = "# Next\n\n![next](https://next.example/a.png)\n\n```mermaid\nflowchart LR\n  A@{ img: \"https://next-diagram.example/a.png\", label: \"x\" }\n```\n";

  /** Summary: The function shall show the image document, take the consent for it and leave the list of the requests empty. */
  async function consented(page, externalRequests) {
    answerDialogs(page, true);
    await page.goto("/");
    await dropFile(page, { name: "first.md", text: IMAGE_MARKDOWN });
    await page.locator("#preview .external-image-placeholder").click();
    await expect.poll(() => externalRequests).toEqual([IMAGE_URL]);
    externalRequests.length = 0;
  }

  /** Summary: The function shall expect the next document with both its images held and no request. */
  async function expectHeld(page, externalRequests) {
    await expect(page.locator("#preview h1")).toHaveText("Next");
    await drawAllDiagrams(page);
    await expect(page.locator("#preview .external-image-placeholder")).toHaveCount(2);
    await page.waitForTimeout(SETTLE_MS); // Why: Nothing tells that no request comes.
    expect(externalRequests).toEqual([]);
  }

  test("INV-43 (2) should end when another document is dropped", async ({ page, externalRequests }) => {
    await consented(page, externalRequests);
    await dropFile(page, { name: "next.md", text: NEXT });
    await expectHeld(page, externalRequests);
  });

  test("INV-43 (2) should end with [Clear]", async ({ page, externalRequests }) => {
    await consented(page, externalRequests);
    await page.locator("#clearBtn").click();
    await expect(page.locator("#preview h1")).toHaveCount(0);
    await renderMarkdown(page, NEXT);
    await expectHeld(page, externalRequests);
  });

  test("INV-43 (6) should end when another text takes the place of the whole text in the top box", async ({ page, externalRequests }) => {
    await consented(page, externalRequests);
    await page.locator("#editor").fill(NEXT);
    await page.locator("#renderLight").click();
    await expectHeld(page, externalRequests);
  });

  test("INV-43 (6) should end when the text in the top box was cut and another one typed", async ({ page, externalRequests }) => {
    await consented(page, externalRequests);
    await page.locator("#editor").click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("Delete");
    await page.keyboard.insertText(NEXT);
    await page.locator("#renderDark").click();
    await expectHeld(page, externalRequests);
  });

  test("INV-43 (6) should last while the user edits the text in the top box", async ({ page, externalRequests }) => {
    await consented(page, externalRequests);
    await page.locator("#editor").click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.insertText("\n![more](https://more.example/a.png)\n");
    await page.locator("#renderLight").click();
    await expect.poll(() => externalRequests).toContain("https://more.example/a.png");
    await expect(page.locator("#preview .external-image-placeholder")).toHaveCount(0);
  });

  test("INV-19 (7) should not go into a new tab", async ({ page, context, externalRequests }) => {
    await consented(page, externalRequests);
    const opened = context.waitForEvent("page");
    await page.locator("#newTabBtn").click();
    const other = await opened;
    await other.waitForLoadState();
    await dropFile(other, { name: "next.md", text: NEXT });
    await expectHeld(other, externalRequests);
  });
});

test("INV-19, INV-139 should request nothing for a print from a dark screen without a consent", async ({ page, externalRequests }) => {
  const dialogs = answerDialogs(page, false);
  await page.goto("/");
  const diagram = '```mermaid\nflowchart LR\n  A@{ img: "https://diagram.example/a.png", label: "x" }\n```\n';
  await renderMarkdown(page, `${IMAGE_MARKDOWN}\n${diagram}`);
  await page.locator("#renderDark").click();
  await expect(page.locator("body")).toHaveClass(/\bdark\b/);
  await page.evaluate(() => {
    window.dispatchEvent(new Event("beforeprint"));
    window.dispatchEvent(new Event("afterprint"));
  });
  await expect(page.locator("#preview .external-image-placeholder")).toHaveCount(2);
  await page.waitForTimeout(SETTLE_MS); // Why: Nothing tells that no request comes.
  expect(externalRequests).toEqual([]);
  expect(dialogs).toEqual([]);
});

// Why: The fixtures fail the test on a violation of the page's policy, so the policy, the second layer, has nothing to stop here.
test("INV-01 (1) should send nothing from a form of a document whose button is pressed", async ({ page, externalRequests }) => {
  await page.goto("/");
  await renderMarkdown(
    page,
    '# Form\n\n<form action="https://form.example/get"><input name="q" value="v"><button>Get</button></form>\n\n' +
      '<form action="https://form.example/post" method="post"><button>Post</button></form>\n\n<form><input name="own" value="v"><button>Own</button></form>\n',
  );
  const url = page.url();
  for (const name of ["Get", "Post", "Own"]) await page.locator("#preview").getByRole("button", { name }).click();
  await page.locator('#preview input[name="q"]').press("Enter");
  await page.waitForTimeout(SETTLE_MS); // Why: Nothing tells that no request comes.
  expect(externalRequests).toEqual([]);
  expect(page.url()).toBe(url);
  await expect(page.locator("#preview h1")).toHaveText("Form");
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
