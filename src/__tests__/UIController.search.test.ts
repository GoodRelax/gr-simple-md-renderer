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
  default: { setupModal: vi.fn(), show: vi.fn(), hide: vi.fn() },
}));

import { showToast } from "../js/utils.ts";
import { CONFIG } from "../js/config.ts";
import { TYPING_PAUSE_MS } from "../js/classes/DocumentFind.ts";
import { setupApp, dropEvent, settle } from "./helpers/appStack.ts";
import { keydown, pointer } from "./helpers/editDom.ts";
import type { TestApp } from "./helpers/appStack.ts";
import type SpellPanel from "../js/classes/SpellPanel.ts";

// Why: Search is tested as UIController wires it (INV-80, 5.11, owner rulings S4, S6, S8, S9, S11), and jsdom has no layout, so scrolling is stubbed.

let app: TestApp;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function withFile(name: string, text: string) {
  document.dispatchEvent(dropEvent(new File([text], name, { lastModified: 1000 }), null));
  await settle();
}

function type(value: string) {
  app.searchEl.input.value = value;
  app.searchEl.input.dispatchEvent(new Event("input", { bubbles: true }));
}

beforeEach(async () => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  Element.prototype.scrollIntoView = vi.fn();
  Range.prototype.getBoundingClientRect = () => ({ top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 }) as DOMRect;
  Range.prototype.getClientRects = () => [{}] as unknown as DOMRectList;
  vi.mocked(showToast).mockClear();
  app = await setupApp({ withSearch: true, withIndex: true });
});

