import { CONFIG } from "../src/js/config.ts";
import { test, expect, pausedForKey, renderMarkdown, settled, touchDevice, tapOn } from "./fixtures.js";

// Spec: INV-30, INV-124, INV-126 (5), INV-29, 3.5.
// Why: Where a click lands after the page moved under the pointer is the browser's choice, so only real presses show it.

const FILLER = Array.from({ length: 60 }, (_, i) => `para ${i}`).join("\n\n");
const SITE = "https://site.example/";
const CONTROLS = `[jump](#chapter-2) [rel](b.md) [site](${SITE}) words after`;
const TEXT = ["# Start", "edit me", CONTROLS, "<details><summary>More</summary>\n\nInside\n\n</details>", "![pic](https://img.example/p.png)", FILLER, "## Chapter 2", FILLER].join("\n\n");
const LATE_EVENTS_MS = 450;
// Why: The browser sends its last events a while after a press, and nothing tells that all of them have come.
const lateEventsPassed = (page) => page.waitForTimeout(LATE_EVENTS_MS);

const editor = (page) => page.locator("textarea.md-block-editor");
const link = (page, text) => page.locator("#preview a", { hasText: new RegExp(`^${text}$`) });
const coarse = () => window.matchMedia("(any-pointer: coarse)").matches;

/** Summary: The function shall return how far the heading is below the top of what is shown. */
const belowTop = async (page) => {
  const isTouch = await page.evaluate(coarse);
  return page.locator("#preview h2").evaluate((el, sel) => Math.round(el.getBoundingClientRect().top - (sel === "#topbar" ? document.querySelector(sel).getBoundingClientRect().bottom : document.querySelector(sel).getBoundingClientRect().top)), isTouch ? "#topbar" : "#preview");
};
const expectAtHeading = (page) => expect.poll(async () => Math.abs((await belowTop(page)) - 8)).toBeLessThanOrEqual(2);

/** Summary: The function shall show the text, answer requests to the site, refuse to load images, and return the dialogs. */
async function open(page, context, text = TEXT) {
  // Why: Where a folder can be picked, a relative link opens a file (INV-149, checked in linkedDocument.e2e.js); without it every browser gives the alert of INV-124 (2).
  await page.addInitScript(() => Object.defineProperty(window, "showDirectoryPicker", { configurable: true, value: undefined }));
  const dialogs = [];
  page.on("dialog", (dialog) => {
    dialogs.push([dialog.type(), dialog.message()]);
    if (dialog.type() === "confirm") dialog.dismiss();
    else dialog.accept();
  });
  await context.route(`${SITE}**`, (route) => route.fulfill({ contentType: "text/html", body: "<title>site</title>" }));
  await page.goto("/");
  await renderMarkdown(page, text);
  await settled(page);
  return dialogs;
}

/** Summary: The function shall open the paragraph at the start and make it longer, so that its commit moves what is below. */
async function edit(page) {
  await page.locator("#preview p", { hasText: /^edit me$/ }).click();
  await editor(page).fill("edit me\nmore");
  await settled(page);
}

/** Summary: The function shall press the mouse button for as long as a person does. */
async function pressFor(page, target, options = {}) {
  await target.click({ delay: 80, ...options });
}

const expectCommitted = async (page) => {
  await expect(editor(page)).toHaveCount(0);
  await expect(page.locator("#preview")).toContainText("more");
};

