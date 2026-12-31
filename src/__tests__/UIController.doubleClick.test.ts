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
import DiagramZoomController from "../js/classes/DiagramZoomController.ts";
import ImageZoom from "../js/classes/ImageZoom.ts";
import BlockCaretMap from "../js/classes/BlockCaretMap.ts";
import { setupApp, dropEvent, settle } from "./helpers/appStack.ts";
import { pointer, keydown } from "./helpers/editDom.ts";
import type { TestApp } from "./helpers/appStack.ts";
import type { MarkdownBlock } from "../js/classes/MarkdownBlockModel.ts";

// Spec: INV-57.
// Why: A touch or pen double tap does not enter edit mode (owner rulings AQ3, AQ13: the pen is as touch): the browser's default stays (zooming is by pinch, IPD1), and [Edit] and then a tap opens a block.

const DOC = "# Title\n\nHello [link](https://example.com/) word.\n\n| A | B |\n|---|---|\n| x | y |\n\n```mermaid\nflowchart TD\n  A --> B\n```\n";
const isPara = (b: MarkdownBlock) => b.type === "paragraph";

let app: TestApp;

beforeEach(() => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.mocked(showToast).mockClear();
});

afterEach(() => {
  app?.teardown();
  app = null as unknown as TestApp;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function withDocument(md = DOC) {
  app = await setupApp();
  document.dispatchEvent(dropEvent(new File([md], "doc.md", { lastModified: 1000 }), null));
  await settle();
  return app;
}

function dblclick(el: ChildNode | HTMLDivElement | HTMLElement, { x = 10, y = 10 } = {}) {
  const e = new MouseEvent("dblclick", { bubbles: true, cancelable: true, clientX: x, clientY: y });
  el.dispatchEvent(e);
  return e;
}

/** Summary: The function shall select the text of el, as the browser does on a double click. */
function selectWordIn(el: ChildNode | HTMLTableCellElement) {
  const sel = window.getSelection() as Selection;
  sel.removeAllRanges();
  const r = document.createRange();
  r.selectNodeContents(el);
  sel.addRange(r);
}

const mermaidBlock = () => app.block((b) => b.raw.startsWith("```mermaid")).el;

describe("AT-DBL INV-57 double click outside edit mode", () => {
  it("AT-DBL-01 should show the palette, open that block's editor and clear the selection on a paragraph", async () => {
    await withDocument();
    const p = app.block(isPara).el.firstElementChild as Element;
    selectWordIn(p.firstChild as ChildNode);
    dblclick((p.firstChild as ChildNode).parentNode as HTMLElement);
    expect(app.ui.palette.isShown()).toBe(true);
    expect(app.blockEditor()).not.toBeNull();
    expect(app.blockEditor().value).toBe("Hello [link](https://example.com/) word.");
    expect((window.getSelection() as Selection).isCollapsed).toBe(true);
  });

  it("AT-DBL-02 should enter edit mode only, with no editor, on the margin of the preview", async () => {
    await withDocument();
    dblclick(app.preview);
    expect(app.ui.palette.isShown()).toBe(true);
    expect(app.blockEditor()).toBeNull();
  });

  it("AT-DBL-03 should open a cell in place, and only enter edit mode on the table's margin (INV-57, INV-62)", async () => {
    await withDocument();
    const { el } = app.block((b) => b.type === "table");
    const td = el.querySelector("td") as HTMLTableCellElement;
    dblclick(td);
    expect(app.ui.palette.isShown()).toBe(true);
    expect(app.blockEditor()).toBeNull();
    expect(app.ui.blockEdit.cellState() !== null).toBe(true);
    expect(td.classList.contains("grsmd-cell-editing")).toBe(true);
    app.ui.blockEdit.dispatch("escapePressed");
    app.ui.blockEdit.dispatch("editModeToggled");
    app.ui.palette.hide();
    dblclick(el); // Why: The double click falls on the table block's margin.
    expect(app.ui.palette.isShown()).toBe(true);
    expect(app.ui.blockEdit.isEditing()).toBe(false);
  });

  it("AT-DBL-14 should open the table's source with the toast, as a click does, for a cell of a table not editable by cell (owner ruling Q-c)", async () => {
    await withDocument("# T\n\n| A | B |\n| --- | --- |\n| a</td><td>z | y |\n");
    const { el } = app.block((b) => b.type === "table");
    const td = el.querySelector("td") as HTMLTableCellElement;
    selectWordIn(td);
    dblclick(td);
    expect(app.ui.palette.isShown()).toBe(true);
    expect(app.ui.blockEdit.cellState() !== null).toBe(false);
    expect(app.blockEditor()?.value).toContain("| A | B |");
    expect(showToast).toHaveBeenCalledWith(CONFIG.messages.edit.tableNotCellEditable, CONFIG.codeView.toastDurationMs);
    expect((window.getSelection() as Selection).isCollapsed).toBe(true);
  });

  it("AT-DBL-04 should do nothing on a diagram, a link, a button, a summary or the placeholder of an external image (the diagram keeps its zoom reset)", async () => {
    await withDocument();
    const container = document.createElement("div");
    container.className = "mermaid";
    container.innerHTML = "<svg></svg>";
    mermaidBlock().appendChild(container);
    dblclick(container.firstChild as ChildNode);
    expect(app.ui.palette.isShown()).toBe(false);
    dblclick(app.preview.querySelector("a") as HTMLAnchorElement);
    expect(app.ui.palette.isShown()).toBe(false);
    for (const cls of ["plantuml-wrapper", "plantuml-diagram", "plantuml-pending"]) {
      const el = document.createElement("div");
      el.className = cls;
      mermaidBlock().appendChild(el);
      dblclick(el);
      expect(app.ui.palette.isShown(), cls).toBe(false);
    }
    const paragraph = app.block(isPara).el.firstElementChild as Element;
    for (const html of ["<button>b</button>", "<details><summary>s</summary></details>", '<span class="external-image-placeholder">i</span>']) {
      const holder = document.createElement("div");
      holder.innerHTML = html;
      paragraph.append(holder);
      const control = holder.querySelector("button, summary, .external-image-placeholder") as HTMLElement;
      dblclick(control);
      expect([app.ui.palette.isShown(), app.blockEditor()], html).toEqual([false, null]);
    }
  });

  it("AT-DBL-05 should open the editor of the empty block for an empty document", async () => {
    await withDocument("");
    dblclick(app.preview);
    expect(app.ui.palette.isShown()).toBe(true);
    expect(app.blockEditor()).not.toBeNull();
    expect(app.blockEditor().value).toBe("");
  });

  it("AT-DBL-06 should open no editor, render #editor and show the toast with unrendered #editor changes (INV-45)", async () => {
    await withDocument();
    app.elements.editor.value = "# Typed\n";
    app.elements.editor.dispatchEvent(new Event("input", { bubbles: true }));
    dblclick(app.block(isPara).el.firstElementChild as HTMLElement);
    await settle();
    expect(app.ui.palette.isShown()).toBe(true);
    expect(app.blockEditor()).toBeNull();
    expect(showToast).toHaveBeenCalledWith(CONFIG.messages.edit.editorRenderedFirst, CONFIG.codeView.toastDurationMs);
    expect(app.drawing.body.getBody()).toBe("# Typed\n");
  });

  it("AT-DBL-07 should treat the two clicks as start gestures in edit mode, and change nothing on the dblclick (no cell in 11-c)", async () => {
    await withDocument();
    keydown(document.body, "e");
    const p = app.block(isPara).el.firstElementChild as HTMLElement;
    for (let i = 0; i < 2; i++) {
      pointer(p, "pointerdown");
      pointer(p, "pointerup");
    }
    const ta = app.blockEditor();
    expect(ta).not.toBeNull();
    const dispatch = vi.spyOn(app.ui.blockEdit, "dispatch");
    dblclick(ta);
    expect(dispatch.mock.calls.map((c) => c[0])).toEqual([]); // Why: A textarea, inside the open editor, is excluded.
    dblclick(app.preview);
    expect(dispatch.mock.calls.map((c) => c[0])).toEqual(["previewDoubleClicked"]);
    expect(app.blockEditor()).toBe(ta); // Why: editingBlock has no cell for it.
    expect(app.ui.palette.isShown()).toBe(true);
  });

  it("AT-DBL-13 INV-57 should open nothing for a touch double tap followed by the browser's dblclick (AQ3)", async () => {
    await withDocument();
    const p = app.block(isPara).el.firstElementChild as HTMLElement;
    const dispatch = vi.spyOn(app.ui.blockEdit, "dispatch");
    for (let i = 0; i < 2; i++) {
      pointer(p, "pointerdown", { pointerType: "touch" });
      pointer(p, "pointerup", { pointerType: "touch" });
    }
    dblclick(p);
    expect(dispatch).not.toHaveBeenCalled();
    expect(app.blockEditor()).toBeNull();
    expect(app.ui.palette.isShown()).toBe(false);
  });

  it("AT-DBL-11 should still reset a diagram's zoom on its dblclick with the UIController listener there", async () => {
    await withDocument();
    const zoom = new DiagramZoomController(app.preview);
    const reset = vi.spyOn(zoom, "resetZoom");
    const container = document.createElement("div");
    container.className = "mermaid";
    container.innerHTML = "<svg></svg>";
    mermaidBlock().appendChild(container);
    dblclick(container.firstChild as ChildNode);
    expect(reset).toHaveBeenCalledTimes(1);
    expect(app.ui.palette.isShown()).toBe(false);
  });

  it("AT-IFT-31 INV-117 should reserve double click for fitted-down images and open the editor for a small image", async () => {
    await withDocument('<p><img alt="large"> <img alt="small" width="200"></p>');
    const large = app.preview.querySelector<HTMLImageElement>('img[alt="large"]') as HTMLImageElement;
    const small = app.preview.querySelector<HTMLImageElement>('img[alt="small"]') as HTMLImageElement;
    Object.defineProperties(large, {
      naturalWidth: { value: 2400 },
      naturalHeight: { value: 1200 },
      offsetWidth: { value: 960 },
    });
    Object.defineProperties(small, {
      naturalWidth: { value: 512 },
      naturalHeight: { value: 512 },
      offsetWidth: { value: 200 },
    });
    const computed = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation(
      /** Spec: INV-117. @purity semi-pure-mutable */
      (element, pseudo) => {
        if (element === large) return { width: "960px", height: "480px", boxSizing: "content-box" } as CSSStyleDeclaration;
        if (element === small) return { width: "200px", height: "200px", boxSizing: "content-box" } as CSSStyleDeclaration;
        return computed(element, pseudo);
      },
    );
    const body = app.drawing.body.getBody();
    const zoom = new ImageZoom(app.preview);
    try {
      expect(dblclick(large).defaultPrevented).toBe(true);
      expect(app.ui.palette.isShown()).toBe(false);
      large.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -1 }));
      expect(large.closest(".grsmd-image-zoom-frame")).not.toBeNull();
      expect(dblclick(large).defaultPrevented).toBe(true);
      expect(large.closest(".grsmd-image-zoom-frame")).toBeNull();
      expect(app.blockEditor()).toBeNull();
      expect(app.drawing.body.getBody()).toBe(body);
      expect(dblclick(small).defaultPrevented).toBe(false);
      expect(app.blockEditor()?.value).toContain('alt="small"');
    } finally {
      zoom.dispose();
    }
  });

  it("AT-DBL-12 should do nothing on a double click on the preview's scroll bar", async () => {
    await withDocument();
    Object.defineProperty(app.preview, "clientWidth", { configurable: true, value: 300 });
    Object.defineProperty(app.preview, "clientHeight", { configurable: true, value: 200 });
    dblclick(app.preview, { x: 305, y: 50 }); // Why: jsdom gives offsetX = clientX.
    expect(app.ui.palette.isShown()).toBe(false);
    dblclick(app.preview, { x: 50, y: 50 });
    expect(app.ui.palette.isShown()).toBe(true);
  });

  it.each(["touch", ""])("AT-DBL-08 INV-57 should not enter edit mode on a '%s' double tap (and the browser's dblclick) (AQ3)", async (pointerType) => {
    await withDocument();
    const p = app.block(isPara).el.firstElementChild as HTMLElement;
    for (let i = 0; i < 2; i++) {
      pointer(p, "pointerdown", { pointerType });
      pointer(p, "pointerup", { pointerType });
    }
    dblclick(p);
    expect(app.ui.palette.isShown()).toBe(false);
    expect(app.blockEditor()).toBeNull();
  });

  it("AT-DBL-18 INV-57 should not enter edit mode on a pen double tap (and the browser's dblclick), and open the block on [Edit] and then a pen tap (owner ruling AQ13: the pen is as touch)", async () => {
    await withDocument();
    const p = app.block(isPara).el.firstElementChild as Element;
    for (let i = 0; i < 2; i++) {
      pointer(p, "pointerdown", { pointerType: "pen" });
      pointer(p, "pointerup", { pointerType: "pen" });
    }
    dblclick(p);
    expect(app.ui.palette.isShown()).toBe(false);
    expect(app.blockEditor()).toBeNull();
    app.elements.editBtn.click();
    pointer(p, "pointerdown", { pointerType: "pen" });
    pointer(p, "pointerup", { pointerType: "pen" });
    p.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
    expect(app.blockEditor()).not.toBeNull();
    expect(app.blockEditor().value).toBe(app.block(isPara).block.raw.trimEnd());
  });

  it("AT-DBL-15 INV-57 should still open on a mouse double click after a touch press (the last press decides) (AQ3)", async () => {
    await withDocument();
    const p = app.block(isPara).el.firstElementChild as HTMLElement;
    pointer(p, "pointerdown", { pointerType: "touch" });
    pointer(p, "pointerup", { pointerType: "touch" });
    dblclick(p);
    expect(app.blockEditor()).toBeNull();
    for (let i = 0; i < 2; i++) {
      pointer(p, "pointerdown");
      pointer(p, "pointerup");
    }
    dblclick(p);
    expect(app.ui.palette.isShown()).toBe(true);
    expect(app.blockEditor()).not.toBeNull();
  });

  it("AT-DBL-16 INV-29 should open the block on [Edit] and then a tap on it on touch (AQ3)", async () => {
    await withDocument();
    app.elements.editBtn.click();
    expect(app.ui.palette.isShown()).toBe(true);
    expect(app.blockEditor()).toBeNull();
    const p = app.block(isPara).el.firstElementChild as Element;
    pointer(p, "pointerdown", { pointerType: "touch" });
    pointer(p, "pointerup", { pointerType: "touch" });
    p.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
    expect(app.blockEditor()).not.toBeNull();
    expect(app.blockEditor().value).toBe(app.block(isPara).block.raw.trimEnd());
  });

  /** Summary: The function shall give the paragraph a body text style (jsdom computes none) and put the press's place right after "Hello". */
  function pressedAfterHello() {
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((el) =>
      el.tagName === "P" && app.preview.contains(el)
        ? ({ fontFamily: "BodySans", fontSize: "16px", fontWeight: "400", fontStyle: "normal", lineHeight: "24px", letterSpacing: "normal", marginTop: "16px", marginBottom: "16px" } as CSSStyleDeclaration)
        : real(el),
    );
    return vi.spyOn(BlockCaretMap, "textPlaceAtPoint").mockReturnValue({ count: 5, isAfterSpace: false, lineOffset: 0, index: 5, text: "Hello link word." });
  }

  it("AT-BEC-TS-14 should put the caret where it was pressed on a double click outside edit mode (INV-84)", async () => {
    await withDocument();
    const textPlaceAtPoint = pressedAfterHello();
    dblclick(app.block(isPara).el.firstElementChild as HTMLElement, { x: 31, y: 17 });
    expect(textPlaceAtPoint).toHaveBeenCalledWith(expect.any(Element), 31, 17);
    const ta = app.blockEditor();
    expect(ta.selectionStart).toBe(5);
    expect(ta.value.slice(0, 5)).toBe("Hello");
  });

  it("AT-DBL-09 should still start an empty document in the initial state with an empty #editor (INV-31)", async () => {
    app = await setupApp();
    dblclick(app.preview);
    await settle();
    expect(app.ui.palette.isShown()).toBe(true);
    expect(app.blockEditor()).not.toBeNull();
  });

  it("AT-DBL-19 INV-31, INV-57 should start no empty document on a pen double tap in the initial state with an empty #editor (owner ruling AQ13: the pen is as touch)", async () => {
    app = await setupApp();
    for (let i = 0; i < 2; i++) {
      pointer(app.preview, "pointerdown", { pointerType: "pen" });
      pointer(app.preview, "pointerup", { pointerType: "pen" });
    }
    dblclick(app.preview);
    await settle();
    expect(app.ui.palette.isShown()).toBe(false);
    expect(app.blockEditor()).toBeNull();
    expect(app.drawing.viewKind.isInitialState()).toBe(true);
  });

  it.each(["touch"])("AT-DBL-17 INV-31 should start no empty document on a %s double tap in the initial state with an empty #editor (AQ3)", async (pointerType) => {
    app = await setupApp();
    for (let i = 0; i < 2; i++) {
      pointer(app.preview, "pointerdown", { pointerType });
      pointer(app.preview, "pointerup", { pointerType });
    }
    dblclick(app.preview);
    await settle();
    expect(app.ui.palette.isShown()).toBe(false);
    expect(app.blockEditor()).toBeNull();
    expect(app.drawing.viewKind.isInitialState()).toBe(true);
  });

  it("AT-DBL-10 should do nothing in the code view", async () => {
    app = await setupApp();
    document.dispatchEvent(dropEvent(new File(["x = 1\n"], "a.py"), null));
    await settle();
    dblclick(app.preview);
    expect(app.ui.palette.isShown()).toBe(false);
  });
});
