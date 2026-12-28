// Spec: INV-147, FS-42, AT-FPL.
import { CONFIG } from "../src/js/config.ts";
import { installFakeFiles, textOfFile } from "./fakeFiles.js";
import { test, expect, dropFile } from "./fixtures.js";

const FIRST = String.raw`C:\Users\writer\a.png`;
const SECOND = String.raw`C:\Users\writer\b.png`;
const NOTE = { name: "note.md", text: `# Note\n\n![a](${FIRST})\n\n![b](${SECOND})\n`, type: "text/markdown" };
const MOD = process.platform === "darwin" ? "Meta" : "Control";

const toast = (page, text) => page.locator("#toastContainer").getByText(text, { exact: true });
const save = (page) => page.locator("#saveBtn").click();
const saveAs = (page) => page.keyboard.press(`${MOD}+Shift+s`);
const saved = (page, name = NOTE.name) => expect(toast(page, `Saved: ${name}`)).toBeVisible();
const noticeText = (count, path = FIRST) =>
  `This file has ${count} ${count === 1 ? "link" : "links"} with a full path (for example ${path}). A full path can contain your user name or user ID.`;
const notices = (page) => page.evaluate(() => window.__fullPathNotices);

/** Summary: The function shall open the test document and wait for its own heading. */
async function openMarkdown(page, note = NOTE, heading = "Note") {
  await dropFile(page, note);
  await expect(page.locator("#preview h1")).toHaveText(heading);
}

/** Summary: The function shall count every full-path toast, including one removed before a Playwright check. */
async function watchNotices(page) {
  await page.evaluate(() => {
    window.__fullPathNotices = [];
    const observer = new MutationObserver((records) => {
      for (const { addedNodes } of records) {
        for (const node of addedNodes) {
          if (node instanceof HTMLElement && node.textContent.startsWith("This file has ")) {
            const writes = window.__files?.log.filter((entry) => entry.startsWith("write ")).length ?? 0;
            window.__fullPathNotices.push({ text: node.textContent, writes });
          }
        }
      }
    });
    observer.observe(document.getElementById("toastContainer"), { childList: true });
  });
}

/**
 * Summary: The function shall check the total number of notices through the end of the toast display.
 * Why: The full-path toast can follow the save toast, so an immediate absence check could miss it.
 */
async function expectNoticeCount(page, count) {
  await page.clock.runFor(CONFIG.codeView.toastDurationMs * 2);
  const shown = await notices(page);
  expect(shown).toHaveLength(count);
}

