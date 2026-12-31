import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import EventTurn from "../js/classes/EventTurn.ts";
import EditPalette, { paletteDisplayStateMachine } from "../js/classes/EditPalette.ts";
import { CONFIG } from "../js/config.ts";
import { inTurn } from "./helpers/inTurn.ts";
import { pointer, keydown } from "./helpers/editDom.ts";
import {
  fakePaletteLayout,
  paletteElements,
  removePaletteElements,
  centerOf,
  positionOf,
  PALETTE_SIZE,
  MINIMIZED_SIZE,
} from "./helpers/paletteLayout.ts";
import { diagramTransitions, tableTransitions } from "./helpers/specDiagram.ts";
import type { Mock } from "vitest";
import type { TableEntry, Transition } from "../js/stateTable.ts";

// Spec: 11-f.
// Why: Some crossings are unreachable through the DOM because the controls are hidden in those states.

const HIDDEN = "hidden";
const EXPANDED = "expanded";
const MERMAID = "mermaidPaletteOpen";
const FORMAT = "formatPaletteOpen";
const TABLE_OPEN = "tablePaletteOpen";
const MIN = "minimized";
const MIN_MERMAID = "minimizedWithMermaid";
const MIN_FORMAT = "minimizedWithFormat";
const MIN_TABLE = "minimizedWithTable";
const SAVE_AS = "saveAsMenuOpen";
const PAPER = "paperMenuOpen";
const MINIMIZED_STATES = [MIN, MIN_MERMAID, MIN_FORMAT, MIN_TABLE];
const STATES = [HIDDEN, EXPANDED, MERMAID, FORMAT, TABLE_OPEN, ...MINIMIZED_STATES, SAVE_AS, PAPER];
const MENUS = [MERMAID, FORMAT, TABLE_OPEN, SAVE_AS, PAPER];
const KEPT = new Map([[MIN_MERMAID, MERMAID], [MIN_FORMAT, FORMAT], [MIN_TABLE, TABLE_OPEN]]);

type ExpectedCell = [to: string, actions: string[]];

const closed: ExpectedCell = [EXPANDED, ["closePopover"]];
const minimized: ExpectedCell = [MIN, ["closePopover", "keepGripPosition"]];
const hiddenFromMinimized: ExpectedCell = [HIDDEN, ["endEditLook", "restoreExpandedLayout", "sendDisplayHidden"]];
const menuClose = { [SAVE_AS]: closed, [PAPER]: closed };
const switchPopover = ["closePopover", "openPopover"];
const restore = ["keepGripPosition", "openPopover", "clampIntoViewport"];
const menuRow = (to: string, actions: string[]) => Object.fromEntries(MENUS.map((state): [string, ExpectedCell] => [state, [to, actions]]));
const TABLE: Record<string, Record<string, ExpectedCell>> = {
  paletteShown: { [HIDDEN]: [EXPANDED, ["startEditLook", "placeAtBottomRight"]] },
  paletteHidden: {
    [EXPANDED]: [HIDDEN, ["endEditLook", "sendDisplayHidden"]],
    ...menuRow(HIDDEN, ["endEditLook", "closePopover", "sendDisplayHidden"]),
    [MIN]: hiddenFromMinimized,
    [MIN_MERMAID]: hiddenFromMinimized,
    [MIN_FORMAT]: hiddenFromMinimized,
    [MIN_TABLE]: hiddenFromMinimized,
  },
  minimizeToggled: {
    [EXPANDED]: [MIN, ["keepGripPosition"]],
    [MERMAID]: [MIN_MERMAID, ["closePopover", "keepGripPosition"]],
    [FORMAT]: [MIN_FORMAT, ["closePopover", "keepGripPosition"]],
    [TABLE_OPEN]: [MIN_TABLE, ["closePopover", "keepGripPosition"]],
    [MIN]: [EXPANDED, ["keepGripPosition", "clampIntoViewport"]],
    [MIN_MERMAID]: [MERMAID, restore],
    [MIN_FORMAT]: [FORMAT, restore],
    [MIN_TABLE]: [TABLE_OPEN, restore],
    [SAVE_AS]: minimized,
    [PAPER]: minimized,
  },
  mermaidButtonRun: { [EXPANDED]: [MERMAID, ["openPopover"]], ...menuRow(MERMAID, switchPopover), [MERMAID]: closed },
  formatButtonRun: { [EXPANDED]: [FORMAT, ["openPopover"]], ...menuRow(FORMAT, switchPopover), [FORMAT]: closed },
  tableButtonRun: { [EXPANDED]: [TABLE_OPEN, ["openPopover"]], ...menuRow(TABLE_OPEN, switchPopover), [TABLE_OPEN]: closed },
  saveAsButtonRun: { [EXPANDED]: [SAVE_AS, ["openPopover"]], ...menuRow(SAVE_AS, switchPopover), ...menuClose },
  pdfButtonRun: { [SAVE_AS]: [PAPER, switchPopover] },
  popoverItemRun: {
    ...menuRow(EXPANDED, ["closePopover", "runItemCommand"]),
    [MERMAID]: [MERMAID, ["runItemCommand"]],
    [FORMAT]: [FORMAT, ["runItemCommand"]],
    [TABLE_OPEN]: [TABLE_OPEN, ["runItemCommand"]],
  },
  popoverEscapePressed: menuClose,
  pointerPressedOutsidePalette: menuClose,
  closePanelRequested: {
    ...menuRow(EXPANDED, ["closePopover"]),
    [MIN_MERMAID]: [MIN, []],
    [MIN_FORMAT]: [MIN, []],
    [MIN_TABLE]: [MIN, []],
  },
  visibleAreaChanged: Object.fromEntries(
    STATES.filter((state) => state !== HIDDEN).map((state) => [state, [state, ["clampIntoViewport"]]]),
  ),
};

