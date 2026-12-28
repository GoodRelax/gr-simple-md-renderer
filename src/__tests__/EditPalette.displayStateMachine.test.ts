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
// Why: The cells are reached through the DOM where the DOM can produce the event in that state and through dispatchDisplay() otherwise; the state is judged from outside (the palette shown or hidden, minimized or not, which popover is open and its opener's aria-expanded), and runItemCommand is seen on the host.

const HIDDEN = "hidden";
const EXPANDED = "expanded";
const MERMAID = "mermaidMenuOpen";
const FORMAT = "formatMenuOpen";
const TABLE_OPEN = "tableMenuOpen";
const MIN = "minimized";
const SAVE_AS = "saveAsMenuOpen";
const PAPER = "paperMenuOpen";
const STATES = [HIDDEN, EXPANDED, MERMAID, FORMAT, TABLE_OPEN, MIN, SAVE_AS, PAPER];
const MENUS = [MERMAID, FORMAT, TABLE_OPEN, SAVE_AS, PAPER];

/** Summary: The type shall hold the next state and the calls on the host. */
type ExpectedCell = [to: string, effects: string[]];

const menuRow = (to: string, extra: string[] = []) => Object.fromEntries(MENUS.map((m): [menu: string, cell: ExpectedCell] => [m, [to, extra]]));
const TABLE: Record<string, Record<string, ExpectedCell>> = {
  paletteShown: { [HIDDEN]: [EXPANDED, []] },
  paletteHidden: { [EXPANDED]: [HIDDEN, []], ...menuRow(HIDDEN), [MIN]: [HIDDEN, []] },
  minimizeToggled: { [EXPANDED]: [MIN, []], ...menuRow(MIN), [MIN]: [EXPANDED, []] },
  mermaidButtonRun: { [EXPANDED]: [MERMAID, []], ...menuRow(MERMAID), [MERMAID]: [EXPANDED, []] },
  formatButtonRun: { [EXPANDED]: [FORMAT, []], ...menuRow(FORMAT), [FORMAT]: [EXPANDED, []] },
  tableButtonRun: { [EXPANDED]: [TABLE_OPEN, []], ...menuRow(TABLE_OPEN), [TABLE_OPEN]: [EXPANDED, []] },
  saveAsButtonRun: { [EXPANDED]: [SAVE_AS, []], ...menuRow(SAVE_AS), [SAVE_AS]: [EXPANDED, []], [PAPER]: [EXPANDED, []] },
  pdfButtonRun: { [SAVE_AS]: [PAPER, []] },
  popoverItemRun: {
    ...menuRow(EXPANDED, ["runCommand"]),
    [MERMAID]: [MERMAID, ["runCommand"]],
    [FORMAT]: [FORMAT, ["runCommand"]],
    [TABLE_OPEN]: [TABLE_OPEN, ["runCommand"]],
  },
  popoverEscapePressed: { [SAVE_AS]: [EXPANDED, []], [PAPER]: [EXPANDED, []] },
  pointerPressedOutsidePalette: { [SAVE_AS]: [EXPANDED, []], [PAPER]: [EXPANDED, []] },
  closePanelRequested: menuRow(EXPANDED),
  viewportResized: {
    [EXPANDED]: [EXPANDED, []],
    [MERMAID]: [MERMAID, []],
    [FORMAT]: [FORMAT, []],
    [TABLE_OPEN]: [TABLE_OPEN, []],
    [SAVE_AS]: [SAVE_AS, []],
    [PAPER]: [PAPER, []],
    [MIN]: [MIN, []],
  },
};

const ALL_ON = { bold: true, format: true, insertMermaid: true, insertTable: true, tableOptions: true, textColor: true, linkPaste: true, linkRemove: true };
const OPENER: Record<string, string> = { [MERMAID]: "paletteMermaid", [FORMAT]: "paletteFormat", [TABLE_OPEN]: "paletteTable", [SAVE_AS]: "paletteSaveAs" };
const SUB_PALETTES = [MERMAID, FORMAT, TABLE_OPEN];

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
  palette = inTurn(new EditPalette(host), host.turn);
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
  if (MENUS.includes(state)) press(openerOf(state));
  if (state === MIN) longPressGrip();
  host.runCommand.mockClear();
}

/** Why: The DOM stimulus of an event in a state is null when dispatchDisplay() is used. */
function stimulus(event: string, state: string) {
  switch (event) {
    case "paletteShown":
      return () => palette.show();
    case "paletteHidden":
      return () => palette.hide();
    case "minimizeToggled":
      return state === HIDDEN ? null : longPressGrip;
    case "mermaidButtonRun":
      return state === HIDDEN || state === MIN ? null : () => press(btn("paletteMermaid"));
    case "formatButtonRun":
      return state === HIDDEN || state === MIN ? null : () => press(btn("paletteFormat"));
    case "tableButtonRun":
      return state === HIDDEN || state === MIN ? null : () => press(btn("paletteTable"));
    case "saveAsButtonRun":
      return state === HIDDEN || state === MIN ? null : () => press(btn("paletteSaveAs"));
    case "pdfButtonRun":
      return state === SAVE_AS ? () => press(pdfButton()) : null;
    case "popoverItemRun":
      return MENUS.includes(state) ? () => press(menuEl(state).querySelector("button") as HTMLButtonElement) : null;
    case "popoverEscapePressed":
      return state === HIDDEN ? null : () => keydown(document.body, "Escape");
    case "pointerPressedOutsidePalette":
      return state === HIDDEN ? null : () => pointer(document.body, "pointerdown");
    case "closePanelRequested":
      return null;
    case "viewportResized":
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
    return MIN;
  }
  expect(open.length).toBeLessThanOrEqual(1);
  return open[0] ?? EXPANDED;
}

