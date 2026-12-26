import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return { ...actual, applyTheme: vi.fn(), waitForDOMStability: vi.fn().mockResolvedValue(true) };
});

import { CONFIG } from "../js/config.ts";
import { setupEdit, flush } from "./helpers/editStack.ts";
import { pointer, tap } from "./helpers/editDom.ts";
import type { EditStack } from "./helpers/editStack.ts";
import type MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";

// Spec: INV-74, AT-RNG-14, AT-RNG-30.
// Why: The tests run on the real renderer stack; jsdom has no layout, so the bar's place is not checked here (e2e does), only what it shows and does (owner rulings D1 to D14, U1 to U5).

const DOC = "# Title\n\nHello world.\n\nSecond para.\n\n- a\n- b\n\nLast para.\n";

let s: EditStack;
afterEach(() => {
  (window.getSelection() as Selection).removeAllRanges();
  s?.teardown();
  s = null as unknown as EditStack;
  document.querySelectorAll(".grsmd-block-range-bar").forEach((el) => el.remove());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const el = (text: string) => s.block((b) => b.raw.startsWith(text)).el;
const id = (text: string) => s.block((b) => b.raw.startsWith(text)).block.id;
function textIn(wrapper: HTMLElement) {
  const walker = document.createTreeWalker(wrapper, NodeFilter.SHOW_TEXT, { acceptNode: (n) => ((n as Text).data.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP) });
  return walker.nextNode();
}
function select(startNode: Node | HTMLElement | ChildNode, startOffset: number, endNode: Node | HTMLElement | ChildNode, endOffset: number) {
  const r = document.createRange();
  r.setStart(startNode, startOffset);
  r.setEnd(endNode, endOffset);
  const sel = window.getSelection() as Selection;
  sel.removeAllRanges();
  sel.addRange(r);
}
const bar = () => document.querySelector(".grsmd-block-range-bar") as HTMLElement;
const button = (index: number) => bar().querySelectorAll("button")[index];
const framed = () => [...s.preview.querySelectorAll(":scope > .md-block-range")];
/** Why: The bar's handlers ask where the button was released. */
function press(btn: HTMLButtonElement, upOn = btn) {
  document.elementFromPoint = () => upOn;
  pointer(btn, "pointerdown");
  pointer(btn, "pointerup");
  delete (document as Partial<Document>).elementFromPoint;
}

describe("AT-RNG which blocks a selection stands for (INV-74 (1), U2, U4, U5)", () => {
  it("AT-RNG-14 should read a selection over two blocks as both, frame them and show the bar", async () => {
    s = await setupEdit(DOC);
    select(textIn(el("Hello")) as Node, 2, textIn(el("Second")) as Node, 3);
    expect(s.bec.readSelectedBlockRange()).toEqual({ kind: "blockRange", firstId: id("Hello"), lastId: id("Second") });
    s.frame();
    expect(framed()).toEqual([el("Hello"), el("Second")]);
    expect(bar().hidden).toBe(false);
  });

  it("AT-RNG-41 should let the frame follow a range that grows, shrinks and moves", async () => {
    s = await setupEdit(DOC);
    select(textIn(el("Hello")) as Node, 0, textIn(el("Last")) as Node, 1);
    s.frame();
    expect(framed()).toEqual([el("Hello"), el("Second"), el("- a"), el("Last")]);
    select(textIn(el("Hello")) as Node, 0, textIn(el("Second")) as Node, 1);
    s.frame();
    expect(framed()).toEqual([el("Hello"), el("Second")]);
    select(textIn(el("# Title")) as Node, 0, textIn(el("Hello")) as Node, 1);
    s.frame();
    expect(framed()).toEqual([el("# Title"), el("Hello")]);
    select(textIn(el("- a")) as Node, 0, textIn(el("Last")) as Node, 1);
    s.frame();
    expect(framed()).toEqual([el("- a"), el("Last")]);
  });

  it("AT-RNG-15 should take a selection inside one block as that block (D4), and an item of a list as the whole list (D13)", async () => {
    s = await setupEdit(DOC);
    select(textIn(el("Hello")) as Node, 0, textIn(el("Hello")) as Node, 5);
    expect(s.bec.readSelectedBlockRange()).toMatchObject({ firstId: id("Hello"), lastId: id("Hello") });
    const item = el("- a").querySelectorAll("li")[1].firstChild as ChildNode;
    select(item, 0, item, 1);
    expect(s.bec.readSelectedBlockRange()).toMatchObject({ firstId: id("- a"), lastId: id("- a") });
  });

  it("AT-RNG-16 should move ends that touch no text of a block inward: the start at a block's end, the end at a block's start", async () => {
    s = await setupEdit(DOC);
    const hello = textIn(el("Hello")) as Text;
    const second = textIn(el("Second")) as Node;
    // Why: A triple click leaves the end at the very start of the next block.
    select(hello, 0, second, 0);
    expect(s.bec.readSelectedBlockRange()).toMatchObject({ firstId: id("Hello"), lastId: id("Hello") });
    select(hello, hello.data.length, textIn(el("Last")) as Node, 2);
    expect(s.bec.readSelectedBlockRange()).toMatchObject({ firstId: id("Second"), lastId: id("Last") });
    // Why: Both ends touch no text of their block, and no block is between them.
    select(hello, hello.data.length, second, 0);
    expect(s.bec.readSelectedBlockRange()).toBeNull();
    s.frame();
    expect(bar()?.hidden ?? true).toBe(true); // Why: The bar was never made, or is hidden.
    expect(framed()).toEqual([]);
  });

  it("AT-RNG-17 should move ends between the blocks (the preview itself) inward to the next block", async () => {
    s = await setupEdit(DOC);
    const children = [...s.preview.childNodes];
    select(s.preview, children.indexOf(el("Hello")), s.preview, children.indexOf(el("- a")));
    expect(s.bec.readSelectedBlockRange()).toMatchObject({ firstId: id("Hello"), lastId: id("Second") });
  });

  it("AT-RNG-18 should take a selection of the whole page (Ctrl+A) as every block (U4)", async () => {
    s = await setupEdit(DOC);
    const r = document.createRange();
    r.selectNodeContents(document.body);
    (window.getSelection() as Selection).removeAllRanges();
    (window.getSelection() as Selection).addRange(r);
    const blocks = (s.drawing.body.getModel() as MarkdownBlockModel).getBlocks();
    expect(s.bec.readSelectedBlockRange()).toMatchObject({ firstId: blocks[0].id, lastId: blocks[blocks.length - 1].id });
    s.frame();
    expect(framed()).toHaveLength(blocks.length);
  });

  it("AT-RNG-19 should make no range for a selection outside the preview only", async () => {
    s = await setupEdit(DOC);
    const outside = document.createElement("p");
    outside.textContent = "outside";
    document.body.appendChild(outside);
    select(outside.firstChild as ChildNode, 0, outside.firstChild as ChildNode, 3);
    expect(s.bec.readSelectedBlockRange()).toBeNull();
    outside.remove();
  });

  it("AT-RNG-20 should make no range with the focus in a text entry, or with an end in the palette (U5)", async () => {
    s = await setupEdit(DOC);
    const input = document.createElement("textarea");
    document.body.appendChild(input);
    select(textIn(el("Hello")) as Node, 0, textIn(el("Second")) as Node, 2);
    input.focus();
    expect(s.bec.readSelectedBlockRange()).toBeNull();
    input.blur();
    input.remove();
    select(textIn(el("Hello")) as Node, 0, textIn(el("Second")) as Node, 2); // Why: jsdom moves the selection on focus.
    expect(s.bec.readSelectedBlockRange()).not.toBeNull();
    s.host.palette.textContent = "palette text";
    select(textIn(el("Hello")) as Node, 0, s.host.palette.firstChild as ChildNode, 3);
    expect(s.bec.readSelectedBlockRange()).toBeNull();
  });

  it("AT-RNG-21 should make a range only in editModeIdle: not outside edit mode, not while a block editor is open (D9)", async () => {
    s = await setupEdit(DOC, { editMode: false });
    select(textIn(el("Hello")) as Node, 0, textIn(el("Second")) as Node, 2);
    expect(s.bec.readSelectedBlockRange()).toBeNull();
    expect(bar()).toBeNull();
    s.bec.dispatch("editModeToggled");
    expect(s.bec.readSelectedBlockRange()).not.toBeNull();
    s.frame();
    (window.getSelection() as Selection).removeAllRanges();
    tap(el("Last").firstElementChild as HTMLElement);
    expect(s.bec.isEditing()).toBe(true);
    select(textIn(el("Hello")) as Node, 0, textIn(el("Second")) as Node, 2);
    expect(s.bec.readSelectedBlockRange()).toBeNull();
    s.frame();
    expect(bar().hidden).toBe(true);
    // Why: When edit mode ends there is no frame and no bar, and the selection is the browser's.
    s.bec.dispatch("escapePressed");
    select(textIn(el("Hello")) as Node, 0, textIn(el("Second")) as Node, 2);
    expect(s.bec.readSelectedBlockRange()).not.toBeNull();
    s.frame();
    s.bec.dispatch("editModeToggled");
    expect(framed()).toEqual([]);
    expect(bar().hidden).toBe(true);
    expect((window.getSelection() as Selection).isCollapsed).toBe(false);
  });
});

describe("AT-RNG-52 the release of a mouse drag that selected in the preview has its default stopped (INV-74 (2), owner ruling S1)", () => {
  const t = CONFIG.pan.activationThresholdPx;
  /** Summary: The function shall dispatch a mouseup on el and return the event, whose defaultPrevented tells if it was stopped. */
  function mouseup(target: ParentNode | Element, { button = 0, x = 10 } = {}) {
    const e = new MouseEvent("mouseup", { bubbles: true, cancelable: true, button, clientX: x, clientY: 10 });
    target.dispatchEvent(e);
    return e;
  }
  function move(target: ParentNode | Element, x: number, pointerType = "mouse") {
    target.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType, buttons: 1, clientX: 10 + x, clientY: 10 }));
  }
  function drag(downEl: ParentNode | HTMLElement, upEl: ParentNode | HTMLElement, { button = 0, pointerType = "mouse", dx = 40 } = {}) {
    pointer(downEl, "pointerdown", { button, pointerType });
    move(downEl, dx / 2, pointerType);
    select(textIn(el("Hello")) as Node, 0, textIn(el("Second")) as Node, 2);
    move(upEl, dx, pointerType);
    pointer(upEl, "pointerup", { button, pointerType, x: 10 + dx });
    return mouseup(upEl, { button, x: 10 + dx });
  }

  it("should stop the default of the release after a drag that selected in the preview (no Edge mini menu), also released outside the preview", async () => {
    s = await setupEdit(DOC);
    expect(drag((textIn(el("Hello")) as Node).parentNode as ParentNode, (textIn(el("Second")) as Node).parentNode as ParentNode).defaultPrevented).toBe(true);
    expect(drag((textIn(el("Hello")) as Node).parentNode as ParentNode, document.body).defaultPrevented).toBe(true);
    expect(s.bec.readSelectedBlockRange()).not.toBeNull(); // Why: The selection stays.
  });

  it("should keep the default of a click (moved no more than activationThresholdPx), also on the selected text, so that the browser clears the selection (H1)", async () => {
    s = await setupEdit(DOC);
    const hello = (textIn(el("Hello")) as Node).parentNode as ParentNode;
    expect(drag(hello, hello).defaultPrevented).toBe(true); // Why: This drag makes a range.
    // Why: The browser clears the selection at a click on it, and a stopped release would keep it (H1).
    pointer(hello, "pointerdown");
    pointer(hello, "pointerup");
    expect(mouseup(hello).defaultPrevented).toBe(false);
    // Why: A hand moves a little at a click, so a move within the threshold is a click still.
    pointer(hello, "pointerdown");
    move(hello, t);
    pointer(hello, "pointerup", { x: 10 + t });
    expect(mouseup(hello, { x: 10 + t }).defaultPrevented).toBe(false);
    // Why: A move past the threshold and back is a drag.
    pointer(hello, "pointerdown");
    move(hello, t + 1);
    expect(mouseup(hello).defaultPrevented).toBe(true);
    (window.getSelection() as Selection).removeAllRanges();
    pointer(hello, "pointerdown");
    move(hello, 40);
    expect(mouseup(hello, { x: 50 }).defaultPrevented).toBe(false);
  });

  it("should keep the default for a press outside the preview, another button, a touch or a pen, and never stop a release by an earlier press (L1)", async () => {
    s = await setupEdit(DOC);
    const hello = (textIn(el("Hello")) as Node).parentNode as ParentNode;
    expect(drag(document.body, hello).defaultPrevented).toBe(false);
    expect(drag(hello, hello, { button: 2 }).defaultPrevented).toBe(false);
    expect(drag(hello, hello, { pointerType: "touch" }).defaultPrevented).toBe(false);
    expect(drag(hello, hello, { pointerType: "pen" }).defaultPrevented).toBe(false);
    // Why: A mouse drag whose mouseup never came (WebKit, when the pressed element left the DOM) is followed by a pen press.
    pointer(hello, "pointerdown");
    move(hello, 40);
    select(textIn(el("Hello")) as Node, 0, textIn(el("Second")) as Node, 2);
    pointer(hello, "pointerdown", { pointerType: "pen" });
    expect(mouseup(hello, { x: 50 }).defaultPrevented).toBe(false);
    // Why: The same lost mouseup is followed by a press of the other button.
    pointer(hello, "pointerdown");
    move(hello, 40);
    pointer(hello, "pointerdown", { button: 2 });
    expect(mouseup(hello, { button: 0, x: 50 }).defaultPrevented).toBe(false);
  });

  it("should stop the release by editModeIdle at that time: not outside edit mode, not in an open block editor, and stop a drag that closed an open editor (H2)", async () => {
    s = await setupEdit(DOC, { editMode: false });
    const hello = () => (textIn(el("Hello")) as Node).parentNode as ParentNode;
    expect(drag(hello(), hello()).defaultPrevented).toBe(false);
    s.bec.dispatch("editModeToggled");
    expect(drag(hello(), hello()).defaultPrevented).toBe(true);
    (window.getSelection() as Selection).removeAllRanges();
    // Why: A drag in the open editor stays the browser's.
    tap(el("Last").firstElementChild as HTMLElement);
    expect(s.bec.isEditing()).toBe(true);
    const editor = s.preview.querySelector("textarea.md-block-editor") as HTMLElement;
    pointer(editor, "pointerdown");
    move(editor, 40);
    expect(mouseup(editor, { x: 50 }).defaultPrevented).toBe(false);
    expect(s.bec.isEditing()).toBe(true);
    // Why: The press on another block applies and closes the editor (INV-30), and the drag then selects, so it is stopped.
    expect(drag(hello(), hello()).defaultPrevented).toBe(true);
    expect(s.bec.isEditing()).toBe(false);
    expect(s.bec.readSelectedBlockRange()).not.toBeNull();
    s.bec.dispatch("escapePressed");
    s.bec.dispatch("editModeToggled");
    expect(drag(hello(), hello()).defaultPrevented).toBe(false);
  });
});