test.describe("a press while a changed block is open", () => {
  test.beforeEach(async ({ page, context }) => {
    page.dialogs = await open(page, context);
    await page.click("#editBtn");
    await settled(page);
    await edit(page);
  });

  test("INV-30, INV-126 (5) should commit the changed block and go to the heading at a press on a link to it", async ({ page }) => {
    await pressFor(page, link(page, "jump"));
    await expectAtHeading(page);
    await page.waitForTimeout(CONFIG.rendering.stabilityTimeout + 100); // Why: The render of the commit puts its place back at most stabilityTimeout later, and nothing tells that it did.
    await expectAtHeading(page);
    await expectCommitted(page);
    expect(page.dialogs).toEqual([]);
  });

  for (const [how, options] of [["a click", {}], ["a middle click", { button: "middle" }], ["Ctrl+click", { modifiers: ["ControlOrMeta"] }]]) {
    test(`INV-30, INV-124 should give one alert at ${how} on a relative link`, async ({ page, context }) => {
      await pressFor(page, link(page, "rel"), options);
      await expect.poll(() => page.dialogs).toEqual([["alert", CONFIG.messages.link.notOpened("b.md")]]);
      // Spec: INV-124 (6), INV-30.
      // Why: A commit would come with the browser's later events, so the editor is looked at after them.
      await lateEventsPassed(page);
      await expect(editor(page)).toHaveValue("edit me\nmore");
      await expect(editor(page)).toBeFocused();
      expect(context.pages()).toHaveLength(1);
    });
  }

  test("INV-30 should follow a link to a site once at a click, after the question about unsaved changes", async ({ page, browserName }) => {
    await pressFor(page, link(page, "site"));
    await page.waitForURL(SITE);
    // Why: The WebKit of Playwright asks nothing, with or without an open block (measured 2026-12-21).
    expect(page.dialogs.map(([type]) => type)).toEqual(browserName === "webkit" ? [] : ["beforeunload"]);
  });

  test.describe("a click that may open a new tab", () => {
    // Why: WebKit looks up the made-up site for the new tab and says on the console that there is none (seen 2026-12-24).
    test.use({ allowPageProblems: { texts: [/^console\.error: Failed to load resource: Could not resolve hostname$/] } });

    // Why: What a browser of Playwright does with such a click differs (Chromium asks the site from a tab the test cannot see, Firefox opens it 20 s later, WebKit follows a middle click in the same tab), so the test sees that the link gets its one click, not stopped, after the commit.
    for (const [how, type, options] of [["a middle click", "auxclick", { button: "middle" }], ["Ctrl+click", "click", { modifiers: ["ControlOrMeta"] }]]) {
      test(`INV-30 should bring ${how} on a link to a site to the link once, after the commit`, async ({ page, browserName }) => {
        const clicks = [];
        const asked = [];
        await page.exposeFunction("__clicked", (click) => clicks.push(click));
        page.context().on("request", (request) => request.url().startsWith(SITE) && asked.push(request.url()));
        await page.evaluate(() => {
          for (const name of ["click", "auxclick"]) {
            window.addEventListener(name, (e) => window.__clicked([name, e.target.closest("a")?.textContent, e.defaultPrevented, document.querySelectorAll("textarea.md-block-editor").length]));
          }
        });
        await pressFor(page, link(page, "site"), options);
        await expect.poll(() => clicks).toEqual([[type, "site", false, 0]]);
        if (browserName === "chromium") await expect.poll(() => asked).toEqual([SITE]);
        await lateEventsPassed(page);
        expect(clicks).toHaveLength(1);
      });
    }
  });

  test("INV-30 should open the details at a press on their summary, and ask once at a press on an image placeholder", async ({ page }) => {
    await pressFor(page, page.locator("#preview summary"));
    await expect(page.locator("#preview details")).toHaveJSProperty("open", true);
    await expectCommitted(page);
    await page.locator("#preview p", { hasText: /more/ }).click();
    await editor(page).fill("edit me");
    await settled(page);
    await pressFor(page, page.locator("#preview .external-image-placeholder"));
    await expect.poll(() => page.dialogs.map(([type]) => type)).toEqual(["confirm"]);
    await expect(editor(page)).toHaveCount(0);
  });

  test("INV-30 should commit the block and follow nothing for a press dragged off the link", async ({ page, context }) => {
    const box = await link(page, "jump").boundingBox();
    await page.mouse.move(box.x + 5, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 60, box.y + 120, { steps: 6 });
    await page.mouse.up();
    await expectCommitted(page);
    await settled(page);
    // Why: The render has ended, and a view that comes back later would hide that the press followed the link.
    expect(await page.locator("#preview").evaluate((el) => el.scrollTop)).toBe(0);
    expect(page.dialogs).toEqual([]);
    expect(context.pages()).toHaveLength(1);
  });
});

