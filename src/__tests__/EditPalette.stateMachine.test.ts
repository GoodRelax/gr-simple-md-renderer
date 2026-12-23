import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import EventTurn from "../js/classes/EventTurn.ts";
import EditPalette, { paletteGestureStateMachine, isQuickSecondGripTap } from "../js/classes/EditPalette.ts";
import { CONFIG } from "../js/config.ts";
import { inTurn } from "./helpers/inTurn.ts";
import { pointer } from "./helpers/editDom.ts";
import { fakePaletteLayout, paletteElements, removePaletteElements, centerOf, positionOf } from "./helpers/paletteLayout.ts";
import { diagramTransitions, tableTransitions } from "./helpers/specDiagram.ts";
import type { Mock } from "vitest";
import type { Transition } from "../js/stateTable.ts";

// Spec: 11-d.
// Why: The cells are reached through the DOM where the DOM can produce the event in that state and through dispatch() otherwise; the next state is read from currentPaletteGestureState (the variable the spec names), and the effects are seen from outside: capture / release (pointer capture calls), moved (the palette moved), timer (a long press timer is pending after the cell), minimized (the palette was minimized, 11-f minimizeToggled), runCommand (the host ran a command).

const IDLE = "idle";
const PRESS = "pressingButton";
const GRIP = "pressingGrip";
const DRAG = "draggingPalette";
const LONG = "longPressHandled";
const END = "[*]";
const STATES = [IDLE, PRESS, GRIP, DRAG, LONG];
const T = CONFIG.pan.activationThresholdPx;

/** Summary: The type shall hold the next state and the observable effects. */
type ExpectedCell = [next: string, effects: string[]];

// Why: Each cell holds [next, observable effects], and null means no change.
const TABLE: Record<string, Record<string, ExpectedCell>> = {
  enabledButtonPressed: { [IDLE]: [PRESS, ["capture"]] },
  disabledButtonPressed: { [IDLE]: [DRAG, ["capture"]] },
  disabledPopoverButtonPressed: { [IDLE]: [IDLE, []] },
  gripPressed: { [IDLE]: [GRIP, ["capture", "timer"]] },
  gapPressed: { [IDLE]: [DRAG, ["capture"]] },
  popoverGapPressed: { [IDLE]: [IDLE, []] },
  pointerPressedOutsidePalette: { [IDLE]: [IDLE, []] },
  pointerMoved: { [GRIP]: [DRAG, ["moved"]], [DRAG]: [DRAG, ["moved"]] },
  longPressElapsed: { [GRIP]: [LONG, ["minimized"]] },
  gripDoubleClicked: { [IDLE]: [IDLE, ["minimized"]] },
  pointerLeftPressedButton: { [PRESS]: [DRAG, []] },
  pointerReleasedInsideButton: { [PRESS]: [IDLE, ["runCommand"]] },
  pointerReleased: { [PRESS]: [IDLE, []], [GRIP]: [IDLE, []], [DRAG]: [IDLE, []], [LONG]: [IDLE, []] },
  pointerCanceled: { [PRESS]: [IDLE, []], [GRIP]: [IDLE, []], [DRAG]: [IDLE, []], [LONG]: [IDLE, []] },
  displayHidden: {
    [IDLE]: [END, []],
    [PRESS]: [END, ["release"]],
    [GRIP]: [END, ["release"]],
    [DRAG]: [END, ["release"]],
    [LONG]: [END, ["release"]],
  },
};

// Summary: The table shall name, per event, the action that reads the layout or calls out of the class.
const ACTIONS_THAT_CAN_THROW: Record<string, string> = {
  disabledButtonPressed: "rememberOffset",
  gripPressed: "rememberOffset",
  gapPressed: "rememberOffset",
  pointerMoved: "movePaletteClamped",
  longPressElapsed: "requestMinimizeToggle",
  gripDoubleClicked: "requestMinimizeToggle",
  pointerLeftPressedButton: "rememberOffset",
  pointerReleasedInsideButton: "runButtonCommand",
};

