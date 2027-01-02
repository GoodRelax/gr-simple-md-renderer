import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import EventTurn from "../js/classes/EventTurn.ts";
import EditPalette from "../js/classes/EditPalette.ts";
import { readExpandedIndexHtml } from "../../tools/helpFiles.mjs";
import { CONFIG } from "../js/config.ts";
import { inTurn } from "./helpers/inTurn.ts";
import { pointer, keydown, trackListeners } from "./helpers/editDom.ts";
import {
  fakePaletteLayout,
  paletteElements,
  removePaletteElements,
  centerOf,
  positionOf,
  PALETTE_SIZE,
  POPOVER_SIZE,
  MINIMIZED_SIZE,
} from "./helpers/paletteLayout.ts";
import type { Mock } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const jsDir = resolve(here, "../js");
const css = readFileSync(resolve(here, "../css/style.css"), "utf8");

const MARGIN = CONFIG.edit.paletteMarginPx;
const W = 1024;
const H = 768;

// Why: These are every key of setButtonStates (5.15.5), all true.
const ALL_ON = {
  bold: true,
  italic: true,
  format: true,
  textColor: true,
  linkPaste: true,
  linkRemove: true,
  insertTable: true,
  insertMermaid: true,
  deleteBlock: true,
  undo: true,
  insertRow: true,
  insertColumn: true,
  rowDelete: true,
  columnDelete: true,
  tableOptions: true,
  insertInlineMath: true,
  insertMathBox: true,
  alignment: null,
};

let palette: EditPalette;
let host: { turn: EventTurn; runCommand: Mock };
let layout: ReturnType<typeof fakePaletteLayout>;
let root: HTMLElement;
let popover: HTMLElement;
let formatMenu: HTMLElement;
let tableMenu: HTMLElement;

function setViewport(width: number, height: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: height });
}

beforeEach(() => {
  setViewport(W, H);
  layout = fakePaletteLayout();
  host = { turn: new EventTurn(), runCommand: vi.fn() };
  palette = inTurn(new EditPalette(host), host.turn);
  ({ root, popover, formatMenu, tableMenu } = paletteElements());
});

