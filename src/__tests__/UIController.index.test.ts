import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return {
    ...actual,
    applyTheme: vi.fn(),
    showToast: vi.fn(),
    waitForDOMStability: vi.fn().mockResolvedValue(true),
  };
});
vi.mock("../js/classes/ModalController.ts", () => ({
  default: { setupModal: vi.fn(), show: vi.fn(), hide: vi.fn(), isAnyOpen: vi.fn(() => false) },
}));

import { setupApp, dropEvent, settle } from "./helpers/appStack.ts";
import { keydown, tap } from "./helpers/editDom.ts";
import ModalController from "../js/classes/ModalController.ts";
import type { TestApp } from "./helpers/appStack.ts";
import { scrollTopUpTo } from "./helpers/scrollLimit.ts";

// Spec: INV-77 (4) (5), 5.11.
// Why: The Index's key, Esc order and availability are tested as UIController wires them (owner rulings T4, T7, T8, 2026-10-25).

let app: TestApp;

async function withFile(name: string, text: string) {
  document.dispatchEvent(dropEvent(new File([text], name, { lastModified: 1000 }), null));
  await settle();
}

beforeEach(async () => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  app = await setupApp({ withIndex: true });
});

afterEach(() => {
  app?.teardown();
  app = null as unknown as TestApp;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("AT-IDX-10 (INV-77 (4)(5), 5.11) UIController and the Index", () => {
  it("(a) INV-77 (5), INV-91: should turn the Index off in the initial state and in a code view without an outline, and on in the Markdown view", async () => {
    expect(app.indexBtn.disabled).toBe(true);
    keydown(document.body, "i");
    expect(app.index.isShown()).toBe(false);

    await withFile("doc.md", "# Title\n\n## Part\n");
    expect(app.indexBtn.disabled).toBe(false);
    keydown(document.body, "i");
    expect(app.index.isShown()).toBe(true);
    expect([...app.indexPanel.querySelectorAll(".index-entry")].map((e) => e.textContent)).toEqual(["Title", "Part"]);

    await withFile("notes.txt", "plain text\n");
    expect(app.indexBtn.disabled).toBe(true);
    expect(app.index.isShown()).toBe(false);
  });

  it("(a) INV-77 (5), INV-91: should turn the Index on in a code view of a language with an outline (.py) and off for one without (.txt), with the code document (as main.ts composes it)", async () => {
    app.teardown();
    const dialog = { askOpen: vi.fn(async () => null), askSaveEncoding: vi.fn(async () => null) };
    app = await setupApp({ withIndex: true, codeDialog: dialog, codeEditor: true });

    await withFile("code.py", "class A:\n    def f(self):\n        pass\n");
    expect(app.indexBtn.disabled).toBe(false);
    keydown(document.body, "i");
    expect(app.index.isShown()).toBe(true);
    expect([...app.indexPanel.querySelectorAll(".index-entry")].map((e) => e.textContent)).toEqual(["class A", "def f()"]);

    await withFile("notes.txt", "plain text\n");
    expect(app.indexBtn.disabled).toBe(true);
    expect(app.index.isShown()).toBe(false);
    expect(dialog.askOpen).not.toHaveBeenCalled(); // Why: The file is UTF-8 with one line ending, so no open dialog comes.
  });

  it("(b) INV-77 (5), INV-14, INV-52: should cycle on i and do nothing with a modifier, in an input and while an insert is pending", async () => {
    await withFile("doc.md", "# Title\n");
    keydown(document.body, "i");
    expect(app.indexBtn.dataset.stage).toBe("full");
    keydown(document.body, "i");
    expect(app.indexBtn.dataset.stage).toBe("current");
    keydown(document.body, "i");
    expect(app.index.isShown()).toBe(false);
    keydown(document.body, "i", { ctrlKey: true });
    expect(app.index.isShown()).toBe(false);
    keydown(app.elements.editor, "i");
    expect(app.index.isShown()).toBe(false);
    vi.spyOn(app.ui.blockEdit, "takeOneKey").mockReturnValue(true);
    keydown(document.body, "i");
    expect(app.index.isShown()).toBe(false);
  });

  it("(c) INV-77 (4), 5.11: should close the palette first and the Index last on Esc (owner ruling T7)", async () => {
    await withFile("doc.md", "# Title\n");
    keydown(document.body, "i");
    keydown(document.body, "e");
    expect(app.ui.palette.isShown()).toBe(true);
    keydown(document.body, "Escape");
    expect(app.ui.palette.isShown()).toBe(false);
    expect(app.index.isShown()).toBe(true);
    keydown(document.body, "Escape", { repeat: true });
    expect(app.index.isShown()).toBe(true);
    keydown(document.body, "Escape");
    expect(app.index.isShown()).toBe(false);
  });

  it("(d) INV-77 (5): should hide the Index and turn it off on Clear", async () => {
    await withFile("doc.md", "# Title\n");
    keydown(document.body, "i");
    app.ui.opening.clearDocument();
    await settle();
    expect(app.index.isShown()).toBe(false);
    expect(app.indexBtn.disabled).toBe(true);
  });
});

describe("INV-144 (1)(3)(7) Index paging in UIController", () => {
  it("AT-IPG-06 should take paging keys while the Index is closed and leave native keys and repeats in their specified cases", async () => {
    await withFile("doc.md", "# Title\n\n## Second\n\n## Third\n");
    const [title, second, third] = app.preview.querySelectorAll("h1, h2");
    const scroll = vi.spyOn(app.index.scrollMemento, "scrollTargetTo").mockImplementation(() => {});
    const range = document.createElement("input");
    range.type = "range";
    const select = document.createElement("select");
    app.preview.append(range, select);

    expect(keydown(document.body, "PageDown", { shiftKey: true }).defaultPrevented).toBe(false);
    expect(keydown(document.body, "ArrowDown", { altKey: true }).defaultPrevented).toBe(false);
    expect(keydown(document.body, "ArrowDown", { ctrlKey: true, isComposing: true }).defaultPrevented).toBe(false);
    expect(keydown(range, "PageDown").defaultPrevented).toBe(false);
    expect(keydown(select, "PageDown").defaultPrevented).toBe(false);
    expect(keydown(app.elements.editor, "PageDown").defaultPrevented).toBe(false);
    expect(scroll).not.toHaveBeenCalled();

    expect(keydown(document.body, "ArrowDown", { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(keydown(document.body, "ArrowDown", { ctrlKey: true, repeat: true }).defaultPrevented).toBe(true);
    expect(keydown(document.body, "PageDown").defaultPrevented).toBe(true);
    expect(keydown(document.body, "PageDown").defaultPrevented).toBe(false);
    expect(keydown(document.body, "PageUp").defaultPrevented).toBe(true);
    expect(keydown(document.body, "PageUp").defaultPrevented).toBe(true);
    expect(scroll.mock.calls).toEqual([[second, 8], [third, 8], [second, 8], [title, 8]]);
    expect(app.index.isShown()).toBe(false);
  });

  it("AT-IPG-07 should page with Option from the Find field on Mac and leave the chord to the browser while a modal is open", async () => {
    app.teardown();
    app = await setupApp({ withIndex: true, withSearch: true, isApple: true });
    await withFile("doc.md", "# Title\n\n## Second\n");
    app.search.open();
    app.index.show();
    const input = app.searchEl.input;
    const next = app.indexPanel.querySelector<HTMLButtonElement>("#indexNextBtn");
    const scroll = vi.spyOn(app.index.scrollMemento, "scrollTargetTo").mockImplementation(() => {});

    expect(next?.title).toBe("Next heading (PgDn)");
    expect(keydown(input, "PageDown").defaultPrevented).toBe(false);
    expect(keydown(input, "ArrowDown", { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(keydown(input, "ArrowDown", { metaKey: true }).defaultPrevented).toBe(false);
    expect(keydown(input, "ArrowDown", { altKey: true, shiftKey: true }).defaultPrevented).toBe(false);
    vi.mocked(ModalController.isAnyOpen).mockReturnValueOnce(true);
    expect(keydown(input, "ArrowDown", { altKey: true }).defaultPrevented).toBe(false);
    expect(scroll).not.toHaveBeenCalled();

    vi.mocked(app.scrollEngine.destroy).mockClear();
    expect(keydown(input, "ArrowDown", { altKey: true }).defaultPrevented).toBe(true);
    expect(scroll).toHaveBeenCalledExactlyOnceWith(app.preview.querySelector("h2"), 8);
    expect(app.scrollEngine.destroy).toHaveBeenCalledBefore(scroll);
  });

  it("AT-IPG-08 should commit an open block before paging and use the new heading in the same turn", async () => {
    await withFile("doc.md", "# Title\n\nText to edit\n\n## Old second\n");
    app.index.show();
    app.ui.toggleEditPalette();
    tap(app.preview.querySelector("p") as HTMLElement);
    const editor = app.blockEditor();
    editor.value = "## New second";
    const scroll = vi.spyOn(app.index.scrollMemento, "scrollTargetTo").mockImplementation(() => {});
    expect(keydown(editor, "PageDown").defaultPrevented).toBe(false);
    expect(app.blockEditor()).toBe(editor);

    expect(keydown(editor, "ArrowDown", { ctrlKey: true }).defaultPrevented).toBe(true);
    const second = app.preview.querySelector("h2");
    expect(second?.textContent).toBe("New second");
    expect(app.blockEditor()).toBeNull();
    expect(scroll).toHaveBeenCalledExactlyOnceWith(second, 8);
  });

  it("AT-IPG-21 should commit an open Markdown block before jumping to the document end", async () => {
    await withFile("doc.md", "# Title\n\nText to edit\n\nLast paragraph.\n");
    app.index.show();
    app.ui.toggleEditPalette();
    tap(app.preview.querySelector("p") as HTMLElement);
    app.blockEditor().value = "Committed text";
    Object.defineProperties(app.preview, {
      scrollHeight: { value: 900 },
      clientHeight: { value: 200 },
      scrollTop: scrollTopUpTo(700),
    });
    const bottom = app.indexPanel.querySelector<HTMLButtonElement>("#indexBottomBtn")!;
    vi.mocked(app.scrollEngine.destroy).mockClear();

    bottom.click();

    expect(app.blockEditor()).toBeNull();
    expect(app.preview.querySelector("p")?.textContent).toBe("Committed text");
    expect(app.scrollEngine.destroy).toHaveBeenCalledOnce();
    expect(app.preview.scrollTop).toBe(700);
    await settle();
    expect(app.preview.scrollTop).toBe(700);
  });

  it("AT-IPG-09 should keep the Current stage when opening another document and start at the top", async () => {
    await withFile("first.md", "# First\n\n## Later\n");
    app.index.cycle();
    app.index.cycle();
    app.preview.scrollTop = 120;

    await withFile("second.md", "Opening paragraph.\n\n## Section\n");

    expect(app.preview.scrollTop).toBe(0);
    expect(app.indexBtn.dataset.stage).toBe("current");
    await vi.waitFor(() => expect(app.indexPanel.querySelector("#indexCurrentBtn")?.textContent).toBe("(Top)"));
  });

  it("AT-IPG-11 should keep the clamped jump when paging closes an unchanged paragraph", async () => {
    await withFile("doc.md", "# A\n\n## B\n\n## C\n\nLast paragraph.\n");
    const [b, c] = app.preview.querySelectorAll("h2");
    vi.spyOn(b, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 40, 50, 16));
    vi.spyOn(c, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 80, 50, 16));
    const scroll = vi.spyOn(app.index.scrollMemento, "scrollTargetTo").mockImplementation(() => {});

    expect(keydown(document.body, "ArrowDown", { ctrlKey: true }).defaultPrevented).toBe(true);
    app.ui.toggleEditPalette();
    tap(app.preview.querySelector("p") as HTMLElement);
    const editor = app.blockEditor();
    expect(editor.value).toBe("Last paragraph.");

    expect(keydown(editor, "ArrowDown", { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(app.blockEditor()).toBeNull();
    expect(scroll.mock.calls).toEqual([[b, 8], [c, 8]]);
  });

  it("AT-IPG-12 should open at Top when another file differs only in the block before the title", async () => {
    await withFile("first.md", "<!-- Hidden introduction -->\n\n# Title\n\n## Section\n");
    app.index.cycle();
    app.index.cycle();
    const titleBlock = app.preview.querySelector("h1")!.parentElement!;
    const memento = app.index.scrollMemento;
    vi.spyOn(memento, "captureBlockPlace").mockReturnValue({
      element: titleBlock, index: 1, count: app.preview.childElementCount, offsetTop: -120,
    });
    const hold = vi.spyOn(memento, "holdPlace");
    app.preview.scrollTop = 120;

    await withFile("second.md", "Visible introduction.\n\n# Title\n\n## Section\n");

    expect(hold).toHaveBeenCalledExactlyOnceWith(null);
    expect(app.preview.scrollTop).toBe(0);
    expect(app.indexBtn.dataset.stage).toBe("current");
    await vi.waitFor(() => expect(app.indexPanel.querySelector("#indexCurrentBtn")?.textContent).toBe("(Top)"));
  });

  it.each([true, false])("AT-IPG-13 should recognize the paging modifier reporting AltGraph only on Apple (%s)", async (isApple) => {
    app.teardown();
    app = await setupApp({ withIndex: true, isApple });
    await withFile("doc.md", "# A\n\n## B\n");
    vi.spyOn(KeyboardEvent.prototype, "getModifierState").mockImplementation((key) => key === "AltGraph");
    const scroll = vi.spyOn(app.index.scrollMemento, "scrollTargetTo").mockImplementation(() => {});

    const press = keydown(document.body, "ArrowDown", { altKey: isApple, ctrlKey: !isApple });
    expect(press.defaultPrevented).toBe(isApple);
    expect(scroll.mock.calls).toEqual(isApple ? [[app.preview.querySelector("h2"), 8]] : []);
  });

  it("AT-IPG-14 should restore a heading omitted when Full was first built during its edit", async () => {
    await withFile("doc.md", "# A\n\n## B\n\n## C\n");
    app.ui.toggleEditPalette();
    tap(app.preview.querySelector("h2") as HTMLElement);
    expect(app.blockEditor().value).toBe("## B");
    app.indexBtn.focus();
    keydown(app.indexBtn, "i");
    const labels = () => [...app.indexPanel.querySelectorAll(".index-entry")].map((entry) => entry.textContent);
    expect(labels()).toEqual(["A", "C"]);

    keydown(app.indexBtn, "Escape");

    expect(app.blockEditor()).toBeNull();
    await vi.waitFor(() => expect(labels()).toEqual(["A", "B", "C"]));
    const scroll = vi.spyOn(app.index.scrollMemento, "scrollTargetTo").mockImplementation(() => {});
    expect(keydown(app.indexBtn, "ArrowDown", { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(scroll).toHaveBeenCalledExactlyOnceWith(app.preview.querySelector("h2"), 8);
  });

  it("AT-IPG-15 should leave an open edit alone when an aria-disabled pager button is activated", async () => {
    await withFile("doc.md", "# A\n\nLast paragraph.\n");
    app.index.show();
    const next = app.indexPanel.querySelector<HTMLButtonElement>("#indexNextBtn")!;
    expect(next.getAttribute("aria-disabled")).toBe("true");
    app.ui.toggleEditPalette();
    tap(app.preview.querySelector("p") as HTMLElement);
    const editor = app.blockEditor();
    editor.value = "## New destination";
    const scroll = vi.spyOn(app.index.scrollMemento, "scrollTargetTo").mockImplementation(() => {});

    next.click();
    expect(app.blockEditor()).toBe(editor);
    tap(next);
    next.click();
    expect(app.blockEditor()).toBe(editor);
    expect(scroll).not.toHaveBeenCalled();
  });

  it("AT-IPG-16 should suppress repeats only when that PageDown press paged", async () => {
    await withFile("doc.md", "# A\n\n## B\n");
    const scroll = vi.spyOn(app.index.scrollMemento, "scrollTargetTo").mockImplementation(() => {});

    expect(keydown(document.body, "PageDown").defaultPrevented).toBe(true);
    expect(keydown(document.body, "PageDown", { repeat: true }).defaultPrevented).toBe(true);
    expect(scroll).toHaveBeenCalledExactlyOnceWith(app.preview.querySelector("h2"), 8);

    document.body.dispatchEvent(new KeyboardEvent("keyup", { key: "PageDown", bubbles: true }));
    expect(keydown(document.body, "PageDown").defaultPrevented).toBe(false);
    expect(keydown(document.body, "PageDown", { repeat: true }).defaultPrevented).toBe(false);
    expect(scroll).toHaveBeenCalledTimes(1);
  });

  it("AT-IPG-17 should forget a clamped jump after scrolling away and back with the Index closed", async () => {
    await withFile("doc.md", "# Title\n\n## Second\n\n## Third\n");
    const [title, second, third] = app.preview.querySelectorAll("h1, h2");
    vi.spyOn(title, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, 20 - app.preview.scrollTop, 50, 16));
    vi.spyOn(second, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, 80 - app.preview.scrollTop, 50, 16));
    vi.spyOn(third, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, 110 - app.preview.scrollTop, 50, 16));
    const scroll = vi.spyOn(app.index.scrollMemento, "scrollTargetTo").mockImplementation(() => {
      app.preview.scrollTop = 30;
    });

    app.preview.scrollTop = 20;
    expect(app.index.isShown()).toBe(false);
    expect(keydown(document.body, "PageDown").defaultPrevented).toBe(true);
    app.preview.dispatchEvent(new Event("scroll"));
    expect(keydown(document.body, "PageDown").defaultPrevented).toBe(true);

    app.preview.scrollTop = 25;
    app.preview.dispatchEvent(new Event("scroll"));
    app.preview.scrollTop = 30;
    app.preview.dispatchEvent(new Event("scroll"));
    expect(keydown(document.body, "PageDown").defaultPrevented).toBe(true);
    expect(scroll.mock.calls).toEqual([[second, 8], [third, 8], [second, 8]]);
  });

  it("AT-IPG-18 should page repeatedly in Full without walking the unchanged preview again", async () => {
    await withFile("doc.md", "# Title\n\n## Second\n\n## Third\n\n## Fourth\n\n## Fifth\n");
    const firstChild = vi.spyOn(app.preview, "firstElementChild", "get");
    const iterateChildren = vi.spyOn(app.preview.children, Symbol.iterator);
    const markedHeading = () => app.indexPanel.querySelector('[aria-current="true"]')?.textContent;
    app.index.show();

    expect(keydown(document.body, "PageDown").defaultPrevented).toBe(true);
    await vi.waitFor(() => expect(markedHeading()).toBe("Second"));
    firstChild.mockClear();
    iterateChildren.mockClear();

    for (const label of ["Third", "Fourth", "Fifth"]) {
      expect(keydown(document.body, "PageDown").defaultPrevented).toBe(true);
      await vi.waitFor(() => expect(markedHeading()).toBe(label));
    }
    expect(firstChild).not.toHaveBeenCalled();
    expect(iterateChildren).not.toHaveBeenCalled();
  });
});