let palette: EditPalette;
let host: { turn: EventTurn; runCommand: Mock };
let layout: ReturnType<typeof fakePaletteLayout>;
let root: HTMLElement;
let formatMenu: HTMLElement;

beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1024 });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: 768 });
  layout = fakePaletteLayout();
  host = { turn: new EventTurn(), runCommand: vi.fn() };
  palette = inTurn(new EditPalette(host), host.turn);
  ({ root, formatMenu } = paletteElements());
});

afterEach(() => {
  palette.hide();
  removePaletteElements();
  layout.restore();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const el = {
  enabled: () => root.querySelector("#paletteTable"),
  disabled: () => root.querySelector("#paletteBold"),
  grip: () => root.querySelector(".edit-palette-grip"),
  popoverEnabled: () => formatMenu.querySelector("#paletteLinkPaste"),
  popoverDisabled: () => formatMenu.querySelector("#paletteColorRed"),
};
const gapOf = (container: HTMLElement, dx: number, dy: number) => ({ x: positionOf(container).left + dx, y: positionOf(container).top + dy });

/** Summary: The function shall show the palette, open the format popover and go into the state with a palette button or a popover button. */
function inState(state: string, { popoverButton = false } = {}) {
  palette.show();
  // Why: Table, Format and Paste link are enabled, and Bold and the colors disabled.
  palette.setButtonStates({ insertTable: true, format: true, linkPaste: true });
  const f = root.querySelector("#paletteFormat") as HTMLElement;
  const fc = centerOf(f);
  pointer(f, "pointerdown", { x: fc.x, y: fc.y });
  pointer(f, "pointerup", { x: fc.x, y: fc.y });
  expect(formatMenu.hidden).toBe(false);
  const b = (popoverButton ? el.popoverEnabled() : el.enabled()) as HTMLElement;
  const c = centerOf(b);
  const g = centerOf(el.grip() as HTMLElement);
  if (state === PRESS) pointer(b, "pointerdown", { x: c.x, y: c.y });
  if (state === GRIP || state === DRAG || state === LONG) pointer(el.grip() as HTMLElement, "pointerdown", { x: g.x, y: g.y });
  if (state === DRAG) pointer(el.grip() as HTMLElement, "pointermove", { x: g.x - 40, y: g.y });
  if (state === LONG) vi.advanceTimersByTime(CONFIG.edit.paletteLongPressMs);
  host.runCommand.mockClear();
  layout.capture.mockClear();
  layout.release.mockClear();
  return { b, c, g };
}

const downAt = (target: HTMLElement, x: number, y: number, pointerId: number) => () => pointer(target, "pointerdown", { x, y, pointerId });

/** Summary: The function shall press and release the grip without moving (a tap), as the given pointer type. */
function tapGrip(pointerType = "mouse") {
  const g = centerOf(el.grip() as HTMLElement);
  pointer(el.grip() as HTMLElement, "pointerdown", { x: g.x, y: g.y, pointerType });
  pointer(el.grip() as HTMLElement, "pointerup", { x: g.x, y: g.y, pointerType });
}

function dblclick(target: Element) {
  target.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, detail: 2 }));
}

