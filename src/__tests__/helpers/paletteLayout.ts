import { vi } from "vitest";

// Why: jsdom has no layout, so the palette and the popovers stand where their style.left and style.top put them: the grip and the buttons in a grid of 7 columns, 28 px square every 32 px, 4 px from the corner, and a popover's buttons in one line.
// Why: The grip of the minimized palette is 6 px from the corner, so keeping it in place moves the palette by 2 px.
export const PALETTE_SIZE = { width: 232, height: 80 };
export const POPOVER_SIZE = { width: 200, height: 150 };
export const MINIMIZED_SIZE = { width: 40, height: 40 };
const BUTTON_SIZE = 28;
const BUTTON_STEP = 32;
const COLUMNS = 7;

/**
 * Summary: The function shall return the palette root and the popovers, which EditPalette appends to body.
 * Why: The types leave null out, because a missing element fails the test at its first use.
 */
export function paletteElements() {
  const byId = (id: string) => ([...document.body.children].find((el) => el.id === id && el.classList.contains("edit-palette-popover")) ?? null) as HTMLElement;
  return {
    root: document.body.querySelector(":scope > div.edit-palette") as HTMLElement,
    popover: byId("paletteMermaidMenu"),
    formatMenu: byId("paletteFormatMenu"),
    tableMenu: byId("paletteTableMenu"),
    saveAsMenu: byId("paletteSaveAsMenu"),
    paperMenu: byId("palettePaperMenu"),
  };
}

/** Summary: The function shall remove every palette element that EditPalette appended to body. */
export function removePaletteElements() {
  for (const el of document.body.querySelectorAll(":scope > div.edit-palette, :scope > div.edit-palette-popover")) el.remove();
}

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() {} };
}

function boxOf(el: HTMLElement, statusHeight: number): DOMRect {
  const left = parseFloat(el.style.left) || 0;
  const top = parseFloat(el.style.top) || 0;
  if (!el.classList.contains("edit-palette")) return rect(left, top, POPOVER_SIZE.width, POPOVER_SIZE.height);
  if (el.classList.contains("edit-palette-minimized")) return rect(left, top, MINIMIZED_SIZE.width, MINIMIZED_SIZE.height);
  const hasStatus = (el.querySelector("#paletteStatus")?.textContent ?? "") !== "";
  return rect(left, top, PALETTE_SIZE.width, PALETTE_SIZE.height + (hasStatus ? statusHeight : 0));
}

/**
 * Summary: The function shall put a fake layout under getBoundingClientRect and the pointer capture, until vi.restoreAllMocks() takes it away.
 * @param opts - the palette grows by this much while its status text is not empty (default 0: a fixed size)
 */
export function fakePaletteLayout({ statusHeight = 0 }: { statusHeight?: number } = {}) {
  const original = Element.prototype.getBoundingClientRect;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if (this.classList.contains("edit-palette") || this.classList.contains("edit-palette-popover")) {
      return boxOf(this as HTMLElement, statusHeight);
    }
    const container = this.closest<HTMLElement>(".edit-palette, .edit-palette-popover");
    if (container && (this.tagName === "BUTTON" || this.classList.contains("edit-palette-grip"))) {
      const items = [...container.querySelectorAll("button, .edit-palette-grip")];
      const i = items.indexOf(this);
      const box = boxOf(container, statusHeight);
      if (container.classList.contains("edit-palette-minimized")) return rect(box.left + 6, box.top + 6, BUTTON_SIZE, BUTTON_SIZE);
      const columns = container.classList.contains("edit-palette") ? COLUMNS : items.length;
      const col = i % columns;
      const line = Math.floor(i / columns);
      return rect(box.left + 4 + BUTTON_STEP * col, box.top + 4 + BUTTON_STEP * line, BUTTON_SIZE, BUTTON_SIZE);
    }
    return original.call(this);
  });
  const capture = vi.fn();
  const release = vi.fn();
  Element.prototype.setPointerCapture = capture;
  Element.prototype.releasePointerCapture = release;
  return {
    capture,
    release,
    restore() {
      delete (Element.prototype as Partial<Element>).setPointerCapture;
      delete (Element.prototype as Partial<Element>).releasePointerCapture;
    },
  };
}

export function centerOf(el: Element): { x: number; y: number } {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

export function positionOf(el: HTMLElement): { left: number; top: number } {
  return { left: parseFloat(el.style.left), top: parseFloat(el.style.top) };
}