test("INV-30, INV-124, INV-126 (5) should follow a link at Enter in edit mode, and leave an open block open", async ({ page, context }) => {
  const dialogs = await open(page, context);
  const enterBoth = async () => {
    await link(page, "rel").focus();
    await pausedForKey(page);
    await page.keyboard.press("Enter");
    await expect.poll(() => dialogs.splice(0)).toEqual([["alert", CONFIG.messages.link.notOpened("b.md")]]);
    await link(page, "jump").focus();
    await pausedForKey(page);
    await page.keyboard.press("Enter");
    await expectAtHeading(page);
  };
  await page.click("#editBtn");
  await settled(page);
  await enterBoth();
  await page.locator("#preview").evaluate((el) => (el.scrollTop = 0));
  await edit(page);
  await enterBoth();
  await expect(editor(page)).toHaveValue("edit me\nmore");
});

test("INV-124 should follow nothing when text is selected from beside a link to the link", async ({ page, context }) => {
  const dialogs = await open(page, context);
  const rel = await link(page, "rel").boundingBox();
  const site = await link(page, "site").boundingBox();
  await page.mouse.move(site.x + site.width + 40, site.y + site.height / 2);
  await page.mouse.down();
  await page.mouse.move(rel.x + 4, rel.y + rel.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => window.getSelection().toString())).toContain("site");
  expect(dialogs).toEqual([]);
  expect(new URL(page.url()).pathname).toBe("/");
});

test("3.5 should follow nothing for a drag that pans a diagram and ends on its link, and follow the link at a click", async ({ page, context }) => {
  const rows = Array.from({ length: 14 }, (_, i) => `  N${i}[Node_${i}] --> N${i + 1}[Node_${i + 1}]\n  click N${i} href "b${i}.md"`).join("\n");
  const dialogs = await open(page, context, `# Start\n\n\`\`\`mermaid\nflowchart TD\n${rows}\n\`\`\`\n\n${FILLER}`);
  const node = page.locator("#preview .mermaid .node", { hasText: "Node_3" });
  await expect(node).toBeVisible();
  const box = await node.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - 60, { steps: 6 });
  await page.mouse.up();
  await settled(page);
  await expect.poll(() => page.locator("#preview").evaluate((el) => el.scrollTop)).toBeGreaterThan(30);
  expect(dialogs).toEqual([]);
  await node.click();
  await expect.poll(() => dialogs).toEqual([["alert", CONFIG.messages.link.notOpened("b3.md")]]);
});

test("3.5 should follow a link at Enter after a pan", async ({ page, context }) => {
  const rows = Array.from({ length: 14 }, (_, i) => `  N${i}[Node_${i}] --> N${i + 1}[Node_${i + 1}]`).join("\n");
  const dialogs = await open(page, context, `# Start\n\n\`\`\`mermaid\nflowchart TD\n${rows}\n\`\`\`\n\n[rel](b.md)\n\n${FILLER}`);
  const box = await page.locator("#preview .mermaid .node", { hasText: "Node_3" }).boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - 60, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => page.locator("#preview").evaluate((el) => el.scrollTop)).toBeGreaterThan(30);
  await link(page, "rel").focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => dialogs).toEqual([["alert", CONFIG.messages.link.notOpened("b.md")]]);
});

