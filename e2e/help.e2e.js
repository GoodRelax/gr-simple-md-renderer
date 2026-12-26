import { test, expect, renderMarkdown, settled, touchDevice } from "./fixtures.js";

// Spec: SC-16, FS-10, 5.11.
// Why: Every test also checks in the fixtures that no request leaves for an external host and that nothing is logged as an error.

const DOWNLOAD_URL =
  "https://github.com/GoodRelax/gr-simple-md-renderer/releases/latest/download/GRSMD.html";
const help = (page) => page.locator("#helpModal");
const body = (page, lang) => page.locator(`#helpModal .help-body[lang="${lang}"]`);
const langButton = (page, lang) => page.locator(`#helpModal [data-help-lang="${lang}"]`);

const guide = (page) => page.locator("#guideModal");
const guideBody = (page, lang) => page.locator(`#guideModal .help-body[lang="${lang}"]`);
const guideEntry = (page, lang) => body(page, lang).locator("[data-open-guide]");

async function openHelp(page) {
  await page.locator("#helpBtn").click();
  await expect(help(page)).toBeVisible();
}

test.describe("English browser", () => {
  test.use({ locale: "en-US" });

  test("PRT-L01, PRT-L03, INV-04 should show English first, one body at a time after the switch, and keep the choice only while the page is open (nothing stored)", async ({ page }) => {
    await page.goto("/");
    await openHelp(page);
    await expect(page.locator("#helpModal h2")).toHaveText("GR Simple Markdown");
    await expect(body(page, "en")).toBeVisible();
    await expect(body(page, "ja")).toBeHidden();
    await expect(langButton(page, "en")).toHaveAttribute("aria-pressed", "true");

    await langButton(page, "ja").click();
    await expect(body(page, "ja")).toBeVisible();
    await expect(body(page, "en")).toBeHidden();
    await expect(langButton(page, "ja")).toHaveAttribute("aria-pressed", "true");
    await expect(langButton(page, "en")).toHaveAttribute("aria-pressed", "false");

    await page.locator("#helpModal .close-btn").click();
    await expect(help(page)).toBeHidden();
    await openHelp(page);
    await expect(body(page, "ja")).toBeVisible();

    // Why: Nothing is kept, so a reload starts from the browser's language again.
    await page.reload();
    await openHelp(page);
    await expect(body(page, "en")).toBeVisible();
    await expect(body(page, "ja")).toBeHidden();
    // Why: The switch was pressed long before, so a write to a storage would stand by now.
    expect(await page.evaluate(() => [localStorage.length, sessionStorage.length, document.cookie])).toEqual([0, 0, ""]);
  });

  test("PRT-L05 should link the download box to the latest release in a new tab, and show this build's version", async ({ page }) => {
    await page.goto("/");
    await openHelp(page);
    for (const lang of ["en", "ja"]) {
      if (lang === "ja") await langButton(page, "ja").click();
      const link = body(page, lang).locator(".help-download-btn");
      await expect(link).toBeVisible();
      await expect(link).toHaveAttribute("href", DOWNLOAD_URL);
      await expect(link).toHaveAttribute("target", "_blank");
      await expect(link).toHaveAttribute("rel", "noopener noreferrer");
    }
    const versionOf = (lang) => body(page, lang).locator(".help-version");
    const ja = (await versionOf("ja").innerText()).replace(/\s+/g, " ").trim();
    expect(ja).toMatch(/^\u958b\u767a\u30d3\u30eb\u30c9 \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z\uff08UTC\uff09$/);
    await langButton(page, "en").click();
    const en = (await versionOf("en").innerText()).replace(/\s+/g, " ").trim();
    expect(en).toMatch(/^Development build \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z \(UTC\)$/);
    const time = versionOf("en").locator("time");
    await expect(time).toHaveAttribute("datetime", (await time.innerText()).trim());
    await expect(page.locator('[data-build-kind="release"]')).toHaveCount(0);
  });

  test("PRT-L03 should keep the one-key shortcuts away from the page while the help is open, and close the help with Esc while the palette stays", async ({ page }) => {
    await page.goto("/");
    await renderMarkdown(page, "# Title\n\nSome text.\n");
    // Why: Esc hides a shown palette (11-c escapePressed), so a leaked Esc shows here.
    await page.keyboard.press("e");
    await expect(page.locator("#paletteSave")).toBeVisible();
    await openHelp(page);
    for (const key of ["c", "d", "e", "ArrowDown"]) await page.keyboard.press(key);
    await settled(page);
    await expect(page.locator("#preview h1")).toHaveText("Title");
    await expect(page.locator("body")).not.toHaveClass(/\bdark\b/);
    await expect(page.locator("#paletteSave")).toBeVisible(); // Why: A leaked "e" would hide the palette.
    await expect(help(page)).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(help(page)).toBeHidden();
    await expect(page.locator("#paletteSave")).toBeVisible(); // Why: A leaked Esc would hide the palette.

    // Why: With the help closed the keys are the app's again.
    await page.keyboard.press("e");
    await expect(page.locator("#paletteSave")).toBeHidden();
  });

  test("PRT-L01, PRT-L03 should move the focus into the help on open, keep Tab and Shift+Tab inside, and give the focus back to [?] at Esc", async ({ page }) => {
    await page.goto("/");
    // Why: A leaking Tab would reach the links and the table behind the help.
    await renderMarkdown(page, "# Title\n\n[a](https://example.com/a) [b](https://example.com/b)\n\n| A |\n| --- |\n| x |\n");
    await openHelp(page);
    const focusInHelp = help(page).locator(":focus");
    await expect(langButton(page, "en")).toBeFocused();
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press("Tab");
      await expect(focusInHelp, `Tab ${i + 1}`).toHaveCount(1);
    }
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press("Shift+Tab");
      await expect(focusInHelp, `Shift+Tab ${i + 1}`).toHaveCount(1);
    }
    await page.locator('#helpModal [data-help-lang="en"]').focus();
    await page.keyboard.press("Tab");
    await expect(langButton(page, "ja")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(body(page, "ja")).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(page.locator("#helpModal .close-btn")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(help(page)).toBeHidden();
    await expect(page.locator("#helpBtn")).toBeFocused();

    await openHelp(page);
    await expect(langButton(page, "ja")).toBeFocused(); // Why: The help opens in the language of the last press.
    await page.keyboard.press("Escape");
    await expect(help(page)).toBeHidden();
    await expect(page.locator("#helpBtn")).toBeFocused();
  });

  test("PRT-L03 should keep the one-key shortcuts away and close with Esc while the prompt (long press on [?]) is open too", async ({ page }) => {
    await page.goto("/");
    await renderMarkdown(page, "# Title\n\nSome text.\n");
    const box = await page.locator("#helpBtn").boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    const prompt = page.locator("#promptModal");
    await expect(prompt).toBeVisible();
    await page.mouse.up();
    await expect(prompt).toBeVisible();
    await expect(help(page)).toBeHidden();
    await expect(prompt.locator(".close-btn")).toBeFocused();
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press("Tab");
      await expect(prompt.locator(":focus")).toHaveCount(1);
    }
    await page.keyboard.press("c");
    await page.keyboard.press("d");
    await settled(page);
    await expect(page.locator("#preview h1")).toHaveText("Title");
    await expect(page.locator("body")).not.toHaveClass(/\bdark\b/);
    await page.keyboard.press("Escape");
    await expect(prompt).toBeHidden();
    await expect(page.locator("#helpBtn")).toBeFocused();
  });
});

