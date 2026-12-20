import { CONFIG } from "../src/js/config.ts";
import { test, expect, dropFile } from "./fixtures.js";

// Spec: INV-124, FS-33, PRT-U38.

const TEXT = [
  "# Links",
  "[rel](docs/b%20c.md#part)",
  "[empty]()",
  "[jump](#anchor-x)",
  "```mermaid\nflowchart LR\n  A[Node_A] --> B\n  click A href \"m.md\"\n```",
  "para",
  '<a id="anchor-x"></a>here',
].join("\n\n");

/** Summary: The function shall open the document and return the list that collects the dialogs. */
async function open(page) {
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

test("AT-LNK-12 INV-124: a click, Ctrl+click, a middle click and Enter on a relative link stay on the page, with one alert each", async ({ page }) => {
  const dialogs = await open(page);
  await link(page, "rel").click();
  await link(page, "rel").click({ modifiers: ["ControlOrMeta"] });
  await link(page, "rel").click({ button: "middle" });
  await link(page, "rel").focus();
  await page.keyboard.press("Enter");
  await expectStayed(page, dialogs, ["b c.md", "b c.md", "b c.md", "b c.md"]);
});

test("AT-LNK-13 INV-124: an empty address does not reload the page, and a link in a diagram counts too", async ({ page }) => {
  const dialogs = await open(page);
  await link(page, "empty").click();
  await page.locator("#preview .mermaid .node", { hasText: "Node_A" }).click();
  await expectStayed(page, dialogs, ["", "m.md"]);
});

test("AT-LNK-14 INV-124: unsaved changes and edit mode stay", async ({ page }) => {
  const dialogs = await open(page);
  await page.click("#editBtn");
  await page.locator("#preview p", { hasText: /^para$/ }).click();
  const editor = page.locator("textarea.md-block-editor");
  await editor.pressSequentially("EDITED");
  await link(page, "rel").click();
  await expectStayed(page, dialogs, ["b c.md"]);
  await expect(page.locator("#preview")).toContainText("EDITED");
  await expect(page).toHaveTitle(/^\* /);
  await expect(page.locator(".edit-palette")).toBeVisible();
});

test("AT-LNK-15 INV-124 (1): a link to a place in the document works as before", async ({ page }) => {
  const dialogs = await open(page);
  await link(page, "jump").click();
  await expect(page).toHaveURL(/#anchor-x$/);
  await expect(page.locator("#preview h1")).toHaveText("Links");
  expect(dialogs).toEqual([]);
});
