import { dropFile, expect, renderMarkdown, settled, test } from "./fixtures.js";

// Spec: SC-45, INV-124, INV-149, FS-46, PRT-U40, PRT-U41, PRT-U42.

test.skip(({ browserName }) => browserName !== "chromium", "opening linked documents with the folder picker is checked in Chromium");
test.use({ allowPageProblems: { texts: [
  /^console\.error: Linked channel send for tab \d+ failed DataCloneError$/,
  /^console\.error: Linked opening \d+ failed NotAllowedError$/,
] } });

const PARAGRAPHS = Array.from({ length: 35 }, (_, i) => `Paragraph ${i + 1}`).join("\n\n");
const SOURCE = [
  "# Source",
  PARAGRAPHS,
  "edit me",
  "[Same folder](b%20copy.MD?raw=1#section) [Outside](../notes/c.MARKDOWN) [Other note](../notes/d.md)",
  "[Root](/b.md) [Image](image.png) [Missing](missing.md) [Denied](denied.md)",
  PARAGRAPHS,
].join("\n\n");

const FILES = {
  "work/docs/a.md": SOURCE,
  "work/docs/b copy.MD": `# Linked file\n\n[Next](next.md)\n\n${PARAGRAPHS}\n\n## Section\n\n${PARAGRAPHS}`,
  "work/docs/next.md": "# Next in docs",
  "work/docs/denied.md": "This file cannot be read.",
  "work/notes/c.MARKDOWN": "# First note",
  "work/notes/d.md": "# Other note",
};

const OUTSIDE = "c.MARKDOWN is outside the folder you chose. Choose a higher folder and open it?";
const NO_FOLDER_ACCESS = "Folder access couldn't be shared. Choose a folder when you open the next link.";
const link = (page, name) => page.locator("#preview").getByRole("link", { name, exact: true });
const scrollTop = (page) => page.locator("#preview").evaluate((preview) => preview.scrollTop);

/**
 * Summary: The function shall give the browser tests a folder picker and handles backed by the fixture files.
 * Why: Playwright cannot drive the native directory dialog. The handles have methods, so the real BroadcastChannel cannot clone them, but can still transfer the real File.
 */
async function installFolders(context) {
  await context.addInitScript((files) => {
    const paths = new WeakMap();
    const dirs = new Set(["work", "work/docs", "work/notes"]);
    const state = { selected: "work/docs", picks: [] };
    window.__linkedFolders = state;

    function file(path) {
      const name = path.split("/").at(-1);
      const handle = {
        kind: "file",
        name,
        queryPermission: async () => "granted",
        isSameEntry: async (other) => paths.get(other) === path,
        async getFile() {
          if (name === "denied.md") throw new DOMException("Read denied", "NotAllowedError");
          return new File([files[path]], name, { lastModified: 1_000_000_000_000 });
        },
      };
      paths.set(handle, path);
      return handle;
    }

    function folder(path) {
      const handle = {
        kind: "directory",
        name: path.split("/").at(-1),
        queryPermission: async () => "granted",
        isSameEntry: async (other) => paths.get(other) === path,
        async resolve(other) {
          const target = paths.get(other);
          if (target === path) return [];
          const prefix = `${path}/`;
          return target?.startsWith(prefix) ? target.slice(prefix.length).split("/") : null;
        },
        async getDirectoryHandle(name) {
          const child = `${path}/${name}`;
          if (!dirs.has(child)) throw new DOMException("Folder missing", "NotFoundError");
          return folder(child);
        },
        async getFileHandle(name) {
          const child = `${path}/${name}`;
          if (!Object.hasOwn(files, child)) throw new DOMException("File missing", "NotFoundError");
          return file(child);
        },
      };
      paths.set(handle, path);
      return handle;
    }

    window.showDirectoryPicker = async (options) => {
      state.picks.push({ startIn: options?.startIn?.name ?? null, mode: options?.mode ?? "read" });
      if (!state.selected) throw new DOMException("Picker cancelled", "AbortError");
      return folder(state.selected);
    };
    DataTransferItem.prototype.getAsFileSystemHandle = async function () {
      return this.getAsFile()?.name === "a.md" ? file("work/docs/a.md") : null;
    };
  }, FILES);
}

/** Summary: The function shall collect the old tab's dialogs and choose which confirmations to accept. */
function watchDialogs(page, acceptConfirm = () => false) {
  const shown = [];
  page.on("dialog", async (dialog) => {
    const type = dialog.type();
    shown.push([type, dialog.message()]);
    if (type === "confirm" && !acceptConfirm()) await dialog.dismiss();
    else await dialog.accept();
  });
  return shown;
}

const picksOf = (page) => page.evaluate(() => window.__linkedFolders.picks);

async function chooseFolder(page, path) {
  await page.evaluate((selected) => {
    window.__linkedFolders.selected = selected;
  }, path);
}

async function dropSource(page) {
  await page.goto("/");
  await dropFile(page, { name: "a.md", text: SOURCE });
  await expect(page.locator("#preview h1")).toHaveText("Source");
}

/** Summary: The function shall wait for a real popup and verify its document and detached opener. */
async function openLinked(page, press, heading) {
  const [other] = await Promise.all([page.waitForEvent("popup"), press()]);
  await expect(other.locator("#preview h1")).toHaveText(heading);
  await expect.poll(() => other.evaluate(() => window.opener === null)).toBe(true);
  expect(other.url()).toBe(page.url());
  return other;
}

