import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import HelpPress, { helpPressStateMachine } from "../js/classes/HelpPress.ts";
import ModalController from "../js/classes/ModalController.ts";
import { CONFIG } from "../js/config.ts";
import { diagramTransitions, tableTransitions } from "./helpers/specDiagram.ts";
import { readOriginal } from "../../tools/specTables.mjs";
import type { MachineTransition, StateMachine } from "../../tools/specTables.mjs";

// Spec: 11-n, SC-16, SC-17, AT-HPM.
// Summary: The tests shall reach every cell of the 5 x 3 table of the original (spec/data/state-machines.json) through the events of the browser on [?], and judge what opens, the timers and the click.

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const original = (readOriginal(root, "states").doc.stateMachines as StateMachine[]).find((m) => m.name === "helpPressStateMachine") as StateMachine;
const CELLS = original.transitions.filter((t: MachineTransition) => t.source !== "initial");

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
  helpPress = new HelpPress(button, outer.querySelector("#helpModal") as HTMLElement, outer.querySelector("#promptModal") as HTMLElement);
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
const waitLongPress = () => void vi.advanceTimersByTime(CONFIG.ui.longPressDuration);

const REACH: Record<string, () => void> = {
  released: () => {},
  pressing: () => void send("touchstart"),
  promptOpened: () => {
    send("touchstart");
    waitLongPress();
  },
};

/**
 * Summary: Each function shall bring its state about with one timer still running.
 * Why: The second press takes the number of the first timer over, so nothing stops the first one.
 */
const REACH_WITH_TIMER: Record<string, () => void> = {
  released: () => ["touchstart", "touchstart", "mouseleave"].forEach((type) => send(type)),
  pressing: REACH.pressing,
  promptOpened: () => {
    send("touchstart");
    vi.advanceTimersByTime(1);
    send("touchstart");
    vi.advanceTimersByTime(CONFIG.ui.longPressDuration - 1);
  },
};

/** Summary: Each row shall bring its event about in the ways of the browser. */
const WAYS: [trigger: string, way: string, act: () => Event | void][] = [
  ["pressStarted", "mousedown", () => send("mousedown")],
  ["pressStarted", "touchstart", () => send("touchstart")],
  ["longPressElapsed", "the timer", waitLongPress],
  ["pointerReleased", "mouseup", () => send("mouseup")],
  ["pointerReleased", "mouseleave", () => send("mouseleave")],
  ["touchReleased", "touchend", () => send("touchend")],
  ["clicked", "click", () => send("click")],
];

describe("AT-HPM 11-n the press of [?]", () => {
  it("AT-HPM-01a should show exactly the transitions of the table in the spec diagram", () => {
    expect(diagramTransitions("11-n")).toEqual(tableTransitions(helpPressStateMachine));
  });

  it("AT-HPM-01b should cover 5 events x 3 states in the original, with a way below for each event", () => {
    expect(new Set(CELLS.map((c) => `${c.trigger} x ${c.source}`)).size).toBe(15);
    expect(original.unhandled ?? []).toEqual([]);
    expect(new Set(WAYS.map(([trigger]) => trigger))).toEqual(new Set(CELLS.map((c) => c.trigger)));
  });

  it.each(WAYS.flatMap(([trigger, way, act]) => CELLS.filter((c) => c.trigger === trigger).map((c): [string, string, () => Event | void, MachineTransition] => [way, c.source, act, c])))(
    "AT-HPM-01c should follow the original for %s in %s",
    (_way, source, act, { trigger, target, effect = [] }) => {
      (trigger === "longPressElapsed" ? REACH_WITH_TIMER : REACH)[source]();
      expect(helpPress._currentHelpPressState).toBe(source);
      opened.length = 0;
      const timers = vi.getTimerCount();

      const event = act();

      expect(helpPress._currentHelpPressState).toBe(target);
      expect(opened).toEqual([...(effect.includes("openHelp") ? ["helpModal"] : []), ...(effect.includes("openPrompt") ? ["promptModal"] : [])]);
      if (effect.includes("startLongPressTimer")) expect(vi.getTimerCount()).toBe(timers + 1);
      if (effect.includes("stopLongPressTimer")) expect(vi.getTimerCount()).toBe(0);
      if (trigger === "clicked") {
        expect((event as Event).defaultPrevented).toBe(effect.includes("stopClick"));
        expect(outerClicks).toBe(effect.includes("stopClick") ? 0 : 1);
      }
      if (trigger === "touchReleased") expect((event as Event).defaultPrevented).toBe(true);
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
    send("click");
    expect(opened).toEqual(["promptModal"]);
    send("click");
    expect(opened).toEqual(["promptModal", "helpModal"]);
  });
});