test.describe("Japanese browser", () => {
  test.use({ locale: "ja-JP" });

  test("PRT-L03 should show Japanese first, with the same sections as English", async ({ page }) => {
    await page.goto("/");
    await openHelp(page);
    await expect(body(page, "ja")).toBeVisible();
    await expect(body(page, "en")).toBeHidden();
    await expect(langButton(page, "ja")).toHaveAttribute("aria-pressed", "true");
    const sections = (lang) =>
      body(page, lang).locator(":scope > [data-help-section]").evaluateAll((els) => els.map((e) => e.dataset.helpSection));
    await expect.poll(() => sections("ja")).toEqual(["download", "about", "usage", "details", "privacy", "samples", "licenses"]);
    await expect.poll(() => sections("en")).toEqual(await sections("ja"));
  });
});

test.describe("the help's title row and text size (B4, B6)", () => {
  test.use({ locale: "ja-JP", viewport: { width: 900, height: 500 } });

  test("PRT-L07 should keep the title row with the switch and the close button at the top while the help scrolls", async ({ page }) => {
    await page.goto("/");
    await openHelp(page);
    const head = page.locator("#helpModal .help-head");
    const before = await head.boundingBox();
    await help(page).evaluate((modal) => {
      modal.scrollTop = modal.scrollHeight;
    });
    await expect.poll(() => help(page).evaluate((modal) => modal.scrollTop)).toBeGreaterThan(100);
    const after = await head.boundingBox();
    expect(after.y).toBeLessThanOrEqual(before.y);
    expect(after.y).toBeGreaterThanOrEqual(0);
    expect(after.y).toBeLessThan(2);
    await expect(langButton(page, "en")).toBeInViewport();
    await expect(page.locator("#helpModal .close-btn")).toBeInViewport();
    // Why: Without a ground of its own the row would let the text under it show through.
    const ground = await head.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(ground).not.toBe("rgba(0, 0, 0, 0)");
    await langButton(page, "en").click();
    await expect(body(page, "en")).toBeVisible();
  });

  test("PRT-L08 should show the help's text at 75% of the page's (12px), and leave the prompt's as it is", async ({ page }) => {
    await page.goto("/");
    await openHelp(page);
    const size = (selector) => page.locator(selector).first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    await expect.poll(() => size('#helpModal .help-body[lang="ja"] li')).toBe(12);
    await expect.poll(() => size("#helpModal .modal-content")).toBe(12);
    await expect.poll(() => size("#helpModal .help-lang")).toBeCloseTo(9.75, 2);
    await expect.poll(() => size("#helpModal .close-btn")).toBe(21);
    await expect.poll(() => size("#helpModal h2")).toBe(18); // Why: The heading is 1.5em of 12px.
    await expect.poll(() => size("#promptModal .close-btn")).toBe(28);
    await expect.poll(() => size("#promptModal .modal-content")).toBe(16);
  });
});

