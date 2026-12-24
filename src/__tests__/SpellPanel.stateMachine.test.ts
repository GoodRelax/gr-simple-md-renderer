import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import EventTurn from "../js/classes/EventTurn.ts";
import SpellPanel, { spellCheckStateMachine } from "../js/classes/SpellPanel.ts";
import { CONFIG } from "../js/config.ts";
import { diagramTransitions, tableTransitions } from "./helpers/specDiagram.ts";
import { alternativesOf, readOriginal, triggersOf } from "../../tools/specTables.mjs";
import type ScrollMemento from "../js/classes/ScrollMemento.ts";
import type { MachineTransition, StateMachine } from "../../tools/specTables.mjs";

// Spec: 11-o, INV-113 (7), AT-SCM.
// Summary: The tests shall reach every cell of the 5 x 5 table of the original (spec/data/state-machines.json), each branch of a guard on its own, through refresh() and the events of the browser, and judge the idle turns asked for, the checks made and the listeners.

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const original = (readOriginal(root, "states").doc.stateMachines as StateMachine[]).find((m) => m.name === "spellCheckStateMachine") as StateMachine;

function setup() {
  document.body.innerHTML = '<button></button><aside><div hidden><button></button><p></p><ul></ul></div></aside>';
  const [button, close] = document.querySelectorAll("button");
  const parts = { button, close, column: document.querySelector("aside"), panel: document.querySelector("div"), status: document.querySelector("p"), list: document.querySelector("ul") };
  const doc = { body: "Some text.", checks: 0 };
  const idleTurns: (() => void)[] = [];
  const spelling = {
    load: () => Promise.reject(new Error("not used")),
    peek: () => ({ isKnown: () => true, suggest: () => [] }),
    lex: () => {
      doc.checks++;
      return [];
    },
    ignored: new Set<string>(),
    ignore: () => {},
  };
  const panel = new SpellPanel(
    parts as unknown as ConstructorParameters<typeof SpellPanel>[0],
    { shownTopEdge: () => 0, shownRightEdge: () => 0 } as unknown as ScrollMemento,
    { getBody: () => doc.body } as unknown as ConstructorParameters<typeof SpellPanel>[2],
    { turn: new EventTurn(), spelling } as unknown as ConstructorParameters<typeof SpellPanel>[3],
    CONFIG.messages.spell,
    CONFIG.spell,
    { idle: (task) => idleTurns.push(task) },
  );
  panel.setMode("markdown");
  panel.open();
  const send = (type: string, target: EventTarget = parts.panel as HTMLElement) => target.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0 }));
  return { panel, doc, idleTurns, send, runIdleTurn: () => (idleTurns.shift() as () => void)() };
}
type Stack = ReturnType<typeof setup>;

/**
 * Summary: The function shall take the focus from the window.
 * Why: The global window of vitest is another object than the target that jsdom gives the event.
 */
function blurWindow() {
  window.dispatchEvent(Object.defineProperty(new FocusEvent("blur"), "target", { value: window }));
}

const REACH: Record<string, (s: Stack) => void> = {
  idle: () => {},
  checkQueued: (s) => s.panel.refresh(),
  pressed: (s) => s.send("pointerdown"),
  pressedWithCheckQueued: (s) => {
    s.send("pointerdown");
    s.panel.refresh();
  },
  pressedWithCheckDeferred: (s) => {
    REACH.pressedWithCheckQueued(s);
    s.runIdleTurn();
  },
};

// Why: No event of the page brings these about: a turn comes only where one was asked for, and the ends of a press are listened for only while one is on.
const direct = (event: string) => (s: Stack) => s.panel.host.turn.run(() => s.panel._events.post(event));
const isTurnAsked = (state: string) => state === "checkQueued" || state === "pressedWithCheckQueued";
const isPressedIn = (state: string) => state.startsWith("pressed");