afterEach(() => {
  app?.teardown();
  app = null as unknown as TestApp;
  delete (Element.prototype as Partial<Element>).scrollIntoView;
  delete (Range.prototype as Partial<Range>).getBoundingClientRect;
  delete (Range.prototype as Partial<Range>).getClientRects;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("AT-SRCH-12 (INV-80 (5)(6)(7), 11-c, 5.11) UIController and Search", () => {
  it("(a) INV-80, 5.11 should open Search on f in the Markdown and the code view, also in edit mode, and not in an input or the initial state (S8)", async () => {
    expect(app.searchEl.button.disabled).toBe(true);
    keydown(document.body, "f");
    expect(app.search.isShown()).toBe(false);

    await withFile("doc.md", "# A\n\nsome text\n");
    expect(app.searchEl.button.disabled).toBe(false);
    keydown(app.elements.editor, "f");
    expect(app.search.isShown()).toBe(false);
    const f = keydown(document.body, "f");
    expect(app.search.isShown()).toBe(true);
    expect(f.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(app.searchEl.input);
    app.search.hide();

    keydown(document.body, "e");
    expect(app.ui.palette.isShown()).toBe(true);
    keydown(document.body, "f");
    expect(app.search.isShown()).toBe(true);
    app.search.hide();

    await withFile("code.py", "print(1)\n");
    expect(app.searchEl.button.disabled).toBe(false);
    expect(app.searchEl.replaceRow.hidden).toBe(true);
    expect(app.search.isShown()).toBe(false);
    keydown(document.body, "f");
    expect(app.search.isShown()).toBe(true);
  });

  it("(b) INV-80 (7): should open Search on Ctrl+F (Mac: Cmd+F) in edit mode only, also from a block editor, and leave the key to the browser outside edit mode (S6)", async () => {
    await withFile("doc.md", "# A\n\nsome text\n");
    const outside = keydown(document.body, "f", { ctrlKey: true, code: "KeyF" });
    expect(outside.defaultPrevented).toBe(false);
    expect(app.search.isShown()).toBe(false);

    keydown(document.body, "e");
    const { el } = app.block((b) => b.type === "paragraph");
    pointer(el, "pointerdown");
    pointer(el, "pointerup");
    el.click();
    await settle();
    const editor = app.blockEditor();
    expect(editor).not.toBeNull();
    editor.focus();
    const inEditor = keydown(editor, "f", { ctrlKey: true, code: "KeyF" });
    expect(inEditor.defaultPrevented).toBe(true);
    expect(app.search.isShown()).toBe(true);
    app.teardown();
    app = await setupApp({ withSearch: true, isApple: true });
    await withFile("doc.md", "# A\n\nsome text\n");
    keydown(document.body, "e");
    expect(keydown(document.body, "f", { ctrlKey: true, code: "KeyF" }).defaultPrevented).toBe(false);
    expect(app.search.isShown()).toBe(false);
    expect(keydown(document.body, "f", { metaKey: true, code: "KeyF" }).defaultPrevented).toBe(true);
    expect(app.search.isShown()).toBe(true);
  });

  it("(c) INV-80 (6), INV-77 (4): should close Search at once on Esc in the box, and on Esc outside close the palette, then Search, then the Index (S9, S11)", async () => {
    await withFile("doc.md", "# A\n\nsome text\n");
    keydown(document.body, "e");
    keydown(document.body, "i");
    keydown(document.body, "f");
    const inBox = keydown(app.searchEl.input, "Escape");
    expect(inBox.defaultPrevented).toBe(true);
    expect(app.search.isShown()).toBe(false);
    expect(app.ui.palette.isShown()).toBe(true);

    keydown(document.body, "f");
    app.searchEl.input.blur();
    keydown(document.body, "Escape");
    expect([app.ui.palette.isShown(), app.search.isShown(), app.index.isShown()]).toEqual([false, true, true]);
    keydown(document.body, "Escape");
    expect([app.search.isShown(), app.index.isShown()]).toEqual([false, true]);
    keydown(document.body, "Escape");
    expect(app.index.isShown()).toBe(false);
  });

  it("(e) INV-80 (6), INV-53 should close only the popover on the first Esc in the box with a palette popover open, and close Search on the next one (review L17)", async () => {
    await withFile("doc.md", "# A\n\nsome text\n");
    keydown(document.body, "e");
    keydown(document.body, "f");
    app.searchEl.input.focus();
    const mermaidButton = app.paletteRoot().querySelector("#paletteMermaid") as HTMLElement;
    pointer(mermaidButton, "pointerdown", { x: 0, y: 0 });
    pointer(mermaidButton, "pointerup", { x: 0, y: 0 });
    const popover = document.querySelector("#paletteMermaidMenu") as HTMLElement;
    expect(popover.hidden).toBe(false);
    expect(document.activeElement).toBe(app.searchEl.input);
    const first = keydown(app.searchEl.input, "Escape");
    expect(first.defaultPrevented).toBe(true);
    expect(popover.hidden).toBe(true);
    expect(app.search.isShown()).toBe(true);
    keydown(app.searchEl.input, "Escape");
    expect(app.search.isShown()).toBe(false);
    expect(app.ui.palette.isShown()).toBe(true);
  });

  it("(d) INV-80 (5)(7), 11-c should apply the open block first on a replace (11-c commitRequested) as one Undo, leave Ctrl+Z in the box to the box, and let replace follow edit mode (S4)", async () => {
    await withFile("doc.md", "# A\n\nsome text\n\nmore text\n");
    keydown(document.body, "f");
    expect(app.searchEl.replaceOne.disabled).toBe(true);
    keydown(app.searchEl.input, "Escape");

    keydown(document.body, "e");
    expect(app.searchEl.replaceOne.disabled).toBe(false);
    const { el } = app.block((b) => b.raw.startsWith("some"));
    pointer(el, "pointerdown");
    pointer(el, "pointerup");
    el.click();
    await settle();
    const editor = app.blockEditor();
    editor.value = "some edited text";
    editor.dispatchEvent(new Event("input", { bubbles: true }));

    keydown(editor, "f", { ctrlKey: true, code: "KeyF" });
    type("text");
    await wait(TYPING_PAUSE_MS + 50);
    const dispatch = vi.spyOn(app.ui.blockEdit, "dispatch");
    app.searchEl.replaceInput.value = "words";
    app.searchEl.replaceAll.click();
    await settle();
    expect(dispatch).toHaveBeenCalledWith("commitRequested", null, expect.any(Function), undefined);
    expect(app.drawing.body.getBody()).toBe("# A\n\nsome edited words\n\nmore words\n");
    expect(showToast).toHaveBeenCalledWith(CONFIG.messages.find.replaced(2), expect.anything());

    const inBox = keydown(app.searchEl.input, "z", { ctrlKey: true, code: "KeyZ" });
    expect(inBox.defaultPrevented).toBe(false);
    app.searchEl.input.blur();
    keydown(document.body, "z", { ctrlKey: true, code: "KeyZ" });
    await settle();
    expect(app.drawing.body.getBody()).toBe("# A\n\nsome edited text\n\nmore text\n");

    keydown(document.body, "e"); // Why: The palette hides, so nothing can be replaced.
    expect(app.searchEl.replaceAll.disabled).toBe(true);
  });

  it("(f) INV-80 (5), INV-113 (7): should let Replace and the spelling suggestions follow the palette however it shows or hides: an empty document, Esc, a double-click, Clear (beta7: only [Edit] did)", async () => {
    const spell = { setReplaceEnabled: vi.fn(), setMode: vi.fn(), refresh: vi.fn(), isShown: () => false, hide: vi.fn() };
    app.ui.spellPanel = spell as unknown as SpellPanel;
    const spellEnabled = () => spell.setReplaceEnabled.mock.lastCall?.[0];

    await app.ui.toggleEditPalette(); // Why: [Edit] on an empty #editor makes the empty document (11-c emptyDocumentStarted).
    await settle();
    expect(app.ui.palette.isShown()).toBe(true);
    expect(app.blockEditor()).not.toBeNull();
    expect(app.searchEl.replaceOne.disabled).toBe(false);
    expect(spellEnabled()).toBe(true);

    keydown(app.blockEditor(), "Escape");
    keydown(document.body, "Escape"); // Why: This Esc is the escapePressed of 11-c, which hides the palette.
    expect(app.ui.palette.isShown()).toBe(false);
    expect(app.searchEl.replaceOne.disabled).toBe(true);
    expect(spellEnabled()).toBe(false);

    await withFile("doc.md", "# A\n\nsome text\n");
    const { el } = app.block((b) => b.raw.startsWith("some"));
    (el.firstElementChild as Element).dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
    expect(app.ui.palette.isShown()).toBe(true);
    expect(app.searchEl.replaceOne.disabled).toBe(false);
    expect(spellEnabled()).toBe(true);

    app.ui.opening.clearDocument(); // Spec: 11-c.
    expect(app.ui.palette.isShown()).toBe(false);
    expect(app.searchEl.replaceOne.disabled).toBe(true);
    expect(spellEnabled()).toBe(false);
  });
});