const ALL_ON = { bold: true, format: true, insertMermaid: true, insertTable: true, tableOptions: true, textColor: true, linkPaste: true, linkRemove: true };
const OPENER: Record<string, string> = { [MERMAID]: "paletteMermaid", [FORMAT]: "paletteFormat", [TABLE_OPEN]: "paletteTable", [SAVE_AS]: "paletteSaveAs" };
const SUB_PALETTES = [MERMAID, FORMAT, TABLE_OPEN];

let part: EditPalette;
let palette: EditPalette;
let host: { turn: EventTurn; runCommand: Mock };
let layout: ReturnType<typeof fakePaletteLayout>;
let els: ReturnType<typeof paletteElements>;

beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1024 });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: 768 });
  layout = fakePaletteLayout();
  host = { turn: new EventTurn(), runCommand: vi.fn() };
  part = new EditPalette(host);
  palette = inTurn(part, host.turn);
  els = paletteElements();
});

afterEach(() => {
  palette.hide();
  removePaletteElements();
  layout.restore();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const btn = (id: string) => els.root.querySelector(`#${id}`) as Element;
const menuEl = (state: string) =>
  ({ [MERMAID]: els.popover, [FORMAT]: els.formatMenu, [TABLE_OPEN]: els.tableMenu, [SAVE_AS]: els.saveAsMenu, [PAPER]: els.paperMenu })[state] as HTMLElement;
const pdfButton = () => els.saveAsMenu.querySelector('button[title=".pdf"]') as Element;
const openerOf = (state: string) => (state === PAPER ? pdfButton() : btn(OPENER[state]));

function press(el: Element) {
  const c = centerOf(el);
  pointer(el, "pointerdown", { x: c.x, y: c.y });
  pointer(el, "pointerup", { x: c.x, y: c.y });
}

function longPressGrip() {
  const g = els.root.querySelector(".edit-palette-grip") as HTMLElement;
  const c = centerOf(g);
  pointer(g, "pointerdown", { x: c.x, y: c.y });
  vi.advanceTimersByTime(CONFIG.edit.paletteLongPressMs);
  pointer(g, "pointerup", { x: c.x, y: c.y });
}

function inState(state: string) {
  palette.setButtonStates(ALL_ON);
  if (state === HIDDEN) return;
  palette.show();
  palette.setButtonStates(ALL_ON);
  if (state === PAPER) press(btn(OPENER[SAVE_AS]));
  const open = KEPT.get(state) ?? state;
  if (MENUS.includes(open)) press(openerOf(open));
  if (MINIMIZED_STATES.includes(state)) longPressGrip();
  host.runCommand.mockClear();
}

/** Why: The DOM stimulus of an event in a state is null when dispatchDisplay() is used. */
function stimulus(event: string, state: string) {
  const canPressPaletteButton = state !== HIDDEN && !MINIMIZED_STATES.includes(state);
  switch (event) {
    case "paletteShown":
      return () => palette.show();
    case "paletteHidden":
      return () => palette.hide();
    case "minimizeToggled":
      return state === HIDDEN ? null : longPressGrip;
    case "mermaidButtonRun":
      return canPressPaletteButton ? () => press(btn("paletteMermaid")) : null;
    case "formatButtonRun":
      return canPressPaletteButton ? () => press(btn("paletteFormat")) : null;
    case "tableButtonRun":
      return canPressPaletteButton ? () => press(btn("paletteTable")) : null;
    case "saveAsButtonRun":
      return canPressPaletteButton ? () => press(btn("paletteSaveAs")) : null;
    case "pdfButtonRun":
      return state === SAVE_AS ? () => press(pdfButton()) : null;
    case "popoverItemRun":
      return MENUS.includes(state) ? () => press(menuEl(state).querySelector("button") as HTMLButtonElement) : null;
    case "popoverEscapePressed":
      return state === SAVE_AS || state === PAPER ? () => keydown(document.body, "Escape") : null;
    case "pointerPressedOutsidePalette":
      return state === HIDDEN ? null : () => pointer(document.body, "pointerdown");
    case "closePanelRequested":
      return null;
    case "visibleAreaChanged":
      return state === HIDDEN ? null : () => window.dispatchEvent(new Event("resize"));
    default:
      return null;
  }
}

function observedState() {
  const open = MENUS.filter((m) => !menuEl(m).hidden);
  // Why: The papers open from the box of [Save as], which is closed then, so [Save as] stands for both.
  const isExpanded = (m: string) => open.includes(m) || (m === SAVE_AS && open.includes(PAPER));
  for (const m of MENUS) expect(openerOf(m).getAttribute("aria-expanded"), m).toBe(String(isExpanded(m)));
  if (els.root.hidden) {
    expect(open).toEqual([]);
    expect(els.root.classList.contains("edit-palette-minimized")).toBe(false);
    return HIDDEN;
  }
  if (els.root.classList.contains("edit-palette-minimized")) {
    expect(open).toEqual([]);
    return part._currentPaletteDisplayState;
  }
  expect(open.length).toBeLessThanOrEqual(1);
  return open[0] ?? EXPANDED;
}

const CELLS = Object.entries(TABLE).flatMap(([event, row]) => STATES.map((state): [event: string, state: string, cell: ExpectedCell | null] => [event, state, row[state] ?? null]));

describe("AT-PDS 11-f palette display state machine with 13 events and 11 states", () => {
  it("should have 143 cells in the code's table, each with a case of its own here", () => {
    const inCode = Object.entries(paletteDisplayStateMachine).flatMap(([event, row]) => Object.keys(row).map((state) => `${event} ${state}`));
    expect(inCode).toHaveLength(143);
    expect(CELLS.map(([event, state]) => `${event} ${state}`).sort()).toEqual(inCode.sort());
  });

  it.each(CELLS)("should follow the table cell for %s in %s", (event, state, cell) => {
    inState(state);
    expect(observedState()).toBe(state);
    const actions = vi.spyOn(part, "_runDisplayAction");
    const act = stimulus(event, state);
    if (act) act();
    else palette.dispatchDisplay(event, { command: "probe" });
    const [next, expected] = cell ?? [state, []];
    expect(actions.mock.calls.map(([action]) => action)).toEqual(expected);
    expect(host.runCommand).toHaveBeenCalledTimes(expected.includes("runItemCommand") ? 1 : 0);
    expect(observedState()).toBe(next);
    expect(part._currentPaletteDisplayState).toBe(next);
    expect(palette.isShown()).toBe(next !== HIDDEN);
    expect(palette.isMinimized()).toBe(MINIMIZED_STATES.includes(next));
    expect(palette.hasOpenSubPalette()).toBe(SUB_PALETTES.includes(next));
    expect(palette.isSubPaletteKept()).toBe(SUB_PALETTES.includes(next) || KEPT.has(next));
  });
});

describe("AT-PDS actions", () => {
  it("should run placeAtBottomRight on paletteShown, also after a minimized palette was hidden (restoreExpandedLayout)", () => {
    inState(MIN);
    palette.hide();
    palette.show();
    expect(positionOf(els.root)).toEqual({
      left: 1024 - PALETTE_SIZE.width - CONFIG.edit.paletteMarginPx,
      top: 768 - PALETTE_SIZE.height - CONFIG.edit.paletteMarginPx,
    });
  });

  it("should keep the grip where it was when minimizing and restoring (keepGripPosition)", () => {
    inState(FORMAT);
    const grip = els.root.querySelector(".edit-palette-grip") as Element;
    const before = grip.getBoundingClientRect();
    palette.dispatchDisplay("minimizeToggled");
    expect(grip.getBoundingClientRect().left).toBe(before.left);
    expect(grip.getBoundingClientRect().top).toBe(before.top);
    palette.dispatchDisplay("minimizeToggled");
    expect(grip.getBoundingClientRect().left).toBe(before.left);
    expect(grip.getBoundingClientRect().top).toBe(before.top);
  });

  it("should keep the minimized palette in the visible area when the window shrinks", () => {
    inState(MIN);
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 300 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 200 });
    window.dispatchEvent(new Event("resize"));
    expect(positionOf(els.root)).toEqual({ left: 300 - MINIMIZED_SIZE.width, top: 200 - MINIMIZED_SIZE.height });
    expect(palette.isMinimized()).toBe(true);
  });

  it("should pass the item's command and argument in runItemCommand", () => {
    inState(TABLE_OPEN);
    press(els.tableMenu.querySelector("#paletteAlignRight") as HTMLElement);
    expect(host.runCommand).toHaveBeenCalledWith("alignColumn", "right");
  });

  it("AT-SUBP-02 should let the open Format Palette be closed by its opener after editing ends", () => {
    inState(FORMAT);
    palette.setButtonStates({ ...ALL_ON, format: false, textColor: false });
    expect(observedState()).toBe(FORMAT);
    expect(btn("paletteFormat").getAttribute("aria-disabled")).toBe("false");
    press(btn("paletteFormat"));
    expect(observedState()).toBe(EXPANDED);
    expect(btn("paletteFormat").getAttribute("aria-disabled")).toBe("true");
  });

  it("AT-SUBP-05 should hide the selected sub-palette on minimize and restore the same one", () => {
    inState(TABLE_OPEN);
    const before = positionOf(els.tableMenu);
    longPressGrip();
    expect(observedState()).toBe(MIN_TABLE);
    longPressGrip();
    expect(observedState()).toBe(TABLE_OPEN);
    expect(positionOf(els.tableMenu)).toEqual(before);
  });

  it.each([
    ["pointer press", (button: HTMLButtonElement) => pointer(button, "pointerdown")],
    ["pointerless click", (button: HTMLButtonElement) => button.click()],
  ] as const)("AT-NF1-02 (INV-145) should discard a minimized sub-palette after an outside button's %s", (_name, activate) => {
    inState(MIN_TABLE);
    const outsideButton = document.createElement("button");
    document.body.append(outsideButton);
    try {
      activate(outsideButton);
      expect(observedState()).toBe(MIN);
      longPressGrip();
      expect(observedState()).toBe(EXPANDED);
      expect(els.tableMenu.hidden).toBe(true);
    } finally {
      outsideButton.remove();
    }
  });

  it("AT-NF1-03 (INV-85) should discard a minimized sub-palette when the mode changes", () => {
    inState(MIN_TABLE);
    palette.setMode("code");
    palette.setMode("markdown");
    expect(observedState()).toBe(MIN);
    longPressGrip();
    expect(observedState()).toBe(EXPANDED);
    expect(els.tableMenu.hidden).toBe(true);
    expect(btn("paletteSave").parentElement?.classList.contains("edit-palette-row")).toBe(true);
    expect(btn("paletteUndo").parentElement).toBe(btn("paletteSave").parentElement);
    palette.setMode("markdown");
    expect(btn("paletteSave").parentElement).toBe(btn("paletteTable").parentElement);
  });

  it("should throw for an unknown event", () => {
    expect(() => palette.dispatchDisplay("noSuchEvent")).toThrow();
  });
});

