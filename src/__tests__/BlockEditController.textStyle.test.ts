import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return { ...actual, applyTheme: vi.fn(), waitForDOMStability: vi.fn().mockResolvedValue(true) };
});

import BlockCaretMap from "../js/classes/BlockCaretMap.ts";
import { setupEdit, drawn } from "./helpers/editStack.ts";
import { tap } from "./helpers/editDom.ts";
import type { EditStack } from "./helpers/editStack.ts";
import type MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";
import type { MarkdownBlock } from "../js/classes/MarkdownBlockModel.ts";

// Spec: INV-83, INV-84, INV-40.

const DOC = "# Title\n\nHello world.\n\n```\ncode here\n```\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n";
const isType = (type: string) => (b: MarkdownBlock) => b.type === type;

/** Why: jsdom has no computed styles for the rendered elements, so these stand for the browser's. */
const STYLES: Record<string, Partial<CSSStyleDeclaration>> = {
  P: { fontFamily: "BodySans", fontSize: "16px", fontWeight: "400", fontStyle: "normal", lineHeight: "normal", letterSpacing: "normal", marginTop: "16px", marginBottom: "16px" },
  H1: { fontFamily: "BodySans", fontSize: "32px", fontWeight: "700", fontStyle: "normal", lineHeight: "normal", letterSpacing: "normal", marginTop: "21.44px", marginBottom: "21.44px" },
  CODE: { fontFamily: "CodeMono", fontSize: "13px", fontWeight: "400", fontStyle: "normal", lineHeight: "normal", letterSpacing: "normal" },
  PRE: { marginTop: "16px", marginBottom: "16px", paddingTop: "16px", paddingRight: "16px", paddingBottom: "16px", paddingLeft: "16px" },
  LI: { fontFamily: "BodySans", fontSize: "15px", fontWeight: "400", fontStyle: "normal", lineHeight: "24px", letterSpacing: "normal" },
  UL: { marginTop: "12px", marginBottom: "12px" },
  BLOCKQUOTE: { fontFamily: "BodySans", fontSize: "16px", fontWeight: "400", fontStyle: "normal", lineHeight: "normal", letterSpacing: "normal", marginTop: "8px", marginBottom: "8px" },
  // Why: DIV is #preview itself, the body text, for a block that has no rendering yet.
  DIV: { fontFamily: "BodySans", fontSize: "16px", fontWeight: "400", fontStyle: "normal", lineHeight: "24px", letterSpacing: "normal" },
};
const LIST_DOC = "- one item\n- two items\n\n> quoted words\n";

let s: EditStack;
afterEach(() => {
  s?.teardown();
  s = null as unknown as EditStack;
  vi.restoreAllMocks();
});

function fakeComputedStyles() {
  const real = window.getComputedStyle.bind(window);
  vi.spyOn(window, "getComputedStyle").mockImplementation((el) => ((el.closest?.("#preview") && STYLES[el.tagName]) || real(el)) as CSSStyleDeclaration);
}

function open(pred: (block: MarkdownBlock) => boolean) {
  const { block, el } = s.block(pred);
  tap(el.querySelector(":scope > .grsmd-table-tab") ?? el.firstElementChild ?? el);
  return { block, el, ta: s.editor() };
}

