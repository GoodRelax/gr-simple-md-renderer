import { test, expect, dropFile } from "./fixtures.js";
import { fileLog, forgetFileLog, installFakeFiles, pickFile, textOfFile, writeOutside } from "./fakeFiles.js";

// Spec: INV-55 (1), INV-55 (2), INV-90, INV-112.
// Why: The save, the check of the disk and Reload once kept a file each, so they could go to different files.

const codeView = (page) => page.locator("#codeViewBody");
const toasts = (page) => page.locator("#toastContainer");
const heading = (page) => page.locator("#preview h1");
const reload = (page) => page.locator("#reloadBtn").click();
/** Summary: The function shall return the files that were read or written since forgetFileLog. */
const filesUsed = async (page) => [...new Set((await fileLog(page)).map((line) => line.split(" ")[1]))];

test.beforeEach(async ({ page }) => {
  page.on("dialog", (dialog) => dialog.accept());
  await page.addInitScript(installFakeFiles);
  await page.goto("/");
  await dropFile(page, { name: "a.txt", text: "one\n" });
  await expect(codeView(page)).toContainText("one");
});

test("INV-55 (2) should read at Reload, write at Save and check on the disk the file of the last Save as", async ({ page }) => {
  await pickFile(page, "b.txt");
  await page.keyboard.press("Control+Shift+s");
  await expect(toasts(page)).toContainText("Saved: b.txt");
  await writeOutside(page, "b.txt", "bee\n");
  await writeOutside(page, "a.txt", "of the file before\n");
  await forgetFileLog(page);
  await reload(page);
  await expect(codeView(page)).toContainText("bee");
  await page.locator("#editBtn").click();
  await page.locator("textarea.code-edit-input").waitFor();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("typed");
  await page.locator("#saveBtn").click();
  await expect.poll(() => textOfFile(page, "b.txt")).toBe("bee\ntyped");
  await writeOutside(page, "b.txt", "bee again\n");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await toasts(page).locator(".toast-action", { hasText: "This file changed on disk." }).getByRole("button", { name: "Reload" }).click();
  await expect(codeView(page)).toContainText("bee again");
  await expect.poll(() => filesUsed(page)).toEqual(["b.txt"]);
  await expect.poll(() => textOfFile(page, "a.txt")).toBe("of the file before\n");
});

test("INV-55 (1) should use the file of the document shown after another code file, a Markdown file and a Save as to a Markdown name", async ({ page }) => {
  await dropFile(page, { name: "c.js", text: "let c = 1;\n" });
  await expect(codeView(page)).toContainText("let c");
  await forgetFileLog(page);
  await reload(page);
  await expect.poll(() => filesUsed(page)).toEqual(["c.js"]);
  await dropFile(page, { name: "m.md", text: "# First\n" });
  await expect(heading(page)).toHaveText("First");
  await writeOutside(page, "m.md", "# Second\n");
  await forgetFileLog(page);
  await reload(page);
  await expect(heading(page)).toHaveText("Second");
  await page.locator("#saveBtn").click();
  await expect(toasts(page)).toContainText("Saved: m.md");
  await expect.poll(() => filesUsed(page)).toEqual(["m.md"]);
  await dropFile(page, { name: "d.txt", text: "# From code\n" });
  await expect(codeView(page)).toContainText("From code");
  await pickFile(page, "d.markdown");
  await page.keyboard.press("Control+Shift+s");
  await expect(heading(page)).toHaveText("From code");
  await writeOutside(page, "d.markdown", "# Third\n");
  await forgetFileLog(page);
  await reload(page);
  await expect(heading(page)).toHaveText("Third");
  await expect.poll(() => filesUsed(page)).toEqual(["d.markdown"]);
});

test("INV-55 (2) should keep the file after a Save as that was canceled, and have none after [Clear]", async ({ page }) => {
  await page.keyboard.press("Control+Shift+s");
  await expect(toasts(page)).toContainText("Not saved");
  await writeOutside(page, "a.txt", "two\n");
  await reload(page);
  await expect(codeView(page)).toContainText("two");
  await page.locator("#saveBtn").click();
  await expect(toasts(page)).toContainText("Saved: a.txt");
  await expect.poll(() => filesUsed(page)).toEqual(["a.txt"]);
  await page.locator("#clearBtn").click();
  await expect(codeView(page)).toHaveCount(0);
  await writeOutside(page, "a.txt", "three\n");
  await forgetFileLog(page);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.waitForTimeout(300); // Why: Nothing tells that no read comes.
  expect(await fileLog(page)).toEqual([]);
});