const CELLS = Object.entries(TABLE).flatMap(([event, row]) => STATES.map((state): [event: string, state: string, cell: ExpectedCell | null] => [event, state, row[state] ?? null]));

describe("AT-PDS 11-f palette display state machine: 13 events x 8 states", () => {
  it("should have 104 cells in the code's table, each with a case of its own here", () => {
    const inCode = Object.entries(paletteDisplayStateMachine).flatMap(([event, row]) => Object.keys(row).map((state) => `${event} ${state}`));
    expect(inCode).toHaveLength(104);
    expect(CELLS.map(([event, state]) => `${event} ${state}`).sort()).toEqual(inCode.sort());
  });

  it.each(CELLS)("should follow the table cell for %s in %s", (event, state, cell) => {
    inState(state);
    expect(observedState()).toBe(state);
    const act = stimulus(event, state);
    if (act) act();
    else palette.dispatchDisplay(event, { command: "probe" });
    const effects = host.runCommand.mock.calls.length ? ["runCommand"] : [];
    if (cell === null) {
      expect(effects).toEqual([]);
      expect(observedState()).toBe(state);
      return;
    }
    const [next, expected] = cell;
    expect(effects).toEqual(expected);
    expect(observedState()).toBe(next);
    expect(palette.isShown()).toBe(next !== HIDDEN);
    expect(palette.isMinimized()).toBe(next === MIN);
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

  it("should keep the palette inside on viewportResized in minimized (clampIntoViewport)", () => {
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
    longPressGrip();
    expect(observedState()).toBe(MIN);
    longPressGrip();
    expect(observedState()).toBe(TABLE_OPEN);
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
        else expect((def as Transition).to, `${event} x ${state}`).toBe(row[state][0]);
      }
    }
  });

  it("should list the actions of the spec table", () => {
    const act = (event: string, state: string) => (paletteDisplayStateMachine[event][state] as Transition).actions;
    expect(act("paletteShown", HIDDEN)).toEqual(["startEditLook", "placeAtBottomRight"]);
    expect(act("paletteHidden", EXPANDED)).toEqual(["endEditLook", "sendDisplayHidden"]);
    for (const m of MENUS) {
      expect(act("paletteHidden", m)).toEqual(["endEditLook", "closePopover", "sendDisplayHidden"]);
      expect(act("closePanelRequested", m)).toEqual(["closePopover"]);
      expect(act("viewportResized", m)).toEqual(["clampIntoViewport"]);
      if (SUB_PALETTES.includes(m)) {
        expect(act("minimizeToggled", m)).toEqual(["rememberSubPalette", "closePopover", "keepGripPosition"]);
        expect(act("popoverItemRun", m)).toEqual(["runItemCommand"]);
        expect(paletteDisplayStateMachine.popoverEscapePressed[m]).toBeNull();
        expect(paletteDisplayStateMachine.pointerPressedOutsidePalette[m]).toBeNull();
      } else {
        expect(act("minimizeToggled", m)).toEqual(["closePopover", "keepGripPosition"]);
        expect(act("popoverItemRun", m)).toEqual(["closePopover", "runItemCommand"]);
        expect(act("popoverEscapePressed", m)).toEqual(["closePopover"]);
        expect(act("pointerPressedOutsidePalette", m)).toEqual(["closePopover"]);
      }
    }
    expect(act("paletteHidden", MIN)).toEqual(["endEditLook", "restoreExpandedLayout", "forgetSubPalette", "sendDisplayHidden"]);
    expect(act("minimizeToggled", EXPANDED)).toEqual(["keepGripPosition"]);
    expect(act("minimizeToggled", MIN)).toEqual(["keepGripPosition", "clampIntoViewport", "restoreSubPalette"]);
    const runs = { mermaidButtonRun: [MERMAID], formatButtonRun: [FORMAT], tableButtonRun: [TABLE_OPEN], saveAsButtonRun: [SAVE_AS, PAPER] };
    for (const [event, own] of Object.entries(runs)) {
      expect(act(event, EXPANDED)).toEqual(["openPopover"]);
      for (const m of MENUS) expect(act(event, m)).toEqual(own.includes(m) ? ["closePopover"] : ["closePopover", "openPopover"]);
    }
    expect(act("pdfButtonRun", SAVE_AS)).toEqual(["closePopover", "openPopover"]);
    expect(act("viewportResized", EXPANDED)).toEqual(["clampIntoViewport"]);
    expect(act("viewportResized", MIN)).toEqual(["clampIntoViewport"]);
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