afterEach(() => {
  palette.hide();
  removePaletteElements();
  layout.restore();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const btn = (id: string) => root.querySelector(`#${id}`) as HTMLButtonElement;
const popBtn = (label: string) => [...popover.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === label) as HTMLButtonElement;
const off = (el: HTMLElement) => el.getAttribute("aria-disabled") === "true";
const grip = () => root.querySelector(".edit-palette-grip") as Element;

/** Summary: The function shall press at the center of el and release moved by (dx, dy) from there. */
function press(el: Element, { dx = 0, dy = 0, upEl = el } = {}) {
  const c = centerOf(el);
  const down = pointer(el, "pointerdown", { x: c.x, y: c.y });
  pointer(upEl, "pointerup", { x: c.x + dx, y: c.y + dy });
  return down;
}

function enableAll() {
  palette.setButtonStates(ALL_ON);
}

/** Summary: The function shall press the grip, wait the long press time and release, while fake timers are on. */
function longPressGrip() {
  const c = centerOf(grip());
  pointer(grip(), "pointerdown", { x: c.x, y: c.y });
  vi.advanceTimersByTime(CONFIG.edit.paletteLongPressMs);
  pointer(grip(), "pointerup", { x: c.x, y: c.y });
}

describe("AT-PAL show and layout (INV-32, 5.15.1)", () => {
  it("AT-PAL-01 should show a fixed toolbar directly under body, bottom-right with the margin", () => {
    palette.show();
    expect(root).not.toBeNull();
    expect(root.parentNode).toBe(document.body);
    expect(root.id).toBe("editPalette");
    expect(root.getAttribute("role")).toBe("toolbar");
    expect(root.getAttribute("aria-label")).toBe("Edit palette");
    expect(root.style.position).toBe("fixed");
    expect(root.hidden).toBe(false);
    expect(positionOf(root)).toEqual({
      left: W - PALETTE_SIZE.width - MARGIN,
      top: H - PALETTE_SIZE.height - MARGIN,
    });
    expect(palette.isShown()).toBe(true);
  });

  describe("PRT-U16 a status text that changes the size keeps the bottom-right corner (INV-32)", () => {
    const STATUS_H = 11;
    beforeEach(() => {
      vi.restoreAllMocks();
      layout.restore();
      layout = fakePaletteLayout({ statusHeight: STATUS_H });
    });

    const nextFrame = () => new Promise((r) => setTimeout(r, 40));

    it("should read no layout itself in setStatusText (a commit must not force a layout of the preview)", () => {
      palette.show();
      const reads = vi.mocked(Element.prototype.getBoundingClientRect).mock.calls.length;
      palette.setStatusText("doc.md * unsaved");
      expect(vi.mocked(Element.prototype.getBoundingClientRect).mock.calls.length).toBe(reads);
    });

    it("should keep the bottom margin at 16 px (from the next frame) when the status arrives after a show with no status", async () => {
      palette.show();
      palette.setStatusText("untitled.md - saved");
      await nextFrame();
      expect(positionOf(root)).toEqual({
        left: W - PALETTE_SIZE.width - MARGIN,
        top: H - (PALETTE_SIZE.height + STATUS_H) - MARGIN,
      });
    });

    it("should keep the bottom edge of a palette the user moved too", async () => {
      palette.show();
      const c = centerOf(grip());
      pointer(grip(), "pointerdown", { x: c.x, y: c.y });
      pointer(grip(), "pointermove", { x: c.x - 300, y: c.y - 200 });
      pointer(grip(), "pointerup", { x: c.x - 300, y: c.y - 200 });
      const before = positionOf(root);
      palette.setStatusText("doc.md * unsaved");
      await nextFrame();
      expect(positionOf(root)).toEqual({ left: before.left, top: before.top - STATUS_H });
    });

    it("should not move on the same text again, or when hidden", async () => {
      palette.setStatusText("untitled.md - saved"); // Why: The palette is hidden, so nothing is placed.
      await nextFrame();
      expect(root.style.top).toBe("");
      palette.show();
      const shown = positionOf(root);
      palette.setStatusText("untitled.md - saved");
      await nextFrame();
      expect(positionOf(root)).toEqual(shown);
    });

    it("should not move a palette hidden before the frame", async () => {
      palette.show();
      const shown = positionOf(root);
      palette.setStatusText("doc.md * unsaved");
      palette.hide();
      await nextFrame();
      expect(positionOf(root)).toEqual(shown);
    });
  });

  it("AT-PAL-02 should not remember the position, and store nothing", () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    palette.show();
    const c = centerOf(grip());
    pointer(grip(), "pointerdown", { x: c.x, y: c.y });
    pointer(grip(), "pointermove", { x: 50, y: 50 });
    pointer(grip(), "pointerup", { x: 50, y: 50 });
    expect(positionOf(root).left).toBeLessThan(200);
    palette.hide();
    expect(root.hidden).toBe(true);
    palette.show();
    expect(positionOf(root)).toEqual({ left: W - PALETTE_SIZE.width - MARGIN, top: H - PALETTE_SIZE.height - MARGIN });
    expect(setItem).not.toHaveBeenCalled();
  });

  it("AT-PAL-03a should show the grip and nine buttons in two rows of five, with labels and inline SVG", () => {
    const rows = [...root.querySelectorAll(".edit-palette-row")];
    expect(rows).toHaveLength(2);
    const ids = (r: Element) => [...r.children].map((el) => el.id);
    expect(ids(rows[0])).toEqual(["paletteGrip", "paletteBold", "paletteItalic", "paletteFormat", "paletteMermaid"]);
    expect(ids(rows[1])).toEqual(["paletteTable", "paletteDeleteBlock", "paletteUndo", "paletteSave", "paletteSaveAs"]);
    expect(root.querySelector(".edit-palette-sep")).toBeNull();
    expect(root.querySelector("#paletteStatus")).not.toBeNull();
    const labels = {
      paletteGrip: "Move palette (double-click or long press: minimize / restore)",
      paletteBold: "Bold (Ctrl+B)",
      paletteItalic: "Italic (Ctrl+I)",
      paletteFormat: "Text format",
      paletteMermaid: "Insert Mermaid sample",
      paletteSave: "Save (Ctrl+S)",
      paletteSaveAs: "Save as (Ctrl+Shift+S or Ctrl+Alt+S)",
      paletteTable: "Table",
      paletteDeleteBlock: "Delete block (Ctrl+D)",
      paletteUndo: "Undo (Ctrl+Z)",
    };
    for (const [id, label] of Object.entries(labels)) {
      const el = root.querySelector(`#${id}`) as Element;
      expect(el.getAttribute("title"), id).toBe(label);
      expect(el.getAttribute("aria-label"), id).toBe(label);
      expect(el.querySelector("svg"), id).not.toBeNull();
    }
    for (const id of ["paletteMermaid", "paletteFormat", "paletteTable", "paletteSaveAs"]) {
      expect(btn(id).querySelectorAll("svg"), id).toHaveLength(2); // Why: These are the icon and the submenu mark.
      expect(btn(id).hasAttribute("aria-haspopup"), id).toBe(false); // Why: The popover is a toolbar, not a menu.
      expect(btn(id).getAttribute("aria-expanded"), id).toBe("false");
    }
    for (const el of [root, popover, formatMenu, tableMenu]) {
      expect(el.querySelector("img, use, image, script, foreignObject")).toBeNull();
      for (const node of el.querySelectorAll("*")) {
        expect(node.hasAttribute("href")).toBe(false);
        expect(node.hasAttribute("xlink:href")).toBe(false);
        expect(node.hasAttribute("src")).toBe(false);
        expect(node.getAttribute("style") ?? "").not.toContain("url(");
      }
    }
  });

  it("AT-PAL-03b should give the three sub-palettes their ids, labels and buttons (5.1, 5.15.3)", () => {
    expect(popover.getAttribute("aria-label")).toBe("Mermaid samples");
    expect(formatMenu.getAttribute("aria-label")).toBe("Text format");
    expect(tableMenu.getAttribute("aria-label")).toBe("Table");
    for (const el of [popover, formatMenu, tableMenu]) {
      expect(el.parentNode).toBe(document.body);
      expect(el.getAttribute("role")).toBe("toolbar");
      expect(el.style.position).toBe("fixed");
      expect(el.hidden).toBe(true);
    }
    expect([popover, formatMenu, tableMenu].map((el) => el.id)).toEqual(["paletteMermaidMenu", "paletteFormatMenu", "paletteTableMenu"]);
    const items = (el: Element) => [...el.querySelectorAll("button")].map((b) => [b.id, b.getAttribute("aria-label")]);
    expect(items(popover).map(([, label]) => label)).toEqual(["Flowchart", "Sequence diagram", "State diagram", "Class diagram"]);
    expect(items(formatMenu)).toEqual([
      ["paletteColorRed", "Text color: Red"],
      ["paletteColorBlue", "Text color: Blue"],
      ["paletteColorGreen", "Text color: Green"],
      ["paletteColorNone", "Remove text color"],
      ["paletteLinkPaste", "Paste copied link"],
      ["paletteLinkRemove", "Remove link"],
      ["paletteInlineMath", "Insert inline math: Euler's number (Napier's constant)"],
      ["paletteMathBox", "Insert math boxes: Maxwell, Einstein, Schroedinger"],
    ]);
    expect(items(tableMenu)).toEqual([
      ["paletteInsertTable", "Insert table"],
      ["paletteRow", "Insert row"],
      ["paletteRowDelete", "Delete row"],
      ["paletteColumn", "Insert column"],
      ["paletteColumnDelete", "Delete column"],
      ["paletteAlignLeft", "Align left"],
      ["paletteAlignCenter", "Align center"],
      ["paletteAlignRight", "Align right"],
      ["paletteAlignNone", "Remove alignment"],
    ]);
    for (const color of ["red", "blue", "green"]) {
      const b = formatMenu.querySelector(`.edit-palette-swatch-${color}`) as Element;
      expect(b.classList.contains("edit-palette-swatch")).toBe(true);
      expect((b.querySelector("svg") as SVGSVGElement).getAttribute("fill")).toBe("currentColor");
    }
    for (const b of [...formatMenu.querySelectorAll("button"), ...tableMenu.querySelectorAll("button")]) {
      expect(b.getAttribute("title")).toBe(b.getAttribute("aria-label"));
      expect(b.querySelector("svg")).not.toBeNull();
    }
  });

  it("AT-PAL-36 should give Text format two rows: the formats, then inline math and the math boxes (owner ruling 2026-10-25)", () => {
    expect(formatMenu.classList.contains("edit-palette-popover-rows")).toBe(true);
    const rows = [...formatMenu.children];
    expect(rows.map((r) => r.className)).toEqual(["edit-palette-popover-row", "edit-palette-popover-row"]);
    const ids = (r: Element) => [...r.children].map((el) => el.id);
    expect(ids(rows[0])).toEqual(["paletteColorRed", "paletteColorBlue", "paletteColorGreen", "paletteColorNone", "paletteLinkPaste", "paletteLinkRemove"]);
    expect(ids(rows[1])).toEqual(["paletteInlineMath", "paletteMathBox"]);
    // Why: These buttons take one press each, with no submenu mark and no popover of their own.
    for (const id of ["paletteInlineMath", "paletteMathBox"]) {
      const b = formatMenu.querySelector(`#${id}`) as HTMLElement;
      expect(b.querySelectorAll("svg"), id).toHaveLength(1);
      expect(b.hasAttribute("aria-expanded"), id).toBe(false);
      expect(b.tabIndex, id).toBe(-1);
    }
    // Why: The other popovers keep one row of buttons.
    for (const el of [popover, tableMenu]) {
      expect(el.classList.contains("edit-palette-popover-rows")).toBe(false);
      expect([...el.children].every((c) => c.tagName === "BUTTON")).toBe(true);
    }
  });

  it("AT-PAL-03c should say Cmd in the tooltips on Apple platforms (INV-14 platform test)", () => {
    removePaletteElements();
    palette = inTurn(new EditPalette(host, { isApple: true }), host.turn);
    ({ root } = paletteElements());
    expect(btn("paletteBold").title).toBe("Bold (Cmd+B)");
    expect(btn("paletteDeleteBlock").title).toBe("Delete block (Cmd+D)");
    expect(btn("paletteSaveAs").title).toBe("Save as (Cmd+Shift+S)");
    expect(btn("paletteUndo").getAttribute("aria-label")).toBe("Undo (Cmd+Z)");
  });

  it("AT-PAL-04 should have no minimize button and no Redo button", () => {
    const text = [...root.querySelectorAll("button[aria-label]")].map((el) => (el.getAttribute("aria-label") as string).toLowerCase());
    expect(text.some((t) => t.includes("minim"))).toBe(false);
    expect(text.some((t) => t.includes("redo"))).toBe(false);
  });
});

describe("AT-PAL gestures (INV-34, INV-35, INV-36)", () => {
  beforeEach(() => {
    palette.show();
    enableAll();
  });

  it("AT-PAL-05 should run the command once, on release, for a press and release inside an enabled button", () => {
    const b = btn("paletteDeleteBlock");
    const c = centerOf(b);
    pointer(b, "pointerdown", { x: c.x, y: c.y });
    expect(host.runCommand).not.toHaveBeenCalled();
    pointer(b, "pointerup", { x: c.x + 3, y: c.y + 3 });
    expect(host.runCommand).toHaveBeenCalledTimes(1);
    expect(host.runCommand).toHaveBeenCalledWith("deleteBlock");
  });

  it("AT-PAL-06 should run nothing on a click event alone", () => {
    btn("paletteTable").click();
    btn("paletteSave").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(host.runCommand).not.toHaveBeenCalled();
  });

  it("AT-PAL-07 should move the palette with the pointer on leaving the pressed button, and run nothing on release", () => {
    const b = btn("paletteTable");
    const c = centerOf(b);
    const before = positionOf(root);
    pointer(b, "pointerdown", { x: c.x, y: c.y });
    pointer(b, "pointermove", { x: c.x - 40, y: c.y }); // Why: This move goes out of the button, which switches to moving.
    pointer(b, "pointermove", { x: c.x - 140, y: c.y - 100 });
    expect(positionOf(root)).toEqual({ left: before.left - 100, top: before.top - 100 });
    pointer(b, "pointerup", { x: c.x - 140, y: c.y - 100 });
    expect(host.runCommand).not.toHaveBeenCalled();
  });

  it("AT-PAL-08 should run nothing when the pointer goes out and back onto the button and is then released", () => {
    const b = btn("paletteTable");
    const c = centerOf(b);
    pointer(b, "pointerdown", { x: c.x, y: c.y });
    pointer(b, "pointermove", { x: c.x + 40, y: c.y });
    pointer(b, "pointermove", { x: c.x, y: c.y });
    const back = centerOf(b);
    pointer(b, "pointerup", { x: back.x, y: back.y });
    expect(host.runCommand).not.toHaveBeenCalled();
  });

  it("AT-PAL-09 should keep the press over small moves inside the pressed button, and run on release", () => {
    const b = btn("paletteBold");
    const c = centerOf(b);
    const before = positionOf(root);
    pointer(b, "pointerdown", { x: c.x, y: c.y });
    pointer(b, "pointermove", { x: c.x + 10, y: c.y - 10 });
    expect(positionOf(root)).toEqual(before);
    pointer(b, "pointerup", { x: c.x + 10, y: c.y - 10 });
    expect(host.runCommand).toHaveBeenCalledWith("bold");
  });

  it("AT-PAL-10a should move from the start on a press on the gap, and run nothing on release", () => {
    const start = { x: positionOf(root).left + 190, y: positionOf(root).top + 70 };
    const before = positionOf(root);
    pointer(root, "pointerdown", { x: start.x, y: start.y });
    pointer(root, "pointermove", { x: start.x - 3, y: start.y - 2 });
    expect(positionOf(root)).toEqual({ left: before.left - 3, top: before.top - 2 });
    pointer(root, "pointermove", { x: start.x - 30, y: start.y - 20 });
    expect(positionOf(root)).toEqual({ left: before.left - 30, top: before.top - 20 });
    pointer(root, "pointerup", { x: start.x - 30, y: start.y - 20 });
    expect(host.runCommand).not.toHaveBeenCalled();
  });

  it("AT-PAL-10b should move once the pointer goes beyond the threshold on a press on the grip (INV-68), and run nothing on release", () => {
    const start = centerOf(grip());
    const before = positionOf(root);
    const t = CONFIG.pan.activationThresholdPx;
    pointer(grip(), "pointerdown", { x: start.x, y: start.y });
    pointer(grip(), "pointermove", { x: start.x - t, y: start.y });
    expect(positionOf(root)).toEqual(before);
    pointer(grip(), "pointermove", { x: start.x - 30, y: start.y - 20 });
    expect(positionOf(root)).toEqual({ left: before.left - 30, top: before.top - 20 });
    pointer(grip(), "pointerup", { x: start.x - 30, y: start.y - 20 });
    expect(host.runCommand).not.toHaveBeenCalled();
  });

  it("AT-PAL-11a should move the palette from the start on a press on a disabled palette button, and run nothing (INV-35)", () => {
    palette.setButtonStates({});
    const b = btn("paletteBold") as HTMLButtonElement;
    expect(off(b)).toBe(true);
    expect(b.disabled).toBe(false); // Why: The button uses aria-disabled, so it still gets the pointer events.
    const c = centerOf(b);
    const before = positionOf(root);
    pointer(b, "pointerdown", { x: c.x, y: c.y });
    pointer(b, "pointermove", { x: c.x - 3, y: c.y - 2 }); // Why: A move inside the button already moves the palette.
    expect(positionOf(root)).toEqual({ left: before.left - 3, top: before.top - 2 });
    pointer(b, "pointermove", { x: c.x - 100, y: c.y - 100 });
    pointer(b, "pointerup", { x: c.x - 100, y: c.y - 100 });
    expect(host.runCommand).not.toHaveBeenCalled();
    expect(positionOf(root)).toEqual({ left: before.left - 100, top: before.top - 100 });
  });

  it("AT-PAL-11b should run and move nothing on a disabled popover button and the popover gap (INV-34, INV-35)", () => {
    press(btn("paletteFormat"));
    palette.setButtonStates({ ...ALL_ON, textColor: false });
    expect(formatMenu.hidden).toBe(false);
    const red = formatMenu.querySelector("#paletteColorRed") as HTMLElement;
    const before = positionOf(root);
    for (const [el, x, y] of [
      [red, centerOf(red).x, centerOf(red).y],
      [formatMenu, positionOf(formatMenu).left + 150, positionOf(formatMenu).top + 140],
    ] as [el: HTMLElement, x: number, y: number][]) {
      pointer(el, "pointerdown", { x, y });
      pointer(el, "pointermove", { x: x - 80, y: y - 50 });
      pointer(el, "pointerup", { x: x - 80, y: y - 50 });
    }
    expect(host.runCommand).not.toHaveBeenCalled();
    expect(positionOf(root)).toEqual(before);
    expect(formatMenu.hidden).toBe(false);
  });

  it.each(["pressing", "dragging"])("AT-PAL-12 should return to idle and run nothing on pointercancel while %s", (mode) => {
    const b = btn("paletteTable");
    const c = centerOf(b);
    pointer(b, "pointerdown", { x: c.x, y: c.y });
    if (mode === "dragging") pointer(b, "pointermove", { x: c.x - 50, y: c.y });
    pointer(b, "pointercancel", { x: c.x, y: c.y });
    const before = positionOf(root);
    pointer(b, "pointermove", { x: c.x - 200, y: c.y - 200 });
    expect(positionOf(root)).toEqual(before);
    pointer(b, "pointerup", { x: c.x, y: c.y });
    expect(host.runCommand).not.toHaveBeenCalled();
  });

  it("AT-PAL-13 should capture the pointer on the press, and release it on hide during the gesture", () => {
    const b = btn("paletteTable");
    const c = centerOf(b);
    pointer(b, "pointerdown", { x: c.x, y: c.y });
    expect(layout.capture).toHaveBeenCalledWith(1);
    palette.hide();
    expect(layout.release).toHaveBeenCalledWith(1);
  });

  it("AT-PAL-14 should prevent the pointerdown on the palette, so that the editor keeps focus and selection", () => {
    const ta = document.createElement("textarea");
    ta.value = "Hello word here";
    document.body.appendChild(ta);
    ta.focus();
    ta.setSelectionRange(6, 10);
    const down = press(btn("paletteBold"));
    expect(down.defaultPrevented).toBe(true);
    const gripDown = press(grip());
    expect(gripDown.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(ta);
    expect([ta.selectionStart, ta.selectionEnd]).toEqual([6, 10]);
    ta.remove();
  });

  it("AT-PAL-15 should stop at the edges when dragged past the viewport", () => {
    const c = centerOf(grip());
    pointer(grip(), "pointerdown", { x: c.x, y: c.y });
    pointer(grip(), "pointermove", { x: -5000, y: -5000 });
    expect(positionOf(root)).toEqual({ left: 0, top: 0 });
    pointer(grip(), "pointermove", { x: 9000, y: 9000 });
    expect(positionOf(root)).toEqual({ left: W - PALETTE_SIZE.width, top: H - PALETTE_SIZE.height });
    pointer(grip(), "pointerup", { x: 9000, y: 9000 });
  });

  it("AT-PAL-16a should move the palette back inside on a smaller viewport (resize)", () => {
    setViewport(500, 300);
    window.dispatchEvent(new Event("resize"));
    expect(positionOf(root)).toEqual({ left: 500 - PALETTE_SIZE.width, top: 300 - PALETTE_SIZE.height });
  });

  it("AT-PAL-16b should keep an open popover inside the viewport when the visible area changes", () => {
    press(btn("paletteFormat"));
    setViewport(500, 300);
    window.dispatchEvent(new Event("resize"));
    expect(formatMenu.hidden).toBe(false);
    const pop = positionOf(formatMenu);
    expect(pop.left).toBeGreaterThanOrEqual(0);
    expect(pop.top).toBeGreaterThanOrEqual(0);
    expect(pop.left + POPOVER_SIZE.width).toBeLessThanOrEqual(500);
    expect(pop.top + POPOVER_SIZE.height).toBeLessThanOrEqual(300);
  });
});

describe("AT-PAL popovers (5.15.1, 11-f, INV-37, INV-53)", () => {
  it("AT-HLP-29b (FS-10) should render the palette button drawings in the guide", () => {
    const html = readExpandedIndexHtml(resolve(here, "../.."));
    const page = new DOMParser().parseFromString(html, "text/html");
    const screenButtons = {
      bold: btn("paletteBold"),
      table: btn("paletteTable"),
      tableInsert: tableMenu.querySelector("#paletteInsertTable"),
      row: tableMenu.querySelector("#paletteRow"),
      col: tableMenu.querySelector("#paletteColumn"),
      rowDelete: tableMenu.querySelector("#paletteRowDelete"),
      colDelete: tableMenu.querySelector("#paletteColumnDelete"),
      saveas: btn("paletteSaveAs"),
      format: btn("paletteFormat"),
      linkPaste: formatMenu.querySelector("#paletteLinkPaste"),
    };
    for (const [key, button] of Object.entries(screenButtons)) {
      const drawing = button?.querySelector("svg");
      expect(drawing, key).toBeInstanceOf(SVGElement);
      const drawingsOf = (element: Element) => [...element.querySelectorAll("svg")].map((svg) => svg.outerHTML);
      const guideIcons = [...page.querySelectorAll(`#guideModal [data-help-icon="${key}"]`)];
      expect(guideIcons.length, key).toBeGreaterThanOrEqual(2);
      for (const icon of guideIcons) expect(drawingsOf(icon), key).toEqual(drawingsOf(button as Element));
    }
  });

  beforeEach(() => {
    palette.show();
    enableAll();
  });

  function moveRootTo(left: number, top: number) {
    const c = centerOf(grip());
    const p = positionOf(root);
    pointer(grip(), "pointerdown", { x: c.x, y: c.y });
    pointer(grip(), "pointermove", { x: c.x + left - p.left, y: c.y + top - p.top });
    pointer(grip(), "pointerup", { x: c.x + left - p.left, y: c.y + top - p.top });
  }

  it("AT-PAL-17 should open the sub-palette above at the bottom and below at the top, always inside", () => {
    press(btn("paletteMermaid"));
    expect(popover.hidden).toBe(false);
    const p = positionOf(root);
    const pop = positionOf(popover);
    expect(pop.top + POPOVER_SIZE.height).toBeLessThanOrEqual(p.top);
    expect(pop.top).toBeGreaterThanOrEqual(0);
    expect(pop.top + POPOVER_SIZE.height).toBeLessThanOrEqual(H);
    press(btn("paletteMermaid")); // Why: This press toggles the popover closed.
    expect(popover.hidden).toBe(true);

    moveRootTo(0, 0);
    press(btn("paletteMermaid"));
    const p2 = positionOf(root);
    const pop2 = positionOf(popover);
    expect(pop2.top).toBeGreaterThanOrEqual(p2.top + PALETTE_SIZE.height);
    expect(pop2.left + POPOVER_SIZE.width).toBeLessThanOrEqual(W);
    expect(pop2.top).toBeGreaterThanOrEqual(0);
    expect(pop2.top + POPOVER_SIZE.height).toBeLessThanOrEqual(H);
  });

  it.each([
    ["the opener", () => press(btn("paletteMermaid"))],
    ["Bold", () => press(btn("paletteBold"))],
    ["Undo", () => press(btn("paletteUndo"))],
    ["Save", () => press(btn("paletteSave"))],
    ["Save as", () => press(btn("paletteSaveAs"))],
    ["hiding the palette", () => palette.hide()],
  ])("AT-PAL-18a should close on %s", (_name, act) => {
    press(btn("paletteMermaid"));
    expect(popover.hidden).toBe(false);
    expect(btn("paletteMermaid").getAttribute("aria-expanded")).toBe("true");
    act();
    expect(popover.hidden).toBe(true);
    expect(btn("paletteMermaid").getAttribute("aria-expanded")).toBe("false");
  });

  it("should close the sub-palette when an outside button is activated without a pointer press", () => {
    const outside = document.createElement("button");
    const onClick = vi.fn(() => expect(tableMenu.hidden).toBe(true));
    outside.addEventListener("click", onClick);
    document.body.appendChild(outside);
    try {
      press(btn("paletteTable"));
      expect(tableMenu.hidden).toBe(false);

      tableMenu.querySelector<HTMLButtonElement>("#paletteInsertTable")?.click();
      expect(tableMenu.hidden).toBe(false);

      outside.click();
      expect(onClick).toHaveBeenCalledOnce();
      expect(tableMenu.hidden).toBe(true);
      expect(btn("paletteTable").getAttribute("aria-expanded")).toBe("false");
    } finally {
      outside.remove();
    }
  });

  it("AT-PAL-18b should keep it open on a pointerdown on the palette or the popover", () => {
    press(btn("paletteMermaid"));
    pointer(root, "pointerdown", { x: positionOf(root).left + 190, y: positionOf(root).top + 70 });
    pointer(root, "pointerup", { x: positionOf(root).left + 190, y: positionOf(root).top + 70 });
    pointer(popover, "pointerdown", { x: positionOf(popover).left + 150, y: positionOf(popover).top + 140 });
    pointer(popover, "pointerup", { x: positionOf(popover).left + 150, y: positionOf(popover).top + 140 });
    expect(popover.hidden).toBe(false);
  });

  it("AT-PAL-18c should show one popover at a time: another opener switches, and a disabled item keeps it open", () => {
    press(btn("paletteMermaid"));
    press(btn("paletteFormat"));
    expect(popover.hidden).toBe(true);
    expect(formatMenu.hidden).toBe(false);
    palette.setButtonStates({ ...ALL_ON, textColor: false });
    press(formatMenu.querySelector("#paletteColorRed") as HTMLElement);
    expect(formatMenu.hidden, "a disabled item").toBe(false);
    enableAll();
    press(btn("paletteTable"));
    expect(formatMenu.hidden).toBe(true);
    expect(tableMenu.hidden).toBe(false);
    palette.setButtonStates({ ...ALL_ON, alignment: "left" });
    expect(tableMenu.hidden).toBe(false);
    press(btn("paletteTable"));
    expect(tableMenu.hidden).toBe(true);
  });

  it("AT-PAL-18d should pass Esc and IME Esc through to the editor while the sub-palette stays open", () => {
    const ta = document.createElement("textarea");
    document.body.appendChild(ta);
    ta.focus();
    const seen = vi.fn();
    ta.addEventListener("keydown", seen);
    document.addEventListener("keydown", seen);
    press(btn("paletteFormat"));
    const ime = keydown(ta, "Escape", { isComposing: true });
    expect(ime.defaultPrevented).toBe(false);
    expect(formatMenu.hidden).toBe(false);
    const ime229 = keydown(ta, "Escape", { keyCode: 229 });
    expect(ime229.defaultPrevented).toBe(false);
    expect(seen).toHaveBeenCalledTimes(4);
    seen.mockClear();
    const e = keydown(ta, "Escape");
    expect(e.defaultPrevented).toBe(false);
    expect(seen).toHaveBeenCalledTimes(2);
    expect(formatMenu.hidden).toBe(false);
    document.removeEventListener("keydown", seen);
    ta.remove();
  });

  it("AT-PAL-19a should have four sample buttons, run on press and release, and do nothing when the pointer moves away (INV-35)", () => {
    press(btn("paletteMermaid"));
    const labels = [...popover.querySelectorAll("button")].map((b) => b.getAttribute("aria-label"));
    expect(labels).toEqual(["Flowchart", "Sequence diagram", "State diagram", "Class diagram"]);
    for (const b of popover.querySelectorAll("button")) {
      expect(b.getAttribute("title")).toBe(b.getAttribute("aria-label"));
      expect(b.querySelector("svg")).not.toBeNull();
    }
    const down = press(popBtn("State diagram"));
    expect(down.defaultPrevented).toBe(true);
    expect(host.runCommand).toHaveBeenCalledWith("insertMermaid", "state");
    expect(popover.hidden).toBe(false);

    const b = popBtn("Class diagram") as HTMLButtonElement;
    const c = centerOf(b);
    const before = positionOf(root);
    pointer(b, "pointerdown", { x: c.x, y: c.y });
    pointer(b, "pointermove", { x: c.x - 60, y: c.y });
    expect(layout.release).toHaveBeenCalledWith(1); // Spec: 11-d.
    pointer(b, "pointermove", { x: c.x - 80, y: c.y - 30 });
    pointer(b, "pointermove", { x: c.x, y: c.y }); // Why: The pointer is back on the button.
    pointer(b, "pointerup", { x: c.x, y: c.y });
    expect(host.runCommand).toHaveBeenCalledTimes(1);
    expect(positionOf(root)).toEqual(before);
    expect(popover.hidden).toBe(false);
  });

  it.each([
    ["flowchart", "Flowchart"],
    ["sequence", "Sequence diagram"],
    ["state", "State diagram"],
    ["class", "Class diagram"],
  ])("AT-PAL-19b should run insertMermaid with the %s sample key", (key, label) => {
    expect(Object.keys(CONFIG.edit.mermaidSamples)).toContain(key);
    press(btn("paletteMermaid"));
    press(popBtn(label));
    expect(host.runCommand).toHaveBeenCalledWith("insertMermaid", key);
  });

  it("AT-PAL-19c should run consecutive Format and Table Palette items with their command and argument", () => {
    const cases: [opener: string, menu: HTMLElement, id: string, args: (string | undefined)[]][] = [
      ["paletteFormat", formatMenu, "paletteColorRed", ["textColor", "red"]],
      ["paletteFormat", formatMenu, "paletteColorBlue", ["textColor", "blue"]],
      ["paletteFormat", formatMenu, "paletteColorGreen", ["textColor", "green"]],
      ["paletteFormat", formatMenu, "paletteColorNone", ["textColor", "none"]],
      ["paletteFormat", formatMenu, "paletteLinkPaste", ["linkPaste", undefined]],
      ["paletteFormat", formatMenu, "paletteLinkRemove", ["linkRemove", undefined]],
      ["paletteFormat", formatMenu, "paletteInlineMath", ["insertInlineMath", undefined]], // Spec: AT-PAL-36.
      ["paletteFormat", formatMenu, "paletteMathBox", ["insertMathBox", undefined]],
      ["paletteTable", tableMenu, "paletteInsertTable", ["insertTable", undefined]],
      ["paletteTable", tableMenu, "paletteRow", ["insertRow", undefined]],
      ["paletteTable", tableMenu, "paletteRowDelete", ["rowDelete", undefined]],
      ["paletteTable", tableMenu, "paletteColumn", ["insertColumn", undefined]],
      ["paletteTable", tableMenu, "paletteColumnDelete", ["columnDelete", undefined]],
      ["paletteTable", tableMenu, "paletteAlignLeft", ["alignColumn", "left"]],
      ["paletteTable", tableMenu, "paletteAlignCenter", ["alignColumn", "center"]],
      ["paletteTable", tableMenu, "paletteAlignRight", ["alignColumn", "right"]],
      ["paletteTable", tableMenu, "paletteAlignNone", ["alignColumn", "none"]],
    ];
    for (const [opener, menu, id, args] of cases) {
      host.runCommand.mockClear();
      if (menu.hidden) press(btn(opener));
      expect(menu.hidden, id).toBe(false);
      press(menu.querySelector(`#${id}`) as HTMLElement);
      expect(host.runCommand, id).toHaveBeenCalledTimes(1);
      expect(host.runCommand, id).toHaveBeenCalledWith(...args);
      expect(menu.hidden, id).toBe(false);
    }
  });
});

describe("AT-PAL minimize (INV-68, 11-f)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    palette.show();
    enableAll();
  });

  it("AT-PAL-30 should minimize at the time of a long press on the grip, keeping the grip in place, and restore on another", () => {
    const gripBefore = grip().getBoundingClientRect();
    const c = centerOf(grip());
    pointer(grip(), "pointerdown", { x: c.x, y: c.y });
    vi.advanceTimersByTime(CONFIG.edit.paletteLongPressMs - 1);
    expect(palette.isMinimized()).toBe(false);
    vi.advanceTimersByTime(1);
    expect(palette.isMinimized()).toBe(true);
    expect(root.classList.contains("edit-palette-minimized")).toBe(true);
    expect(grip().getBoundingClientRect().left).toBe(gripBefore.left);
    expect(grip().getBoundingClientRect().top).toBe(gripBefore.top);
    const before = positionOf(root);
    pointer(grip(), "pointermove", { x: c.x - 100, y: c.y - 100 });
    expect(positionOf(root)).toEqual(before);
    pointer(grip(), "pointerup", { x: c.x - 100, y: c.y - 100 });
    expect(host.runCommand).not.toHaveBeenCalled();

    longPressGrip();
    expect(palette.isMinimized()).toBe(false);
    expect(root.classList.contains("edit-palette-minimized")).toBe(false);
    expect(grip().getBoundingClientRect().left).toBe(gripBefore.left);
  });

  it("AT-PAL-31a should not minimize on a short press, or a move beyond the threshold before the time", () => {
    press(grip());
    vi.advanceTimersByTime(CONFIG.edit.paletteLongPressMs * 2);
    expect(palette.isMinimized()).toBe(false);

    const c = centerOf(grip());
    pointer(grip(), "pointerdown", { x: c.x, y: c.y });
    pointer(grip(), "pointermove", { x: c.x - CONFIG.pan.activationThresholdPx - 1, y: c.y });
    vi.advanceTimersByTime(CONFIG.edit.paletteLongPressMs * 2);
    expect(palette.isMinimized()).toBe(false);
    pointer(grip(), "pointerup", { x: c.x - 20, y: c.y });

    pointer(grip(), "pointerdown", { x: c.x, y: c.y });
    pointer(grip(), "pointermove", { x: c.x - CONFIG.pan.activationThresholdPx, y: c.y }); // Why: A move within the threshold is still a long press.
    vi.advanceTimersByTime(CONFIG.edit.paletteLongPressMs);
    expect(palette.isMinimized()).toBe(true);
    pointer(grip(), "pointerup", { x: c.x, y: c.y });
  });

  it("AT-PAL-31b should minimize by a long press on the grip only, not on a button, a disabled button or the gap", () => {
    palette.setButtonStates({ ...ALL_ON, bold: false });
    const gap = { x: positionOf(root).left + 228, y: positionOf(root).top + 76 };
    for (const [el, x, y] of [
      [btn("paletteTable"), centerOf(btn("paletteTable")).x, centerOf(btn("paletteTable")).y],
      [btn("paletteBold"), centerOf(btn("paletteBold")).x, centerOf(btn("paletteBold")).y],
      [root, gap.x, gap.y],
    ] as [el: HTMLElement, x: number, y: number][]) {
      pointer(el, "pointerdown", { x, y });
      vi.advanceTimersByTime(CONFIG.edit.paletteLongPressMs * 2);
      expect(palette.isMinimized(), el.id || "gap").toBe(false);
      pointer(el, "pointerup", { x, y });
    }
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ["pointercancel", () => pointer(grip(), "pointercancel")],
    ["hide", () => palette.hide()],
  ])("AT-PAL-32 should stop the long press timer on %s", (_name, act) => {
    const c = centerOf(grip());
    pointer(grip(), "pointerdown", { x: c.x, y: c.y });
    act();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(CONFIG.edit.paletteLongPressMs * 2);
    expect(palette.isMinimized()).toBe(false);
  });

  it("AT-PAL-33 should hide and restore the same sub-palette, keep the unsaved dot, and reset on hiding the palette", () => {
    press(btn("paletteFormat"));
    expect(formatMenu.hidden).toBe(false);
    longPressGrip();
    expect(formatMenu.hidden).toBe(true);
    expect(btn("paletteFormat").getAttribute("aria-expanded")).toBe("false");
    longPressGrip();
    expect(formatMenu.hidden).toBe(false);
    expect(btn("paletteFormat").getAttribute("aria-expanded")).toBe("true");
    longPressGrip();
    palette.setUnsaved(true);
    expect(root.classList.contains("edit-palette-unsaved")).toBe(true);
    palette.setUnsaved(false);
    expect(root.classList.contains("edit-palette-unsaved")).toBe(false);
    palette.hide();
    expect(root.classList.contains("edit-palette-minimized")).toBe(false);
    palette.show();
    expect(palette.isMinimized()).toBe(false);
    expect(positionOf(root)).toEqual({ left: W - PALETTE_SIZE.width - MARGIN, top: H - PALETTE_SIZE.height - MARGIN });
  });

  it("AT-PAL-34 should keep the expanded palette inside the viewport on restoring near the edge (clampIntoViewport)", () => {
    longPressGrip();
    const c = centerOf(grip());
    pointer(grip(), "pointerdown", { x: c.x, y: c.y });
    pointer(grip(), "pointermove", { x: 9000, y: 9000 });
    pointer(grip(), "pointerup", { x: 9000, y: 9000 });
    expect(positionOf(root)).toEqual({ left: W - MINIMIZED_SIZE.width, top: H - MINIMIZED_SIZE.height });
    longPressGrip();
    expect(palette.isMinimized()).toBe(false);
    expect(positionOf(root)).toEqual({ left: W - PALETTE_SIZE.width, top: H - PALETTE_SIZE.height });
  });

  it("AT-PAL-35 should give no context menu on the palette and the popovers, with -webkit-touch-callout none (INV-68)", () => {
    for (const el of [grip(), btn("paletteBold"), popover, formatMenu, tableMenu]) {
      const e = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
      (el as Element).dispatchEvent(e);
      expect(e.defaultPrevented).toBe(true);
    }
    const rule = /\.edit-palette,\s*\.edit-palette-popover\s*\{[^}]*\}/.exec(css)?.[0] ?? "";
    expect(rule).toContain("-webkit-touch-callout: none");
  });

  it("AT-PAL-37 should minimize and restore on a double click on the grip, keeping the grip in place and the editor's focus and selection (INV-68, INV-36)", () => {
    const editor = document.createElement("textarea");
    editor.value = "Hello world";
    document.body.appendChild(editor);
    editor.focus();
    editor.setSelectionRange(2, 7);
    const gripBefore = grip().getBoundingClientRect();
    const doubleClick = () => {
      const c = centerOf(grip());
      const downs = [];
      for (let i = 0; i < 2; i++) {
        downs.push(pointer(grip(), "pointerdown", { x: c.x, y: c.y }));
        pointer(grip(), "pointerup", { x: c.x, y: c.y });
      }
      // Why: The grip press captures the pointer on the palette, so browsers send the dblclick to the palette, not to the grip (e2e paletteDoubleClick).
      root.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, detail: 2 }));
      return downs;
    };
    const downs = doubleClick();
    expect(downs.every((e) => e.defaultPrevented)).toBe(true); // Why: The press selects no text and moves no focus.
    expect(palette.isMinimized()).toBe(true);
    expect(grip().getBoundingClientRect().left).toBe(gripBefore.left);
    expect(grip().getBoundingClientRect().top).toBe(gripBefore.top);
    doubleClick();
    expect(palette.isMinimized()).toBe(false);
    expect(document.activeElement).toBe(editor);
    expect([editor.selectionStart, editor.selectionEnd]).toEqual([2, 7]);
    expect(host.runCommand).not.toHaveBeenCalled();
    const rule = /\.edit-palette\s*\{[^}]*\}/.exec(css)?.[0] ?? "";
    expect(rule).toContain("user-select: none");
    expect(rule).toContain("touch-action: none"); // Why: A double tap of the grip must not zoom the browser.
    editor.remove();
  });

  it("AT-PAL-38 should not minimize on a double click on a button or the gap, or a dblclick while hidden", () => {
    const b = btn("paletteTable") as Element;
    const c = centerOf(b);
    const expanded: (string | null)[] = [];
    for (let i = 0; i < 2; i++) {
      pointer(b, "pointerdown", { x: c.x, y: c.y });
      pointer(b, "pointerup", { x: c.x, y: c.y });
      expanded.push(b.getAttribute("aria-expanded"));
    }
    b.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, detail: 2 }));
    root.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, detail: 2 }));
    expect(palette.isMinimized()).toBe(false);
    expect(expanded).toEqual(["true", "false"]);
    expect(host.runCommand).not.toHaveBeenCalled();
    const g = centerOf(grip());
    for (let i = 0; i < 2; i++) {
      pointer(grip(), "pointerdown", { x: g.x, y: g.y });
      pointer(grip(), "pointerup", { x: g.x, y: g.y });
    }
    palette.hide(); // Why: hide() forgets the two taps.
    grip().dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, detail: 2 }));
    palette.show();
    expect(palette.isMinimized()).toBe(false);
  });
});

