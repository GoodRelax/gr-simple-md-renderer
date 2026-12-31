import { afterEach, describe, expect, it, vi } from "vitest";
import type { InsertTarget } from "../js/blockEditPorts.ts";
import { CONFIG } from "../js/config.ts";
import { withHeadingEditPreview } from "../js/headingEditPreview.ts";
import { headingPageKey, zoomKeyStep } from "../js/keyInput.ts";
import { dropEvent, settle, setupApp } from "./helpers/appStack.ts";
import type { TestApp } from "./helpers/appStack.ts";
import { keydown, tap } from "./helpers/editDom.ts";
import { deferred } from "./helpers/fakeFs.ts";

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return { ...actual, applyTheme: vi.fn(), showToast: vi.fn(), waitForDOMStability: vi.fn().mockResolvedValue(true) };
});

let app: TestApp | null = null;

afterEach(() => {
  app?.teardown();
  app = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function openForEditing() {
  const page = await setupApp({ withIndex: true });
  app = page;
  const file = new File(["# Title\n\nParagraph.\n\n## Second\n"], "doc.md");
  document.dispatchEvent(dropEvent(file));
  await settle();
  page.ui.toggleEditPalette();
  return page;
}

function insertWithPendingRender(page: TestApp, raw: string, opens: InsertTarget["opens"]) {
  const pending = deferred<void>();
  const editing = page.drawing.editing;
  const insertBlock = editing.insertBlock.bind(editing);
  vi.spyOn(editing, "insertBlock").mockImplementationOnce((text, at) => ({ ...insertBlock(text, at), rendering: pending.promise }));
  page.ui.blockEdit.dispatch("blockInsertRequested", { kind: "insert", raw, opens });
  return pending;
}

describe("AT-NF2 inserted render waits and paging keys", () => {
  it("AT-NF2-01 (INV-52, 11-k) should run a one-letter shortcut immediately after focus moves during an insert", async () => {
    const page = await openForEditing();
    const pending = insertWithPendingRender(page, CONFIG.edit.tableTemplate, "cell");
    const blockEdit = page.ui.blockEdit;
    expect(blockEdit._currentRenderWaitState).toBe("waitingForInsertedBlock");
    expect(page.index.isShown()).toBe(false);

    page.preview.tabIndex = -1;
    page.preview.focus();
    keydown(page.preview, "i");

    expect(page.index.isShown()).toBe(true);
    expect(blockEdit._currentRenderWaitState).toBe("notWaiting");
    pending.resolve();
    await settle();
    expect(blockEdit.cellState()).toBeNull();
  });

  it.each([
    ["PageUp", "#indexPrevBtn", true],
    ["PageDown", "#indexNextBtn", false],
  ] as const)("AT-NF2-02 (INV-52, INV-144, 11-k) should keep the paged position during a formula insert for %s and %s", async (key, button, isPrevious) => {
    for (const input of [key, button]) {
      const page = await openForEditing();
      try {
        const blockEdit = page.ui.blockEdit;
        const reveal = vi.spyOn(blockEdit.scrollMemento, "reveal");
        const pending = insertWithPendingRender(page, CONFIG.edit.mathBoxesTemplate, "none");
        await page.drawing.queue.rendered();
        const first = page.preview.querySelector("h1")!;
        const second = page.preview.querySelector("h2")!;
        vi.spyOn(page.index.scrollMemento, "shownTopEdge").mockReturnValue(0);
        vi.spyOn(first, "getBoundingClientRect").mockReturnValue(new DOMRect(0, -40, 80, 16));
        vi.spyOn(second, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 8, 80, 16));
        page.preview.scrollTop = isPrevious ? 200 : 0;
        page.index.show();
        const jump = vi.spyOn(page.index.scrollMemento, "scrollTargetTo").mockImplementation(() => {
          page.preview.scrollTop = 120;
        });
        try {
          expect(blockEdit._currentRenderWaitState).toBe("waitingForInsertedBlock");
          if (input === key) expect(keydown(document.body, key).defaultPrevented).toBe(true);
          else page.indexPanel.querySelector<HTMLButtonElement>(button)!.click();
          expect(jump).toHaveBeenCalledExactlyOnceWith(isPrevious ? first : second, 8);
          expect(blockEdit._currentRenderWaitState).toBe("notWaiting");
        } finally {
          pending.resolve();
          await settle();
        }
        expect(reveal).not.toHaveBeenCalled();
        expect(page.preview.scrollTop).toBe(120);
      } finally {
        page.teardown();
        app = null;
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
      }
    }
  });

  it.each(["Ctrl+Down", "the Next button"])("AT-NF2-03 (INV-144, 5.11) should request a commit before paging with %s", async (input) => {
    const page = await openForEditing();
    page.index.show();
    tap(page.preview.querySelector("p")!);
    const editor = page.blockEditor();
    editor.value = "Changed paragraph.";
    const take = vi.spyOn(page.ui.blockEdit, "take");
    const scroll = vi.spyOn(page.index.scrollMemento, "scrollTargetTo").mockImplementation(() => {});

    if (input === "Ctrl+Down") expect(keydown(editor, "ArrowDown", { ctrlKey: true }).defaultPrevented).toBe(true);
    else page.indexPanel.querySelector<HTMLButtonElement>("#indexNextBtn")!.click();

    expect(take).toHaveBeenCalledExactlyOnceWith("commitRequested");
    expect(page.drawing.body.getBody()).toContain("Changed paragraph.");
    expect(page.blockEditor()).toBeNull();
    expect(scroll).toHaveBeenCalledExactlyOnceWith(page.preview.querySelector("h2"), 8);
  });

  it("AT-NF2-06 (INV-144) should consult isShownHtml when reusing a shown heading in the paging preview", async () => {
    const page = await openForEditing();
    const model = page.drawing.body.getModel()!;
    const block = model.getBlocks()[0];
    vi.spyOn(page.drawing.rendering, "getRenderedModel").mockReturnValue(null);
    const shownHtml = vi.spyOn(page.markdownRenderer, "isShownHtml");
    withHeadingEditPreview(page.ui.blockEdit, model, () => true, () => null);
    expect(shownHtml).toHaveBeenCalledWith(block.id, expect.stringContaining("<h1"));
  });

  it.each([
    ["PageUp", {}, false, { direction: -1, isPageKey: true }],
    ["PageDown", {}, false, { direction: 1, isPageKey: true }],
    ["ArrowUp", { ctrlKey: true }, false, { direction: -1, isPageKey: false }],
    ["ArrowDown", { altKey: true }, true, { direction: 1, isPageKey: false }],
    ["PageDown", { ctrlKey: true }, false, null],
  ] as const)("AT-NF2-04 (INV-144) should classify the direction and kind of %s with %j on Apple=%s", (key, modifiers, isApple, expected) => {
    expect(headingPageKey(new KeyboardEvent("keydown", { key, ...modifiers }), isApple)).toEqual(expected);
  });

  it.each([
    ["+", {}, "in"],
    ["-", {}, "out"],
    ["0", {}, "reset"],
    ["0", { ctrlKey: true }, null],
    ["1", {}, null],
  ] as const)("AT-NF2-05 (INV-117) should map the zoom key %s with %j to its command", (key, modifiers, command) => {
    expect(zoomKeyStep(new KeyboardEvent("keydown", { key, ...modifiers }))).toBe(command);
  });
});