describe("AT-RNG the bar and the actions (INV-74 (2) to (5))", () => {
  it("AT-RNG-22 should show three icon buttons with their tooltips and aria-labels from config.ts (U1)", async () => {
    s = await setupEdit(DOC);
    select(textIn(el("Hello")) as Node, 0, textIn(el("Hello")) as Node, 3);
    s.frame();
    expect([...bar().querySelectorAll("button")].map((b) => b.querySelectorAll("svg").length)).toEqual([1, 1, 1]);
    const messages = CONFIG.messages.blockRange;
    const mod = CONFIG.messages.palette.modifier.other;
    expect(bar().getAttribute("role")).toBe("toolbar");
    expect(bar().getAttribute("aria-label")).toBe(messages.bar);
    expect([0, 1, 2].map((i) => button(i).getAttribute("aria-label"))).toEqual([messages.delete, messages.cut(mod), messages.copy(mod)]);
    expect([0, 1, 2].map((i) => button(i).title)).toEqual([messages.delete, messages.cut(mod), messages.copy(mod)]);
    expect([0, 1, 2].map((i) => button(i).tabIndex)).toEqual([-1, -1, -1]);
    expect(bar().parentNode).toBe(document.body);
  });

  it("AT-RNG-23 should delete the blocks in one unit with no toast, remove the selection and the bar, and bring them back by one Undo", async () => {
    s = await setupEdit(DOC);
    select(textIn(el("Hello")) as Node, 2, textIn(el("- a")) as Node, 0);
    s.frame();
    press(button(0));
    expect(s.drawing.body.getBody()).toBe("# Title\n\n- a\n- b\n\nLast para.\n");
    expect(s.host.showToast).not.toHaveBeenCalled();
    expect((window.getSelection() as Selection).rangeCount).toBe(0);
    expect(bar().hidden).toBe(true);
    await flush();
    s.bec.dispatch("undoRequested");
    expect(s.drawing.body.getBody()).toBe(DOC);
    s.bec.dispatch("redoRequested");
    expect(s.drawing.body.getBody()).toBe("# Title\n\n- a\n- b\n\nLast para.\n");
  });

  it("AT-RNG-24 should write the source to the clipboard first and then remove the blocks on Cut", async () => {
    s = await setupEdit(DOC);
    select(textIn(el("Hello")) as Node, 0, textIn(el("Second")) as Node, 1);
    s.frame();
    let bodyAtWrite = "";
    s.host.writeClipboardNow.mockImplementation(() => {
      bodyAtWrite = s.drawing.body.getBody();
      return true;
    });
    press(button(1));
    expect(bodyAtWrite).toBe(DOC);
    expect(s.host.writeClipboardNow).toHaveBeenCalledWith("Hello world.\n\nSecond para.");
    expect(s.drawing.body.getBody()).toBe("# Title\n\n- a\n- b\n\nLast para.\n");
  });

  it("AT-RNG-25 should delete nothing and say so in one toast when the write of a cut fails, and never wait for a later write", async () => {
    s = await setupEdit(DOC);
    s.host.writeClipboardNow.mockReturnValue(false);
    select(textIn(el("Hello")) as Node, 0, textIn(el("Second")) as Node, 1);
    s.bec.dispatch("blockRangeCutRequested", s.bec.readSelectedBlockRange());
    expect(s.host.writeClipboardNow).toHaveBeenCalledWith("Hello world.\n\nSecond para.");
    expect(s.host.writeClipboardAsync).not.toHaveBeenCalled();
    expect(s.drawing.body.getBody()).toBe(DOC);
    expect(s.drawing.body.canUndo()).toBe(false);
    expect(s.host.showToast.mock.calls).toEqual([[CONFIG.messages.blockRange.cutFailed]]);
  });

  it("AT-RNG-42 should show one toast and no check, and change nothing, when the write of a copy fails", async () => {
    s = await setupEdit(DOC);
    s.host.writeClipboardNow.mockReturnValue(false);
    s.host.writeClipboardAsync.mockReturnValue(Promise.resolve(false));
    select(textIn(el("Hello")) as Node, 0, textIn(el("Second")) as Node, 1);
    s.frame();
    press(button(2));
    expect(s.host.writeClipboardNow).toHaveBeenCalledWith("Hello world.\n\nSecond para.", undefined);
    await flush();
    expect(s.host.writeClipboardAsync).toHaveBeenCalledWith("Hello world.\n\nSecond para.");
    expect(s.host.showToast.mock.calls).toEqual([[CONFIG.messages.blockRange.copyFailed]]);
    expect(button(2).classList.contains("is-copied")).toBe(false);
    expect(s.drawing.body.getBody()).toBe(DOC);
  });

  it("AT-RNG-43 should show the check once a copy is written a little later (navigator.clipboard), or the toast when it fails", async () => {
    s = await setupEdit(DOC);
    select(textIn(el("Hello")) as Node, 0, textIn(el("Second")) as Node, 1);
    s.frame();
    s.host.writeClipboardNow.mockReturnValue(false);
    press(button(2));
    await flush();
    expect(button(2).classList.contains("is-copied")).toBe(true);
    expect(s.host.showToast).not.toHaveBeenCalled();
    s.host.writeClipboardAsync.mockReturnValue(Promise.resolve(false));
    s.bec.dispatch("blockRangeCopyRequested", s.bec.readSelectedBlockRange());
    await flush();
    expect(s.host.showToast.mock.calls).toEqual([[CONFIG.messages.blockRange.copyFailed]]);
  });

  it("AT-RNG-26 should put the source on the clipboard on Copy, change nothing, keep the selection and show a check on the button for a moment (D11)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    s = await setupEdit(DOC);
    select(textIn(el("Second")) as Node, 0, textIn(el("Last")) as Node, 1);
    s.frame();
    const copy = button(2);
    const icon = copy.innerHTML;
    press(copy);
    expect(s.host.writeClipboardNow).toHaveBeenCalledWith("Second para.\n\n- a\n- b\n\nLast para.", undefined);
    expect(s.host.writeClipboardAsync).not.toHaveBeenCalled();
    expect(s.drawing.body.getBody()).toBe(DOC);
    expect(s.drawing.body.canUndo()).toBe(false);
    expect((window.getSelection() as Selection).isCollapsed).toBe(false);
    expect(copy.classList.contains("is-copied")).toBe(true);
    expect(copy.innerHTML).not.toBe(icon);
    vi.advanceTimersByTime(CONFIG.ui.copyFeedbackDuration);
    expect(copy.classList.contains("is-copied")).toBe(false);
    expect(copy.innerHTML).toBe(icon);
  });

  it("AT-RNG-27 should run nothing on a press released on another button, or a press with another button (as INV-34)", async () => {
    s = await setupEdit(DOC);
    select(textIn(el("Hello")) as Node, 0, textIn(el("Second")) as Node, 1);
    s.frame();
    press(button(0), button(1));
    expect(s.drawing.body.getBody()).toBe(DOC);
    pointer(button(0), "pointerdown", { button: 2 });
    pointer(button(0), "pointerup", { button: 2 });
    expect(s.drawing.body.getBody()).toBe(DOC);
    const down = pointer(button(0), "pointerdown");
    expect(down.defaultPrevented).toBe(true); // Why: The selection and the focus stay.
  });

  it("AT-RNG-28 should take the range away first on Esc and keep edit mode, and hide the palette on the next Esc (D14)", async () => {
    s = await setupEdit(DOC);
    select(textIn(el("Hello")) as Node, 0, textIn(el("Second")) as Node, 1);
    s.bec.dispatch("escapePressed");
    expect((window.getSelection() as Selection).rangeCount).toBe(0);
    expect(framed()).toEqual([]);
    expect(s.host.hidePalette).not.toHaveBeenCalled();
    s.bec.dispatch("escapePressed");
    expect(s.host.hidePalette).toHaveBeenCalledTimes(1);
  });

  it("AT-RNG-29 should only do the full render (INV-45) on a delete or a cut with an unrendered #editor change, and still copy on a copy", async () => {
    s = await setupEdit(DOC);
    s.typeInTopEditor();
    select(textIn(el("Hello")) as Node, 0, textIn(el("Second")) as Node, 1);
    const range = s.bec.readSelectedBlockRange();
    s.bec.dispatch("blockRangeDeleteRequested", range);
    s.bec.dispatch("blockRangeCutRequested", range);
    expect(s.host.renderFromEditor).toHaveBeenCalledTimes(2);
    expect(s.host.writeClipboardNow).not.toHaveBeenCalled();
    expect(s.drawing.body.getBody()).toBe(DOC);
    s.bec.dispatch("blockRangeCopyRequested", range);
    expect(s.host.writeClipboardNow).toHaveBeenCalledWith("Hello world.\n\nSecond para.", undefined);
  });

  it("AT-RNG-40 should let the frame follow while the mouse button is held (a drag still selecting), and let the bar wait for the release", async () => {
    s = await setupEdit(DOC);
    pointer((textIn(el("Hello")) as Node).parentNode as ParentNode, "pointerdown");
    select(textIn(el("Hello")) as Node, 0, textIn(el("Second")) as Node, 1);
    expect(s.bec.readSelectedBlockRange()).not.toBeNull();
    s.frame();
    expect(framed()).toHaveLength(2);
    expect(bar()?.hidden ?? true).toBe(true); // Why: The bar is not made yet, or is hidden.
    pointer((textIn(el("Second")) as Node).parentNode as ParentNode, "pointerup", { x: 80 });
    s.frame();
    expect(bar().hidden).toBe(false);
    // Why: A release outside the window never arrives, so a move with no button ends the drag.
    pointer((textIn(el("Hello")) as Node).parentNode as ParentNode, "pointerdown");
    s.frame();
    expect(bar().hidden).toBe(true);
    ((textIn(el("Second")) as Node).parentNode as ParentNode).dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse", buttons: 0 }));
    s.frame();
    expect(bar().hidden).toBe(false);
  });

  it("AT-RNG-45 INV-74 (1) should change nothing on reading the range: no frame, no bar, the gaps are not told (L1)", async () => {
    s = await setupEdit(DOC);
    const told = vi.spyOn(s.bec._gaps, "hide");
    select(textIn(el("Hello")) as Node, 0, textIn(el("Second")) as Node, 1);
    expect(s.bec.readSelectedBlockRange()).not.toBeNull();
    expect(s.bec.readSelectedBlockRange()).not.toBeNull();
    expect(framed()).toEqual([]);
    expect(bar()).toBeNull();
    expect(told).not.toHaveBeenCalled();
    s.frame();
    expect(framed()).toHaveLength(2);
    expect(told).toHaveBeenCalled();
  });

  it("AT-RNG-46 INV-74 (1) should read the selection again on a press on the bar, and act on a range made in the same frame (L7)", async () => {
    s = await setupEdit(DOC);
    select(textIn(el("Hello")) as Node, 0, textIn(el("Hello")) as Node, 3);
    s.frame(); // Why: The bar shows Hello.
    select(textIn(el("Hello")) as Node, 0, textIn(el("Second")) as Node, 3); // Why: No frame has run yet.
    press(button(0));
    expect(s.drawing.body.getBody()).toBe("# Title\n\n- a\n- b\n\nLast para.\n");
  });

  it("AT-RNG-47 INV-74 (2) should frame only the blocks within a screen of the viewport, and move the frame on scroll (M1)", async () => {
    s = await setupEdit(DOC);
    const wrappers = s.markdownRenderer.getBlockElements();
    const height = window.innerHeight;
    // Why: The boxes are far apart, so the second block is in view and the others are 3 or more screens away.
    let shift = 0;
    const tops = [-4 * height, 10, 4 * height, 8 * height, 12 * height];
    wrappers.forEach((w, i) => {
      w.getBoundingClientRect = () => ({ top: tops[i] - shift, bottom: tops[i] - shift + 20, left: 0, right: 100, width: 100, height: 20 }) as DOMRect;
    });
    const r = document.createRange();
    r.selectNodeContents(s.preview);
    (window.getSelection() as Selection).removeAllRanges();
    (window.getSelection() as Selection).addRange(r);
    expect(s.bec.readSelectedBlockRange()).toMatchObject({ firstId: id("# Title"), lastId: id("Last") }); // Why: The range is still every block.
    s.frame();
    expect(framed()).toEqual([wrappers[1]]);
    shift = 4 * height; // Why: Scrolled down by 4 screens, the third block is in view.
    s.frame();
    expect(framed()).toEqual([wrappers[2]]);
  });

  it("AT-RNG-30 should do nothing for a range whose blocks are gone (an undo, a newer render)", async () => {
    s = await setupEdit(DOC);
    select(textIn(el("Hello")) as Node, 0, textIn(el("Second")) as Node, 1);
    const range = s.bec.readSelectedBlockRange();
    s.drawing.editing.commitBlock(id("Hello"), "Hello changed.");
    await flush();
    s.bec.dispatch("blockRangeDeleteRequested", range);
    expect(s.drawing.body.getBody()).toBe(DOC.replace("Hello world.", "Hello changed."));
  });
});