describe("AT-BEC-TS INV-83 the editor takes the rendered block's text style", () => {
  it("AT-BEC-TS-01 should take the body text's font, size, weight, line height and margins for a paragraph", async () => {
    s = await setupEdit(DOC);
    fakeComputedStyles();
    const { ta } = open(isType("paragraph"));
    expect(ta.style.fontFamily).toBe("BodySans");
    expect(ta.style.fontSize).toBe("16px");
    expect(ta.style.fontWeight).toBe("400");
    expect(ta.style.lineHeight).toBe("normal");
    expect(ta.style.marginTop).toBe("16px");
    expect(ta.style.marginBottom).toBe("16px");
    expect(ta.style.paddingTop).toBe(""); // Why: style.css gives no padding.
  });

  it("AT-BEC-TS-02 should take its own size and weight for a heading", async () => {
    s = await setupEdit(DOC);
    fakeComputedStyles();
    const { ta } = open(isType("heading"));
    expect(ta.style.fontSize).toBe("32px");
    expect(ta.style.fontWeight).toBe("700");
  });

  it("AT-BEC-TS-03 should take the code's font and size, and the box's padding, for a code block", async () => {
    s = await setupEdit(DOC);
    fakeComputedStyles();
    const { ta } = open(isType("code"));
    expect(ta.style.fontFamily).toBe("CodeMono");
    expect(ta.style.fontSize).toBe("13px");
    expect(ta.style.paddingLeft).toBe("16px");
  });

  it("AT-BEC-TS-04 should keep the monospace of style.css for a table's source (INV-61)", async () => {
    s = await setupEdit(DOC);
    fakeComputedStyles();
    const { ta } = open(isType("table"));
    expect(ta.value).toMatch(/^\| a/);
    expect(ta.style.fontFamily).toBe("");
    expect(ta.style.fontSize).toBe("");
  });

  it("AT-BEC-TS-10 should take the item's text style and the list's margins for a list", async () => {
    s = await setupEdit(LIST_DOC);
    fakeComputedStyles();
    const { ta } = open(isType("list"));
    expect(ta.style.fontFamily).toBe("BodySans");
    expect(ta.style.fontSize).toBe("15px");
    expect(ta.style.lineHeight).toBe("24px");
    expect(ta.style.marginTop).toBe("12px");
    expect(ta.style.paddingTop).toBe("");
  });

  it("AT-BEC-TS-11 should take its paragraph's text style and the quote's margins for a quote", async () => {
    s = await setupEdit(LIST_DOC);
    fakeComputedStyles();
    const { ta } = open(isType("blockquote"));
    expect(ta.value).toMatch(/^> quoted/);
    expect(ta.style.fontFamily).toBe("BodySans");
    expect(ta.style.marginTop).toBe("8px");
  });

  it("AT-BEC-TS-12 should take the body text for a new block from a gap (ESF-7)", async () => {
    s = await setupEdit(DOC);
    fakeComputedStyles();
    const blocks = (s.orchestrator.getModel() as MarkdownBlockModel).getBlocks();
    s.bec.dispatch("gapInsertRequested", { kind: "gap", afterBlockId: blocks[0].id, beforeBlockId: blocks[1].id });
    const ta = s.editor();
    expect(ta.value).toBe("");
    expect(ta.style.fontFamily).toBe("BodySans");
    expect(ta.style.lineHeight).toBe("24px");
  });

  it("AT-BEC-TS-13 should take the body text for the first block of an empty document (ESF-7)", async () => {
    s = await setupEdit(null, { editMode: false });
    fakeComputedStyles();
    s.bec.dispatch("emptyDocumentStarted");
    await drawn(s);
    const ta = s.editor();
    expect(ta.value).toBe("");
    expect(ta.style.fontFamily).toBe("BodySans");
    expect(ta.style.fontSize).toBe("16px");
  });
});

describe("AT-BEC-TS INV-84 the caret where the block was pressed", () => {
  it("AT-BEC-TS-05 should turn the press's place in the rendered text into the caret in the source", async () => {
    s = await setupEdit(DOC);
    fakeComputedStyles();
    // Why: The caret is right after "Hello" (5 characters, no whitespace before the caret).
    const textPlaceAtPoint = vi.spyOn(BlockCaretMap, "textPlaceAtPoint").mockReturnValue({ count: 5, isAfterSpace: false, lineOffset: 0, index: 5, text: "Hello world." });
    const { ta } = open(isType("paragraph"));
    expect(textPlaceAtPoint).toHaveBeenCalled();
    expect(ta.selectionStart).toBe(5);
    expect(ta.selectionEnd).toBe(5);
  });

  it("AT-BEC-TS-06 should keep the caret at the end, as before, for a press off the text", async () => {
    s = await setupEdit(DOC);
    fakeComputedStyles();
    vi.spyOn(BlockCaretMap, "textPlaceAtPoint").mockReturnValue(null);
    const { ta } = open(isType("paragraph"));
    expect(ta.selectionStart).toBe(ta.value.length);
  });
});

