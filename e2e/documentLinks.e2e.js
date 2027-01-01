import { CONFIG } from "../src/js/config.ts";
import { test, expect, dropFile, pausedForKey } from "./fixtures.js";

// Spec: INV-124, INV-126, FS-33, FS-34, PRT-U38, PRT-U39.

const TEXT = [
  "# Links",
  "[rel](docs/b%20c.md#part)",
  "[empty]()",
  "```mermaid\nflowchart LR\n  A[Node_A] --> B\n  click A href \"m.md\"\n```",
  "para",
].join("\n\n");

/** Summary: The function shall open the document without folder picking and collect the dialogs. */
async function open(page) {
  await page.addInitScript(() => {
    Object.defineProperty(window, "showDirectoryPicker", { configurable: true, value: undefined });
  });
  const dialogs = [];
  page.on("dialog", (dialog) => {
    dialogs.push([dialog.type(), dialog.message()]);
    dialog.accept();
  });
  await page.goto("/");
  await dropFile(page, { name: "links.md", text: TEXT });
  await expect(page.locator("#preview .mermaid svg")).toBeVisible();
  return dialogs;
}

const link = (page, text) => page.locator("#preview a", { hasText: new RegExp(`^${text}$`) });

/** Summary: The function shall check that the page did not move, that no tab opened, and that the alerts name these files. */
async function expectStayed(page, dialogs, names) {
  await expect.poll(() => dialogs).toEqual(names.map((name) => ["alert", CONFIG.messages.link.notOpened(name)]));
  await expect(page.locator("#preview h1")).toHaveText("Links");
  expect(new URL(page.url()).pathname).toBe("/");
  expect(page.context().pages()).toHaveLength(1);
}

test("AT-LNK-12 (INV-124) should stay on the page, with one alert each, at a click, Ctrl+click, a middle click and Enter on a relative link", async ({ page }) => {
  const dialogs = await open(page);
  await link(page, "rel").click();
  await link(page, "rel").click({ modifiers: ["ControlOrMeta"] });
  await link(page, "rel").click({ button: "middle" });
  await link(page, "rel").focus();
  await page.keyboard.press("Enter");
  await expectStayed(page, dialogs, ["b c.md", "b c.md", "b c.md", "b c.md"]);
});

test("AT-LNK-13 (INV-124) should not reload the page for an empty address, and count a link in a diagram too", async ({ page }) => {
  const dialogs = await open(page);
  await link(page, "empty").click();
  await page.locator("#preview .mermaid .node", { hasText: "Node_A" }).click();
  await expectStayed(page, dialogs, ["", "m.md"]);
});

test("AT-LNK-14 (INV-124) should keep unsaved changes and edit mode", async ({ page }) => {
  const dialogs = await open(page);
  await page.click("#editBtn");
  await page.locator("#preview p", { hasText: /^para$/ }).click();
  const editor = page.locator("textarea.md-block-editor");
  await editor.pressSequentially("EDITED");
  await link(page, "rel").click();
  await expectStayed(page, dialogs, ["b c.md"]);
  await expect(editor).toHaveValue(/EDITED/);
  await expect(page).toHaveTitle(/^\* /);
  await expect(page.locator(".edit-palette")).toBeVisible();
});

const JA = "\u7b2c2\u7ae0"; // Why: The Japanese for "chapter 2"; the file stays ASCII.
const PARAGRAPHS = Array.from({ length: 40 }, (_, i) => `para ${i}`).join("\n\n");
const ANCHORS = [
  "# Start",
  `[two](#chapter-2) [again](#chapter-2-1) [ja](#${JA}) [html](#by-hand) [folded](#in-details) [none](#nowhere) [top](#top)`,
  "edit me",
  "```mermaid\nflowchart LR\n  A[Node_A] --> B\n  click A href \"#chapter-2\"\n```",
  PARAGRAPHS,
  "## Chapter 2",
  PARAGRAPHS,
  "## Chapter 2",
  PARAGRAPHS,
  `## ${JA}`,
  PARAGRAPHS,
  '<a id="by-hand"></a>',
  "by hand [back](#top)",
  PARAGRAPHS,
  "<details><summary>More</summary>\n\n### In details\n\n</details>",
  PARAGRAPHS,
].join("\n\n");

/** Summary: The function shall open the document of anchors and return the list that collects the dialogs. */
async function openAnchors(page) {
  const dialogs = [];
  page.on("dialog", (dialog) => {
    dialogs.push(dialog.message());
    dialog.accept();
  });
  await page.goto("/");
  await dropFile(page, { name: "anchors.md", text: ANCHORS });
  await expect(page.locator("#preview .mermaid svg")).toBeVisible();
  return dialogs;
}

/** Summary: The function shall return how far the element's top is below the top of the view. */
const belowTop = (locator) => locator.evaluate((el) => Math.round(el.getBoundingClientRect().top - document.querySelector("#preview").getBoundingClientRect().top));