describe("AT-PDS-11 an action that throws leaves the next state of the table (RVF-72)", () => {
  it("should keep the Mermaid Palette open when an item command throws, and let its opener close it", () => {
    palette.show();
    palette.dispatchDisplay("mermaidButtonRun");
    host.runCommand.mockImplementationOnce(() => {
      throw new Error("insert failed");
    });
    expect(() => palette.dispatchDisplay("popoverItemRun", { command: "insertMermaid", arg: "flowchart" })).toThrow("insert failed");
    expect(observedState()).toBe(MERMAID);
    palette.dispatchDisplay("mermaidButtonRun");
    expect(observedState()).toBe(EXPANDED);
  });
});

describe("AT-PDS-10 the paletteDisplayStateMachine definition matches the spec", () => {
  it("should have the same events and the same next state in all cells", () => {
    expect(Object.keys(paletteDisplayStateMachine).sort()).toEqual(Object.keys(TABLE).sort());
    for (const [event, row] of Object.entries(TABLE)) {
      for (const state of STATES) {
        const def = paletteDisplayStateMachine[event][state] as TableEntry;
        if (!row[state]) expect(def, `${event} x ${state}`).toBeNull();
        else {
          const [to, actions] = row[state];
          expect(def as Transition, `${event} x ${state}`).toEqual({ to, actions });
        }
      }
    }
  });

  it("11-b: should show in the spec diagram exactly the transitions of the table", () => {
    expect(diagramTransitions("11-f")).toEqual(tableTransitions(paletteDisplayStateMachine));
  });
});