test("AT-LKD-20 (INV-149) should open relative Markdown in new tabs and keep the old editor and scroll", async ({ page, context }) => {
  await installFolders(context);
  const dialogs = watchDialogs(page);
  await dropSource(page);
  await page.locator("#editBtn").click();
  await page.locator("#preview p", { hasText: /^edit me$/ }).click();
  const editor = page.locator("textarea.md-block-editor");
  await editor.pressSequentially("EDITED");
  await expect(editor).toHaveValue(/EDITED/);
  const same = link(page, "Same folder");
  await same.scrollIntoViewIfNeeded();
  await settled(page);
  const before = { url: page.url(), scroll: await scrollTop(page) };

  const other = await openLinked(page, () => same.click(), "Linked file");
  await expect.poll(() => scrollTop(other)).toBe(0);
  await other.close();
  await expect.poll(() => picksOf(page)).toEqual([{ startIn: "a.md", mode: "read" }]);
  await expect(editor).toHaveValue(/EDITED/);
  await expect(page).toHaveTitle(/^\* /);
  await expect(page.locator(".edit-palette")).toBeVisible();
  await expect.poll(() => scrollTop(page)).toBe(before.scroll);
  expect(page.url()).toBe(before.url);

  for (const press of [
    () => same.click({ modifiers: ["ControlOrMeta"] }),
    () => same.click({ modifiers: ["Shift"] }),
    () => same.click({ button: "middle" }),
    () => same.press("Enter"),
  ]) {
    const nextTab = await openLinked(page, press, "Linked file");
    await nextTab.close();
  }
  await expect.poll(() => picksOf(page)).toHaveLength(1);
  expect(dialogs).toEqual([]);
});

test("AT-LKD-21 (INV-149) should preserve the chosen folder on cancel and reuse a higher folder after approval", async ({ page, context }) => {
  await installFolders(context);
  let approve = false;
  const dialogs = watchDialogs(page, () => approve);
  await dropSource(page);
  const same = link(page, "Same folder");
  await (await openLinked(page, () => same.click(), "Linked file")).close();

  const outside = link(page, "Outside");
  await outside.click();
  await expect.poll(() => dialogs).toEqual([["confirm", OUTSIDE]]);
  expect(context.pages()).toHaveLength(1);
  await (await openLinked(page, () => same.click(), "Linked file")).close();
  await expect.poll(() => picksOf(page)).toHaveLength(1);

  approve = true;
  await chooseFolder(page, "work");
  await (await openLinked(page, () => outside.click(), "First note")).close();
  await (await openLinked(page, () => link(page, "Other note").click(), "Other note")).close();
  await expect.poll(() => picksOf(page)).toHaveLength(2);
  expect(dialogs).toEqual([["confirm", OUTSIDE], ["confirm", OUTSIDE]]);
});

test("AT-LKD-22 (INV-149) should open a file when the handles cannot be sent and pick a folder again for its next link", async ({ page, context }) => {
  await installFolders(context);
  const dialogs = watchDialogs(page);
  await page.goto("/");
  await renderMarkdown(page, "# Pasted source\n\n[Open file](b%20copy.MD)");
  const other = await openLinked(page, () => link(page, "Open file").click(), "Linked file");
  await expect(other.locator("#toastContainer").getByText(NO_FOLDER_ACCESS, { exact: true })).toBeVisible();
  await expect.poll(() => picksOf(page)).toEqual([{ startIn: null, mode: "read" }]);
  await expect.poll(() => picksOf(other)).toEqual([]);
  expect(dialogs).toEqual([]);

  await page.close();
  const next = await openLinked(other, () => link(other, "Next").click(), "Next in docs");
  await expect.poll(() => picksOf(other)).toEqual([{ startIn: null, mode: "read" }]);
  await next.close();
});

test("AT-LKD-23 (INV-149) should give one reason for each refusal without moving the source page", async ({ page, context }) => {
  await installFolders(context);
  const dialogs = watchDialogs(page);
  await dropSource(page);
  const url = page.url();
  const expected = [];

  async function refused(name, message) {
    const target = link(page, name);
    await target.scrollIntoViewIfNeeded();
    const before = await scrollTop(page);
    await target.click();
    expected.push(["alert", message]);
    await expect.poll(() => dialogs).toEqual(expected);
    expect(page.url()).toBe(url);
    await expect.poll(() => scrollTop(page)).toBe(before);
    await expect(page.locator("#preview h1")).toHaveText("Source");
  }

  await refused("Image", "GRSMD can only open .md and .markdown files from links.");
  await refused("Root", "Use a relative path such as ./b.md.");
  await expect.poll(() => picksOf(page)).toEqual([]);
  await chooseFolder(page, null);
  await refused("Same folder", "No folder was selected.");
  await chooseFolder(page, "work/docs");
  await refused("Missing", "GRSMD can't find missing.md.");
  await refused("Denied", "GRSMD can't read denied.md.");

  await page.evaluate(() => {
    window.open = () => null;
  });
  await refused("Same folder", "GRSMD couldn't open a new tab. Allow pop-ups and try again.");
  // Why: A failed read may leave a provisional empty tab that needs cleanup.
  await expect.poll(() => context.pages()).toEqual([page]);
});
