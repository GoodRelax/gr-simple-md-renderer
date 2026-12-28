import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return { ...actual, applyTheme: vi.fn(), waitForDOMStability: vi.fn().mockResolvedValue(true) };
});

import EventTurn from "../js/classes/EventTurn.ts";
import EditPalette from "../js/classes/EditPalette.ts";
import { inTurn } from "./helpers/inTurn.ts";
import { setupEdit } from "./helpers/editStack.ts";
import { tap, keydown } from "./helpers/editDom.ts";
import { fakePaletteLayout, paletteElements, removePaletteElements } from "./helpers/paletteLayout.ts";
import type { EditStack } from "./helpers/editStack.ts";

// Spec: INV-53, 5.15.6.
// Why: The palette is pointer only: no roving tab stop, no arrow keys, no Enter / Space, and the block editor's Tab stays with the browser (ruling K1).

let s: EditStack;
let palette: EditPalette;
let layout: ReturnType<typeof fakePaletteLayout>;
afterEach(() => {
  palette?.hide();
  removePaletteElements();
  layout?.restore();
  s?.teardown();
  s = null as unknown as EditStack;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const ALL_ON = { bold: true, italic: true, format: true, textColor: true, linkPaste: true, linkRemove: true, insertTable: true, insertMermaid: true, undo: true, insertRow: true, insertColumn: true, rowDelete: true, columnDelete: true, tableOptions: true };

describe("AT-PAL-20 the palette takes no keyboard focus and no keys (INV-53)", () => {
  it("should give every palette and popover button tabindex -1, and have no focus() API", () => {
    layout = fakePaletteLayout();
    const turn = new EventTurn();
    palette = inTurn(new EditPalette({ turn, runCommand: vi.fn() }), turn);
    palette.show();
    palette.setButtonStates(ALL_ON);
    const { root, popover, formatMenu, tableMenu } = paletteElements();
    const buttons = [root, popover, formatMenu, tableMenu].flatMap((el) => [...el.querySelectorAll("button")]);
    expect(buttons.length).toBe(9 + 4 + 8 + 9); // Why: The main palette has nine buttons plus the grip, and the sub-palettes have four Mermaid, eight Format and nine Table buttons.
    for (const b of buttons) expect(b.tabIndex, b.id || (b.getAttribute("aria-label") as string)).toBe(-1);
    expect(root.querySelector('[tabindex="0"]')).toBeNull();
    expect((palette as { focus?: unknown }).focus).toBeUndefined();
  });

  it.each(["Tab", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Enter", " ", "Escape"])(
    "should not handle %s on a focused button: nothing runs, nothing moves, the default is kept",
    (key) => {
      layout = fakePaletteLayout();
      const host = { turn: new EventTurn(), runCommand: vi.fn() };
      palette = inTurn(new EditPalette(host), host.turn);
      palette.show();
      palette.setButtonStates(ALL_ON);
      const { root, popover } = paletteElements();
      for (const b of [root.querySelector("#paletteBold"), root.querySelector("#paletteMermaid"), popover.querySelector("button")]) {
        (b as HTMLElement).focus();
        const e = keydown(b as HTMLElement, key);
        expect(e.defaultPrevented, `${key} ${(b as Element).id}`).toBe(false);
        expect(document.activeElement, `${key} ${(b as Element).id}`).toBe(b);
      }
      expect(host.runCommand).not.toHaveBeenCalled();
      expect(popover.hidden).toBe(true);
      expect(palette.isShown()).toBe(true);
    },
  );

  it("should not move to the palette on the block editor's Tab (the browser keeps Tab)", async () => {
    s = await setupEdit("Hello word here.\n");
    layout = fakePaletteLayout();
    const turn = new EventTurn();
    palette = inTurn(new EditPalette({ turn, runCommand: vi.fn() }), turn);
    s.host.isPaletteNode.mockImplementation((node) => palette.isPaletteNode(node as Node));
    palette.show();
    palette.setButtonStates(ALL_ON);
    tap(s.preview.querySelector(".md-block p") as HTMLElement);
    const ta = s.editor();
    ta.focus();
    const e = keydown(ta, "Tab");
    expect(e.defaultPrevented).toBe(false);
    expect(palette.isPaletteNode(document.activeElement)).toBe(false);
    expect(s.bec.isEditing()).toBe(true);
  });
});