const ACTS: Record<string, (state: string) => [way: string, act: (s: Stack) => void][]> = {
  checkRequested: () => [["refresh()", (s) => s.panel.refresh()]],
  idleTurnArrived: (state) => [["the idle turn", isTurnAsked(state) ? (s) => s.runIdleTurn() : direct("idleTurnArrived")]],
  pressStarted: () => [["pointerdown", (s) => void s.send("pointerdown")]],
  pointerLifted: (state) => [["pointerup", isPressedIn(state) ? (s) => void s.send("pointerup") : direct("pointerLifted")]],
  pressEnded: (state) => [
    ...["click", "pointercancel", "contextmenu"].map((type): [string, (s: Stack) => void] => [type, (s) => void s.send(type)]),
    ["blur of the window", blurWindow],
    [
      "the timer after pointerup",
      isPressedIn(state)
        ? (s) => {
            s.send("pointerup");
            vi.advanceTimersByTime(1000);
          }
        : direct("pressEnded"),
    ],
  ],
};

type Case = [event: string, way: string, state: string, guard: string, act: (s: Stack) => void, target: string, effect: string[]];
const CASES = [...triggersOf(original)].flatMap((event) =>
  original.states.flatMap((state) =>
    alternativesOf(original, state, event).flatMap((alternative) =>
      ACTS[event](state).map(([way, act]): Case => {
        const { target = state, effect = [], guard = "" } = alternative as Partial<MachineTransition>;
        return [event, way, state, guard, act, target, effect];
      }),
    ),
  ),
);

/** Summary: The function shall make the guard of a branch true, and for "else" the only guard before it false. */
function setGuard(s: Stack, event: string, guard: string) {
  if (guard === "isListOutdated") s.doc.body = "Changed text.";
  else if (guard === "else" && event !== "idleTurnArrived") s.panel.hide();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

afterEach(() => {
  blurWindow(); // Why: It takes the listeners of a press that is still on off the window.
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe("AT-SCM 11-o the check of the spelling window", () => {
  it("AT-SCM-01a should show exactly the transitions of the table in the spec diagram", () => {
    expect(diagramTransitions("11-o")).toEqual(tableTransitions(spellCheckStateMachine));
  });

  it("AT-SCM-01b should cover 5 events x 5 states in the original", () => {
    expect(new Set(CASES.map(([event, , state]) => `${event} x ${state}`)).size).toBe(25);
  });

  it.each(CASES)("AT-SCM-01c should follow the original for %s (%s) in %s [%s]", (event, _way, state, guard, act, target, effect) => {
    const s = setup();
    REACH[state](s);
    expect(s.panel._currentSpellCheckState).toBe(state);
    setGuard(s, event, guard);
    const turns = s.idleTurns.length;
    const turnsUsed = event === "idleTurnArrived" && isTurnAsked(state) ? 1 : 0;
    const { checks } = s.doc;

    act(s);

    expect(s.panel._currentSpellCheckState).toBe(target);
    expect(s.idleTurns.length).toBe(turns - turnsUsed + (effect.includes("askIdleTurn") ? 1 : 0));
    expect(s.doc.checks).toBe(checks + (effect.includes("checkDocument") ? 1 : 0));
    expect(vi.getTimerCount()).toBe(effect.includes("startPressTimer") ? 1 : 0);
    // Why: A lifted pointer starts the timer only while the end of a press is listened for.
    window.dispatchEvent(new MouseEvent("pointerup"));
    expect(vi.getTimerCount()).toBe(isPressedIn(target) ? 1 : 0);
  });

  it("AT-SCM-02 should count the time for the click from the last lift, and end no later press with the timer of an earlier one", () => {
    const s = setup();
    s.send("pointerdown");
    s.send("pointerup");
    vi.advanceTimersByTime(900);
    s.send("pointerdown");
    vi.advanceTimersByTime(900);
    expect(s.panel._currentSpellCheckState).toBe("pressed");
    s.send("pointerup");
    vi.advanceTimersByTime(999);
    expect(s.panel._currentSpellCheckState).toBe("pressed");
    vi.advanceTimersByTime(1);
    expect(s.panel._currentSpellCheckState).toBe("idle");
  });

  it("AT-SCM-01d should check nothing when the idle turn of a hidden window comes", () => {
    const s = setup();
    s.panel.refresh();
    s.doc.body = "Changed text.";
    s.panel.hide();
    const { checks } = s.doc;
    s.runIdleTurn();
    expect(s.doc.checks).toBe(checks);
    expect(s.panel._currentSpellCheckState).toBe("idle");
  });
});
