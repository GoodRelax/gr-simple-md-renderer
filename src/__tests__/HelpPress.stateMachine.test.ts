import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import EventTurn from "../js/classes/EventTurn.ts";
import HelpPress, { helpPressStateMachine } from "../js/classes/HelpPress.ts";
import ModalController from "../js/classes/ModalController.ts";
import { CONFIG } from "../js/config.ts";
import { diagramTransitions, tableTransitions } from "./helpers/specDiagram.ts";
import { readOriginal } from "../../tools/specTables.mjs";
import type { MachineTransition, StateMachine } from "../../tools/specTables.mjs";

// Spec: 11-n, SC-16, SC-17, AT-HPM.
// Summary: The tests shall reach every cell of the 7 x 3 table of the original (spec/data/state-machines.json) through the events of the browser on [?], and judge what opens, the timers and the click.

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const original = (readOriginal(root, "states").doc.stateMachines as StateMachine[]).find((m) => m.name === "helpPressStateMachine") as StateMachine;
/** Summary: The type shall be a cell of the table; a pair that the original leaves unhandled stays in its state and does nothing. */
type Cell = { trigger: string; source: string; target: string; effect: string[] };
const CELLS: Cell[] = [
  ...original.transitions.filter((t: MachineTransition) => t.source !== "initial").map(({ trigger, source, target, effect = [] }) => ({ trigger, source, target, effect })),
  ...(original.unhandled ?? []).map(({ trigger, source }) => ({ trigger, source, target: source, effect: [] })),
];

let button: HTMLButtonElement;
let helpPress: HelpPress;
let opened: string[];
let outerClicks: number;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const outer = document.createElement("div");
  outer.innerHTML = '<button></button><div id="helpModal"></div><div id="promptModal"></div>';
  document.body.append(outer);
  button = outer.querySelector("button") as HTMLButtonElement;
  opened = [];
  outerClicks = 0;
  outer.addEventListener("click", () => outerClicks++);
  vi.spyOn(ModalController, "show").mockImplementation((modal, opener) => {
    expect(opener).toBe(button);
    opened.push(modal.id);
  });
  helpPress = new HelpPress(button, outer.querySelector("#helpModal") as HTMLElement, outer.querySelector("#promptModal") as HTMLElement, new EventTurn());
  helpPress.listen();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.body.replaceChildren();
});

const send = (type: string, init: MouseEventInit = {}) => {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, ...init });
  button.dispatchEvent(event);
  return event;
};
/** Summary: The function shall send the click of a mouse, which has a click count; without one the click is of a key. */
const clickByMouse = () => send("click", { detail: 1 });
const waitLongPress = () => void vi.advanceTimersByTime(CONFIG.ui.longPressDuration);

const REACH: Record<string, () => void> = {
  released: () => {},
  pressing: () => void send("touchstart"),
  promptOpened: () => {
    send("touchstart");
    waitLongPress();
  },
};

/** Summary: Each row shall bring its event about in the ways of the browser. */
const WAYS: [trigger: string, way: string, act: () => Event | void][] = [
  ["pressStarted", "mousedown", () => send("mousedown")],
  ["pressStarted", "touchstart", () => send("touchstart")],
  // Why: The timer runs in pressing only, so the test sends the event by hand to the other states.
  ["longPressElapsed", "the event", () => helpPress.turn.run(() => helpPress._events.post("longPressElapsed"))],
  ["pointerReleased", "mouseup", () => send("mouseup")],
  ["pointerReleased", "mouseleave", () => send("mouseleave")],
  ["touchReleased", "touchend", () => send("touchend")],
  ["touchCanceled", "touchcancel", () => send("touchcancel")],
  ["pointerClicked", "the click of a mouse", clickByMouse],
  ["keyClicked", "the click of a key", () => send("click")],
];