/** Why: The DOM stimulus of an event in a state is null when dispatch() is used. */
function stimulus(event: string, state: string, { b, c, g }: ReturnType<typeof inState>) {
  const id = state === IDLE ? 1 : 2; // Why: This is a second pointer while a gesture runs.
  const at = (fn: () => Element) => {
    const e = fn() as HTMLElement;
    const p = centerOf(e);
    return downAt(e, p.x, p.y, id);
  };
  switch (event) {
    case "enabledButtonPressed":
      return at(el.enabled as () => Element);
    case "disabledButtonPressed":
      return at(el.disabled as () => Element);
    case "disabledPopoverButtonPressed":
      return at(el.popoverDisabled as () => Element);
    case "gripPressed":
      return at(el.grip as () => Element);
    case "gapPressed": {
      const p = gapOf(root, 228, 76);
      return downAt(root, p.x, p.y, id);
    }
    case "pointerPressedOutsidePalette":
      return downAt(document.body, 5, 5, id);
    case "popoverGapPressed": {
      const p = gapOf(formatMenu, 190, 140);
      return downAt(formatMenu, p.x, p.y, id);
    }
    case "pointerMoved":
      if (state === IDLE) return () => pointer(document.body, "pointermove", { x: 100, y: 100 });
      if (state === PRESS) return () => pointer(b, "pointermove", { x: c.x + 5, y: c.y + 5 });
      if (state === GRIP) return () => pointer(el.grip() as HTMLElement, "pointermove", { x: g.x - T - 10, y: g.y });
      return () => pointer(el.grip() as HTMLElement, "pointermove", { x: g.x - 100, y: g.y - 50 });
    case "longPressElapsed":
      return state === GRIP ? () => vi.advanceTimersByTime(CONFIG.edit.paletteLongPressMs) : null;
    case "gripDoubleClicked":
      // Why: In idle the guard is made true by two mouse taps on the grip first; in the other states the dblclick comes during a press, so nothing changes.
      if (state !== IDLE) return () => dblclick(el.grip() as HTMLElement);
      return () => {
        tapGrip();
        tapGrip();
        layout.capture.mockClear();
        dblclick(el.grip() as HTMLElement);
      };
    case "pointerLeftPressedButton":
      return state === PRESS ? () => pointer(b, "pointermove", { x: c.x - 40, y: c.y }) : null;
    case "pointerReleasedInsideButton":
      return state === PRESS ? () => pointer(b, "pointerup", { x: c.x, y: c.y }) : null;
    case "pointerReleased":
      if (state === IDLE) return null;
      return () => pointer(document.body, "pointerup", { x: c.x - 40, y: c.y });
    case "pointerCanceled":
      return () => pointer(document.body, "pointercancel", { x: c.x, y: c.y });
    case "displayHidden":
      return () => palette.hide();
    default:
      return null;
  }
}

function effectsOf(before: DOMRect, wasMinimized: boolean) {
  const effects = [];
  if (layout.capture.mock.calls.length) effects.push("capture");
  if (layout.release.mock.calls.length) effects.push("release");
  if (host.runCommand.mock.calls.length) effects.push("runCommand");
  if (palette.isShown()) {
    // Why: The grip is checked, not the palette, as keepGripPosition (11-f) may shift the palette so that the grip stays where it is.
    const after = (el.grip() as Element).getBoundingClientRect();
    if (after.left !== before.left || after.top !== before.top) effects.push("moved");
  }
  if (vi.getTimerCount() > 0) effects.push("timer");
  if (palette.isShown() && palette.isMinimized() !== wasMinimized) effects.push("minimized");
  return effects.sort();
}

function observedState() {
  if (!palette.isShown()) return END;
  return palette._currentPaletteGestureState;
}

const CELLS = Object.entries(TABLE).flatMap(([event, row]) => STATES.map((state): [event: string, state: string, cell: ExpectedCell | null] => [event, state, row[state] ?? null]));

describe("AT-PSM 11-d palette gesture state machine: 15 events x 5 states", () => {
  it("should cover 75 cells", () => {
    expect(CELLS).toHaveLength(75);
  });

  it.each(CELLS)("should follow the table cell for %s in %s", (event, state, cell) => {
    const ctx = inState(state);
    const before = (el.grip() as Element).getBoundingClientRect();
    const wasMinimized = palette.isMinimized();
    const timerBefore = vi.getTimerCount();
    const act = stimulus(event, state, ctx);
    if (act) act();
    else palette.dispatch(event, { x: 0, y: 0 });
    const effects = effectsOf(before, wasMinimized).filter((e) => e !== "timer" || vi.getTimerCount() !== timerBefore);
    if (cell === null) {
      expect(effects).toEqual([]);
      expect(observedState()).toBe(state);
      return;
    }
    const [next, expected] = cell;
    expect(effects).toEqual([...expected].sort());
    expect(observedState()).toBe(next);
  });
});