describe("AT-PDS-12 a palette that cannot show or hide stays as it was (11-f)", () => {
  it("AT-PDS-12a (11-f) should stay hidden, without the edit look and deaf to the page, and tell the caller when it cannot show", () => {
    const failed = vi.fn();
    vi.spyOn(els.root, "getBoundingClientRect").mockImplementationOnce(() => {
      throw new Error("no layout");
    });
    expect(() => palette.show(failed)).toThrow("no layout");
    expect(observedState()).toBe(HIDDEN);
    expect(document.body.classList.contains("edit-mode")).toBe(false);
    const dispatch = vi.spyOn(palette, "dispatchDisplay");
    window.dispatchEvent(new Event("resize"));
    expect([failed.mock.calls.length, dispatch.mock.calls]).toEqual([1, []]);
  });

  it("AT-PDS-12b (11-f) should stay shown and tell the caller when it cannot hide", () => {
    inState(EXPANDED);
    const failed = vi.fn();
    vi.spyOn(palette, "_endEditLook").mockImplementationOnce(() => {
      throw new Error("no page");
    });
    expect(() => palette.hide(failed)).toThrow("no page");
    expect(observedState()).toBe(EXPANDED);
    expect(failed).toHaveBeenCalledTimes(1);
  });
});

describe("AT-PDS-13 a press outside the palette is one event of two state machines (11-d, 11-f)", () => {
  it.each([
    ["the gesture first", ["dispatch", "dispatchDisplay"]],
    ["the display first", ["dispatchDisplay", "dispatch"]],
  ] as const)("AT-PDS-13a (11-d, 11-f) should keep the sub-palette and forget the grip tap with %s", (_name, order) => {
    inState(FORMAT);
    palette._gripTap = { pointerType: "mouse", time: 0, count: 1 };
    host.turn.run(() => {
      for (const method of order) palette[method]("pointerPressedOutsidePalette");
    });
    expect([observedState(), palette._gripTap, palette._currentPaletteGestureState]).toEqual([FORMAT, null, "idle"]);
  });
});