test.describe("real taps", () => {
  test.use(touchDevice({ width: 820, height: 1180 }));

  /** Summary: The function shall tap and wait until the browser's events after the tap have come. */
  async function tapAndWait(page, browserName, target, position) {
    await tapOn(page, browserName, target, position);
    await lateEventsPassed(page);
  }

  test("INV-30, INV-126 (5) should commit the changed block and go to the heading at a tap on a link while that block is open", async ({ page, context, browserName }) => {
    await open(page, context);
    await tapAndWait(page, browserName, page.locator("#editBtn"));
    await tapAndWait(page, browserName, page.locator("#preview p", { hasText: /^edit me$/ }));
    await editor(page).fill("edit me\n\n- a\n- b\n- c\n\nmore");
    await settled(page);
    await tapAndWait(page, browserName, link(page, "jump"));
    await expectAtHeading(page);
    await expectCommitted(page);
  });

  test("INV-30 should press nothing that moves under the finger at a tap that opens an editor", async ({ page, context, browserName }) => {
    // Why: A picture leaves no gap between links, whatever the height of the diagram is.
    const picture = '<a href="b.md"><img alt="wide" width="700" height="700" src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="></a>';
    const diagram = `\`\`\`mermaid\nflowchart TD\n${"ABCDEFGH".split("").map((c, i, all) => (i ? `  ${all[i - 1]}[Box] --> ${c}[Box]` : "")).filter(Boolean).join("\n")}\n\`\`\``;
    const dialogs = await open(page, context, `# Start\n\n${diagram}\n\n${picture}`);
    const drawn = page.locator("#preview .mermaid");
    await expect(drawn.locator("svg")).toBeVisible();
    await tapAndWait(page, browserName, page.locator("#editBtn"));
    const at = await drawn.evaluate((el) => {
      el.scrollIntoView({ block: "end" });
      const box = el.getBoundingClientRect();
      return { x: box.width / 2, y: box.height - 12, clientY: box.bottom - 12, clientX: box.left + box.width / 2 };
    });
    const scale = browserName === "webkit" ? await page.evaluate(() => window.visualViewport.scale) : 1;
    await page.touchscreen.tap(at.clientX * scale, at.clientY * scale);
    await lateEventsPassed(page);
    await expect(editor(page)).toHaveValue(/^```mermaid/);
    const under = await page.evaluate(({ clientX, clientY }) => document.elementFromPoint(clientX, clientY)?.closest("a")?.getAttribute("href") ?? null, at);
    expect(under, "a link has moved under the finger, so the test means something").not.toBeNull();
    expect(dialogs).toEqual([]);
  });

  // Why: A late library or a theme switch draws a block again at a time of its own, and the page does it here at the press, after the app has seen the press.
  for (const [what, removesFirst, names] of [["one alert for a link made again under the finger", false, ["one.md"]], ["no alert for a link that takes the place of the pressed one, drawn away", true, []]]) {
    test(`INV-30 should give ${what}, at a tap on a link while the page is drawn again`, async ({ page, context, browserName }) => {
      const dialogs = await open(page, context, `# Start\n\n[one](one.md)\n\n[two](two.md)\n\n${FILLER}`);
      await tapAndWait(page, browserName, page.locator("#editBtn"));
      await settled(page);
      await page.evaluate((removes) => {
        window.__clicks = [];
        window.addEventListener("click", (e) => window.__clicks.push(e.target.closest("a")?.textContent), true);
        const redraw = (e) => {
          const block = e.target.closest(".md-block");
          if (removes) block.remove();
          else block.innerHTML = block.innerHTML;
        };
        window.addEventListener("pointerdown", redraw, { once: true });
      }, removesFirst);
      await tapAndWait(page, browserName, link(page, "one"));
      await expect.poll(() => page.evaluate(() => window.__clicks), "the browser made the click, so the test means something").toEqual([removesFirst ? "two" : "one"]);
      expect(dialogs).toEqual(names.map((name) => ["alert", CONFIG.messages.link.notOpened(name)]));
    });
  }
});
