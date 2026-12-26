import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return { ...actual, applyTheme: vi.fn(), waitForDOMStability: vi.fn().mockResolvedValue(true) };
});

import { waitForDOMStability } from "../js/utils.ts";
import { CONFIG } from "../js/config.ts";
import { setupEdit, flush } from "./helpers/editStack.ts";
import { pointer, tap, keydown, trackListeners } from "./helpers/editDom.ts";
import { loadFixtureLf } from "./helpers/samples.ts";
import type { EditStack } from "./helpers/editStack.ts";
import type MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";
import type { MarkdownBlock } from "../js/classes/MarkdownBlockModel.ts";

const DOC = "# Title\n\nHello world.\n\nSecond para.\n\nThird para.\n";
const isPara = (start: string) => (b: MarkdownBlock) => b.type === "paragraph" && b.raw.startsWith(start);

let s: EditStack;
afterEach(() => {
  s?.teardown();
  s = null as unknown as EditStack;
  window.getSelection()?.removeAllRanges();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Summary: The function shall open the block matching pred with a plain click and return {block, el, ta}. */
function openBlock(pred: (block: MarkdownBlock) => boolean) {
  const { block, el } = s.block(pred);
  // Why: A table opens its source from its tab (INV-29 (b)); its cells open in place.
  tap(el.querySelector(":scope > .grsmd-table-tab") ?? el.firstElementChild ?? el);
  return { block, el, ta: s.editor() };
}

describe("AT-BEC opening the editor (INV-29)", () => {
  it("AT-BEC-01 should open a textarea at the paragraph's place with the raw text, focused, on a click on it", async () => {
    s = await setupEdit(DOC);
    const { el } = s.block(isPara("Hello"));
    tap(el.firstElementChild as HTMLElement);
    const ta = s.editor();
    expect(ta).not.toBeNull();
    expect(ta.tagName).toBe("TEXTAREA");
    expect(ta.classList.contains("md-block-editor")).toBe(true);
    expect(el.contains(ta)).toBe(true);
    expect(ta.value).toBe("Hello world.");
    expect(document.activeElement).toBe(ta);
    expect(s.bec.isEditing()).toBe(true);
  });

  it("AT-BEC-02 should open nothing on a click outside edit mode, and still ask for the external image placeholder", async () => {
    s = await setupEdit(loadFixtureLf("external-image.md"), { editMode: false });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const para = s.preview.querySelector(".md-block p") as HTMLElement;
    tap(para);
    expect(s.editor()).toBeNull();
    expect(s.bec.isEditing()).toBe(false);
    const placeholder = s.preview.querySelector(".external-image-placeholder") as HTMLElement;
    expect(placeholder).not.toBeNull();
    tap(placeholder);
    placeholder.click();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(s.editor()).toBeNull();
  });

  it.each([
    [0, 5, true],
    [3, 4, true],
    [0, 6, false],
    [4, 4, false],
  ])("AT-BEC-03 should answer a move of (%i, %i) with opening: %s (Euclidean, activationThresholdPx = 5)", async (dx, dy, opens) => {
    expect(CONFIG.pan.activationThresholdPx).toBe(5);
    s = await setupEdit(DOC);
    const { el } = s.block(isPara("Hello"));
    tap(el.firstElementChild as HTMLElement, { dx, dy });
    expect(s.editor() !== null).toBe(opens);
  });

  it("AT-BEC-04 should open nothing for a secondary button", async () => {
    s = await setupEdit(DOC);
    const { el } = s.block(isPara("Hello"));
    tap(el.firstElementChild as HTMLElement, { button: 2 });
    expect(s.editor()).toBeNull();
  });

  it("AT-BEC-05 should open nothing when a text selection stands at pointerup", async () => {
    s = await setupEdit(DOC);
    const { el } = s.block(isPara("Hello"));
    const p = el.firstElementChild as Element;
    pointer(p, "pointerdown");
    const range = document.createRange();
    range.setStart(p.firstChild as ChildNode, 0);
    range.setEnd(p.firstChild as ChildNode, 5);
    (window.getSelection() as Selection).addRange(range);
    pointer(p, "pointerup");
    expect(s.editor()).toBeNull();
  });

  it.each([
    ["a link", '<a href="#x"><span>t</span></a>'],
    ["a button", "<button><span>t</span></button>"],
    ["an input", '<input type="text">'],
    ["a summary", "<details><summary><span>t</span></summary></details>"],
    ["[role=button]", '<div role="button"><span>t</span></div>'],
    [".external-image-placeholder", '<div class="external-image-placeholder"><span>t</span></div>'],
    [".plantuml-pending", '<div class="plantuml-pending"><span>t</span></div>'],
    [".diagram-copy-btn", '<div class="diagram-copy-btn"><span>t</span></div>'],
  ])("AT-BEC-06a should open nothing for a click inside %s", async (_name, html) => {
    s = await setupEdit(DOC);
    const { el } = s.block(isPara("Hello"));
    const holder = document.createElement("div");
    holder.innerHTML = html;
    el.appendChild(holder);
    const target = (holder.querySelector("span") ?? holder.firstElementChild) as HTMLElement;
    tap(target);
    expect(s.editor()).toBeNull();
  });

  it.each(["palette", "popover"])("AT-BEC-06b should open nothing for a click on the %s", async (which) => {
    s = await setupEdit(DOC);
    tap(s.host[which as "palette" | "popover"].querySelector("button") as HTMLElement);
    expect(s.editor()).toBeNull();
    expect(s.bec.isEditing()).toBe(false);
  });

  it("AT-BEC-06c should open nothing new and not commit for a click inside the open editor", async () => {
    s = await setupEdit(DOC);
    const { ta } = openBlock(isPara("Hello"));
    const commit = vi.spyOn(s.drawing.editing, "commitBlock");
    tap(ta);
    expect(s.editor()).toBe(ta);
    expect(commit).not.toHaveBeenCalled();
  });

  it("AT-BEC-07 should take the block id at pointerdown, so that down on A and up on B opens A", async () => {
    s = await setupEdit(DOC);
    const a = s.block(isPara("Hello"));
    const b = s.block(isPara("Second"));
    tap(a.el.firstElementChild as HTMLElement, { upEl: b.el.firstElementChild as HTMLElement });
    expect(a.el.contains(s.editor())).toBe(true);
  });

  it("AT-BEC-08 should not open an element whose id is not in the current model", async () => {
    s = await setupEdit(DOC);
    const a = s.block(isPara("Hello"));
    const old = a.el.firstElementChild as HTMLElement;
    s.drawing.editing.commitBlock(a.block.id, ""); // Why: The model is updated now; the DOM is still old.
    expect((s.drawing.body.getModel() as MarkdownBlockModel).findIndexById(a.block.id)).toBe(-1);
    tap(old);
    expect(s.editor()).toBeNull();
    expect(s.bec.isEditing()).toBe(false);
  });
});

describe("INV-46 opening another block keeps the tapped block where it was (PRT-U07)", () => {
  /**
   * Summary: The function shall fake a vertical layout of the preview, with the blocks stacked from the top and shifted by a fake scrollTop.
   * Why: "Hello" is a tall block of 710 px rendered and 2680 px while it holds the editor, after its commit ("Changed") it renders 300 px as a diagram that changed size, and the other blocks are 100 px, 120 px while editing.
   */
  function fakeLayout(preview: HTMLElement) {
    let scroll = 0;
    Object.defineProperty(preview, "scrollTop", {
      configurable: true,
      get: () => scroll,
      set: (v) => {
        scroll = v;
      },
    });
    const heightOf = (el: Element) => {
      const ta = el.querySelector("textarea");
      if (ta) return /Hello|Changed/.test(ta.value) ? 2680 : 120;
      if (/Changed/.test(el.textContent)) return 300;
      return /Hello/.test(el.textContent) ? 710 : 100;
    };
    const original = Element.prototype.getBoundingClientRect;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      if (!this.classList.contains("md-block")) return original.call(this);
      let top = -scroll;
      for (const el of preview.querySelectorAll(":scope > .md-block")) {
        const height = heightOf(el);
        if (el === this) return { top, bottom: top + height, height, left: 0, right: 800, width: 800, x: 0, y: top } as DOMRect;
        top += height;
      }
      return original.call(this);
    });
    // Why: The blocks have boxes, as jsdom has no layout and no client rects otherwise.
    const originalRects = Element.prototype.getClientRects;
    vi.spyOn(Element.prototype, "getClientRects").mockImplementation(function (this: Element) {
      return this.classList.contains("md-block") ? ([this.getBoundingClientRect()] as unknown as DOMRectList) : originalRects.call(this);
    });
    return {
      topOf: (el: Element) => el.getBoundingClientRect().top,
      setScroll: (v: number) => {
        scroll = v;
      },
    };
  }

  it.each([
    ["mouse, changed (a partial render follows)", "Changed A.", "mouse"],
    ["mouse, unchanged (nothing to render)", "Hello world.", "mouse"],
    ["touch, changed (commit and open in one tap)", "Changed A.", "touch"],
    ["touch, unchanged", "Hello world.", "touch"],
  ])("should keep the tapped block at its place on a tap on a block below an open tall editor (%s)", async (_name, text, pointerType) => {
    s = await setupEdit(DOC);
    const layout = fakeLayout(s.preview);
    const { ta } = openBlock(isPara("Hello"));
    ta.value = text;
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    const third = s.block(isPara("Third")).el;
    layout.setScroll(100 + 2680 + 100 - 411); // Why: This puts Third's top at 411 px.
    expect(layout.topOf(third)).toBe(411);
    tap(third.firstElementChild as HTMLElement, { pointerType });
    expect(s.editor().value).toBe("Third para.");
    expect(layout.topOf(third)).toBe(411);
    await flush();
    expect(s.block(isPara("Third")).el).toBe(third);
    expect(layout.topOf(third)).toBe(411);
  });

  it("should keep the opened block in the last correction of the commit's render, already running when a mouse tap opens the block", async () => {
    s = await setupEdit(DOC);
    const layout = fakeLayout(s.preview);
    const { ta } = openBlock(isPara("Hello"));
    ta.value = "Changed A.";
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    const third = s.block(isPara("Third")).el;
    layout.setScroll(100 + 2680 + 100 - 411);
    let settleDom;
    vi.mocked(waitForDOMStability).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          settleDom = resolve;
        }),
    );
    pointer(third.firstElementChild as HTMLElement, "pointerdown", { x: 10, y: 10, pointerType: "mouse" });
    await flush(); // Why: The commit's partial render runs until it waits for the DOM.
    expect(settleDom).toBeTypeOf("function");
    pointer(third.firstElementChild as HTMLElement, "pointerup", { x: 10, y: 10, pointerType: "mouse" });
    expect(s.editor().value).toBe("Third para.");
    expect(layout.topOf(third)).toBe(411);
    (settleDom as unknown as (settled: boolean) => void)(true);
    await flush();
    expect(layout.topOf(third)).toBe(411);
  });
});