describe("AT-PSM guards and the popover variant", () => {
  it("should stay, not move and keep the timer running on pressingGrip x pointerMoved [hasMovedBeyondThreshold] false", () => {
    const { g } = inState(GRIP);
    const before = positionOf(root);
    pointer(el.grip() as HTMLElement, "pointermove", { x: g.x - T, y: g.y });
    expect(observedState()).toBe(GRIP);
    expect(positionOf(root)).toEqual(before);
    expect(vi.getTimerCount()).toBe(1);
  });

  it("should cancel the long press timer on pressingGrip x pointerMoved beyond (cancelLongPressTimer)", () => {
    const { g } = inState(GRIP);
    pointer(el.grip() as HTMLElement, "pointermove", { x: g.x - T - 1, y: g.y });
    expect(observedState()).toBe(DRAG);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("should go to idle with releasePointer and no move on pressingButton (popover button) x pointerLeftPressedButton [else]", () => {
    const { b, c } = inState(PRESS, { popoverButton: true });
    const before = positionOf(root);
    pointer(b as HTMLElement, "pointermove", { x: c.x - 40, y: c.y });
    expect(observedState()).toBe(IDLE);
    expect(layout.release).toHaveBeenCalledTimes(1);
    pointer(b as HTMLElement, "pointermove", { x: c.x - 100, y: c.y - 50 });
    expect(positionOf(root)).toEqual(before);
    pointer(b as HTMLElement, "pointerup", { x: c.x, y: c.y });
    expect(host.runCommand).not.toHaveBeenCalled();
  });

  it("should run the item on pressingButton (popover button) x pointerReleasedInsideButton (11-f popoverItemRun)", () => {
    const { b, c } = inState(PRESS, { popoverButton: true });
    pointer(b as HTMLElement, "pointerup", { x: c.x, y: c.y });
    expect(observedState()).toBe(IDLE);
    expect(host.runCommand).toHaveBeenCalledWith("linkPaste", undefined);
    expect(formatMenu.hidden).toBe(true);
  });

  it("should cancel the long press timer on pressingGrip x displayHidden", () => {
    inState(GRIP);
    palette.hide();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("AT-PSM-11 grip double click and double tap (INV-68, PD1-PD3)", () => {
  const D = CONFIG.edit.paletteDoubleTapMs;

  beforeEach(() => {
    palette.show();
    host.runCommand.mockClear();
  });

  it("should toggle on two mouse taps and the browser's dblclick, and restore on the second double click", () => {
    tapGrip();
    tapGrip();
    expect(palette.isMinimized()).toBe(false); // Why: A mouse waits for the dblclick.
    dblclick(el.grip() as HTMLElement);
    expect(palette.isMinimized()).toBe(true);
    expect(observedState()).toBe(IDLE);
    tapGrip();
    tapGrip();
    dblclick(el.grip() as HTMLElement);
    expect(palette.isMinimized()).toBe(false);
    expect(host.runCommand).not.toHaveBeenCalled();
  });

  it("should do nothing on a mouse dblclick after one tap, after a drag, or after a long press", () => {
    tapGrip();
    dblclick(el.grip() as HTMLElement);
    expect(palette.isMinimized()).toBe(false);

    const g = centerOf(el.grip() as HTMLElement);
    pointer(el.grip() as HTMLElement, "pointerdown", { x: g.x, y: g.y });
    pointer(el.grip() as HTMLElement, "pointermove", { x: g.x - T - 10, y: g.y });
    pointer(el.grip() as HTMLElement, "pointerup", { x: g.x - T - 10, y: g.y });
    tapGrip();
    dblclick(el.grip() as HTMLElement);
    expect(palette.isMinimized()).toBe(false);

    const h = centerOf(el.grip() as HTMLElement);
    pointer(el.grip() as HTMLElement, "pointerdown", { x: h.x, y: h.y });
    vi.advanceTimersByTime(CONFIG.edit.paletteLongPressMs);
    expect(palette.isMinimized()).toBe(true); // Why: This is the long press itself.
    pointer(el.grip() as HTMLElement, "pointerup", { x: h.x, y: h.y });
    tapGrip();
    dblclick(el.grip() as HTMLElement);
    expect(palette.isMinimized()).toBe(true);
  });

  it("should cancel the mouse pair on a press on a palette button or the gap between the taps", () => {
    palette.setButtonStates({ insertTable: true });
    tapGrip();
    const b = el.enabled() as HTMLElement;
    const c = centerOf(b);
    pointer(b, "pointerdown", { x: c.x, y: c.y });
    pointer(b, "pointerup", { x: c.x, y: c.y });
    tapGrip();
    dblclick(el.grip() as HTMLElement);
    expect(palette.isMinimized()).toBe(false);

    tapGrip();
    const p = gapOf(root, 228, 76);
    pointer(root, "pointerdown", { x: p.x, y: p.y });
    pointer(root, "pointerup", { x: p.x, y: p.y });
    tapGrip();
    dblclick(el.grip() as HTMLElement);
    expect(palette.isMinimized()).toBe(false);
  });

  it.each(["touch", "pen"])("should toggle on release for the second %s tap within paletteDoubleTapMs", (type) => {
    tapGrip(type);
    expect(palette.isMinimized()).toBe(false);
    vi.advanceTimersByTime(D);
    tapGrip(type);
    expect(palette.isMinimized()).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    // Why: The browser may also send a dblclick for the double tap, and that makes no second toggle.
    dblclick(el.grip() as HTMLElement);
    expect(palette.isMinimized()).toBe(true);
    // Why: A third quick tap starts a new pair.
    tapGrip(type);
    expect(palette.isMinimized()).toBe(true);
    tapGrip(type);
    expect(palette.isMinimized()).toBe(false);
  });

  it.each(["touch", "pen"])("should do nothing for %s taps further apart than paletteDoubleTapMs", (type) => {
    tapGrip(type);
    vi.advanceTimersByTime(D + 1);
    tapGrip(type);
    expect(palette.isMinimized()).toBe(false);
  });

  it("should cancel the touch pair on a long press, a drag, a cancel or another pointer type between the taps", () => {
    const g = centerOf(el.grip() as HTMLElement);
    tapGrip("touch");
    pointer(el.grip() as HTMLElement, "pointerdown", { x: g.x, y: g.y, pointerType: "touch" });
    pointer(el.grip() as HTMLElement, "pointercancel", { x: g.x, y: g.y, pointerType: "touch" });
    tapGrip("touch");
    expect(palette.isMinimized()).toBe(false);

    vi.advanceTimersByTime(D + 1);
    tapGrip("touch");
    tapGrip("mouse");
    tapGrip("touch");
    expect(palette.isMinimized()).toBe(false);

    vi.advanceTimersByTime(D + 1);
    tapGrip("touch");
    pointer(el.grip() as HTMLElement, "pointerdown", { x: g.x, y: g.y, pointerType: "touch" });
    pointer(el.grip() as HTMLElement, "pointermove", { x: g.x - T - 10, y: g.y, pointerType: "touch" });
    pointer(el.grip() as HTMLElement, "pointerup", { x: g.x - T - 10, y: g.y, pointerType: "touch" });
    tapGrip("touch");
    expect(palette.isMinimized()).toBe(false);

    vi.advanceTimersByTime(D + 1);
    tapGrip("touch");
    const held = centerOf(el.grip() as HTMLElement);
    pointer(el.grip() as HTMLElement, "pointerdown", { x: held.x, y: held.y, pointerType: "touch" });
    // Why: The time of a long press is that of a double tap, so the tap before it would still be quick enough for a pair.
    expect(CONFIG.edit.paletteLongPressMs).toBeLessThanOrEqual(D);
    vi.advanceTimersByTime(CONFIG.edit.paletteLongPressMs);
    pointer(el.grip() as HTMLElement, "pointerup", { x: held.x, y: held.y, pointerType: "touch" });
    expect(palette.isMinimized()).toBe(true);
    tapGrip("touch");
    expect(palette.isMinimized()).toBe(true);
  });

  // Why: Only two presses in a row on the grip count, and a press anywhere else in between breaks the pair (owner rulings PD1, PD2 and the coordinator's ruling Q1, 2026-10-29).
  const openFormat = () => {
    palette.setButtonStates({ format: true, linkPaste: true });
    const f = root.querySelector("#paletteFormat") as HTMLElement;
    const fc = centerOf(f);
    pointer(f, "pointerdown", { x: fc.x, y: fc.y });
    pointer(f, "pointerup", { x: fc.x, y: fc.y });
    expect(formatMenu.hidden).toBe(false);
  };
  const pressAt = (target: HTMLElement, p: { x: number; y: number }, pointerType: string) => {
    pointer(target, "pointerdown", { x: p.x, y: p.y, pointerType });
    pointer(target, "pointerup", { x: p.x, y: p.y, pointerType });
  };
  const popoverGap = () => gapOf(formatMenu, 190, 140);
  const BETWEEN: [name: string, press: () => void][] = [
    ["the popover's gap", () => pressAt(formatMenu, popoverGap(), "touch")],
    ["a disabled popover button", () => pressAt(el.popoverDisabled() as HTMLElement, centerOf(el.popoverDisabled() as HTMLElement), "touch")],
    ["an enabled popover button", () => pressAt(el.popoverEnabled() as HTMLElement, centerOf(el.popoverEnabled() as HTMLElement), "touch")],
    ["outside the palette", () => pressAt(document.body, { x: 5, y: 5 }, "touch")],
  ];

  it.each(BETWEEN)("should break the pair on a touch press on %s between two grip taps", (_name, pressBetween) => {
    openFormat();
    tapGrip("touch");
    pressBetween();
    tapGrip("touch");
    expect(palette.isMinimized()).toBe(false);
    expect(observedState()).toBe(IDLE);
  });

  it("should still toggle on two more touch grip taps after a broken pair", () => {
    tapGrip("touch");
    pressAt(document.body, { x: 5, y: 5 }, "touch");
    tapGrip("touch");
    expect(palette.isMinimized()).toBe(false);
    tapGrip("touch");
    expect(palette.isMinimized()).toBe(true);
  });

  it("should break the pair on a mouse press outside the palette between the clicks", () => {
    tapGrip();
    pressAt(document.body, { x: 5, y: 5 }, "mouse");
    tapGrip();
    dblclick(el.grip() as HTMLElement);
    expect(palette.isMinimized()).toBe(false);
  });

  it("should cancel the pair when the palette is hidden between the touch taps", () => {
    tapGrip("touch");
    palette.hide();
    palette.show();
    tapGrip("touch");
    expect(palette.isMinimized()).toBe(false);
  });

  it("should take in isQuickSecondGripTap the same touch / pen type with 0..paletteDoubleTapMs between the presses, and never a mouse", () => {
    const tap = (pointerType: string, time: number) => ({ pointerType, time });
    expect(isQuickSecondGripTap(null, tap("touch", 0))).toBe(false);
    expect(isQuickSecondGripTap(tap("touch", 100), tap("touch", 100))).toBe(true);
    expect(isQuickSecondGripTap(tap("touch", 100), tap("touch", 100 + D))).toBe(true);
    expect(isQuickSecondGripTap(tap("touch", 100), tap("touch", 101 + D))).toBe(false);
    expect(isQuickSecondGripTap(tap("touch", 100), tap("touch", 99))).toBe(false);
    expect(isQuickSecondGripTap(tap("pen", 0), tap("pen", 10))).toBe(true);
    expect(isQuickSecondGripTap(tap("pen", 0), tap("touch", 10))).toBe(false);
    expect(isQuickSecondGripTap(tap("mouse", 0), tap("mouse", 10))).toBe(false);
    expect(isQuickSecondGripTap(tap("touch", 0), tap("touch", 50), { paletteDoubleTapMs: 40 })).toBe(false);
  });
});

describe("AT-PSM-12 an action that throws ends the gesture (RVF-72)", () => {
  /** Summary: The function shall press the Table button with a finger of its own, and lift it. */
  const touchTable = (pointerId: number) => {
    const button = document.getElementById("paletteTable") as HTMLElement;
    const { x, y } = centerOf(button);
    pointer(button, "pointerdown", { x, y, pointerId, pointerType: "touch" });
    pointer(button, "pointerup", { x, y, pointerId, pointerType: "touch" });
  };

  beforeEach(() => {
    palette.show();
    palette.setButtonStates({ insertTable: true });
    host.runCommand.mockClear();
  });

  it("should let the error of a command reach the browser, and run the command of the next touch", () => {
    const errors: string[] = [];
    const onError = (e: ErrorEvent) => {
      errors.push(e.error.message);
      e.preventDefault();
    };
    window.addEventListener("error", onError);
    host.runCommand.mockImplementationOnce(() => {
      throw new Error("insert failed");
    });
    touchTable(11);
    window.removeEventListener("error", onError);
    expect(errors).toEqual(["insert failed"]);
    expect(observedState()).toBe(IDLE);
    touchTable(12);
    expect(host.runCommand).toHaveBeenCalledTimes(2);
    expect(observedState()).toBe(IDLE);
  });

  it.each(CELLS.flatMap(([event, state, cell]) => (cell && ACTIONS_THAT_CAN_THROW[event] ? [[event, state] as const] : [])))("should leave idle with no gesture and no timer on a throw for %s in %s", (event, state) => {
    inState(state);
    vi.spyOn(palette, "_runGestureAction").mockImplementation((action) => {
      if (action === "cancelLongPressTimer") clearTimeout(palette._longPressTimer);
      if (action === ACTIONS_THAT_CAN_THROW[event]) throw new Error("action failed");
    });
    vi.spyOn(palette, "_isGestureGuardTrue").mockReturnValue(true);
    if (event === "longPressElapsed") vi.clearAllTimers(); // Why: The event comes from the timer, which has fired by then.
    expect(() => palette.dispatch(event, { x: 0, y: 0 })).toThrow("action failed");
    expect(palette._currentPaletteGestureState).toBe(IDLE);
    expect(palette._gesture).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("AT-PSM-10 the paletteGestureStateMachine definition matches the spec", () => {
  it("should have the same events and the same next state in all cells", () => {
    expect(Object.keys(paletteGestureStateMachine).sort()).toEqual(Object.keys(TABLE).sort());
    for (const [event, row] of Object.entries(TABLE)) {
      for (const state of STATES) {
        const def = paletteGestureStateMachine[event][state];
        if (!row[state]) expect(def, `${event} x ${state}`).toBeNull();
        else {
          const first: Transition = Array.isArray(def) ? def[0] : def;
          expect(first.to, `${event} x ${state}`).toBe(row[state][0]);
        }
      }
    }
  });

  it("should list the actions and guards of the spec table", () => {
    const act = (event: string, state: string) => paletteGestureStateMachine[event][state] as Transition;
    expect(act("enabledButtonPressed", IDLE).actions).toEqual(["forgetGripTap", "capturePointer"]);
    expect(act("disabledButtonPressed", IDLE).actions).toEqual(["forgetGripTap", "capturePointer", "rememberOffset"]);
    expect(act("gripPressed", IDLE).actions).toEqual(["capturePointer", "rememberOffset", "startLongPressTimer"]);
    for (const event of ["disabledPopoverButtonPressed", "popoverGapPressed", "pointerPressedOutsidePalette"]) {
      expect(act(event, IDLE)).toMatchObject({ to: IDLE, actions: ["forgetGripTap"] });
      for (const state of [PRESS, GRIP, DRAG, LONG]) expect(act(event, state), `${event} x ${state}`).toBeNull();
    }
    expect(act("gapPressed", IDLE).actions).toEqual(["forgetGripTap", "capturePointer", "rememberOffset"]);
    expect(act("pointerMoved", GRIP)).toMatchObject({
      guard: "hasMovedBeyondThreshold",
      actions: ["cancelLongPressTimer", "forgetGripTap", "movePaletteClamped"],
    });
    expect(act("pointerMoved", DRAG).actions).toEqual(["movePaletteClamped"]);
    expect(act("longPressElapsed", GRIP).actions).toEqual(["forgetGripTap", "requestMinimizeToggle"]);
    expect(act("gripDoubleClicked", IDLE)).toMatchObject({
      to: IDLE,
      guard: "isSecondMouseGripTap",
      actions: ["forgetGripTap", "requestMinimizeToggle"],
    });
    const left = act("pointerLeftPressedButton", PRESS) as unknown as Transition[];
    expect(left).toHaveLength(2);
    expect(left[0]).toMatchObject({ to: DRAG, guard: "isPaletteButton", actions: ["rememberOffset"] });
    expect(left[1]).toMatchObject({ to: IDLE, actions: ["releasePointer"] });
    expect(left[1].guard).toBeUndefined();
    expect(act("pointerReleasedInsideButton", PRESS).actions).toEqual(["runButtonCommand"]);
    for (const event of ["pointerReleased", "pointerCanceled"]) {
      expect(act(event, PRESS).actions).toEqual([]);
      expect(act(event, DRAG).actions).toEqual([]);
      expect(act(event, LONG).actions).toEqual([]);
    }
    const released = act("pointerReleased", GRIP) as unknown as Transition[];
    expect(released).toHaveLength(2);
    expect(released[0]).toMatchObject({
      to: IDLE,
      guard: "isQuickSecondGripTap",
      actions: ["cancelLongPressTimer", "forgetGripTap", "requestMinimizeToggle"],
    });
    expect(released[1]).toMatchObject({ to: IDLE, actions: ["cancelLongPressTimer", "rememberGripTap"] });
    expect(released[1].guard).toBeUndefined();
    expect(act("pointerCanceled", GRIP).actions).toEqual(["cancelLongPressTimer", "forgetGripTap"]);
    expect(act("displayHidden", IDLE).actions).toEqual(["forgetGripTap", "releaseListeners"]);
    expect(act("displayHidden", PRESS).actions).toEqual(["forgetGripTap", "releasePointer", "releaseListeners"]);
    expect(act("displayHidden", GRIP).actions).toEqual(["cancelLongPressTimer", "forgetGripTap", "releasePointer", "releaseListeners"]);
    expect(act("displayHidden", DRAG).actions).toEqual(["forgetGripTap", "releasePointer", "releaseListeners"]);
    expect(act("displayHidden", LONG).actions).toEqual(["forgetGripTap", "releasePointer", "releaseListeners"]);
  });

  it("11-b: should show in the spec diagram exactly the transitions of the table", () => {
    expect(diagramTransitions("11-d")).toEqual(tableTransitions(paletteGestureStateMachine));
  });
});