test.describe("INV-147 saves with a file handle", () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.install();
    await page.addInitScript(installFakeFiles);
    await page.goto("/");
    await watchNotices(page);
  });

  test("AT-FPL-09 should write both images exactly before showing the full-path toast without a dialog", async ({ page }) => {
    const dialogs = [];
    page.on("dialog", (dialog) => {
      dialogs.push(dialog.type());
      void dialog.dismiss();
    });
    await openMarkdown(page);
    await page.evaluate(() => {
      const pick = window.showSaveFilePicker;
      window.__pickerCalls = 0;
      window.showSaveFilePicker = (...args) => {
        window.__pickerCalls++;
        return pick(...args);
      };
      window.__files.beforeClose = () => new Promise((resolve) => { window.__finishWrite = resolve; });
    });

    await save(page);
    await page.waitForFunction(() => typeof window.__finishWrite === "function");
    await expectNoticeCount(page, 0);
    await expect(toast(page, `Saved: ${NOTE.name}`)).toHaveCount(0);
    await expect(page.getByRole("alertdialog")).toHaveCount(0);

    await page.evaluate(() => window.__finishWrite());
    await saved(page);
    await expect(toast(page, noticeText(2))).toBeVisible();
    await expect.poll(() => notices(page)).toEqual([{ text: noticeText(2), writes: 1 }]);
    await expect.poll(() => textOfFile(page, NOTE.name)).toBe(NOTE.text);
    const pickerCalls = await page.evaluate(() => window.__pickerCalls);
    expect(pickerCalls).toBe(0);
    expect(dialogs).toEqual([]);
  });

  test("AT-FPL-10 should count the five kinds of target in links and images, including references and HTML", async ({ page }) => {
    const paths = [FIRST, "file:///C:/Users/writer/b.png", String.raw`\\server\share\c.png`, "/Users/writer/d.png", "/home/writer/e.png"];
    const inline = paths.flatMap((path) => [`[Link](${path})`, `![Image](${path})`]);
    const text = [
      "# Note",
      ...inline,
      "[Reference link][local] ![Reference image][local]",
      '<a href="d:/work/a.png">HTML link</a> <img src="d:/work/a.png" alt="HTML image">',
      "[local]: d:/work/a.png",
    ].join("\n\n") + "\n";
    await openMarkdown(page, { ...NOTE, text });
    await save(page);
    await expect(toast(page, noticeText(14))).toBeVisible();
  });

  test("AT-FPL-11a should leave out web links, mail, anchors, relative paths and code", async ({ page }) => {
    const targets = ["https://example.invalid/a.png", "mailto:writer@example.invalid", "#anchor", "img/a.png", "../a.png", "/a.png"];
    const example = `[Example](${FIRST}) ![Example](${SECOND})`;
    const text = [
      "# Note",
      ...targets.map((target) => `[Link](${target})`),
      `~~~\n${example}\n~~~`,
      `    ${example}`,
      `\`${example}\``,
    ].join("\n\n") + "\n";
    await openMarkdown(page, { ...NOTE, text });
    await save(page);
    await saved(page);
    await expectNoticeCount(page, 0);
  });

  test("AT-FPL-11b should leave out a code document containing Markdown syntax", async ({ page }) => {
    await dropFile(page, { name: "note.txt", text: NOTE.text, type: "text/plain" });
    await expect(page.locator("#codeViewBody")).toContainText(FIRST);
    await save(page);
    await saved(page, "note.txt");
    await expectNoticeCount(page, 0);
  });

  test("AT-FPL-12 should tell again on growth and in a new document", async ({ page }) => {
    const paragraph = "Edit this paragraph.";
    await openMarkdown(page, { ...NOTE, text: `${NOTE.text}\n${paragraph}\n` });
    await save(page);
    await expect(toast(page, noticeText(2))).toBeVisible();
    await expectNoticeCount(page, 1);

    await save(page);
    await saved(page);
    await expectNoticeCount(page, 1);

    await page.locator("#editBtn").click();
    const block = page.locator("#preview p", { hasText: paragraph });
    const editor = page.locator("#preview textarea.md-block-editor");
    await block.click();
    await editor.fill(`${paragraph} [Another link](/home/writer/third.png)`);
    await save(page);
    await expect(toast(page, noticeText(3))).toBeVisible();
    await expectNoticeCount(page, 2);

    await block.click();
    await editor.fill(paragraph);
    await save(page);
    await saved(page);
    await expectNoticeCount(page, 2);

    const nextPath = "file:///C:/Users/writer/next.png";
    await openMarkdown(page, { ...NOTE, name: "next.md", text: `# Next\n\n[Link](${nextPath})\n` }, "Next");
    await save(page);
    await expect(toast(page, noticeText(1, nextPath))).toBeVisible();
    await expectNoticeCount(page, 3);
  });

  test("AT-FPL-13 should wait for a successful retry after cancellation and write failure", async ({ page }) => {
    await openMarkdown(page);
    await saveAs(page);
    await expect(page.locator("#toastContainer .toast-action")).toContainText("Not saved.");
    await expectNoticeCount(page, 0);

    await page.evaluate(() => {
      window.__files.beforeClose = () => { throw new Error("test write failed"); };
    });
    await save(page);
    await expect(toast(page, "Save failed. Your changes are safe.")).toBeVisible();
    await expectNoticeCount(page, 0);

    await page.evaluate(() => { window.__files.beforeClose = null; });
    await save(page);
    await saved(page);
    await expect(toast(page, noticeText(2))).toBeVisible();
    await expect.poll(() => notices(page)).toEqual([{ text: noticeText(2), writes: 1 }]);
  });

  test("AT-FPL-14b should tell after the offered Download starts", async ({ page }) => {
    await openMarkdown(page);
    await saveAs(page);
    const offer = page.locator("#toastContainer .toast-action");
    await expect(offer).toContainText("Not saved.");
    await expectNoticeCount(page, 0);

    const started = page.waitForEvent("download");
    await offer.getByRole("button", { name: "Download" }).click();
    const download = await started;
    expect(download.suggestedFilename()).toBe(NOTE.name);
    await expect(toast(page, `Downloading: ${NOTE.name}. It's still not saved.`)).toBeVisible();
    await expect(toast(page, noticeText(2))).toBeVisible();
  });
});

test("AT-FPL-14a should tell after a download in a browser without a save picker", async ({ page }) => {
  await page.addInitScript(() => { window.showSaveFilePicker = undefined; });
  await page.goto("/");
  await openMarkdown(page);

  const started = page.waitForEvent("download");
  await save(page);
  const download = await started;
  expect(download.suggestedFilename()).toBe(NOTE.name);
  await expect(toast(page, `Downloading: ${NOTE.name}. It's still not saved.`)).toBeVisible();
  await expect(toast(page, noticeText(2))).toBeVisible();
});