describe("AT-BEC-TS INV-40 fitting the height and typing do not move the view", () => {
  /** Summary: The function shall collect, in order, the heights the editor is given from now on. */
  function heightsOf(ta: HTMLElement) {
    const heights: string[] = [];
    const style = ta.style;
    const setProperty = style.setProperty.bind(style);
    Object.defineProperty(style, "height", {
      configurable: true,
      get: () => style.getPropertyValue("height"),
      set: (value) => {
        heights.push(value);
        setProperty("height", value);
      },
    });
    return heights;
  }

  /** Summary: The function shall give a textarea, from now on, a scrollHeight of 20 px per line of its value. */
  function linesHigh() {
    Object.defineProperty(HTMLTextAreaElement.prototype, "scrollHeight", {
      configurable: true,
      get() {
        return this.value.split("\n").length * 20;
      },
    });
  }

  function typeAtCaret(ta: HTMLTextAreaElement, text: string) {
    ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, "end");
    ta.dispatchEvent(new Event("input", { bubbles: true }));
  }

  afterEach(() => {
    delete (HTMLTextAreaElement.prototype as { scrollHeight?: number }).scrollHeight;
  });

  it("AT-BEC-TS-07 should never make the editor shorter to measure it for an input that only adds text (the iPad, beta2)", async () => {
    linesHigh();
    s = await setupEdit(DOC);
    const { ta } = open(isType("paragraph"));
    const heights = heightsOf(ta);
    typeAtCaret(ta, "x");
    typeAtCaret(ta, "\nmore");
    ta.setSelectionRange(0, 0);
    typeAtCaret(ta, "first\n"); // Why: An insert at the start only adds text too.
    expect(heights).toEqual(["20px", "40px", "60px"]);
  });

  it("AT-BEC-TS-08 should read the view once per key, in the layout of the measure, and not put an unmoved view back", async () => {
    s = await setupEdit(DOC);
    const { ta } = open(isType("paragraph"));
    const steps: string[] = [];
    Object.defineProperty(ta, "scrollHeight", { configurable: true, get: () => (steps.push("measure"), 20) });
    typeAtCaret(ta, "x"); // Why: The editor has its height then, so the next key does not change it.
    steps.length = 0;
    vi.spyOn(s.scrollMemento, "readScrollTop").mockImplementation(() => (steps.push("view"), 0));
    const heights = heightsOf(ta);
    const restore = vi.spyOn(s.scrollMemento, "restore");
    const caret = vi.spyOn(BlockCaretMap, "caretLineTopIn");
    typeAtCaret(ta, " more");
    // Why: The view before the input is the one noted at the last scroll (G10).
    expect(steps).toEqual(["measure", "view"]);
    expect(heights).toEqual(["20px"]);
    expect(restore).not.toHaveBeenCalled();
    expect(caret).not.toHaveBeenCalled(); // Why: Nothing more is laid out.
  });

  it("AT-BEC-TS-09a should measure short an input that takes text away, only grow during an IME composition, and fit in full at its end", async () => {
    linesHigh();
    s = await setupEdit(DOC);
    const { ta } = open(isType("paragraph"));
    typeAtCaret(ta, "\na\nb");
    const heights = heightsOf(ta);
    // Why: A deletion (Backspace) and a replacement of a selection follow.
    ta.setRangeText("", ta.selectionStart - 2, ta.selectionStart, "end");
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    ta.setSelectionRange(0, 3);
    typeAtCaret(ta, "Z");
    expect(heights).toEqual(["auto", "40px", "auto", "40px"]);
    heights.length = 0;
    ta.dispatchEvent(new Event("compositionstart"));
    typeAtCaret(ta, "\nka");
    ta.setRangeText("\u304b", ta.selectionStart - 2, ta.selectionStart, "end"); // Why: The composed text replaces what was typed.
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    expect(heights).toEqual(["60px", "60px"]);
    ta.dispatchEvent(new Event("compositionend"));
    expect(heights).toEqual(["60px", "60px", "auto", "60px"]);
  });

  it("AT-BEC-TS-09b should not measure the same text again (a second fit after an edit put in) short", async () => {
    linesHigh();
    s = await setupEdit(DOC);
    const { ta } = open(isType("paragraph"));
    const heights = heightsOf(ta);
    typeAtCaret(ta, "x");
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    expect(heights).toEqual(["20px", "20px"]);
  });

  /** Summary: The function shall type an input that moves the view from seen (a scroll the browser reported) to now, with the caret's line lineTop below the editor's top at editorTop on screen, lines of 20 px and what is shown from shown[0] to shown[1]. */
  function movedByInput(ta: HTMLTextAreaElement, { seen, now, lineTop, editorTop, shown }: { seen: number; now: number; lineTop: number | null; editorTop: number; shown: [from: number, to: number] }) {
    const save = vi.spyOn(s.scrollMemento, "readScrollTop").mockReturnValue(seen);
    s.preview.dispatchEvent(new Event("scroll"));
    save.mockReturnValue(now);
    vi.spyOn(BlockCaretMap, "caretLineTopIn").mockReturnValue(lineTop);
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((el) => (el === ta ? ({ lineHeight: "20px", fontSize: "16px" } as CSSStyleDeclaration) : real(el)));
    ta.getBoundingClientRect = () => ({ top: editorTop, bottom: editorTop + 400, left: 0, right: 100, width: 100, height: 400 }) as DOMRect;
    vi.spyOn(s.scrollMemento, "shownTopEdge").mockReturnValue(shown[0]);
    vi.spyOn(s.scrollMemento, "shownBottomEdge").mockReturnValue(shown[1]);
    const restore = vi.spyOn(s.scrollMemento, "restore").mockImplementation(() => {});
    ta.value += " more";
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    return restore;
  }

  it("AT-BEC-TS-16 should go back when the input moved the view and the caret's line is in view where it was (WebKit, Chromium's anchoring)", async () => {
    s = await setupEdit(DOC);
    const { ta } = open(isType("paragraph"));
    // Why: The view moved down 280; with the view back, the caret's line is at 100 + 50 + 280 = 430.
    const restore = movedByInput(ta, { seen: 120, now: 400, lineTop: 50, editorTop: 100, shown: [0, 600] });
    expect(BlockCaretMap.caretLineTopIn).toHaveBeenCalledWith(ta, ta.selectionEnd, expect.any(Number));
    expect(restore).toHaveBeenCalledWith(120);
  });

  it("AT-BEC-TS-17a should go back and then move the least that shows the caret's line when it would end below what is shown where the view was", async () => {
    s = await setupEdit(DOC);
    const { ta } = open(isType("paragraph"));
    // Why: The line would end at 100 + 50 + 280 + 20 = 450, 10 below 440.
    expect(movedByInput(ta, { seen: 120, now: 400, lineTop: 50, editorTop: 100, shown: [0, 440] })).toHaveBeenCalledWith(130);
  });

  it("AT-BEC-TS-17b should go back and then move the least that shows the caret's line when it would be above what is shown where the view was", async () => {
    s = await setupEdit(DOC);
    const { ta } = open(isType("paragraph"));
    // Why: The view moved up 280; the line would be at 100 + 50 - 280 = -130, 130 above 0.
    expect(movedByInput(ta, { seen: 400, now: 120, lineTop: 50, editorTop: 100, shown: [0, 600] })).toHaveBeenCalledWith(270);
  });

  it("AT-BEC-TS-17c should do nothing more when the browser moved the view by just that least (a line at the bottom edge)", async () => {
    s = await setupEdit(DOC);
    const { ta } = open(isType("paragraph"));
    // Why: The view moved down 18; the line would end at 370 + 50 + 18 + 20 = 458, 18 below 440.
    expect(movedByInput(ta, { seen: 120, now: 138, lineTop: 50, editorTop: 370, shown: [0, 440] })).not.toHaveBeenCalled();
  });

  it("AT-BEC-TS-18 should leave the move for a caret too far into a wrapping text to be measured", async () => {
    s = await setupEdit(DOC);
    const { ta } = open(isType("paragraph"));
    expect(movedByInput(ta, { seen: 120, now: 400, lineTop: null, editorTop: 100, shown: [0, 600] })).not.toHaveBeenCalled();
  });

  it("AT-BEC-TS-19a should go back for a caret too far to be measured when the view was pulled back to the end while the editor was short (ESF-1, ESF-8)", async () => {
    s = await setupEdit(DOC);
    const { ta } = open(isType("paragraph"));
    // Why: jsdom's view ends at 0, so 95 (above 120) is at the end.
    expect(movedByInput(ta, { seen: 120, now: 95, lineTop: null, editorTop: 100, shown: [0, 600] })).toHaveBeenCalledWith(120);
  });

  it("AT-BEC-TS-19b should leave the move for a caret too far to be measured when the view is above where it was but not at the end", async () => {
    s = await setupEdit(DOC);
    const { ta } = open(isType("paragraph"));
    Object.defineProperty(s.preview, "scrollHeight", { value: 600, configurable: true });
    Object.defineProperty(s.preview, "clientHeight", { value: 100, configurable: true });
    expect(movedByInput(ta, { seen: 120, now: 95, lineTop: null, editorTop: 100, shown: [0, 600] })).not.toHaveBeenCalled();
  });

  it("AT-BEC-TS-20 should measure the next added letter short after the editor got wider (an iPad turned, a window widened), as fewer lines may wrap", async () => {
    linesHigh();
    s = await setupEdit(DOC);
    const { ta } = open(isType("paragraph"));
    let width = 300;
    Object.defineProperty(ta, "clientWidth", { configurable: true, get: () => width });
    typeAtCaret(ta, "x"); // Why: The width is noted at this fit.
    const heights = heightsOf(ta);
    typeAtCaret(ta, "y");
    expect(heights).toEqual(["20px"]);
    width = 500;
    typeAtCaret(ta, "z");
    expect(heights).toEqual(["20px", "auto", "20px"]);
  });

  /**
   * Summary: The function shall type an Enter that the browser answers with no move of the view, in an editor whose top is at editorTop and which grows from one line of 20 px to two.
   */
  function grownByInput(ta: HTMLTextAreaElement, { lineTop, editorTop, shown }: { lineTop: number | null; editorTop: number; shown: [from: number, to: number] }) {
    linesHigh();
    const measured = vi.spyOn(BlockCaretMap, "caretLineTopIn").mockReturnValue(lineTop);
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((el) => (el === ta ? ({ lineHeight: "20px", fontSize: "16px" } as CSSStyleDeclaration) : real(el)));
    ta.getBoundingClientRect = () => ({ top: editorTop, bottom: editorTop + parseFloat(ta.style.height) }) as DOMRect;
    vi.spyOn(s.scrollMemento, "readScrollTop").mockReturnValue(120);
    s.preview.dispatchEvent(new Event("scroll"));
    vi.spyOn(s.scrollMemento, "shownTopEdge").mockReturnValue(shown[0]);
    vi.spyOn(s.scrollMemento, "shownBottomEdge").mockReturnValue(shown[1]);
    const restore = vi.spyOn(s.scrollMemento, "restore").mockImplementation(() => {});
    typeAtCaret(ta, "\n");
    expect(ta.style.height).toBe("40px");
    return { restore, measured };
  }

  it("AT-BEC-TS-21a should move the view the least that shows the caret's line when the editor grew, the view did not move and the line ends below what is shown (RVF-2)", async () => {
    s = await setupEdit(DOC);
    const { ta } = open(isType("paragraph"));
    // Why: The line ends at 585 + 20 + 20 = 625, 25 below 600, and the view was at 120.
    expect(grownByInput(ta, { lineTop: 20, editorTop: 585, shown: [0, 600] }).restore).toHaveBeenCalledWith(145);
  });

  it("AT-BEC-TS-21b should keep the view when the editor grew past the bottom of what is shown but the caret's line is in view", async () => {
    s = await setupEdit(DOC);
    const { ta } = open(isType("paragraph"));
    const { restore, measured } = grownByInput(ta, { lineTop: 0, editorTop: 575, shown: [0, 600] });
    expect(measured).toHaveBeenCalled();
    expect(restore).not.toHaveBeenCalled();
  });

  it("AT-BEC-TS-21c should not measure the caret's line when the editor grew and is in view as a whole (G10)", async () => {
    s = await setupEdit(DOC);
    const { ta } = open(isType("paragraph"));
    const { restore, measured } = grownByInput(ta, { lineTop: 20, editorTop: 100, shown: [0, 600] });
    expect(measured).not.toHaveBeenCalled();
    expect(restore).not.toHaveBeenCalled();
  });

  it("AT-BEC-TS-21d should keep the view when the editor grew and the caret is too far into a wrapping text to be measured", async () => {
    s = await setupEdit(DOC);
    const { ta } = open(isType("paragraph"));
    expect(grownByInput(ta, { lineTop: null, editorTop: 585, shown: [0, 600] }).restore).not.toHaveBeenCalled();
  });

  it.each([
    ["an Enter where the line wraps", "\n", 585, 145],
    ["a deletion that takes the caret a line up", null, -40, 100],
  ])("AT-BEC-TS-23 should move the view the least that shows the caret's line, with the height unchanged and the view unmoved, after %s", async (_name, typed, editorTop, wanted) => {
    s = await setupEdit(DOC);
    const { ta } = open(isType("paragraph"));
    Object.defineProperty(ta, "scrollHeight", { configurable: true, get: () => 60 });
    typeAtCaret(ta, "x");
    vi.spyOn(BlockCaretMap, "caretLineTopIn").mockReturnValue(20);
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((el) => (el === ta ? ({ lineHeight: "20px", fontSize: "16px" } as CSSStyleDeclaration) : real(el)));
    ta.getBoundingClientRect = () => ({ top: editorTop, bottom: editorTop + 60 }) as DOMRect;
    vi.spyOn(s.scrollMemento, "readScrollTop").mockReturnValue(120);
    s.preview.dispatchEvent(new Event("scroll"));
    vi.spyOn(s.scrollMemento, "shownTopEdge").mockReturnValue(0);
    vi.spyOn(s.scrollMemento, "shownBottomEdge").mockReturnValue(600);
    const restore = vi.spyOn(s.scrollMemento, "restore").mockImplementation(() => {});
    if (typed === null) {
      ta.setRangeText("", ta.selectionStart - 1, ta.selectionStart, "end");
      ta.dispatchEvent(new Event("input", { bubbles: true }));
    } else typeAtCaret(ta, typed);
    expect(ta.style.height).toBe("60px");
    expect(restore).toHaveBeenCalledTimes(1);
    expect(restore).toHaveBeenCalledWith(wanted);
  });

  it("AT-BEC-TS-24 should follow the caret's last place with the view on a second Enter, whose caret goes to its line only after the browser's input event", async () => {
    linesHigh();
    s = await setupEdit("# Title\n\nHello  \nworld.\n");
    const { ta } = open(isType("paragraph"));
    // Summary: The stand-in shall insert as the browser does: the caret after the inserted text, then one input event.
    const insertText = vi.fn((_command: string, _ui?: boolean, text?: string) => {
      typeAtCaret(ta, text as string);
      return true;
    });
    document.execCommand = insertText as unknown as typeof document.execCommand;
    vi.spyOn(BlockCaretMap, "caretLineTopIn").mockImplementation((editor, offset) => (editor.value.slice(0, offset).split("\n").length - 1) * 20);
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((el) => (el === ta ? ({ lineHeight: "20px", fontSize: "16px" } as CSSStyleDeclaration) : real(el)));
    ta.getBoundingClientRect = () => ({ top: 540, bottom: 540 + parseFloat(ta.style.height) }) as DOMRect;
    vi.spyOn(s.scrollMemento, "readScrollTop").mockReturnValue(120);
    s.preview.dispatchEvent(new Event("scroll"));
    vi.spyOn(s.scrollMemento, "shownTopEdge").mockReturnValue(0);
    vi.spyOn(s.scrollMemento, "shownBottomEdge").mockReturnValue(590);
    const restore = vi.spyOn(s.scrollMemento, "restore").mockImplementation(() => {});
    ta.setSelectionRange("Hello  \n".length, "Hello  \n".length);
    try {
      ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    } finally {
      delete (document as Partial<Document>).execCommand;
    }
    expect(insertText).toHaveBeenCalledTimes(1);
    expect(ta.value).toBe("Hello\n\nworld.");
    expect(ta.selectionEnd).toBe("Hello\n\n".length);
    // Why: The caret's last line ends at 540 + 40 + 20 = 600, 10 below 590; its line at the input event ended at 580, in view.
    expect(restore.mock.calls).toEqual([[130]]);
  });

  it("AT-BEC-TS-22 should read the view again with the new height after a deletion, as growing again can move it (Chromium's scroll anchoring), and go back to where the caret's line is in view", async () => {
    s = await setupEdit(DOC);
    const { ta } = open(isType("paragraph"));
    linesHigh();
    typeAtCaret(ta, "\na\nb");
    // Why: The view is at 120 while the editor is short, and at 900 once it is tall again, so its top is 780 further up then.
    let at = 120;
    vi.spyOn(s.scrollMemento, "readScrollTop").mockImplementation(() => (ta.style.height === "auto" ? 120 : at));
    s.preview.dispatchEvent(new Event("scroll"));
    at = 900;
    vi.spyOn(BlockCaretMap, "caretLineTopIn").mockReturnValue(20);
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((el) => (el === ta ? ({ lineHeight: "20px", fontSize: "16px" } as CSSStyleDeclaration) : real(el)));
    ta.getBoundingClientRect = () => ({ top: 100 - 780, bottom: 160 - 780 }) as DOMRect;
    vi.spyOn(s.scrollMemento, "shownTopEdge").mockReturnValue(0);
    vi.spyOn(s.scrollMemento, "shownBottomEdge").mockReturnValue(600);
    const restore = vi.spyOn(s.scrollMemento, "restore").mockImplementation(() => {});
    ta.setRangeText("", ta.selectionStart - 2, ta.selectionStart, "end");
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    expect(restore).toHaveBeenCalledTimes(1);
    expect(restore).toHaveBeenCalledWith(120);
  });
});