describe("INV-46 the commit's anchor is taken before the editor closes (one forced layout less)", () => {
  it("should show the open editor to captureAnchor and give that anchor to commitBlock", async () => {
    s = await setupEdit(DOC);
    const { el, ta } = openBlock(isPara("Hello"));
    ta.value = "Hello changed.";
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    const anchor = { offsetTop: 77 };
    const capture = vi.spyOn(s.scrollMemento, "captureAnchor").mockImplementation((w) => {
      expect(w).toBe(el);
      expect((w as Element).querySelector("textarea")).not.toBeNull(); // Why: The editor is still open at the capture.
      return anchor;
    });
    const commit = vi.spyOn(s.drawing.editing, "commitBlock");
    pointer(document.body, "pointerdown");
    expect(capture).toHaveBeenCalledTimes(1);
    // Why: The anchor carries the caret's line, at the end of the text after the value was set (INV-84).
    expect(commit).toHaveBeenCalledWith(expect.any(Number), "Hello changed.", { ...anchor, line: { offset: expect.any(Number), sourceOffset: "Hello changed.".length } });
    await flush();
  });
});

describe("AT-BEC committing on the outside (INV-30)", () => {
  function outsideTarget(kind: string) {
    const el = document.createElement("div");
    el.className = kind;
    document.body.appendChild(el);
    return el;
  }

  it.each(["topbar", "toast"])("AT-BEC-09a should commit at once on a mouse pointerdown on the %s", async (kind) => {
    s = await setupEdit(DOC);
    const { block, ta } = openBlock(isPara("Hello"));
    ta.value = "Hello changed.";
    const commit = vi.spyOn(s.drawing.editing, "commitBlock");
    const target = outsideTarget(kind);
    pointer(target, "pointerdown");
    expect(commit).toHaveBeenCalledWith(block.id, "Hello changed.", expect.anything()); // Why: The third argument is the anchor taken before closing.
    expect(s.editor()).toBeNull();
    target.remove();
  });

  it("AT-BEC-09b should commit at once on a mouse pointerdown on another preview element", async () => {
    s = await setupEdit(DOC);
    const { block, ta } = openBlock(isPara("Hello"));
    ta.value = "Hello changed.";
    const commit = vi.spyOn(s.drawing.editing, "commitBlock");
    pointer(s.block(isPara("Third")).el.firstElementChild as HTMLElement, "pointerdown");
    expect(commit).toHaveBeenCalledWith(block.id, "Hello changed.", expect.anything()); // Why: The third argument is the anchor taken before closing.
  });

  it.each(["touch", "pen"])("AT-BEC-10a should not commit on pointerdown alone but on a release within 5 px for %s", async (pointerType) => {
    s = await setupEdit(DOC);
    const { block, ta } = openBlock(isPara("Hello"));
    ta.value = "Hello changed.";
    const commit = vi.spyOn(s.drawing.editing, "commitBlock");
    const target = document.createElement("div");
    document.body.appendChild(target);
    pointer(target, "pointerdown", { x: 10, y: 10, pointerType });
    expect(commit).not.toHaveBeenCalled();
    expect(s.editor()).toBe(ta);
    pointer(target, "pointerup", { x: 13, y: 14, pointerType });
    expect(commit).toHaveBeenCalledWith(block.id, "Hello changed.", expect.anything()); // Why: The third argument is the anchor taken before closing.
    target.remove();
  });

  it.each(["touch", "pen"])("AT-BEC-10b should not commit on a move of 6 px (scrolling) for %s", async (pointerType) => {
    s = await setupEdit(DOC);
    const { ta } = openBlock(isPara("Hello"));
    ta.value = "Hello changed.";
    const commit = vi.spyOn(s.drawing.editing, "commitBlock");
    const target = document.createElement("div");
    document.body.appendChild(target);
    pointer(target, "pointerdown", { x: 10, y: 10, pointerType });
    pointer(target, "pointerup", { x: 10, y: 16, pointerType });
    expect(commit).not.toHaveBeenCalled();
    expect(s.editor()).toBe(ta);
    target.remove();
  });

  it.each(["editor", "palette", "popover"])("AT-BEC-11 should not commit and should leave the open editor and its selection alone on pointerdown on the %s", async (which) => {
    s = await setupEdit(DOC);
    const { ta } = openBlock(isPara("Hello"));
    ta.value = "Hello changed.";
    ta.setSelectionRange(1, 4);
    const commit = vi.spyOn(s.drawing.editing, "commitBlock");
    const target = which === "editor" ? ta : (s.host[which as "palette" | "popover"].querySelector("button") as HTMLElement);
    tap(target, { pointerType: "mouse" });
    tap(target, { pointerType: "touch" });
    expect(commit).not.toHaveBeenCalled();
    expect(s.editor()).toBe(ta);
    expect(document.activeElement).toBe(ta);
    expect([ta.selectionStart, ta.selectionEnd]).toEqual([1, 4]);
  });

  it.each(["mouse", "touch"])("AT-BEC-12a should commit A and then open B by id on a click on B while editing A (%s)", async (pointerType) => {
    s = await setupEdit(DOC);
    const a = openBlock(isPara("Hello"));
    a.ta.value = "Hello changed.";
    const b = s.block(isPara("Second"));
    const commit = vi.spyOn(s.drawing.editing, "commitBlock");
    tap(b.el.firstElementChild as HTMLElement, { pointerType });
    expect(commit).toHaveBeenCalledWith(a.block.id, "Hello changed.", expect.anything()); // Why: The third argument is the anchor taken before closing.
    const ta = s.editor();
    expect(ta).not.toBeNull();
    expect(b.el.contains(ta)).toBe(true);
    expect(ta.value).toBe("Second para.");
  });

  it("AT-BEC-12b should not open a block swallowed by A's commit (unclosed fence)", async () => {
    s = await setupEdit(DOC);
    const a = openBlock(isPara("Hello"));
    a.ta.value = "```js\nx";
    const b = s.block(isPara("Second"));
    tap(b.el.firstElementChild as HTMLElement);
    expect((s.drawing.body.getModel() as MarkdownBlockModel).findIndexById(b.block.id)).toBe(-1);
    expect(s.editor()).toBeNull();
    expect(s.bec.isEditing()).toBe(false);
  });

  it("AT-BEC-13 should commit synchronously: the model has the text with its trailing newlines back and the editor is closed when the handler returns", async () => {
    s = await setupEdit(DOC);
    const a = openBlock(isPara("Hello"));
    a.ta.value = "Hello changed.";
    const commit = vi.spyOn(s.drawing.editing, "commitBlock");
    const render = vi.spyOn(s.markdownRenderer, "replaceBlocks");
    pointer(document.body, "pointerdown");
    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit).toHaveBeenCalledWith(a.block.id, "Hello changed.", expect.anything()); // Why: The third argument is the anchor taken before closing.
    expect(s.drawing.body.getBody()).toBe("# Title\n\nHello changed.\n\nSecond para.\n\nThird para.\n");
    expect(s.editor()).toBeNull();
    expect(render).not.toHaveBeenCalled(); // Why: The DOM render runs later from the queue.
    await flush();
    expect(render).toHaveBeenCalledTimes(1);
  });

  it("AT-BEC-30 should not commit on pointerdown on the preview scrollbar, and commit on its content", async () => {
    s = await setupEdit(DOC);
    Object.defineProperty(s.preview, "clientWidth", { configurable: true, value: 300 });
    Object.defineProperty(s.preview, "clientHeight", { configurable: true, value: 400 });
    const { block, ta } = openBlock(isPara("Hello"));
    ta.value = "Hello changed.";
    const commit = vi.spyOn(s.drawing.editing, "commitBlock");
    pointer(s.preview, "pointerdown", { x: 305, y: 50 }); // Why: jsdom gives offsetX = clientX.
    pointer(s.preview, "pointerup", { x: 305, y: 50 });
    expect(commit).not.toHaveBeenCalled();
    expect(s.editor()).toBe(ta);
    pointer(s.preview, "pointerdown", { x: 250, y: 50 });
    expect(commit).toHaveBeenCalledWith(block.id, "Hello changed.", expect.anything()); // Why: The third argument is the anchor taken before closing.
  });

  it("AT-BEC-31 should commit A at pointerdown and open nothing for a failed gesture on B (moved 6 px) while editing A", async () => {
    s = await setupEdit(DOC);
    const a = openBlock(isPara("Hello"));
    a.ta.value = "Hello changed.";
    const b = s.block(isPara("Second"));
    const commit = vi.spyOn(s.drawing.editing, "commitBlock");
    pointer(b.el.firstElementChild as HTMLElement, "pointerdown", { x: 10, y: 10 });
    expect(commit).toHaveBeenCalledWith(a.block.id, "Hello changed.", expect.anything()); // Why: The third argument is the anchor taken before closing.
    pointer(b.el.firstElementChild as HTMLElement, "pointerup", { x: 16, y: 10 });
    expect(s.editor()).toBeNull();
    expect(s.bec.isEditing()).toBe(false);
  });

  it("AT-BEC-32 should keep the editor open without a commit when the focus moves out of it, and not take Shift+Tab", async () => {
    s = await setupEdit(DOC);
    const { ta } = openBlock(isPara("Hello"));
    ta.value = "Hello changed.";
    const commit = vi.spyOn(s.drawing.editing, "commitBlock");
    const e = keydown(ta, "Tab", { shiftKey: true });
    expect(e.defaultPrevented).toBe(false);
    ta.blur();
    expect(document.activeElement).toBe(document.body);
    expect(s.editor()).toBe(ta);
    expect(s.bec.isEditing()).toBe(true);
    expect(commit).not.toHaveBeenCalled();
  });
});