test.describe("the clipboard permission note (CON-12, INV-69)", () => {
  test("should stand in Privacy & Security of More details in both languages, with no Editing chapter left (HT-3)", async ({ page }) => {
    await page.goto("/");
    await openHelp(page);
    await guideEntry(page, "en").click();
    for (const [lang, words] of [["en", "Clipboard to Ask or Block"], ["ja", "\u300c\u30af\u30ea\u30c3\u30d7\u30dc\u30fc\u30c9\u300d\u3092\u300c\u78ba\u8a8d\u3059\u308b\u300d\u304b\u300c\u30d6\u30ed\u30c3\u30af\u300d"]]) {
      if (lang === "ja") await page.locator('#guideModal [data-help-lang="ja"]').click();
      const privacy = guideBody(page, lang).locator('[data-guide-section="privacy"]');
      await expect(privacy).toContainText("goodrelax.github.io");
      await expect(privacy).toContainText(words);
      await expect(page.locator('[data-help-section="editing"], [data-guide-section="editing"]')).toHaveCount(0);
    }
  });
});

test.describe("how to start editing (owner rulings AQ4, AQ13, INV-57, INV-29)", () => {
  const LINES = {
    en: "With a mouse, double-click the preview to enter edit mode and open that block. With touch or a pen, press [Edit], then tap a block.",
    ja: "\u30de\u30a6\u30b9\u3067\u306f\u3001\u30d7\u30ec\u30d3\u30e5\u30fc\u3092\u30c0\u30d6\u30eb\u30af\u30ea\u30c3\u30af\u3059\u308b\u3068\u3001\u7de8\u96c6\u30e2\u30fc\u30c9\u306b\u5165\u308a\u3001\u305d\u306e\u30d6\u30ed\u30c3\u30af\u3092\u958b\u304d\u307e\u3059\u3002\u30bf\u30c3\u30c1\u3084\u30da\u30f3\u3067\u306f\u3001[Edit] \u3092\u62bc\u3057\u3066\u304b\u3089\u30d6\u30ed\u30c3\u30af\u3092\u30bf\u30c3\u30d7\u3057\u307e\u3059\u3002",
  };

  test("AT-HLP-12 (FS-10, INV-29, INV-57) should have the line right after the [Edit] row of More details in both languages, name the double-click in the short [Edit] row, and show the 4th step in the initial state (AQ4, AQ13: the pen is as touch; HT-3)", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("#affordanceText")).toContainText("4. Double-click a block     ->  Edit  (touch or pen: [Edit], tap)");
    await openHelp(page);
    await expect(body(page, "en").locator('[data-help-section="details"] > ul > li', { hasText: "[Edit] / E" })).toContainText(
      "With a mouse, a double-click on the preview also starts editing",
    );
    await guideEntry(page, "en").click();
    for (const lang of ["en", "ja"]) {
      if (lang === "ja") await page.locator('#guideModal [data-help-lang="ja"]').click();
      const rows = guideBody(page, lang).locator('[data-guide-section="details"] > ul > li');
      const texts = (await rows.allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim());
      const at = texts.findIndex((t) => t.startsWith("[Edit] / E"));
      expect(at, lang).toBeGreaterThanOrEqual(0);
      expect(texts[at + 1], lang).toBe(LINES[lang]);
    }
  });
});