describe("AT-RNG-53 a wheel turn over the bar scrolls the preview (INV-74 (2), as AQ8 for the gap line)", () => {
  /** Why: The preview scrolls itself (the desktop layout), and its scrollBy fires a scroll as the browser's. */
  function scrollable(preview: HTMLElement) {
    preview.style.overflowY = "auto";
    Object.defineProperty(preview, "clientHeight", { configurable: true, value: 400 });
    Object.defineProperty(preview, "scrollHeight", { configurable: true, value: 2000 });
    preview.scrollBy = vi.fn(() => preview.dispatchEvent(new Event("scroll")));
  }
  function wheel(init: WheelEventInit) {
    const e = new WheelEvent("wheel", { bubbles: true, cancelable: true, ...init });
    bar().dispatchEvent(e);
    return e;
  }
  async function shownRange() {
    s = await setupEdit(DOC);
    select(textIn(el("Hello")) as Node, 2, textIn(el("Second")) as Node, 3);
    s.frame();
    expect(bar().hidden).toBe(false);
  }

  it("should scroll the preview by the wheel turn (pixels, lines, pages, Shift sideways), take the default, keep the bar and the frame, and leave Ctrl+wheel and the touch layout to the browser", async () => {
    await shownRange();
    scrollable(s.preview);
    const e = wheel({ deltaY: 120 });
    expect(e.defaultPrevented).toBe(true);
    expect(s.preview.scrollBy).toHaveBeenLastCalledWith({ left: 0, top: 120 });
    wheel({ deltaY: 3, deltaMode: WheelEvent.DOM_DELTA_LINE });
    expect(s.preview.scrollBy).toHaveBeenLastCalledWith({ left: 0, top: 120 });
    wheel({ deltaY: -1, deltaMode: WheelEvent.DOM_DELTA_PAGE });
    expect(s.preview.scrollBy).toHaveBeenLastCalledWith({ left: 0, top: -400 });
    wheel({ deltaY: 50, shiftKey: true });
    expect(s.preview.scrollBy).toHaveBeenLastCalledWith({ left: 50, top: 0 });
    s.frame(); // Why: The scroll places the bar and the frame again.
    expect(bar().hidden).toBe(false);
    expect(framed()).toEqual([el("Hello"), el("Second")]);
    // Why: Ctrl+wheel (the browser's zoom), or a preview that does not scroll itself (the touch layout), is the browser's.
    expect(s.preview.scrollBy).toHaveBeenCalledTimes(4);
    expect(wheel({ deltaY: -100, ctrlKey: true }).defaultPrevented).toBe(false);
    s.preview.style.overflowY = "visible";
    expect(wheel({ deltaY: 120 }).defaultPrevented).toBe(false);
    expect(s.preview.scrollBy).toHaveBeenCalledTimes(4);
    expect(bar().hidden).toBe(false);
  });
});