/** Summary: The function shall check that the element is at the place of a jump (8 px below the top; a browser rounds the scroll by up to 1 px). */
// Why: Every caller has waited for the end of what moves the view, and a view that comes to the place only later would show only here.
const expectJumpedTo = async (locator) => expect(Math.abs((await belowTop(locator)) - 8)).toBeLessThanOrEqual(1);

test("AT-LNK-15 (INV-126) should go to headings, to an anchor in HTML and into closed details from a link there as the Index does, and keep the address and the history", async ({ page }) => {
  const dialogs = await openAnchors(page);
  const before = await page.evaluate(() => [window.location.href, window.history.length]);
  const headings = page.locator("#preview h2");
  for (const [text, target] of /** @type {[string, import("@playwright/test").Locator][]} */ ([
    ["two", headings.nth(0)],
    ["again", headings.nth(1)],
    ["ja", headings.nth(2)],
    ["html", page.locator("#preview p", { hasText: "by hand" })],
    ["folded", page.locator("#preview h3")],
  ])) {
    await page.locator("#preview").evaluate((el) => (el.scrollTop = 0));
    await link(page, text).click();
    const top = await belowTop(target);
    expect(top, text).toBeGreaterThanOrEqual(0);
    expect(top, text).toBeLessThanOrEqual(40); // Why: An anchor alone on its line leads to the next block, whose text starts below the block's top.
  }
  await expect(page.locator("#preview h3")).toBeVisible();
  await page.keyboard.press("i");
  await page.locator("#indexPanel .index-entry", { hasText: /^Chapter 2$/ }).first().click();
  const byIndex = await belowTop(headings.nth(0));
  await page.locator("#preview").evaluate((el) => (el.scrollTop = 0));
  await link(page, "two").click();
  // Why: The jump is made in the press itself, and a view that comes to the place only later would show only here.
  expect(Math.abs((await belowTop(headings.nth(0))) - byIndex)).toBeLessThanOrEqual(1);
  // Why: Every jump has ended, so an address or an entry of the history that one of them made stands by now.
  expect(await page.evaluate(() => [window.location.href, window.history.length])).toEqual(before);
  expect(page.context().pages()).toHaveLength(1);
  expect(dialogs).toEqual([]);
});

test("AT-LNK-32 (INV-126) should move nothing for a link with no target, go back to the start for #top, and go to the heading for a link in a diagram", async ({ page }) => {
  const dialogs = await openAnchors(page);
  const scrollTop = () => page.locator("#preview").evaluate((el) => el.scrollTop);
  await link(page, "none").click();
  // Why: The press moves the view at once or not at all, and a view that comes back later would hide the move.
  expect(await scrollTop()).toBe(0);
  await page.locator("#preview .mermaid .node", { hasText: "Node_A" }).click();
  await expectJumpedTo(page.locator("#preview h2").nth(0));
  await link(page, "back").click();
  await expect.poll(() => scrollTop()).toBeLessThanOrEqual(40);
  expect(dialogs).toEqual([]);
});

test("AT-LNK-33 (INV-126 (5), INV-77 (3)) should leave an open block open at Enter on a link, commit it at a press on a link or on an entry of the Index, and keep the view at the heading after the render", async ({ page }) => {
  await openAnchors(page);
  const heading = page.locator("#preview h2").nth(0);
  const editor = page.locator("textarea.md-block-editor");
  const toTop = () => page.locator("#preview").evaluate((el) => (el.scrollTop = 0));
  await page.click("#editBtn");
  await page.locator("#preview p", { hasText: /^edit me$/ }).click();
  await editor.pressSequentially("EDITED");
  await link(page, "two").focus();
  await pausedForKey(page);
  await page.keyboard.press("Enter");
  await expectJumpedTo(heading);
  await expect(editor).toHaveValue(/EDITED/);

  // Why: The render of the commit puts its block back when the page is stable, at most CONFIG.rendering.stabilityTimeout later, so a place read at once would not show it.
  const renderEnded = () => page.waitForTimeout(CONFIG.rendering.stabilityTimeout + 100);
  await toTop();
  await link(page, "two").click();
  await renderEnded();
  await expectJumpedTo(heading);
  await expect(editor).toHaveCount(0);
  await expect(page.locator("#preview")).toContainText("EDITED");
  await expect(page).toHaveTitle(/^\* /);
  await expect(page.locator(".edit-palette")).toBeVisible();

  await page.click("#indexBtn");
  await toTop();
  await page.locator("#preview p", { hasText: "EDITED" }).click();
  await editor.pressSequentially("AGAIN");
  await page.locator("#indexPanel .index-entry", { hasText: /^Chapter 2$/ }).first().click();
  await renderEnded();
  await expectJumpedTo(heading);
  await expect(page.locator("#preview")).toContainText("AGAIN");
});