describe("AT-PAL states, status, life cycle, security", () => {
  it("AT-PAL-23a should enable by each key of setButtonStates its buttons only, with a missing key false (5.15.5)", () => {
    palette.show();
    const BUTTONS = {
      bold: ["paletteBold"],
      italic: ["paletteItalic"],
      format: ["paletteFormat"],
      textColor: ["paletteColorRed", "paletteColorBlue", "paletteColorGreen", "paletteColorNone"],
      linkPaste: ["paletteLinkPaste"],
      linkRemove: ["paletteLinkRemove"],
      insertInlineMath: ["paletteInlineMath"],
      insertMathBox: ["paletteMathBox"],
      insertTable: ["paletteInsertTable"],
      insertMermaid: ["paletteMermaid"],
      deleteBlock: ["paletteDeleteBlock"],
      undo: ["paletteUndo"],
      insertRow: ["paletteRow"],
      insertColumn: ["paletteColumn"],
      rowDelete: ["paletteRowDelete"],
      columnDelete: ["paletteColumnDelete"],
      tableOptions: ["paletteAlignLeft", "paletteAlignCenter", "paletteAlignRight", "paletteAlignNone"],
    };
    const ALWAYS = ["paletteTable", "paletteSave", "paletteSaveAs"];
    const any = (id: string) => document.getElementById(id) as HTMLElement;
    for (const key of Object.keys(BUTTONS)) {
      palette.setButtonStates({ [key]: true });
      for (const [otherKey, otherIds] of Object.entries(BUTTONS)) {
        for (const id of otherIds) expect(off(any(id)), `${key}: ${id}`).toBe(otherKey !== key);
      }
      for (const id of ALWAYS) expect(off(any(id)), `${key}: ${id}`).toBe(false);
      for (const b of popover.querySelectorAll("button")) expect(off(b), `${key}: sample`).toBe(key !== "insertMermaid");
      expect(Object.keys(BUTTONS).flatMap((k) => BUTTONS[k as keyof typeof BUTTONS]).length + ALWAYS.length).toBe(
        root.querySelectorAll("button").length + formatMenu.querySelectorAll("button").length + tableMenu.querySelectorAll("button").length,
      );
    }
    palette.setButtonStates({});
    for (const ids of Object.values(BUTTONS)) for (const id of ids) expect(off(any(id)), id).toBe(true);
    for (const id of ALWAYS) expect(off(any(id)), id).toBe(false);
    for (const b of [...root.querySelectorAll("button"), ...formatMenu.querySelectorAll("button")]) {
      expect(b.disabled, b.id).toBe(false); // Why: The disabled attribute is never set (INV-35).
    }
  });

  it("AT-PAL-23b should mark one alignment button with aria-pressed for alignment (5.1)", () => {
    palette.show();
    const ALIGN = { left: "paletteAlignLeft", center: "paletteAlignCenter", right: "paletteAlignRight", none: "paletteAlignNone" };
    for (const [value, id] of Object.entries(ALIGN)) {
      palette.setButtonStates({ tableOptions: true, alignment: value as keyof typeof ALIGN });
      for (const otherId of Object.values(ALIGN)) {
        expect((tableMenu.querySelector(`#${otherId}`) as Element).getAttribute("aria-pressed"), `${value} ${otherId}`).toBe(String(otherId === id));
      }
    }
    palette.setButtonStates({ tableOptions: true, alignment: null });
    for (const id of Object.values(ALIGN)) expect((tableMenu.querySelector(`#${id}`) as Element).getAttribute("aria-pressed")).toBe("false");
  });

  it("AT-PAL-23c should run nothing for a press on a disabled button, and run Save, which is never disabled", () => {
    palette.show();
    palette.setButtonStates({});
    for (const id of ["paletteBold", "paletteUndo", "paletteDeleteBlock"]) press(btn(id));
    press(btn("paletteTable"));
    press(tableMenu.querySelector("#paletteRowDelete") as HTMLElement);
    expect(host.runCommand).not.toHaveBeenCalled();
    press(btn("paletteSave"));
    expect(host.runCommand).toHaveBeenCalledWith("save");
  });

  it("AT-PAL-43 (INV-51) should work out no button states while hidden, and those of now once when it shows", () => {
    let hasUndo = false;
    const createStates = vi.fn(() => ({ undo: hasUndo }));
    palette.followButtonStates(createStates);
    palette.followButtonStates(createStates);
    expect(createStates).not.toHaveBeenCalled();
    hasUndo = true;
    palette.show();
    expect(createStates).toHaveBeenCalledTimes(1);
    expect(off(btn("paletteUndo"))).toBe(false);
    hasUndo = false;
    palette.followButtonStates(createStates);
    expect([createStates.mock.calls.length, off(btn("paletteUndo"))]).toEqual([2, true]);
    palette.hide();
    palette.show();
    expect(createStates).toHaveBeenCalledTimes(2); // Why: Nothing was asked for while it was hidden.
  });

  it("AT-PAL-44 (INV-51) should forget the states that wait when newer ones are set, and show also when they throw", () => {
    const createStates = vi.fn((): { undo: boolean } => {
      throw new Error("no states");
    });
    palette.followButtonStates(createStates);
    palette.setButtonStates({ undo: true });
    palette.show();
    expect([createStates.mock.calls.length, off(btn("paletteUndo"))]).toEqual([0, false]);
    palette.hide();
    palette.followButtonStates(createStates);
    expect(() => palette.show()).toThrow("no states");
    expect([createStates.mock.calls.length, palette.isShown()]).toEqual([1, true]);
  });

  it("AT-PAL-24 should change the status line on setStatusText", () => {
    palette.setStatusText("notes.md * unsaved");
    expect((root.querySelector("#paletteStatus") as Element).textContent).toBe("notes.md * unsaved");
    palette.setStatusText("notes.md - saved");
    expect((root.querySelector("#paletteStatus") as Element).textContent).toBe("notes.md - saved");
  });

  it("AT-PAL-25 should add the move / up / cancel / down / click / key / resize listeners on show and remove them on hide, and none over 10 cycles", () => {
    const tracker = trackListeners();
    const onGlobal = (t: unknown) => t === document || t === window;
    const before = tracker.active(onGlobal);
    const onWindow = () => tracker.active((t) => t === window);
    palette.show();
    expect(onWindow()).toBe(1); // Why: The one on the window is for resize.
    expect(tracker.active(onGlobal)).toBeGreaterThanOrEqual(before + 7);
    palette.hide();
    expect(tracker.active(onGlobal)).toBe(before);
    expect(onWindow()).toBe(0);
    enableAll();
    for (let i = 0; i < 10; i++) {
      palette.show();
      press(btn("paletteMermaid"));
      palette.hide();
    }
    expect(tracker.active(onGlobal)).toBe(before);
    tracker.restore();
  });

  it("AT-PAL-26 should have no inline on* handler attributes in the palette or the popovers", () => {
    palette.show();
    enableAll();
    press(btn("paletteMermaid"));
    const all = [root, popover, formatMenu, tableMenu];
    for (const el of [...all, ...all.flatMap((c) => [...c.querySelectorAll("*")])]) {
      for (const attr of el.attributes) expect(attr.name.startsWith("on"), `${el.tagName} ${attr.name}`).toBe(false);
    }
  });

  it("AT-PAL-28 should never touch a user-written #editPalette, and have no getElementById('editPalette') in product code", () => {
    const fake = document.createElement("div");
    fake.innerHTML = '<div id="editPalette" role="toolbar"><a href="#x">fake toolbar</a></div>';
    document.body.insertBefore(fake, document.body.firstChild);
    const fakePalette = fake.firstElementChild as HTMLElement;
    palette.show();
    const c = centerOf(grip());
    pointer(grip(), "pointerdown", { x: c.x, y: c.y });
    pointer(grip(), "pointermove", { x: c.x - 100, y: c.y - 100 });
    pointer(grip(), "pointerup", { x: c.x - 100, y: c.y - 100 });
    palette.hide();
    expect(fakePalette.getAttribute("style")).toBeNull();
    expect(fakePalette.hidden).toBe(false);
    expect(document.getElementById("editPalette")).toBe(fakePalette); // Why: The fake comes first in the document.
    expect(root.hidden).toBe(true);
    fake.remove();

    const files = [resolve(jsDir, "main.ts"), ...readdirSync(resolve(jsDir, "classes")).map((n) => resolve(jsDir, "classes", n))];
    for (const f of files) {
      expect(readFileSync(f, "utf8"), f).not.toMatch(/getElementById\(\s*["']editPalette["']\s*\)/);
    }
  });

  it("should recognize in contains(node) the palette and the popovers by reference only", () => {
    palette.show();
    expect(palette.isPaletteNode(btn("paletteBold"))).toBe(true);
    expect(palette.isPaletteNode(popBtn("Flowchart"))).toBe(true);
    expect(palette.isPaletteNode(formatMenu.querySelector("#paletteLinkPaste"))).toBe(true);
    expect(palette.isPaletteNode(tableMenu)).toBe(true);
    const fake = document.createElement("div");
    fake.id = "editPalette";
    fake.setAttribute("role", "toolbar");
    document.body.appendChild(fake);
    expect(palette.isPaletteNode(fake)).toBe(false);
    expect(palette.isPaletteNode(document.body)).toBe(false);
    expect(palette.isPaletteNode(null)).toBe(false);
    fake.remove();
  });

  it("should give body the edit-mode class exactly while the palette is shown (CSS for bands and the empty block)", () => {
    expect(document.body.classList.contains("edit-mode")).toBe(false);
    palette.show();
    expect(document.body.classList.contains("edit-mode")).toBe(true);
    palette.hide();
    expect(document.body.classList.contains("edit-mode")).toBe(false);
  });

  it("should let isShown follow show and hide", () => {
    expect(palette.isShown()).toBe(false);
    palette.show();
    expect(palette.isShown()).toBe(true);
    palette.hide();
    expect(palette.isShown()).toBe(false);
  });
});

describe("EditPalette code mode (SC-27, INV-85)", () => {
  const visible = () =>
    [...root.querySelectorAll(".edit-palette-row")].map((row) =>
      [...row.children].filter((el) => !(el as HTMLElement).hidden).map((el) => el.id),
    );

  it("AT-PAL-39 should show on setMode('code') only the grip, Save, Save as, Undo, Redo and Search in one row, with an open popover closed, and all of them again in place on 'markdown'", () => {
    palette.show();
    palette.setButtonStates(ALL_ON);
    press(root.querySelector("#paletteFormat") as HTMLElement);
    expect(palette.openPopoverKey()).toBe("format");
    palette.setMode("code");
    expect(palette.openPopoverKey()).toBeNull();
    expect(root.classList.contains("edit-palette-code")).toBe(true);
    expect(visible()).toEqual([["paletteGrip", "paletteSave", "paletteSaveAs", "paletteUndo", "paletteRedo", "paletteFind"], []]);
    palette.setButtonStates({ undo: true });
    press(root.querySelector("#paletteUndo") as HTMLElement);
    expect(host.runCommand).toHaveBeenLastCalledWith("undo");
    palette.setMode("markdown");
    expect(root.classList.contains("edit-palette-code")).toBe(false);
    expect(visible()).toEqual([
      ["paletteGrip", "paletteBold", "paletteItalic", "paletteFormat", "paletteMermaid"],
      ["paletteTable", "paletteDeleteBlock", "paletteUndo", "paletteSave", "paletteSaveAs"],
    ]);
  });

  it("AT-PDF-05 (INV-116 (3)) should offer .md and .pdf at [Save as], and then the four papers at .pdf, in words", () => {
    const { saveAsMenu, paperMenu } = paletteElements();
    const words = (el: Element) => [...el.querySelectorAll("button")].map((b) => b.textContent);
    expect([words(saveAsMenu), words(paperMenu)]).toEqual([
      [".md", ".pdf"],
      ["A4 portrait", "A4 landscape", "A3 portrait", "A3 landscape"],
    ]);
    palette.show();
    press(btn("paletteSaveAs"));
    press(saveAsMenu.querySelectorAll("button")[0]);
    press(btn("paletteSaveAs"));
    press(saveAsMenu.querySelectorAll("button")[1]);
    expect([saveAsMenu.hidden, paperMenu.hidden]).toEqual([true, false]);
    press(paperMenu.querySelectorAll("button")[3]);
    expect(host.runCommand.mock.calls).toEqual([["saveAs", undefined], ["savePdf", "A3 landscape"]]);
  });

  it("AT-PDF-06 (INV-116 (5)) should save at once at [Save as] in code mode, without the menu", () => {
    const { saveAsMenu } = paletteElements();
    palette.show();
    palette.setMode("code");
    press(btn("paletteSaveAs"));
    expect(host.runCommand.mock.calls).toEqual([["saveAs"]]);
    expect(saveAsMenu.hidden).toBe(true);
    expect(btn("paletteSaveAs").hasAttribute("aria-expanded")).toBe(false);
    palette.setMode("markdown");
    expect(btn("paletteSaveAs").getAttribute("aria-expanded")).toBe("false");
    press(btn("paletteSaveAs"));
    expect(saveAsMenu.hidden).toBe(false);
  });

  it("AT-PDF-20 (INV-116 (3-b)) should say on [Save as] that its choice is open while the papers show", () => {
    palette.show();
    press(btn("paletteSaveAs"));
    press(document.querySelector('.edit-palette-popover button[title=".pdf"]') as HTMLElement);
    expect(btn("paletteSaveAs").getAttribute("aria-expanded")).toBe("true");
    press(document.querySelector('.edit-palette-popover button[title="A4 portrait"]') as HTMLElement);
    expect(btn("paletteSaveAs").getAttribute("aria-expanded")).toBe("false");
  });

  it("AT-PDF-15 (INV-116 (4-d)) should mark [Save as] as busy, and the page as waiting, while the print window is still to come", () => {
    const isPageMarked = () => document.body.classList.contains("is-print-awaited"); // Why: style.css gives this class the pointer of a wait.
    palette.showWaiting(true);
    expect([btn("paletteSaveAs").getAttribute("aria-busy"), isPageMarked()]).toEqual(["true", true]);
    palette.showWaiting(false);
    expect([btn("paletteSaveAs").getAttribute("aria-busy"), isPageMarked()]).toEqual([null, false]);
  });

  it("AT-PAL-42 (INV-37 (3-a)) should open a popover above the palette, or below it, when no side has room for it", () => {
    setViewport(375, 700);
    palette.show();
    enableAll();
    press(btn("paletteMermaid"));
    expect(positionOf(popover).top + POPOVER_SIZE.height).toBeLessThanOrEqual(positionOf(root).top);
    expect(positionOf(popover).left + POPOVER_SIZE.width).toBeLessThanOrEqual(375);
    palette._placeAt(100, 20);
    expect(positionOf(popover).top).toBeGreaterThanOrEqual(20 + PALETTE_SIZE.height);
  });

  it("AT-PAL-40 should give hidden palette buttons no place in style.css, and code mode one row of six", () => {
    const rule = (selector: string) => {
      for (const m of css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)) if (m[1].split(",").map((s) => s.trim()).includes(selector)) return m[2];
      return null;
    };
    expect(rule(".edit-palette-btn[hidden]")).toMatch(/display:\s*none/);
    expect(rule(".edit-palette.edit-palette-code .edit-palette-row")).toMatch(/grid-template-columns:\s*repeat\(6, var\(--grsmd-palette-button\)\)/);
    expect(rule(".edit-palette.edit-palette-code .edit-palette-row + .edit-palette-row")).toMatch(/display:\s*none/);
  });

  it("AT-PAL-41 should put Redo and Search (NE-2) in the palette in code mode only, with the primary key in the tooltips and Redo off without a step, each running its command", () => {
    expect([document.getElementById("paletteRedo"), document.getElementById("paletteFind")]).toEqual([null, null]);
    palette.show();
    palette.setMode("code");
    const redo = root.querySelector("#paletteRedo") as HTMLElement;
    const search = root.querySelector("#paletteFind") as HTMLElement;
    expect([redo.title, redo.getAttribute("aria-label"), search.title, redo.tabIndex]).toEqual(["Redo (Ctrl+Shift+Z)", "Redo (Ctrl+Shift+Z)", "Find (Ctrl+F)", -1]);
    palette.setButtonStates({ undo: true });
    expect([redo.getAttribute("aria-disabled"), search.getAttribute("aria-disabled")]).toEqual(["true", "false"]);
    press(redo);
    expect(host.runCommand).not.toHaveBeenCalled();
    palette.setButtonStates({ redo: true } as Parameters<EditPalette["setButtonStates"]>[0]);
    press(redo);
    press(search);
    expect(host.runCommand.mock.calls).toEqual([["redo"], ["find"]]);
    palette.setMode("markdown");
    expect([redo.isConnected, search.isConnected]).toEqual([false, false]);
    palette.hide();
    removePaletteElements();
    palette = inTurn(new EditPalette(host, { isApple: true }), host.turn);
    ({ root } = paletteElements());
    palette.setMode("code");
    expect([(root.querySelector("#paletteRedo") as HTMLElement).title, (root.querySelector("#paletteFind") as HTMLElement).title]).toEqual(["Redo (Cmd+Shift+Z)", "Find (Cmd+F)"]);
  });
});