describe("AT-HPM 11-n the press of [?]", () => {
  it("AT-HPM-01a should show exactly the transitions of the table in the spec diagram", () => {
    expect(diagramTransitions("11-n")).toEqual(tableTransitions(helpPressStateMachine));
  });

  it("AT-HPM-01b should cover 7 events x 3 states in the original, with a way below for each event", () => {
    expect(new Set(CELLS.map((c) => `${c.trigger} x ${c.source}`)).size).toBe(21);
    expect(CELLS).toHaveLength(21);
    expect(new Set(WAYS.map(([trigger]) => trigger))).toEqual(new Set(CELLS.map((c) => c.trigger)));
  });

  it.each(WAYS.flatMap(([trigger, way, act]) => CELLS.filter((c) => c.trigger === trigger).map((c): [string, string, () => Event | void, Cell] => [way, c.source, act, c])))(
    "AT-HPM-01c should follow the original for %s in %s",
    (_way, source, act, { trigger, target, effect }) => {
      REACH[source]();
      expect([helpPress._currentHelpPressState, vi.getTimerCount()]).toEqual([source, source === "pressing" ? 1 : 0]);
      opened.length = 0;

      const event = act();

      expect(helpPress._currentHelpPressState).toBe(target);
      expect(opened).toEqual([...(effect.includes("openHelp") ? ["helpModal"] : []), ...(effect.includes("openPrompt") ? ["promptModal"] : [])]);
      if (trigger.endsWith("Clicked")) {
        expect((event as Event).defaultPrevented).toBe(effect.includes("stopClick"));
        expect(outerClicks).toBe(effect.includes("stopClick") ? 0 : 1);
      }
      if (trigger === "touchReleased") expect((event as Event).defaultPrevented).toBe(true);
      if (trigger !== "longPressElapsed") expect(vi.getTimerCount()).toBe(target === "pressing" ? 1 : 0); // Why: Only the browser's own timer empties itself.
    },
  );

  it("AT-HPM-02 should start nothing for a press of another mouse button", () => {
    send("mousedown", { button: 2 });
    waitLongPress();
    expect(opened).toEqual([]);
  });

  it("AT-HPM-03 should open the prompt at the long press time of a mouse press, and open the help at the next click, not at the click of that press", () => {
    send("mousedown");
    vi.advanceTimersByTime(CONFIG.ui.longPressDuration - 1);
    expect(opened).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(opened).toEqual(["promptModal"]);
    send("mouseup");
    clickByMouse();
    expect(opened).toEqual(["promptModal"]);
    clickByMouse();
    expect(opened).toEqual(["promptModal", "helpModal"]);
  });

  it("AT-HPM-04 should count the long press from the last of two fingers, and open one window only, also when both leave", () => {
    send("touchstart");
    vi.advanceTimersByTime(CONFIG.ui.longPressDuration - 1);
    send("touchstart");
    vi.advanceTimersByTime(CONFIG.ui.longPressDuration - 1);
    expect(opened).toEqual([]);
    send("touchend");
    send("touchend");
    waitLongPress();
    expect(opened).toEqual(["helpModal"]);
  });

  it("AT-HPM-08 should not cancel the lift of a finger that scrolls the page, for which the browser writes an error", () => {
    const cancel = vi.spyOn(Event.prototype, "preventDefault");
    send("touchstart");
    send("touchend", { cancelable: false });
    expect(cancel).not.toHaveBeenCalled();
    send("touchstart");
    send("touchend");
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("AT-HPM-05 should open nothing after the browser took the press away (touchcancel), and work at the next press", () => {
    send("touchstart");
    send("touchcancel");
    waitLongPress();
    expect(opened).toEqual([]);
    send("touchstart");
    send("touchend");
    expect(opened).toEqual(["helpModal"]);
  });

  it.each([
    ["off the button", { clientX: 10, clientY: 41 }, []],
    ["inside the button, while a second finger moves elsewhere", { clientX: 40, clientY: 40 }, ["promptModal"]],
  ])("AT-HPM-07 should open the prompt of a long touch only while the finger is on the button: a move %s", (_where, touch, expected) => {
    const elsewhere = { clientX: 300, clientY: 300 };
    vi.spyOn(button, "getBoundingClientRect").mockReturnValue({ left: 0, right: 40, top: 0, bottom: 40 } as DOMRect);
    send("touchstart");
    button.dispatchEvent(Object.assign(new Event("touchmove", { bubbles: true }), { targetTouches: [touch], changedTouches: [elsewhere, touch] }));
    waitLongPress();
    send("touchend");
    expect(opened).toEqual(expected);
  });

  it("AT-HPM-06 should open the help alone at Enter while [?] is held, and at the first Enter after the prompt of a long press", () => {
    send("mousedown");
    send("click");
    waitLongPress();
    expect(opened).toEqual(["helpModal"]);
    send("mousedown");
    waitLongPress();
    send("click");
    expect(opened).toEqual(["helpModal", "promptModal", "helpModal"]);
  });
});