describe("AT-BEC keys in the editor (INV-27, INV-28, INV-53)", () => {
  const IME_WAYS: [name: string, press: (ta: HTMLTextAreaElement, key: string, init?: KeyboardEventInit) => KeyboardEvent][] = [
    ["isComposing", (ta, key, init = {}) => keydown(ta, key, { ...init, isComposing: true })],
    ["keyCode 229", (ta, key, init = {}) => keydown(ta, key, { ...init, keyCode: 229 })],
    [
      "between compositionstart and compositionend",
      (ta, key, init = {}) => {
        ta.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
        return keydown(ta, key, init);
      },
    ],
  ];

  it("AT-BEC-14 should apply a change and close the editor on Esc (INV-28, owner ruling D1), and commit nothing for an unchanged one", async () => {
    s = await setupEdit(DOC);
    const { el } = s.block(isPara("Hello"));
    const p = el.firstElementChild as HTMLElement;
    tap(p);
    const ta = s.editor();
    ta.value = "Hello changed.";
    const commit = vi.spyOn(s.drawing.editing, "commitBlock");
    const e = keydown(ta, "Escape");
    expect(e.defaultPrevented).toBe(true);
    expect(s.editor()).toBeNull();
    expect(commit).toHaveBeenCalledTimes(1);
    expect(s.drawing.body.getBody()).toBe(DOC.replace("Hello world.", "Hello changed."));
    await flush();
    expect(s.block(isPara("Hello")).el.textContent.trim()).toBe("Hello changed.");

    const second = openBlock(isPara("Hello"));
    keydown(second.ta, "Escape");
    expect(s.editor()).toBeNull();
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it.each(IME_WAYS)("AT-BEC-15a should do nothing on Esc during IME (%s)", async (_name, press) => {
    s = await setupEdit(DOC);
    const { ta } = openBlock(isPara("Hello"));
    ta.value = "Hello changed.";
    press(ta, "Escape");
    expect(s.editor()).toBe(ta);
    expect(ta.value).toBe("Hello changed.");
  });

  it("AT-BEC-15b should close the editor on Esc again after compositionend", async () => {
    s = await setupEdit(DOC);
    const { ta } = openBlock(isPara("Hello"));
    ta.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    ta.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    keydown(ta, "Escape");
    expect(s.editor()).toBeNull();
  });

  it("AT-BEC-16 should leave Enter in a table to the browser's newline (B2), insert the line break text at the caret on Shift+Enter and stop the default, but not in a heading (a paragraph: INV-71)", async () => {
    s = await setupEdit("| A | B |\n|---|---|\n| x | y |\n\n# Plain head\n");
    const t = openBlock((b: MarkdownBlock) => b.type === "table");
    const caret = t.ta.value.indexOf("x") + 1;
    t.ta.setSelectionRange(caret, caret);
    const plain = keydown(t.ta, "Enter");
    expect(plain.defaultPrevented).toBe(false);
    expect(t.ta.value).toBe("| A | B |\n|---|---|\n| x | y |");
    const e = keydown(t.ta, "Enter", { shiftKey: true });
    expect(e.defaultPrevented).toBe(true);
    expect(CONFIG.edit.tableLineBreak).toBe("<br>");
    expect(t.ta.value).toBe("| A | B |\n|---|---|\n| x<br> | y |");
    expect(t.ta.selectionStart).toBe(caret + 4);
    expect(t.ta.selectionEnd).toBe(caret + 4);
    expect(s.host.onEditorInput).toHaveBeenCalled();

    keydown(t.ta, "Escape");
    const p = openBlock((b: MarkdownBlock) => b.type === "heading");
    const before = p.ta.value;
    const e2 = keydown(p.ta, "Enter");
    expect(e2.defaultPrevented).toBe(false);
    expect(p.ta.value).toBe(before);
    const e3 = keydown(p.ta, "Enter", { shiftKey: true });
    expect(e3.defaultPrevented).toBe(false);
    expect(p.ta.value).toBe(before);
  });

  it.each(IME_WAYS)("AT-BEC-17 should insert nothing on Shift+Enter in a table during IME (%s)", async (_name, press) => {
    s = await setupEdit("| A | B |\n|---|---|\n| x | y |\n");
    const t = openBlock((b: MarkdownBlock) => b.type === "table");
    const before = t.ta.value;
    const e = press(t.ta, "Enter", { shiftKey: true });
    expect(e.defaultPrevented).toBe(false);
    expect(t.ta.value).toBe(before);
  });

  it("AT-BEC-18 should leave Tab, Shift+Tab and Tab during IME to the browser and not take them (INV-53)", async () => {
    s = await setupEdit(DOC);
    const { ta } = openBlock(isPara("Hello"));
    for (const init of [{}, { shiftKey: true }, { isComposing: true }]) {
      const e = keydown(ta, "Tab", init);
      expect(e.defaultPrevented, JSON.stringify(init)).toBe(false);
    }
    expect(s.host.palette.contains(document.activeElement)).toBe(false);
    expect(s.bec.isEditing()).toBe(true);
  });
});

describe("AT-BEC editor value and life cycle", () => {
  it("AT-BEC-19 should follow scrollHeight with the height on open and on every input, with no inner scroll bar", async () => {
    Object.defineProperty(HTMLTextAreaElement.prototype, "scrollHeight", {
      configurable: true,
      get() {
        return this.value.split("\n").length * 20;
      },
    });
    try {
      s = await setupEdit(DOC);
      const { ta } = openBlock(isPara("Hello"));
      expect(ta.style.height).toBe("20px");
      ta.value = "a\nb\nc";
      ta.dispatchEvent(new Event("input", { bubbles: true }));
      expect(ta.style.height).toBe("60px");
      expect(ta.style.overflowY).toBe("hidden");
      expect(s.host.onEditorInput).toHaveBeenCalledTimes(1);
      // Why: With border-box the borders (offsetHeight - clientHeight) are added.
      Object.defineProperty(ta, "offsetHeight", { configurable: true, value: 64 });
      Object.defineProperty(ta, "clientHeight", { configurable: true, value: 62 });
      ta.dispatchEvent(new Event("input", { bubbles: true }));
      expect(ta.style.height).toBe("62px");
    } finally {
      delete (HTMLTextAreaElement.prototype as { scrollHeight?: number }).scrollHeight;
    }
  });

  it("AT-BEC-20 should report hasUncommittedChange false on open, true after a change and false when changed back", async () => {
    s = await setupEdit(DOC);
    expect(s.bec.hasUncommittedChange()).toBe(false);
    const { ta } = openBlock(isPara("Hello"));
    expect(s.bec.hasUncommittedChange()).toBe(false);
    ta.value = "Hello world!";
    expect(s.bec.hasUncommittedChange()).toBe(true);
    ta.value = "Hello world.";
    expect(s.bec.hasUncommittedChange()).toBe(false);
  });

  it("AT-BEC-21 should return text and selection only from getSelectionRange, and set them with applyTextEdit, keeping focus without a commit", async () => {
    s = await setupEdit(DOC);
    expect(s.bec.getSelectionRange()).toBeNull();
    const { ta } = openBlock(isPara("Hello"));
    ta.setSelectionRange(0, 5);
    const range = s.bec.getSelectionRange();
    expect(range).toEqual({ text: "Hello world.", selStart: 0, selEnd: 5 });
    expect(Object.values(range as object).some((v) => v instanceof Node)).toBe(false);
    const commit = vi.spyOn(s.drawing.editing, "commitBlock");
    s.bec.applyTextEdit({ text: "**Hello** world.", selStart: 2, selEnd: 7 });
    expect(ta.value).toBe("**Hello** world.");
    expect([ta.selectionStart, ta.selectionEnd]).toEqual([2, 7]);
    expect(document.activeElement).toBe(ta);
    expect(commit).not.toHaveBeenCalled();
    expect(s.bec.isEditing()).toBe(true);
    expect(s.bec.hasUncommittedChange()).toBe(true);
  });

  it("should report isEditingTable and getLastOpenedBlockId for the block opened last (5.15.5, INV-52)", async () => {
    s = await setupEdit("| A | B |\n|---|---|\n| x | y |\n\nPara.\n");
    expect(s.bec.isEditingTable()).toBe(false);
    expect(s.bec.getLastOpenedBlockId()).toBeNull();
    const t = openBlock((b: MarkdownBlock) => b.type === "table");
    expect(s.bec.isEditingTable()).toBe(true);
    keydown(t.ta, "Escape");
    expect(s.bec.isEditingTable()).toBe(false);
    expect(s.bec.getLastOpenedBlockId()).toBe(t.block.id);
    const p = openBlock(isPara("Para"));
    expect(s.bec.isEditingTable()).toBe(false);
    expect(s.bec.getLastOpenedBlockId()).toBe(p.block.id);
  });

  it("AT-BEC-22 should remove on close all listeners added on open, and add none in 10 open/close cycles", async () => {
    s = await setupEdit(DOC);
    const tracker = trackListeners();
    const onTextarea = (t: unknown) => t instanceof HTMLTextAreaElement;
    const onDocument = (t: unknown) => t === document || t === window;
    const before = tracker.active(onDocument);
    for (let i = 0; i < 10; i++) {
      const { ta } = openBlock(isPara(i % 2 ? "Second" : "Hello"));
      expect(tracker.active(onTextarea)).toBeGreaterThan(0);
      if (i % 2) keydown(ta, "Escape");
      else pointer(document.body, "pointerdown");
      expect(tracker.active(onTextarea)).toBe(0);
    }
    expect(tracker.active(onDocument)).toBe(before);
    tracker.restore();
  });

  it("AT-BEC-23 should open the Mermaid code on a click on a rendered Mermaid diagram", async () => {
    s = await setupEdit(loadFixtureLf("diagrams.md"));
    const diagram = s.preview.querySelector(".mermaid") as HTMLElement;
    expect(diagram).not.toBeNull();
    tap(diagram);
    expect(s.editor().value).toBe("```mermaid\nflowchart TD\n    A -->|go| B\n```");
  });

  it("AT-BEC-24 should open the definition on a click on the hidden band of a link definition", async () => {
    s = await setupEdit(loadFixtureLf("ref-links.md"));
    const band = s.preview.querySelector('.md-block-hidden[data-hidden-kind="link"]') as HTMLElement;
    expect(band).not.toBeNull();
    tap(band);
    expect(s.editor().value).toBe("[d]: https://example.com/x");
  });

  it("AT-BEC-25 should open the whole list from the second list item and the whole HTML block from inside details", async () => {
    s = await setupEdit(loadFixtureLf("list-quote.md"));
    tap(s.preview.querySelectorAll("li")[1]);
    expect(s.editor().value).toBe("- item one\n- item two\n- item three");
    s.teardown();

    s = await setupEdit(loadFixtureLf("html-details.md"));
    tap(s.preview.querySelector("details") as HTMLDetailsElement);
    const value = s.editor().value;
    expect(value.startsWith("<details>")).toBe(true);
    expect(value.endsWith("</details>")).toBe(true);
  });

  it("AT-BEC-26 should capture the anchor before the swap on opening and restore it after", async () => {
    s = await setupEdit(DOC);
    const seen: ((string | boolean | Element | null)[] | (string | boolean | Element | Range | { offsetTop: number } | null)[])[] = [];
    const anchor = { offsetTop: 123 };
    vi.spyOn(s.scrollMemento, "captureAnchor").mockImplementation((el) => {
      seen.push(["capture", el, Boolean((el as Element).querySelector("textarea"))]);
      return anchor;
    });
    vi.spyOn(s.scrollMemento, "restoreAnchor").mockImplementation((a, el) => {
      seen.push(["restore", el, Boolean((el as Element).querySelector("textarea")), a]);
    });
    const { el } = s.block(isPara("Hello"));
    tap(el.firstElementChild as HTMLElement);
    expect(seen).toEqual([
      ["capture", el, false],
      ["restore", el, true, anchor],
    ]);
  });

  it("AT-BEC-27 should close the editor, bring the original element back and render nothing on an unchanged commit", async () => {
    s = await setupEdit(DOC);
    const { el } = s.block(isPara("Hello"));
    const p = el.firstElementChild as HTMLElement;
    tap(p);
    const model = s.drawing.body.getModel();
    const render = vi.spyOn(s.markdownRenderer, "replaceBlocks");
    pointer(document.body, "pointerdown");
    await flush();
    expect(s.editor()).toBeNull();
    expect(el.firstElementChild).toBe(p);
    expect(s.drawing.body.getModel()).toBe(model);
    expect(render).not.toHaveBeenCalled();
    expect(s.drawing.body.canUndo()).toBe(false);
  });
});

describe("INV-52 edits from the palette and the table Enter are undoable (execCommand insertText)", () => {
  /** Summary: The function shall stand in for the browser's insertText and replace the selection of the focused textarea. */
  function stubExecCommand(result = true) {
    const calls: { command: string; showUi?: boolean; text?: string; selection: number[] }[] = [];
    document.execCommand = vi.fn((command, showUi, text) => {
      const ta = document.activeElement as HTMLTextAreaElement;
      calls.push({ command, showUi, text, selection: [ta.selectionStart, ta.selectionEnd] });
      if (result) ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, "end");
      return result;
    });
    return calls;
  }

  afterEach(() => {
    delete (document as Partial<Document>).execCommand;
  });

  it("should make applyTextEdit select only the changed range, insert it with insertText and then set the edit's selection", async () => {
    s = await setupEdit(DOC);
    const { ta } = openBlock(isPara("Hello"));
    const calls = stubExecCommand(true);
    s.bec.applyTextEdit({ text: "Hello **world.**", selStart: 8, selEnd: 14 });
    expect(calls).toEqual([{ command: "insertText", showUi: false, text: "**world.**", selection: [6, 12] }]);
    expect(ta.value).toBe("Hello **world.**");
    expect([ta.selectionStart, ta.selectionEnd]).toEqual([8, 14]);
    expect(document.activeElement).toBe(ta);
  });

  it("should assign the value instead when insertText is refused (false)", async () => {
    s = await setupEdit(DOC);
    const { ta } = openBlock(isPara("Hello"));
    stubExecCommand(false);
    s.bec.applyTextEdit({ text: "Hello **world.**", selStart: 8, selEnd: 14 });
    expect(ta.value).toBe("Hello **world.**");
    expect([ta.selectionStart, ta.selectionEnd]).toEqual([8, 14]);
  });

  it("should assign the value without execCommand (jsdom, old browsers)", async () => {
    s = await setupEdit(DOC);
    const { ta } = openBlock(isPara("Hello"));
    expect(document.execCommand).toBeUndefined();
    s.bec.applyTextEdit({ text: "Hi world.", selStart: 2, selEnd: 2 });
    expect(ta.value).toBe("Hi world.");
  });

  it("should insert <br> through insertText (undoable) on Shift+Enter in a table", async () => {
    s = await setupEdit("| A | B |\n|---|---|\n| x | y |\n");
    const t = openBlock((b: MarkdownBlock) => b.type === "table");
    const calls = stubExecCommand(true);
    const caret = t.ta.value.indexOf("x") + 1;
    t.ta.setSelectionRange(caret, caret);
    keydown(t.ta, "Enter", { shiftKey: true });
    expect(calls).toEqual([{ command: "insertText", showUi: false, text: "<br>", selection: [caret, caret] }]);
    expect(t.ta.value).toBe("| A | B |\n|---|---|\n| x<br> | y |");
  });
});

describe("Q-d1 the block being edited keeps its wrapper during partial renders (INV-47)", () => {
  const REF_DOC = "Use [x][d].\n\nOther [y][d].\n\n[d]: https://example.com/old\n";

  it.each(["Escape", "commit"])(
    "should keep B's editor through the render after editing the definition and then B, and show the new definition in B after %s",
    async (close) => {
      s = await setupEdit(REF_DOC);
      const def = openBlock((b: MarkdownBlock) => b.type === "def");
      def.ta.value = "[d]: https://example.com/new";
      const b = s.block(isPara("Other"));
      tap(b.el.firstElementChild as HTMLElement, { pointerType: "touch" }); // Why: The tap commits the definition and opens B.
      const ta = s.editor();
      expect(b.el.contains(ta)).toBe(true);
      await flush();
      expect(s.editor()).toBe(ta);
      expect(ta.isConnected).toBe(true);
      expect(s.markdownRenderer.getBlockElement(b.block.id)).toBe(b.el);
      const useLink = s.block(isPara("Use")).el.querySelector("a") as HTMLAnchorElement;
      expect(useLink.getAttribute("href")).toBe("https://example.com/new");

      if (close === "Escape") keydown(ta, "Escape");
      else {
        ta.value = "Other [z][d].";
        pointer(document.body, "pointerdown");
      }
      await flush();
      const bEl = s.markdownRenderer.getBlockElement(s.block(isPara("Other")).block.id) as HTMLElement;
      expect((bEl.querySelector("a") as HTMLAnchorElement).getAttribute("href")).toBe("https://example.com/new");
      expect(bEl.querySelector("textarea")).toBeNull();
    },
  );
});

describe("AT-BEC-28 spoofed attributes have no effect (Q1, T2)", () => {
  const SPOOF = loadFixtureLf("spoof-block-id.md");
  const htmlBlock = (needle: string) => (b: MarkdownBlock) => b.type === "html" && b.raw.includes(needle);

  it("(1) should open its own HTML block for a user-written div with data-block-id of paragraph A", async () => {
    s = await setupEdit(SPOOF);
    const a = s.block(isPara("Paragraph A"));
    const fake = s.preview.querySelector('.md-block div[data-block-id="1"]') as Element;
    expect(a.block.id).toBe(1);
    expect(fake.parentNode).not.toBe(s.preview);
    tap(fake);
    expect(s.editor().value).toBe('<div class="md-block" data-block-id="1">fake</div>');
    expect(a.el.querySelector("textarea")).toBeNull();
  });

  it("(2) should take a pointerdown on a user-written textarea.md-block-editor as outside, so that editing B commits", async () => {
    s = await setupEdit(SPOOF);
    const b = openBlock(isPara("Paragraph B"));
    b.ta.value = "Paragraph B changed.";
    const commit = vi.spyOn(s.drawing.editing, "commitBlock");
    const fake = s.block(htmlBlock("<textarea")).el.querySelector("textarea") as HTMLTextAreaElement;
    pointer(fake, "pointerdown");
    expect(commit).toHaveBeenCalledWith(b.block.id, "Paragraph B changed.", expect.anything()); // Why: The third argument is the anchor taken before closing.
  });

  it("(3) should commit B at pointerdown and then open that HTML block for a click on a user-written toolbar while editing B", async () => {
    s = await setupEdit(SPOOF);
    const b = openBlock(isPara("Paragraph B"));
    b.ta.value = "Paragraph B changed.";
    const commit = vi.spyOn(s.drawing.editing, "commitBlock");
    const fakeBlock = s.block(htmlBlock('role="toolbar"'));
    const fakeToolbar = fakeBlock.el.querySelector('[role="toolbar"]') as HTMLElement;
    pointer(fakeToolbar, "pointerdown");
    expect(commit).toHaveBeenCalledWith(b.block.id, "Paragraph B changed.", expect.anything()); // Why: The third argument is the anchor taken before closing.
    pointer(fakeToolbar, "pointerup");
    expect(fakeBlock.el.contains(s.editor())).toBe(true);
    expect(s.editor().value).toContain('role="toolbar"');
  });

  it("(4) should open its own HTML block for a user-written .plantuml-pending too, whose class is taken off (INV-140 (5))", async () => {
    s = await setupEdit(SPOOF);
    const fakeBlock = s.block(htmlBlock("plantuml-pending"));
    expect(s.preview.querySelector(".plantuml-pending")).toBeNull();
    tap(fakeBlock.el.firstElementChild as HTMLElement);
    expect(s.editor().value).toBe(fakeBlock.block.raw.trimEnd());
  });
});

describe("AT-BEC-37 the mousedown that the browser sends after a tap (INV-131)", () => {
  /** Summary: The function shall send a mousedown to a node and return whether its default, the move of the focus, was stopped. */
  const isStopped = (node: EventTarget) => {
    const e = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    node.dispatchEvent(e);
    return e.defaultPrevented;
  };
  const paraOf = (start: string) => s.block(isPara(start)).el.firstElementChild as HTMLElement;

  it.each(["touch", "pen"])("should stop once the mousedown that lands beside the editor after a %s tap opened a block", async (pointerType) => {
    s = await setupEdit(DOC);
    tap(paraOf("Hello"), { pointerType });
    expect(s.editor()).not.toBeNull();
    expect(isStopped(s.preview)).toBe(true);
    expect(isStopped(s.preview)).toBe(false);
  });

  it("should stop too the mousedown after a tap on another block while one is edited", async () => {
    s = await setupEdit(DOC);
    tap(paraOf("Hello"), { pointerType: "touch" });
    tap(paraOf("Third"), { pointerType: "touch" });
    expect(s.editor().value).toBe("Third para.");
    expect(isStopped(s.preview)).toBe(true);
  });

  it("should leave alone a mousedown in the editor or on the palette, which ends the watch", async () => {
    s = await setupEdit(DOC);
    tap(paraOf("Hello"), { pointerType: "touch" });
    expect(isStopped(s.editor())).toBe(false);
    expect(isStopped(s.preview)).toBe(false);
    tap(paraOf("Third"), { pointerType: "touch" });
    expect(isStopped(s.host.palette.querySelector("button") as HTMLElement)).toBe(false);
  });

  it("should leave alone a mouse click that opens a block, and a later press of any kind", async () => {
    s = await setupEdit(DOC);
    tap(paraOf("Hello"));
    expect(s.editor()).not.toBeNull();
    expect(isStopped(s.preview)).toBe(false);
    for (const [start, press] of [["Third", { pointerType: "mouse", button: 2 }], ["Hello", { pointerType: "touch" }], ["Third", { pointerType: "pen" }]] as const) {
      tap(paraOf(start), { pointerType: "touch" });
      expect(s.editor().value.startsWith(start)).toBe(true);
      pointer(s.preview, "pointerdown", press);
      expect(isStopped(s.preview), press.pointerType).toBe(false);
      pointer(s.preview, "pointercancel", press);
    }
  });

  it("should leave alone a finger that moved (a scroll) or a tap that opens nothing", async () => {
    s = await setupEdit(DOC);
    tap(paraOf("Hello"), { pointerType: "touch", dy: 40 });
    expect(s.editor()).toBeNull();
    expect(isStopped(s.preview)).toBe(false);
    tap(s.preview, { pointerType: "touch" });
    expect(s.editor()).toBeNull();
    expect(isStopped(s.preview)).toBe(false);
  });

  it("should not listen outside the edit mode", async () => {
    s = await setupEdit(DOC, { editMode: false });
    tap(paraOf("Hello"), { pointerType: "touch" });
    expect(isStopped(s.preview)).toBe(false);
  });
});

describe("AT-BEC-36 CON-17: the block editor turns the browser spell checker off", () => {
  it.each([
    ["a paragraph", isPara("Hello")],
    ["a heading", (b) => b.type === "heading"],
  ])("should open a textarea with spellcheck false for %s", async (_name, pred) => {
    s = await setupEdit(DOC);
    const { ta } = openBlock(pred);
    expect(ta).not.toBeNull();
    expect(ta.spellcheck).toBe(false);
  });
});

describe("AT-BEC-40 a press on what works by a click commits at the click, so that nothing moves under the pointer (INV-30)", () => {
  const LINKS = "Hello.\n\n[a](#x) and [b](#y)\n\nWorld.\n";
  const click = (el: Element, type = "click", detail = 1, pointerType = "mouse") => {
    const event = new PointerEvent(type, { bubbles: true, cancelable: true, detail, pointerType });
    el.dispatchEvent(event);
    return event;
  };
  const links = () => [...s.preview.querySelectorAll("a")];
  /** Summary: The function shall open the first paragraph and change its text. */
  async function edit() {
    s = await setupEdit(LINKS);
    openBlock(isPara("Hello"));
    s.editor().value = "Changed.";
  }

  it.each([["mouse", "click"], ["mouse", "auxclick"], ["touch", "click"]])("should keep the editor until the click for %s, %s, and let the click go on to the link", async (pointerType, type) => {
    await edit();
    const button = type === "auxclick" ? 1 : 0;
    tap(links()[0], { pointerType, button });
    expect(s.editor()).not.toBeNull();
    expect(click(links()[0], type).defaultPrevented).toBe(false);
    expect(s.editor()).toBeNull();
    expect(s.drawing.body.getBody()).toContain("Changed.");
  });

  it("should commit without a click for a mouse press dragged off the link, not for a finger that moved, and leave the editor open on Enter", async () => {
    await edit();
    tap(links()[0], { pointerType: "touch", dy: 30 });
    for (const detail of [0, 1]) expect(click(links()[0], "click", detail, "").defaultPrevented).toBe(false);
    expect(s.editor()).not.toBeNull();
    tap(links()[0], { upEl: document.body, dy: 30 });
    await vi.waitFor(() => expect(s.editor()).toBeNull());
    expect(s.drawing.body.getBody()).toContain("Changed.");
  });

  it.each(["pointercancel", "dragstart"])("should commit after the event for a press that the browser takes over to drag the link, because a page changed in dragstart stops the drag in Chromium (%s)", async (type) => {
    await edit();
    pointer(links()[0], "pointerdown");
    pointer(links()[0], type);
    expect(s.editor()).not.toBeNull();
    await vi.waitFor(() => expect(s.editor()).toBeNull());
  });

  it("should do nothing on a click on a link that was not pressed, and let it go on in the open editor (an iPad shows its keyboard by it)", async () => {
    s = await setupEdit(LINKS);
    const { ta } = openBlock(isPara("Hello"));
    const seen = vi.fn();
    s.preview.addEventListener("click", seen);
    expect(click(links()[0]).defaultPrevented).toBe(true);
    expect(seen).not.toHaveBeenCalled();
    expect(click(ta).defaultPrevented).toBe(false);
    expect(seen).toHaveBeenCalledTimes(1);
    tap(links()[0]);
    expect(click(links()[1]).defaultPrevented).toBe(true);
  });

  it("should let go on a click on the link that a redraw made in place of the pressed one, and not on another link or on a twin of a link still there", async () => {
    s = await setupEdit("[a](#x) [twin](#x) [b](#y)\n\nWorld.\n");
    const pressed = links()[0];
    tap(pressed, { pointerType: "touch" });
    expect(click(links()[1]).defaultPrevented).toBe(true);
    const block = pressed.closest(".md-block") as HTMLElement;
    block.innerHTML = block.innerHTML;
    expect(pressed.isConnected).toBe(false);
    expect(click(links()[0]).defaultPrevented).toBe(false);
    expect(click(links()[2]).defaultPrevented).toBe(true);
  });
});