test.describe("the short help and More details (HT-1, HT-3)", () => {
  test.use({ locale: "en-US" });

  test("AT-HLP-24a should open More details in the help's language from the entry, and close it at Esc (focus to the entry) and then the help (focus to [?]) (HT-3)", async ({ page }) => {
    await page.goto("/");
    await openHelp(page);
    await guideEntry(page, "en").click();
    await expect(guide(page)).toBeVisible();
    await expect(guide(page).locator(".help-head h2")).toHaveText("More Details");
    await expect(guideBody(page, "en")).toBeVisible();
    await expect(guideBody(page, "ja")).toBeHidden();
    const focusInGuide = guide(page).locator(":focus");
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press("Tab");
      await expect(focusInGuide, `Tab ${i + 1}`).toHaveCount(1);
    }
    await page.keyboard.press("Escape");
    await expect(guide(page)).toBeHidden();
    await expect(help(page)).toBeVisible();
    await expect(guideEntry(page, "en")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(help(page)).toBeHidden();
    await expect(page.locator("#helpBtn")).toBeFocused();

    await openHelp(page);
    await langButton(page, "ja").click();
    await guideEntry(page, "ja").click();
    await expect(guideBody(page, "ja")).toBeVisible();
    await expect(page.locator('#guideModal [data-help-lang="ja"]')).toHaveAttribute("aria-pressed", "true");
    await expect(guide(page)).toHaveJSProperty("scrollTop", 0);
    await guide(page).locator(".close-btn").click();
    await expect(guide(page)).toBeHidden();
    await expect(help(page)).toBeVisible();
  });

  test("AT-HLP-25 should fold Licenses, and open it from its heading with a click and with Enter (HT-1)", async ({ page }) => {
    await page.goto("/");
    await openHelp(page);
    const fold = body(page, "en").locator('[data-help-section="licenses"] details');
    const list = fold.locator("[data-third-party-list]");
    await expect(list).toBeHidden();
    await fold.locator("summary").click();
    await expect(list).toBeVisible();
    await expect(list).toContainText("marked");
    await fold.locator("summary").click();
    await expect(list).toBeHidden();
    await fold.locator("summary").focus();
    await page.keyboard.press("Enter");
    await expect(list).toBeVisible();
    await expect(help(page)).toBeVisible(); // Why: Enter on the heading must not close the help.
  });
});

test.describe("More details on a touch device (HT-3)", () => {
  test.use({ locale: "en-US", ...touchDevice({ width: 390, height: 844 }) });

  test("AT-HLP-24b should show the entry to More details on a touch device as wide as a phone, and open it (HT-3)", async ({ page }) => {
    await page.goto("/");
    await openHelp(page);
    await expect(guideEntry(page, "en")).toBeVisible();
    await guideEntry(page, "en").click();
    await expect(guideBody(page, "en")).toBeVisible();
  });
});
